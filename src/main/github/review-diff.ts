import type { PullRequestReviewComment } from '@shared/github';
import { AppError } from '../errors';

/** A selected range must be wholly present in one complete GitHub diff hunk. */
export function assertReviewRanges(patch: unknown, comments: PullRequestReviewComment[]): void {
  const unavailable = () =>
    new AppError(
      'invalid-argument',
      'An inline range is unavailable in the current GitHub diff. Refresh the pull request and select a complete range within one diff hunk. Binary, missing or truncated patches cannot be reviewed inline.',
    );
  if (typeof patch !== 'string' || !patch || patch.length > 4 * 1024 * 1024) throw unavailable();
  const hunks: { left: number; leftCount: number; right: number; rightCount: number }[] = [];
  let current: (typeof hunks)[number] | undefined;
  let leftUsed = 0;
  let rightUsed = 0;
  const complete = () => {
    if (current && (leftUsed !== current.leftCount || rightUsed !== current.rightCount))
      throw unavailable();
  };
  const rows = patch.split('\n');
  for (const [index, row] of rows.entries()) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/.exec(row);
    if (header) {
      complete();
      current = {
        left: Number(header[1]),
        leftCount: Number(header[2] ?? 1),
        right: Number(header[3]),
        rightCount: Number(header[4] ?? 1),
      };
      if (
        Object.values(current).some((value) => !Number.isSafeInteger(value)) ||
        (current.leftCount > 0 && current.left < 1) ||
        (current.rightCount > 0 && current.right < 1) ||
        !Number.isSafeInteger(current.left + current.leftCount) ||
        !Number.isSafeInteger(current.right + current.rightCount)
      )
        throw unavailable();
      hunks.push(current);
      leftUsed = 0;
      rightUsed = 0;
    } else if (
      row === '\\ No newline at end of file' ||
      (row === '' && index === rows.length - 1)
    ) {
      // Diff metadata consumes no source line.
    } else {
      if (!current) throw unavailable();
      if (row.startsWith(' ')) {
        leftUsed++;
        rightUsed++;
      } else if (row.startsWith('-')) leftUsed++;
      else if (row.startsWith('+')) rightUsed++;
      else throw unavailable();
      if (leftUsed > current.leftCount || rightUsed > current.rightCount) throw unavailable();
    }
  }
  complete();
  for (const comment of comments) {
    if (
      !hunks.some((hunk) => {
        const start = comment.side === 'LEFT' ? hunk.left : hunk.right;
        const count = comment.side === 'LEFT' ? hunk.leftCount : hunk.rightCount;
        return count > 0 && comment.startLine >= start && comment.endLine < start + count;
      })
    )
      throw unavailable();
  }
}
