import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import type { ScriptConfig } from '../config.js';

export interface ScriptOutputLine {
  ts: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

type ScriptSubscriber = (
  event:
    | { type: 'line'; data: ScriptOutputLine }
    | { type: 'status'; data: { done: boolean; exitCode: number | null; message?: string } },
) => void;

export interface ScriptRunSession {
  runId: string;
  scriptId: string;
  scriptName: string;
  logFile?: string;
  done: boolean;
  exitCode: number | null;
  startedAt: string;
  buffer: ScriptOutputLine[];
  subscribers: Set<ScriptSubscriber>;
}

const SESSION_RETENTION_MS = 30 * 60 * 1000;
const scriptSessions = new Map<string, ScriptRunSession>();
const latestRunByScript = new Map<string, string>();

export interface ScriptRuntimeSummary {
  runId: string | null;
  status: 'idle' | 'running' | 'completed' | 'failed';
  exitCode: number | null;
  lineCount: number;
}

function maskSecrets(text: string, secrets: string[]): string {
  let masked = text;
  for (const secret of secrets) {
    if (secret.length >= 2) {
      masked = masked.split(secret).join('********');
    }
  }
  return masked;
}

export function getScriptSession(runId: string): ScriptRunSession | undefined {
  return scriptSessions.get(runId);
}

export function getLatestScriptSession(scriptId: string): ScriptRunSession | undefined {
  const runId = latestRunByScript.get(scriptId);
  return runId ? scriptSessions.get(runId) : undefined;
}

export function getScriptRuntimeSummary(scriptId: string): ScriptRuntimeSummary {
  const session = getLatestScriptSession(scriptId);
  if (!session) {
    return { runId: null, status: 'idle', exitCode: null, lineCount: 0 };
  }
  const status: ScriptRuntimeSummary['status'] = !session.done
    ? 'running'
    : session.exitCode === 0
      ? 'completed'
      : 'failed';
  return {
    runId: session.runId,
    status,
    exitCode: session.exitCode,
    lineCount: session.buffer.length,
  };
}

export function subscribeScriptSession(runId: string, cb: ScriptSubscriber): (() => void) | null {
  const session = scriptSessions.get(runId);
  if (!session) return null;
  session.subscribers.add(cb);
  return () => {
    session.subscribers.delete(cb);
  };
}

export function runParameterizedScript(
  script: ScriptConfig,
  rawInputs: Record<string, string>,
): { ok: true; session: ScriptRunSession } | { ok: false; error: string } {
  const envValues: Record<string, string> = {};
  const stdinChunks: string[] = [];
  const secretsToMask: string[] = [];

  for (const field of script.inputs) {
    const val = (rawInputs[field.name] ?? field.default ?? '').toString();
    if (field.required && val.trim() === '') {
      return { ok: false, error: `Required field "${field.label}" is missing.` };
    }
    if (field.type === 'number' && val !== '' && Number.isNaN(Number(val))) {
      return { ok: false, error: `Field "${field.label}" must be a valid number.` };
    }
    if (field.type === 'password' && val.length > 0) {
      secretsToMask.push(val);
    }
    if (field.pass_via === 'stdin') {
      stdinChunks.push(val);
    } else {
      envValues[field.name] = val;
    }
  }

  if (script.target === 'container' && !script.container) {
    return { ok: false, error: 'Script target is "container" but no container name is configured.' };
  }

  const runId = crypto.randomUUID();
  const session: ScriptRunSession = {
    runId,
    scriptId: script.id,
    scriptName: script.name,
    logFile: script.log_file,
    done: false,
    exitCode: null,
    startedAt: new Date().toISOString(),
    buffer: [],
    subscribers: new Set(),
  };
  scriptSessions.set(runId, session);
  latestRunByScript.set(script.id, runId);

  const pushLine = (stream: ScriptOutputLine['stream'], rawText: string) => {
    const text = maskSecrets(rawText, secretsToMask);
    const entry: ScriptOutputLine = { ts: new Date().toISOString(), stream, text };
    session.buffer.push(entry);
    if (session.buffer.length > 1500) {
      session.buffer.shift();
    }
    for (const cb of session.subscribers) {
      cb({ type: 'line', data: entry });
    }
  };

  const finish = (exitCode: number | null, message: string) => {
    if (session.done) return;
    session.done = true;
    session.exitCode = exitCode;
    for (const cb of session.subscribers) {
      cb({ type: 'status', data: { done: true, exitCode, message } });
    }
    setTimeout(() => {
      scriptSessions.delete(runId);
      if (latestRunByScript.get(script.id) === runId) {
        latestRunByScript.delete(script.id);
      }
    }, SESSION_RETENTION_MS);
  };

  const nonSecretSummary = script.inputs
    .map((f) => `${f.name}=${f.type === 'password' ? '********' : (rawInputs[f.name] ?? f.default ?? '')}`)
    .join(', ');

  pushLine(
    'system',
    `Executing "${script.name}" (${script.target === 'container' ? `container:${script.container}` : 'host'})${nonSecretSummary ? ` [${nonSecretSummary}]` : ''}`,
  );

  // Ephemeral environment variables (never printed or put into CLI arguments)
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...envValues };

  let child;
  if (script.target === 'container') {
    const dockerArgs: string[] = ['exec', '-i'];
    if (script.workdir) {
      dockerArgs.push('-w', script.workdir);
    }
    // Pass only variable names to `docker exec -e VAR` so values come from childEnv, never process args
    for (const key of Object.keys(envValues)) {
      dockerArgs.push('-e', key);
    }
    dockerArgs.push(script.container!, 'sh', '-c', script.command);
    child = spawn('docker', dockerArgs, {
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } else {
    child = spawn('sh', ['-c', script.command], {
      cwd: script.workdir || process.cwd(),
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  }

  if (stdinChunks.length > 0 && child.stdin) {
    child.stdin.write(stdinChunks.join('\n') + '\n');
  }
  child.stdin?.end();

  const wire = (kind: 'stdout' | 'stderr', readable: NodeJS.ReadableStream | null) => {
    if (!readable) return;
    let remainder = '';
    readable.on('data', (chunk: Buffer) => {
      const text = remainder + chunk.toString('utf-8');
      const lines = text.split(/\r?\n/);
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        pushLine(kind, line);
      }
    });
    readable.on('end', () => {
      if (remainder) {
        pushLine(kind, remainder);
        remainder = '';
      }
    });
  };

  wire('stdout', child.stdout);
  wire('stderr', child.stderr);

  let exitFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const finishOnce = (exitCode: number | null, message: string) => {
    if (exitFallbackTimer) {
      clearTimeout(exitFallbackTimer);
      exitFallbackTimer = null;
    }
    finish(exitCode, message);
  };

  child.on('error', (err) => {
    pushLine('stderr', `Execution error: ${err.message}`);
    finishOnce(1, `Failed: ${err.message}`);
  });

  // If the child process exits but an inherited background process (e.g. VBCSCompiler)
  // keeps stdout/stderr open, finish cleanly after a short flush window instead of hanging in "running".
  child.on('exit', (code) => {
    const exitCode = typeof code === 'number' ? code : 0;
    if (!session.done && !exitFallbackTimer) {
      exitFallbackTimer = setTimeout(() => {
        finishOnce(exitCode, `Script finished with exit code ${exitCode}.`);
      }, 400);
    }
  });

  child.on('close', (code) => {
    const exitCode = typeof code === 'number' ? code : 0;
    finishOnce(exitCode, `Script finished with exit code ${exitCode}.`);
  });

  return { ok: true, session };
}
