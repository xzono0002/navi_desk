import type { ResolvedLogEntry } from '../../config.js';
import type { LogTailResult } from '../../runners/logs.js';
import { escapeHtml } from '../html.js';
import { icon } from '../icons.js';

export function renderLogsPage(logs: ResolvedLogEntry[], selectedId?: string): string {
  if (logs.length === 0) {
    return `<div class="empty-state">
      <h3>No log files configured</h3>
      <p>Configure paths under <code>logs</code> (or set <code>log_file</code> on services/scripts) in <code>workspace.config.yaml</code>.</p>
    </div>`;
  }

  const active = logs.find((l) => l.id === selectedId) ?? logs[0]!;

  const tabsHtml = logs
    .map((log) => {
      const isActive = log.id === active.id;
      const sourceTag =
        log.source === 'service'
          ? '<span class="badge badge-info">svc</span>'
          : log.source === 'script'
            ? '<span class="badge badge-neutral">script</span>'
            : '';
      return `<a
        href="/logs?id=${encodeURIComponent(log.id)}"
        class="tab-btn ${isActive ? 'active' : ''}"
      >
        <span>${escapeHtml(log.name)}</span>
        ${sourceTag}
      </a>`;
    })
    .join('\n');

  return `<div>
    <div class="tabs">${tabsHtml}</div>

    <div
      class="card"
      x-data="{
        ...createStreamViewer({ maxLines: 1500 }),
        logId: '${escapeHtml(active.id)}',
        tailLines: 250,
        streaming: true,
        init() {
          this.loadTailAndStream();
        },
        async loadTailAndStream() {
          this.disconnect();
          const res = await fetch('/api/logs/' + encodeURIComponent(this.logId) + '/tail?lines=' + this.tailLines);
          if (res.ok) {
            const data = await res.json();
            this.lines = (data.lines || []).map(text => ({ text, stream: 'stdout' }));
            if (!data.exists) {
              this.lines.push({ text: '[File does not exist yet: ' + data.path + ' — watching for creation...]', stream: 'system' });
            }
            this.$nextTick(() => {
              if (this.$refs.terminal) this.$refs.terminal.scrollTop = this.$refs.terminal.scrollHeight;
            });
          }
          if (this.streaming) {
            this.connect('/api/logs/' + encodeURIComponent(this.logId) + '/stream', { reset: false });
          }
        },
        toggleStream() {
          this.streaming = !this.streaming;
          if (this.streaming) {
            this.connect('/api/logs/' + encodeURIComponent(this.logId) + '/stream', { reset: false });
          } else {
            this.disconnect();
          }
        }
      }"
      @beforeunload.window="disconnect()"
    >
      <div class="card-header" style="flex-wrap: wrap;">
        <div>
          <h2 class="card-title">${escapeHtml(active.name)}</h2>
          <div class="text-xs mono muted">${escapeHtml(active.path)}</div>
        </div>
        <div class="flex items-center gap-sm" style="flex-wrap: wrap;">
          <input
            type="search"
            class="input"
            style="width: 220px;"
            placeholder="Filter lines..."
            x-model="filter"
          />
          <select class="select" x-model.number="tailLines" @change="loadTailAndStream()">
            <option value="100">Last 100 lines</option>
            <option value="250">Last 250 lines</option>
            <option value="500">Last 500 lines</option>
            <option value="1000">Last 1000 lines</option>
          </select>
          <button type="button" class="btn btn-sm" @click="loadTailAndStream()">${icon('refresh', 13)} Refresh</button>
          <button
            type="button"
            class="btn btn-sm"
            :class="streaming ? 'btn-success' : 'btn-ghost'"
            @click="toggleStream()"
          >
            <span class="status-dot" :class="connected ? 'dot-green' : 'dot-gray'"></span>
            <span x-text="streaming ? 'Live Watching' : 'Paused'"></span>
          </button>
          <label class="flex items-center gap-sm text-xs muted" style="cursor: pointer;">
            <input type="checkbox" x-model="autoScroll" /> Auto-scroll
          </label>
        </div>
      </div>

      <div class="terminal" x-ref="terminal">
        <template x-if="getFilteredLines().length === 0">
          <span class="muted">No log lines to display.</span>
        </template>
        <template x-for="(line, idx) in getFilteredLines()" :key="idx">
          <span class="terminal-line" :class="line.stream" x-text="line.text"></span>
        </template>
      </div>
    </div>
  </div>`;
}

export function renderLogMetaSummary(tail: LogTailResult): string {
  if (!tail.exists) {
    return `<span class="badge badge-warning">Waiting for file</span>`;
  }
  const kb = (tail.size / 1024).toFixed(1);
  return `<span class="badge badge-success">${kb} KB</span>`;
}
