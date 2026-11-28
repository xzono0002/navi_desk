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

export function toLocalDateKey(input: string | Date): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) {
    return typeof input === 'string' ? input.slice(0, 10) : '';
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildHeatmapWeeks(countsByDay: Map<string, number>, numWeeks = 20): {
  weeks: GitHeatmapDay[][];
  totalContributions: number;
} {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = toLocalDateKey(today);

  // Align the final column to the current week (Sun..Sat) so today is ALWAYS included
  const currentWeekSunday = new Date(today);
  currentWeekSunday.setDate(today.getDate() - today.getDay());

  const start = new Date(currentWeekSunday);
  start.setDate(currentWeekSunday.getDate() - (numWeeks - 1) * 7);

  const weeks: GitHeatmapDay[][] = [];
  let totalContributions = 0;
  const cursor = new Date(start);

  for (let w = 0; w < numWeeks; w++) {
    const week: GitHeatmapDay[] = [];
    for (let d = 0; d < 7; d++) {
      const iso = toLocalDateKey(cursor);
      const isFuture = iso > todayKey;
      const count = isFuture ? 0 : (countsByDay.get(iso) ?? 0);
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
  init?: { method?: string; body?: string },
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: init?.method ?? 'GET',
      body: init?.body,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'navi-desk',
        'Cache-Control': 'no-cache',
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
