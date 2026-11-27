import type { LinkGroup } from '../../config.js';
import { escapeHtml, safeUrl } from '../html.js';
import { renderNamedIcon } from '../icons.js';

export interface HealthResult {
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  error?: string;
}

export function renderHealthBadge(result: HealthResult): string {
  if (result.ok) {
    const label = result.statusCode ? `${result.statusCode} · ${result.latencyMs}ms` : `${result.latencyMs}ms`;
    return `<span class="badge badge-success" title="Reachable (${escapeHtml(label)})">
      <span class="status-dot dot-green"></span>
      <span>Up</span>
    </span>`;
  }
  const detail = result.error || (result.statusCode ? `HTTP ${result.statusCode}` : 'Unreachable');
  return `<span class="badge badge-danger" title="${escapeHtml(detail)}">
    <span class="status-dot dot-red"></span>
    <span>Down</span>
  </span>`;
}

export function renderLaunchpadView(linkGroups: LinkGroup[]): string {
  if (linkGroups.length === 0) {
    return `<div class="empty-state">
      <h3>No launchpad links configured yet</h3>
      <p>Add entries under <code>link_groups</code> in <code>workspace.config.yaml</code> and click <strong>Reload Config</strong>.</p>
    </div>`;
  }

  const groupsHtml = linkGroups
    .map((group, gIdx) => {
      const cardsHtml = group.links
        .map((link, lIdx) => {
          const searchHaystack = `${group.name} ${link.name} ${link.description} ${link.url}`
            .toLowerCase()
            .replace(/"/g, '&quot;');

          const hasUrl = Boolean(link.url && link.url.trim());
          const healthSlot = !hasUrl
            ? `<span class="badge badge-warning" title="Set the corresponding environment variable in .env">Unset in .env</span>`
            : link.health_check
              ? `<span
                  hx-get="/api/health/${gIdx}/${lIdx}"
                  hx-trigger="load"
                  hx-swap="innerHTML"
                >
                  <span class="badge badge-neutral"><span class="status-dot dot-gray"></span>Checking…</span>
                </span>`
              : '';

          const linkIconHtml = link.icon
            ? `<span style="color: var(--accent); display: inline-flex;">${renderNamedIcon(link.icon, 14)}</span>`
            : '';

          if (!hasUrl) {
            return `<div
              class="link-card"
              style="opacity: 0.65; cursor: default;"
              x-show="!query || '${searchHaystack}'.includes(query.toLowerCase())"
            >
              <div class="link-card-top">
                <span class="link-card-name flex items-center gap-sm">${linkIconHtml}${escapeHtml(link.name)}</span>
                ${healthSlot}
              </div>
              ${link.description ? `<div class="link-card-desc">${escapeHtml(link.description)}</div>` : ''}
              <div class="link-card-url">Missing URL value in .env</div>
            </div>`;
          }

          return `<a
            href="${escapeHtml(safeUrl(link.url))}"
            target="_blank"
            rel="noopener noreferrer"
            class="link-card"
            x-show="!query || '${searchHaystack}'.includes(query.toLowerCase())"
          >
            <div class="link-card-top">
              <span class="link-card-name flex items-center gap-sm">${linkIconHtml}${escapeHtml(link.name)}</span>
              ${healthSlot}
            </div>
            ${link.description ? `<div class="link-card-desc">${escapeHtml(link.description)}</div>` : ''}
            <div class="link-card-url">${escapeHtml(link.url)}</div>
          </a>`;
        })
        .join('\n');

      return `<section class="section-block">
        <h2 class="section-heading">${renderNamedIcon(group.icon, 15)}<span>${escapeHtml(group.name)}</span></h2>
        <div class="grid-cards">${cardsHtml}</div>
      </section>`;
    })
    .join('\n');

  return `<div x-data="{ query: '' }">
    <div class="flex items-center justify-between gap-md" style="margin-bottom: 1.25rem; flex-wrap: wrap;">
      <input
        type="search"
        class="input"
        style="max-width: 360px; width: 100%;"
        placeholder="Filter links by name, description, or URL..."
        x-model="query"
      />
      <div class="text-xs muted">
        Health checks run asynchronously from the local server (self-signed certs allowed).
      </div>
    </div>
    ${groupsHtml}
  </div>`;
}
