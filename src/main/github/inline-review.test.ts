import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PullRequestReviewComment, SubmitPullRequestReview } from '@shared/github';
import { describe, expect, it, vi } from 'vitest';
import { argumentParsers } from '../ipc/arguments';
import { createGitHubService } from '../services/github-service';
import { createGitHubClient, type Fetch } from './client';
import { fakeConnections, testAccount } from './fake-connections';
import { pullRequest } from './fixtures';
import { createReviewSubmissionStore } from './review-store';

const ref = { host: 'github.com', owner: 'octocat', repo: 'hello-world', number: 42 };
const commitId = 'b'.repeat(40);
const comment: PullRequestReviewComment = {
  path: 'new.ts',
  side: 'RIGHT',
  startLine: 1,
  endLine: 2,
  body: ' Keep this text. ',
};
const files = [
  {
    filename: 'new.ts',
    status: 'renamed',
    previous_filename: 'old.ts',
    patch: '@@ -1,2 +1,2 @@\n-old\n+new\n context',
  },
];
const review = {
  id: 17,
  state: 'COMMENTED',
  body: '',
  commit_id: commitId,
  html_url: 'https://github.com/octocat/hello-world/pull/42#pullrequestreview-17',
};
const returned = {
  id: 1,
  pull_request_review_id: 17,
  commit_id: commitId,
  path: 'new.ts',
  side: 'RIGHT',
  line: 2,
  start_line: 1,
  start_side: 'RIGHT',
  body: comment.body,
};
function json(body: unknown, headers?: ResponseInit['headers']) {
  return new Response(JSON.stringify(body), { status: 200, headers });
}
function setup(responses: Array<Response | Error>) {
  const fetch = vi.fn<Fetch>();
  for (const response of responses) {
    if (response instanceof Error) fetch.mockRejectedValueOnce(response);
    else fetch.mockResolvedValueOnce(response);
  }
  const tokens = { getToken: vi.fn().mockResolvedValue('fixture-token'), invalidate: vi.fn() };
  const client = createGitHubClient({
    fetch,
    tokens,
    userAgent: 'Plot/test',
    host: 'github.com',
    apiUrl: 'https://api.test',
  });
  return { client, fetch, tokens };
}
const input: SubmitPullRequestReview = { ref, commitId, event: 'COMMENT', comments: [comment] };

describe('inline review backend integration', () => {
  it('keeps unknown outcomes blocked across service recreation until explicit acknowledgement', async () => {
    const store = createReviewSubmissionStore();
    const { client, fetch } = setup([
      json(pullRequest()),
      json(files),
      json(pullRequest()),
      new Error('Lost response'),
    ]);
    const connections = fakeConnections(client);
    const service = createGitHubService(connections, store);
    await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'github-review-unverified',
    });
    const restarted = createGitHubService(connections, store);
    await expect(restarted.recoverPullRequestReview(ref)).resolves.toBeNull();
    await expect(restarted.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'github-review-unverified',
    });
    expect(fetch.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
    await restarted.confirmPullRequestReviewRetry(ref);
    await expect(restarted.recoverPullRequestReview(ref)).resolves.toBeNull();
  });

  it('recovers a known created ID with exact GET-only inline verification', async () => {
    const store = createReviewSubmissionStore();
    const { client, fetch } = setup([
      json(pullRequest()),
      json(files),
      json(pullRequest()),
      json(review),
      new Error('Offline'),
      json(review),
      json([returned]),
    ]);
    const connections = fakeConnections(client);
    await expect(
      createGitHubService(connections, store).submitPullRequestReview(input),
    ).rejects.toMatchObject({ code: 'github-review-unverified' });
    await expect(
      createGitHubService(connections, store).recoverPullRequestReview(ref),
    ).resolves.toMatchObject({ id: 17 });
    expect(fetch.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  });

  it('fails closed when the pre-POST journal cannot be persisted', async () => {
    const { client, fetch } = setup([json(pullRequest())]);
    const service = createGitHubService(fakeConnections(client), {
      read: async () => ({}),
      update: async () => {
        throw new Error('Disk full');
      },
    });
    await expect(service.submitPullRequestReview(input)).rejects.toThrow('Disk full');
    expect(fetch.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false);
  });

  it('does not clear a live attempt when retry acknowledgement or recovery races submission', async () => {
    const store = createReviewSubmissionStore();
    const { client, fetch } = setup([]);
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetch.mockImplementationOnce(async () => json(pullRequest()));
    fetch.mockImplementationOnce(async () => json(files));
    fetch.mockImplementationOnce(async () => json(pullRequest()));
    fetch.mockImplementationOnce(async () => {
      entered();
      await gate;
      throw new Error('Lost response');
    });
    const service = createGitHubService(fakeConnections(client), store);
    const pending = service.submitPullRequestReview(input).catch((error: unknown) => error);
    await started;
    try {
      await expect(service.confirmPullRequestReviewRetry(ref)).rejects.toMatchObject({
        code: 'github-review-unverified',
      });
      await expect(service.recoverPullRequestReview(ref)).rejects.toMatchObject({
        code: 'github-review-unverified',
      });
    } finally {
      release();
      await pending;
    }
    await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'github-review-unverified',
    });
  });

  it('locks recovery so acknowledgement cannot clear a journal during its GET', async () => {
    const store = createReviewSubmissionStore();
    const { client } = setup([
      json(pullRequest()),
      json(files),
      json(pullRequest()),
      json(review),
      new Error('Offline'),
    ]);
    const connections = fakeConnections(client);
    const service = createGitHubService(connections, store);
    await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'github-review-unverified',
    });
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    client.verifyPullRequestReview = async () => {
      entered();
      await gate;
      throw new Error('Offline');
    };
    const pending = service.recoverPullRequestReview(ref).catch((error: unknown) => error);
    await started;
    try {
      await expect(service.confirmPullRequestReviewRetry(ref)).rejects.toMatchObject({
        code: 'github-review-unverified',
      });
    } finally {
      release();
      await pending;
    }
  });

  it('retains a safe created ID even when the POST response has incomplete review fields', async () => {
    const store = createReviewSubmissionStore();
    const { client } = setup([
      json(pullRequest()),
      json(files),
      json(pullRequest()),
      json({ id: 17 }),
      new Error('Offline'),
      json(review),
      json([returned]),
    ]);
    const connections = fakeConnections(client);
    await expect(
      createGitHubService(connections, store).submitPullRequestReview(input),
    ).rejects.toMatchObject({ code: 'github-review-unverified' });
    await expect(
      createGitHubService(connections, store).recoverPullRequestReview(ref),
    ).resolves.toMatchObject({ id: 17 });
  });

  it('restores account-bound drafts and uncertain attempts from durable files after restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plot-review-service-'));
    const { client } = setup([
      json(pullRequest()),
      json(files),
      json(pullRequest()),
      new Error('Lost response'),
    ]);
    let account = testAccount;
    const connections = {
      ...fakeConnections(client),
      forHost: async () => ({ account, client, authHeader: async () => '' }),
    };
    const draft = {
      commitId,
      snapshot: 'opaque',
      body: '  unfinished  ',
      event: 'COMMENT' as const,
      comments: [{ ...comment, body: '' }],
      stale: false,
    };
    const service = createGitHubService(connections, createReviewSubmissionStore(root));
    await service.savePullRequestReviewDraft(ref, draft);
    await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'github-review-unverified',
    });
    const restarted = createGitHubService(connections, createReviewSubmissionStore(root));
    await expect(restarted.getPullRequestReviewDraft(ref)).resolves.toEqual({
      ...draft,
      uncertain: true,
    });
    account = { ...testAccount, id: 'github.com/other', login: 'other' };
    await expect(restarted.getPullRequestReviewDraft(ref)).resolves.toBeNull();
    await expect(restarted.recoverPullRequestReview(ref)).resolves.toBeNull();
    await restarted.confirmPullRequestReviewRetry(ref);
    account = testAccount;
    await expect(restarted.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'github-review-unverified',
    });
    await expect(restarted.getPullRequestReviewDraft({ ...ref, number: 43 })).resolves.toBeNull();
  });

  it.each([false, true])(
    'clears only the submitted draft after verified success (newer edits=%s)',
    async (newerEdits) => {
      const { client } = setup([
        json(pullRequest()),
        json(files),
        json(pullRequest()),
        json(review),
        json(review),
        json([returned]),
      ]);
      const service = createGitHubService(fakeConnections(client));
      const draft = {
        commitId,
        snapshot: 'opaque',
        body: '',
        event: 'COMMENT' as const,
        comments: [comment],
        stale: false,
      };
      await service.savePullRequestReviewDraft(ref, draft);
      // The client calls its closed-over verifier; inject a new edit at POST readback instead.
      const originalSubmit = client.submitPullRequestReview;
      client.submitPullRequestReview = async (...args) => {
        const result = await originalSubmit(...args);
        if (newerEdits)
          await service.savePullRequestReviewDraft(ref, { ...draft, body: 'New edit' });
        return result;
      };
      await service.submitPullRequestReview(input);
      if (newerEdits)
        await expect(service.getPullRequestReviewDraft(ref)).resolves.toMatchObject({
          body: 'New edit',
        });
      else await expect(service.getPullRequestReviewDraft(ref)).resolves.toBeNull();
    },
  );

  it('preflights blank comments with all indexed range errors using GET only', async () => {
    const { client, fetch } = setup([json(files), json(pullRequest())]);
    const errors = await client.validatePullRequestReviewComments({
      ref,
      commitId,
      comments: [
        { ...comment, body: '' },
        { ...comment, body: '', endLine: 9 },
        { ...comment, body: '', path: 'old.ts' },
      ],
    });
    expect(errors.map((error) => error.index)).toEqual([1, 2]);
    expect(errors[0]?.message).toContain('new.ts');
    expect(fetch.mock.calls.every(([, init]) => init.method !== 'POST')).toBe(true);
  });
  it('carries disjoint cross-file ranges from IPC validation through one review POST and exact readback', async () => {
    const comments: PullRequestReviewComment[] = [
      comment,
      { path: 'deleted.ts', side: 'LEFT', startLine: 2, endLine: 2, body: 'Deletion.' },
      { path: 'new.ts', side: 'LEFT', startLine: 1, endLine: 1, body: 'Before rename.' },
    ];
    const responses = [
      returned,
      ...comments.slice(1).map((item, index) => ({
        id: index + 2,
        pull_request_review_id: 17,
        commit_id: commitId,
        path: item.path,
        side: item.side,
        line: item.endLine,
        body: item.body,
        start_line: null,
        start_side: null,
      })),
    ].reverse();
    const { client, fetch } = setup([
      json(pullRequest()),
      json([
        ...files,
        { filename: 'deleted.ts', status: 'removed', patch: '@@ -1,2 +0,0 @@\n-one\n-two' },
      ]),
      json(pullRequest()),
      json(review),
      json(review),
      json(responses),
    ]);
    const service = createGitHubService(fakeConnections(client));
    const [parsed] = argumentParsers.submitPullRequestReview([{ ...input, comments }]);
    await expect(service.submitPullRequestReview(parsed)).resolves.toMatchObject({
      id: 17,
      body: '',
    });
    const writes = fetch.mock.calls.filter(([, init]) => init.method === 'POST');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.[1].redirect).toBe('error');
    expect(JSON.parse(String(writes[0]?.[1].body))).toEqual({
      commit_id: commitId,
      event: 'COMMENT',
      body: '',
      comments: [
        {
          path: 'new.ts',
          side: 'RIGHT',
          line: 2,
          start_line: 1,
          start_side: 'RIGHT',
          body: comment.body,
        },
        { path: 'deleted.ts', side: 'LEFT', line: 2, body: 'Deletion.' },
        { path: 'new.ts', side: 'LEFT', line: 1, body: 'Before rename.' },
      ],
    });
  });

  it.each([
    { value: null },
    { value: {} },
    { value: [returned, { ...returned, id: 2 }] },
    { value: [{ ...returned, line: 3 }] },
    { value: [{ ...returned, line: null }] },
    { value: [{ ...returned, start_line: null }] },
    { value: [{ ...returned, id: 0 }] },
    { value: [{ ...returned, in_reply_to_id: 7 }] },
    { value: [returned], link: '<https://evil.test/?page=2>; rel="next"' },
  ])('never reports success for inexact inline readback %#', async ({ value, link }) => {
    const { client, fetch } = setup([
      json(files),
      json(pullRequest()),
      json(review),
      json(review),
      json(value, link ? { link } : undefined),
    ]);
    await expect(client.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'github-review-unverified',
    });
    expect(fetch.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
    expect(fetch.mock.calls.some(([url]) => url.startsWith('https://evil.test'))).toBe(false);
  });

  it('retains multiplicity for different comments on exactly the same range', async () => {
    const comments = [comment, { ...comment, body: 'Another opinion.' }];
    const { client } = setup([
      json(files),
      json(pullRequest()),
      json(review),
      json(review),
      json([returned, { ...returned, id: 2, body: 'Another opinion.' }]),
    ]);
    await expect(client.submitPullRequestReview({ ...input, comments })).resolves.toMatchObject({
      id: 17,
    });
  });

  it('rejects duplicate readback ids even when the selected ranges and text are identical', async () => {
    const { client } = setup([
      json(files),
      json(pullRequest()),
      json(review),
      json(review),
      json([returned, returned]),
    ]);
    await expect(
      client.submitPullRequestReview({ ...input, comments: [comment, comment] }),
    ).rejects.toMatchObject({ code: 'github-review-unverified' });
  });

  it('reads later diff file pages without following server-controlled URLs', async () => {
    const { client, fetch } = setup([
      json(Array.from({ length: 100 }, (_, i) => ({ filename: `unselected-${i}` }))),
      json(files),
      json(pullRequest()),
      json(review),
      json(review),
      json([returned]),
    ]);
    await expect(client.submitPullRequestReview(input)).resolves.toMatchObject({ id: 17 });
    expect(fetch.mock.calls[1]?.[0]).toBe(
      'https://api.test/repos/octocat/hello-world/pulls/42/files?per_page=100&page=2',
    );
  });

  it('does not write when the requested path is beyond the GitHub 3000-file limit', async () => {
    const { client, fetch } = setup(
      Array.from({ length: 30 }, () =>
        json(Array.from({ length: 100 }, (_, i) => ({ filename: `unselected-${i}` }))),
      ),
    );
    await expect(client.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'invalid-argument',
    });
    expect(fetch).toHaveBeenCalledTimes(30);
    expect(fetch.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false);
  });

  it.each(['closed', 'merged'] as const)(
    'does not write if the PR becomes %s during patch loading',
    async (state) => {
      const { client, fetch } = setup([
        json(files),
        json(pullRequest({ state: 'closed', merged: state === 'merged' })),
      ]);
      await expect(client.submitPullRequestReview(input)).rejects.toMatchObject({
        code: 'invalid-argument',
      });
      expect(fetch.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false);
    },
  );

  it('refreshes read authentication during inline verification without replaying the POST', async () => {
    const { client, fetch, tokens } = setup([
      json(files),
      json(pullRequest()),
      json(review),
      json(review),
      new Response(null, { status: 401 }),
      json([returned]),
    ]);
    await expect(client.submitPullRequestReview(input)).resolves.toMatchObject({ id: 17 });
    expect(tokens.invalidate).toHaveBeenCalledOnce();
    expect(fetch.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  });

  it.each(['APPROVE', 'REQUEST_CHANGES'] as const)(
    'preserves self-review guards for inline %s',
    async (event) => {
      const { client, fetch } = setup([json(pullRequest())]);
      const service = createGitHubService(
        fakeConnections(client, { ...testAccount, login: 'OCTOCAT' }),
      );
      await expect(
        service.submitPullRequestReview({ ...input, event, body: 'Summary.' }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
});
