import type { GitProjectConfig, GitProviderType } from '../../config.js';

export interface ResolvedGitProvider {
  id: string;
  type: GitProviderType;
  name: string;
  baseUrl: string;
  tokenEnv: string;
  token: string;
  username: string;
  projects: GitProjectConfig[];
  configured: boolean;
}

export interface GitUser {
  id: string | number;
  username: string;
  name: string;
  avatarUrl?: string;
  webUrl?: string;
}

export interface GitWorkItem {
  id: string | number;
  number: string | number;
  title: string;
  state: string;
  webUrl: string;
  updatedAt: string;
  labels: string[];
  projectName: string;
  providerName: string;
  providerType: GitProviderType;
  relation?: 'created' | 'assigned' | 'both';
  authorName?: string;
}

export interface GitPullRequest {
  id: string | number;
  number: string | number;
  title: string;
  state: string;
  draft?: boolean;
  webUrl: string;
  sourceBranch: string;
  targetBranch: string;
  updatedAt: string;
  projectName: string;
  providerName: string;
  providerType: GitProviderType;
  authorName?: string;
}

export interface GitNotificationItem {
  id: string | number;
  action: string;
  targetType: string;
  title: string;
  createdAt: string;
  targetUrl: string;
  projectName: string;
  providerName: string;
  providerType: GitProviderType;
  authorName?: string;
}

export interface GitActivityEvent {
  id: string | number;
  action: string;
  detail: string;
  createdAt: string;
  providerName: string;
}

export interface GitHeatmapDay {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface GitActivityHeatmap {
  user: GitUser;
  providerName: string;
  weeks: GitHeatmapDay[][];
  totalContributions: number;
  recentEvents: GitActivityEvent[];
}

export interface GitProviderAdapter {
  type: GitProviderType;
  label: string;
  prTerm: string; // "Merge Requests" vs "Pull Requests"
  fetchWorkItems(provider: ResolvedGitProvider): Promise<{ items: GitWorkItem[]; errors: string[] }>;
  fetchAssignedToMe(provider: ResolvedGitProvider): Promise<{
    issues: GitWorkItem[];
    pullRequests: GitPullRequest[];
    errors: string[];
  }>;
  fetchOpenPullRequests(provider: ResolvedGitProvider): Promise<{ items: GitPullRequest[]; errors: string[] }>;
  fetchNotifications(provider: ResolvedGitProvider): Promise<{ items: GitNotificationItem[]; errors: string[] }>;
  fetchActivityHeatmap(provider: ResolvedGitProvider, numWeeks?: number): Promise<GitActivityHeatmap>;
}

export function buildHeatmapWeeks(countsByDay: Map<string, number>, numWeeks = 20): {
  weeks: GitHeatmapDay[][];
  totalContributions: number;
} {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() - (numWeeks * 7 - 1) - today.getDay());

  const weeks: GitHeatmapDay[][] = [];
  let totalContributions = 0;
  const cursor = new Date(start);

  for (let w = 0; w < numWeeks; w++) {
    const week: GitHeatmapDay[] = [];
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

  return { weeks, totalContributions };
}

export async function jsonFetch<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 10000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'navi-desk',
        ...headers,
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${body.slice(0, 180) || res.statusText}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}
