import { expect, it, vi } from 'vitest';
import { selectedReviewRanges } from './review-selections';

it('reads every native disjoint selection with inclusive original coordinates and excludes trailing column one', () => {
  const getSelections = vi.fn(() => [
    { startLineNumber: 2, startColumn: 2, endLineNumber: 5, endColumn: 1 },
    { startLineNumber: 9, startColumn: 1, endLineNumber: 11, endColumn: 4 },
    { startLineNumber: 15, startColumn: 1, endLineNumber: 15, endColumn: 1 },
  ]);
  expect(selectedReviewRanges({ getSelections }, 'renamed.ts', 'original')).toEqual([
    { path: 'renamed.ts', side: 'original', startLine: 2, endLine: 4 },
    { path: 'renamed.ts', side: 'original', startLine: 9, endLine: 11 },
  ]);
  expect(getSelections).toHaveBeenCalledOnce();
});
it('supports modified multiline ranges and ignores absent native selections', () => {
  expect(
    selectedReviewRanges(
      {
        getSelections: () => [
          { startLineNumber: 4, startColumn: 1, endLineNumber: 6, endColumn: 8 },
        ],
      },
      'new.ts',
      'modified',
    ),
  ).toEqual([{ path: 'new.ts', side: 'modified', startLine: 4, endLine: 6 }]);
  expect(selectedReviewRanges({ getSelections: () => null }, 'new.ts', 'modified')).toEqual([]);
});
