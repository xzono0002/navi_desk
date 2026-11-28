import {
  buildHeatmapWeeks,
  jsonFetch,
  toLocalDateKey,
  type GitActivityEvent,
  type GitActivityHeatmap,
  type GitNotificationItem,
  type GitProviderAdapter,
  type GitPullRequest,
  type GitUser,
  type GitWorkItem,
  type ResolvedGitProvider,
} from './types.js';

interface RawGiteaUser {
  id: number;
  login: string;
  full_name?: string;
  avatar_url?: string;
  html_url?: string;
}

interface RawGiteaIssue {
  id: number;
  number: number;
  title: string;
  state: string;
  html_url: string;
  updated_at: string;
  labels?: Array<{ name?: string }>;
  pull_request?: unknown;
  repository?: { full_name?: string; name?: string };
  user?: { login: string; full_name?: string };
}

interface RawGiteaPR {
  id: number;
  number: number;
  title: string;
  state: string;
  draft?: boolean;
  html_url: string;
  updated_at: string;
  head?: { ref?: string };
  base?: { ref?: string };
  user?: { login: string; full_name?: string };
}

interface RawGiteaNotification {
  id: number;
  updated_at: string;
  repository?: { full_name?: string; html_url?: string };
  subject?: { title?: string; type?: string; html_url?: string };
}

interface RawGiteaHeatmapItem {
  timestamp: number;
  contributions: number;
}

interface RawGiteaFeedItem {
  id: number;
  op_type: string;
  created: string;
  repo?: { full_name?: string };
  content?: string;
}

const userCache = new Map<string, { user: GitUser; fetchedAt: number }>();

async function gtFetch<T>(provider: ResolvedGitProvider, apiPath: string): Promise<T> {
  const base = provider.baseUrl.replace(/\/+$/, '');
  return jsonFetch<T>(`${base}/api/v1${apiPath}`, {
    Authorization: `token ${provider.token}`,
  });
}

async function getCurrentUser(provider: ResolvedGitProvider): Promise<GitUser> {
  const cached = userCache.get(provider.id);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.user;
  }
  const raw = provider.username
    ? await gtFetch<RawGiteaUser>(provider, `/users/${encodeURIComponent(provider.username)}`).catch(() =>
        gtFetch<RawGiteaUser>(provider, '/user'),
      )
    : await gtFetch<RawGiteaUser>(provider, '/user');

  const user: GitUser = {
    id: raw.id,
    username: raw.login,
    name: raw.full_name || raw.login,
    avatarUrl: raw.avatar_url,
    webUrl: raw.html_url,
  };
  userCache.set(provider.id, { user, fetchedAt: Date.now() });
  return user;
}

export const giteaAdapter: GitProviderAdapter = {
  type: 'gitea',
  label: 'Gitea / Forgejo',
  prTerm: 'Pull Requests',

  async fetchWorkItems(provider) {
    const errors: string[] = [];
    const user = await getCurrentUser(provider);
    const byId = new Map<number, GitWorkItem>();

    await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const [createdRaw, assignedRaw] = await Promise.all([
            gtFetch<RawGiteaIssue[]>(
              provider,
              `/repos/${proj.id}/issues?state=open&type=issues&created_by=${encodeURIComponent(user.username)}&limit=25`,
            ),
            gtFetch<RawGiteaIssue[]>(
              provider,
              `/repos/${proj.id}/issues?state=open&type=issues&assigned_by=${encodeURIComponent(user.username)}&limit=25`,
            ),
          ]);

          const toItem = (raw: RawGiteaIssue, relation: 'created' | 'assigned'): GitWorkItem => ({
            id: raw.id,
            number: `#${raw.number}`,
            title: raw.title,
            state: raw.state,
            webUrl: raw.html_url,
            updatedAt: raw.updated_at,
            labels: (raw.labels || []).map((l) => l.name || '').filter(Boolean),
            projectName: proj.name,
            providerName: provider.name,
            providerType: provider.type,
            relation,
            authorName: raw.user?.full_name || raw.user?.login,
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
    const [issuesRaw, prsRaw] = await Promise.all([
      gtFetch<RawGiteaIssue[]>(provider, '/repos/issues/search?state=open&type=issues&assigned=true&limit=30'),
      gtFetch<RawGiteaIssue[]>(provider, '/repos/issues/search?state=open&type=pulls&assigned=true&limit=30'),
    ]);

    return {
      issues: issuesRaw.map((i) => ({
        id: i.id,
        number: `#${i.number}`,
        title: i.title,
        state: i.state,
        webUrl: i.html_url,
        updatedAt: i.updated_at,
        labels: (i.labels || []).map((l) => l.name || '').filter(Boolean),
        projectName: i.repository?.full_name || provider.name,
        providerName: provider.name,
        providerType: provider.type,
        relation: 'assigned' as const,
        authorName: i.user?.full_name || i.user?.login,
      })),
      pullRequests: prsRaw.map((p) => ({
        id: p.id,
        number: `#${p.number}`,
        title: p.title,
        state: p.state,
        webUrl: p.html_url,
        sourceBranch: 'PR',
        targetBranch: 'base',
        updatedAt: p.updated_at,
        projectName: p.repository?.full_name || provider.name,
        providerName: provider.name,
        providerType: provider.type,
        authorName: p.user?.full_name || p.user?.login,
      })),
      errors: [],
    };
  },

  async fetchOpenPullRequests(provider) {
    const errors: string[] = [];
    const results = await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const raw = await gtFetch<RawGiteaPR[]>(provider, `/repos/${proj.id}/pulls?state=open&limit=25`);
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
              providerType: provider.type,
              authorName: pr.user?.full_name || pr.user?.login,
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
    const raw = await gtFetch<RawGiteaNotification[]>(provider, '/notifications?status-types=unread&limit=40');
    const items: GitNotificationItem[] = raw.map((n) => ({
      id: n.id,
      action: 'unread',
      targetType: n.subject?.type || 'Notification',
      title: n.subject?.title || 'Unread notification',
      createdAt: n.updated_at,
      targetUrl: n.subject?.html_url || n.repository?.html_url || provider.baseUrl,
      projectName: n.repository?.full_name || provider.name,
      providerName: provider.name,
      providerType: provider.type,
    }));
    return { items, errors: [] };
  },

  async fetchActivityHeatmap(provider, numWeeks = 20): Promise<GitActivityHeatmap> {
    const user = await getCurrentUser(provider);
    const encoded = encodeURIComponent(user.username);
    const [heatItems, feedItems] = await Promise.all([
      gtFetch<RawGiteaHeatmapItem[]>(provider, `/users/${encoded}/heatmap`).catch(() => [] as RawGiteaHeatmapItem[]),
      gtFetch<RawGiteaFeedItem[]>(provider, `/users/${encoded}/activities/feeds?limit=30`).catch(
        () => [] as RawGiteaFeedItem[],
      ),
    ]);

    const countsByDay = new Map<string, number>();
    for (const item of heatItems) {
      const day = toLocalDateKey(new Date(item.timestamp * 1000));
      countsByDay.set(day, (countsByDay.get(day) ?? 0) + item.contributions);
    }

    const { weeks, totalContributions } = buildHeatmapWeeks(countsByDay, numWeeks);
    const recentEvents: GitActivityEvent[] = feedItems.slice(0, 30).map((f) => ({
      id: f.id,
      action: f.op_type.replace(/_/g, ' '),
      detail: `${f.repo?.full_name || ''}${f.content ? ` — ${f.content.slice(0, 120)}` : ''}`.trim(),
      createdAt: f.created,
      providerName: provider.name,
    }));

    return {
      user,
      providerName: provider.name,
      weeks,
      totalContributions,
      recentEvents,
    };
  },
};
