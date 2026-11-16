import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { aPullRequestDetail } from '../../../test/builders';
import { renderWithApi } from '../../../test/render';
import { HumanReview } from './HumanReview';

it('retries failed range validation explicitly without editing text or submitting', async () => {
  const pull = aPullRequestDetail();
  let finish!: (issues: { index: number; message: string }[]) => void;
  const validation = new Promise<{ index: number; message: string }[]>((resolve) => {
    finish = resolve;
  });
  const validate = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockReturnValue(validation);
  const submit = vi.fn();
  renderWithApi(<HumanReview pull={pull} />, {
    getPullRequestReviewDraft: vi.fn().mockResolvedValue({
      commitId: pull.head.sha,
      snapshot: '',
      body: '',
      event: 'COMMENT',
      stale: false,
      comments: [
        { path: 'source.ts', side: 'RIGHT', startLine: 2, endLine: 4, body: 'Keep my text.' },
      ],
    }),
    validatePullRequestReviewComments: validate,
    submitPullRequestReview: submit,
  });
  await userEvent.click(screen.getByRole('button', { name: /^Review/ }));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  try {
    await userEvent.click(retry);
    expect(validate).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit review' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: /Inline comment/ })).toHaveValue('Keep my text.');
    expect(submit).not.toHaveBeenCalled();
  } finally {
    await act(async () => {
      finish([]);
      await validation;
    });
  }
  await waitFor(() => expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled());
  expect(submit).not.toHaveBeenCalled();
});
