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

interface RawBitbucketUser {
  uuid?: string;
  account_id?: string;
  username?: string;
  nickname?: string;
  display_name?: string;
  links?: { html?: { href?: string }; avatar?: { href?: string } };
}

interface RawBitbucketIssue {
  id: number;
  title: string;
  state: string;
  kind?: string;
  priority?: string;
  updated_on: string;
  links?: { html?: { href?: string } };
  reporter?: { display_name?: string; username?: string; account_id?: string };
  assignee?: { display_name?: string; username?: string; account_id?: string } | null;
}

interface RawBitbucketPR {
  id: number;
  title: string;
  state: string;
  updated_on: string;
  created_on?: string;
  links?: { html?: { href?: string } };
  source?: { branch?: { name?: string } };
  destination?: { branch?: { name?: string } };
  author?: { display_name?: string; username?: string; account_id?: string };
  reviewers?: Array<{ display_name?: string; username?: string; account_id?: string }>;
}

interface RawBitbucketCommit {
  hash: string;
  date: string;
  message: string;
  author?: { raw?: string; user?: { display_name?: string; username?: string; account_id?: string } };
}

const userCache = new Map<string, { user: GitUser; fetchedAt: number }>();

function authHeader(provider: ResolvedGitProvider): string {
  // Bitbucket App Passwords use Basic auth when username is set; Access Tokens use Bearer.
  if (provider.username && !provider.token.startsWith('ATCTT')) {
    const encoded = Buffer.from(`${provider.username}:${provider.token}`).toString('base64');
    return `Basic ${encoded}`;
  }
  return `Bearer ${provider.token}`;
}

async function bbFetch<T>(provider: ResolvedGitProvider, apiPath: string): Promise<T> {
  const base = (provider.baseUrl || 'https://api.bitbucket.org/2.0').replace(/\/+$/, '');
  return jsonFetch<T>(`${base}${apiPath}`, {
    Authorization: authHeader(provider),
  });
}

async function getCurrentUser(provider: ResolvedGitProvider): Promise<GitUser> {
  const cached = userCache.get(provider.id);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.user;
  }
  const raw = await bbFetch<RawBitbucketUser>(provider, '/user');
  const user: GitUser = {
    id: raw.account_id || raw.uuid || raw.username || 'me',
    username: raw.username || raw.nickname || provider.username || 'me',
    name: raw.display_name || raw.nickname || raw.username || 'Bitbucket User',
    avatarUrl: raw.links?.avatar?.href,
    webUrl: raw.links?.html?.href,
  };
  userCache.set(provider.id, { user, fetchedAt: Date.now() });
  return user;
}

function matchesUser(
  person: { username?: string; account_id?: string; display_name?: string } | null | undefined,
  user: GitUser,
): boolean {
  if (!person) return false;
  if (person.account_id && String(person.account_id) === String(user.id)) return true;
  if (person.username && person.username.toLowerCase() === user.username.toLowerCase()) return true;
  return false;
}

export const bitbucketAdapter: GitProviderAdapter = {
  type: 'bitbucket',
  label: 'Bitbucket',
  prTerm: 'Pull Requests',

  async fetchWorkItems(provider) {
    const errors: string[] = [];
    const user = await getCurrentUser(provider);
    const items: GitWorkItem[] = [];

    await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const res = await bbFetch<{ values?: RawBitbucketIssue[] }>(
            provider,
            `/repositories/${proj.id}/issues?q=${encodeURIComponent('state="new" OR state="open"')}&sort=-updated_on&pagelen=30`,
          );
          for (const raw of res.values || []) {
            const isCreator = matchesUser(raw.reporter, user);
            const isAssignee = matchesUser(raw.assignee, user);
            if (!isCreator && !isAssignee) continue;
            items.push({
              id: `${proj.id}:${raw.id}`,
              number: `#${raw.id}`,
              title: raw.title,
              state: raw.state,
              webUrl: raw.links?.html?.href || `https://bitbucket.org/${proj.id}/issues/${raw.id}`,
              updatedAt: raw.updated_on,
              labels: [raw.kind, raw.priority].filter((x): x is string => Boolean(x)),
              projectName: proj.name,
              providerName: provider.name,
              providerType: 'bitbucket',
              relation: isCreator && isAssignee ? 'both' : isCreator ? 'created' : 'assigned',
              authorName: raw.reporter?.display_name,
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // Bitbucket returns 404 when a repo has its issue tracker disabled
          if (!msg.includes('HTTP 404')) {
            errors.push(`${provider.name} / ${proj.name}: ${msg}`);
          }
        }
      }),
    );

    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { items, errors };
  },

  async fetchAssignedToMe(provider) {
    const user = await getCurrentUser(provider);
    const [{ items: allIssues, errors: issueErrors }, { items: openPrs, errors: prErrors }] =
      await Promise.all([
        this.fetchWorkItems(provider),
        this.fetchOpenPullRequests(provider),
      ]);

    const assignedIssues = allIssues.filter((i) => i.relation === 'assigned' || i.relation === 'both');
    const myPrs = openPrs.filter(
      (p) => (p.authorName || '').toLowerCase() === user.name.toLowerCase(),
    );

    return {
      issues: assignedIssues,
      pullRequests: myPrs,
      errors: [...issueErrors, ...prErrors],
    };
  },

  async fetchOpenPullRequests(provider) {
    const errors: string[] = [];
    const results = await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const res = await bbFetch<{ values?: RawBitbucketPR[] }>(
            provider,
            `/repositories/${proj.id}/pullrequests?state=OPEN&pagelen=25`,
          );
          return (res.values || []).map(
            (pr): GitPullRequest => ({
              id: `${proj.id}:${pr.id}`,
              number: `#${pr.id}`,
              title: pr.title,
              state: pr.state,
              webUrl: pr.links?.html?.href || `https://bitbucket.org/${proj.id}/pull-requests/${pr.id}`,
              sourceBranch: pr.source?.branch?.name || '',
              targetBranch: pr.destination?.branch?.name || '',
              updatedAt: pr.updated_on,
              projectName: proj.name,
              providerName: provider.name,
              providerType: 'bitbucket',
              authorName: pr.author?.display_name,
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
    // Bitbucket Cloud does not expose a unified /notifications endpoint; surface open PRs awaiting your review.
    const errors: string[] = [];
    const user = await getCurrentUser(provider);
    const items: GitNotificationItem[] = [];

    await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const res = await bbFetch<{ values?: RawBitbucketPR[] }>(
            provider,
            `/repositories/${proj.id}/pullrequests?state=OPEN&pagelen=25`,
          );
          for (const pr of res.values || []) {
            if ((pr.reviewers || []).some((r) => matchesUser(r, user))) {
              items.push({
                id: `${proj.id}:${pr.id}`,
                action: 'review_requested',
                targetType: 'PullRequest',
                title: pr.title,
                createdAt: pr.updated_on,
                targetUrl: pr.links?.html?.href || `https://bitbucket.org/${proj.id}/pull-requests/${pr.id}`,
                projectName: proj.name,
                providerName: provider.name,
                providerType: 'bitbucket',
                authorName: pr.author?.display_name,
              });
            }
          }
        } catch (err) {
          errors.push(`${provider.name} / ${proj.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }),
    );

    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { items, errors };
  },

  async fetchActivityHeatmap(provider, numWeeks = 20): Promise<GitActivityHeatmap> {
    const user = await getCurrentUser(provider);
    const countsByDay = new Map<string, number>();
    const events: GitActivityEvent[] = [];

    await Promise.all(
      provider.projects.map(async (proj) => {
        try {
          const res = await bbFetch<{ values?: RawBitbucketCommit[] }>(
            provider,
            `/repositories/${proj.id}/commits?pagelen=50`,
          );
          for (const c of res.values || []) {
            const isMine =
              matchesUser(c.author?.user, user) ||
              (c.author?.raw || '').toLowerCase().includes(user.username.toLowerCase());
            if (!isMine) continue;
            const day = toLocalDateKey(c.date);
            countsByDay.set(day, (countsByDay.get(day) ?? 0) + 1);
            events.push({
              id: c.hash,
              action: 'commit',
              detail: `${proj.name}: ${c.message.split('\n')[0]}`,
              createdAt: c.date,
              providerName: provider.name,
            });
          }
        } catch {
          // ignore inaccessible repo commits
        }
      }),
    );

    events.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const { weeks, totalContributions } = buildHeatmapWeeks(countsByDay, numWeeks);

    return {
      user,
      providerName: provider.name,
      weeks,
      totalContributions,
      recentEvents: events.slice(0, 30),
    };
  },
};
