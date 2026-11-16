import type { ReviewCodeSelection } from '@shared/review-unit';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { aPullRequestDetail } from '../../../test/builders';
import { renderWithApi } from '../../../test/render';
import { HumanReview } from './HumanReview';
import { InlineReviewProvider, useInlineReview } from './InlineReviewProvider';
import { PullRequestWorkspace } from './PullRequestWorkspace';

vi.mock('../diff/FileDiff', () => ({
  FileDiff: ({
    file,
    onCodeSelections,
    revealLine,
  }: {
    file: { path: string };
    revealLine?: { side: string; line: number; endLine: number };
    onCodeSelections?(ranges: ReviewCodeSelection[]): void;
  }) => (
    <button
      data-reveal={revealLine ? `${revealLine.side}:${revealLine.line}:${revealLine.endLine}` : ''}
      type="button"
      onClick={() =>
        onCodeSelections?.([
          { path: file.path, side: 'original', startLine: 2, endLine: 4 },
          { path: file.path, side: 'original', startLine: 8, endLine: 9 },
        ])
      }
    >
      Select disjoint code
    </button>
  ),
}));
const pull = aPullRequestDetail();
function at<T>(items: T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Missing fixture item ${index}`);
  return item;
}
function Harness() {
  const [path, setPath] = useState<string>();
  const [reveal, setReveal] = useState<{
    path: string;
    line: number;
    endLine: number;
    side: 'original';
    key: number;
  }>();
  return (
    <>
      <button
        type="button"
        onClick={() =>
          setReveal({ path: 'deleted.ts', line: 9, endLine: 10, side: 'original', key: 42 })
        }
      >
        External source jump
      </button>
      <PullRequestWorkspace
        target={pull.ref}
        selectedPath={path}
        onSelectPath={setPath}
        reveal={reveal}
      />
    </>
  );
}
const files = ['renamed.ts', 'deleted.ts'].map((path) => ({
  path,
  previousPath: path === 'renamed.ts' ? 'old.ts' : undefined,
  status: path === 'renamed.ts' ? ('renamed' as const) : ('deleted' as const),
  kind: 'file' as const,
  oldBlob: 'a'.repeat(40),
  newBlob: path === 'deleted.ts' ? null : 'b'.repeat(40),
  additions: 1,
  deletions: 1,
}));
function setup(submitPullRequestReview = vi.fn()) {
  return renderWithApi(<Harness />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    getPullRequestDiff: vi
      .fn()
      .mockResolvedValue({ mergeBase: 'c'.repeat(40), head: pull.head.sha, files }),
    submitPullRequestReview,
  });
}
it('previews each inline draft independently without writes or validation and submits raw Markdown', async () => {
  const summary = '**Summary**';
  const first = '> First\n\n`original`';
  const second = '- Second\n- **Markdown**';
  const submit = vi.fn().mockResolvedValue({
    id: 7,
    url: `${pull.url}#pullrequestreview-7`,
    state: 'COMMENTED',
    body: summary,
    commitId: pull.head.sha,
  });
  const save = vi.fn().mockResolvedValue(undefined);
  const validate = vi.fn().mockResolvedValue([]);
  renderWithApi(<ChangingInlineHarness />, {
    submitPullRequestReview: submit,
    savePullRequestReviewDraft: save,
    validatePullRequestReviewComments: validate,
  });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Queue ranges' })).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: 'Queue ranges' }));
  const one = screen.getByRole('textbox', { name: 'Inline comment renamed.ts:2–3 (RIGHT)' });
  const two = screen.getByRole('textbox', { name: 'Inline comment renamed.ts:5–7 (LEFT)' });
  expect(one).toHaveFocus();
  fireEvent.change(one, { target: { value: first } });
  fireEvent.change(two, { target: { value: second } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Review comment' }), {
    target: { value: summary },
  });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled());
  const writes = save.mock.calls.length;
  const validations = validate.mock.calls.length;
  await userEvent.click(
    screen.getByRole('button', { name: 'Preview Inline comment renamed.ts:2–3 (RIGHT)' }),
  );
  expect(
    screen.getByRole('region', { name: 'Markdown preview Inline comment renamed.ts:2–3 (RIGHT)' }),
  ).toHaveTextContent('First');
  expect(two).toBeVisible();
  await userEvent.click(
    screen.getByRole('button', { name: 'Preview Inline comment renamed.ts:5–7 (LEFT)' }),
  );
  expect(
    screen.getByRole('region', { name: 'Markdown preview Inline comment renamed.ts:5–7 (LEFT)' }),
  ).toHaveTextContent('Second');
  expect(save).toHaveBeenCalledTimes(writes);
  expect(validate).toHaveBeenCalledTimes(validations);
  expect(submit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Continue reviewing' }));
  await userEvent.click(screen.getByRole('button', { name: 'Review (2)' }));
  expect(
    screen.getByRole('textbox', { name: 'Inline comment renamed.ts:2–3 (RIGHT)' }),
  ).toHaveValue(first);
  expect(screen.getByRole('textbox', { name: 'Inline comment renamed.ts:5–7 (LEFT)' })).toHaveValue(
    second,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      body: summary,
      comments: [
        { path: 'renamed.ts', side: 'RIGHT', startLine: 2, endLine: 3, body: first },
        { path: 'renamed.ts', side: 'LEFT', startLine: 5, endLine: 7, body: second },
      ],
    }),
  );
});

it('preflights selected ranges before enabling Add review comment', async () => {
  const validate = vi
    .fn()
    .mockResolvedValue([{ index: 0, message: 'Selected range is outside the diff.' }]);
  renderWithApi(<Harness />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    getPullRequestDiff: vi
      .fn()
      .mockResolvedValue({ mergeBase: 'c'.repeat(40), head: pull.head.sha, files }),
    validatePullRequestReviewComments: validate,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Select disjoint code' }));
  expect(await screen.findByText('Selected range is outside the diff.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add review comment' })).toBeDisabled();
  expect(validate).toHaveBeenCalledWith(
    expect.objectContaining({
      commitId: pull.head.sha,
      comments: expect.arrayContaining([expect.objectContaining({ side: 'LEFT', body: '' })]),
    }),
  );
});
it('shows indexed range issues beside the queued comment and blocks submission', async () => {
  renderWithApi(<ChangingInlineHarness />, {
    validatePullRequestReviewComments: vi
      .fn()
      .mockResolvedValue([{ index: 1, message: 'Range crosses a diff hunk.' }]),
  });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Queue ranges' })).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: 'Queue ranges' }));
  expect(await screen.findByText('Range crosses a diff hunk.')).toBeInTheDocument();
  const inputs = screen.getAllByRole('textbox', { name: /Inline comment/ });
  expect(at(inputs, 1)).toHaveAccessibleDescription('Range crosses a diff hunk.');
  await userEvent.type(at(inputs, 0), 'First');
  await userEvent.type(at(inputs, 1), 'Second');
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
});
it('shows a clear maximum when 49 queued comments plus two selections exceed 50', async () => {
  const snapshot = JSON.stringify({
    diff: { mergeBase: 'c'.repeat(40), head: pull.head.sha, files },
    head: pull.head.sha,
  });
  renderWithApi(<Harness />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    getPullRequestDiff: vi
      .fn()
      .mockResolvedValue({ mergeBase: 'c'.repeat(40), head: pull.head.sha, files }),
    getPullRequestReviewDraft: vi.fn().mockResolvedValue({
      commitId: pull.head.sha,
      snapshot,
      body: '',
      event: 'COMMENT',
      stale: false,
      comments: Array.from({ length: 49 }, (_, index) => ({
        path: 'renamed.ts',
        side: 'RIGHT',
        startLine: index + 1,
        endLine: index + 1,
        body: 'Draft',
      })),
    }),
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Select disjoint code' }));
  expect(screen.getByRole('button', { name: 'Add review comment' })).toBeDisabled();
  expect(
    screen.getByText('49 queued + 2 selected exceeds the 50-comment limit.'),
  ).toBeInTheDocument();
});
it('reveals a queued original-side range and keeps the draft when returning to code', async () => {
  setup();
  await userEvent.click(await screen.findByRole('button', { name: 'Select disjoint code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add review comment' }));
  await userEvent.type(
    at(screen.getAllByRole('textbox', { name: /Inline comment/ }), 0),
    'Keep source draft',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Show code deleted.ts:2–4 (LEFT)' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Select disjoint code' })).toHaveAttribute(
    'data-reveal',
    'original:2:4',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Review (2)' }));
  expect(at(screen.getAllByRole('textbox', { name: /Inline comment/ }), 0)).toHaveValue(
    'Keep source draft',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Continue reviewing' }));
  await userEvent.click(screen.getByRole('button', { name: 'External source jump' }));
  expect(screen.getByRole('button', { name: 'Select disjoint code' })).toHaveAttribute(
    'data-reveal',
    'original:9:10',
  );
});
it('focuses the first newly queued comment and offers Continue reviewing without losing text', async () => {
  setup();
  await userEvent.click(await screen.findByRole('button', { name: 'Select disjoint code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add review comment' }));
  const inputs = screen.getAllByRole('textbox', { name: /Inline comment/ });
  expect(at(inputs, 0)).toHaveFocus();
  await userEvent.type(at(inputs, 0), 'Keep draft');
  await userEvent.click(screen.getByRole('button', { name: 'Continue reviewing' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Review (2)' }));
  expect(at(screen.getAllByRole('textbox', { name: /Inline comment/ }), 0)).toHaveValue(
    'Keep draft',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Continue reviewing' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add review comment' }));
  expect(at(screen.getAllByRole('textbox', { name: /Inline comment/ }), 2)).toHaveFocus();
});
it('queues separate multiline comments across deleted and renamed original sides and submits once', async () => {
  const submit = vi.fn().mockResolvedValue({
    id: 7,
    url: `${pull.url}#pullrequestreview-7`,
    state: 'COMMENTED',
    body: '',
    commitId: pull.head.sha,
  });
  setup(submit);
  await userEvent.click(await screen.findByRole('button', { name: 'Select disjoint code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add review comment' }));
  let dialog = within(screen.getByRole('dialog'));
  const inputs = dialog.getAllByRole('textbox', { name: /Inline comment/ });
  expect(inputs).toHaveLength(2);
  await userEvent.type(at(inputs, 0), 'First range');
  await userEvent.type(at(inputs, 1), 'Second range');
  await userEvent.click(dialog.getByRole('button', { name: 'Continue reviewing' }));
  fireEvent.keyDown(document.body, { key: 'ArrowRight', ctrlKey: true, shiftKey: true });
  await userEvent.click(await screen.findByRole('button', { name: 'Select disjoint code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add review comment' }));
  dialog = within(screen.getByRole('dialog'));
  const all = dialog.getAllByRole('textbox', { name: /Inline comment/ });
  expect(all).toHaveLength(4);
  await userEvent.type(at(all, 2), 'Third range');
  await userEvent.type(at(all, 3), 'Fourth range');
  expect(submit).not.toHaveBeenCalled();
  await userEvent.click(dialog.getByRole('button', { name: 'Submit review' }));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith({
    ref: pull.ref,
    commitId: pull.head.sha,
    event: 'COMMENT',
    body: '',
    comments: [
      { path: 'deleted.ts', side: 'LEFT', startLine: 2, endLine: 4, body: 'First range' },
      { path: 'deleted.ts', side: 'LEFT', startLine: 8, endLine: 9, body: 'Second range' },
      { path: 'renamed.ts', side: 'LEFT', startLine: 2, endLine: 4, body: 'Third range' },
      { path: 'renamed.ts', side: 'LEFT', startLine: 8, endLine: 9, body: 'Fourth range' },
    ],
  });
  expect(await screen.findByRole('button', { name: 'Review' })).toBeInTheDocument();
});
function ChangingInlineHarness() {
  const [head, setHead] = useState(pull.head.sha);
  const [blob, setBlob] = useState('b'.repeat(40));
  return (
    <InlineReviewProvider
      target={pull.ref}
      head={head}
      diff={{
        head: pull.head.sha,
        mergeBase: 'c'.repeat(40),
        files: [{ ...at(files, 0), newBlob: blob }],
      }}
    >
      <button type="button" onClick={() => setHead('e'.repeat(40))}>
        Change head
      </button>
      <button type="button" onClick={() => setBlob('f'.repeat(40))}>
        Change diff
      </button>
      <button type="button" onClick={() => setBlob('b'.repeat(40))}>
        Restore diff
      </button>
      <AddRanges />
      <HumanReview pull={{ ...pull, head: { ...pull.head, sha: head } }} />
    </InlineReviewProvider>
  );
}
function AddRanges() {
  const inline = useInlineReview();
  return (
    <button
      type="button"
      disabled={!inline?.hydrated}
      onClick={() =>
        inline?.add([
          { path: 'renamed.ts', side: 'modified', startLine: 2, endLine: 3 },
          { path: 'renamed.ts', side: 'original', startLine: 5, endLine: 7 },
        ])
      }
    >
      Queue ranges
    </button>
  );
}
it.each(['', ' \n\t '])(
  'requires a change-request summary with inline comments when the summary is %j',
  async (summary) => {
    const submit = vi.fn().mockResolvedValue({
      id: 7,
      url: `${pull.url}#pullrequestreview-7`,
      state: 'CHANGES_REQUESTED',
      body: 'Please fix these ranges.',
      commitId: pull.head.sha,
    });
    renderWithApi(<ChangingInlineHarness />, { submitPullRequestReview: submit });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Queue ranges' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Queue ranges' }));
    const inputs = screen.getAllByRole('textbox', { name: /Inline comment/ });
    await userEvent.type(at(inputs, 0), ' Fix the modified range. ');
    await userEvent.type(at(inputs, 1), ' Fix the original range. ');
    const body = screen.getByRole('textbox', { name: 'Review comment' });
    fireEvent.change(body, { target: { value: summary } });
    const action = screen.getByRole('combobox', { name: 'Review action' });
    await userEvent.selectOptions(action, 'REQUEST_CHANGES');
    const button = screen.getByRole('button', { name: 'Submit review' });
    expect(body).toHaveValue(summary);
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(submit).not.toHaveBeenCalled();

    await userEvent.selectOptions(action, 'COMMENT');
    expect(button).toBeEnabled();
    expect(submit).not.toHaveBeenCalled();
    await userEvent.selectOptions(action, 'REQUEST_CHANGES');
    expect(button).toBeDisabled();
    fireEvent.change(body, { target: { value: ' Please fix these ranges. ' } });
    expect(button).toBeEnabled();
    expect(submit).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      ref: pull.ref,
      commitId: pull.head.sha,
      event: 'REQUEST_CHANGES',
      body: 'Please fix these ranges.',
      comments: [
        {
          path: 'renamed.ts',
          side: 'RIGHT',
          startLine: 2,
          endLine: 3,
          body: 'Fix the modified range.',
        },
        {
          path: 'renamed.ts',
          side: 'LEFT',
          startLine: 5,
          endLine: 7,
          body: 'Fix the original range.',
        },
      ],
    });
    expect(await screen.findByRole('button', { name: 'Review' })).toBeInTheDocument();
  },
);

it('retains edited ranges on errors and cancel and deletes only the requested draft', async () => {
  const submit = vi.fn().mockRejectedValue(new Error('Network unavailable'));
  renderWithApi(<ChangingInlineHarness />, { submitPullRequestReview: submit });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Queue ranges' })).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: 'Queue ranges' }));
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  const inputs = screen.getAllByRole('textbox', { name: /Inline comment/ });
  await userEvent.type(at(inputs, 0), 'Keep this');
  await userEvent.click(
    screen.getByRole('button', { name: 'Delete comment renamed.ts:5–7 (LEFT)' }),
  );
  await userEvent.clear(at(inputs, 0));
  await userEvent.type(at(inputs, 0), 'Edited text');
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Network unavailable');
  await userEvent.click(screen.getByRole('button', { name: 'Continue reviewing' }));
  await userEvent.click(screen.getByRole('button', { name: 'Review (1)' }));
  expect(screen.getByRole('textbox', { name: /Inline comment/ })).toHaveValue('Edited text');
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      comments: [
        { path: 'renamed.ts', side: 'RIGHT', startLine: 2, endLine: 3, body: 'Edited text' },
      ],
    }),
  );
});
it.each(['Change head', 'Change diff'])(
  'never rebinds queued ranges after %s even after reopening or returning to an old diff',
  async (action) => {
    const submit = vi.fn();
    renderWithApi(<ChangingInlineHarness />, { submitPullRequestReview: submit });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Queue ranges' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Queue ranges' }));
    for (const input of screen.getAllByRole('textbox', { name: /Inline comment/ }))
      await userEvent.type(input, 'Draft');
    await userEvent.click(screen.getByRole('button', { name: 'Continue reviewing' }));
    await userEvent.click(screen.getByRole('button', { name: action }));
    await userEvent.click(screen.getByRole('button', { name: 'Review (2)' }));
    expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
    expect(
      screen.getByText(
        'Queued comments refer to an older diff. Delete them and select the current code again.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue reviewing' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore diff' }));
    await userEvent.click(screen.getByRole('button', { name: 'Review (2)' }));
    expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
    expect(
      screen.queryByText('The revision changed. Close and reopen Review before submitting.'),
    ).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  },
);

it('disables inline drafting when the displayed diff does not match the pull request head', async () => {
  renderWithApi(<Harness />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    getPullRequestDiff: vi
      .fn()
      .mockResolvedValue({ mergeBase: 'c'.repeat(40), head: 'e'.repeat(40), files }),
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Select disjoint code' }));
  expect(screen.getByRole('button', { name: 'Add review comment' })).toBeDisabled();
});

function IdentityHarness() {
  const [ref, setRef] = useState(pull.ref);
  const [path, setPath] = useState<string>();
  return (
    <>
      <button type="button" onClick={() => setRef({ ...pull.ref, owner: 'OCTOCAT' })}>
        Change exact identity
      </button>
      <button type="button" onClick={() => setRef(pull.ref)}>
        Restore identity
      </button>
      <PullRequestWorkspace target={ref} selectedPath={path} onSelectPath={setPath} />
    </>
  );
}
it('isolates inline drafts for exact identity changes and restores them on return', async () => {
  renderWithApi(<IdentityHarness />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    getPullRequestDiff: vi
      .fn()
      .mockResolvedValue({ mergeBase: 'c'.repeat(40), head: pull.head.sha, files }),
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Select disjoint code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add review comment' }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue reviewing' }));
  await userEvent.click(screen.getByRole('button', { name: 'Change exact identity' }));
  expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Restore identity' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Review (2)' }));
  expect(screen.getAllByRole('textbox', { name: /Inline comment/ })).toHaveLength(2);
});
