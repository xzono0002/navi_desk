import fs from 'node:fs';
import path from 'node:path';

export interface LogTailResult {
  exists: boolean;
  path: string;
  size: number;
  mtime: string | null;
  lines: string[];
  error?: string;
}

export function tailLogFile(filePath: string, maxLines = 250): LogTailResult {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return {
      exists: false,
      path: resolved,
      size: 0,
      mtime: null,
      lines: [],
    };
  }

  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      return {
        exists: false,
        path: resolved,
        size: 0,
        mtime: null,
        lines: [],
        error: 'Path is not a regular file',
      };
    }

    // Read at most the last 512 KB for fast tailing
    const maxBytes = 512 * 1024;
    const start = Math.max(0, stat.size - maxBytes);
    const length = stat.size - start;
    const buffer = Buffer.alloc(length);

    if (length > 0) {
      const fd = fs.openSync(resolved, 'r');
      try {
        fs.readSync(fd, buffer, 0, length, start);
      } finally {
        fs.closeSync(fd);
      }
    }

    const content = buffer.toString('utf-8');
    let lines = content.split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop();
    }
    if (start > 0 && lines.length > 1) {
      // Drop potentially truncated first line
      lines.shift();
    }
    if (lines.length > maxLines) {
      lines = lines.slice(lines.length - maxLines);
    }

    return {
      exists: true,
      path: resolved,
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      lines,
    };
  } catch (err) {
    return {
      exists: false,
      path: resolved,
      size: 0,
      mtime: null,
      lines: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface WatchLogCallbacks {
  onLine: (line: string) => void;
  onStatus: (message: string) => void;
}

export function watchLogFile(filePath: string, callbacks: WatchLogCallbacks): () => void {
  const resolved = path.resolve(filePath);
  let position = 0;
  let remainder = '';
  let closed = false;
  let watcher: fs.FSWatcher | null = null;

  try {
    if (fs.existsSync(resolved)) {
      position = fs.statSync(resolved).size;
    }
  } catch {
    position = 0;
  }

  const readNewBytes = () => {
    if (closed) return;
    try {
      if (!fs.existsSync(resolved)) return;
      const stat = fs.statSync(resolved);
      if (stat.size < position) {
        position = 0;
        remainder = '';
        callbacks.onStatus('[log file truncated or rotated — resetting stream]');
      }
      if (stat.size === position) return;

      const bytesToRead = Math.min(stat.size - position, 256 * 1024);
      const buffer = Buffer.alloc(bytesToRead);
      const fd = fs.openSync(resolved, 'r');
      try {
        fs.readSync(fd, buffer, 0, bytesToRead, position);
      } finally {
        fs.closeSync(fd);
      }
      position += bytesToRead;

      const chunk = remainder + buffer.toString('utf-8');
      const parts = chunk.split(/\r?\n/);
      remainder = parts.pop() ?? '';
      for (const line of parts) {
        callbacks.onLine(line);
      }
    } catch {
      // File may be mid-rotation; ignore transient errors
    }
  };

  const attachWatcher = () => {
    if (closed || watcher) return;
    const target = fs.existsSync(resolved) ? resolved : path.dirname(resolved);
    if (!fs.existsSync(target)) return;
    try {
      watcher = fs.watch(target, { persistent: false }, (_eventType, filename) => {
        if (target !== resolved && filename && filename !== path.basename(resolved)) {
          return;
        }
        readNewBytes();
      });
      watcher.on('error', () => {
        watcher?.close();
        watcher = null;
      });
    } catch {
      // Fallback polling still handles updates
    }
  };

  attachWatcher();
  // Lightweight polling fallback for bind-mounted files / file creation
  const pollTimer = setInterval(() => {
    if (!watcher) attachWatcher();
    readNewBytes();
  }, 1000);

  return () => {
    closed = true;
    clearInterval(pollTimer);
    if (watcher) {
      watcher.close();
      watcher = null;
    }
  };
}
