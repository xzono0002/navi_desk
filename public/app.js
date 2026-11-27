// Lightweight client helpers for Navi Desk (Alpine + HTMX glue)

window.themeControls = function () {
  const VALID_THEMES = ['wired-dusk', 'wired-dawn', 'macchiato', 'daylight'];
  const getInitialTheme = () => {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr && VALID_THEMES.includes(attr)) return attr;
    try {
      const saved = localStorage.getItem('wsh_theme');
      if (saved && VALID_THEMES.includes(saved)) return saved;
    } catch {
      // ignore storage restrictions
    }
    return 'wired-dusk';
  };

  const getInitialScanlines = () => {
    const attr = document.documentElement.getAttribute('data-scanlines');
    if (attr === 'off') return false;
    if (attr === 'on') return true;
    try {
      return localStorage.getItem('wsh_scanlines') !== 'off';
    } catch {
      return true;
    }
  };

  return {
    theme: getInitialTheme(),
    scanlines: getInitialScanlines(),
    setTheme(next) {
      const target = VALID_THEMES.includes(next) ? next : 'wired-dusk';
      this.theme = target;
      document.documentElement.setAttribute('data-theme', target);
      try {
        localStorage.setItem('wsh_theme', target);
      } catch {
        // ignore
      }
    },
    toggleScanlines() {
      this.scanlines = !this.scanlines;
      const mode = this.scanlines ? 'on' : 'off';
      document.documentElement.setAttribute('data-scanlines', mode);
      try {
        localStorage.setItem('wsh_scanlines', mode);
      } catch {
        // ignore
      }
    },
  };
};

window.toastStore = function () {
  return {
    toasts: [],
    add(detail) {
      const id = Date.now() + Math.random();
      const toast = {
        id,
        message: typeof detail === 'string' ? detail : detail?.message || 'Done',
        type: detail?.type || 'info',
      };
      this.toasts.push(toast);
      setTimeout(() => this.remove(id), 3800);
    },
    remove(id) {
      this.toasts = this.toasts.filter((t) => t.id !== id);
    },
  };
};

// Bridge HTMX HX-Trigger custom events (e.g. "toast" or "reloadPage")
document.addEventListener('htmx:afterOnLoad', () => {
  // No-op hook; custom triggers handled below
});

document.body.addEventListener('reloadPage', () => {
  window.location.reload();
});

// Helper to stream SSE lines cleanly into a terminal container with auto-scroll & keyword filter
window.createStreamViewer = function (opts = {}) {
  return {
    es: null,
    connected: false,
    autoScroll: true,
    filter: '',
    lines: [],
    maxLines: opts.maxLines || 1000,

    connect(url, connectOpts = {}) {
      this.disconnect();
      if (!url) return;
      if (connectOpts.reset !== false) {
        this.lines = [];
      }
      const es = new EventSource(url);
      this.es = es;
      this.connected = true;

      es.onopen = () => {
        this.connected = true;
      };

      es.addEventListener('line', (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          this.pushLine(payload);
          if (typeof connectOpts.onLine === 'function') {
            connectOpts.onLine(payload);
          }
        } catch {
          const fallback = { text: ev.data, stream: 'stdout' };
          this.pushLine(fallback);
          if (typeof connectOpts.onLine === 'function') {
            connectOpts.onLine(fallback);
          }
        }
      });

      es.addEventListener('status', (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          if (payload.message) {
            this.pushLine({ text: payload.message, stream: 'system' });
          }
          if (typeof connectOpts.onStatus === 'function') {
            connectOpts.onStatus(payload);
          }
          if (payload.done) {
            this.disconnect();
          }
        } catch {
          // ignore
        }
      });

      es.onerror = () => {
        this.connected = false;
      };
    },

    disconnect() {
      if (this.es) {
        this.es.close();
        this.es = null;
      }
      this.connected = false;
    },

    pushLine(entry) {
      this.lines.push(entry);
      if (this.lines.length > this.maxLines) {
        this.lines.splice(0, this.lines.length - this.maxLines);
      }
      if (this.autoScroll) {
        this.$nextTick(() => {
          const el = this.$refs.terminal;
          if (el) el.scrollTop = el.scrollHeight;
        });
      }
    },

    clear() {
      this.lines = [];
    },

    getFilteredLines() {
      const q = (this.filter || '').trim().toLowerCase();
      if (!q) return this.lines;
      return this.lines.filter((l) => (l.text || '').toLowerCase().includes(q));
    },
  };
};
