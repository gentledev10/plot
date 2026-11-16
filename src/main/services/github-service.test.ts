import type { PullRequestSummary } from '@shared/github';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors';
import type { GitHubClient } from '../github/client';
import { fakeConnections } from '../github/fake-connections';
import {
  createGitHubService,
  INBOX_QUERIES,
  openPullRequestFinder,
  REPOSITORY_PAGE_SIZE,
  repositorySearch,
} from './github-service';

const user = { login: 'octocat', avatarUrl: 'https://avatars.githubusercontent.com/u/1' };

function summary(number: number): PullRequestSummary {
  return {
    ref: { host: 'github.com', owner: 'octocat', repo: 'hello-world', number },
    title: `Pull request ${number}`,
    author: user,
    isDraft: false,
    state: 'open',
    updatedAt: '2026-10-30T10:00:00Z',
    url: `https://github.com/octocat/hello-world/pull/${number}`,
  };
}

function fakeClient(overrides: Partial<GitHubClient> = {}): GitHubClient {
  return {
    verifyPullRequestReview: vi.fn(),
    validatePullRequestReviewComments: vi.fn().mockResolvedValue([]),
    getViewer: vi.fn().mockResolvedValue(user),
    searchPullRequests: vi.fn().mockResolvedValue([]),
    searchPullRequestPage: vi.fn().mockResolvedValue({ pullRequests: [], total: 0 }),
    getPullRequest: vi.fn(),
    submitPullRequestReview: vi.fn(),
    getMergeBase: vi.fn(),
    listRepositories: vi.fn().mockResolvedValue([]),
    getRepository: vi.fn(),
    countOpenPullRequests: vi.fn().mockResolvedValue(0),
    findOpenPullRequest: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
}

describe('listInbox', () => {
  it('loads review requests and authored pull requests in parallel', async () => {
    const searchPullRequests = vi.fn(async (query: string) =>
      query === INBOX_QUERIES.reviewRequested ? [summary(1), summary(2)] : [summary(3)],
    );
    const service = createGitHubService(fakeConnections(fakeClient({ searchPullRequests })));

    const inbox = await service.listInbox();

    expect(inbox.reviewRequested.map((pull) => pull.ref.number)).toEqual([1, 2]);
    expect(inbox.authored.map((pull) => pull.ref.number)).toEqual([3]);
    expect(searchPullRequests).toHaveBeenCalledTimes(2);
  });

  it('only asks for open pull requests in repositories that are not archived', () => {
    for (const query of Object.values(INBOX_QUERIES)) {
      expect(query).toContain('is:pr');
      expect(query).toContain('is:open');
      expect(query).toContain('archived:false');
    }
  });
});

describe('getPullRequest', () => {
  it('asks the account connected for the pull request host', async () => {
    const getPullRequest = vi.fn().mockResolvedValue({ title: 'x' });
    const service = createGitHubService(fakeConnections(fakeClient({ getPullRequest })));
    const ref = { host: 'github.com', owner: 'octocat', repo: 'hello-world', number: 1 };

    await expect(service.getPullRequest(ref)).resolves.toEqual({ title: 'x' });
    await expect(
      service.getPullRequest({ ...ref, host: 'github.example.com' }),
    ).rejects.toMatchObject({ code: 'github-no-account' });
  });
});

describe('submitPullRequestReview', () => {
  const ref = summary(42).ref;
  const input = { ref, commitId: 'b'.repeat(40), event: 'COMMENT' as const, body: 'Reviewed.' };
  function reviewClient(overrides: Partial<GitHubClient> = {}) {
    return fakeClient({
      getPullRequest: vi.fn().mockResolvedValue({ ...summary(42), head: { sha: input.commitId } }),
      submitPullRequestReview: vi.fn().mockResolvedValue({ id: 17 }),
      ...overrides,
    });
  }

  it('rejects unsafe inline content before selecting an account or refreshing the pull request', async () => {
    const client = reviewClient();
    const connections = fakeConnections(client);
    const service = createGitHubService(connections);
    await expect(
      service.submitPullRequestReview({
        ...input,
        comments: [{ path: '../escape.ts', side: 'RIGHT', startLine: 1, endLine: 2, body: 'Text' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(client.getPullRequest).not.toHaveBeenCalled();
    expect(client.submitPullRequestReview).not.toHaveBeenCalled();
  });

  it.each([{ state: 'closed' }, { state: 'merged' }, { head: { sha: 'c'.repeat(40) } }])(
    'rejects a no longer reviewable revision %j before writing',
    async (override) => {
      const client = reviewClient({
        getPullRequest: vi
          .fn()
          .mockResolvedValue({ ...summary(42), head: { sha: input.commitId }, ...override }),
      });
      const service = createGitHubService(fakeConnections(client));
      await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
        code: 'invalid-argument',
      });
      expect(client.submitPullRequestReview).not.toHaveBeenCalled();
    },
  );

  it.each(['APPROVE', 'REQUEST_CHANGES'] as const)(
    'rejects self %s using the selected account identity',
    async (event) => {
      const client = reviewClient();
      const service = createGitHubService(
        fakeConnections(client, {
          id: 'github.com/OCTOCAT',
          host: 'github.com',
          login: 'OCTOCAT',
          avatarUrl: '',
          method: 'token',
        }),
      );
      await expect(service.submitPullRequestReview({ ...input, event })).rejects.toMatchObject({
        code: 'invalid-argument',
        message: expect.stringContaining('own pull request'),
      });
      expect(client.submitPullRequestReview).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    'locks the PR before asynchronous work and releases after settlement (failure=%s)',
    async (fail) => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let reads = 0;
      const client = reviewClient({
        getPullRequest: vi.fn(async () => {
          if (++reads === 1) await gate;
          if (fail) throw new AppError('network', 'Offline.');
          return { ...summary(42), head: { sha: input.commitId } } as Awaited<
            ReturnType<GitHubClient['getPullRequest']>
          >;
        }),
      });
      const service = createGitHubService(fakeConnections(client));
      const first = service.submitPullRequestReview(input);
      const settled = first.catch((error: unknown) => error);
      try {
        await expect(
          service.submitPullRequestReview({
            ...input,
            ref: { ...ref, owner: 'OctoCat', repo: 'HELLO-world' },
          }),
        ).rejects.toMatchObject({
          code: 'invalid-argument',
          message: expect.stringContaining('already being submitted'),
        });
      } finally {
        release();
        await settled;
      }
      if (fail)
        await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
          code: 'network',
        });
      else await expect(service.submitPullRequestReview(input)).resolves.toEqual({ id: 17 });
      expect(client.submitPullRequestReview).toHaveBeenCalledTimes(fail ? 0 : 2);
    },
  );

  it('refreshes the pull request with its host account before submitting', async () => {
    const client = reviewClient();
    const service = createGitHubService(fakeConnections(client));
    await expect(service.submitPullRequestReview(input)).resolves.toEqual({ id: 17 });
    expect(client.getPullRequest).toHaveBeenCalledWith(ref);
    expect(client.submitPullRequestReview).toHaveBeenCalledWith(input, expect.any(Function));
    expect(vi.mocked(client.getPullRequest).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(client.submitPullRequestReview).mock.invocationCallOrder[0] ?? 0,
    );
    await expect(
      service.submitPullRequestReview({ ...input, ref: { ...ref, host: 'github.example.com' } }),
    ).rejects.toMatchObject({ code: 'github-no-account' });
  });
});

describe('repositories', () => {
  const api = { host: 'github.com', owner: 'acme', repo: 'api' };

  it('suggests the repositories the current account can reach', async () => {
    const listRepositories = vi.fn().mockResolvedValue([api]);
    const service = createGitHubService(fakeConnections(fakeClient({ listRepositories })));

    await expect(service.listAccessibleRepositories()).resolves.toEqual([api]);
    expect(listRepositories).toHaveBeenCalledWith(100);
  });

  it('asks the account for the repository host', async () => {
    const getRepository = vi.fn().mockResolvedValue(api);
    const countOpenPullRequests = vi.fn().mockResolvedValue(12);
    const service = createGitHubService(
      fakeConnections(fakeClient({ getRepository, countOpenPullRequests })),
    );

    await expect(service.findRepository({ ...api, owner: 'ACME' })).resolves.toEqual(api);
    await expect(service.countOpenPullRequests(api)).resolves.toBe(12);
    await expect(
      service.countOpenPullRequests({ ...api, host: 'github.example.com' }),
    ).rejects.toMatchObject({ code: 'github-no-account' });
  });

  it('lists the open pull requests of a repository one page at a time', async () => {
    const searchPullRequestPage = vi
      .fn()
      .mockResolvedValue({ pullRequests: [summary(4)], total: 31 });
    const service = createGitHubService(fakeConnections(fakeClient({ searchPullRequestPage })));

    await expect(
      service.listRepositoryPullRequests({
        repository: api,
        state: 'open',
        scope: 'everyone',
        text: '',
        page: 2,
      }),
    ).resolves.toEqual({ pullRequests: [summary(4)], total: 31 });
    expect(searchPullRequestPage).toHaveBeenCalledWith(
      'repo:acme/api is:pr is:open',
      2,
      REPOSITORY_PAGE_SIZE,
    );
  });

  it('turns the filters into GitHub search qualifiers', () => {
    const query = { repository: api, state: 'open', scope: 'everyone', text: '', page: 1 } as const;
    expect(repositorySearch({ ...query, state: 'merged', scope: 'authored' })).toBe(
      'repo:acme/api is:pr is:merged author:@me',
    );
    expect(repositorySearch({ ...query, state: 'closed', scope: 'review-requested' })).toBe(
      'repo:acme/api is:pr is:closed is:unmerged review-requested:@me',
    );
    expect(
      repositorySearch({ ...query, state: 'all', scope: 'assigned', text: ' label:bug login ' }),
    ).toBe('repo:acme/api is:pr assignee:@me label:bug login');
  });
});

describe('openPullRequestFinder', () => {
  const api = { host: 'github.com', owner: 'acme', repo: 'api' };

  it('asks the account for the host and finds nothing without one', async () => {
    const findOpenPullRequest = vi.fn().mockResolvedValue(summary(4));
    const find = openPullRequestFinder(fakeConnections(fakeClient({ findOpenPullRequest })));

    await expect(find(api, 'acme:retry')).resolves.toEqual(summary(4));
    expect(findOpenPullRequest).toHaveBeenCalledWith(api, 'acme:retry');
    await expect(find({ ...api, host: 'github.example.com' }, 'acme:retry')).resolves.toBeNull();
  });

  it('finds nothing in a repository the account cannot read, but reports other failures', async () => {
    const notFound = new AppError('github-not-found', 'Not found.');
    const limited = new AppError('github-rate-limited', 'Slow down.');
    const findOpenPullRequest = vi
      .fn()
      .mockRejectedValueOnce(notFound)
      .mockRejectedValueOnce(limited);
    const find = openPullRequestFinder(fakeConnections(fakeClient({ findOpenPullRequest })));

    await expect(find(api, 'acme:retry')).resolves.toBeNull();
    await expect(find(api, 'acme:retry')).rejects.toBe(limited);
  });
});
