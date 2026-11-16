import type {
  PullRequestRef,
  PullRequestReviewDraft,
  PullRequestScope,
  PullRequestStateFilter,
  PullRequestSummary,
  RepositoryPullRequestQuery,
  RepositoryRef,
} from '@shared/github';
import type { PlotApi } from '@shared/ipc';
import { pullRequestKey } from '@shared/pull-request-ref';
import { AppError } from '../errors';
import type { GitHubConnections } from '../github/connections';
import { reviewContent, reviewDraft } from '../github/review-input';
import { createReviewSubmissionStore, type ReviewSubmissionStore } from '../github/review-store';

export const INBOX_QUERIES = {
  reviewRequested: 'is:pr is:open archived:false review-requested:@me',
  authored: 'is:pr is:open archived:false author:@me',
} as const;

const INBOX_LIMIT = 50;

const REPOSITORY_CHOICES = 100;

export const REPOSITORY_PAGE_SIZE = 30;

const STATE_QUALIFIERS: Record<PullRequestStateFilter, string> = {
  open: 'is:open',
  merged: 'is:merged',
  closed: 'is:closed is:unmerged',
  all: '',
};

const SCOPE_QUALIFIERS: Record<PullRequestScope, string> = {
  everyone: '',
  'review-requested': 'review-requested:@me',
  authored: 'author:@me',
  assigned: 'assignee:@me',
};

export function repositorySearch({
  repository,
  state,
  scope,
  text,
}: RepositoryPullRequestQuery): string {
  return [
    `repo:${repository.owner}/${repository.repo}`,
    'is:pr',
    STATE_QUALIFIERS[state],
    SCOPE_QUALIFIERS[scope],
    text.trim(),
  ]
    .filter(Boolean)
    .join(' ');
}

export type GitHubService = Pick<
  PlotApi,
  | 'listInbox'
  | 'getPullRequest'
  | 'submitPullRequestReview'
  | 'getPullRequestReviewDraft'
  | 'savePullRequestReviewDraft'
  | 'validatePullRequestReviewComments'
  | 'recoverPullRequestReview'
  | 'confirmPullRequestReviewRetry'
  | 'listAccessibleRepositories'
  | 'findRepository'
  | 'countOpenPullRequests'
  | 'listRepositoryPullRequests'
>;

function reviewPayload(value: {
  commitId: string;
  event: PullRequestReviewDraft['event'];
  body?: string;
  comments?: PullRequestReviewDraft['comments'];
}): string {
  return JSON.stringify({
    commitId: value.commitId,
    event: value.event,
    body: (value.body ?? '').trim(),
    comments: (value.comments ?? []).map(({ path, side, startLine, endLine, body }) => ({
      path,
      side,
      startLine,
      endLine,
      body: body.trim(),
    })),
  });
}

function sameReviewDraft(
  current: PullRequestReviewDraft | undefined,
  submitted: PullRequestReviewDraft,
): boolean {
  // Delivery metadata is not an edit; revision and location validity still are.
  return (
    !!current &&
    current.snapshot === submitted.snapshot &&
    current.stale === submitted.stale &&
    reviewPayload(current) === reviewPayload(submitted)
  );
}

export function createGitHubService(
  connections: GitHubConnections,
  store: ReviewSubmissionStore = createReviewSubmissionStore(),
): GitHubService {
  const submissions = new Set<string>();
  const identity = (id: string, ref: PullRequestRef) =>
    JSON.stringify([
      id,
      ref.host.toLowerCase(),
      ref.owner.toLowerCase(),
      ref.repo.toLowerCase(),
      ref.number,
    ]);
  const uncertain = () =>
    new AppError(
      'github-review-unverified',
      'A previous review may have reached GitHub. Check the pull request on GitHub before explicitly acknowledging a retry.',
    );
  return {
    async getPullRequestReviewDraft(ref) {
      const { account } = await connections.forHost(ref.host);
      const record = await store.read(identity(account.id, ref));
      return record.draft
        ? { ...record.draft, ...(record.attempt ? { uncertain: true } : {}) }
        : null;
    },
    async savePullRequestReviewDraft(ref, draft) {
      draft = reviewDraft(draft);
      const { account } = await connections.forHost(ref.host);
      await store.update(identity(account.id, ref), (record) => ({
        ...record,
        draft: draft ?? undefined,
      }));
    },
    async validatePullRequestReviewComments(input) {
      const { client } = await connections.forHost(input.ref.host);
      return client.validatePullRequestReviewComments(input);
    },
    async recoverPullRequestReview(ref) {
      const busyKey = pullRequestKey(ref).toLowerCase();
      if (submissions.has(busyKey)) throw uncertain();
      submissions.add(busyKey);
      try {
        const { account, client } = await connections.forHost(ref.host);
        const key = identity(account.id, ref);
        const record = await store.read(key);
        if (!record.attempt?.createdId) return null;
        const verified = await client.verifyPullRequestReview(
          record.attempt.input,
          record.attempt.createdId,
        );
        await store.update(key, (current) => ({
          ...current,
          attempt: undefined,
          draft:
            record.attempt?.draft && sameReviewDraft(current.draft, record.attempt.draft)
              ? undefined
              : current.draft,
        }));
        return verified;
      } catch (error) {
        throw new AppError(
          'github-review-unverified',
          'The previous review still cannot be verified. Check GitHub before acknowledging a retry.',
          { cause: error },
        );
      } finally {
        submissions.delete(busyKey);
      }
    },
    async confirmPullRequestReviewRetry(ref) {
      const { account } = await connections.forHost(ref.host);
      if (submissions.has(pullRequestKey(ref).toLowerCase())) throw uncertain();
      await store.update(identity(account.id, ref), (record) => ({
        ...record,
        attempt: undefined,
        draft: record.draft ? { ...record.draft, uncertain: false } : undefined,
      }));
    },
    async listInbox() {
      const { client } = await connections.current();
      const [reviewRequested, authored] = await Promise.all([
        client.searchPullRequests(INBOX_QUERIES.reviewRequested, INBOX_LIMIT),
        client.searchPullRequests(INBOX_QUERIES.authored, INBOX_LIMIT),
      ]);
      return { reviewRequested, authored };
    },

    async getPullRequest(ref) {
      const { client } = await connections.forHost(ref.host);
      return client.getPullRequest(ref);
    },

    async submitPullRequestReview(input) {
      input = { ...input, ...reviewContent(input) };
      const key = pullRequestKey(input.ref).toLowerCase();
      if (submissions.has(key)) {
        throw new AppError(
          'invalid-argument',
          'A review is already being submitted for this pull request.',
        );
      }
      submissions.add(key);
      try {
        const { client, account } = await connections.forHost(input.ref.host);
        const journalKey = identity(account.id, input.ref);
        const initialRecord = await store.read(journalKey);
        if (initialRecord.attempt) throw uncertain();
        const draft = initialRecord.draft;
        const submittedDraft =
          draft && reviewPayload(draft) === reviewPayload(input) ? draft : undefined;
        const pull = await client.getPullRequest(input.ref);
        if (pull.state !== 'open') {
          throw new AppError(
            'invalid-argument',
            'This pull request is no longer open. Refresh it before reviewing.',
          );
        }
        if (pull.head.sha !== input.commitId) {
          throw new AppError(
            'invalid-argument',
            'The pull request has new commits. Refresh and review the latest changes before submitting.',
          );
        }
        if (
          input.event !== 'COMMENT' &&
          account.login.toLowerCase() === pull.author.login.toLowerCase()
        ) {
          throw new AppError(
            'invalid-argument',
            'You cannot approve or request changes on your own pull request. Submit a comment instead.',
          );
        }
        await store.update(journalKey, (record) => ({
          ...record,
          attempt: { input, draft: submittedDraft },
        }));
        try {
          const result = await client.submitPullRequestReview(input, async (createdId) => {
            await store.update(journalKey, (record) => ({
              ...record,
              attempt: { input, createdId, draft: submittedDraft },
            }));
          });
          await store.update(journalKey, (record) => ({
            ...record,
            attempt: undefined,
            draft:
              submittedDraft && sameReviewDraft(record.draft, submittedDraft)
                ? undefined
                : record.draft,
          }));
          return result;
        } catch (error) {
          if (error instanceof AppError && error.code !== 'github-review-unverified') {
            await store.update(journalKey, (record) => ({ ...record, attempt: undefined }));
          }
          throw error;
        }
      } finally {
        submissions.delete(key);
      }
    },

    async listAccessibleRepositories() {
      const { client } = await connections.current();
      return client.listRepositories(REPOSITORY_CHOICES);
    },

    async findRepository(ref) {
      const { client } = await connections.forHost(ref.host);
      return client.getRepository(ref);
    },

    async countOpenPullRequests(ref) {
      const { client } = await connections.forHost(ref.host);
      return client.countOpenPullRequests(ref);
    },

    async listRepositoryPullRequests(query) {
      const { client } = await connections.forHost(query.repository.host);
      return client.searchPullRequestPage(
        repositorySearch(query),
        query.page,
        REPOSITORY_PAGE_SIZE,
      );
    },
  };
}

// A local folder may point at a server without a connected account, or at a repository the
// account cannot read. Neither has a pull request to show.
export function openPullRequestFinder(connections: GitHubConnections) {
  return async (base: RepositoryRef, head: string): Promise<PullRequestSummary | null> => {
    try {
      const { client } = await connections.forHost(base.host);
      return await client.findOpenPullRequest(base, head);
    } catch (error) {
      if (
        error instanceof AppError &&
        (error.code === 'github-no-account' || error.code === 'github-not-found')
      ) {
        return null;
      }
      throw error;
    }
  };
}
