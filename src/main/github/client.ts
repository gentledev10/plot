import type {
  GitHubUser,
  PullRequestDetail,
  PullRequestPage,
  PullRequestRef,
  PullRequestReview,
  PullRequestReviewComment,
  PullRequestSummary,
  RepositoryRef,
  SubmitPullRequestReview,
} from '@shared/github';
import { apiBaseUrl } from '@shared/hosts';
import { AppError } from '../errors';
import {
  toGitHubUser,
  toMergeBase,
  toPullRequestDetail,
  toPullRequestReview,
  toPullRequestSummaryFromList,
  toPullRequestSummaryFromSearch,
  toRepositoryRef,
} from './mappers';
import { assertReviewRanges } from './review-diff';
import { reviewContent } from './review-input';
import type { TokenProvider } from './token';

export interface GitHubClient {
  getViewer(): Promise<GitHubUser>;
  searchPullRequests(query: string, limit: number): Promise<PullRequestSummary[]>;
  searchPullRequestPage(query: string, page: number, perPage: number): Promise<PullRequestPage>;
  getPullRequest(ref: PullRequestRef): Promise<PullRequestDetail>;
  submitPullRequestReview(
    input: SubmitPullRequestReview,
    created?: (id: number) => Promise<void>,
  ): Promise<PullRequestReview>;
  verifyPullRequestReview(input: SubmitPullRequestReview, id: number): Promise<PullRequestReview>;
  validatePullRequestReviewComments(input: {
    ref: PullRequestRef;
    commitId: string;
    comments: PullRequestReviewComment[];
  }): Promise<{ index: number; message: string }[]>;
  getMergeBase(ref: PullRequestRef, base: string, head: string): Promise<string>;
  listRepositories(limit: number): Promise<RepositoryRef[]>;
  getRepository(ref: RepositoryRef): Promise<RepositoryRef>;
  countOpenPullRequests(ref: RepositoryRef): Promise<number>;
  findOpenPullRequest(base: RepositoryRef, head: string): Promise<PullRequestSummary | null>;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface GitHubClientOptions {
  fetch: Fetch;
  tokens: TokenProvider;
  userAgent: string;
  host: string;
  apiUrl?: string;
}

export function createGitHubClient({
  fetch,
  tokens,
  userAgent,
  host,
  apiUrl = apiBaseUrl(host),
}: GitHubClientOptions): GitHubClient {
  async function send(path: string, isRetry = false, init: RequestInit = {}): Promise<Response> {
    const token = await tokens.getToken();
    let response: Response;
    try {
      response = await fetch(`${apiUrl}${path}`, {
        ...init,
        headers: {
          ...init.headers,
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'User-Agent': userAgent,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
    } catch (error) {
      if (init.method === 'POST') throw unverifiedReview(error);
      throw new AppError('network', `Could not reach ${host}. Check your connection.`, {
        cause: error,
      });
    }
    if (response.status === 401 && !isRetry && init.method !== 'POST') {
      tokens.invalidate(token);
      return send(path, true);
    }
    if (!response.ok) {
      if (init.method === 'POST' && response.status >= 500) throw unverifiedReview(undefined);
      const error = await toAppError(response);
      if (
        init.method === 'POST' &&
        response.status === 403 &&
        error.code === 'github-request-failed'
      ) {
        throw new AppError(
          error.code,
          `${error.message} Review submission requires repository access and Pull requests: write permission for fine-grained tokens (or the repo scope for classic tokens on private repositories). Check Settings > Accounts and organization policies.`,
          { cause: error },
        );
      }
      throw error;
    }
    return response;
  }

  async function request(path: string): Promise<unknown> {
    return (await send(path)).json();
  }

  async function searchPullRequestPage(
    query: string,
    page: number,
    perPage: number,
  ): Promise<PullRequestPage> {
    const params = new URLSearchParams({
      q: query,
      sort: 'updated',
      order: 'desc',
      per_page: String(perPage),
      page: String(page),
    });
    const result = (await request(`/search/issues?${params}`)) as {
      items?: unknown;
      total_count?: unknown;
    };
    if (!Array.isArray(result.items) || typeof result.total_count !== 'number') {
      throw new AppError('github-request-failed', 'GitHub returned an unexpected search result.');
    }
    return {
      pullRequests: result.items.map((item) => toPullRequestSummaryFromSearch(item, host)),
      total: result.total_count,
    };
  }

  async function verifyReview(input: SubmitPullRequestReview, id: number) {
    const { body, comments } = reviewContent(input);
    const path = `${repositoryPath(input.ref)}/pulls/${input.ref.number}/reviews`;
    const verified = toPullRequestReview(await request(`${path}/${id}`));
    const expectedState = {
      COMMENT: 'COMMENTED',
      APPROVE: 'APPROVED',
      REQUEST_CHANGES: 'CHANGES_REQUESTED',
    }[input.event];
    if (
      verified.id !== id ||
      verified.commitId !== input.commitId ||
      verified.state !== expectedState ||
      verified.body !== body
    ) {
      throw new Error('Review verification did not match the submission.');
    }
    if (comments?.length) {
      const readback = await send(`${path}/${id}/comments?per_page=100`);
      const returned: unknown = await readback.json();
      if (readback.headers.get('link')?.includes('rel="next"')) {
        throw new Error('Inline review comment verification was incomplete.');
      }
      verifyInlineComments(returned, comments, input.commitId, id);
    }
    return verified;
  }

  async function validateComments(input: {
    ref: PullRequestRef;
    commitId: string;
    comments: PullRequestReviewComment[];
  }) {
    const comments =
      reviewContent({ event: 'COMMENT', body: '', comments: input.comments }, true).comments ?? [];
    const pullPath = `${repositoryPath(input.ref)}/pulls/${input.ref.number}`;
    const patches = new Map<string, unknown>();
    const unmatched = new Set(comments.map((comment) => comment.path));
    for (let page = 1; page <= 30 && unmatched.size; page++) {
      const files: unknown = await request(`${pullPath}/files?per_page=100&page=${page}`);
      if (!Array.isArray(files) || files.length > 100)
        throw new AppError(
          'invalid-argument',
          'GitHub diff files are unavailable. Refresh before reviewing.',
        );
      for (const raw of files) {
        const file = raw as Record<string, unknown> | null;
        if (file && typeof file.filename === 'string' && unmatched.has(file.filename)) {
          patches.set(file.filename, file.patch);
          unmatched.delete(file.filename);
        }
      }
      if (files.length < 100) break;
    }
    const errors: { index: number; message: string }[] = [];
    comments.forEach((comment, index) => {
      try {
        assertReviewRanges(patches.get(comment.path), [comment]);
      } catch (error) {
        errors.push({
          index,
          message: `${comment.path} (${comment.side} ${comment.startLine}-${comment.endLine}): ${(error as Error).message}`,
        });
      }
    });
    if (errors.length) return errors;
    const latest = toPullRequestDetail(await request(pullPath), input.ref);
    if (latest.state !== 'open' || latest.head.sha !== input.commitId) {
      return comments.map((_, index) => ({
        index,
        message:
          'The pull request changed. Refresh and review the latest changes before submitting.',
      }));
    }
    return errors;
  }

  return {
    async getViewer() {
      return toGitHubUser(await request('/user'));
    },

    async searchPullRequests(query, limit) {
      return (await searchPullRequestPage(query, 1, limit)).pullRequests;
    },

    searchPullRequestPage,

    async getPullRequest(ref) {
      return toPullRequestDetail(await request(`${repositoryPath(ref)}/pulls/${ref.number}`), ref);
    },

    validatePullRequestReviewComments: validateComments,

    verifyPullRequestReview: verifyReview,

    async submitPullRequestReview(input, createdCallback) {
      const { body, comments } = reviewContent(input);
      const path = `${repositoryPath(input.ref)}/pulls/${input.ref.number}/reviews`;
      if (comments?.length) {
        const errors = await validateComments({ ...input, comments });
        if (errors.length)
          throw new AppError('invalid-argument', errors.map((error) => error.message).join('\n'));
      }
      const response = await send(path, false, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commit_id: input.commitId,
          event: input.event,
          body,
          ...(comments?.length
            ? {
                comments: comments.map((comment) => ({
                  path: comment.path,
                  side: comment.side,
                  line: comment.endLine,
                  body: comment.body,
                  ...(comment.startLine !== comment.endLine
                    ? {
                        start_line: comment.startLine,
                        start_side: comment.side,
                      }
                    : {}),
                })),
              }
            : {}),
        }),
      });
      try {
        const created = (await response.json()) as { id?: unknown };
        if (!Number.isSafeInteger(created?.id) || Number(created.id) < 1)
          throw new Error('GitHub did not return a safe created review ID.');
        const id = Number(created.id);
        await createdCallback?.(id);
        return await verifyReview(input, id);
      } catch (error) {
        throw unverifiedReview(error);
      }
    },

    async getMergeBase(ref, base, head) {
      return toMergeBase(
        await request(`${repositoryPath(ref)}/compare/${base}...${head}?per_page=1`),
      );
    },

    async listRepositories(limit) {
      const params = new URLSearchParams({
        sort: 'pushed',
        per_page: String(limit),
        affiliation: 'owner,collaborator,organization_member',
      });
      const repositories = await request(`/user/repos?${params}`);
      if (!Array.isArray(repositories)) {
        throw new AppError(
          'github-request-failed',
          'GitHub returned an unexpected repository list.',
        );
      }
      return repositories.map((repository) => toRepositoryRef(repository, host));
    },

    async getRepository(ref) {
      return toRepositoryRef(await request(repositoryPath(ref)), host);
    },

    // GitHub has no count endpoint. With one pull request per page, the number of the last
    // page in the Link header is the count.
    async countOpenPullRequests(ref) {
      const response = await send(`${repositoryPath(ref)}/pulls?state=open&per_page=1`);
      const last = lastPage(response.headers.get('link'));
      if (last !== undefined) {
        return last;
      }
      const pulls = await response.json();
      return Array.isArray(pulls) ? pulls.length : 0;
    },

    async findOpenPullRequest(base, head) {
      const params = new URLSearchParams({ state: 'open', head, per_page: '1' });
      const pulls = await request(`${repositoryPath(base)}/pulls?${params}`);
      if (!Array.isArray(pulls)) {
        throw new AppError(
          'github-request-failed',
          'GitHub returned an unexpected pull request list.',
        );
      }
      return pulls[0] === undefined ? null : toPullRequestSummaryFromList(pulls[0], host);
    },
  };
}

function verifyInlineComments(
  value: unknown,
  expected: PullRequestReviewComment[],
  commitId: string,
  reviewId: number,
): void {
  if (!Array.isArray(value) || value.length !== expected.length) {
    throw new Error('Inline review comment count did not match.');
  }
  const remaining = [...expected];
  const ids = new Set<number>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid inline review comment.');
    const comment = raw as Record<string, unknown>;
    if (
      !Number.isSafeInteger(comment.id) ||
      Number(comment.id) < 1 ||
      ids.has(Number(comment.id)) ||
      comment.commit_id !== commitId ||
      comment.pull_request_review_id !== reviewId ||
      comment.in_reply_to_id != null
    )
      throw new Error('Inline review comment identity did not match.');
    ids.add(Number(comment.id));
    const index = remaining.findIndex(
      (expected) =>
        comment.path === expected.path &&
        comment.side === expected.side &&
        comment.line === expected.endLine &&
        comment.body === expected.body &&
        (expected.startLine === expected.endLine
          ? comment.start_line == null && comment.start_side == null
          : comment.start_line === expected.startLine && comment.start_side === expected.side),
    );
    if (index < 0) throw new Error('Inline review comment did not match the submission.');
    remaining.splice(index, 1);
  }
}

function unverifiedReview(cause: unknown): AppError {
  return new AppError(
    'github-review-unverified',
    'GitHub may have received your review, but Plot could not verify it. Do not resubmit before checking the pull request on GitHub.',
    { cause },
  );
}

function repositoryPath({ owner, repo }: RepositoryRef): string {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

export function lastPage(link: string | null): number | undefined {
  const match = /[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(link ?? '');
  return match?.[1] ? Number(match[1]) : undefined;
}

async function toAppError(response: Response): Promise<AppError> {
  const sso = response.headers.get('x-github-sso');
  if (sso) {
    const url = /url=(\S+)/.exec(sso)?.[1];
    return new AppError(
      'github-sso-required',
      url
        ? `Your organization requires single sign-on for this token. Authorize it at ${url}`
        : 'Your organization requires single sign-on. Authorize this sign-in for the organization on GitHub, then try again.',
    );
  }
  if (response.status === 401) {
    return new AppError(
      'github-unauthorized',
      'GitHub no longer accepts the sign-in for this account. Sign in again in Settings > Accounts.',
    );
  }
  if (isRateLimited(response)) {
    return new AppError('github-rate-limited', rateLimitMessage(response));
  }
  if (response.status === 404) {
    return new AppError(
      'github-not-found',
      'GitHub could not find it, or your account does not have access.',
    );
  }
  return new AppError(
    'github-request-failed',
    `GitHub returned ${response.status}: ${await readMessage(response)}`,
  );
}

function isRateLimited(response: Response): boolean {
  return (
    (response.status === 403 || response.status === 429) &&
    (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'))
  );
}

function rateLimitMessage(response: Response): string {
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) {
    const time = new Date(reset * 1000).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `GitHub rate limit reached. Try again after ${time}.`;
  }
  return 'GitHub rate limit reached. Try again in a minute.';
}

async function readMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown; errors?: unknown };
    const detail = Array.isArray(body.errors)
      ? body.errors.map((error) => (error as { message?: unknown })?.message).find(isString)
      : undefined;
    if (detail) {
      return detail;
    }
    if (typeof body.message === 'string') {
      return body.message;
    }
  } catch {}
  return response.statusText || 'Unknown error';
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}
