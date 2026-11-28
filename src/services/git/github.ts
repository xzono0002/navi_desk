import {
  buildHeatmapWeeks,
  jsonFetch,
  type GitActivityEvent,
  type GitActivityHeatmap,
  type GitNotificationItem,
  type GitProviderAdapter,
  type GitPullRequest,
  type GitUser,
  type GitWorkItem,
  type ResolvedGitProvider,
} from './types.js';

interface RawGitHubUser {
  id: number;
  login: string;
  name?: string | null;
  avatar_url?: string;
  html_url?: string;
}

interface RawGitHubIssue {
  id: number;
  number: number;
  title: string;
  state: string;
  html_url: string;
  updated_at: string;
  labels?: Array<{ name?: string } | string>;
  pull_request?: unknown;
  repository_url?: string;
  user?: { login: string };
}

interface RawGitHubPR {
  id: number;
  number: number;
  title: string;
  state: string;
  draft?: boolean;
  html_url: string;
  updated_at: string;
  head?: { ref?: string };
  base?: { ref?: string };
  user?: { login: string };
}

interface RawGitHubNotification {
  id: string;
  reason: string;
  updated_at: string;
  repository?: { full_name?: string; html_url?: string };
  subject?: { title?: string; type?: string; url?: string };
}

interface RawGitHubEvent {
  id: string;
  type: string;
  created_at: string;
  repo?: { name?: string };
  payload?: {
    action?: string;
    size?: number;
    commits?: Array<{ message?: string }>;
    ref?: string;
    issue?: { title?: string };
    pull_request?: { title?: string };
  };
}

const userCache = new Map<string, { user: GitUser; fetchedAt: number }>();

function apiBase(provider: ResolvedGitProvider): string {
  const raw = (provider.baseUrl || 'https://api.github.com').replace(/\/+$/, '');
  if (raw === 'https://github.com' || raw === 'http://github.com') {
    return 'https://api.github.com';
  }
  return raw;
}

async function ghFetch<T>(provider: ResolvedGitProvider, apiPath: string): Promise<T> {
  return jsonFetch<T>(`${apiBase(provider)}${apiPath}`, {
    Authorization: `Bearer ${provider.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  });
}

async function getCurrentUser(provider: ResolvedGitProvider): Promise<GitUser> {
  const cached = userCache.get(provider.id);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.user;
  }
  const raw = provider.username
    ? await ghFetch<RawGitHubUser>(provider, `/users/${encodeURIComponent(provider.username)}`).catch(() =>
        ghFetch<RawGitHubUser>(provider, '/user'),
      )
    : await ghFetch<RawGitHubUser>(provider, '/user');

  const user: GitUser = {
    id: raw.id,
    username: raw.login,
    name: raw.name || raw.login,
    avatarUrl: raw.avatar_url,
    webUrl: raw.html_url,
  };
  userCache.set(provider.id, { user, fetchedAt: Date.now() });
  return user;
}

function extractLabels(labels?: Array<{ name?: string } | string>): string[] {
  if (!labels) return [];
  return labels.map((l) => (typeof l === 'string' ? l : l.name || '')).filter(Boolean);
}

function repoNameFromUrl(url?: string): string {
  if (!url) return 'GitHub';
  const match = url.match(/\/repos\/([^/]+\/[^/]+)/);
  return match?.[1] || 'GitHub';
}

function apiUrlToWebUrl(apiUrl?: string, repoHtmlUrl?: string): string {
  if (!apiUrl) return repoHtmlUrl || 'https://github.com';
  return apiUrl
    .replace('https://api.github.com/repos/', 'https://github.com/')
    .replace('/pulls/', '/pull/');
}

export const githubAdapter: GitProviderAdapter = {
  type: 'github',
  label: 'GitHub',
  prTerm: 'Pull Requests',

  async fetchWorkItems(provider) {
    const errors: string[] = [];
    const user = await getCurrentUser(provider);
    const byId = new Map<number, GitWorkItem>();

    await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const [createdRaw, assignedRaw] = await Promise.all([
            ghFetch<RawGitHubIssue[]>(
              provider,
              `/repos/${proj.id}/issues?state=open&creator=${encodeURIComponent(user.username)}&per_page=25&sort=updated&direction=desc`,
            ),
            ghFetch<RawGitHubIssue[]>(
              provider,
              `/repos/${proj.id}/issues?state=open&assignee=${encodeURIComponent(user.username)}&per_page=25&sort=updated&direction=desc`,
            ),
          ]);

          const toItem = (raw: RawGitHubIssue, relation: 'created' | 'assigned'): GitWorkItem => ({
            id: raw.id,
            number: `#${raw.number}`,
            title: raw.title,
            state: raw.state,
            webUrl: raw.html_url,
            updatedAt: raw.updated_at,
            labels: extractLabels(raw.labels),
            projectName: proj.name,
            providerName: provider.name,
            providerType: 'github',
            relation,
            authorName: raw.user?.login,
          });

          for (const raw of createdRaw) {
            if (raw.pull_request) continue;
            byId.set(raw.id, toItem(raw, 'created'));
          }
          for (const raw of assignedRaw) {
            if (raw.pull_request) continue;
            const existing = byId.get(raw.id);
            if (existing) {
              existing.relation = existing.relation === 'created' ? 'both' : 'assigned';
            } else {
              byId.set(raw.id, toItem(raw, 'assigned'));
            }
          }
        } catch (err) {
          errors.push(`${provider.name} / ${proj.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }),
    );

    const items = Array.from(byId.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { items, errors };
  },

  async fetchAssignedToMe(provider) {
    const user = await getCurrentUser(provider);
    const [issuesSearch, prsSearch] = await Promise.all([
      ghFetch<{ items: RawGitHubIssue[] }>(
        provider,
        `/search/issues?q=${encodeURIComponent(`is:open is:issue assignee:${user.username}`)}&sort=updated&order=desc&per_page=30`,
      ),
      ghFetch<{ items: RawGitHubIssue[] }>(
        provider,
        `/search/issues?q=${encodeURIComponent(`is:open is:pr assignee:${user.username}`)}&sort=updated&order=desc&per_page=30`,
      ),
    ]);

    return {
      issues: (issuesSearch.items || []).map((i) => ({
        id: i.id,
        number: `#${i.number}`,
        title: i.title,
        state: i.state,
        webUrl: i.html_url,
        updatedAt: i.updated_at,
        labels: extractLabels(i.labels),
        projectName: repoNameFromUrl(i.repository_url),
        providerName: provider.name,
        providerType: 'github' as const,
        relation: 'assigned' as const,
        authorName: i.user?.login,
      })),
      pullRequests: (prsSearch.items || []).map((p) => ({
        id: p.id,
        number: `#${p.number}`,
        title: p.title,
        state: p.state,
        webUrl: p.html_url,
        sourceBranch: 'PR',
        targetBranch: 'base',
        updatedAt: p.updated_at,
        projectName: repoNameFromUrl(p.repository_url),
        providerName: provider.name,
        providerType: 'github' as const,
        authorName: p.user?.login,
      })),
      errors: [],
    };
  },

  async fetchOpenPullRequests(provider) {
    const errors: string[] = [];
    const results = await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const raw = await ghFetch<RawGitHubPR[]>(
            provider,
            `/repos/${proj.id}/pulls?state=open&per_page=25&sort=updated&direction=desc`,
          );
          return raw.map(
            (pr): GitPullRequest => ({
              id: pr.id,
              number: `#${pr.number}`,
              title: pr.title,
              state: pr.state,
              draft: pr.draft,
              webUrl: pr.html_url,
              sourceBranch: pr.head?.ref || '',
              targetBranch: pr.base?.ref || '',
              updatedAt: pr.updated_at,
              projectName: proj.name,
              providerName: provider.name,
              providerType: 'github',
              authorName: pr.user?.login,
            }),
          );
        } catch (err) {
          errors.push(`${provider.name} / ${proj.name}: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        }
      }),
    );

    const items = results.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { items, errors };
  },

  async fetchNotifications(provider) {
    const raw = await ghFetch<RawGitHubNotification[]>(provider, '/notifications?per_page=40');
    const items: GitNotificationItem[] = raw.map((n) => ({
      id: n.id,
      action: n.reason,
      targetType: n.subject?.type || 'Notification',
      title: n.subject?.title || 'Unread notification',
      createdAt: n.updated_at,
      targetUrl: apiUrlToWebUrl(n.subject?.url, n.repository?.html_url),
      projectName: n.repository?.full_name || provider.name,
      providerName: provider.name,
      providerType: 'github',
    }));
    return { items, errors: [] };
  },

  async fetchActivityHeatmap(provider, numWeeks = 20): Promise<GitActivityHeatmap> {
    const user = await getCurrentUser(provider);
    const encoded = encodeURIComponent(user.username);
    const pages = await Promise.all([
      ghFetch<RawGitHubEvent[]>(provider, `/users/${encoded}/events?per_page=100&page=1`),
      ghFetch<RawGitHubEvent[]>(provider, `/users/${encoded}/events?per_page=100&page=2`).catch(
        () => [] as RawGitHubEvent[],
      ),
      ghFetch<RawGitHubEvent[]>(provider, `/users/${encoded}/events?per_page=100&page=3`).catch(
        () => [] as RawGitHubEvent[],
      ),
    ]);

    const allEvents = pages.flat();
    const countsByDay = new Map<string, number>();

    for (const ev of allEvents) {
      const day = ev.created_at.slice(0, 10);
      const weight = ev.type === 'PushEvent' && ev.payload?.size ? Math.min(ev.payload.size, 10) : 1;
      countsByDay.set(day, (countsByDay.get(day) ?? 0) + weight);
    }

    const { weeks, totalContributions } = buildHeatmapWeeks(countsByDay, numWeeks);
    const recentEvents: GitActivityEvent[] = allEvents.slice(0, 30).map((ev) => {
      const repo = ev.repo?.name || '';
      let detail = repo;
      if (ev.type === 'PushEvent') {
        const msg = ev.payload?.commits?.[0]?.message?.split('\n')[0] || '';
        const ref = (ev.payload?.ref || '').replace('refs/heads/', '');
        detail = `${repo} (${ref}): ${msg || `${ev.payload?.size ?? 1} commit(s)`}`;
      } else if (ev.payload?.pull_request?.title) {
        detail = `${repo} — ${ev.payload.pull_request.title}`;
      } else if (ev.payload?.issue?.title) {
        detail = `${repo} — ${ev.payload.issue.title}`;
      }
      return {
        id: ev.id,
        action: ev.type.replace(/Event$/, ''),
        detail,
        createdAt: ev.created_at,
        providerName: provider.name,
      };
    });

    return {
      user,
      providerName: provider.name,
      weeks,
      totalContributions,
      recentEvents,
    };
  },
};
