import { getConfigState, getServerEnv } from '../config.js';
import { countOpenTodos } from '../db.js';
import { escapeHtml } from './html.js';
import { icon } from './icons.js';

export type NavSection =
  | 'launchpad'
  | 'containers'
  | 'scripts'
  | 'ssh'
  | 'logs'
  | 'readmes'
  | 'gitlab'
  | 'todos'
  | 'notes'
  | 'calendar';

interface NavItem {
  id: NavSection;
  label: string;
  href: string;
  icon: string;
  badge?: string;
}

export interface LayoutOptions {
  title: string;
  activeNav: NavSection;
  content: string;
  subtitle?: string;
  actionsHtml?: string;
}

function renderNavLink(item: NavItem, activeNav: NavSection): string {
  const activeClass = item.id === activeNav ? 'nav-link active' : 'nav-link';
  const badgeHtml = item.badge ? `<span class="nav-badge">${item.badge}</span>` : '';
  return `<a href="${item.href}" class="${activeClass}">
    <span class="nav-icon">${item.icon}</span>
    <span class="nav-label">${escapeHtml(item.label)}</span>
    ${badgeHtml}
  </a>`;
}

export function renderLayout(opts: LayoutOptions): string {
  const state = getConfigState();
  const env = getServerEnv();
  const openTodos = countOpenTodos();

  const workspaceNav: NavItem[] = [
    { id: 'launchpad', label: 'Launchpad', href: '/', icon: icon('launchpad') },
    { id: 'containers', label: 'Docker & Services', href: '/containers', icon: icon('containers') },
    { id: 'scripts', label: 'Scripts', href: '/scripts', icon: icon('scripts') },
    { id: 'ssh', label: 'Remote SSH', href: '/ssh', icon: icon('ssh') },
    { id: 'logs', label: 'Logs', href: '/logs', icon: icon('logs') },
    { id: 'readmes', label: 'READMEs', href: '/readmes', icon: icon('readmes') },
    { id: 'gitlab', label: 'GitLab', href: '/gitlab', icon: icon('gitlab') },
  ];

  const personalNav: NavItem[] = [
    {
      id: 'todos',
      label: 'To-Do List',
      href: '/todos',
      icon: icon('todos'),
      badge: openTodos > 0 ? `<span id="sidebar-todo-count">${openTodos}</span>` : '<span id="sidebar-todo-count"></span>',
    },
    { id: 'notes', label: 'Notes', href: '/notes', icon: icon('notes') },
    { id: 'calendar', label: 'Calendar', href: '/calendar', icon: icon('calendar') },
  ];

  let configBanner = '';
  if (state.missing) {
    configBanner = `<div class="alert alert-warning">
      <div>
        <strong>Configuration file missing:</strong> Copy <code>workspace.config.example.yaml</code> to
        <code>workspace.config.yaml</code> and <code>.env.sample</code> to <code>.env</code>, then click
        <strong>Reload Config</strong>.
      </div>
    </div>`;
  } else if (state.error) {
    configBanner = `<div class="alert alert-danger">
      <div>
        <strong>Configuration error in <code>workspace.config.yaml</code>:</strong> ${escapeHtml(state.error)}
      </div>
    </div>`;
  } else if (state.missingEnvVars.length > 0) {
    configBanner = `<div class="alert alert-info">
      <div>
        <strong>Unset environment variables:</strong>
        ${state.missingEnvVars.map((v) => `<code>${escapeHtml(v)}</code>`).join(', ')}
        (define these in <code>.env</code> and reload config).
      </div>
    </div>`;
  }

  return `<!DOCTYPE html>
<html lang="en" data-theme="wired-dusk" data-scanlines="on">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.title)} — ${escapeHtml(state.config.app.title)}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=2" />
  <script>
    (function () {
      var valid = { 'wired-dusk': 1, 'wired-dawn': 1, 'macchiato': 1, 'daylight': 1 };
      try {
        var saved = localStorage.getItem('wsh_theme');
        document.documentElement.setAttribute('data-theme', valid[saved] ? saved : 'wired-dusk');
        var scan = localStorage.getItem('wsh_scanlines');
        document.documentElement.setAttribute('data-scanlines', scan === 'off' ? 'off' : 'on');
      } catch (e) {
        document.documentElement.setAttribute('data-theme', 'wired-dusk');
        document.documentElement.setAttribute('data-scanlines', 'on');
      }
    })();
  </script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    rel="stylesheet"
    href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&display=swap"
  />
  <link rel="stylesheet" href="/styles.css" />
  <script src="/vendor/htmx.min.js" defer></script>
  <script src="/vendor/sse.js" defer></script>
  <script src="/app.js" defer></script>
  <script src="/vendor/alpine.min.js" defer></script>
</head>
<body x-data="toastStore()" @toast.window="add($event.detail)">
  <div class="crt-scanlines" aria-hidden="true"></div>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="sidebar-brand">
        <a href="/" class="brand-link">
          <svg
            class="navi-emblem"
            width="38"
            height="38"
            viewBox="0 0 48 48"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <!-- Outer terminal frame -->
            <rect
              x="3"
              y="3"
              width="42"
              height="42"
              rx="7"
              stroke="var(--border-strong, #6b5b8c)"
              stroke-width="1.25"
            />
            <!-- Overhead power lines (drawn behind pole) -->
            <path
              d="M4 17C9 20 12 18 15 15M33 15C36 18 39 20 44 17M4 25C10 28 14 25 18 22M30 22C34 25 38 28 44 25"
              stroke="var(--text-secondary, #b4a9c9)"
              stroke-width="1.15"
              opacity="0.85"
            />
            <!-- Main utility pole & crossarms -->
            <path
              d="M24 8V43M13 15H35M16 22H32"
              stroke="var(--accent, #c7a4ff)"
              stroke-width="1.8"
              stroke-linecap="square"
            />
            <!-- Insulator pins -->
            <path
              d="M15 13V15M33 13V15M18 20V22M30 20V22"
              stroke="var(--accent-rose, #f4a7c1)"
              stroke-width="1.6"
            />
            <!-- Live transformer indicator -->
            <circle class="emblem-node" cx="24" cy="29" r="2.3" fill="var(--ok, #8cf0df)" />
          </svg>
          <div>
            <div class="brand-title">${escapeHtml(state.config.app.title)}</div>
            <div class="brand-subtitle">${escapeHtml(state.config.app.subtitle)}</div>
          </div>
        </a>
        <span class="protocol-badge" title="Local-only developer control plane">NAVI // DESK</span>
      </div>

      <nav class="sidebar-nav">
        <div class="nav-group-label">Control Plane</div>
        ${workspaceNav.map((n) => renderNavLink(n, opts.activeNav)).join('\n')}

        <div class="nav-group-label" style="margin-top: 1.25rem;">Personal</div>
        ${personalNav.map((n) => renderNavLink(n, opts.activeNav)).join('\n')}
      </nav>

      <div class="sidebar-footer">
        <div class="local-pill" title="Bound strictly to local loopback">
          <span class="local-pill-left">
            <span class="status-dot dot-green"></span>
            <span>${escapeHtml(env.host)}:${env.port}</span>
          </span>
          <span class="local-pill-tag">LOCAL</span>
        </div>

        <div class="theme-panel" x-data="themeControls()">
          <div class="theme-panel-row">
            <label for="theme-selector" class="theme-panel-label">Theme</label>
            <button
              type="button"
              class="scanline-toggle"
              :class="{ 'is-on': scanlines }"
              @click="toggleScanlines()"
              title="Toggle subtle CRT scanline overlay"
              x-text="scanlines ? 'CRT: ON' : 'CRT: OFF'"
            >CRT: ON</button>
          </div>
          <select
            id="theme-selector"
            class="theme-select"
            aria-label="Select color theme"
            x-model="theme"
            @change="setTheme(theme)"
          >
            <option value="wired-dusk">Wired Dusk (Pastel Goth Dark)</option>
            <option value="wired-dawn">Wired Dawn (Pastel Goth Light)</option>
            <option value="macchiato">Macchiato (Cozy Slate Dark)</option>
            <option value="daylight">Daylight (Modern Light)</option>
          </select>
        </div>

        <button
          type="button"
          class="btn btn-ghost btn-sm full-width"
          hx-post="/api/config/reload"
          hx-swap="none"
          title="Reload workspace.config.yaml without restarting"
        >
          ${icon('refresh', 13)} Reload Config
        </button>
      </div>
    </aside>

    <main class="main-content">
      <header class="page-header">
        <div>
          <h1 class="page-title">${escapeHtml(opts.title)}</h1>
          ${opts.subtitle ? `<p class="page-subtitle">${escapeHtml(opts.subtitle)}</p>` : ''}
        </div>
        ${opts.actionsHtml ? `<div class="page-actions">${opts.actionsHtml}</div>` : ''}
      </header>

      ${configBanner}

      <div class="page-body">
        ${opts.content}
      </div>
    </main>
  </div>

  <!-- Toast Stack -->
  <div class="toast-container" aria-live="polite">
    <template x-for="t in toasts" :key="t.id">
      <div class="toast" :class="'toast-' + (t.type || 'info')" x-text="t.message" @click="remove(t.id)"></div>
    </template>
  </div>
</body>
</html>`;
}
