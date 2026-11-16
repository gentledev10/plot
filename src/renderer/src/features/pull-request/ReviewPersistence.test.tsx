import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { anAccount, anAccountList, aPullRequestDetail } from '../../../test/builders';
import { renderWithApi } from '../../../test/render';
import { useAccountActions } from '../accounts/queries';
import { HumanReview } from './HumanReview';

const pull = aPullRequestDetail();
const firstAccount = anAccount('first');
const secondAccount = anAccount('second');
function AccountSwitchHarness() {
  const actions = useAccountActions();
  return (
    <>
      <button type="button" onClick={() => actions.switchAccount.mutate(secondAccount.id)}>
        Switch reviewer
      </button>
      <HumanReview pull={pull} />
    </>
  );
}
it('locks editing while the account switches and hydrates only after the new account settles', async () => {
  let finish!: () => void;
  let current = firstAccount.id;
  const switchAccount = vi.fn().mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = () => {
          current = secondAccount.id;
          resolve();
        };
      }),
  );
  const get = vi.fn(async () => ({
    commitId: pull.head.sha,
    snapshot: '',
    body: current === firstAccount.id ? 'First account draft' : 'Second account draft',
    event: 'COMMENT' as const,
    comments: [],
    stale: false,
  }));
  renderWithApi(<AccountSwitchHarness />, {
    listAccounts: vi.fn(async () => ({
      ...anAccountList([firstAccount, secondAccount]),
      currentId: current,
    })),
    switchAccount,
    getPullRequestReviewDraft: get,
  });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(
      'First account draft',
    ),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Switch reviewer' }));
  try {
    expect(screen.getByRole('textbox', { name: 'Review comment' })).toBeDisabled();
  } finally {
    await act(async () => finish());
  }
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(
      'Second account draft',
    ),
  );
});
it('blocks uncertain resubmission and only unlocks after explicit duplicate-risk confirmation', async () => {
  const submit = vi
    .fn()
    .mockRejectedValue(
      Object.assign(new Error('Outcome unknown'), { code: 'github-review-unverified' }),
    );
  const recover = vi.fn().mockResolvedValue(null);
  const confirm = vi.fn().mockResolvedValue(undefined);
  renderWithApi(<HumanReview pull={pull} />, {
    submitPullRequestReview: submit,
    recoverPullRequestReview: recover,
    confirmPullRequestReviewRetry: confirm,
  });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), 'Preserved text');
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Check on GitHub' })).toHaveAttribute('href', pull.url);
  await userEvent.click(screen.getByRole('button', { name: 'Check submission status' }));
  expect(recover).toHaveBeenCalledWith(pull.ref);
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'I checked GitHub; allow retry' }));
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByText(/Retrying can create a duplicate review/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Confirm allow retry' }));
  expect(confirm).toHaveBeenCalledWith(pull.ref);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled();
});
it('restores uncertainty after restart and keeps a newer draft when recovery verifies different submitted text', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const recover = vi.fn().mockResolvedValue({
    id: 8,
    url: `${pull.url}#pullrequestreview-8`,
    commitId: pull.head.sha,
    state: 'COMMENTED',
    body: 'Previously submitted text',
  });
  renderWithApi(<HumanReview pull={pull} />, {
    getPullRequestReviewDraft: vi.fn().mockResolvedValue({
      commitId: pull.head.sha,
      snapshot: '',
      body: 'Newer unsent text',
      event: 'COMMENT',
      comments: [],
      stale: false,
      uncertain: true,
    }),
    savePullRequestReviewDraft: save,
    recoverPullRequestReview: recover,
  });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Check submission status' }));
  expect(
    await screen.findByRole('link', { name: 'View submitted review on GitHub' }),
  ).toHaveAttribute('href', `${pull.url}#pullrequestreview-8`);
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Newer unsent text');
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled();
  expect(save).not.toHaveBeenCalledWith(pull.ref, null);
});
it('waits for the latest durable draft write before submitting', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const save = vi.fn().mockReturnValue(pending);
  const submit = vi.fn();
  renderWithApi(<HumanReview pull={pull} />, {
    savePullRequestReviewDraft: save,
    submitPullRequestReview: submit,
  });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Review comment' }), {
    target: { value: ' Wait for storage ' },
  });
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  try {
    expect(submit).not.toHaveBeenCalled();
  } finally {
    await act(async () => finish());
  }
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith(
    pull.ref,
    expect.objectContaining({ body: 'Wait for storage', commitId: pull.head.sha }),
  );
});
it('keeps the latest failed save visible when an older save succeeds later', async () => {
  let finishOld!: () => void;
  const save = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishOld = resolve;
        }),
    )
    .mockRejectedValue(new Error('Disk full'));
  renderWithApi(<HumanReview pull={pull} />, { savePullRequestReviewDraft: save });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Review comment' }), {
    target: { value: 'First' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Review comment' }), {
    target: { value: 'Latest' },
  });
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save review draft.');
  await act(async () => finishOld());
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save review draft.');
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Latest');
});
it('does not hydrate or enable editing before account selection has settled', async () => {
  let finish!: (value: unknown) => void;
  const listAccounts = vi.fn().mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const get = vi.fn().mockResolvedValue(null);
  renderWithApi(<HumanReview pull={pull} />, { listAccounts, getPullRequestReviewDraft: get });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toBeDisabled();
  await act(async () => finish({ accounts: [], browserSignIn: false }));
  await waitFor(() => expect(get).toHaveBeenCalledWith(pull.ref));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Review comment' })).toBeEnabled(),
  );
});
it('hydrates a durable summary before writing and saves edits before unmount', async () => {
  let restore!: (value: unknown) => void;
  const getPullRequestReviewDraft = vi.fn().mockReturnValue(
    new Promise((resolve) => {
      restore = resolve;
    }),
  );
  const savePullRequestReviewDraft = vi.fn().mockResolvedValue(undefined);
  const view = renderWithApi(<HumanReview pull={pull} />, {
    getPullRequestReviewDraft,
    savePullRequestReviewDraft,
  });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(savePullRequestReviewDraft).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toBeDisabled();
  await act(async () =>
    restore({
      commitId: pull.head.sha,
      snapshot: '',
      body: 'Saved summary',
      event: 'REQUEST_CHANGES',
      comments: [],
      stale: false,
    }),
  );
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Saved summary');
  fireEvent.change(screen.getByRole('textbox', { name: 'Review comment' }), {
    target: { value: 'Latest edit' },
  });
  view.unmount();
  await waitFor(() =>
    expect(savePullRequestReviewDraft).toHaveBeenLastCalledWith(
      pull.ref,
      expect.objectContaining({ body: 'Latest edit', event: 'REQUEST_CHANGES' }),
    ),
  );
});
