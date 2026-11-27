import { findLogEntryIdForPath, type ServiceConfig } from '../../config.js';
import type { ContainerStatus, ServiceRuntimeSnapshot } from '../../runners/docker.js';
import { escapeHtml } from '../html.js';
import { icon } from '../icons.js';

export function renderContainerCard(c: ContainerStatus): string {
  const badgeClass =
    c.state === 'running'
      ? 'badge-success'
      : c.state === 'not_found' || c.state === 'error'
        ? 'badge-warning'
        : 'badge-danger';
  const dotClass =
    c.state === 'running'
      ? 'dot-green'
      : c.state === 'not_found' || c.state === 'error'
        ? 'dot-amber'
        : 'dot-red';

  return `<div class="card" id="container-card-${escapeHtml(c.id)}">
    <div class="card-header">
      <div>
        <h3 class="card-title">${escapeHtml(c.label)}</h3>
        <div class="text-xs mono muted">${escapeHtml(c.name)}</div>
      </div>
      <span class="badge ${badgeClass}">
        <span class="status-dot ${dotClass}"></span>
        <span>${escapeHtml(c.state)}</span>
      </span>
    </div>
    ${c.description ? `<p class="text-sm muted" style="margin: 0 0 0.65rem;">${escapeHtml(c.description)}</p>` : ''}
    ${c.image ? `<div class="text-xs mono muted" style="margin-bottom: 0.75rem;">image: ${escapeHtml(c.image)}</div>` : ''}
    ${c.error ? `<div class="text-xs" style="color: var(--warn-text); margin-bottom: 0.75rem;">${escapeHtml(c.error)}</div>` : ''}

    <div class="flex items-center gap-sm" style="flex-wrap: wrap;">
      <button
        type="button"
        class="btn btn-success btn-sm"
        ${c.running ? 'disabled' : ''}
        hx-post="/api/containers/${encodeURIComponent(c.id)}/start"
        hx-target="#container-card-${escapeHtml(c.id)}"
        hx-swap="outerHTML"
      >
        ${icon('play', 13)} Start
      </button>
      <button
        type="button"
        class="btn btn-danger btn-sm"
        ${!c.running ? 'disabled' : ''}
        hx-post="/api/containers/${encodeURIComponent(c.id)}/stop"
        hx-target="#container-card-${escapeHtml(c.id)}"
        hx-swap="outerHTML"
      >
        ${icon('stop', 13)} Stop
      </button>
      <button
        type="button"
        class="btn btn-sm"
        hx-post="/api/containers/${encodeURIComponent(c.id)}/restart"
        hx-target="#container-card-${escapeHtml(c.id)}"
        hx-swap="outerHTML"
      >
        ${icon('refresh', 13)} Restart
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        hx-get="/api/containers/${encodeURIComponent(c.id)}/card"
        hx-target="#container-card-${escapeHtml(c.id)}"
        hx-swap="outerHTML"
        title="Refresh status"
      >
        Refresh
      </button>
    </div>
  </div>`;
}

export function renderServiceCard(svc: ServiceConfig, snap: ServiceRuntimeSnapshot): string {
  const isRunning = snap.status === 'running' || snap.status === 'starting';
  const badgeClass =
    snap.status === 'running'
      ? 'badge-success'
      : snap.status === 'starting' || snap.status === 'stopping'
        ? 'badge-warning'
        : 'badge-neutral';
  const dotClass =
    snap.status === 'running'
      ? 'dot-green'
      : snap.status === 'starting' || snap.status === 'stopping'
        ? 'dot-amber'
        : 'dot-gray';

  const pidMeta =
    snap.containerPid !== null
      ? `<span class="badge badge-info mono">PID ${snap.containerPid}${snap.containerPgid ? ` / PGID ${snap.containerPgid}` : ''}</span>`
      : '';

  const portMeta = svc.port ? `<span class="badge badge-neutral mono">:${svc.port}</span>` : '';

  return `<div class="card" id="service-card-${escapeHtml(svc.id)}">
    <div class="card-header" style="flex-wrap: wrap;">
      <div>
        <h3 class="card-title">${escapeHtml(svc.name)}</h3>
        <div class="text-xs mono muted">container: ${escapeHtml(svc.container)}${svc.workdir ? ` · ${escapeHtml(svc.workdir)}` : ''}</div>
      </div>
      <div class="flex items-center gap-sm">
        ${portMeta}
        ${pidMeta}
        <span class="badge ${badgeClass}">
          <span class="status-dot ${dotClass}"></span>
          <span>${escapeHtml(snap.status)}</span>
        </span>
      </div>
    </div>

    ${svc.description ? `<p class="text-sm muted" style="margin: 0 0 0.5rem;">${escapeHtml(svc.description)}</p>` : ''}
    <div class="text-xs mono muted" style="margin-bottom: 0.75rem; background: var(--bg-base); padding: 0.4rem 0.6rem; border-radius: 6px; border: 1px solid var(--border);">
      $ ${escapeHtml(svc.command)}
    </div>

    <div class="flex items-center justify-between gap-sm" style="flex-wrap: wrap;">
      <div class="flex items-center gap-sm" style="flex-wrap: wrap;">
        <button
          type="button"
          class="btn btn-success btn-sm"
          ${isRunning ? 'disabled' : ''}
          hx-post="/api/services/${encodeURIComponent(svc.id)}/start"
          hx-target="#service-card-${escapeHtml(svc.id)}"
          hx-swap="outerHTML"
        >
          ${icon('play', 13)} Start
        </button>
        <button
          type="button"
          class="btn btn-danger btn-sm"
          ${!isRunning ? 'disabled' : ''}
          hx-post="/api/services/${encodeURIComponent(svc.id)}/stop"
          hx-target="#service-card-${escapeHtml(svc.id)}"
          hx-swap="outerHTML"
        >
          ${icon('stop', 13)} Safe Stop
        </button>
        <button
          type="button"
          class="btn btn-sm"
          hx-post="/api/services/${encodeURIComponent(svc.id)}/restart"
          hx-target="#service-card-${escapeHtml(svc.id)}"
          hx-swap="outerHTML"
        >
          ${icon('refresh', 13)} Restart
        </button>
      </div>

      <div class="flex items-center gap-sm">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          @click="$dispatch('open-service-stream', { id: '${escapeHtml(svc.id)}', name: '${escapeHtml(svc.name)}' })"
        >
          ${icon('terminal', 13)} Live Output (${snap.lineCount})
        </button>
        ${(() => {
          const logId = findLogEntryIdForPath(svc.log_file);
          return logId
            ? `<a href="/logs?id=${encodeURIComponent(logId)}" class="btn btn-ghost btn-sm">Log File</a>`
            : '';
        })()}
      </div>
    </div>
  </div>`;
}

export function renderContainersAndServicesPage(
  containers: ContainerStatus[],
  services: Array<{ config: ServiceConfig; snapshot: ServiceRuntimeSnapshot }>,
): string {
  const containersHtml =
    containers.length === 0
      ? `<div class="empty-state">No Docker containers configured under <code>containers</code> in <code>workspace.config.yaml</code>.</div>`
      : `<div class="grid-cards">${containers.map(renderContainerCard).join('\n')}</div>`;

  const servicesHtml =
    services.length === 0
      ? `<div class="empty-state">No long-running services configured under <code>services</code> in <code>workspace.config.yaml</code>.</div>`
      : `<div class="grid-2">${services.map((s) => renderServiceCard(s.config, s.snapshot)).join('\n')}</div>`;

  return `<div
    x-data="{
      ...createStreamViewer({ maxLines: 800 }),
      activeServiceId: null,
      activeServiceName: '',
      openStream(detail) {
        this.activeServiceId = detail.id;
        this.activeServiceName = detail.name;
        this.connect('/api/services/' + encodeURIComponent(detail.id) + '/stream');
      },
      closeStream() {
        this.disconnect();
        this.activeServiceId = null;
        this.activeServiceName = '';
      }
    }"
    @open-service-stream.window="openStream($event.detail)"
    @beforeunload.window="disconnect()"
  >
    <section class="section-block">
      <div class="flex items-center justify-between" style="margin-bottom: 0.75rem;">
        <h2 class="section-heading" style="margin: 0;">Docker Containers</h2>
        <a href="/containers" class="btn btn-ghost btn-sm">${icon('refresh', 13)} Refresh All</a>
      </div>
      ${containersHtml}
    </section>

    <section class="section-block">
      <div class="flex items-center justify-between" style="margin-bottom: 0.75rem;">
        <h2 class="section-heading" style="margin: 0;">Long-Running Services (Container PID/PGID Tracked)</h2>
      </div>
      ${servicesHtml}
    </section>

    <section class="section-block" x-show="activeServiceId" x-cloak>
      <div class="card">
        <div class="card-header" style="flex-wrap: wrap;">
          <div class="flex items-center gap-sm">
            <span class="status-dot" :class="connected ? 'dot-green' : 'dot-gray'"></span>
            <h3 class="card-title">Live Output: <span x-text="activeServiceName"></span></h3>
          </div>
          <div class="flex items-center gap-sm">
            <input type="search" class="input" style="width: 200px;" placeholder="Filter output..." x-model="filter" />
            <label class="flex items-center gap-sm text-xs muted">
              <input type="checkbox" x-model="autoScroll" /> Auto-scroll
            </label>
            <button type="button" class="btn btn-ghost btn-sm" @click="clear()">Clear</button>
            <button type="button" class="btn btn-ghost btn-sm" @click="closeStream()">Close</button>
          </div>
        </div>
        <div class="terminal" x-ref="terminal">
          <template x-if="getFilteredLines().length === 0">
            <span class="muted">Waiting for service output...</span>
          </template>
          <template x-for="(line, idx) in getFilteredLines()" :key="idx">
            <span class="terminal-line" :class="line.stream" x-text="line.text"></span>
          </template>
        </div>
      </div>
    </section>
  </div>`;
}
