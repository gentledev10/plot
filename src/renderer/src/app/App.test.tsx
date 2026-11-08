import { DEFAULT_AI_SETTINGS } from '@shared/ai';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { anAccountList, aPullRequestDetail, aPullRequestSummary } from '../../test/builders';
import { renderWithApi } from '../../test/render';
import { initializePreferences } from '../lib/preferences';
import { App } from './App';

vi.mock('../features/diff/DiffViewer', () => import('../../test/fake-diff-viewer'));

beforeEach(() => {
  window.innerWidth = 1440;
});

const diff = {
  mergeBase: 'c'.repeat(40),
  head: 'd'.repeat(40),
  files: [
    {
      path: 'src/login.ts',
      status: 'modified' as const,
      kind: 'file' as const,
      oldBlob: 'a'.repeat(40),
      newBlob: 'b'.repeat(40),
      additions: 4,
      deletions: 1,
    },
  ],
};

function api() {
  return {
    listAccounts: vi.fn().mockResolvedValue(anAccountList()),
    listInbox: vi.fn().mockResolvedValue({
      reviewRequested: [aPullRequestSummary(42, { title: 'Fix login redirect' })],
      authored: [],
    }),
    getPullRequest: vi.fn().mockResolvedValue(aPullRequestDetail({ title: 'Fix login redirect' })),
    getPullRequestDiff: vi.fn().mockResolvedValue(diff),
    readBlob: vi.fn().mockResolvedValue({ kind: 'text', text: 'export {}' }),
  };
}

describe('App', () => {
  it('continues related ranges from Back and Forward source visits within and across files', async () => {
    const fake = api();
    fake.getPullRequestDiff.mockResolvedValue({
      ...diff,
      files: [...diff.files, { ...diff.files[0], path: 'src/logout.ts' }],
    });
    renderWithApi(<App />, {
      ...fake,
      getReviewStatus: vi.fn().mockResolvedValue({
        state: 'done',
        head: diff.head,
        createdAt: '2026-11-01T00:00:00Z',
        review: {
          summary: 'Fixture',
          changes: [],
          flows: [],
          architecture: { nodes: [], edges: [] },
          impacts: [],
          readingOrder: [],
          units: [
            {
              id: 'unit-one',
              title: 'Unit one',
              summary: 'Fixture',
              rationale: 'Fixture',
              rationaleEvidence: 'description',
              files: [
                {
                  path: 'src/login.ts',
                  role: 'implementation',
                  reason: 'Fixture',
                  ranges: [
                    { startLine: 2, endLine: 3 },
                    { startLine: 8, endLine: 10 },
                  ],
                  beforeRanges: [],
                },
                {
                  path: 'src/logout.ts',
                  role: 'implementation',
                  reason: 'Fixture',
                  ranges: [{ startLine: 4, endLine: 6 }],
                  beforeRanges: [],
                },
              ],
              changeTitles: [],
              visualTitles: [],
              simulationIds: [],
              reviewPointTitles: [],
            },
          ],
        },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    await userEvent.click(await screen.findByRole('button', { name: '1. Unit one' }));
    const ranges = screen.getByRole('navigation', { name: 'Related ranges' });
    const next = within(ranges).getByRole('button', { name: 'Next related range' });
    const previous = within(ranges).getByRole('button', { name: 'Previous related range' });
    const traverse = (direction: 'back' | 'forward') =>
      fireEvent.keyDown(document.body, {
        key: direction === 'back' ? '[' : ']',
        code: direction === 'back' ? 'BracketLeft' : 'BracketRight',
        metaKey: true,
      });
    expect(ranges).toHaveTextContent('1 / 3');
    expect(previous).toBeDisabled();
    await userEvent.click(next);
    expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-reveal-line', '8');
    traverse('back');
    expect(ranges).toHaveTextContent('1 / 3');
    expect(previous).toBeDisabled();
    expect(next).toBeEnabled();
    traverse('forward');
    expect(ranges).toHaveTextContent('2 / 3');
    expect(previous).toBeEnabled();
    await userEvent.click(next);
    expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/logout.ts');
    expect(ranges).toHaveTextContent('3 / 3');
    expect(next).toBeDisabled();
    traverse('back');
    expect(ranges).toHaveTextContent('2 / 3');
    expect(next).toBeEnabled();
    traverse('forward');
    expect(ranges).toHaveTextContent('3 / 3');
    expect(next).toBeDisabled();
    traverse('back');
    traverse('back');
    await userEvent.click(next);
    expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/login.ts');
    expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-reveal-line', '8');
    expect(ranges).toHaveTextContent('2 / 3');
    await userEvent.click(next);
    await userEvent.click(previous);
    expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-reveal-line', '8');
    expect(ranges).toHaveTextContent('2 / 3');
  });
  it.each(['src/login.ts', 'src/logout.ts'])(
    'reveals a committed quick-open selection from maximized AI: %s',
    async (path) => {
      const fake = api();
      fake.getPullRequestDiff.mockResolvedValue({
        ...diff,
        files: [...diff.files, { ...diff.files[0], path: 'src/logout.ts' }],
      });
      const { container } = renderWithApi(<App />, fake);
      await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
      await screen.findByTestId('diff-viewer');
      fireEvent.keyDown(document.body, { key: "'", code: 'Quote', shiftKey: true, metaKey: true });
      expect(container.querySelector('main')).toHaveAttribute('hidden');
      fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', metaKey: true });
      const dialog = await screen.findByRole('dialog', { name: 'Changed files' });
      await userEvent.type(within(dialog).getByRole('combobox'), path);
      fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'Enter' });
      expect(screen.queryByRole('dialog', { name: 'Changed files' })).not.toBeInTheDocument();
      expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-path', path);
      expect(container.querySelector('main')).not.toHaveAttribute('hidden');
    },
  );
  it('refreshes the open comparison from maximized AI without enabling hidden editor commands', async () => {
    const fake = {
      ...api(),
      getReviewStatus: vi.fn().mockResolvedValue({
        state: 'done',
        head: diff.head,
        createdAt: new Date().toISOString(),
        review: {
          summary: 'Saved overview.',
          changes: [],
          flows: [],
          architecture: { nodes: [], edges: [] },
          impacts: [],
          readingOrder: [],
        },
      }),
    };
    renderWithApi(<App />, fake);
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    await screen.findByTestId('diff-viewer');
    await screen.findByText('Saved overview.');
    await userEvent.click(screen.getByRole('button', { name: "Maximize (⇧⌘')" }));
    const callsBefore = fake.getPullRequestDiff.mock.calls.length;
    const inboxCallsBefore = fake.listInbox.mock.calls.length;
    fake.getPullRequestDiff.mockResolvedValue({ ...diff, head: 'f'.repeat(40) });
    const panel = screen.getByRole('complementary', { name: 'AI overview' });
    const focus = within(panel).getByRole('button', { name: "Restore (⇧⌘')" });
    focus.focus();
    fireEvent.keyDown(focus, { key: 'r', code: 'KeyR', metaKey: true });
    await vi.waitFor(() => expect(fake.getPullRequestDiff.mock.calls.length).toBe(callsBefore + 1));
    expect(fake.listInbox).toHaveBeenCalledTimes(inboxCallsBefore);
    expect(
      await within(panel).findByText(
        'This overview belongs to a different revision. Generate again to review the current changes.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    fireEvent.keyDown(focus, { key: 'P', code: 'KeyP', metaKey: true, shiftKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Commands' });
    expect(
      within(dialog).queryByRole('option', { name: /Next difference/ }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('option', { name: /Next file/ })).not.toBeInTheDocument();
  });
  it('refuses to restore a changed uncommitted snapshot even when changed paths are identical', async () => {
    const repository = { id: '0123456789abcdef', name: 'api', path: '/work/api' };
    const getLocalSignature = vi.fn().mockResolvedValue('snapshot-one');
    const { queryClient } = renderWithApi(<App />, {
      ...api(),
      listLocalRepositories: vi.fn().mockResolvedValue([repository]),
      getLocalSignature,
      getLocalDiff: vi.fn().mockResolvedValue({
        branch: 'feature',
        base: { name: 'HEAD', commit: 'f'.repeat(40) },
        files: [
          { ...diff.files[0], newBlob: null },
          { ...diff.files[0], path: 'src/logout.ts', newBlob: null },
        ],
      }),
      readLocalBlob: vi.fn().mockResolvedValue({ kind: 'text', text: 'old' }),
      readLocalFile: vi.fn().mockResolvedValue({ kind: 'text', text: 'working snapshot' }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Local changes' }));
    await userEvent.click(await screen.findByRole('button', { name: /^api/ }));
    await screen.findByTestId('diff-viewer');
    await userEvent.click(screen.getByRole('treeitem', { name: /logout\.ts/ }));
    getLocalSignature.mockResolvedValue('snapshot-two');
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['local-signature'] });
    });
    fireEvent.keyDown(document.body, { key: '[', code: 'BracketLeft', metaKey: true });
    expect(
      await screen.findByText(
        'This visited comparison is no longer available. Choose a file to read the current changes.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('diff-viewer')).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'F7' });
    fireEvent.keyDown(document.body, { key: 'F7' });
    expect(screen.queryByTestId('diff-viewer')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('treeitem', { name: /login\.ts/ }));
    expect(await screen.findByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/login.ts');
  });
  it('opens application command search with eligible actions and customized bindings', async () => {
    initializePreferences({ keymap: { 'view.toggleReview': ['Meta+9'] } }, () => {});
    const fake = api();
    renderWithApi(<App />, fake);
    fireEvent.keyDown(document.body, { key: 'P', code: 'KeyP', metaKey: true, shiftKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Commands' });
    expect(within(dialog).getByRole('combobox', { name: 'Search commands' })).toHaveFocus();
    expect(
      within(dialog).getByRole('option', { name: /Open a local repository/ }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('option', { name: /Show or hide the AI overview/ }),
    ).toHaveTextContent('⌘9');
    expect(
      within(dialog).queryByRole('option', { name: /Next difference/ }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Commands' })).not.toBeInTheDocument();
  });
  it('quick opens only changed full paths and cancels without changing the source', async () => {
    const fake = api();
    fake.getPullRequestDiff.mockResolvedValue({
      ...diff,
      files: [...diff.files, { ...diff.files[0], path: 'other/login.ts' }],
    });
    renderWithApi(<App />, fake);
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    await screen.findByTestId('diff-viewer');
    fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', metaKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Changed files' });
    expect(within(dialog).getByRole('option', { name: 'src/login.ts' })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: 'other/login.ts' })).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole('combobox'), 'src/');
    fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'Escape' });
    expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-path', 'other/login.ts');
  });
  it('traverses visited files rather than leaving the review and truncates forward jumps', async () => {
    const fake = api();
    fake.getPullRequestDiff.mockResolvedValue({
      ...diff,
      files: [
        ...diff.files,
        { ...diff.files[0], path: 'src/logout.ts' },
        { ...diff.files[0], path: 'src/session.ts' },
      ],
    });
    renderWithApi(<App />, fake);
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    await screen.findByTestId('diff-viewer');
    await userEvent.click(await screen.findByRole('treeitem', { name: /logout\.ts/ }));
    expect(await screen.findByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/logout.ts');
    fireEvent.keyDown(document.body, { code: 'BracketLeft', key: '[', metaKey: true });
    await vi.waitFor(() =>
      expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/login.ts'),
    );
    fireEvent.keyDown(document.body, { code: 'BracketRight', key: ']', metaKey: true });
    await vi.waitFor(() =>
      expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/logout.ts'),
    );
    fireEvent.keyDown(document.body, { code: 'BracketLeft', key: '[', metaKey: true });
    await vi.waitFor(() =>
      expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/login.ts'),
    );
    await userEvent.click(screen.getByRole('treeitem', { name: /session\.ts/ }));
    fireEvent.keyDown(document.body, { code: 'BracketRight', key: ']', metaKey: true });
    expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/session.ts');
  });
  it.each(['original', 'modified'] as const)(
    'carries %s citation ranges into the diff editor',
    async (side) => {
      renderWithApi(<App />, {
        ...api(),
        getReviewStatus: vi.fn().mockResolvedValue({
          state: 'done',
          head: diff.head,
          createdAt: new Date().toISOString(),
          review: {
            summary: 'Side-specific evidence.',
            changes: [
              {
                title: 'Range',
                before: 'Was old.',
                after: 'Is new.',
                [side === 'original' ? 'beforeLocation' : 'afterLocation']: {
                  path: 'src/login.ts',
                  line: 2,
                  endLine: 4,
                  side,
                  verified: true,
                },
              },
            ],
            flows: [],
            architecture: { nodes: [], edges: [] },
            impacts: [],
            readingOrder: [],
          },
        }),
      });
      await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
      await userEvent.click(await screen.findByRole('button', { name: 'src/login.ts:2–4' }));
      const viewer = await screen.findByTestId('diff-viewer');
      expect(viewer).toHaveAttribute('data-reveal-side', side);
      expect(viewer).toHaveAttribute('data-reveal-line', '2');
      expect(viewer).toHaveAttribute('data-reveal-end', '4');
    },
  );
  it('nests review format under AI settings and opens the matching page', async () => {
    renderWithApi(<App />, {
      ...api(),
      detectAiProviders: vi.fn().mockResolvedValue([]),
      getAiSettings: vi.fn().mockResolvedValue(DEFAULT_AI_SETTINGS),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = screen.getByRole('dialog');
    const aiChildren = within(dialog).getByRole('list', { name: 'AI overview settings' });
    const format = within(aiChildren).getByRole('button', { name: 'Review format' });
    await userEvent.click(format);
    expect(format).toHaveAttribute('aria-current', 'page');
    expect(
      within(dialog).getByRole('heading', { name: 'AI overview / Review format' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('list', { name: 'Review steps' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'AI overview' }));
    expect(within(dialog).getByRole('heading', { name: 'AI overview' })).toBeInTheDocument();
    expect(format).not.toHaveAttribute('aria-current');
  });

  it('offers GitHub connection before sign-in and a direct pull request opener after sign-in', async () => {
    const fake = { ...api(), listAccounts: vi.fn().mockResolvedValue(anAccountList([])) };
    const { queryClient } = renderWithApi(<App />, fake);
    await userEvent.click(screen.getByRole('button', { name: 'Connect GitHub…' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    act(() => queryClient.setQueryData(['accounts'], anAccountList()));
    await userEvent.click(await screen.findByRole('button', { name: 'Open a pull request…' }));
    expect(screen.queryByRole('button', { name: 'Connect GitHub…' })).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Find or open a pull request' })).toHaveFocus();
  });

  it('opens a pull request from the inbox and shows its changed files', async () => {
    const fake = api();
    renderWithApi(<App />, fake);

    expect(
      screen.getByText('Open a local folder or a pull request to compare changes file by file.'),
    ).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));

    expect(
      await screen.findByRole('heading', { name: 'Fix login redirect', level: 1 }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('treeitem', { name: /login\.ts/ })).toBeInTheDocument();
    expect(await screen.findByTestId('diff-viewer')).toHaveAttribute('data-path', 'src/login.ts');
    expect(fake.getPullRequestDiff).toHaveBeenCalledWith({
      host: 'github.com',
      owner: 'octocat',
      repo: 'hello-world',
      number: 42,
    });
  });

  it('returns to the inbox and keeps the last pull request highlighted', async () => {
    renderWithApi(<App />, api());

    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    const files = await screen.findByRole('complementary', { name: 'Changed files' });
    await userEvent.click(within(files).getByRole('button', { name: 'Pull requests' }));

    expect(await screen.findByRole('button', { name: /Fix login redirect/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(
      screen.getByText('Open a local folder or a pull request to compare changes file by file.'),
    ).toBeInTheDocument();
  });

  it('jumps to the line a review item points at', async () => {
    const fake = {
      ...api(),
      getReviewStatus: vi.fn().mockResolvedValue({
        state: 'done',
        head: 'd'.repeat(40),
        createdAt: new Date().toISOString(),
        review: {
          summary: 'Fixes the redirect.',
          changes: [
            {
              title: 'Open redirect',
              before: 'Redirects went anywhere.',
              after: 'The target is checked first.',
              location: { path: 'src/login.ts', line: 7, verified: true },
            },
          ],
          flows: [],
          architecture: { nodes: [], edges: [] },
          impacts: [],
          readingOrder: [],
        },
      }),
    };
    renderWithApi(<App />, fake);

    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'src/login.ts:7' }));

    expect(await screen.findByTestId('diff-viewer')).toHaveAttribute('data-reveal-line', '7');
  });

  it('maximizes the AI panel over the diff and restores it to show the code', async () => {
    const fake = {
      ...api(),
      getReviewStatus: vi.fn().mockResolvedValue({
        state: 'done',
        head: 'd'.repeat(40),
        createdAt: new Date().toISOString(),
        review: {
          summary: 'Fixes the redirect.',
          changes: [
            {
              title: 'Open redirect',
              before: 'Redirects went anywhere.',
              after: 'The target is checked first.',
              location: { path: 'src/login.ts', line: 7, verified: true },
            },
          ],
          flows: [],
          architecture: { nodes: [], edges: [] },
          impacts: [],
          readingOrder: [],
        },
      }),
    };
    renderWithApi(<App />, fake);
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    await screen.findByTestId('diff-viewer');

    await userEvent.click(await screen.findByRole('button', { name: "Maximize (⇧⌘')" }));
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Changed files' })).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'AI overview' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'src/login.ts:7' }));
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(await screen.findByTestId('diff-viewer')).toHaveAttribute('data-reveal-line', '7');

    fireEvent.keyDown(document.body, { key: "'", code: 'Quote', shiftKey: true, metaKey: true });
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "'", code: 'Quote', shiftKey: true, metaKey: true });
    expect(screen.getByRole('main')).toBeInTheDocument();
  });

  it('hides and shows the sidebar from the tool window bar', async () => {
    renderWithApi(<App />, api());
    const toggle = screen.getByRole('button', { name: 'Pull requests', pressed: true });

    await userEvent.click(toggle);

    expect(screen.queryByRole('complementary', { name: 'Pull requests' })).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(await screen.findByRole('button', { name: 'Open a pull request…' }));
    expect(screen.getByRole('searchbox', { name: 'Find or open a pull request' })).toHaveFocus();
    expect(screen.getByRole('complementary', { name: 'Pull requests' })).toBeInTheDocument();
  });

  it('remembers which panels were hidden', async () => {
    const { unmount } = renderWithApi(<App />, api());
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    await userEvent.click(screen.getByRole('button', { name: 'AI overview', pressed: true }));
    unmount();

    renderWithApi(<App />, api());
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));

    expect(screen.getByRole('button', { name: 'AI overview', pressed: false })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'AI overview' })).not.toBeInTheDocument();
  });

  it('remembers panel widths set by dragging their edge', () => {
    const { unmount, container } = renderWithApi(<App />, api());
    const handle = screen.getByRole('separator', { name: 'Resize the sidebar' });

    fireEvent.pointerDown(handle, { button: 0, clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 360, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect((container.firstChild as HTMLElement).style.getPropertyValue('--sidebar-width')).toBe(
      '360px',
    );
    unmount();

    const again = renderWithApi(<App />, api());
    expect(
      (again.container.firstChild as HTMLElement).style.getPropertyValue('--sidebar-width'),
    ).toBe('360px');
  });

  it('toggles panels from the keyboard', async () => {
    renderWithApi(<App />, api());
    const sidebar = () => screen.queryByRole('complementary', { name: 'Pull requests' });
    const review = () => screen.queryByRole('complementary', { name: 'AI overview' });

    fireEvent.keyDown(document.body, { key: '2', code: 'Digit2', metaKey: true });
    expect(review()).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: '2', code: 'Digit2', metaKey: true });
    expect(review()).not.toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'F12', metaKey: true, shiftKey: true });
    expect(sidebar()).not.toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'F12', metaKey: true, shiftKey: true });
    expect(sidebar()).toBeInTheDocument();
    expect(review()).not.toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: '1', code: 'Digit1', metaKey: true });
    expect(sidebar()).not.toBeInTheDocument();
  });

  it('opens settings from the app menu and applies a changed shortcut right away', async () => {
    const { menu } = renderWithApi(<App />, api());

    act(() => menu.send('open-settings'));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keymap' }));
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Remove ⌘1 from Show or hide pull requests' }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add a shortcut for Show or hide pull requests' }),
    );
    fireEvent.keyDown(
      within(dialog).getByRole('button', {
        name: 'Press the new shortcut for Show or hide pull requests',
      }),
      { key: 'b', code: 'KeyB', ctrlKey: true, altKey: true },
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close settings' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB', ctrlKey: true, altKey: true });
    expect(screen.queryByRole('complementary', { name: 'Pull requests' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pull requests' })).toHaveAttribute(
      'title',
      'Pull requests (⌃⌥B)',
    );
  });

  it('keeps shortcuts quiet while settings are open', async () => {
    renderWithApi(<App />, api());
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));

    fireEvent.keyDown(document.body, { key: '1', code: 'Digit1', metaKey: true });

    expect(screen.getByRole('button', { name: 'Pull requests', hidden: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('goes back to the list and focuses the URL field to open another pull request', async () => {
    renderWithApi(<App />, api());
    await userEvent.click(await screen.findByRole('button', { name: /Fix login redirect/ }));
    await screen.findByRole('treeitem', { name: /login\.ts/ });

    fireEvent.keyDown(document.body, { key: 'o', code: 'KeyO', metaKey: true });

    expect(
      await screen.findByRole('searchbox', { name: 'Find or open a pull request' }),
    ).toHaveFocus();
  });

  it('opens a local folder with uncommitted changes selected by default', async () => {
    const repository = { id: '0123456789abcdef', name: 'api', path: '/work/api' };
    const getLocalDiff = vi.fn().mockResolvedValue({ branch: 'main', base: null, files: [] });
    renderWithApi(<App />, {
      ...api(),
      openLocalRepository: vi.fn().mockResolvedValue(repository),
      listLocalRepositories: vi.fn().mockResolvedValue([repository]),
      getLocalDiff,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Open a local folder…' }));
    expect(await screen.findByRole('radio', { name: 'Uncommitted only' })).toBeChecked();
    expect(getLocalDiff).toHaveBeenCalledWith({
      repositoryId: repository.id,
      compare: 'uncommitted',
    });
    expect(screen.queryByRole('radio', { name: 'Branch changes' })).not.toBeInTheDocument();
  });

  it('shows uncommitted work by default and preserves local AI and refresh', async () => {
    const repository = { id: '0123456789abcdef', name: 'api', path: '/work/api' };
    const file = {
      path: 'src/server.ts',
      status: 'modified' as const,
      kind: 'file' as const,
      oldBlob: 'e'.repeat(40),
      newBlob: null,
      additions: 1,
      deletions: 1,
    };
    const getLocalDiff = vi.fn().mockResolvedValue({
      branch: 'feature',
      base: { name: 'HEAD', commit: 'f'.repeat(40) },
      files: [file],
    });
    const getLocalSignature = vi.fn().mockResolvedValue('first');
    const startLocalReview = vi.fn().mockResolvedValue(undefined);
    const getLocalReviewStatus = vi.fn().mockResolvedValue({ state: 'idle' });
    const { queryClient } = renderWithApi(<App />, {
      ...api(),
      listLocalRepositories: vi.fn().mockResolvedValue([repository]),
      getLocalDiff,
      getLocalSignature,
      startLocalReview,
      getLocalReviewStatus,
      readLocalBlob: vi.fn().mockResolvedValue({ kind: 'text', text: 'listen(80)' }),
      readLocalFile: vi.fn().mockResolvedValue({ kind: 'text', text: 'listen(8080)' }),
    });

    await userEvent.click(screen.getByRole('button', { name: 'Local changes' }));
    await userEvent.click(await screen.findByRole('button', { name: /^api/ }));

    expect(await screen.findByRole('heading', { name: 'api', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Compared with the last commit, fffffff.')).toBeInTheDocument();
    expect(await screen.findByRole('treeitem', { name: /server\.ts/ })).toBeInTheDocument();
    expect(await screen.findByTestId('original')).toHaveTextContent('listen(80)');
    expect(screen.getByTestId('modified')).toHaveTextContent('listen(8080)');
    expect(screen.queryByRole('complementary', { name: 'AI overview' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'AI overview', pressed: false }));
    expect(await screen.findByRole('button', { name: 'Explain local changes' })).toBeEnabled();
    expect(startLocalReview).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Explain local changes' }));
    await vi.waitFor(() =>
      expect(startLocalReview).toHaveBeenCalledWith({
        repositoryId: repository.id,
        compare: 'uncommitted',
      }),
    );
    expect(getLocalReviewStatus).toHaveBeenCalledWith({
      repositoryId: repository.id,
      compare: 'uncommitted',
    });

    getLocalSignature.mockResolvedValue('second');
    await act(() => queryClient.refetchQueries({ queryKey: ['local-signature'] }));
    await vi.waitFor(() => expect(getLocalDiff).toHaveBeenCalledTimes(2));

    expect(screen.getByRole('radio', { name: 'Uncommitted only' })).toBeChecked();
    expect(screen.getByRole('complementary', { name: 'AI overview' })).toBeVisible();
    expect(getLocalDiff).toHaveBeenLastCalledWith({
      repositoryId: repository.id,
      compare: 'uncommitted',
    });

    const files = screen.getByRole('complementary', { name: 'Changed files' });
    await userEvent.click(within(files).getByRole('button', { name: 'Local changes' }));
    expect(await screen.findByRole('button', { name: /^api/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('compares only explicitly checked commits and clears them when the history branch changes', async () => {
    const repository = { id: '0123456789abcdef', name: 'api', path: '/work/api' };
    const commits = ['Newest fix', 'Unselected middle', 'Older fix'].map((subject, index) => ({
      sha: String(index + 1).repeat(40),
      parents: [],
      subject,
      author: 'A developer',
      date: '2026-11-01T12:00:00Z',
    }));
    const getLocalDiff = vi.fn().mockResolvedValue({ branch: 'feature', base: null, files: [] });
    const getLocalHistory = vi.fn().mockResolvedValue({
      branches: [
        { name: 'feature', current: true, remote: false },
        { name: 'main', current: false, remote: false },
      ],
      commits,
      hasMore: true,
    });
    const getLocalSignature = vi.fn().mockResolvedValue('same');
    const { queryClient } = renderWithApi(<App />, {
      ...api(),
      listLocalRepositories: vi.fn().mockResolvedValue([repository]),
      getLocalDiff,
      getLocalHistory,
      getLocalSignature,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Local changes' }));
    await userEvent.click(await screen.findByRole('button', { name: /^api/ }));
    await userEvent.click(screen.getByRole('radio', { name: 'Selected commits' }));
    expect(await screen.findByText('Select commits to compare their changes.')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Newest fix/ }));
    await vi.waitFor(() =>
      expect(getLocalDiff).toHaveBeenLastCalledWith({
        repositoryId: repository.id,
        compare: 'commits',
        commits: ['1'.repeat(40)],
      }),
    );
    await userEvent.click(screen.getByRole('checkbox', { name: /Older fix/ }));
    await vi.waitFor(() =>
      expect(getLocalDiff).toHaveBeenLastCalledWith({
        repositoryId: repository.id,
        compare: 'commits',
        commits: ['1'.repeat(40), '3'.repeat(40)],
      }),
    );
    expect(screen.getByRole('checkbox', { name: /Unselected middle/ })).not.toBeChecked();
    expect(screen.getByText('Showing the latest 100 commits.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /Newest fix/ }));
    await vi.waitFor(() =>
      expect(getLocalDiff).toHaveBeenLastCalledWith({
        repositoryId: repository.id,
        compare: 'commits',
        commits: ['3'.repeat(40)],
      }),
    );
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Commit history branch' }),
      'main',
    );
    await vi.waitFor(() => expect(getLocalHistory).toHaveBeenLastCalledWith(repository.id, 'main'));
    expect(await screen.findByRole('checkbox', { name: /Older fix/ })).not.toBeChecked();
    expect(screen.getByText('Select commits to compare their changes.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /Newest fix/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Older fix/ }));
    const expected = {
      repositoryId: repository.id,
      compare: 'commits',
      headRef: 'main',
      commits: ['1'.repeat(40), '3'.repeat(40)],
    };
    await vi.waitFor(() => expect(getLocalDiff).toHaveBeenLastCalledWith(expected));
    await act(() => queryClient.refetchQueries({ queryKey: ['local-signature'] }));
    expect(getLocalSignature).toHaveBeenLastCalledWith(expected);
    const beforeRefresh = getLocalDiff.mock.calls.length;
    fireEvent.keyDown(document.body, { key: 'r', code: 'KeyR', metaKey: true });
    await vi.waitFor(() => expect(getLocalDiff.mock.calls.length).toBeGreaterThan(beforeRefresh));
    expect(getLocalDiff).toHaveBeenLastCalledWith(expected);
    await userEvent.click(screen.getByRole('radio', { name: 'Uncommitted only' }));
    await vi.waitFor(() =>
      expect(getLocalDiff).toHaveBeenLastCalledWith({
        repositoryId: repository.id,
        compare: 'uncommitted',
      }),
    );
  });

  it('keeps pull requests and local changes in separate tool windows', async () => {
    renderWithApi(<App />, {
      ...api(),
      listLocalRepositories: vi
        .fn()
        .mockResolvedValue([{ id: '0123456789abcdef', name: 'api', path: '/work/api' }]),
    });
    const pullRequests = () => screen.queryByRole('complementary', { name: 'Pull requests' });
    const localChanges = () => screen.queryByRole('complementary', { name: 'Local changes' });
    expect(pullRequests()).toBeInTheDocument();
    expect(localChanges()).not.toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: '0', code: 'Digit0', metaKey: true });
    expect(localChanges()).toBeInTheDocument();
    expect(pullRequests()).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^api/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Local changes' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.keyDown(document.body, { key: '0', code: 'Digit0', metaKey: true });
    expect(localChanges()).not.toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: '1', code: 'Digit1', metaKey: true });
    expect(pullRequests()).toBeInTheDocument();
  });

  it('shows a folder opened from the File menu in the local changes window', async () => {
    const repository = { id: '0123456789abcdef', name: 'api', path: '/work/api' };
    const { menu } = renderWithApi(<App />, {
      ...api(),
      openLocalRepository: vi.fn().mockResolvedValue(repository),
      listLocalRepositories: vi.fn().mockResolvedValue([repository]),
      getLocalDiff: vi.fn().mockResolvedValue({ branch: 'main', base: null, files: [] }),
      getLocalSignature: vi.fn().mockResolvedValue('same'),
    });

    act(() => menu.send('open-local-repository'));

    const files = await screen.findByRole('complementary', { name: 'Changed files' });
    expect(within(files).getByRole('button', { name: 'Local changes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Local changes', pressed: true })).toBeVisible();
  });

  it('remembers which tool window was showing', async () => {
    const { unmount } = renderWithApi(<App />, api());
    await userEvent.click(screen.getByRole('button', { name: 'Local changes' }));
    unmount();

    renderWithApi(<App />, api());

    expect(screen.getByRole('complementary', { name: 'Local changes' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Pull requests' })).not.toBeInTheDocument();
  });

  it('browses the pull requests of a saved repository and comes back one step at a time', async () => {
    const repository = { host: 'github.com', owner: 'acme', repo: 'api' };
    initializePreferences({ 'pullRequests.repositories': [repository] }, () => {});
    const fake = {
      ...api(),
      countOpenPullRequests: vi.fn().mockResolvedValue(1),
      listRepositoryPullRequests: vi.fn().mockResolvedValue({
        pullRequests: [
          aPullRequestSummary(7, {
            title: 'Retry webhooks',
            ref: { ...repository, number: 7 },
          }),
        ],
        total: 1,
      }),
    };
    renderWithApi(<App />, fake);

    await userEvent.click(await screen.findByRole('button', { name: /^acme\/api/ }));
    const browse = await screen.findByRole('complementary', { name: 'acme/api' });
    await userEvent.click(await within(browse).findByRole('button', { name: /Retry webhooks/ }));
    expect(fake.getPullRequestDiff).toHaveBeenCalledWith({ ...repository, number: 7 });

    const files = await screen.findByRole('complementary', { name: 'Changed files' });
    await userEvent.click(within(files).getByRole('button', { name: 'acme/api' }));
    expect(await screen.findByRole('complementary', { name: 'acme/api' })).toBeVisible();

    fireEvent.keyDown(document.body, { key: '[', code: 'BracketLeft', metaKey: true });
    expect(screen.getByRole('complementary', { name: 'Changed files' })).toBeVisible();
    fireEvent.keyDown(document.body, { key: ']', code: 'BracketRight', metaKey: true });
    const returned = await screen.findByRole('complementary', { name: 'acme/api' });
    await userEvent.click(within(returned).getByRole('button', { name: 'Back to pull requests' }));
    expect(screen.getByRole('complementary', { name: 'Pull requests' })).toBeVisible();
    fireEvent.keyDown(document.body, { key: '[', code: 'BracketLeft', metaKey: true });
    expect(screen.getByRole('complementary', { name: 'acme/api' })).toBeVisible();
  });

  it('opens the pull request of a local folder in the pull requests window', async () => {
    const repository = { id: '0123456789abcdef', name: 'api', path: '/work/api' };
    const ref = { host: 'github.com', owner: 'acme', repo: 'api', number: 7 };
    const fake = {
      ...api(),
      listLocalRepositories: vi.fn().mockResolvedValue([repository]),
      getLocalStatus: vi.fn().mockResolvedValue({ branch: 'retry', changedFiles: 1 }),
      findLocalPullRequest: vi
        .fn()
        .mockResolvedValue(aPullRequestSummary(7, { ref, title: 'Retry webhooks' })),
      getLocalDiff: vi.fn().mockResolvedValue({ branch: 'retry', base: null, files: [] }),
      getLocalSignature: vi.fn().mockResolvedValue('same'),
    };
    renderWithApi(<App />, fake);

    await userEvent.click(screen.getByRole('button', { name: 'Local changes' }));
    await userEvent.click(await screen.findByRole('button', { name: /^api/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Pull request #7' }));

    expect(fake.getPullRequestDiff).toHaveBeenCalledWith(ref);
    expect(screen.getByRole('button', { name: 'Pull requests', pressed: true })).toBeVisible();
  });

  it('opens a pull request pasted as a URL', async () => {
    const fake = api();
    renderWithApi(<App />, fake);

    await userEvent.type(
      await screen.findByRole('searchbox', { name: 'Find or open a pull request' }),
      'https://github.com/acme/api/pull/9{Enter}',
    );

    expect(await screen.findByRole('heading', { name: 'Fix login redirect' })).toBeInTheDocument();
    expect(fake.getPullRequest).toHaveBeenCalledWith({
      host: 'github.com',
      owner: 'acme',
      repo: 'api',
      number: 9,
    });
  });
});
