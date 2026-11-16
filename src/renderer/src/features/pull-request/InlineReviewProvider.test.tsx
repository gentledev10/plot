import type { PullRequestDiff } from '@shared/diff';
import type { PullRequestReviewComment, PullRequestReviewDraft } from '@shared/github';
import type { PlotApi } from '@shared/ipc';
import { act, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { aPullRequestDetail } from '../../../test/builders';
import { renderWithApi } from '../../../test/render';
import { ACCOUNT_CHANGE_KEY } from '../accounts/queries';
import { InlineReviewProvider, useInlineReview } from './InlineReviewProvider';

const pull = aPullRequestDetail();
const diff: PullRequestDiff = {
  head: pull.head.sha,
  mergeBase: 'a'.repeat(40),
  files: [
    {
      path: 'source.ts',
      status: 'modified',
      kind: 'file',
      oldBlob: 'b'.repeat(40),
      newBlob: 'c'.repeat(40),
      additions: 1,
      deletions: 1,
    },
  ],
};
const comment: PullRequestReviewComment = {
  path: 'source.ts',
  side: 'RIGHT',
  startLine: 2,
  endLine: 4,
  body: '',
};
const draft: PullRequestReviewDraft = {
  commitId: pull.head.sha,
  snapshot: '',
  body: '',
  event: 'COMMENT',
  comments: [comment],
  stale: false,
};
type InlineReview = NonNullable<ReturnType<typeof useInlineReview>>;
type Comparison = { head: string; diff: PullRequestDiff };
function Probe({ onValue }: { onValue(value: InlineReview): void }) {
  const value = useInlineReview();
  if (!value) throw new Error('Missing inline review provider');
  onValue(value);
  return null;
}
function Harness({
  onValue,
  onComparison,
}: {
  onValue(value: InlineReview): void;
  onComparison(change: (value: Comparison) => void): void;
}) {
  const [comparison, setComparison] = useState({ head: pull.head.sha, diff });
  onComparison(setComparison);
  return (
    <InlineReviewProvider target={pull.ref} {...comparison}>
      <Probe onValue={onValue} />
    </InlineReviewProvider>
  );
}
function first(view: ReturnType<typeof setup>) {
  const value = view.current().comments[0];
  if (!value) throw new Error('Missing fixture comment');
  return value;
}
function setup(overrides: Partial<PlotApi> = {}) {
  let current!: InlineReview;
  let changeComparison!: (value: Comparison) => void;
  const view = renderWithApi(
    <Harness
      onValue={(value) => {
        current = value;
      }}
      onComparison={(change) => {
        changeComparison = change;
      }}
    />,
    {
      listAccounts: vi.fn().mockResolvedValue({ accounts: [], browserSignIn: false }),
      getPullRequestReviewDraft: vi.fn().mockResolvedValue(draft),
      ...overrides,
    },
  );
  return {
    ...view,
    current: () => current,
    changeComparison: (value: { head: string; diff: PullRequestDiff }) => changeComparison(value),
  };
}

it('keeps range validation and indexed issues stable across comment keystrokes', async () => {
  const validate = vi.fn().mockResolvedValue([{ index: 0, message: 'Outside diff' }]);
  const view = setup({ validatePullRequestReviewComments: validate });
  await waitFor(() => expect(view.current().issues).toHaveLength(1));
  for (const body of ['F', 'Fi', 'Fix']) {
    await act(async () => view.current().edit(first(view).id, body));
    expect(view.current().validationPending).toBe(false);
    expect(view.current().issues).toEqual([{ index: 0, message: 'Outside diff' }]);
  }
  expect(view.current().comments[0]?.body).toBe('Fix');
  expect(validate).toHaveBeenCalledTimes(1);
});

it('cancels in-flight validation during account changes and rechecks when ready', async () => {
  let finishValidation!: (issues: { index: number; message: string }[]) => void;
  const validate = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishValidation = resolve;
        }),
    )
    .mockResolvedValue([]);
  const view = setup({ validatePullRequestReviewComments: validate });
  await waitFor(() => expect(validate).toHaveBeenCalledTimes(1));
  let finishSwitch!: () => void;
  const mutation = view.queryClient.getMutationCache().build(view.queryClient, {
    mutationKey: ACCOUNT_CHANGE_KEY,
    mutationFn: () =>
      new Promise<void>((resolve) => {
        finishSwitch = resolve;
      }),
  });
  let switching!: Promise<void>;
  await act(async () => {
    switching = mutation.execute(undefined);
  });
  try {
    await waitFor(() => expect(view.current().hydrated).toBe(false));
    await act(async () => finishValidation([{ index: 0, message: 'Old account result' }]));
    expect(view.current().issues).toEqual([]);
  } finally {
    await act(async () => {
      finishSwitch();
      await switching;
    });
  }
  await waitFor(() => expect(validate).toHaveBeenCalledTimes(2));
  expect(view.current().issues).toEqual([]);
});

it('rechecks a removed and re-added range instead of reusing its old validation', async () => {
  let finish!: (issues: { index: number; message: string }[]) => void;
  const validate = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const view = setup({ validatePullRequestReviewComments: validate });
  await waitFor(() => expect(view.current().validationPending).toBe(false));
  await waitFor(() => expect(validate).toHaveBeenCalledTimes(1));
  await act(async () => view.current().remove(first(view).id));
  await act(async () =>
    view.current().add([{ path: comment.path, side: 'modified', startLine: 2, endLine: 4 }]),
  );
  try {
    expect(validate).toHaveBeenCalledTimes(2);
    expect(view.current().validationPending).toBe(true);
  } finally {
    await act(async () => finish([]));
  }
  expect(view.current().validationPending).toBe(false);
});

it.each<Partial<PullRequestReviewComment>>([
  { path: 'renamed.ts' },
  { side: 'LEFT' },
  { startLine: 3 },
  { endLine: 5 },
])('validates changed source coordinates %j', async (change) => {
  const validate = vi.fn().mockResolvedValue([]);
  const view = setup({ validatePullRequestReviewComments: validate });
  await waitFor(() => expect(validate).toHaveBeenCalledTimes(1));
  const comments = [{ ...comment, ...change, body: 'Current text' }];
  await act(async () => view.current().update({ ...view.current().draft, comments }));
  expect(validate).toHaveBeenCalledTimes(2);
  expect(validate).toHaveBeenLastCalledWith({ ref: pull.ref, commitId: pull.head.sha, comments });
});

it('validates added and remaining ranges with their current indexed bodies', async () => {
  const validate = vi.fn().mockResolvedValue([]);
  const view = setup({ validatePullRequestReviewComments: validate });
  await waitFor(() => expect(validate).toHaveBeenCalledTimes(1));
  await act(async () => view.current().edit(first(view).id, 'Existing text'));
  await act(async () =>
    view.current().add([{ path: comment.path, side: 'original', startLine: 8, endLine: 9 }]),
  );
  expect(validate).toHaveBeenCalledTimes(2);
  expect(validate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      comments: [
        { ...comment, body: 'Existing text' },
        { path: comment.path, side: 'LEFT', startLine: 8, endLine: 9, body: '' },
      ],
    }),
  );
  await act(async () => view.current().remove(first(view).id));
  expect(validate).toHaveBeenCalledTimes(3);
  expect(validate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      comments: [{ path: comment.path, side: 'LEFT', startLine: 8, endLine: 9, body: '' }],
    }),
  );
});

it.each(['success', 'failure'])(
  'ignores an older preflight %s after validating changed coordinates',
  async (outcome) => {
    let finish!: (issues: { index: number; message: string }[]) => void;
    let fail!: (error: Error) => void;
    const validate = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = resolve;
            fail = reject;
          }),
      )
      .mockResolvedValue([{ index: 0, message: 'Latest issue' }]);
    const view = setup({ validatePullRequestReviewComments: validate });
    await waitFor(() => expect(validate).toHaveBeenCalledTimes(1));
    await act(async () =>
      view.current().update({ ...view.current().draft, comments: [{ ...comment, endLine: 6 }] }),
    );
    expect(view.current().issues).toEqual([{ index: 0, message: 'Latest issue' }]);
    await act(async () => {
      if (outcome === 'success') finish([{ index: 0, message: 'Old issue' }]);
      else fail(new Error('Old failure'));
    });
    expect(view.current().issues).toEqual([{ index: 0, message: 'Latest issue' }]);
    expect(view.current().validationError).toBe('');
    expect(view.current().validationPending).toBe(false);
  },
);

it.each(['head', 'snapshot'])(
  'cancels preflight and permanently stales ranges when the %s changes',
  async (change) => {
    let finish!: (issues: { index: number; message: string }[]) => void;
    const validate = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = setup({ validatePullRequestReviewComments: validate });
    await waitFor(() => expect(validate).toHaveBeenCalledTimes(1));
    await act(async () =>
      view.changeComparison({
        head: change === 'head' ? 'f'.repeat(40) : pull.head.sha,
        diff: change === 'snapshot' ? { ...diff, mergeBase: 'e'.repeat(40) } : diff,
      }),
    );
    expect(view.current().stale).toBe(true);
    await act(async () => finish([{ index: 0, message: 'Old revision issue' }]));
    expect(view.current().issues).toEqual([]);
    await act(async () => view.changeComparison({ head: pull.head.sha, diff }));
    expect(view.current().stale).toBe(true);
    expect(validate).toHaveBeenCalledTimes(1);
  },
);

it('accepts an in-flight coordinate result after body edits without another request', async () => {
  let finish!: (issues: { index: number; message: string }[]) => void;
  const validate = vi.fn().mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = setup({ validatePullRequestReviewComments: validate });
  await waitFor(() => expect(validate).toHaveBeenCalledTimes(1));
  await act(async () => view.current().edit(first(view).id, 'Typed while checking'));
  expect(view.current().validationPending).toBe(true);
  await act(async () => finish([]));
  expect(view.current().validationPending).toBe(false);
  expect(validate).toHaveBeenCalledTimes(1);
});

it('retries a failed preflight explicitly with the latest comment body', async () => {
  const validate = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue([]);
  const view = setup({ validatePullRequestReviewComments: validate });
  await waitFor(() => expect(view.current().validationError).toContain('Could not validate'));
  await act(async () => view.current().edit(first(view).id, 'Latest text'));
  expect(validate).toHaveBeenCalledTimes(1);
  expect(view.current().validationError).toContain('Could not validate');
  await act(async () => view.current().retryValidation());
  await waitFor(() => expect(view.current().validationError).toBe(''));
  expect(view.current().validationPending).toBe(false);
  expect(validate).toHaveBeenCalledTimes(2);
  expect(validate).toHaveBeenLastCalledWith({
    ref: pull.ref,
    commitId: pull.head.sha,
    comments: [{ ...comment, body: 'Latest text' }],
  });
});
