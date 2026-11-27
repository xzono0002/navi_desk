import { getConfig, getServerEnv, type GitLabProjectConfig } from '../config.js';

export interface GitLabUser {
  id: number;
  username: string;
  name: string;
  avatar_url?: string;
  web_url?: string;
}

export interface GitLabIssue {
  id: number;
  iid: number;
  title: string;
  state: string;
  web_url: string;
  updated_at: string;
  labels: string[];
  projectName: string;
  relation?: 'created' | 'assigned' | 'both';
  author?: { name: string; username: string };
  assignees?: Array<{ name: string; username: string }>;
}

export interface GitLabMergeRequest {
  id: number;
  iid: number;
  title: string;
  state: string;
  draft?: boolean;
  web_url: string;
  source_branch: string;
  target_branch: string;
  updated_at: string;
  projectName: string;
  author?: { name: string; username: string };
}

export interface GitLabTodoItem {
  id: number;
  action_name: string;
  target_type: string;
  body: string;
  state: string;
  created_at: string;
  target_url: string;
  project?: { name_with_namespace?: string; path_with_namespace?: string };
  author?: { name: string; username: string };
}

export interface GitLabEvent {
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

export interface ActivityHeatmapData {
  user: GitLabUser;
  weeks: Array<Array<{ date: string; count: number; level: 0 | 1 | 2 | 3 | 4 }>>;
  totalContributions: number;
  recentEvents: GitLabEvent[];
}

export function isGitLabConfigured(): boolean {
  const env = getServerEnv();
  return Boolean(
    env.gitlabBaseUrl &&
      env.gitlabToken &&
      !env.gitlabToken.includes('replace-with-your-token'),
  );
}

async function gitlabFetch<T>(apiPath: string): Promise<T> {
  const env = getServerEnv();
  if (!env.gitlabBaseUrl || !env.gitlabToken) {
    throw new Error('GitLab is not configured. Set GITLAB_BASE_URL and GITLAB_TOKEN in .env.');
  }

  const url = `${env.gitlabBaseUrl}/api/v4${apiPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(url, {
      headers: {
        'PRIVATE-TOKEN': env.gitlabToken,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`GitLab API ${res.status}: ${body.slice(0, 180) || res.statusText}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

let cachedUser: { user: GitLabUser; fetchedAt: number } | null = null;

export async function getCurrentGitLabUser(): Promise<GitLabUser> {
  if (cachedUser && Date.now() - cachedUser.fetchedAt < 5 * 60 * 1000) {
    return cachedUser.user;
  }
  const env = getServerEnv();
  if (env.gitlabUsername) {
    const users = await gitlabFetch<GitLabUser[]>(
      `/users?username=${encodeURIComponent(env.gitlabUsername)}`,
    );
    if (users[0]) {
      cachedUser = { user: users[0], fetchedAt: Date.now() };
      return users[0];
    }
  }
  const me = await gitlabFetch<GitLabUser>('/user');
  cachedUser = { user: me, fetchedAt: Date.now() };
  return me;
}

export async function fetchProjectIssues(
  projects: GitLabProjectConfig[] = getConfig().gitlab.projects,
): Promise<{ items: GitLabIssue[]; errors: string[] }> {
  const errors: string[] = [];
  const user = await getCurrentGitLabUser();
  const byId = new Map<number, GitLabIssue>();

  await Promise.all(
    projects.map(async (proj) => {
      const encodedId = encodeURIComponent(proj.id);
      try {
        const [createdRaw, assignedRaw] = await Promise.all([
          gitlabFetch<Omit<GitLabIssue, 'projectName'>[]>(
            `/projects/${encodedId}/issues?state=opened&author_id=${user.id}&per_page=25&order_by=updated_at&sort=desc`,
          ),
          gitlabFetch<Omit<GitLabIssue, 'projectName'>[]>(
            `/projects/${encodedId}/issues?state=opened&assignee_id=${user.id}&per_page=25&order_by=updated_at&sort=desc`,
          ),
        ]);

        for (const item of createdRaw) {
          byId.set(item.id, { ...item, projectName: proj.name, relation: 'created' });
        }
        for (const item of assignedRaw) {
          const existing = byId.get(item.id);
          if (existing) {
            existing.relation = existing.relation === 'created' ? 'both' : 'assigned';
          } else {
            byId.set(item.id, { ...item, projectName: proj.name, relation: 'assigned' });
          }
        }
      } catch (err) {
        errors.push(`${proj.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
  );

  const items = Array.from(byId.values()).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return { items, errors };
}

export async function fetchAssignedToMe(): Promise<{
  issues: GitLabIssue[];
  mergeRequests: GitLabMergeRequest[];
}> {
  const [issuesRaw, mrsRaw] = await Promise.all([
    gitlabFetch<Array<Omit<GitLabIssue, 'projectName'> & { references?: { full?: string } }>>(
      '/issues?scope=assigned_to_me&state=opened&per_page=30&order_by=updated_at&sort=desc',
    ),
    gitlabFetch<Array<Omit<GitLabMergeRequest, 'projectName'> & { references?: { full?: string } }>>(
      '/merge_requests?scope=assigned_to_me&state=opened&per_page=30&order_by=updated_at&sort=desc',
    ),
  ]);

  return {
    issues: issuesRaw.map((i) => ({
      ...i,
      projectName: i.references?.full?.split('#')[0] || 'GitLab',
    })),
    mergeRequests: mrsRaw.map((m) => ({
      ...m,
      projectName: m.references?.full?.split('!')[0] || 'GitLab',
    })),
  };
}

export async function fetchProjectMergeRequests(
  projects: GitLabProjectConfig[] = getConfig().gitlab.projects,
): Promise<{ items: GitLabMergeRequest[]; errors: string[] }> {
  const errors: string[] = [];
  const results = await Promise.all(
    projects.map(async (proj) => {
      try {
        const raw = await gitlabFetch<Omit<GitLabMergeRequest, 'projectName'>[]>(
          `/projects/${encodeURIComponent(proj.id)}/merge_requests?state=opened&per_page=25&order_by=updated_at&sort=desc`,
        );
        return raw.map((item) => ({ ...item, projectName: proj.name }));
      } catch (err) {
        errors.push(`${proj.name}: ${err instanceof Error ? err.message : String(err)}`);
        return [];
      }
    }),
  );

  const items = results.flat().sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return { items, errors };
}

export async function fetchGitLabTodos(): Promise<GitLabTodoItem[]> {
  return gitlabFetch<GitLabTodoItem[]>('/todos?state=pending&per_page=40');
}

export async function fetchActivityHeatmap(numWeeks = 20): Promise<ActivityHeatmapData> {
  const user = await getCurrentGitLabUser();

  const afterDate = new Date();
  afterDate.setDate(afterDate.getDate() - numWeeks * 7);
  const afterIso = afterDate.toISOString().slice(0, 10);

  // Fetch up to 3 pages of events (up to 300 events)
  const pages = await Promise.all([
    gitlabFetch<GitLabEvent[]>(
      `/users/${user.id}/events?per_page=100&page=1&after=${afterIso}`,
    ),
    gitlabFetch<GitLabEvent[]>(
      `/users/${user.id}/events?per_page=100&page=2&after=${afterIso}`,
    ).catch(() => [] as GitLabEvent[]),
    gitlabFetch<GitLabEvent[]>(
      `/users/${user.id}/events?per_page=100&page=3&after=${afterIso}`,
    ).catch(() => [] as GitLabEvent[]),
  ]);

  const allEvents = pages.flat();
  const countsByDay = new Map<string, number>();

  for (const ev of allEvents) {
    const day = ev.created_at.slice(0, 10);
    const weight = ev.push_data?.commit_count && ev.push_data.commit_count > 0 ? ev.push_data.commit_count : 1;
    countsByDay.set(day, (countsByDay.get(day) ?? 0) + weight);
  }

  // Align grid to Sunday start
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() - (numWeeks * 7 - 1) - today.getDay());

  const weeks: ActivityHeatmapData['weeks'] = [];
  let totalContributions = 0;

  const cursor = new Date(start);
  for (let w = 0; w < numWeeks; w++) {
    const week: Array<{ date: string; count: number; level: 0 | 1 | 2 | 3 | 4 }> = [];
    for (let d = 0; d < 7; d++) {
      const iso = cursor.toISOString().slice(0, 10);
      const count = countsByDay.get(iso) ?? 0;
      totalContributions += count;
      const level: 0 | 1 | 2 | 3 | 4 =
        count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 9 ? 3 : 4;
      week.push({ date: iso, count, level });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }

  return {
    user,
    weeks,
    totalContributions,
    recentEvents: allEvents.slice(0, 30),
  };
}
