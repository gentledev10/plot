import type { ReviewCodeSelection } from '@shared/review-unit';

interface NativeRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}
export function selectedReviewRanges(
  editor: { getSelections(): NativeRange[] | null },
  path: string,
  side: 'original' | 'modified',
): ReviewCodeSelection[] {
  return (editor.getSelections() ?? [])
    .filter(
      (range) =>
        range.startLineNumber !== range.endLineNumber || range.startColumn !== range.endColumn,
    )
    .map((range) => ({
      path,
      side,
      startLine: range.startLineNumber,
      endLine:
        range.endLineNumber -
        Number(range.endColumn === 1 && range.endLineNumber > range.startLineNumber),
    }));
}
