import type {
  ActivityHeatmapData,
  GitLabIssue,
  GitLabMergeRequest,
  GitLabTodoItem,
} from '../../services/gitlab.js';
import { escapeHtml, formatRelativeDate, safeUrl } from '../html.js';

export type GitLabTab = 'issues' | 'assigned' | 'mrs' | 'todos' | 'activity';

function renderAddToTodoButton(title: string, gitlabUrl: string): string {
  return `<form
    hx-post="/api/todos/from-gitlab"
    hx-swap="outerHTML"
    style="display: inline;"
  >
    <input type="hidden" name="title" value="${escapeHtml(title)}" />
    <input type="hidden" name="gitlab_url" value="${escapeHtml(gitlabUrl)}" />
    <button type="submit" class="btn btn-ghost btn-sm" title="Add to personal To-Do list">
      + Add to To-Do
    </button>
  </form>`;
}

export function renderGitLabUnconfigured(): string {
  return `<div class="empty-state">
    <h3>GitLab integration not configured</h3>
    <p>
      Set <code>GITLAB_BASE_URL</code>, <code>GITLAB_TOKEN</code> (Personal Access Token with <code>read_api</code> scope),
      and optionally <code>GITLAB_USERNAME</code> in <code>.env</code>, and list your repositories under
      <code>gitlab.projects</code> in <code>workspace.config.yaml</code>.
    </p>
  </div>`;
}

export function renderGitLabPage(activeTab: GitLabTab = 'issues', configured: boolean): string {
  if (!configured) {
    return renderGitLabUnconfigured();
  }

  const tabs: Array<{ id: GitLabTab; label: string }> = [
    { id: 'issues', label: 'Work Items / Issues' },
    { id: 'assigned', label: 'Assigned to Me' },
    { id: 'mrs', label: 'Open Merge Requests' },
    { id: 'todos', label: 'GitLab To-Dos' },
    { id: 'activity', label: 'Contribution Graph' },
  ];

  const tabsHtml = tabs
    .map(
      (t) => `<button
        type="button"
        class="tab-btn ${t.id === activeTab ? 'active' : ''}"
        hx-get="/api/gitlab/tab/${t.id}"
        hx-target="#gitlab-tab-panel"
        hx-swap="innerHTML"
        hx-indicator="#gitlab-loading"
        onclick="document.querySelectorAll('#gitlab-tabs .tab-btn').forEach(b=>b.classList.remove('active')); this.classList.add('active');"
      >
        ${escapeHtml(t.label)}
      </button>`,
    )
    .join('\n');

  return `<div>
    <div class="flex items-center justify-between gap-sm" style="flex-wrap: wrap;">
      <div class="tabs" id="gitlab-tabs" style="margin-bottom: 0; flex: 1;">${tabsHtml}</div>
      <span id="gitlab-loading" class="htmx-indicator text-xs muted">Fetching from GitLab…</span>
    </div>

    <div
      id="gitlab-tab-panel"
      class="mt-md"
      hx-get="/api/gitlab/tab/${activeTab}"
      hx-trigger="load"
      hx-indicator="#gitlab-loading"
    >
      <div class="card muted">Loading GitLab data…</div>
    </div>
  </div>`;
}

export function renderGitLabIssuesList(items: GitLabIssue[], errors: string[] = []): string {
  const errBanner =
    errors.length > 0
      ? `<div class="alert alert-warning">${errors.map((e) => `<div>${escapeHtml(e)}</div>`).join('')}</div>`
      : '';

  if (items.length === 0) {
    return `${errBanner}<div class="empty-state">No open work items created by or assigned to you across configured GitLab projects.</div>`;
  }

  const rows = items
    .map((issue) => {
      const labels = (issue.labels || [])
        .slice(0, 4)
        .map((l) => `<span class="badge badge-neutral">${escapeHtml(l)}</span>`)
        .join(' ');
      const relationBadge =
        issue.relation === 'both'
          ? `<span class="badge badge-success">Created &amp; Assigned</span>`
          : issue.relation === 'created'
            ? `<span class="badge badge-neutral">Created by me</span>`
            : issue.relation === 'assigned'
              ? `<span class="badge badge-warning">Assigned to me</span>`
              : '';
      const todoTitle = `[${issue.projectName} #${issue.iid}] ${issue.title}`;
      return `<div class="card" style="margin-bottom: 0.65rem;">
        <div class="flex items-center justify-between gap-md" style="flex-wrap: wrap;">
          <div style="min-width: 0; flex: 1;">
            <div class="flex items-center gap-sm" style="flex-wrap: wrap; margin-bottom: 0.25rem;">
              <span class="badge badge-info">${escapeHtml(issue.projectName)}</span>
              <span class="mono text-xs muted">#${issue.iid}</span>
              ${relationBadge}
              <a href="${escapeHtml(safeUrl(issue.web_url))}" target="_blank" rel="noopener noreferrer" style="font-weight: 600;">
                ${escapeHtml(issue.title)}
              </a>
            </div>
            <div class="flex items-center gap-sm text-xs muted" style="flex-wrap: wrap;">
              <span>Updated ${escapeHtml(formatRelativeDate(issue.updated_at))}</span>
              ${issue.author ? `<span>by ${escapeHtml(issue.author.name)}</span>` : ''}
              ${labels}
            </div>
          </div>
          <div>${renderAddToTodoButton(todoTitle, issue.web_url)}</div>
        </div>
      </div>`;
    })
    .join('\n');

  return `${errBanner}${rows}`;
}

export function renderGitLabMergeRequestsList(items: GitLabMergeRequest[], errors: string[] = []): string {
  const errBanner =
    errors.length > 0
      ? `<div class="alert alert-warning">${errors.map((e) => `<div>${escapeHtml(e)}</div>`).join('')}</div>`
      : '';

  if (items.length === 0) {
    return `${errBanner}<div class="empty-state">No open merge requests found across configured GitLab projects.</div>`;
  }

  const rows = items
    .map((mr) => {
      const todoTitle = `[MR !${mr.iid}] ${mr.title}`;
      return `<div class="card" style="margin-bottom: 0.65rem;">
        <div class="flex items-center justify-between gap-md" style="flex-wrap: wrap;">
          <div style="min-width: 0; flex: 1;">
            <div class="flex items-center gap-sm" style="flex-wrap: wrap; margin-bottom: 0.25rem;">
              <span class="badge badge-info">${escapeHtml(mr.projectName)}</span>
              <span class="mono text-xs muted">!${mr.iid}</span>
              ${mr.draft ? `<span class="badge badge-warning">Draft</span>` : ''}
              <a href="${escapeHtml(safeUrl(mr.web_url))}" target="_blank" rel="noopener noreferrer" style="font-weight: 600;">
                ${escapeHtml(mr.title)}
              </a>
            </div>
            <div class="flex items-center gap-sm text-xs muted" style="flex-wrap: wrap;">
              <span class="mono">${escapeHtml(mr.source_branch)} &rarr; ${escapeHtml(mr.target_branch)}</span>
              <span>&middot; Updated ${escapeHtml(formatRelativeDate(mr.updated_at))}</span>
              ${mr.author ? `<span>by ${escapeHtml(mr.author.name)}</span>` : ''}
            </div>
          </div>
          <div>${renderAddToTodoButton(todoTitle, mr.web_url)}</div>
        </div>
      </div>`;
    })
    .join('\n');

  return `${errBanner}${rows}`;
}

export function renderGitLabAssignedView(data: {
  issues: GitLabIssue[];
  mergeRequests: GitLabMergeRequest[];
}): string {
  return `<div class="section-block">
    <h2 class="section-heading">Issues Assigned to Me (${data.issues.length})</h2>
    ${renderGitLabIssuesList(data.issues)}
  </div>
  <div class="section-block">
    <h2 class="section-heading">Merge Requests Assigned to Me (${data.mergeRequests.length})</h2>
    ${renderGitLabMergeRequestsList(data.mergeRequests)}
  </div>`;
}

export function renderGitLabTodosList(items: GitLabTodoItem[]): string {
  if (items.length === 0) {
    return `<div class="empty-state">Your GitLab To-Do queue is empty.</div>`;
  }

  return items
    .map((item) => {
      const projectName = item.project?.name_with_namespace || item.project?.path_with_namespace || 'GitLab';
      const todoTitle = `[GitLab ${item.action_name}] ${item.body.slice(0, 100)}`;
      return `<div class="card" style="margin-bottom: 0.65rem;">
        <div class="flex items-center justify-between gap-md" style="flex-wrap: wrap;">
          <div style="min-width: 0; flex: 1;">
            <div class="flex items-center gap-sm" style="flex-wrap: wrap; margin-bottom: 0.25rem;">
              <span class="badge badge-warning">${escapeHtml(item.action_name)}</span>
              <span class="badge badge-neutral">${escapeHtml(item.target_type)}</span>
              <span class="text-xs muted">${escapeHtml(projectName)}</span>
            </div>
            <a href="${escapeHtml(safeUrl(item.target_url))}" target="_blank" rel="noopener noreferrer" style="font-weight: 500;">
              ${escapeHtml(item.body)}
            </a>
            <div class="text-xs muted" style="margin-top: 0.2rem;">
              ${escapeHtml(formatRelativeDate(item.created_at))}
              ${item.author ? ` &middot; from ${escapeHtml(item.author.name)}` : ''}
            </div>
          </div>
          <div>${renderAddToTodoButton(todoTitle, item.target_url)}</div>
        </div>
      </div>`;
    })
    .join('\n');
}

export function renderGitLabActivityView(data: ActivityHeatmapData): string {
  const heatVars = ['var(--heat-0)', 'var(--heat-1)', 'var(--heat-2)', 'var(--heat-3)', 'var(--heat-4)'];
  const cellSize = 14;
  const gap = 3;
  const width = data.weeks.length * (cellSize + gap) + 10;
  const height = 7 * (cellSize + gap) + 10;

  const rects: string[] = [];
  data.weeks.forEach((week, wIdx) => {
    week.forEach((day, dIdx) => {
      const x = wIdx * (cellSize + gap) + 4;
      const y = dIdx * (cellSize + gap) + 4;
      const fill = heatVars[day.level] ?? heatVars[0];
      rects.push(
        `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="3" style="fill: ${fill};">
          <title>${escapeHtml(day.date)}: ${day.count} contribution${day.count === 1 ? '' : 's'}</title>
        </rect>`,
      );
    });
  });

  const eventsHtml =
    data.recentEvents.length === 0
      ? `<p class="text-sm muted">No recent GitLab activity events.</p>`
      : data.recentEvents
          .map((ev) => {
            const detail = ev.push_data?.commit_title
              ? `${ev.push_data.commit_count ?? 1} commit(s) to ${ev.push_data.ref ?? ''}: ${ev.push_data.commit_title}`
              : ev.target_title || ev.target_type || '';
            return `<div style="padding: 0.55rem 0; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; gap: 1rem;">
              <div>
                <span class="badge badge-rose" style="margin-right: 0.4rem;">${escapeHtml(ev.action_name)}</span>
                <span>${escapeHtml(detail)}</span>
              </div>
              <span class="text-xs muted" style="white-space: nowrap;">${escapeHtml(formatRelativeDate(ev.created_at))}</span>
            </div>`;
          })
          .join('');

  return `<div class="card" style="margin-bottom: 1rem;">
    <div class="card-header" style="flex-wrap: wrap;">
      <div>
        <h3 class="card-title">Contribution Activity — ${escapeHtml(data.user.name)} (@${escapeHtml(data.user.username)})</h3>
        <div class="text-xs muted">${data.totalContributions} contributions across the last ${data.weeks.length} weeks</div>
      </div>
      <div class="flex items-center gap-sm text-xs muted">
        <span>Less</span>
        ${heatVars.map((c) => `<span style="width: 11px; height: 11px; border-radius: 2px; background: ${c}; display: inline-block;"></span>`).join('')}
        <span>More</span>
      </div>
    </div>
    <div class="heatmap-wrap">
      <svg width="${width}" height="${height}" role="img" aria-label="GitLab contribution heatmap">
        ${rects.join('')}
      </svg>
    </div>
  </div>

  <div class="card">
    <h3 class="card-title" style="margin-bottom: 0.65rem;">Recent Activity Feed</h3>
    ${eventsHtml}
  </div>`;
}
