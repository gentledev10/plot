import { isObjectId } from '@shared/diff';
import type {
  PullRequestReviewComment,
  PullRequestReviewDraft,
  PullRequestReviewEvent,
} from '@shared/github';
import { AppError } from '../errors';

/** Shared main-process validation, including callers that do not go through IPC. */
export function reviewContent(
  value: { event: unknown; body?: unknown; comments?: unknown },
  allowBlank = false,
): {
  event: PullRequestReviewEvent;
  body: string;
  comments?: PullRequestReviewComment[];
} {
  const { event } = value;
  if (event !== 'COMMENT' && event !== 'APPROVE' && event !== 'REQUEST_CHANGES') {
    throw new AppError('invalid-argument', 'Choose a GitHub review event.');
  }
  let comments: PullRequestReviewComment[] | undefined;
  if (value.comments !== undefined) {
    if (!Array.isArray(value.comments) || value.comments.length > 50) {
      throw new AppError('invalid-argument', 'Submit up to 50 inline review comments.');
    }
    comments = Array.from(value.comments, (entry: unknown) => {
      const { path, side, startLine, endLine, body } = (entry ?? {}) as Record<string, unknown>;
      if (
        typeof path !== 'string' ||
        !path ||
        path.length > 4096 ||
        /[\p{Cc}\\]/u.test(path) ||
        path.startsWith('/') ||
        /^[A-Za-z]:/.test(path) ||
        path.split('/').some((part) => !part || part === '.' || part === '..') ||
        (side !== 'LEFT' && side !== 'RIGHT') ||
        !Number.isSafeInteger(startLine) ||
        !Number.isSafeInteger(endLine) ||
        Number(startLine) < 1 ||
        Number(endLine) < Number(startLine) ||
        typeof body !== 'string' ||
        (!allowBlank && !body.trim()) ||
        body.length > 65536 ||
        body.includes('\0')
      ) {
        throw new AppError(
          'invalid-argument',
          'Provide a safe repository path, an inclusive range on one diff side, and nonblank comment text of up to 65536 characters.',
        );
      }
      return { path, side, startLine: Number(startLine), endLine: Number(endLine), body };
    });
  }
  const body = value.body === undefined ? '' : value.body;
  if (
    typeof body !== 'string' ||
    body.length > 65536 ||
    body.includes('\0') ||
    // GitHub documents a required body for change requests. Keep this conservative;
    // inline-only COMMENT reviews supply an explicit empty body, never invented text.
    (!allowBlank && event === 'REQUEST_CHANGES' && !body.trim()) ||
    (!allowBlank && event === 'COMMENT' && !body.trim() && !comments?.length)
  ) {
    throw new AppError(
      'invalid-argument',
      'Provide a review body of up to 65536 characters. Change requests require a summary; comments require a summary or inline text.',
    );
  }
  return { event, body: body.trim(), ...(comments !== undefined ? { comments } : {}) };
}

export function reviewDraft(value: unknown): PullRequestReviewDraft | null {
  if (value === null) return null;
  const raw = (value ?? {}) as Record<string, unknown>;
  if (
    !isObjectId(raw.commitId) ||
    typeof raw.snapshot !== 'string' ||
    Buffer.byteLength(raw.snapshot, 'utf8') > 2 * 1024 * 1024 ||
    typeof raw.stale !== 'boolean' ||
    (raw.uncertain !== undefined && typeof raw.uncertain !== 'boolean') ||
    typeof raw.body !== 'string' ||
    !Array.isArray(raw.comments)
  ) {
    throw new AppError(
      'invalid-argument',
      'Expected a bounded review draft and an opaque snapshot of up to 2 MB.',
    );
  }
  const content = reviewContent(raw as { event: unknown }, true);
  return {
    commitId: raw.commitId,
    snapshot: raw.snapshot,
    stale: raw.stale,
    body: raw.body,
    event: content.event,
    comments: content.comments ?? [],
    ...(raw.uncertain !== undefined ? { uncertain: raw.uncertain } : {}),
  };
}
