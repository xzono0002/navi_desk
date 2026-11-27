import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { ContainerConfig, ServiceConfig } from '../config.js';

const execFileAsync = promisify(execFile);

export interface ContainerStatus {
  id: string;
  name: string;
  label: string;
  description: string;
  state: 'running' | 'exited' | 'paused' | 'restarting' | 'created' | 'not_found' | 'error';
  running: boolean;
  image: string;
  startedAt: string;
  error?: string;
}

export interface ServiceLogLine {
  ts: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

export type ServiceState = 'stopped' | 'starting' | 'running' | 'stopping';

export interface ServiceRuntimeSnapshot {
  id: string;
  status: ServiceState;
  containerPid: number | null;
  containerPgid: number | null;
  startedAt: string | null;
  exitCode: number | null;
  lineCount: number;
}

type ServiceSubscriber = (event: { type: 'line'; data: ServiceLogLine } | { type: 'status'; data: { status: ServiceState; message?: string } }) => void;

interface ServiceRuntime {
  id: string;
  status: ServiceState;
  containerPid: number | null;
  containerPgid: number | null;
  startedAt: string | null;
  exitCode: number | null;
  child: ChildProcess | null;
  buffer: ServiceLogLine[];
  subscribers: Set<ServiceSubscriber>;
}

const MAX_BUFFER_LINES = 600;
const serviceRuntimes = new Map<string, ServiceRuntime>();

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function getPidFilePath(serviceId: string): string {
  return `/tmp/ws_helper_svc_${sanitizeId(serviceId)}.pid`;
}

function getOrCreateRuntime(serviceId: string): ServiceRuntime {
  let rt = serviceRuntimes.get(serviceId);
  if (!rt) {
    rt = {
      id: serviceId,
      status: 'stopped',
      containerPid: null,
      containerPgid: null,
      startedAt: null,
      exitCode: null,
      child: null,
      buffer: [],
      subscribers: new Set(),
    };
    serviceRuntimes.set(serviceId, rt);
  }
  return rt;
}

function pushRuntimeLine(rt: ServiceRuntime, stream: ServiceLogLine['stream'], text: string): void {
  const entry: ServiceLogLine = {
    ts: new Date().toISOString(),
    stream,
    text,
  };
  rt.buffer.push(entry);
  if (rt.buffer.length > MAX_BUFFER_LINES) {
    rt.buffer.splice(0, rt.buffer.length - MAX_BUFFER_LINES);
  }
  for (const cb of rt.subscribers) {
    cb({ type: 'line', data: entry });
  }
}

function emitRuntimeStatus(rt: ServiceRuntime, message?: string): void {
  for (const cb of rt.subscribers) {
    cb({ type: 'status', data: { status: rt.status, message } });
  }
}

// ============================================================================
// Docker Container Management
// ============================================================================

export async function inspectContainer(cfg: ContainerConfig): Promise<ContainerStatus> {
  const base: ContainerStatus = {
    id: cfg.id,
    name: cfg.name,
    label: cfg.label || cfg.name,
    description: cfg.description || '',
    state: 'not_found',
    running: false,
    image: '',
    startedAt: '',
  };

  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['inspect', '--format', '{{.State.Status}}|{{.State.Running}}|{{.State.StartedAt}}|{{.Config.Image}}', cfg.name],
      { timeout: 5000 },
    );
    const [statusRaw = '', runningRaw = '', startedAt = '', image = ''] = stdout.trim().split('|');
    const normalized = statusRaw.toLowerCase();
    const state: ContainerStatus['state'] =
      normalized === 'running' ||
      normalized === 'exited' ||
      normalized === 'paused' ||
      normalized === 'restarting' ||
      normalized === 'created'
        ? normalized
        : 'exited';

    return {
      ...base,
      state,
      running: runningRaw === 'true',
      startedAt,
      image,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/No such object/i.test(msg)) {
      return { ...base, state: 'not_found', error: 'Container not found' };
    }
    return {
      ...base,
      state: 'error',
      error: /ENOENT|Cannot connect to the Docker daemon/i.test(msg)
        ? 'Docker daemon unavailable'
        : msg.split('\n')[0] || 'Docker inspect failed',
    };
  }
}

export async function controlContainer(
  containerName: string,
  action: 'start' | 'stop' | 'restart',
): Promise<{ ok: boolean; message: string }> {
  try {
    await execFileAsync('docker', [action, containerName], { timeout: 30000 });
    return { ok: true, message: `Container "${containerName}" ${action}ed successfully.` };
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr?.trim();
    const msg = stderr || (err instanceof Error ? err.message : String(err));
    return { ok: false, message: msg };
  }
}

// ============================================================================
// Safe PID-Tracked Long-Running Service Manager (inside Docker containers)
// ============================================================================

async function readContainerPidFile(container: string, pidFile: string): Promise<{ pid: number; pgid: number } | null> {
  try {
    const { stdout } = await execFileAsync(
      'docker',
      [
        'exec',
        container,
        'sh',
        '-c',
        `if [ -f "$1" ]; then cat "$1"; fi`,
        '--',
        pidFile,
      ],
      { timeout: 4000 },
    );
    const text = stdout.trim();
    if (!text) return null;
    const [pidStr, pgidStr] = text.split(':');
    const pid = Number.parseInt(pidStr ?? '', 10);
    const pgid = Number.parseInt(pgidStr ?? '', 10);
    if (!Number.isFinite(pid) || pid <= 1) return null;
    return { pid, pgid: Number.isFinite(pgid) && pgid > 1 ? pgid : pid };
  } catch {
    return null;
  }
}

async function isContainerProcessAlive(container: string, pid: number): Promise<boolean> {
  try {
    await execFileAsync(
      'docker',
      ['exec', container, 'sh', '-c', 'kill -0 "$1" 2>/dev/null', '--', String(pid)],
      { timeout: 4000 },
    );
    return true;
  } catch {
    return false;
  }
}

export async function getServiceSnapshot(svc: ServiceConfig): Promise<ServiceRuntimeSnapshot> {
  const rt = getOrCreateRuntime(svc.id);

  // If our process restarted while a container-side service is still alive, detect it from PID file
  if (rt.status === 'stopped' && !rt.child) {
    const saved = await readContainerPidFile(svc.container, getPidFilePath(svc.id));
    if (saved) {
      const alive = await isContainerProcessAlive(svc.container, saved.pid);
      if (alive) {
        rt.status = 'running';
        rt.containerPid = saved.pid;
        rt.containerPgid = saved.pgid;
      }
    }
  }

  return {
    id: rt.id,
    status: rt.status,
    containerPid: rt.containerPid,
    containerPgid: rt.containerPgid,
    startedAt: rt.startedAt,
    exitCode: rt.exitCode,
    lineCount: rt.buffer.length,
  };
}

export function getServiceBufferedLines(serviceId: string): ServiceLogLine[] {
  return [...getOrCreateRuntime(serviceId).buffer];
}

export function subscribeService(serviceId: string, cb: ServiceSubscriber): () => void {
  const rt = getOrCreateRuntime(serviceId);
  rt.subscribers.add(cb);
  return () => {
    rt.subscribers.delete(cb);
  };
}

export async function startService(svc: ServiceConfig): Promise<{ ok: boolean; message: string }> {
  const rt = getOrCreateRuntime(svc.id);

  if (rt.status === 'running' || rt.status === 'starting') {
    return { ok: false, message: `Service "${svc.name}" is already ${rt.status}.` };
  }

  // Ensure no leftover tracked process is still running inside the container
  const existing = await readContainerPidFile(svc.container, getPidFilePath(svc.id));
  if (existing && (await isContainerProcessAlive(svc.container, existing.pid))) {
    rt.status = 'running';
    rt.containerPid = existing.pid;
    rt.containerPgid = existing.pgid;
    return {
      ok: false,
      message: `Service "${svc.name}" is already running inside ${svc.container} (PID ${existing.pid}).`,
    };
  }

  rt.status = 'starting';
  rt.exitCode = null;
  rt.containerPid = null;
  rt.containerPgid = null;
  rt.startedAt = new Date().toISOString();

  const pidFile = getPidFilePath(svc.id);
  // Capture container PID and process group ID (PGID) before exec'ing the target command.
  // Using exec preserves $$ so the launched service and its children share this PGID.
  const launcherScript = [
    `PGID=$(awk -F') ' '{split($2,a," "); print a[3]}' /proc/$$/stat 2>/dev/null || echo $$)`,
    `echo "$$:$PGID" > "$2"`,
    `echo "__WSH_PID__:$$:$PGID"`,
    `exec sh -c "$1"`,
  ].join('; ');

  const dockerArgs: string[] = ['exec'];
  if (svc.workdir) {
    dockerArgs.push('-w', svc.workdir);
  }
  const spawnEnv: NodeJS.ProcessEnv = { ...process.env };
  if (svc.env) {
    for (const [k, v] of Object.entries(svc.env)) {
      dockerArgs.push('-e', k);
      spawnEnv[k] = v;
    }
  }
  dockerArgs.push(svc.container, 'sh', '-c', launcherScript, '--', svc.command, pidFile);

  pushRuntimeLine(rt, 'system', `Starting "${svc.name}" in container "${svc.container}": ${svc.command}`);
  emitRuntimeStatus(rt, `Starting ${svc.name}...`);

  const child = spawn('docker', dockerArgs, {
    env: spawnEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  rt.child = child;
  rt.status = 'running';
  emitRuntimeStatus(rt);

  const wireStream = (streamType: 'stdout' | 'stderr', readable: NodeJS.ReadableStream | null) => {
    if (!readable) return;
    let remainder = '';
    readable.on('data', (chunk: Buffer) => {
      const text = remainder + chunk.toString('utf-8');
      const lines = text.split(/\r?\n/);
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        if (streamType === 'stdout' && line.startsWith('__WSH_PID__:')) {
          const parts = line.split(':');
          const pid = Number.parseInt(parts[1] ?? '', 10);
          const pgid = Number.parseInt(parts[2] ?? '', 10);
          if (Number.isFinite(pid) && pid > 1) {
            rt.containerPid = pid;
            rt.containerPgid = Number.isFinite(pgid) && pgid > 1 ? pgid : pid;
            pushRuntimeLine(rt, 'system', `Tracked container process PID=${rt.containerPid} PGID=${rt.containerPgid}`);
          }
          continue;
        }
        pushRuntimeLine(rt, streamType, line);
      }
    });
    readable.on('end', () => {
      if (remainder) {
        pushRuntimeLine(rt, streamType, remainder);
        remainder = '';
      }
    });
  };

  wireStream('stdout', child.stdout);
  wireStream('stderr', child.stderr);

  child.on('error', (err) => {
    pushRuntimeLine(rt, 'stderr', `Failed to spawn docker exec: ${err.message}`);
    rt.status = 'stopped';
    rt.child = null;
    emitRuntimeStatus(rt, `Error: ${err.message}`);
  });

  child.on('close', (code, signal) => {
    rt.exitCode = code;
    rt.child = null;
    rt.status = 'stopped';
    rt.containerPid = null;
    rt.containerPgid = null;
    pushRuntimeLine(
      rt,
      'system',
      `Service "${svc.name}" exited (code=${code ?? 'null'}, signal=${signal ?? 'none'}).`,
    );
    emitRuntimeStatus(rt, `Stopped (exit ${code ?? 'signal'})`);
  });

  return { ok: true, message: `Started service "${svc.name}".` };
}

export async function stopService(svc: ServiceConfig): Promise<{ ok: boolean; message: string }> {
  const rt = getOrCreateRuntime(svc.id);
  const pidFile = getPidFilePath(svc.id);

  let pid = rt.containerPid;
  let pgid = rt.containerPgid;

  if (!pid) {
    const fromFile = await readContainerPidFile(svc.container, pidFile);
    if (fromFile) {
      pid = fromFile.pid;
      pgid = fromFile.pgid;
    }
  }

  if (!pid && !rt.child) {
    rt.status = 'stopped';
    emitRuntimeStatus(rt);
    return { ok: true, message: `Service "${svc.name}" is already stopped.` };
  }

  rt.status = 'stopping';
  pushRuntimeLine(
    rt,
    'system',
    `Gracefully stopping "${svc.name}" (container PID=${pid ?? 'unknown'}, PGID=${pgid ?? 'unknown'})...`,
  );
  emitRuntimeStatus(rt, 'Stopping...');

  const graceTicks = Math.max(4, (svc.stop_timeout_sec ?? 10) * 4);

  if (pid && pid > 1) {
    const targetPgid = pgid && pgid > 1 ? pgid : pid;
    // Send SIGTERM to the entire process group inside the container (freeing child dotnet/node/vite workers),
    // follow up with SIGINT after 1s for runtimes like `dotnet run` that hook CancelKeyPress,
    // wait up to stop_timeout_sec (ignoring zombie 'Z' processes), and escalate to SIGKILL if still alive.
    const killScript = `
      PID="$1"
      PGID="$2"
      PIDFILE="$3"
      TICKS="$4"

      list_alive() {
        awk -v pid="$PID" -v pgid="$PGID" -F') ' '
          {
            split($1, pre, " ")
            p = pre[1]
            sub(/^[^ ]* \\(/, "", $1)
            comm = $1
            split($2, a, " ")
            state = a[1]
            pg = a[3]
            if (state != "Z" && (p == pid || pg == pgid)) {
              printf "%s:%s ", p, comm
            }
          }
        ' /proc/[0-9]*/stat 2>/dev/null
      }

      kill -TERM "-$PGID" 2>/dev/null || true
      kill -TERM "$PID" 2>/dev/null || true
      i=0
      while [ "$i" -lt "$TICKS" ]; do
        ALIVE="$(list_alive)"
        if [ -z "$ALIVE" ]; then
          rm -f "$PIDFILE"
          echo "CLEAN_EXIT"
          exit 0
        fi
        # After 1s, also send SIGINT (Ctrl+C) for wrappers like dotnet run
        if [ "$i" -eq 4 ]; then
          kill -INT "-$PGID" 2>/dev/null || true
        fi
        sleep 0.25
        i=$((i + 1))
      done

      REMAINING="$(list_alive)"
      kill -KILL "-$PGID" 2>/dev/null || true
      kill -KILL "$PID" 2>/dev/null || true
      rm -f "$PIDFILE"
      echo "FORCE_KILLED:$REMAINING"
    `;

    try {
      const { stdout } = await execFileAsync(
        'docker',
        ['exec', svc.container, 'sh', '-c', killScript, '--', String(pid), String(targetPgid), pidFile, String(graceTicks)],
        { timeout: (svc.stop_timeout_sec ?? 10) * 1000 + 8000 },
      );
      const outcome = stdout.trim();
      if (outcome.startsWith('FORCE_KILLED:')) {
        const remaining = outcome.slice('FORCE_KILLED:'.length).trim();
        pushRuntimeLine(
          rt,
          'system',
          `Service "${svc.name}" did not exit in time${remaining ? ` (still alive: ${remaining})` : ''}; sent SIGKILL to process group -${targetPgid}.`,
        );
      } else {
        pushRuntimeLine(
          rt,
          'system',
          `Service "${svc.name}" terminated cleanly (PGID -${targetPgid}).`,
        );
      }
    } catch (err) {
      pushRuntimeLine(
        rt,
        'stderr',
        `Container stop command warning: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Ensure the host docker exec wrapper exits as well
  if (rt.child && !rt.child.killed) {
    try {
      rt.child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }

  rt.status = 'stopped';
  rt.containerPid = null;
  rt.containerPgid = null;
  emitRuntimeStatus(rt, 'Stopped');
  return { ok: true, message: `Stopped service "${svc.name}".` };
}

export async function restartService(svc: ServiceConfig): Promise<{ ok: boolean; message: string }> {
  await stopService(svc);
  // Brief pause so OS releases listening sockets cleanly
  await new Promise((r) => setTimeout(r, 350));
  return startService(svc);
}
