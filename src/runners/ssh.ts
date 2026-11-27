import crypto from 'node:crypto';
import fs from 'node:fs';
import { Client, type ConnectConfig } from 'ssh2';
import type { RemoteActionConfig } from '../config.js';

export interface SshOutputLine {
  ts: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

type SshSubscriber = (event: { type: 'line'; data: SshOutputLine } | { type: 'status'; data: { done: boolean; exitCode: number | null; message?: string } }) => void;

export interface SshRunSession {
  runId: string;
  actionId: string;
  actionName: string;
  done: boolean;
  exitCode: number | null;
  startedAt: string;
  buffer: SshOutputLine[];
  subscribers: Set<SshSubscriber>;
}

interface CachedCred {
  password: string;
  expiresAt: number;
}

const CRED_TTL_MS = 15 * 60 * 1000; // 15 minutes in memory only
const SESSION_RETENTION_MS = 20 * 60 * 1000;

// In-memory only; never serialized or logged
const credentialCache = new Map<string, CachedCred>();
const sshSessions = new Map<string, SshRunSession>();

function credKey(action: RemoteActionConfig): string {
  return `${action.username}@${action.host}:${action.port}`;
}

function pruneExpiredCredentials(): void {
  const now = Date.now();
  for (const [k, v] of credentialCache.entries()) {
    if (v.expiresAt <= now) {
      credentialCache.delete(k);
    }
  }
}

export function hasCachedCredential(action: RemoteActionConfig): boolean {
  pruneExpiredCredentials();
  return credentialCache.has(credKey(action));
}

export function getCachedCredentialCount(): number {
  pruneExpiredCredentials();
  return credentialCache.size;
}

export function clearCachedCredentials(): void {
  credentialCache.clear();
}

function pushLine(session: SshRunSession, stream: SshOutputLine['stream'], text: string): void {
  const entry: SshOutputLine = { ts: new Date().toISOString(), stream, text };
  session.buffer.push(entry);
  if (session.buffer.length > 1000) {
    session.buffer.shift();
  }
  for (const cb of session.subscribers) {
    cb({ type: 'line', data: entry });
  }
}

function finishSession(session: SshRunSession, exitCode: number | null, message: string): void {
  if (session.done) return;
  session.done = true;
  session.exitCode = exitCode;
  for (const cb of session.subscribers) {
    cb({ type: 'status', data: { done: true, exitCode, message } });
  }
  setTimeout(() => {
    sshSessions.delete(session.runId);
  }, SESSION_RETENTION_MS);
}

export function getSshSession(runId: string): SshRunSession | undefined {
  return sshSessions.get(runId);
}

export function subscribeSshSession(runId: string, cb: SshSubscriber): (() => void) | null {
  const session = sshSessions.get(runId);
  if (!session) return null;
  session.subscribers.add(cb);
  return () => {
    session.subscribers.delete(cb);
  };
}

export function runRemoteAction(
  action: RemoteActionConfig,
  opts?: { password?: string; rememberPassword?: boolean },
): SshRunSession {
  const runId = crypto.randomUUID();
  const session: SshRunSession = {
    runId,
    actionId: action.id,
    actionName: action.name,
    done: false,
    exitCode: null,
    startedAt: new Date().toISOString(),
    buffer: [],
    subscribers: new Set(),
  };
  sshSessions.set(runId, session);

  pruneExpiredCredentials();
  const key = credKey(action);

  const connectCfg: ConnectConfig = {
    host: action.host,
    port: action.port,
    username: action.username,
    readyTimeout: 15000,
  };

  let passwordToUse: string | undefined;

  if (action.auth === 'prompt_password') {
    if (opts?.password && opts.password.length > 0) {
      passwordToUse = opts.password;
      if (opts.rememberPassword) {
        credentialCache.set(key, {
          password: opts.password,
          expiresAt: Date.now() + CRED_TTL_MS,
        });
      }
    } else {
      const cached = credentialCache.get(key);
      if (cached) {
        passwordToUse = cached.password;
      }
    }

    if (!passwordToUse) {
      pushLine(session, 'stderr', 'Password is required for this SSH action.');
      finishSession(session, 1, 'Authentication missing');
      return session;
    }
    connectCfg.password = passwordToUse;
    // Also support keyboard-interactive fallback using the same in-memory password
    connectCfg.tryKeyboard = true;
  } else if (action.auth === 'key') {
    if (!action.private_key_path) {
      pushLine(session, 'stderr', 'SSH key auth configured but private_key_path is missing.');
      finishSession(session, 1, 'Configuration error');
      return session;
    }
    try {
      connectCfg.privateKey = fs.readFileSync(action.private_key_path);
    } catch (err) {
      pushLine(session, 'stderr', `Could not read SSH key: ${err instanceof Error ? err.message : String(err)}`);
      finishSession(session, 1, 'Key read failed');
      return session;
    }
  } else if (action.auth === 'agent') {
    connectCfg.agent = process.env.SSH_AUTH_SOCK;
  }

  pushLine(session, 'system', `Connecting to ${action.username}@${action.host}:${action.port}...`);

  const conn = new Client();
  let closing = false;
  let capturedExitCode: number | null = null;

  conn.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
    finish(prompts.map(() => passwordToUse ?? ''));
  });

  conn.on('ready', () => {
    // Discard local reference to password once connected
    passwordToUse = undefined;
    delete connectCfg.password;

    pushLine(session, 'system', `Connected. Executing: ${action.command}`);
    conn.exec(action.command, (err, stream) => {
      if (err) {
        closing = true;
        pushLine(session, 'stderr', `Exec error: ${err.message}`);
        finishSession(session, 1, `Exec failed: ${err.message}`);
        conn.end();
        return;
      }

      const wire = (kind: 'stdout' | 'stderr', readable: NodeJS.ReadableStream) => {
        let remainder = '';
        readable.on('data', (data: Buffer) => {
          const text = remainder + data.toString('utf-8');
          const lines = text.split(/\r?\n/);
          remainder = lines.pop() ?? '';
          for (const line of lines) {
            pushLine(session, kind, line);
          }
        });
        readable.on('end', () => {
          if (remainder) {
            pushLine(session, kind, remainder);
            remainder = '';
          }
        });
      };

      wire('stdout', stream);
      wire('stderr', stream.stderr);

      stream.on('exit', (code: number | null) => {
        if (typeof code === 'number') {
          capturedExitCode = code;
        }
      });

      stream.on('close', (code: number | null) => {
        closing = true;
        const exitCode = typeof code === 'number' ? code : (capturedExitCode ?? 0);
        finishSession(session, exitCode, `Completed with exit code ${exitCode}.`);
        conn.end();
      });
    });
  });

  conn.on('error', (err) => {
    passwordToUse = undefined;
    delete connectCfg.password;
    // Windows OpenSSH frequently resets the TCP socket (ECONNRESET) right after the exec channel closes.
    // Ignore transport teardown errors once the command has already finished cleanly.
    if (closing || session.done) {
      return;
    }
    // If auth failed with cached credential, clear cached credential for this host
    if (/authentication/i.test(err.message)) {
      credentialCache.delete(key);
    }
    pushLine(session, 'stderr', `SSH Error: ${err.message}`);
    finishSession(session, 1, `SSH failed: ${err.message}`);
  });

  conn.on('close', () => {
    if (!session.done) {
      const exitCode = capturedExitCode ?? 0;
      finishSession(session, exitCode, `Completed with exit code ${exitCode}.`);
    }
  });

  conn.connect(connectCfg);
  return session;
}
