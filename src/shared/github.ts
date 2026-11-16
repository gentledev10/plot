export interface GitHubUser {
  login: string;
  avatarUrl: string;
}

export interface RepositoryRef {
  host: string;
  owner: string;
  repo: string;
}

export interface PullRequestRef extends RepositoryRef {
  number: number;
}

export type PullRequestReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';

export interface PullRequestReviewComment {
  path: string;
  side: 'LEFT' | 'RIGHT';
  startLine: number;
  endLine: number;
  body: string;
}

export interface PullRequestReviewDraft {
  commitId: string;
  snapshot: string;
  body: string;
  event: PullRequestReviewEvent;
  comments: PullRequestReviewComment[];
  stale: boolean;
  uncertain?: boolean;
}

export interface SubmitPullRequestReview {
  ref: PullRequestRef;
  commitId: string;
  event: PullRequestReviewEvent;
  body?: string;
  comments?: PullRequestReviewComment[];
}

export interface PullRequestReview {
  id: number;
  url: string;
  state: string;
  body: string;
  commitId: string;
}

export type PullRequestState = 'open' | 'closed' | 'merged';

export interface PullRequestSummary {
  ref: PullRequestRef;
  title: string;
  author: GitHubUser;
  isDraft: boolean;
  state: PullRequestState;
  updatedAt: string;
  url: string;
}

export interface PullRequestDetail extends PullRequestSummary {
  body: string;
  nodeId: string;
  base: { ref: string; sha: string };
  head: { ref: string; sha: string };
  additions: number;
  deletions: number;
  changedFiles: number;
}

export interface PullRequestPage {
  pullRequests: PullRequestSummary[];
  total: number;
}

export const PULL_REQUEST_STATE_FILTERS = ['open', 'merged', 'closed', 'all'] as const;

export type PullRequestStateFilter = (typeof PULL_REQUEST_STATE_FILTERS)[number];

export const PULL_REQUEST_SCOPES = [
  'everyone',
  'review-requested',
  'authored',
  'assigned',
] as const;

export type PullRequestScope = (typeof PULL_REQUEST_SCOPES)[number];

export interface RepositoryPullRequestQuery {
  repository: RepositoryRef;
  state: PullRequestStateFilter;
  scope: PullRequestScope;
  text: string;
  page: number;
}

export interface Inbox {
  reviewRequested: PullRequestSummary[];
  authored: PullRequestSummary[];
}
