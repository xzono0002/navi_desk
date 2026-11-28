import { getConfig, getServerEnv, type GitProviderType } from '../../config.js';
import { bitbucketAdapter } from './bitbucket.js';
import { giteaAdapter } from './gitea.js';
import { githubAdapter } from './github.js';
import { gitlabAdapter } from './gitlab.js';
import {
  buildHeatmapWeeks,
  type GitActivityEvent,
  type GitActivityHeatmap,
  type GitNotificationItem,
  type GitProviderAdapter,
  type GitPullRequest,
  type GitWorkItem,
  type ResolvedGitProvider,
} from './types.js';

export * from './types.js';

const ADAPTER_REGISTRY: Record<GitProviderType, GitProviderAdapter> = {
  gitlab: gitlabAdapter,
  github: githubAdapter,
  bitbucket: bitbucketAdapter,
  gitea: giteaAdapter,
  forgejo: { ...giteaAdapter, type: 'forgejo', label: 'Forgejo' },
};

export function getGitAdapter(type: GitProviderType): GitProviderAdapter {
  return ADAPTER_REGISTRY[type];
}

function isPlaceholderToken(val: string): boolean {
  const trimmed = val.trim();
  return !trimmed || trimmed.includes('replace-with-your-token') || trimmed.includes('your-token');
}

function defaultBaseUrlForType(type: GitProviderType): string {
  switch (type) {
    case 'github':
      return 'https://api.github.com';
    case 'bitbucket':
      return 'https://api.bitbucket.org/2.0';
    case 'gitlab':
      return getServerEnv().gitlabBaseUrl || 'https://gitlab.com';
    case 'gitea':
    case 'forgejo':
      return '';
  }
}

function defaultTokenEnvForType(type: GitProviderType): string {
  switch (type) {
    case 'github':
      return 'GITHUB_TOKEN';
    case 'bitbucket':
      return 'BITBUCKET_TOKEN';
    case 'gitea':
    case 'forgejo':
      return 'GITEA_TOKEN';
    case 'gitlab':
    default:
      return 'GITLAB_TOKEN';
  }
}

export function getResolvedGitProviders(): ResolvedGitProvider[] {
  const cfg = getConfig();
  const env = getServerEnv();
  const list: ResolvedGitProvider[] = [];

  for (const p of cfg.git.providers) {
    const tokenEnv = p.token_env || defaultTokenEnvForType(p.type);
    const token = (process.env[tokenEnv] ?? '').trim();
    const baseUrl = (p.base_url || defaultBaseUrlForType(p.type)).trim().replace(/\/+$/, '');
    const username = (p.username_env ? process.env[p.username_env] : p.username)?.trim() || '';
    const needsBaseUrl = p.type === 'gitea' || p.type === 'forgejo';
    const configured = !isPlaceholderToken(token) && (!needsBaseUrl || Boolean(baseUrl));

    list.push({
      id: p.id,
      type: p.type,
      name: p.name,
      baseUrl,
      tokenEnv,
      token,
      username,
      projects: p.projects,
      configured,
    });
  }

  // Full backwards compatibility with legacy `gitlab:` config block
  const hasLegacyProjects = cfg.gitlab.projects.length > 0;
  const hasLegacyEnv = !isPlaceholderToken(env.gitlabToken) && Boolean(env.gitlabBaseUrl);
  if (list.length === 0 && (hasLegacyProjects || hasLegacyEnv)) {
    list.push({
      id: 'gitlab',
      type: 'gitlab',
      name: 'GitLab',
      baseUrl: env.gitlabBaseUrl,
      tokenEnv: 'GITLAB_TOKEN',
      token: env.gitlabToken,
      username: env.gitlabUsername,
      projects: cfg.gitlab.projects,
      configured: hasLegacyEnv,
    });
  }

  return list;
}

export function getTargetProviders(providerId?: string): ResolvedGitProvider[] {
  const all = getResolvedGitProviders().filter((p) => p.configured);
  if (!providerId || providerId === 'all') return all;
  return all.filter((p) => p.id === providerId);
}

export async function fetchAggregatedWorkItems(providerId?: string): Promise<{
  items: GitWorkItem[];
  errors: string[];
}> {
  const targets = getTargetProviders(providerId);
  const errors: string[] = [];
  const results = await Promise.all(
    targets.map(async (p) => {
      try {
        const res = await getGitAdapter(p.type).fetchWorkItems(p);
        errors.push(...res.errors);
        return res.items;
      } catch (err) {
        errors.push(`${p.name}: ${err instanceof Error ? err.message : String(err)}`);
        return [];
      }
    }),
  );
  const items = results.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { items, errors };
}

export async function fetchAggregatedAssigned(providerId?: string): Promise<{
  issues: GitWorkItem[];
  pullRequests: GitPullRequest[];
  errors: string[];
}> {
  const targets = getTargetProviders(providerId);
  const errors: string[] = [];
  const results = await Promise.all(
    targets.map(async (p) => {
      try {
        const res = await getGitAdapter(p.type).fetchAssignedToMe(p);
        errors.push(...res.errors);
        return res;
      } catch (err) {
        errors.push(`${p.name}: ${err instanceof Error ? err.message : String(err)}`);
        return { issues: [], pullRequests: [], errors: [] };
      }
    }),
  );

  return {
    issues: results.flatMap((r) => r.issues).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    pullRequests: results.flatMap((r) => r.pullRequests).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    errors,
  };
}

export async function fetchAggregatedPullRequests(providerId?: string): Promise<{
  items: GitPullRequest[];
  errors: string[];
}> {
  const targets = getTargetProviders(providerId);
  const errors: string[] = [];
  const results = await Promise.all(
    targets.map(async (p) => {
      try {
        const res = await getGitAdapter(p.type).fetchOpenPullRequests(p);
        errors.push(...res.errors);
        return res.items;
      } catch (err) {
        errors.push(`${p.name}: ${err instanceof Error ? err.message : String(err)}`);
        return [];
      }
    }),
  );
  const items = results.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { items, errors };
}

export async function fetchAggregatedNotifications(providerId?: string): Promise<{
  items: GitNotificationItem[];
  errors: string[];
}> {
  const targets = getTargetProviders(providerId);
  const errors: string[] = [];
  const results = await Promise.all(
    targets.map(async (p) => {
      try {
        const res = await getGitAdapter(p.type).fetchNotifications(p);
        errors.push(...res.errors);
        return res.items;
      } catch (err) {
        errors.push(`${p.name}: ${err instanceof Error ? err.message : String(err)}`);
        return [];
      }
    }),
  );
  const items = results.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items, errors };
}

export async function fetchAggregatedActivity(
  providerId?: string,
  numWeeks = 20,
): Promise<{ heatmap: GitActivityHeatmap | null; errors: string[] }> {
  const targets = getTargetProviders(providerId);
  if (targets.length === 0) return { heatmap: null, errors: [] };

  if (targets.length === 1) {
    const p = targets[0]!;
    const heatmap = await getGitAdapter(p.type).fetchActivityHeatmap(p, numWeeks);
    return { heatmap, errors: [] };
  }

  const errors: string[] = [];
  const maps = await Promise.all(
    targets.map(async (p) => {
      try {
        return await getGitAdapter(p.type).fetchActivityHeatmap(p, numWeeks);
      } catch (err) {
        errors.push(`${p.name}: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    }),
  );

  const valid = maps.filter((m): m is GitActivityHeatmap => Boolean(m));
  if (valid.length === 0) return { heatmap: null, errors };

  const countsByDay = new Map<string, number>();
  const allEvents: GitActivityEvent[] = [];

  for (const m of valid) {
    for (const week of m.weeks) {
      for (const day of week) {
        if (day.count > 0) {
          countsByDay.set(day.date, (countsByDay.get(day.date) ?? 0) + day.count);
        }
      }
    }
    allEvents.push(...m.recentEvents);
  }

  allEvents.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const { weeks, totalContributions } = buildHeatmapWeeks(countsByDay, numWeeks);

  return {
    heatmap: {
      user: {
        id: 'combined',
        username: `${valid.length} providers`,
        name: 'Combined Activity',
      },
      providerName: `All Providers (${valid.length})`,
      weeks,
      totalContributions,
      recentEvents: allEvents.slice(0, 40),
    },
    errors,
  };
}
