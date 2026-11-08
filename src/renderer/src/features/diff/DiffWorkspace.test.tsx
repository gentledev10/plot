import type { ReviewUnitFile } from '@shared/review-unit';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { renderWithApi } from '../../../test/render';
import { writePreference } from '../../lib/preferences';
import type { LineRequest } from './DiffViewer';
import { DiffWorkspace } from './DiffWorkspace';

vi.mock('./FileDiff', () => ({
  FileDiff: ({
    file,
    revealLine,
    initialChange,
  }: {
    file: { path: string };
    revealLine?: LineRequest;
    initialChange?: string;
  }) => (
    <pre data-testid="editor">
      {JSON.stringify({ path: file.path, initialChange, ...revealLine })}
    </pre>
  ),
}));
const target = {
  kind: 'pull-request' as const,
  ref: { host: 'github.com', owner: 'example', repo: 'app', number: 1 },
};
const focusFiles: ReviewUnitFile[] = [
  {
    path: 'a.ts',
    role: 'implementation',
    reason: '',
    ranges: [
      { startLine: 2, endLine: 3 },
      { startLine: 8, endLine: 10 },
    ],
    beforeRanges: [],
  },
  {
    path: 'deleted.ts',
    role: 'implementation',
    reason: '',
    ranges: [],
    beforeRanges: [{ startLine: 4, endLine: 6 }],
  },
];
function Harness() {
  const [selectedPath, onSelectPath] = useState('a.ts');
  const [focused, setFocused] = useState(true);
  return (
    <DiffWorkspace
      target={target}
      header={null}
      onRefresh={() => {}}
      selectedPath={selectedPath}
      onSelectPath={onSelectPath}
      focusFiles={focused ? focusFiles : undefined}
      scopeKey={focused ? 'revision:unit' : 'all'}
      onExitScope={focused ? () => setFocused(false) : undefined}
    />
  );
}
it('navigates every related range across files and baseline-only deletions without replacing whole-diff navigation', async () => {
  writePreference('keymap', {
    'review.nextRelatedRange': ['Meta+J'],
    'review.viewAll': ['Meta+U'],
  });
  renderWithApi(<Harness />, {
    getPullRequestDiff: vi.fn().mockResolvedValue({
      head: 'revision',
      mergeBase: 'base',
      files: focusFiles.map((file) => ({
        path: file.path,
        status: file.path === 'deleted.ts' ? 'deleted' : 'modified',
        kind: 'file',
        oldBlob: 'a',
        newBlob: file.path === 'deleted.ts' ? null : 'b',
        additions: 1,
        deletions: 1,
      })),
    }),
  });
  const next = await screen.findByRole('button', { name: 'Next related range' });
  expect(screen.getByRole('button', { name: 'Previous related range' })).toBeDisabled();
  expect(screen.getByTestId('editor')).toHaveTextContent('"line":2');
  fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true });
  expect(screen.getByTestId('editor')).toHaveTextContent('"line":8');
  expect(screen.getByTestId('editor')).toHaveTextContent('"endLine":10');
  await userEvent.click(next);
  expect(screen.getByTestId('editor')).toHaveTextContent('"path":"deleted.ts"');
  expect(screen.getByTestId('editor')).toHaveTextContent('"side":"original"');
  expect(next).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Previous related range' }));
  expect(screen.getByTestId('editor')).toHaveTextContent('"line":8');
  expect(screen.getByRole('button', { name: 'Next difference (F7)' })).toBeVisible();
  fireEvent.keyDown(document.body, { key: 'u', code: 'KeyU', metaKey: true });
  expect(screen.queryByRole('button', { name: 'Next related range' })).not.toBeInTheDocument();
});

it('keeps whole-diff first and last jumps when F7 switches between scoped files', async () => {
  renderWithApi(<Harness />, {
    getPullRequestDiff: vi.fn().mockResolvedValue({
      head: 'revision',
      mergeBase: 'base',
      files: focusFiles.map((file) => ({
        path: file.path,
        status: 'modified',
        kind: 'file',
        oldBlob: 'a',
        newBlob: 'b',
        additions: 1,
        deletions: 1,
      })),
    }),
  });
  await screen.findByTestId('editor');
  fireEvent.keyDown(document.body, { key: 'F7', code: 'F7' });
  fireEvent.keyDown(document.body, { key: 'F7', code: 'F7' });
  expect(screen.getByTestId('editor')).toHaveTextContent('"initialChange":"first"');
  fireEvent.keyDown(document.body, { key: 'F7', code: 'F7', shiftKey: true });
  fireEvent.keyDown(document.body, { key: 'F7', code: 'F7', shiftKey: true });
  expect(screen.getByTestId('editor')).toHaveTextContent('"initialChange":"last"');
  expect(screen.getByTestId('editor')).not.toHaveTextContent('"line":2');
});
