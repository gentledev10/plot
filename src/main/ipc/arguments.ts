import { isAccountId, type TokenSignIn } from '@shared/accounts';
import {
  type AiProviderId,
  type AiSettings,
  isAiProviderId,
  isApiKey,
  parseAiSettings,
} from '@shared/ai';
import { isThemeSource, type ThemeSource } from '@shared/appearance';
import { isObjectId } from '@shared/diff';
import { isFontFamily, isFontId } from '@shared/fonts';
import {
  PULL_REQUEST_SCOPES,
  PULL_REQUEST_STATE_FILTERS,
  type PullRequestRef,
  type RepositoryPullRequestQuery,
  type RepositoryRef,
  type SubmitPullRequestReview,
} from '@shared/github';
import { isHost } from '@shared/hosts';
import type { IpcMethod, PlotApi } from '@shared/ipc';
import {
  isLocalCompare,
  isLocalRef,
  isLocalRepositoryId,
  type LocalTarget,
  MAX_LOCAL_COMMITS,
} from '@shared/local';
import { isPullRequestRef } from '@shared/pull-request-ref';
import { isRepositoryRef } from '@shared/repository-ref';
import type { ReviewQuestionRequest, ReviewVerificationRequest } from '@shared/review-activity';
import { type ExecutionRequest, NODE_TEST_PATH } from '@shared/review-execution';
import { AppError } from '../errors';
import { reviewContent, reviewDraft } from '../github/review-input';

export type ArgumentParsers = {
  [K in IpcMethod]: (args: readonly unknown[]) => Parameters<PlotApi[K]>;
};

const TOKEN = /^[\x21-\x7e]{1,512}$/;
const SIGN_IN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const argumentParsers: ArgumentParsers = {
  listAccounts: () => [],
  switchAccount: ([id]) => [accountId(id)],
  removeAccount: ([id]) => [accountId(id)],
  signInWithToken: ([input]) => [tokenSignIn(input)],
  signInWithGitHubCli: ([value]) => [host(value)],
  startBrowserSignIn: () => [],
  finishBrowserSignIn: ([id]) => [signInId(id)],
  cancelBrowserSignIn: ([id]) => [signInId(id)],
  listInbox: () => [],
  getPullRequest: ([ref]) => [pullRequestRef(ref)],
  submitPullRequestReview: ([input]) => [submitPullRequestReview(input)],
  getPullRequestReviewDraft: ([ref]) => [pullRequestRef(ref)],
  savePullRequestReviewDraft: ([ref, draft]) => [pullRequestRef(ref), reviewDraft(draft)],
  recoverPullRequestReview: ([ref]) => [pullRequestRef(ref)],
  confirmPullRequestReviewRetry: ([ref]) => [pullRequestRef(ref)],
  validatePullRequestReviewComments: ([input]) => {
    const raw = (input ?? {}) as Record<string, unknown>;
    if (!Array.isArray(raw.comments))
      throw new AppError('invalid-argument', 'Expected up to 50 review ranges.');
    return [
      {
        ref: pullRequestRef(raw.ref),
        commitId: objectId(raw.commitId),
        comments:
          reviewContent({ event: 'COMMENT', body: '', comments: raw.comments }, true).comments ??
          [],
      },
    ];
  },
  listAccessibleRepositories: () => [],
  findRepository: ([ref]) => [repositoryRef(ref)],
  countOpenPullRequests: ([ref]) => [repositoryRef(ref)],
  listRepositoryPullRequests: ([query]) => [repositoryPullRequestQuery(query)],
  getPullRequestDiff: ([ref]) => [pullRequestRef(ref)],
  readBlob: ([ref, blob]) => [pullRequestRef(ref), objectId(blob)],
  getReviewStatus: ([ref]) => [pullRequestRef(ref)],
  startReview: ([ref]) => [pullRequestRef(ref)],
  cancelReview: ([ref]) => [pullRequestRef(ref)],
  getReviewActivity: ([ref]) => [pullRequestRef(ref)],
  getReviewExecutionSupport: () => [],
  getReviewExecution: ([ref]) => [pullRequestRef(ref)],
  runReviewExecution: ([ref, request]) => [pullRequestRef(ref), executionRequest(request)],
  cancelReviewExecution: ([ref]) => [pullRequestRef(ref)],
  askReview: ([ref, request]) => [pullRequestRef(ref), reviewQuestion(request)],
  verifyReview: ([ref, request]) => [pullRequestRef(ref), reviewScope(request)],
  cancelReviewActivity: ([ref, kind]) => {
    if (kind !== 'question' && kind !== 'verification')
      throw new AppError('invalid-argument', 'Expected a review activity.');
    return [pullRequestRef(ref), kind];
  },
  getAiSettings: () => [],
  updateAiSettings: ([settings]) => [aiSettings(settings)],
  detectAiProviders: () => [],
  listAiModels: ([provider]) => [aiProvider(provider)],
  saveAiApiKey: ([provider, key]) => [aiProvider(provider), apiKey(key)],
  removeAiApiKey: ([provider]) => [aiProvider(provider)],
  setThemeSource: ([source]) => [themeSource(source)],
  listInstalledFonts: () => [],
  listAddedFonts: () => [],
  addFonts: () => [],
  readAddedFont: ([id]) => [fontId(id)],
  removeAddedFont: ([family]) => [fontFamily(family)],
  getPreferences: () => [],
  setPreference: ([key, value]) => [preferenceKey(key), preferenceValue(value)],
  openLocalRepository: () => [],
  listLocalRepositories: () => [],
  removeLocalRepository: ([id]) => [localRepositoryId(id)],
  getLocalStatus: ([id]) => [localRepositoryId(id)],
  findLocalPullRequest: ([id]) => [localRepositoryId(id)],
  getLocalHistory: ([id, ref]) =>
    ref === undefined ? [localRepositoryId(id)] : [localRepositoryId(id), localRef(ref)],
  getLocalReviewStatus: ([target]) => [localTarget(target)],
  startLocalReview: ([target]) => [localTarget(target)],
  cancelLocalReview: ([target]) => [localTarget(target)],
  getLocalDiff: ([target]) => [localTarget(target)],
  getLocalSignature: ([target]) => [localTarget(target)],
  readLocalBlob: ([id, blob]) => [localRepositoryId(id), objectId(blob)],
  readLocalFile: ([id, path]) => [localRepositoryId(id), relativePath(path)],
};

function submitPullRequestReview(value: unknown): SubmitPullRequestReview {
  const { ref, commitId, event, body, comments } = (value ?? {}) as Record<string, unknown>;
  return {
    ref: pullRequestRef(ref),
    commitId: objectId(commitId),
    ...reviewContent({ event, body, comments }),
  };
}

function executionRequest(value: unknown): ExecutionRequest {
  const scope = reviewScope(value);
  const raw = value as Record<string, unknown>;
  if (
    raw.kind === 'tests' &&
    Array.isArray(raw.paths) &&
    raw.paths.length >= 1 &&
    raw.paths.length <= 8
  ) {
    const paths = [...new Set(raw.paths.map(relativePath))];
    if (paths.every((path) => NODE_TEST_PATH.test(path))) return { ...scope, kind: 'tests', paths };
  }
  if (
    raw.kind === 'scenario' &&
    typeof raw.simulationId === 'string' &&
    /^[a-zA-Z0-9_-]{1,48}$/.test(raw.simulationId) &&
    Array.isArray(raw.inputs) &&
    raw.inputs.length >= 1 &&
    raw.inputs.length <= 4
  ) {
    const inputs: Extract<ExecutionRequest, { kind: 'scenario' }>['inputs'] = [];
    for (const entry of raw.inputs) {
      const { id, value } = (entry ?? {}) as Record<string, unknown>;
      if (
        typeof id !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,48}$/.test(id) ||
        inputs.some((v) => v.id === id) ||
        !(
          value === null ||
          typeof value === 'boolean' ||
          (typeof value === 'number' && Number.isFinite(value)) ||
          (typeof value === 'string' && value.length <= 300)
        )
      )
        throw new AppError('invalid-argument', 'Expected bounded scalar input values.');
      inputs.push({ id, value });
    }
    return { ...scope, kind: 'scenario', simulationId: raw.simulationId, inputs };
  }
  throw new AppError('invalid-argument', 'Select a bound scenario or up to eight Node test files.');
}

function reviewScope(value: unknown): ReviewVerificationRequest {
  const { head, unitId } = (value ?? {}) as Record<string, unknown>;
  if (unitId !== undefined && (typeof unitId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(unitId)))
    throw new AppError('invalid-argument', 'Expected a review unit.');
  return { head: objectId(head), ...(typeof unitId === 'string' ? { unitId } : {}) };
}
function reviewQuestion(value: unknown): ReviewQuestionRequest {
  const scope = reviewScope(value);
  const { question, selection } = (value ?? {}) as Record<string, unknown>;
  if (
    typeof question !== 'string' ||
    !question.trim() ||
    question.length > 2000 ||
    question.includes('\0')
  )
    throw new AppError('invalid-argument', 'Ask a question of up to 2000 characters.');
  if (selection === undefined) return { ...scope, question: question.trim() };
  const { path, side, startLine, endLine } = (selection ?? {}) as Record<string, unknown>;
  if (
    (side !== 'original' && side !== 'modified') ||
    !Number.isInteger(startLine) ||
    !Number.isInteger(endLine) ||
    Number(startLine) < 1 ||
    Number(endLine) < Number(startLine) ||
    Number(endLine) - Number(startLine) >= 120
  )
    throw new AppError('invalid-argument', 'Select up to 120 lines from one side of the diff.');
  return {
    ...scope,
    question: question.trim(),
    selection: {
      path: relativePath(path),
      side,
      startLine: Number(startLine),
      endLine: Number(endLine),
    },
  };
}

function localRepositoryId(value: unknown): string {
  if (!isLocalRepositoryId(value)) {
    throw new AppError('invalid-argument', 'Expected a local repository id.');
  }
  return value;
}

function localRef(value: unknown): string {
  if (!isLocalRef(value)) {
    throw new AppError('invalid-argument', 'Expected a Git branch name or object id.');
  }
  return value;
}

function localTarget(value: unknown): LocalTarget {
  const raw = (value ?? {}) as Record<string, unknown>;
  const { repositoryId, compare } = raw;
  if (!isLocalCompare(compare)) {
    throw new AppError('invalid-argument', 'Expected uncommitted changes or selected commits.');
  }
  const allowed =
    compare === 'commits'
      ? ['repositoryId', 'compare', 'commits', 'headRef']
      : ['repositoryId', 'compare'];
  if (Object.keys(raw).some((key) => !allowed.includes(key))) {
    throw new AppError('invalid-argument', 'That comparison cannot use these options.');
  }
  if (compare === 'commits') {
    if (
      !Array.isArray(raw.commits) ||
      raw.commits.length < 1 ||
      raw.commits.length > MAX_LOCAL_COMMITS ||
      new Set(raw.commits).size !== raw.commits.length
    ) {
      throw new AppError('invalid-argument', 'Select between one and 100 unique commits.');
    }
    return {
      repositoryId: localRepositoryId(repositoryId),
      compare,
      commits: raw.commits.map(objectId),
      ...(raw.headRef !== undefined ? { headRef: localRef(raw.headRef) } : {}),
    };
  }
  return { repositoryId: localRepositoryId(repositoryId), compare };
}

function relativePath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value === '' ||
    value.length > 4096 ||
    value.includes('\0') ||
    value.startsWith('/') ||
    value.split('/').includes('..')
  ) {
    throw new AppError('invalid-argument', 'Expected a path inside the repository.');
  }
  return value;
}

const PREFERENCE_KEY = /^[a-z][a-zA-Z0-9.-]{0,63}$/;
const MAX_PREFERENCE_BYTES = 64 * 1024;

function preferenceKey(value: unknown): string {
  if (typeof value !== 'string' || !PREFERENCE_KEY.test(value)) {
    throw new AppError('invalid-argument', 'Expected a preference name.');
  }
  return value;
}

function preferenceValue(value: unknown): unknown {
  const text = JSON.stringify(value ?? null);
  if (text.length > MAX_PREFERENCE_BYTES) {
    throw new AppError('invalid-argument', 'That preference is too large to save.');
  }
  return JSON.parse(text);
}

function themeSource(value: unknown): ThemeSource {
  if (!isThemeSource(value)) {
    throw new AppError('invalid-argument', 'Expected system, light, or dark.');
  }
  return value;
}

function fontId(value: unknown): string {
  if (!isFontId(value)) {
    throw new AppError('invalid-argument', 'Expected a font id.');
  }
  return value;
}

function fontFamily(value: unknown): string {
  if (!isFontFamily(value)) {
    throw new AppError('invalid-argument', 'Expected a font name.');
  }
  return value;
}

function aiProvider(value: unknown): AiProviderId {
  if (!isAiProviderId(value)) {
    throw new AppError('invalid-argument', 'Expected an AI tool.');
  }
  return value;
}

function apiKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!isApiKey(key)) {
    throw new AppError('invalid-argument', 'That does not look like an API key.');
  }
  return key;
}

function aiSettings(value: unknown): AiSettings {
  const settings = parseAiSettings(value);
  if (!settings) {
    throw new AppError('invalid-argument', 'Expected AI settings.');
  }
  return settings;
}

function pullRequestRef(value: unknown): PullRequestRef {
  if (!isPullRequestRef(value)) {
    throw new AppError('invalid-argument', 'Expected a pull request reference.');
  }
  return { host: value.host, owner: value.owner, repo: value.repo, number: value.number };
}

function repositoryRef(value: unknown): RepositoryRef {
  if (!isRepositoryRef(value)) {
    throw new AppError('invalid-argument', 'Expected a repository.');
  }
  return { host: value.host, owner: value.owner, repo: value.repo };
}

const SEARCH_TEXT = /^[^\p{Cc}]{0,256}$/u;

function repositoryPullRequestQuery(value: unknown): RepositoryPullRequestQuery {
  const { repository, state, scope, text, page } = (value ?? {}) as Record<string, unknown>;
  const stateFilter = PULL_REQUEST_STATE_FILTERS.find((candidate) => candidate === state);
  const scopeFilter = PULL_REQUEST_SCOPES.find((candidate) => candidate === scope);
  if (
    !stateFilter ||
    !scopeFilter ||
    typeof text !== 'string' ||
    !SEARCH_TEXT.test(text) ||
    typeof page !== 'number' ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 100
  ) {
    throw new AppError('invalid-argument', 'Expected a page of pull requests.');
  }
  return {
    repository: repositoryRef(repository),
    state: stateFilter,
    scope: scopeFilter,
    text,
    page,
  };
}

function objectId(value: unknown): string {
  if (!isObjectId(value)) {
    throw new AppError('invalid-argument', 'Expected a git object id.');
  }
  return value;
}

function accountId(value: unknown): string {
  if (!isAccountId(value)) {
    throw new AppError('invalid-argument', 'Expected an account id.');
  }
  return value;
}

function host(value: unknown): string {
  if (!isHost(value)) {
    throw new AppError('invalid-argument', 'Expected a host name such as github.com.');
  }
  return value;
}

function tokenSignIn(value: unknown): TokenSignIn {
  if (typeof value !== 'object' || value === null) {
    throw new AppError('invalid-argument', 'Expected a host and a token.');
  }
  const { host: rawHost, token } = value as Record<string, unknown>;
  if (typeof token !== 'string' || !TOKEN.test(token)) {
    throw new AppError('invalid-argument', 'That does not look like a GitHub token.');
  }
  return { host: host(rawHost), token };
}

function signInId(value: unknown): string {
  if (typeof value !== 'string' || !SIGN_IN_ID.test(value)) {
    throw new AppError('invalid-argument', 'Expected a sign-in id.');
  }
  return value;
}
