import fs from 'node:fs';
import path from 'node:path';
import type { ReadmeConfig } from '../../config.js';
import { escapeHtml, renderMarkdown } from '../html.js';
import { icon } from '../icons.js';

export function renderReadmesPage(readmes: ReadmeConfig[], selectedId?: string): string {
  if (readmes.length === 0) {
    return `<div class="empty-state">
      <h3>No READMEs configured</h3>
      <p>Add Markdown file paths under <code>readmes</code> in <code>workspace.config.yaml</code>.</p>
    </div>`;
  }

  const active = readmes.find((r) => r.id === selectedId) ?? readmes[0]!;
  const tabsHtml = readmes
    .map((r) => {
      const isActive = r.id === active.id;
      return `<a href="/readmes?id=${encodeURIComponent(r.id)}" class="tab-btn ${isActive ? 'active' : ''}">
        ${escapeHtml(r.name)}
      </a>`;
    })
    .join('\n');

  const resolved = path.resolve(active.path);
  let bodyHtml = '';
  let metaHtml = `<span class="mono text-xs muted">${escapeHtml(resolved)}</span>`;

  if (!fs.existsSync(resolved)) {
    bodyHtml = `<div class="alert alert-warning">
      README file not found at <code>${escapeHtml(resolved)}</code>.
    </div>`;
  } else {
    try {
      const stat = fs.statSync(resolved);
      const rawMd = fs.readFileSync(resolved, 'utf-8');
      metaHtml = `<span class="mono text-xs muted">${escapeHtml(resolved)} &middot; updated ${escapeHtml(stat.mtime.toISOString().slice(0, 16).replace('T', ' '))}</span>`;
      bodyHtml = `<article class="prose">${renderMarkdown(rawMd, {
        resolveImageUrl: (src) =>
          `/api/readmes/${encodeURIComponent(active.id)}/asset?path=${encodeURIComponent(src)}`,
      })}</article>`;
    } catch (err) {
      bodyHtml = `<div class="alert alert-danger">
        Failed to read file: ${escapeHtml(err instanceof Error ? err.message : String(err))}
      </div>`;
    }
  }

  return `<div>
    <div class="tabs">${tabsHtml}</div>
    <div class="card">
      <div class="card-header" style="border-bottom: 1px solid var(--border); padding-bottom: 0.75rem;">
        <div>
          <h2 class="card-title">${escapeHtml(active.name)}</h2>
          ${active.description ? `<div class="text-sm muted">${escapeHtml(active.description)}</div>` : ''}
          <div style="margin-top: 0.25rem;">${metaHtml}</div>
        </div>
        <a href="/readmes?id=${encodeURIComponent(active.id)}" class="btn btn-sm">${icon('refresh', 13)} Reload</a>
      </div>
      <div style="margin-top: 1rem;">
        ${bodyHtml}
      </div>
    </div>
  </div>`;
}
