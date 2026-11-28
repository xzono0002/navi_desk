import type {
  GitActivityHeatmap,
  GitNotificationItem,
  GitPullRequest,
  GitWorkItem,
  ResolvedGitProvider,
} from '../../services/git/types.js';
import { escapeHtml, formatRelativeDate, safeUrl } from '../html.js';

export type GitDashboardTab = 'issues' | 'assigned' | 'prs' | 'notifications' | 'activity';

function renderAddToTodoButton(title: string, url: string): string {
  return `<form
    hx-post="/api/todos/from-git"
    hx-swap="outerHTML"
    style="display: inline;"
  >
    <input type="hidden" name="title" value="${escapeHtml(title)}" />
    <input type="hidden" name="gitlab_url" value="${escapeHtml(url)}" />
    <button type="submit" class="btn btn-ghost btn-sm" title="Add to personal To-Do list">
      + Add to To-Do
    </button>
  </form>`;
}

function providerTypeLabel(type: string): string {
  switch (type) {
    case 'gitlab':
      return 'GitLab';
    case 'github':
      return 'GitHub';
    case 'bitbucket':
      return 'Bitbucket';
    case 'gitea':
      return 'Gitea';
    case 'forgejo':
      return 'Forgejo';
    default:
      return type;
  }
}

export function renderGitUnconfigured(providers: ResolvedGitProvider[] = []): string {
  const missingHints = providers
    .filter((p) => !p.configured)
    .map(
      (p) =>
        `<li><strong>${escapeHtml(p.name)}</strong> (${escapeHtml(providerTypeLabel(p.type))}): set <code>${escapeHtml(p.tokenEnv)}</code> in <code>.env</code>${
          (p.type === 'gitea' || p.type === 'forgejo') && !p.baseUrl ? ' and <code>base_url</code> in config' : ''
        }</li>`,
    )
    .join('');

  return `<div class="empty-state">
    <h3>No Git providers configured yet</h3>
    <p>
      Add one or more providers (<strong>GitLab</strong>, <strong>GitHub</strong>, <strong>Bitbucket</strong>,
      <strong>Gitea</strong>, or <strong>Forgejo</strong>) under <code>git.providers</code> in
      <code>workspace.config.yaml</code> and set their token variables in <code>.env</code>.
    </p>
    ${missingHints ? `<ul style="text-align: left; display: inline-block; margin-top: 0.75rem;">${missingHints}</ul>` : ''}
  </div>`;
}

export function renderGitPage(opts: {
  providers: ResolvedGitProvider[];
  selectedProvider: string; // 'all' or provider.id
  activeTab: GitDashboardTab;
}): string {
  const configuredProviders = opts.providers.filter((p) => p.configured);
  const unconfiguredProviders = opts.providers.filter((p) => !p.configured);

  if (configuredProviders.length === 0) {
    return renderGitUnconfigured(opts.providers);
  }

  const activeProviderObj =
    opts.selectedProvider !== 'all'
      ? configuredProviders.find((p) => p.id === opts.selectedProvider) ?? configuredProviders[0]!
      : null;

  const effectiveProviderId =
    configuredProviders.length === 1
      ? configuredProviders[0]!.id
      : activeProviderObj
        ? activeProviderObj.id
        : 'all';

  const prTabLabel =
    activeProviderObj?.type === 'gitlab'
      ? 'Open Merge Requests'
      : activeProviderObj
        ? 'Open Pull Requests'
        : configuredProviders.every((p) => p.type === 'gitlab')
          ? 'Open Merge Requests'
          : 'Open PRs / MRs';

  const notifTabLabel =
    activeProviderObj?.type === 'gitlab'
      ? 'GitLab To-Dos'
      : activeProviderObj?.type === 'bitbucket'
        ? 'Pending Reviews'
        : 'Notifications / To-Dos';

  const tabs: Array<{ id: GitDashboardTab; label: string }> = [
    { id: 'issues', label: 'Work Items / Issues' },
    { id: 'assigned', label: 'Assigned to Me' },
    { id: 'prs', label: prTabLabel },
    { id: 'notifications', label: notifTabLabel },
    { id: 'activity', label: 'Contribution Graph' },
  ];

  // Scalable provider selector:
  // - 1 provider: subtle summary pill
  // - 2-4 providers: clean pill bar (All + each provider)
  // - 5+ (6+ providers): compact searchable/clean dropdown so UI never wraps into a wall of pills
  let providerBarHtml = '';
  if (configuredProviders.length === 1) {
    const p = configuredProviders[0]!;
    providerBarHtml = `<div class="flex items-center gap-sm" style="margin-bottom: 0.85rem; flex-wrap: wrap;">
      <span class="badge badge-info">${escapeHtml(p.name)}</span>
      <span class="badge badge-neutral mono">${escapeHtml(providerTypeLabel(p.type))} &middot; ${p.projects.length} repo${p.projects.length === 1 ? '' : 's'}</span>
    </div>`;
  } else if (configuredProviders.length <= 4) {
    const pills = [
      `<a href="/git?provider=all&tab=${opts.activeTab}" class="btn btn-sm ${effectiveProviderId === 'all' ? 'btn-primary' : 'btn-ghost'}">All Providers (${configuredProviders.length})</a>`,
      ...configuredProviders.map(
        (p) =>
          `<a href="/git?provider=${encodeURIComponent(p.id)}&tab=${opts.activeTab}" class="btn btn-sm ${effectiveProviderId === p.id ? 'btn-primary' : 'btn-ghost'}">
            <span>${escapeHtml(p.name)}</span>
            <span class="text-xs mono" style="opacity: 0.78;">${escapeHtml(providerTypeLabel(p.type))}</span>
          </a>`,
      ),
    ].join('\n');

    providerBarHtml = `<div class="flex items-center gap-sm" style="margin-bottom: 0.9rem; flex-wrap: wrap;">${pills}</div>`;
  } else {
    const options = [
      `<option value="all" ${effectiveProviderId === 'all' ? 'selected' : ''}>All Configured Providers (${configuredProviders.length})</option>`,
      ...configuredProviders.map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" ${effectiveProviderId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} — ${escapeHtml(providerTypeLabel(p.type))} (${p.projects.length} repos)</option>`,
      ),
    ].join('\n');

    providerBarHtml = `<div class="flex items-center gap-md" style="margin-bottom: 0.9rem; flex-wrap: wrap;">
      <label class="form-label" for="git-provider-select" style="margin: 0;">Provider</label>
      <select
        id="git-provider-select"
        class="select"
        style="min-width: 280px;"
        onchange="window.location.href='/git?provider=' + encodeURIComponent(this.value) + '&tab=${opts.activeTab}'"
      >
        ${options}
      </select>
      <span class="text-xs muted mono">${configuredProviders.length} active providers</span>
    </div>`;
  }

  const unconfiguredBanner =
    unconfiguredProviders.length > 0
      ? `<div class="alert alert-info" style="margin-bottom: 0.9rem;">
          <strong>Unconfigured providers skipped:</strong>
          ${unconfiguredProviders.map((p) => `${escapeHtml(p.name)} (set <code>${escapeHtml(p.tokenEnv)}</code>)`).join(', ')}
        </div>`
      : '';

  const providerQuery = `?provider=${encodeURIComponent(effectiveProviderId)}`;

  const tabsHtml = tabs
    .map(
      (t) => `<button
        type="button"
        class="tab-btn ${t.id === opts.activeTab ? 'active' : ''}"
        hx-get="/api/git/tab/${t.id}${providerQuery}"
        hx-target="#git-tab-panel"
        hx-swap="innerHTML"
        hx-indicator="#git-loading"
        onclick="document.querySelectorAll('#git-tabs .tab-btn').forEach(b=>b.classList.remove('active')); this.classList.add('active');"
      >
        ${escapeHtml(t.label)}
      </button>`,
    )
    .join('\n');

  return `<div>
    ${unconfiguredBanner}
    ${providerBarHtml}

    <div class="flex items-center justify-between gap-sm" style="flex-wrap: wrap;">
      <div class="tabs" id="git-tabs" style="margin-bottom: 0; flex: 1;">${tabsHtml}</div>
      <span id="git-loading" class="htmx-indicator text-xs muted">Fetching from Git provider…</span>
    </div>

    <div
      id="git-tab-panel"
      class="mt-md"
      hx-get="/api/git/tab/${opts.activeTab}${providerQuery}"
      hx-trigger="load"
      hx-indicator="#git-loading"
    >
      <div class="card muted">Loading Git activity…</div>
    </div>
  </div>`;
}

export function renderGitWorkItemsList(
  items: GitWorkItem[],
  errors: string[] = [],
  showProviderBadge = false,
): string {
  const errBanner =
    errors.length > 0
      ? `<div class="alert alert-warning">${errors.map((e) => `<div>${escapeHtml(e)}</div>`).join('')}</div>`
      : '';

  if (items.length === 0) {
    return `${errBanner}<div class="empty-state">No open work items created by or assigned to you across the selected repositories.</div>`;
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
      const providerBadge = showProviderBadge
        ? `<span class="badge badge-rose">${escapeHtml(issue.providerName)}</span>`
        : '';
      const todoTitle = `[${issue.projectName} ${issue.number}] ${issue.title}`;
      return `<div class="card" style="margin-bottom: 0.65rem;">
        <div class="flex items-center justify-between gap-md" style="flex-wrap: wrap;">
          <div style="min-width: 0; flex: 1;">
            <div class="flex items-center gap-sm" style="flex-wrap: wrap; margin-bottom: 0.25rem;">
              ${providerBadge}
              <span class="badge badge-info">${escapeHtml(issue.projectName)}</span>
              <span class="mono text-xs muted">${escapeHtml(issue.number)}</span>
              ${relationBadge}
              <a href="${escapeHtml(safeUrl(issue.webUrl))}" target="_blank" rel="noopener noreferrer" style="font-weight: 600;">
                ${escapeHtml(issue.title)}
              </a>
            </div>
            <div class="flex items-center gap-sm text-xs muted" style="flex-wrap: wrap;">
              <span>Updated ${escapeHtml(formatRelativeDate(issue.updatedAt))}</span>
              ${issue.authorName ? `<span>by ${escapeHtml(issue.authorName)}</span>` : ''}
              ${labels}
            </div>
          </div>
          <div>${renderAddToTodoButton(todoTitle, issue.webUrl)}</div>
        </div>
      </div>`;
    })
    .join('\n');

  return `${errBanner}${rows}`;
}

export function renderGitPullRequestsList(
  items: GitPullRequest[],
  errors: string[] = [],
  showProviderBadge = false,
): string {
  const errBanner =
    errors.length > 0
      ? `<div class="alert alert-warning">${errors.map((e) => `<div>${escapeHtml(e)}</div>`).join('')}</div>`
      : '';

  if (items.length === 0) {
    return `${errBanner}<div class="empty-state">No open pull/merge requests found across the selected repositories.</div>`;
  }

  const rows = items
    .map((pr) => {
      const providerBadge = showProviderBadge
        ? `<span class="badge badge-rose">${escapeHtml(pr.providerName)}</span>`
        : '';
      const branchText =
        pr.sourceBranch && pr.targetBranch
          ? `<span class="mono">${escapeHtml(pr.sourceBranch)} &rarr; ${escapeHtml(pr.targetBranch)}</span><span>&middot;</span>`
          : '';
      const todoTitle = `[${pr.projectName} ${pr.number}] ${pr.title}`;
      return `<div class="card" style="margin-bottom: 0.65rem;">
        <div class="flex items-center justify-between gap-md" style="flex-wrap: wrap;">
          <div style="min-width: 0; flex: 1;">
            <div class="flex items-center gap-sm" style="flex-wrap: wrap; margin-bottom: 0.25rem;">
              ${providerBadge}
              <span class="badge badge-info">${escapeHtml(pr.projectName)}</span>
              <span class="mono text-xs muted">${escapeHtml(pr.number)}</span>
              ${pr.draft ? `<span class="badge badge-warning">Draft</span>` : ''}
              <a href="${escapeHtml(safeUrl(pr.webUrl))}" target="_blank" rel="noopener noreferrer" style="font-weight: 600;">
                ${escapeHtml(pr.title)}
              </a>
            </div>
            <div class="flex items-center gap-sm text-xs muted" style="flex-wrap: wrap;">
              ${branchText}
              <span>Updated ${escapeHtml(formatRelativeDate(pr.updatedAt))}</span>
              ${pr.authorName ? `<span>by ${escapeHtml(pr.authorName)}</span>` : ''}
            </div>
          </div>
          <div>${renderAddToTodoButton(todoTitle, pr.webUrl)}</div>
        </div>
      </div>`;
    })
    .join('\n');

  return `${errBanner}${rows}`;
}

export function renderGitAssignedView(
  data: { issues: GitWorkItem[]; pullRequests: GitPullRequest[]; errors: string[] },
  showProviderBadge = false,
): string {
  const errBanner =
    data.errors.length > 0
      ? `<div class="alert alert-warning">${data.errors.map((e) => `<div>${escapeHtml(e)}</div>`).join('')}</div>`
      : '';

  return `${errBanner}
  <div class="section-block">
    <h2 class="section-heading">Issues Assigned to Me (${data.issues.length})</h2>
    ${renderGitWorkItemsList(data.issues, [], showProviderBadge)}
  </div>
  <div class="section-block">
    <h2 class="section-heading">PRs / Merge Requests Assigned to Me (${data.pullRequests.length})</h2>
    ${renderGitPullRequestsList(data.pullRequests, [], showProviderBadge)}
  </div>`;
}

export function renderGitNotificationsList(
  items: GitNotificationItem[],
  errors: string[] = [],
  showProviderBadge = false,
): string {
  const errBanner =
    errors.length > 0
      ? `<div class="alert alert-warning">${errors.map((e) => `<div>${escapeHtml(e)}</div>`).join('')}</div>`
      : '';

  if (items.length === 0) {
    return `${errBanner}<div class="empty-state">Your notification / to-do queue is empty.</div>`;
  }

  const rows = items
    .map((item) => {
      const providerBadge = showProviderBadge
        ? `<span class="badge badge-rose">${escapeHtml(item.providerName)}</span>`
        : '';
      const todoTitle = `[${item.providerName} ${item.action}] ${item.title.slice(0, 100)}`;
      return `<div class="card" style="margin-bottom: 0.65rem;">
        <div class="flex items-center justify-between gap-md" style="flex-wrap: wrap;">
          <div style="min-width: 0; flex: 1;">
            <div class="flex items-center gap-sm" style="flex-wrap: wrap; margin-bottom: 0.25rem;">
              ${providerBadge}
              <span class="badge badge-warning">${escapeHtml(item.action)}</span>
              <span class="badge badge-neutral">${escapeHtml(item.targetType)}</span>
              <span class="text-xs muted">${escapeHtml(item.projectName)}</span>
            </div>
            <a href="${escapeHtml(safeUrl(item.targetUrl))}" target="_blank" rel="noopener noreferrer" style="font-weight: 500;">
              ${escapeHtml(item.title)}
            </a>
            <div class="text-xs muted" style="margin-top: 0.2rem;">
              ${escapeHtml(formatRelativeDate(item.createdAt))}
              ${item.authorName ? ` &middot; from ${escapeHtml(item.authorName)}` : ''}
            </div>
          </div>
          <div>${renderAddToTodoButton(todoTitle, item.targetUrl)}</div>
        </div>
      </div>`;
    })
    .join('\n');

  return `${errBanner}${rows}`;
}

export function renderGitActivityView(
  data: GitActivityHeatmap | null,
  errors: string[] = [],
  showProviderBadge = false,
): string {
  const errBanner =
    errors.length > 0
      ? `<div class="alert alert-warning">${errors.map((e) => `<div>${escapeHtml(e)}</div>`).join('')}</div>`
      : '';

  if (!data) {
    return `${errBanner}<div class="empty-state">No activity data available for the selected provider(s).</div>`;
  }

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
      ? `<p class="text-sm muted">No recent Git activity events.</p>`
      : data.recentEvents
          .map((ev) => {
            const pBadge = showProviderBadge
              ? `<span class="badge badge-info" style="margin-right: 0.35rem;">${escapeHtml(ev.providerName)}</span>`
              : '';
            return `<div style="padding: 0.55rem 0; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; gap: 1rem;">
              <div>
                ${pBadge}
                <span class="badge badge-rose" style="margin-right: 0.4rem;">${escapeHtml(ev.action)}</span>
                <span>${escapeHtml(ev.detail)}</span>
              </div>
              <span class="text-xs muted" style="white-space: nowrap;">${escapeHtml(formatRelativeDate(ev.createdAt))}</span>
            </div>`;
          })
          .join('');

  return `${errBanner}
  <div class="card" style="margin-bottom: 1rem;">
    <div class="card-header" style="flex-wrap: wrap;">
      <div>
        <h3 class="card-title">Contribution Activity — ${escapeHtml(data.user.name)} (${escapeHtml(data.providerName)})</h3>
        <div class="text-xs muted">${data.totalContributions} contributions across the last ${data.weeks.length} weeks</div>
      </div>
      <div class="flex items-center gap-sm text-xs muted">
        <span>Less</span>
        ${heatVars.map((c) => `<span style="width: 11px; height: 11px; border-radius: 2px; background: ${c}; display: inline-block;"></span>`).join('')}
        <span>More</span>
      </div>
    </div>
    <div class="heatmap-wrap">
      <svg width="${width}" height="${height}" role="img" aria-label="Git contribution heatmap">
        ${rects.join('')}
      </svg>
    </div>
  </div>

  <div class="card">
    <h3 class="card-title" style="margin-bottom: 0.65rem;">Recent Activity Feed</h3>
    ${eventsHtml}
  </div>`;
}
