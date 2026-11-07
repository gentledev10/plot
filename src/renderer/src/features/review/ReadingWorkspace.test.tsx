import type { ReviewStatus } from '@shared/review';
import { retryUnit } from '@shared/review-unit.fixture';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithApi } from '../../../test/render';
import type { LocationRequest } from '../diff/DiffWorkspace';
import { diffKeys } from '../diff/queries';
import { PullRequestWorkspace } from '../pull-request/PullRequestWorkspace';
import { reviewKeys } from './queries';
import { ReviewPanel } from './ReviewPanel';
import { useReviewPlan } from './ReviewPlanProvider';

vi.mock('../pull-request/PullRequestHeader', () => ({
  PullRequestHeader: () => <div>PR header</div>,
}));
vi.mock('../diff/FileDiff', () => ({
  FileDiff: ({ file, revealLine }: { file: { path: string }; revealLine?: LocationRequest }) => (
    <pre data-testid="file-content" data-reveal={JSON.stringify(revealLine)}>
      {file.path}
    </pre>
  ),
}));
const ref = { host: 'github.com', owner: 'example', repo: 'app', number: 1 };
const files = ['src/retry.ts', 'src/retry.test.ts', 'README.md'].map((path) => ({
  path,
  status: 'modified' as const,
  kind: 'file' as const,
  additions: 1,
  deletions: 1,
  oldBlob: null,
  newBlob: null,
}));
function HideChanges() {
  const { plan, change } = useReviewPlan();
  return (
    <button
      type="button"
      onClick={() =>
        change({
          ...plan,
          steps: plan.steps.map((step) =>
            step.kind === 'changes' ? { ...step, visible: false } : step,
          ),
        })
      }
    >
      Hide changes step
    </button>
  );
}
function Harness({
  reviewVisible = true,
  citation,
}: {
  reviewVisible?: boolean;
  citation?: LocationRequest;
}) {
  const [path, select] = useState<string | undefined>(citation?.path);
  const [reveal, setReveal] = useState<LocationRequest>();
  return (
    <>
      {citation && (
        <button type="button" onClick={() => setReveal(citation)}>
          Open citation
        </button>
      )}
      <PullRequestWorkspace
        target={ref}
        selectedPath={path}
        onSelectPath={select}
        reviewVisible={reviewVisible}
        reveal={reveal}
      />
      <ReviewPanel target={ref} onOpenLocation={(location) => select(location.path)} />
      <HideChanges />
    </>
  );
}
const done: ReviewStatus = {
  state: 'done',
  head: 'a'.repeat(40),
  mergeBase: 'b'.repeat(40),
  createdAt: new Date().toISOString(),
  review: {
    summary: 'Reliable delivery.',
    changes: [{ title: 'Temporary failures', before: 'Stops.', after: 'Retries.' }],
    units: [retryUnit()],
    architecture: { nodes: [], edges: [] },
    flows: [],
    impacts: [],
    readingOrder: [],
  },
};
describe('semantic reading workspace', () => {
  it.each([
    ['all', 'View all'],
    ['remaining', 'Other changed files (1)'],
    ['retry', 'View all'],
  ])(
    'invalidates citations after unit %s leaves and reenters its scope',
    async (id, scopeButton) => {
      const user = userEvent.setup();
      renderWithApi(
        <Harness
          citation={{ path: 'src/retry.ts', line: 30, endLine: 32, side: 'original', key: 1 }}
        />,
        {
          getReviewStatus: vi.fn().mockResolvedValue({
            ...done,
            review: { ...done.review, units: [{ ...retryUnit(), id }] },
          }),
          getPullRequestDiff: vi
            .fn()
            .mockResolvedValue({ files, head: done.head, mergeBase: done.mergeBase }),
        },
      );
      const unit = await screen.findByRole('button', { name: '1. Retry temporary failures' });
      const revealed = () =>
        JSON.parse(screen.getByTestId('file-content').getAttribute('data-reveal') ?? 'null');
      await user.click(unit);
      expect(revealed()).toMatchObject({ line: 4, endLine: 8, side: 'modified' });
      await user.click(screen.getByRole('button', { name: 'Open citation' }));
      expect(revealed()).toMatchObject({ line: 30, endLine: 32, side: 'original' });
      await user.click(screen.getByRole('button', { name: scopeButton }));
      if (id === 'remaining') {
        expect(screen.getByTestId('file-content')).toHaveTextContent('README.md');
      }
      await user.click(unit);
      expect(unit).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('file-content')).toHaveTextContent('src/retry.ts');
      expect(revealed()).toMatchObject({ line: 4, endLine: 8, side: 'modified' });
    },
  );
  it('selects a purpose unit, keeps its tests beside implementation, and exposes files outside it', async () => {
    const user = userEvent.setup();
    renderWithApi(<Harness />, {
      getReviewStatus: vi.fn().mockResolvedValue(done),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: done.head, mergeBase: 'b'.repeat(40) }),
    });
    const all = await screen.findByRole('button', { name: 'View all' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'At a glance' })).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Scope' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Read by change')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next change' })).not.toBeInTheDocument();
    const unit = screen.getByRole('button', { name: '1. Retry temporary failures' });
    await user.click(unit);
    expect(unit).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('navigation', { name: 'Related ranges' })).toHaveTextContent(
      'Retry temporary failures',
    );
    expect(
      screen.queryByRole('navigation', { name: 'Files in this change' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Whole PR' })).not.toBeInTheDocument();
    expect(all).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('heading', { name: 'Retry temporary failures' })).toBeVisible();
    // The current file belongs to this unit, so selecting it does not jump files.
    expect(screen.getByTestId('file-content')).toHaveTextContent('src/retry.test.ts');
    expect(screen.getByText('These test files are reading links, not test results.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'src/retry.test.ts' }));
    expect(screen.getByTestId('file-content')).toHaveTextContent('src/retry.test.ts');
    await user.click(all);
    expect(screen.getByRole('heading', { name: 'At a glance' })).toBeVisible();
  });
  it('selects actual unassigned files without presenting whole-PR findings or paid activities', async () => {
    const user = userEvent.setup();
    const start = vi.fn();
    renderWithApi(<Harness />, {
      getReviewStatus: vi.fn().mockResolvedValue(done),
      startReview: start,
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: done.head, mergeBase: 'b'.repeat(40) }),
    });
    await screen.findByRole('button', { name: 'View all' });
    const other = screen.getByRole('button', { name: 'Other changed files (1)' });
    await user.click(other);
    expect(other).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'View all' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: '1. Retry temporary failures' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByTestId('file-content')).toHaveTextContent('README.md');
    expect(screen.getByRole('region', { name: 'Other changed files (1)' })).toHaveTextContent(
      'README.md',
    );
    expect(screen.queryByRole('heading', { name: 'At a glance' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Find possible bugs' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Questions and execution are not available for this scope. Choose View all or a reading unit to continue.',
      ),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'View all' }));
    expect(screen.getByTestId('file-content')).toHaveTextContent('README.md');
    expect(screen.getByRole('button', { name: 'Ask AI' })).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });
  it('keeps compact context visible for a unit with no related ranges', async () => {
    const user = userEvent.setup();
    renderWithApi(<Harness />, {
      getReviewStatus: vi.fn().mockResolvedValue({
        ...done,
        review: {
          ...done.review,
          units: [
            {
              ...retryUnit(),
              files: retryUnit().files.map((file) => ({ ...file, ranges: [], beforeRanges: [] })),
            },
          ],
        },
      }),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: done.head, mergeBase: done.mergeBase }),
    });
    await user.click(await screen.findByRole('button', { name: '1. Retry temporary failures' }));
    expect(screen.getByRole('navigation', { name: 'Related ranges' })).toHaveTextContent(
      'Retry temporary failures',
    );
    expect(screen.getByText('No related ranges')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next related range' })).toBeDisabled();
  });
  it('offers one compact escape when the AI panel is hidden', async () => {
    const user = userEvent.setup();
    renderWithApi(<Harness reviewVisible={false} />, {
      getReviewStatus: vi.fn().mockResolvedValue(done),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: done.head, mergeBase: 'b'.repeat(40) }),
    });
    await user.click(await screen.findByRole('button', { name: '1. Retry temporary failures' }));
    await user.click(screen.getByRole('button', { name: 'View all changed files' }));
    expect(screen.getByRole('button', { name: 'View all' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.queryByRole('button', { name: 'View all changed files' }),
    ).not.toBeInTheDocument();
  });
  it.each(['mismatched', 'baseline', 'unavailable'] as const)(
    'returns to the whole PR when a selected unit diff becomes %s',
    async (state) => {
      const user = userEvent.setup();
      const { queryClient } = renderWithApi(<Harness />, {
        getReviewStatus: vi.fn().mockResolvedValue(done),
        getPullRequestDiff: vi
          .fn()
          .mockResolvedValueOnce({ files, head: done.head, mergeBase: 'b'.repeat(40) })
          .mockImplementation(() => new Promise(() => {})),
      });
      await user.click(await screen.findByRole('button', { name: '1. Retry temporary failures' }));
      expect(screen.getByRole('region', { name: 'Retry temporary failures' })).toBeVisible();

      act(() => {
        if (state !== 'unavailable') {
          queryClient.setQueryData(diffKeys.diff(ref), {
            files,
            head: state === 'mismatched' ? 'c'.repeat(40) : done.head,
            mergeBase: state === 'baseline' ? 'c'.repeat(40) : 'b'.repeat(40),
          });
        } else {
          void queryClient.resetQueries({ queryKey: diffKeys.diff(ref), exact: true });
        }
      });

      await vi.waitFor(() =>
        expect(screen.queryByRole('navigation', { name: 'Reading scope' })).not.toBeInTheDocument(),
      );
      expect(screen.queryByLabelText('Read by change')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('region', { name: 'Retry temporary failures' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(
          'This overview belongs to a different revision. Generate again to review the current changes.',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('heading', { name: 'At a glance' })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Ask about selected code' }),
      ).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'View all' }));
      expect(screen.queryByRole('button', { name: 'View all' })).not.toBeInTheDocument();
    },
  );

  it('preserves live explicit all and unit question submission without a scope-change request', async () => {
    const user = userEvent.setup();
    const ask = vi.fn().mockResolvedValue(undefined);
    renderWithApi(<Harness />, {
      getReviewStatus: vi.fn().mockResolvedValue(done),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: done.head, mergeBase: done.mergeBase }),
      getReviewActivity: vi.fn().mockResolvedValue({
        head: done.head,
        questions: [],
        verifications: [],
        questionTask: { state: 'idle' },
        verificationTask: { state: 'idle' },
      }),
      askReview: ask,
    });
    await user.click(await screen.findByRole('button', { name: '1. Retry temporary failures' }));
    await user.type(screen.getByRole('textbox', { name: 'Your question' }), 'What retries?');
    expect(ask).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Ask AI' }));
    await vi.waitFor(() =>
      expect(ask).toHaveBeenCalledWith(
        ref,
        expect.objectContaining({ head: done.head, unitId: 'retry', question: 'What retries?' }),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'View all' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Your question' }),
      'What changed overall?',
    );
    expect(ask).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Ask AI' }));
    await vi.waitFor(() =>
      expect(ask).toHaveBeenCalledWith(
        ref,
        expect.objectContaining({
          head: done.head,
          unitId: undefined,
          question: 'What changed overall?',
        }),
      ),
    );
  });
  it('honors the same changes-step visibility in the list, diff and activities', async () => {
    const user = userEvent.setup();
    renderWithApi(<Harness />, {
      getReviewStatus: vi.fn().mockResolvedValue(done),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: done.head, mergeBase: done.mergeBase }),
    });
    await user.click(await screen.findByRole('button', { name: '1. Retry temporary failures' }));
    await user.click(screen.getByRole('button', { name: 'Hide changes step' }));
    expect(screen.queryByRole('navigation', { name: 'Reading scope' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Related ranges' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Ask about selected code' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'View all' }));
    expect(screen.getByRole('heading', { name: 'At a glance' })).toBeVisible();
  });
  it('keeps legacy reviews without units readable without a new selector', async () => {
    renderWithApi(<Harness />, {
      getReviewStatus: vi
        .fn()
        .mockResolvedValue({ ...done, review: { ...done.review, units: undefined } }),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: done.head, mergeBase: done.mergeBase }),
    });
    expect(await screen.findByRole('heading', { name: 'At a glance' })).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Reading scope' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask AI' })).toBeInTheDocument();
  });
  it('retains a whole-view escape when previously available units disappear', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderWithApi(<Harness />, {
      getReviewStatus: vi.fn().mockResolvedValue(done),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: done.head, mergeBase: done.mergeBase }),
    });
    await user.click(await screen.findByRole('button', { name: '1. Retry temporary failures' }));
    act(() =>
      queryClient.setQueryData([...reviewKeys.status(ref), 'en'], {
        ...done,
        review: { ...done.review, units: undefined },
      }),
    );
    await vi.waitFor(() =>
      expect(screen.queryByRole('navigation', { name: 'Reading scope' })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: 'Ask AI' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Find possible bugs' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'View all' }));
    expect(screen.getByRole('heading', { name: 'At a glance' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'View all' })).not.toBeInTheDocument();
  });
  it('does not connect review units to diffs from another revision', async () => {
    renderWithApi(<Harness />, {
      getReviewStatus: vi.fn().mockResolvedValue(done),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue({ files, head: 'c'.repeat(40), mergeBase: 'b'.repeat(40) }),
    });
    await screen.findByTestId('file-content');
    expect(screen.queryByLabelText('Read by change')).not.toBeInTheDocument();
  });
});
