import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  getAllLogEntries,
  getConfig,
  getServerEnv,
  loadWorkspaceConfig,
} from './config.js';
import {
  countOpenTodos,
  createCalendarEvent,
  createTodo,
  deleteCalendarEvent,
  deleteTodo,
  initDb,
  listCalendarEvents,
  listTodos,
  listUpcomingEvents,
  toggleTodo,
  updateCalendarEvent,
  updateTodo,
  type TodoPriority,
} from './db.js';
import {
  controlContainer,
  getServiceBufferedLines,
  getServiceSnapshot,
  inspectContainer,
  restartService,
  startService,
  stopService,
  subscribeService,
} from './runners/docker.js';
import { tailLogFile, watchLogFile } from './runners/logs.js';
import {
  getLatestScriptSession,
  getScriptSession,
  runParameterizedScript,
  subscribeScriptSession,
} from './runners/scripts.js';
import {
  clearCachedCredentials,
  getSshSession,
  runRemoteAction,
  subscribeSshSession,
} from './runners/ssh.js';
import {
  fetchAggregatedActivity,
  fetchAggregatedAssigned,
  fetchAggregatedNotifications,
  fetchAggregatedPullRequests,
  fetchAggregatedWorkItems,
  getResolvedGitProviders,
  getTargetProviders,
} from './services/git/index.js';
import {
  createNote,
  deleteNote,
  getNote,
  listAllNoteTags,
  listNotes,
  saveNote,
} from './services/notes.js';
import { escapeHtml, renderMarkdown } from './views/html.js';
import { renderLayout } from './views/layout.js';
import { renderCalendarContent } from './views/partials/calendar.js';
import {
  renderContainerCard,
  renderContainersAndServicesPage,
  renderServiceCard,
} from './views/partials/containers.js';
import {
  renderGitActivityView,
  renderGitAssignedView,
  renderGitNotificationsList,
  renderGitPage,
  renderGitPullRequestsList,
  renderGitUnconfigured,
  renderGitWorkItemsList,
  type GitDashboardTab,
} from './views/partials/git.js';
import {
  renderHealthBadge,
  renderLaunchpadView,
  type HealthResult,
} from './views/partials/launchpad.js';
import { renderLogsPage } from './views/partials/logs.js';
import {
  renderNoteEditorPane,
  renderNoteListItems,
  renderNotesPage,
} from './views/partials/notes.js';
import { renderReadmesPage } from './views/partials/readmes.js';
import { renderScriptsPage } from './views/partials/scripts.js';
import { renderSshPage } from './views/partials/ssh.js';
import {
  renderSidebarTodoCountOob,
  renderTodoList,
  renderTodosPage,
  type TodoFilterState,
} from './views/partials/todos.js';

// Initialize config & SQLite on boot
loadWorkspaceConfig();
initDb();

const app = new Hono();

// ============================================================================
// Helpers
// ============================================================================

function toastHeader(c: Context, message: string, type: 'success' | 'danger' | 'info' = 'info'): void {
  c.header('HX-Trigger', JSON.stringify({ toast: { message, type } }));
}

function serveStaticFile(filePath: string, contentType: string, cacheControl = 'public, max-age=300'): Response {
  if (!fs.existsSync(filePath)) {
    return new Response('Not Found', { status: 404 });
  }
  const body = fs.readFileSync(filePath);
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
    },
  });
}

function checkUrlHealth(targetUrl: string, timeoutMs = 5000): Promise<HealthResult> {
  return new Promise((resolve) => {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      resolve({ ok: false, latencyMs: 0, error: 'Invalid URL' });
      return;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      resolve({ ok: false, latencyMs: 0, error: 'Unsupported protocol' });
      return;
    }

    const isLocalHost =
      parsed.hostname === 'localhost' || parsed.hostname.endsWith('.localhost');
    const started = Date.now();
    let settled = false;
    const finish = (result: HealthResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const attempt = (family?: 4) => {
      const mod = parsed.protocol === 'https:' ? https : http;
      const req = mod.request(
        parsed,
        {
          // Use GET and abort once headers arrive so middleware like Swashbuckle Swagger UI
          // (which returns 404 on HEAD) responds accurately without downloading the body.
          method: 'GET',
          timeout: timeoutMs,
          // Local/internal dev endpoints often use self-signed TLS certificates
          rejectUnauthorized: false,
          ...(family ? { family } : {}),
        },
        (res) => {
          const code = res.statusCode ?? 0;
          res.destroy();
          finish({
            // 2xx/3xx and 401/403 (auth-gated dashboards like Hangfire/Kibana) mean the service is up
            ok: (code >= 200 && code < 400) || code === 401 || code === 403,
            statusCode: code,
            latencyMs: Date.now() - started,
          });
        },
      );

      req.on('timeout', () => {
        req.destroy();
        finish({ ok: false, latencyMs: Date.now() - started, error: 'Timeout' });
      });

      req.on('error', (err: NodeJS.ErrnoException) => {
        if (settled) return;
        // *.localhost often resolves to ::1 first while Docker/Kestrel listens on IPv4 127.0.0.1
        if (!family && isLocalHost && (err.code === 'ECONNREFUSED' || err.code === 'EHOSTUNREACH')) {
          attempt(4);
          return;
        }
        finish({
          ok: false,
          latencyMs: Date.now() - started,
          error: err.message,
        });
      });

      req.end();
    };

    attempt();
  });
}

function parseTodoFilter(c: Context): TodoFilterState {
  const statusRaw = c.req.query('status') || 'open';
  const status: TodoFilterState['status'] =
    statusRaw === 'all' || statusRaw === 'done' ? statusRaw : 'open';
  const prioRaw = c.req.query('priority') || 'all';
  const priority: TodoFilterState['priority'] =
    prioRaw === 'low' || prioRaw === 'medium' || prioRaw === 'high' ? prioRaw : 'all';
  const q = c.req.query('q') || '';
  return { status, priority, q };
}

function parseCalendarMonth(monthParam?: string): { year: number; month: number } {
  if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
    const [yStr, mStr] = monthParam.split('-');
    const year = Number.parseInt(yStr!, 10);
    const month = Number.parseInt(mStr!, 10);
    if (year >= 1970 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function renderCalendarForMonth(monthParam?: string): string {
  const { year, month } = parseCalendarMonth(monthParam);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  // Fetch a slightly wider window to cover leading/trailing calendar grid days
  const prevMonth = new Date(year, month - 2, 20);
  const nextMonth = new Date(year, month, 10);
  const startRange = `${prevMonth.getFullYear()}-${pad2(prevMonth.getMonth() + 1)}-${pad2(prevMonth.getDate())}T00:00`;
  const endRange = `${nextMonth.getFullYear()}-${pad2(nextMonth.getMonth() + 1)}-${pad2(nextMonth.getDate())}T23:59`;

  const monthEvents = listCalendarEvents({ start: startRange, end: endRange });
  const todayStart = `${new Date().toISOString().slice(0, 10)}T00:00`;
  const upcomingEvents = listUpcomingEvents(todayStart, 15);

  return renderCalendarContent({ year, month, monthEvents, upcomingEvents });
}

// ============================================================================
// Static & Vendor Assets
// ============================================================================

const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const NODE_MODULES_DIR = path.resolve(process.cwd(), 'node_modules');

app.get('/styles.css', () =>
  serveStaticFile(path.join(PUBLIC_DIR, 'styles.css'), 'text/css; charset=utf-8', 'no-cache'),
);
app.get('/app.js', () =>
  serveStaticFile(path.join(PUBLIC_DIR, 'app.js'), 'application/javascript; charset=utf-8', 'no-cache'),
);
app.get('/favicon.svg', () =>
  serveStaticFile(path.join(PUBLIC_DIR, 'favicon.svg'), 'image/svg+xml; charset=utf-8', 'no-cache'),
);
app.get('/vendor/htmx.min.js', () =>
  serveStaticFile(path.join(NODE_MODULES_DIR, 'htmx.org/dist/htmx.min.js'), 'application/javascript; charset=utf-8'),
);
app.get('/vendor/sse.js', () =>
  serveStaticFile(path.join(NODE_MODULES_DIR, 'htmx-ext-sse/sse.js'), 'application/javascript; charset=utf-8'),
);
app.get('/vendor/alpine.min.js', () =>
  serveStaticFile(path.join(NODE_MODULES_DIR, 'alpinejs/dist/cdn.min.js'), 'application/javascript; charset=utf-8'),
);

// ============================================================================
// Config Reload
// ============================================================================

app.post('/api/config/reload', (c) => {
  const state = loadWorkspaceConfig(undefined, { reloadEnv: true });
  if (state.missing) {
    c.header(
      'HX-Trigger',
      JSON.stringify({
        toast: { message: 'workspace.config.yaml still missing.', type: 'danger' },
      }),
    );
  } else if (state.error) {
    c.header(
      'HX-Trigger',
      JSON.stringify({
        toast: { message: `Config error: ${state.error}`, type: 'danger' },
      }),
    );
  } else {
    c.header(
      'HX-Trigger',
      JSON.stringify({
        toast: { message: 'Configuration reloaded!', type: 'success' },
        reloadPage: true,
      }),
    );
  }
  return c.text('OK');
});

// ============================================================================
// A. Launchpad (Home) + Health Checks
// ============================================================================

app.get('/', (c) => {
  const cfg = getConfig();
  return c.html(
    renderLayout({
      title: 'Launchpad',
      subtitle: 'Quick links and live health status for your local and internal developer tools.',
      activeNav: 'launchpad',
      content: renderLaunchpadView(cfg.link_groups),
    }),
  );
});

app.get('/api/health/:groupIdx/:linkIdx', async (c) => {
  const gIdx = Number.parseInt(c.req.param('groupIdx'), 10);
  const lIdx = Number.parseInt(c.req.param('linkIdx'), 10);
  const link = getConfig().link_groups[gIdx]?.links[lIdx];

  if (!link || !link.health_check) {
    return c.html(renderHealthBadge({ ok: false, latencyMs: 0, error: 'Not configured' }), 404);
  }

  const result = await checkUrlHealth(link.url);
  return c.html(renderHealthBadge(result));
});

// ============================================================================
// B. Docker Containers & Long-Running Services
// ============================================================================

app.get('/containers', async (c) => {
  const cfg = getConfig();
  const [containers, services] = await Promise.all([
    Promise.all(cfg.containers.map((item) => inspectContainer(item))),
    Promise.all(
      cfg.services.map(async (svc) => ({
        config: svc,
        snapshot: await getServiceSnapshot(svc),
      })),
    ),
  ]);

  return c.html(
    renderLayout({
      title: 'Docker & Services',
      subtitle: 'Manage local Docker containers and safely PID/PGID-tracked container dev services.',
      activeNav: 'containers',
      content: renderContainersAndServicesPage(containers, services),
    }),
  );
});

app.get('/api/containers/:id/card', async (c) => {
  const cfg = getConfig().containers.find((x) => x.id === c.req.param('id'));
  if (!cfg) return c.text('Container not configured', 404);
  const status = await inspectContainer(cfg);
  return c.html(renderContainerCard(status));
});

app.post('/api/containers/:id/:action', async (c) => {
  const cfg = getConfig().containers.find((x) => x.id === c.req.param('id'));
  const action = c.req.param('action');
  if (!cfg) return c.text('Container not configured', 404);
  if (action !== 'start' && action !== 'stop' && action !== 'restart') {
    return c.text('Invalid action', 400);
  }

  const res = await controlContainer(cfg.name, action);
  toastHeader(c, res.message, res.ok ? 'success' : 'danger');
  const status = await inspectContainer(cfg);
  return c.html(renderContainerCard(status));
});

app.post('/api/services/:id/:action', async (c) => {
  const svc = getConfig().services.find((x) => x.id === c.req.param('id'));
  const action = c.req.param('action');
  if (!svc) return c.text('Service not configured', 404);

  let result: { ok: boolean; message: string };
  if (action === 'start') {
    result = await startService(svc);
  } else if (action === 'stop') {
    result = await stopService(svc);
  } else if (action === 'restart') {
    result = await restartService(svc);
  } else {
    return c.text('Invalid action', 400);
  }

  toastHeader(c, result.message, result.ok ? 'success' : 'danger');
  const snap = await getServiceSnapshot(svc);
  return c.html(renderServiceCard(svc, snap));
});

app.get('/api/services/:id/stream', (c) => {
  const svc = getConfig().services.find((x) => x.id === c.req.param('id'));
  if (!svc) return c.text('Service not configured', 404);

  return streamSSE(c, async (stream) => {
    // Replay ring buffer so refreshing the browser preserves recent logs
    const buffered = getServiceBufferedLines(svc.id);
    for (const line of buffered) {
      await stream.writeSSE({ event: 'line', data: JSON.stringify(line) });
    }

    const unsubscribe = subscribeService(svc.id, (ev) => {
      void stream.writeSSE({ event: ev.type, data: JSON.stringify(ev.data) });
    });

    const keepAlive = setInterval(() => {
      void stream.writeSSE({ event: 'ping', data: '' });
    }, 20000);

    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        clearInterval(keepAlive);
        unsubscribe();
        resolve();
      });
    });
  });
});

// ============================================================================
// C. Remote SSH Actions
// ============================================================================

app.get('/ssh', (c) => {
  const cfg = getConfig();
  return c.html(
    renderLayout({
      title: 'Remote SSH Actions',
      subtitle: 'Run configured SSH commands remotely with on-demand password prompts held strictly in memory.',
      activeNav: 'ssh',
      content: renderSshPage(cfg.remote_actions),
    }),
  );
});

app.post('/api/ssh/clear-cache', (c) => {
  clearCachedCredentials();
  c.header(
    'HX-Trigger',
    JSON.stringify({
      toast: { message: 'Cleared all in-memory SSH credentials.', type: 'success' },
      reloadPage: true,
    }),
  );
  return c.text('OK');
});

app.post('/api/ssh/:id/run', async (c) => {
  const action = getConfig().remote_actions.find((a) => a.id === c.req.param('id'));
  if (!action) {
    return c.json({ error: 'Remote action not configured' }, 404);
  }

  let body: { password?: string; remember?: boolean } = {};
  try {
    body = await c.req.json();
  } catch {
    // empty body allowed for key/agent/cached auth
  }

  const session = runRemoteAction(action, {
    password: typeof body.password === 'string' ? body.password : undefined,
    rememberPassword: Boolean(body.remember),
  });

  return c.json({ runId: session.runId, actionName: action.name });
});

app.get('/api/ssh/runs/:runId/stream', (c) => {
  const runId = c.req.param('runId');
  const session = getSshSession(runId);
  if (!session) return c.text('SSH session not found', 404);

  return streamSSE(c, async (stream) => {
    if (session.done) {
      for (const line of session.buffer) {
        await stream.writeSSE({ event: 'line', data: JSON.stringify(line) });
      }
      await stream.writeSSE({
        event: 'status',
        data: JSON.stringify({
          done: true,
          exitCode: session.exitCode,
          message: `Completed with exit code ${session.exitCode ?? 0}.`,
        }),
      });
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        unsub?.();
        resolve();
      };

      // Capture existing buffer synchronously in the same tick as subscribing:
      // no events can be missed or duplicated between replay and live delivery.
      const replay = [...session.buffer];
      let writeChain = (async () => {
        for (const line of replay) {
          await stream.writeSSE({ event: 'line', data: JSON.stringify(line) });
        }
      })().catch(() => done());

      const unsub = subscribeSshSession(runId, (ev) => {
        writeChain = writeChain
          .then(async () => {
            if (settled) return;
            await stream.writeSSE({ event: ev.type, data: JSON.stringify(ev.data) });
            if (ev.type === 'status' && ev.data.done) {
              done();
            }
          })
          .catch(() => done());
      });

      stream.onAbort(() => {
        done();
      });
    });
  });
});

// ============================================================================
// D. Parameterized Script Runner
// ============================================================================

app.get('/scripts', (c) => {
  const cfg = getConfig();
  return c.html(
    renderLayout({
      title: 'Parameterized Scripts',
      subtitle: 'Run host or container scripts with dynamic parameter forms and secret masking.',
      activeNav: 'scripts',
      content: renderScriptsPage(cfg.scripts),
    }),
  );
});

app.post('/api/scripts/:id/run', async (c) => {
  const script = getConfig().scripts.find((s) => s.id === c.req.param('id'));
  if (!script) {
    return c.json({ error: 'Script not configured' }, 404);
  }

  let body: { inputs?: Record<string, string> } = {};
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  const res = runParameterizedScript(script, body.inputs ?? {});
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ runId: res.session.runId, scriptName: script.name });
});

function streamScriptSession(c: Context, runId: string) {
  const session = getScriptSession(runId);
  if (!session) return c.text('Script run not found', 404);

  return streamSSE(c, async (stream) => {
    if (session.done) {
      for (const line of session.buffer) {
        await stream.writeSSE({ event: 'line', data: JSON.stringify(line) });
      }
      await stream.writeSSE({
        event: 'status',
        data: JSON.stringify({
          done: true,
          exitCode: session.exitCode,
          message: `Script finished with exit code ${session.exitCode ?? 0}.`,
        }),
      });
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        unsub?.();
        resolve();
      };

      const replay = [...session.buffer];
      let writeChain = (async () => {
        for (const line of replay) {
          await stream.writeSSE({ event: 'line', data: JSON.stringify(line) });
        }
      })().catch(() => done());

      const unsub = subscribeScriptSession(runId, (ev) => {
        writeChain = writeChain
          .then(async () => {
            if (settled) return;
            await stream.writeSSE({ event: ev.type, data: JSON.stringify(ev.data) });
            if (ev.type === 'status' && ev.data.done) {
              done();
            }
          })
          .catch(() => done());
      });

      stream.onAbort(() => {
        done();
      });
    });
  });
}

app.get('/api/scripts/runs/:runId/stream', (c) => {
  return streamScriptSession(c, c.req.param('runId'));
});

app.get('/api/scripts/:id/stream', (c) => {
  const script = getConfig().scripts.find((s) => s.id === c.req.param('id'));
  if (!script) return c.text('Script not configured', 404);

  const latest = getLatestScriptSession(script.id);
  if (!latest) {
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: 'status',
        data: JSON.stringify({
          done: true,
          exitCode: null,
          message: `No runs recorded yet for "${script.name}". Click Configure & Run to execute it.`,
        }),
      });
    });
  }

  return streamScriptSession(c, latest.runId);
});

// ============================================================================
// E. Logs & README Viewer
// ============================================================================

app.get('/logs', (c) => {
  const logs = getAllLogEntries();
  const selectedId = c.req.query('id');
  return c.html(
    renderLayout({
      title: 'Log Viewer',
      subtitle: 'Tail and live-watch configured log files, service logs, and script outputs.',
      activeNav: 'logs',
      content: renderLogsPage(logs, selectedId),
    }),
  );
});

app.get('/api/logs/:id/tail', (c) => {
  const entry = getAllLogEntries().find((l) => l.id === c.req.param('id'));
  if (!entry) return c.json({ error: 'Log entry not configured' }, 404);
  const linesRaw = Number.parseInt(c.req.query('lines') || '250', 10);
  const maxLines = Number.isFinite(linesRaw) ? Math.min(Math.max(linesRaw, 20), 2000) : 250;
  return c.json(tailLogFile(entry.path, maxLines));
});

app.get('/api/logs/:id/stream', (c) => {
  const entry = getAllLogEntries().find((l) => l.id === c.req.param('id'));
  if (!entry) return c.text('Log entry not configured', 404);

  return streamSSE(c, async (stream) => {
    const stopWatching = watchLogFile(entry.path, {
      onLine: (text) => {
        void stream.writeSSE({
          event: 'line',
          data: JSON.stringify({ ts: new Date().toISOString(), stream: 'stdout', text }),
        });
      },
      onStatus: (message) => {
        void stream.writeSSE({
          event: 'status',
          data: JSON.stringify({ message }),
        });
      },
    });

    const keepAlive = setInterval(() => {
      void stream.writeSSE({ event: 'ping', data: '' });
    }, 20000);

    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        clearInterval(keepAlive);
        stopWatching();
        resolve();
      });
    });
  });
});

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
};

app.get('/api/readmes/:id/asset', (c) => {
  const readme = getConfig().readmes.find((r) => r.id === c.req.param('id'));
  if (!readme) return c.text('README not configured', 404);

  const relPath = (c.req.query('path') || '').trim();
  if (!relPath) return c.text('Asset path required', 400);

  const readmeDir = path.dirname(path.resolve(readme.path));
  const resolvedAsset = path.resolve(readmeDir, relPath);
  if (resolvedAsset !== readmeDir && !resolvedAsset.startsWith(readmeDir + path.sep)) {
    return c.text('Forbidden path', 403);
  }

  const ext = path.extname(resolvedAsset).toLowerCase();
  const mime = IMAGE_MIME_BY_EXT[ext];
  if (!mime) return c.text('Unsupported asset type', 415);

  return serveStaticFile(resolvedAsset, mime, 'no-cache');
});

app.get('/readmes', (c) => {
  const cfg = getConfig();
  const selectedId = c.req.query('id');
  return c.html(
    renderLayout({
      title: 'README Viewer',
      subtitle: 'Rendered local Markdown documentation configured in workspace.config.yaml.',
      activeNav: 'readmes',
      content: renderReadmesPage(cfg.readmes, selectedId),
    }),
  );
});

// ============================================================================
// F. Multi-Provider Git Dashboard (GitLab, GitHub, Bitbucket, Gitea, Forgejo)
// ============================================================================

app.get('/gitlab', (c) => {
  const tabRaw = c.req.query('tab');
  const mappedTab = tabRaw === 'mrs' ? 'prs' : tabRaw === 'todos' ? 'notifications' : tabRaw;
  const qs = mappedTab ? `?tab=${encodeURIComponent(mappedTab)}` : '';
  return c.redirect(`/git${qs}`, 302);
});

app.get('/git', (c) => {
  const tabRaw = c.req.query('tab') || 'issues';
  const normalizedTab = tabRaw === 'mrs' ? 'prs' : tabRaw === 'todos' ? 'notifications' : tabRaw;
  const validTabs: GitDashboardTab[] = ['issues', 'assigned', 'prs', 'notifications', 'activity'];
  const activeTab: GitDashboardTab = validTabs.includes(normalizedTab as GitDashboardTab)
    ? (normalizedTab as GitDashboardTab)
    : 'issues';

  const providers = getResolvedGitProviders();
  const configured = providers.filter((p) => p.configured);
  const defaultProvider = configured.length === 1 ? configured[0]!.id : 'all';
  const selectedProvider = c.req.query('provider') || defaultProvider;

  return c.html(
    renderLayout({
      title: 'Git Activity',
      subtitle: 'Track work items, assigned tasks, PRs/MRs, notifications, and contribution heatmaps across all configured Git providers.',
      activeNav: 'git',
      content: renderGitPage({ providers, selectedProvider, activeTab }),
    }),
  );
});

app.get('/api/git/tab/:tab', async (c) => {
  const providers = getResolvedGitProviders();
  const providerParam = c.req.query('provider') || 'all';
  const targets = getTargetProviders(providerParam);

  if (targets.length === 0) {
    return c.html(renderGitUnconfigured(providers));
  }

  const showProviderBadge = targets.length > 1;
  const tabRaw = c.req.param('tab');
  const tab = (tabRaw === 'mrs' ? 'prs' : tabRaw === 'todos' ? 'notifications' : tabRaw) as GitDashboardTab;

  try {
    if (tab === 'issues') {
      const { items, errors } = await fetchAggregatedWorkItems(providerParam);
      return c.html(renderGitWorkItemsList(items, errors, showProviderBadge));
    }
    if (tab === 'assigned') {
      const assigned = await fetchAggregatedAssigned(providerParam);
      return c.html(renderGitAssignedView(assigned, showProviderBadge));
    }
    if (tab === 'prs') {
      const { items, errors } = await fetchAggregatedPullRequests(providerParam);
      return c.html(renderGitPullRequestsList(items, errors, showProviderBadge));
    }
    if (tab === 'notifications') {
      const { items, errors } = await fetchAggregatedNotifications(providerParam);
      return c.html(renderGitNotificationsList(items, errors, showProviderBadge));
    }
    if (tab === 'activity') {
      const { heatmap, errors } = await fetchAggregatedActivity(providerParam, 20);
      return c.html(renderGitActivityView(heatmap, errors, showProviderBadge));
    }
    return c.html(`<div class="alert alert-warning">Unknown Git tab.</div>`, 400);
  } catch (err) {
    return c.html(
      `<div class="alert alert-danger">
        <strong>Git provider request failed:</strong> ${escapeHtml(err instanceof Error ? err.message : String(err))}
      </div>`,
    );
  }
});

// ============================================================================
// G1. Personal Workspace — To-Do List (tbl_todos)
// ============================================================================

app.get('/todos', (c) => {
  const filter = parseTodoFilter(c);
  const todos = listTodos(filter);
  return c.html(
    renderLayout({
      title: 'To-Do List',
      subtitle: 'Local SQLite task tracker (tbl_todos) with priority, due dates, and GitLab links.',
      activeNav: 'todos',
      content: renderTodosPage(todos, filter),
    }),
  );
});

app.get('/api/todos/list', (c) => {
  const filter = parseTodoFilter(c);
  const todos = listTodos(filter);
  return c.html(renderTodoList(todos, filter));
});

app.post('/api/todos', async (c) => {
  const body = await c.req.parseBody();
  const title = String(body.title ?? '').trim();
  if (!title) {
    toastHeader(c, 'To-Do title is required.', 'danger');
    return c.text('Title required', 400);
  }

  const priorityRaw = String(body.priority ?? 'medium');
  const priority: TodoPriority =
    priorityRaw === 'low' || priorityRaw === 'high' ? priorityRaw : 'medium';
  const dueDate = String(body.due_date ?? '').trim() || null;
  const gitlabUrl = String(body.gitlab_url ?? '').trim() || null;

  createTodo({ title, priority, due_date: dueDate, gitlab_url: gitlabUrl });

  const filter: TodoFilterState = {
    status: (String(body.filter_status ?? 'open') as TodoFilterState['status']) || 'open',
    priority: (String(body.filter_priority ?? 'all') as TodoFilterState['priority']) || 'all',
    q: '',
  };
  const todos = listTodos(filter);
  toastHeader(c, 'To-Do added.', 'success');
  return c.html(renderTodoList(todos, filter) + renderSidebarTodoCountOob(countOpenTodos()));
});

const handleAddTodoFromGit = async (c: Context) => {
  const body = await c.req.parseBody();
  const title = String(body.title ?? '').trim();
  const gitlabUrl = String(body.gitlab_url ?? '').trim() || null;

  if (!title) return c.text('Title required', 400);

  createTodo({
    title,
    priority: 'medium',
    gitlab_url: gitlabUrl,
  });

  toastHeader(c, 'Added to your To-Do list!', 'success');
  return c.html(
    `<span class="badge badge-success">&#10003; Added to To-Do</span>` +
      renderSidebarTodoCountOob(countOpenTodos()),
  );
};

app.post('/api/todos/from-git', handleAddTodoFromGit);
app.post('/api/todos/from-gitlab', handleAddTodoFromGit);

app.post('/api/todos/:id/toggle', (c) => {
  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.text('Invalid ID', 400);
  toggleTodo(id);
  const filter = parseTodoFilter(c);
  const todos = listTodos(filter);
  return c.html(renderTodoList(todos, filter) + renderSidebarTodoCountOob(countOpenTodos()));
});

app.put('/api/todos/:id', async (c) => {
  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.text('Invalid ID', 400);
  const body = await c.req.parseBody();
  const priorityRaw = String(body.priority ?? 'medium');
  const priority: TodoPriority =
    priorityRaw === 'low' || priorityRaw === 'high' ? priorityRaw : 'medium';

  updateTodo(id, {
    title: String(body.title ?? '').trim() || undefined,
    priority,
    due_date: String(body.due_date ?? '').trim() || null,
    gitlab_url: String(body.gitlab_url ?? '').trim() || null,
  });

  const filter: TodoFilterState = {
    status: (String(body.status ?? 'open') as TodoFilterState['status']) || 'open',
    priority: (String(body.priority_filter ?? 'all') as TodoFilterState['priority']) || 'all',
    q: String(body.q ?? ''),
  };
  const todos = listTodos(filter);
  toastHeader(c, 'To-Do updated.', 'success');
  return c.html(renderTodoList(todos, filter) + renderSidebarTodoCountOob(countOpenTodos()));
});

app.delete('/api/todos/:id', (c) => {
  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.text('Invalid ID', 400);
  deleteTodo(id);
  const filter = parseTodoFilter(c);
  const todos = listTodos(filter);
  toastHeader(c, 'To-Do deleted.', 'info');
  return c.html(renderTodoList(todos, filter) + renderSidebarTodoCountOob(countOpenTodos()));
});

// ============================================================================
// G2. Personal Workspace — Markdown Notes (./data/notes/*.md)
// ============================================================================

app.get('/notes', (c) => {
  const q = c.req.query('q') || '';
  const tag = c.req.query('tag') || '';
  const slug = c.req.query('slug') || '';

  const notes = listNotes({ q, tag });
  const allTags = listAllNoteTags();
  const activeSlug = slug || notes[0]?.slug || '';
  const activeNote = activeSlug ? getNote(activeSlug) : null;

  return c.html(
    renderLayout({
      title: 'Markdown Notes',
      subtitle: 'Plain .md files with YAML frontmatter stored directly in ./data/notes/.',
      activeNav: 'notes',
      content: renderNotesPage({ notes, allTags, activeNote, q, tag }),
    }),
  );
});

app.get('/api/notes/list', (c) => {
  const q = c.req.query('q') || '';
  const tag = c.req.query('tag') || '';
  const active = c.req.query('active') || '';
  const notes = listNotes({ q, tag });
  return c.html(renderNoteListItems(notes, active));
});

app.get('/api/notes/:slug', (c) => {
  const note = getNote(c.req.param('slug'));
  if (!note) return c.html(renderNoteEditorPane(null), 404);
  const notes = listNotes();
  const sidebarOob = `<div id="notes-list-container" hx-swap-oob="innerHTML">${renderNoteListItems(notes, note.slug)}</div>`;
  return c.html(renderNoteEditorPane(note) + sidebarOob);
});

app.post('/api/notes', async (c) => {
  const body = await c.req.parseBody();
  const title = String(body.title ?? '').trim() || 'Untitled Note';
  const note = createNote({
    title,
    tags: [],
    content: `# ${title}\n\n`,
  });
  const notes = listNotes();
  toastHeader(c, `Created ${note.slug}.md`, 'success');
  const sidebarOob = `<div id="notes-list-container" hx-swap-oob="innerHTML">${renderNoteListItems(notes, note.slug)}</div>`;
  return c.html(renderNoteEditorPane(note) + sidebarOob);
});

app.put('/api/notes/:slug', async (c) => {
  const slug = c.req.param('slug');
  const body = await c.req.parseBody();
  const saved = saveNote(slug, {
    title: String(body.title ?? slug),
    tags: String(body.tags ?? ''),
    content: String(body.content ?? ''),
  });
  if (!saved) return c.text('Invalid note slug', 400);

  const notes = listNotes();
  toastHeader(c, `Saved ${saved.slug}.md`, 'success');
  const sidebarOob = `<div id="notes-list-container" hx-swap-oob="innerHTML">${renderNoteListItems(notes, saved.slug)}</div>`;
  return c.html(renderNoteEditorPane(saved) + sidebarOob);
});

app.delete('/api/notes/:slug', (c) => {
  const slug = c.req.param('slug');
  deleteNote(slug);
  const notes = listNotes();
  const nextNote = notes[0] ? getNote(notes[0].slug) : null;
  toastHeader(c, `Deleted ${slug}.md`, 'info');
  const sidebarOob = `<div id="notes-list-container" hx-swap-oob="innerHTML">${renderNoteListItems(notes, nextNote?.slug)}</div>`;
  return c.html(renderNoteEditorPane(nextNote) + sidebarOob);
});

app.post('/api/notes/preview', async (c) => {
  const body = await c.req.parseBody();
  const content = String(body.content ?? '');
  return c.html(renderMarkdown(content) || '<p class="muted">Preview will appear here...</p>');
});

// ============================================================================
// G3. Personal Workspace — Calendar (tbl_calendar_events)
// ============================================================================

app.get('/calendar', (c) => {
  const monthParam = c.req.query('month');
  return c.html(
    renderLayout({
      title: 'Calendar',
      subtitle: 'Monthly schedule and upcoming agenda persisted in SQLite (tbl_calendar_events).',
      activeNav: 'calendar',
      content: renderCalendarForMonth(monthParam),
    }),
  );
});

app.post('/api/calendar', async (c) => {
  const body = await c.req.parseBody();
  const title = String(body.title ?? '').trim();
  const startAt = String(body.start_at ?? '').trim();
  if (!title || !startAt) {
    toastHeader(c, 'Title and start time are required.', 'danger');
    return c.text('Title and start_at required', 400);
  }

  createCalendarEvent({
    title,
    start_at: startAt,
    end_at: String(body.end_at ?? '').trim() || null,
    all_day: Boolean(body.all_day),
    description: String(body.description ?? '').trim() || null,
    color: String(body.color ?? '#6366f1'),
  });

  toastHeader(c, 'Event created.', 'success');
  return c.html(renderCalendarForMonth(c.req.query('month')));
});

app.put('/api/calendar/:id', async (c) => {
  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.text('Invalid ID', 400);
  const body = await c.req.parseBody();

  updateCalendarEvent(id, {
    title: String(body.title ?? '').trim() || undefined,
    start_at: String(body.start_at ?? '').trim() || undefined,
    end_at: String(body.end_at ?? '').trim() || null,
    all_day: Boolean(body.all_day),
    description: String(body.description ?? '').trim() || null,
    color: String(body.color ?? '#6366f1'),
  });

  toastHeader(c, 'Event updated.', 'success');
  return c.html(renderCalendarForMonth(c.req.query('month')));
});

app.delete('/api/calendar/:id', (c) => {
  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.text('Invalid ID', 400);
  deleteCalendarEvent(id);
  toastHeader(c, 'Event deleted.', 'info');
  return c.html(renderCalendarForMonth(c.req.query('month')));
});

// ============================================================================
// Boot Server (Local-Only Binding by Default)
// ============================================================================

const env = getServerEnv();
const server = serve(
  {
    fetch: app.fetch,
    hostname: env.host,
    port: env.port,
  },
  (info) => {
    console.log(`[navi_desk] Listening on http://${info.address}:${info.port} (local-only)`);
  },
);

const shutdown = () => {
  console.log('\n[navi_desk] Shutting down...');
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
