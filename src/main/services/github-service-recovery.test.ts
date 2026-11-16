import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { PullRequestReviewDraft } from '@shared/github';
import { afterEach, expect, it, vi } from 'vitest';
import { AppError } from '../errors';
import type { GitHubClient } from '../github/client';
import { fakeConnections } from '../github/fake-connections';
import { createReviewSubmissionStore } from '../github/review-store';
import { createGitHubService } from './github-service';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
const ref = { host: 'github.com', owner: 'octocat', repo: 'hello-world', number: 42 };
const comment = {
  path: 'src/a.ts',
  side: 'RIGHT' as const,
  startLine: 1,
  endLine: 2,
  body: 'Check this.',
};
const draft: PullRequestReviewDraft = {
  commitId: 'b'.repeat(40),
  snapshot: 'original diff snapshot',
  stale: false,
  event: 'COMMENT',
  body: 'Reviewed.',
  comments: [comment],
};
const input = {
  ref,
  commitId: draft.commitId,
  event: draft.event,
  body: draft.body,
  comments: draft.comments,
};

async function fixture() {
  const root = await mkdtemp(
    join(process.env.TMPDIR ?? '/Users/jaemin/.hermes/cache/scratch', 'plot-recovery-'),
  );
  roots.push(root);
  const submit = vi.fn<GitHubClient['submitPullRequestReview']>(async (_input, created) => {
    await created?.(17);
    throw new AppError('github-review-unverified', 'Readback failed.');
  });
  const verify = vi.fn().mockResolvedValue({ id: 17 });
  const client = {
    getPullRequest: vi.fn().mockResolvedValue({ state: 'open', head: { sha: draft.commitId } }),
    submitPullRequestReview: submit,
    verifyPullRequestReview: verify,
  } as unknown as GitHubClient;
  const connections = fakeConnections(client);
  const service = createGitHubService(connections, createReviewSubmissionStore(root));
  const restart = () => createGitHubService(connections, createReviewSubmissionStore(root));
  return { service, restart, submit, verify };
}

it('clears the same persisted draft after known-ID recovery despite uncertainty metadata', async () => {
  const { service, restart, submit, verify } = await fixture();
  await service.savePullRequestReviewDraft(ref, draft);
  await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
    code: 'github-review-unverified',
  });
  const uncertain = await service.getPullRequestReviewDraft(ref);
  expect(uncertain).toEqual({ ...draft, uncertain: true });
  await service.savePullRequestReviewDraft(ref, uncertain);
  const recovered = restart();
  await expect(recovered.recoverPullRequestReview(ref)).resolves.toEqual({ id: 17 });
  await expect(recovered.getPullRequestReviewDraft(ref)).resolves.toBeNull();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(verify).toHaveBeenCalledExactlyOnceWith(input, 17);
});

it('matches a submitted draft whose inline bodies were trimmed by the composer', async () => {
  const { service, restart } = await fixture();
  await service.savePullRequestReviewDraft(ref, {
    ...draft,
    body: ` ${draft.body}\n`,
    comments: draft.comments.map((comment) => ({ ...comment, body: ` ${comment.body}\n` })),
  });
  await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
    code: 'github-review-unverified',
  });
  const recovered = restart();
  await recovered.recoverPullRequestReview(ref);
  await expect(recovered.getPullRequestReviewDraft(ref)).resolves.toBeNull();
});

it('clears an unchanged draft when uncertainty alone is saved during normal submission', async () => {
  const { service, submit } = await fixture();
  submit.mockImplementation(async () => {
    await service.savePullRequestReviewDraft(ref, { ...draft, uncertain: true });
    return { id: 17 } as Awaited<ReturnType<GitHubClient['submitPullRequestReview']>>;
  });
  await service.savePullRequestReviewDraft(ref, draft);
  await service.submitPullRequestReview(input);
  await expect(service.getPullRequestReviewDraft(ref)).resolves.toBeNull();
});

it.each([
  ['summary', { body: 'Newer summary.' }],
  ['comment', { comments: [{ ...comment, body: 'Newer inline text.' }] }],
  ['range', { comments: [{ ...comment, endLine: 3 }] }],
  ['path', { comments: [{ ...comment, path: 'src/b.ts' }] }],
  ['side', { comments: [{ ...comment, side: 'LEFT' as const }] }],
  ['event', { event: 'APPROVE' as const }],
  ['head', { commitId: 'c'.repeat(40) }],
  ['snapshot', { snapshot: 'new diff snapshot' }],
  ['stale', { stale: true }],
] satisfies [string, Partial<PullRequestReviewDraft>][])(
  'preserves a newer %s saved during recovery',
  async (_name, change) => {
    const { service, restart, verify } = await fixture();
    await service.savePullRequestReviewDraft(ref, draft);
    await expect(service.submitPullRequestReview(input)).rejects.toMatchObject({
      code: 'github-review-unverified',
    });
    const recovered = restart();
    const newer = { ...draft, ...change, uncertain: true };
    verify.mockImplementation(async () => {
      await recovered.savePullRequestReviewDraft(ref, newer);
      return { id: 17 };
    });
    await recovered.recoverPullRequestReview(ref);
    await expect(recovered.getPullRequestReviewDraft(ref)).resolves.toEqual(newer);
  },
);
