import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { renderWithApi } from '../../../test/render';
import type { LineRequest } from './DiffViewer';
import { DiffWorkspace, type LocationRequest } from './DiffWorkspace';

vi.mock('./FileDiff', () => ({
  FileDiff: ({ revealLine }: { revealLine?: LineRequest }) => (
    <pre data-testid="range">{JSON.stringify(revealLine)}</pre>
  ),
}));
function Harness() {
  const [unit, setUnit] = useState(1);
  const [reveal, setReveal] = useState<LocationRequest>();
  return (
    <>
      <button
        type="button"
        onClick={() => setReveal({ path: 'a.ts', line: 3, endLine: 5, side: 'modified', key: 1 })}
      >
        Open citation
      </button>
      <button type="button" onClick={() => setUnit(2)}>
        Read second purpose
      </button>
      <button type="button" onClick={() => setUnit(1)}>
        Return to first purpose
      </button>
      <DiffWorkspace
        target={{
          kind: 'pull-request',
          ref: { host: 'github.com', owner: 'example', repo: 'app', number: 1 },
        }}
        header={null}
        selectedPath="a.ts"
        onSelectPath={() => {}}
        onRefresh={() => {}}
        reveal={reveal}
        scopeKey={`revision:${unit}`}
        focusFiles={[
          {
            path: 'a.ts',
            role: 'implementation',
            reason: '',
            ranges: [{ startLine: unit * 10, endLine: unit * 10 + 2 }],
            beforeRanges: [],
          },
        ]}
        onExitScope={() => {}}
      />
    </>
  );
}
it('reanchors two purposes in one file instead of retaining a citation from the previous purpose', async () => {
  renderWithApi(<Harness />, {
    getPullRequestDiff: vi.fn().mockResolvedValue({
      head: 'revision',
      mergeBase: 'base',
      files: [
        {
          path: 'a.ts',
          status: 'modified',
          kind: 'file',
          oldBlob: 'old',
          newBlob: 'new',
          additions: 1,
          deletions: 1,
        },
      ],
    }),
  });
  await screen.findByTestId('range');
  await userEvent.click(screen.getByRole('button', { name: 'Open citation' }));
  expect(screen.getByTestId('range')).toHaveTextContent('"line":3');
  await userEvent.click(screen.getByRole('button', { name: 'Read second purpose' }));
  expect(screen.getByTestId('range')).toHaveTextContent('"line":20');
  expect(screen.getByTestId('range')).toHaveTextContent('"endLine":22');
  await userEvent.click(screen.getByRole('button', { name: 'Return to first purpose' }));
  expect(screen.getByTestId('range')).toHaveTextContent('"line":10');
  expect(screen.getByTestId('range')).not.toHaveTextContent('"line":3');
});
