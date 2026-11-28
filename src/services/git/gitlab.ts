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

interface RawGitLabUser {
  id: number;
  username: string;
  name: string;
  avatar_url?: string;
  web_url?: string;
}

interface RawGitLabIssue {
  id: number;
  iid: number;
  title: string;
  state: string;
  web_url: string;
  updated_at: string;
  labels: string[];
  references?: { full?: string };
  author?: { name: string; username: string };
}

interface RawGitLabMR {
  id: number;
  iid: number;
  title: string;
  state: string;
  draft?: boolean;
  web_url: string;
  source_branch: string;
  target_branch: string;
  updated_at: string;
  references?: { full?: string };
  author?: { name: string; username: string };
}

interface RawGitLabTodo {
  id: number;
  action_name: string;
  target_type: string;
  body: string;
  created_at: string;
  target_url: string;
  project?: { name_with_namespace?: string; path_with_namespace?: string };
  author?: { name: string; username: string };
}

interface RawGitLabEvent {
  id: number;
  action_name: string;
  target_type: string | null;
  target_title: string | null;
  created_at: string;
  push_data?: {
    commit_count?: number;
    ref?: string;
    commit_title?: string;
  };
}

const userCache = new Map<string, { user: GitUser; fetchedAt: number }>();

async function glFetch<T>(provider: ResolvedGitProvider, apiPath: string): Promise<T> {
  const base = (provider.baseUrl || 'https://gitlab.com').replace(/\/+$/, '');
  return jsonFetch<T>(`${base}/api/v4${apiPath}`, {
    'PRIVATE-TOKEN': provider.token,
  });
}

async function getCurrentUser(provider: ResolvedGitProvider): Promise<GitUser> {
  const cached = userCache.get(provider.id);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.user;
  }

  let raw: RawGitLabUser | undefined;
  if (provider.username) {
    const users = await glFetch<RawGitLabUser[]>(
      provider,
      `/users?username=${encodeURIComponent(provider.username)}`,
    );
    raw = users[0];
  }
  if (!raw) {
    raw = await glFetch<RawGitLabUser>(provider, '/user');
  }

  const user: GitUser = {
    id: raw.id,
    username: raw.username,
    name: raw.name,
    avatarUrl: raw.avatar_url,
    webUrl: raw.web_url,
  };
  userCache.set(provider.id, { user, fetchedAt: Date.now() });
  return user;
}

export const gitlabAdapter: GitProviderAdapter = {
  type: 'gitlab',
  label: 'GitLab',
  prTerm: 'Merge Requests',

  async fetchWorkItems(provider) {
    const errors: string[] = [];
    const user = await getCurrentUser(provider);
    const byId = new Map<number, GitWorkItem>();

    await Promise.all(
      provider.projects.map(async (proj) => {
        const encoded = encodeURIComponent(proj.id);
        try {
          const [createdRaw, assignedRaw] = await Promise.all([
            glFetch<RawGitLabIssue[]>(
              provider,
              `/projects/${encoded}/issues?state=opened&author_id=${user.id}&per_page=25&order_by=updated_at&sort=desc`,
            ),
            glFetch<RawGitLabIssue[]>(
              provider,
              `/projects/${encoded}/issues?state=opened&assignee_id=${user.id}&per_page=25&order_by=updated_at&sort=desc`,
            ),
          ]);

          const toItem = (raw: RawGitLabIssue, relation: 'created' | 'assigned'): GitWorkItem => ({
            id: raw.id,
            number: `#${raw.iid}`,
            title: raw.title,
            state: raw.state,
            webUrl: raw.web_url,
            updatedAt: raw.updated_at,
            labels: raw.labels ?? [],
            projectName: proj.name,
            providerName: provider.name,
            providerType: 'gitlab',
            relation,
            authorName: raw.author?.name,
          });

          for (const raw of createdRaw) {
            byId.set(raw.id, toItem(raw, 'created'));
          }
          for (const raw of assignedRaw) {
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
    const [issuesRaw, mrsRaw] = await Promise.all([
      glFetch<RawGitLabIssue[]>(
        provider,
        '/issues?scope=assigned_to_me&state=opened&per_page=30&order_by=updated_at&sort=desc',
      ),
      glFetch<RawGitLabMR[]>(
        provider,
        '/merge_requests?scope=assigned_to_me&state=opened&per_page=30&order_by=updated_at&sort=desc',
      ),
    ]);

    return {
      issues: issuesRaw.map((i) => ({
        id: i.id,
        number: `#${i.iid}`,
        title: i.title,
        state: i.state,
        webUrl: i.web_url,
        updatedAt: i.updated_at,
        labels: i.labels ?? [],
        projectName: i.references?.full?.split('#')[0] || provider.name,
        providerName: provider.name,
        providerType: 'gitlab' as const,
        relation: 'assigned' as const,
        authorName: i.author?.name,
      })),
      pullRequests: mrsRaw.map((m) => ({
        id: m.id,
        number: `!${m.iid}`,
        title: m.title,
        state: m.state,
        draft: m.draft,
        webUrl: m.web_url,
        sourceBranch: m.source_branch,
        targetBranch: m.target_branch,
        updatedAt: m.updated_at,
        projectName: m.references?.full?.split('!')[0] || provider.name,
        providerName: provider.name,
        providerType: 'gitlab' as const,
        authorName: m.author?.name,
      })),
      errors: [],
    };
  },

  async fetchOpenPullRequests(provider) {
    const errors: string[] = [];
    const results = await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const raw = await glFetch<RawGitLabMR[]>(
            provider,
            `/projects/${encodeURIComponent(proj.id)}/merge_requests?state=opened&per_page=25&order_by=updated_at&sort=desc`,
          );
          return raw.map(
            (m): GitPullRequest => ({
              id: m.id,
              number: `!${m.iid}`,
              title: m.title,
              state: m.state,
              draft: m.draft,
              webUrl: m.web_url,
              sourceBranch: m.source_branch,
              targetBranch: m.target_branch,
              updatedAt: m.updated_at,
              projectName: proj.name,
              providerName: provider.name,
              providerType: 'gitlab',
              authorName: m.author?.name,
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
    const raw = await glFetch<RawGitLabTodo[]>(provider, '/todos?state=pending&per_page=40');
    const items: GitNotificationItem[] = raw.map((t) => ({
      id: t.id,
      action: t.action_name,
      targetType: t.target_type,
      title: t.body,
      createdAt: t.created_at,
      targetUrl: t.target_url,
      projectName: t.project?.name_with_namespace || t.project?.path_with_namespace || provider.name,
      providerName: provider.name,
      providerType: 'gitlab',
      authorName: t.author?.name,
    }));
    return { items, errors: [] };
  },

  async fetchActivityHeatmap(provider, numWeeks = 20): Promise<GitActivityHeatmap> {
    const user = await getCurrentUser(provider);
    const afterDate = new Date();
    afterDate.setDate(afterDate.getDate() - numWeeks * 7);
    const afterIso = afterDate.toISOString().slice(0, 10);

    const pages = await Promise.all([
      glFetch<RawGitLabEvent[]>(provider, `/users/${user.id}/events?per_page=100&page=1&after=${afterIso}`),
      glFetch<RawGitLabEvent[]>(provider, `/users/${user.id}/events?per_page=100&page=2&after=${afterIso}`).catch(
        () => [] as RawGitLabEvent[],
      ),
      glFetch<RawGitLabEvent[]>(provider, `/users/${user.id}/events?per_page=100&page=3&after=${afterIso}`).catch(
        () => [] as RawGitLabEvent[],
      ),
    ]);

    const allEvents = pages.flat();
    const countsByDay = new Map<string, number>();

    for (const ev of allEvents) {
      const day = toLocalDateKey(ev.created_at);
      const weight =
        ev.push_data?.commit_count && ev.push_data.commit_count > 0 ? ev.push_data.commit_count : 1;
      countsByDay.set(day, (countsByDay.get(day) ?? 0) + weight);
    }

    const { weeks, totalContributions } = buildHeatmapWeeks(countsByDay, numWeeks);
    const recentEvents: GitActivityEvent[] = allEvents.slice(0, 30).map((ev) => ({
      id: ev.id,
      action: ev.action_name,
      detail: ev.push_data?.commit_title
        ? `${ev.push_data.commit_count ?? 1} commit(s) to ${ev.push_data.ref ?? ''}: ${ev.push_data.commit_title}`
        : ev.target_title || ev.target_type || '',
      createdAt: ev.created_at,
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
