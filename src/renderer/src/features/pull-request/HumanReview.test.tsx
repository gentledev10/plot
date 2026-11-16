import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { anAccount, anAccountList, aPullRequestDetail } from '../../../test/builders';
import { renderWithApi } from '../../../test/render';
import { HumanReview } from './HumanReview';
import { PullRequestHeader } from './PullRequestHeader';

const pull = aPullRequestDetail();
const review = {
  id: 123,
  url: `${pull.url}#pullrequestreview-123`,
  state: 'COMMENTED',
  body: 'Looks good.',
  commitId: pull.head.sha,
};

it('previews the summary locally and preserves raw Markdown through cancellation and submission', async () => {
  const body = '# Summary\n\n**Keep** `raw` Markdown';
  const submit = vi.fn().mockResolvedValue({ ...review, body });
  const save = vi.fn().mockResolvedValue(undefined);
  const validate = vi.fn().mockResolvedValue([]);
  renderWithApi(<HumanReview pull={pull} />, {
    submitPullRequestReview: submit,
    savePullRequestReviewDraft: save,
    validatePullRequestReviewComments: validate,
  });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  const input = screen.getByRole('textbox', { name: 'Review comment' });
  fireEvent.change(input, { target: { value: body } });
  await act(async () => {});
  const writes = save.mock.calls.length;
  const validations = validate.mock.calls.length;
  await userEvent.click(screen.getByRole('button', { name: 'Preview Review comment' }));
  expect(screen.getByRole('region', { name: 'Markdown preview Review comment' })).toHaveTextContent(
    'Summary',
  );
  expect(screen.getByRole('heading', { name: 'Summary' })).toBeInTheDocument();
  expect(input).toHaveValue(body);
  expect(save).toHaveBeenCalledTimes(writes);
  expect(validate).toHaveBeenCalledTimes(validations);
  expect(submit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(body);
  await userEvent.click(screen.getByRole('button', { name: 'Preview Review comment' }));
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ body }));
});

it('puts the comment first and defaults the compact native selector to Comment without submitting', async () => {
  const submitPullRequestReview = vi.fn();
  renderWithApi(<HumanReview pull={pull} />, { submitPullRequestReview });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  const selector = screen.getByRole('combobox', { name: 'Review action' });
  const comment = screen.getByRole('textbox', { name: 'Review comment' });
  expect(selector.tagName).toBe('SELECT');
  expect(selector).toHaveValue('COMMENT');
  expect(screen.getAllByRole('option')).toHaveLength(3);
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  expect(comment.compareDocumentPosition(selector) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await userEvent.selectOptions(selector, 'APPROVE');
  expect(selector).toHaveValue('APPROVE');
  await userEvent.selectOptions(selector, 'REQUEST_CHANGES');
  expect(selector).toHaveValue('REQUEST_CHANGES');
  expect(submitPullRequestReview).not.toHaveBeenCalled();
});

it('submits a human comment for the displayed commit and links the verified review', async () => {
  const submitPullRequestReview = vi.fn().mockResolvedValue(review);
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    submitPullRequestReview,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), 'Looks good.');
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(submitPullRequestReview).toHaveBeenCalledWith({
    ref: pull.ref,
    commitId: pull.head.sha,
    event: 'COMMENT',
    body: 'Looks good.',
  });
  expect(
    await screen.findByRole('link', { name: 'View submitted review on GitHub' }),
  ).toHaveAttribute('href', review.url);
});

it.each([
  ['APPROVE', 'APPROVED', ''],
  ['REQUEST_CHANGES', 'CHANGES_REQUESTED', 'Please add tests.'],
])('submits %s only on explicit confirmation', async (event, state, body) => {
  const submitPullRequestReview = vi.fn().mockResolvedValue({ ...review, state, body });
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    submitPullRequestReview,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Review action' }), event);
  if (body) await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), body);
  expect(submitPullRequestReview).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(submitPullRequestReview).toHaveBeenCalledWith({
    ref: pull.ref,
    commitId: pull.head.sha,
    event,
    body,
  });
  expect(
    await screen.findByRole('link', { name: 'View submitted review on GitHub' }),
  ).toHaveAttribute('href', review.url);
});

it.each(['COMMENT', 'REQUEST_CHANGES'])('requires a nonblank body for %s', async (event) => {
  const submitPullRequestReview = vi.fn();
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    submitPullRequestReview,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Review action' }), event);
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), '   ');
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  expect(submitPullRequestReview).not.toHaveBeenCalled();
});

it.each(['closed', 'merged'] as const)('blocks reviews on %s pull requests', async (state) => {
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue({ ...pull, state }),
  });
  expect(await screen.findByRole('button', { name: 'Review' })).toBeDisabled();
});

it('prevents approval by the matching host account even when another host is current', async () => {
  const own = anAccount('OCTOCAT');
  const other = anAccount('reviewer', { host: 'enterprise.example' });
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    listAccounts: vi
      .fn()
      .mockResolvedValue({ ...anAccountList([other, own]), currentId: other.id }),
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  expect(screen.getByRole('option', { name: 'Approve' })).toBeDisabled();
  expect(screen.getByText('You cannot approve your own pull request.')).toBeInTheDocument();
});

it('preserves the draft and selected action after a failed submission', async () => {
  const submitPullRequestReview = vi.fn().mockRejectedValue(new Error('Permission denied.'));
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    submitPullRequestReview,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Review action' }),
    'REQUEST_CHANGES',
  );
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), 'Keep my draft.');
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Permission denied.');
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Keep my draft.');
  expect(screen.getByRole('combobox', { name: 'Review action' })).toHaveValue('REQUEST_CHANGES');
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled();
  expect(
    screen.queryByRole('link', { name: 'View submitted review on GitHub' }),
  ).not.toBeInTheDocument();
});

it('locks duplicate submissions synchronously and cannot dismiss while posting', async () => {
  let finish!: (value: typeof review) => void;
  const pending = new Promise<typeof review>((resolve) => {
    finish = resolve;
  });
  const submitPullRequestReview = vi
    .fn()
    .mockImplementationOnce(() => pending)
    .mockResolvedValue(review);
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    submitPullRequestReview,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), review.body);
  const button = screen.getByRole('button', { name: 'Submit review' });
  try {
    act(() => {
      button.click();
      button.click();
    });
    expect(submitPullRequestReview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Submitting review…' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Review comment' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Review action' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  } finally {
    await act(async () => {
      finish(review);
      await pending;
    });
  }
  expect(
    await screen.findByRole('link', { name: 'View submitted review on GitHub' }),
  ).toBeInTheDocument();
});

it.each([
  { ...review, state: 'PENDING' },
  { ...review, commitId: 'c'.repeat(40) },
  { ...review, url: 'javascript:alert(1)' },
  { ...review, url: 'https://evil.example/review/123' },
  { ...review, id: 0 },
  { ...review, body: 'Not the submitted text.' },
])('does not claim success from an unverified returned review %o', async (result) => {
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    submitPullRequestReview: vi.fn().mockResolvedValue(result),
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), review.body);
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not verify the submitted review. Check GitHub before trying again.',
  );
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(review.body);
  expect(
    screen.queryByRole('link', { name: 'View submitted review on GitHub' }),
  ).not.toBeInTheDocument();
});

it('retains drafts on cancel without sending and returns focus to Review', async () => {
  const submitPullRequestReview = vi.fn();
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    submitPullRequestReview,
  });
  const trigger = await screen.findByRole('button', { name: 'Review' });
  await userEvent.click(trigger);
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), 'Unsent draft');
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Review action' }),
    'REQUEST_CHANGES',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(trigger).toHaveFocus();
  expect(submitPullRequestReview).not.toHaveBeenCalled();
  await userEvent.click(trigger);
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Unsent draft');
  expect(screen.getByRole('combobox', { name: 'Review action' })).toHaveValue('REQUEST_CHANGES');
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await userEvent.click(trigger);
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Unsent draft');
});

function ChangingPullHost({ publish }: { publish(change: (next: typeof pull) => void): void }) {
  const [current, setCurrent] = useState(pull);
  publish(setCurrent);
  return <HumanReview pull={current} />;
}

function renderChangingPull(api = {}) {
  let changePull!: (next: typeof pull) => void;
  const result = renderWithApi(
    <ChangingPullHost
      publish={(change) => {
        changePull = change;
      }}
    />,
    api,
  );
  return { ...result, changePull: (next: typeof pull) => act(() => changePull(next)) };
}

it.each([
  { host: 'enterprise.example' },
  { owner: 'someone' },
  { repo: 'another' },
  { number: 43 },
])('isolates and restores a draft for an exact PR identity change %o', async (change) => {
  const view = renderChangingPull();
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), 'Private draft');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Review action' }), 'APPROVE');
  view.changePull({ ...pull, ref: { ...pull.ref, ...change } });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('');
  expect(screen.getByRole('combobox', { name: 'Review action' })).toHaveValue('COMMENT');
  view.changePull(pull);
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Private draft');
  expect(screen.getByRole('combobox', { name: 'Review action' })).toHaveValue('APPROVE');
});

it('does not rehydrate over edits when an equivalent PR reference object is refreshed', async () => {
  const get = vi.fn().mockResolvedValue(null);
  const view = renderChangingPull({ getPullRequestReviewDraft: get });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), 'Keep edits');
  view.changePull({ ...pull, ref: { ...pull.ref } });
  await act(async () => {});
  expect(get).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Keep edits');
});
it('requires reopening after a head revision changes rather than approving unseen code', async () => {
  const submitPullRequestReview = vi.fn();
  const view = renderChangingPull({ submitPullRequestReview });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Review action' }), 'APPROVE');
  view.changePull({ ...pull, head: { ...pull.head, sha: 'c'.repeat(40) } });
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  expect(
    screen.getByText('The revision changed. Close and reopen Review before submitting.'),
  ).toBeInTheDocument();
  expect(submitPullRequestReview).not.toHaveBeenCalled();
});

it('ignores late review completion after changing pull requests', async () => {
  let finish!: (value: typeof review) => void;
  const pending = new Promise<typeof review>((resolve) => {
    finish = resolve;
  });
  const view = renderChangingPull({ submitPullRequestReview: vi.fn().mockReturnValue(pending) });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), review.body);
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  view.changePull({ ...pull, ref: { ...pull.ref, number: 43 } });
  await act(async () => {
    finish(review);
    await pending;
  });
  expect(
    screen.queryByRole('link', { name: 'View submitted review on GitHub' }),
  ).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
});

it('trims the submitted body consistently with IPC validation', async () => {
  const submitPullRequestReview = vi.fn().mockResolvedValue(review);
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    submitPullRequestReview,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  await userEvent.type(
    screen.getByRole('textbox', { name: 'Review comment' }),
    `  ${review.body}  `,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Submit review' }));
  expect(submitPullRequestReview).toHaveBeenCalledWith(
    expect.objectContaining({ body: review.body }),
  );
  expect(
    await screen.findByRole('link', { name: 'View submitted review on GitHub' }),
  ).toBeInTheDocument();
});

it('only allows comments on your own pull request', async () => {
  renderWithApi(<PullRequestHeader target={pull.ref} />, {
    getPullRequest: vi.fn().mockResolvedValue(pull),
    listAccounts: vi.fn().mockResolvedValue(anAccountList()),
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
  expect(screen.getByRole('option', { name: 'Request changes' })).toBeDisabled();
});

it('blocks submission if the pull request closes with the composer open', async () => {
  const submitPullRequestReview = vi.fn();
  const view = renderChangingPull({ submitPullRequestReview });
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Review comment' }), review.body);
  view.changePull({ ...pull, state: 'closed' });
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  expect(
    screen.getByText('Reviews can only be submitted to open pull requests.'),
  ).toBeInTheDocument();
  expect(submitPullRequestReview).not.toHaveBeenCalled();
});
