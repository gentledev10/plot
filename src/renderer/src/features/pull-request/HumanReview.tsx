import type { PullRequestDetail, PullRequestReview, PullRequestReviewEvent } from '@shared/github';
import { useEffect, useRef, useState } from 'react';
import { useApi } from '../../app/providers';
import { Select } from '../../components/Select';
import { PlotError } from '../../lib/api';
import { useAccounts } from '../accounts/queries';
import { useSuspendShortcuts } from '../keymap/KeymapProvider';
import { useT } from '../language/LanguageProvider';
import styles from './HumanReview.module.css';
import { InlineReviewProvider, useInlineReview } from './InlineReviewProvider';
import { ReviewMarkdownEditor } from './ReviewMarkdownEditor';

const REVIEW_STATES = {
  COMMENT: 'COMMENTED',
  APPROVE: 'APPROVED',
  REQUEST_CHANGES: 'CHANGES_REQUESTED',
};

export function HumanReview({ pull }: { pull: PullRequestDetail }) {
  const inline = useInlineReview();
  if (!inline)
    return (
      <InlineReviewProvider target={pull.ref} head={pull.head.sha}>
        <HumanReview pull={pull} />
      </InlineReviewProvider>
    );
  const { host, owner, repo, number } = pull.ref;
  return <ReviewDraft key={JSON.stringify([host, owner, repo, number])} pull={pull} />;
}

function ReviewDraft({ pull }: { pull: PullRequestDetail }) {
  const t = useT();
  const inline = useInlineReview();
  const api = useApi();
  const accounts = useAccounts().data;
  const account =
    accounts?.accounts.find(
      (item) => item.id === accounts.currentId && item.host === pull.ref.host,
    ) ?? accounts?.accounts.find((item) => item.host === pull.ref.host);
  const self = account?.login.toLowerCase() === pull.author.login.toLowerCase();
  const [open, setOpen] = useState(false);
  const [commitId, setCommitId] = useState(pull.head.sha);
  const body = inline?.draft.body ?? '';
  const event = inline?.draft.event ?? 'COMMENT';
  const setBody = (body: string) => inline?.update({ ...inline.draft, body });
  const setEvent = (event: PullRequestReviewEvent) => inline?.update({ ...inline.draft, event });
  const [review, setReview] = useState<PullRequestReview>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const posting = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const [checking, setChecking] = useState(false);
  const [retryConfirmation, setRetryConfirmation] = useState(false);
  const uncertain = !!inline?.draft.uncertain;
  const request = inline?.request ?? 0;
  const openedRequest = useRef(0);
  useEffect(() => {
    if (request !== openedRequest.current) {
      openedRequest.current = request;
      setCommitId(pull.head.sha);
      setOpen(true);
    }
  }, [request, pull.head.sha]);
  const revisionChanged = commitId !== pull.head.sha;
  const disabled =
    !inline?.hydrated ||
    !!inline?.storageError ||
    uncertain ||
    revisionChanged ||
    inline?.stale ||
    inline?.validationPending ||
    !!inline?.validationError ||
    !!inline?.issues.length ||
    pull.state !== 'open' ||
    (!!inline?.comments.length && inline.comments.some((comment) => !comment.body.trim())) ||
    (event === 'REQUEST_CHANGES' && !body.trim()) ||
    (event === 'COMMENT' && !body.trim() && !inline?.comments.length) ||
    (self && event !== 'COMMENT');

  async function submit() {
    if (posting.current || disabled) return;
    posting.current = true;
    setPending(true);
    setError('');
    try {
      const saved = inline?.prepareSubmission(commitId);
      if (saved && !(await saved))
        throw new Error(
          t(
            'Could not save review draft. Keep this window open and copy your text before leaving.',
          ),
        );
      if (!active.current) return;
      const result = await api.submitPullRequestReview({
        ref: pull.ref,
        commitId,
        event,
        body: body.trim(),
        ...(inline?.comments.length
          ? {
              comments: inline.comments.map(({ path, side, startLine, endLine, body }) => ({
                path,
                side,
                startLine,
                endLine,
                body: body.trim(),
              })),
            }
          : {}),
      });
      if (!active.current) return;
      if (
        !result ||
        !Number.isSafeInteger(result.id) ||
        result.id <= 0 ||
        result.commitId !== pull.head.sha ||
        result.state !== REVIEW_STATES[event] ||
        result.body !== body.trim() ||
        result.url !== `${pull.url}#pullrequestreview-${result.id}` ||
        !result.url.startsWith('https://')
      ) {
        if (inline) inline.protect();
        throw new Error(
          t('Could not verify the submitted review. Check GitHub before trying again.'),
        );
      }
      setReview(result);
      setOpen(false);
      inline?.clear();
    } catch (cause) {
      if (!active.current) return;
      if (
        (cause instanceof PlotError || (cause instanceof Error && 'code' in cause)) &&
        cause.code === 'github-review-unverified' &&
        inline
      )
        inline.protect();
      setError(cause instanceof Error ? cause.message : t('Could not submit review.'));
    } finally {
      posting.current = false;
      setPending(false);
    }
  }

  async function recover() {
    if (posting.current) return;
    posting.current = true;
    setChecking(true);
    try {
      const result = await api.recoverPullRequestReview(pull.ref);
      if (!active.current) return;
      if (
        result &&
        Number.isSafeInteger(result.id) &&
        result.id > 0 &&
        /^[a-f0-9]{40,64}$/i.test(result.commitId) &&
        Object.values(REVIEW_STATES).includes(result.state) &&
        result.url === `${pull.url}#pullrequestreview-${result.id}` &&
        result.url.startsWith('https://')
      ) {
        // Main clears only a draft matching the recorded submission, including inline bodies.
        const remaining = await api.getPullRequestReviewDraft(pull.ref);
        if (!active.current) return;
        setReview(result);
        if (remaining) {
          inline?.update({ ...remaining, uncertain: false });
          setError(t('Previous submission verified. Your newer draft has been kept.'));
        } else {
          inline?.clear();
          setOpen(false);
          setError('');
        }
      } else setError(t('Submission is still unverified. Check GitHub before allowing a retry.'));
    } catch {
      if (active.current)
        setError(t('Could not check submission status. Your draft remains protected.'));
    } finally {
      posting.current = false;
      if (active.current) setChecking(false);
    }
  }
  async function allowRetry() {
    if (posting.current) return;
    posting.current = true;
    setChecking(true);
    try {
      await api.confirmPullRequestReviewRetry(pull.ref);
      if (!active.current) return;
      if (inline) inline.update({ ...inline.draft, uncertain: false });
      setRetryConfirmation(false);
      setError('');
    } catch {
      if (active.current) setError(t('Could not allow retry. Your draft remains protected.'));
    } finally {
      posting.current = false;
      if (active.current) setChecking(false);
    }
  }
  return (
    <div className={styles.actions}>
      {!open && inline?.storageError && <span role="alert">{t(inline.storageError)}</span>}
      <button
        className={styles.button}
        type="button"
        disabled={pull.state !== 'open'}
        onClick={() => {
          setCommitId(pull.head.sha);
          setOpen(true);
        }}
      >
        {t('Review')}
        {inline?.comments.length ? ` (${inline.comments.length})` : ''}
      </button>
      {review && (
        <a href={review.url} target="_blank" rel="noreferrer">
          {t('View submitted review on GitHub')}
        </a>
      )}
      {open && (
        <ReviewDialog
          closed={pull.state !== 'open'}
          commitId={commitId}
          revisionChanged={revisionChanged}
          self={self}
          disabled={disabled}
          pending={pending}
          loading={!inline?.hydrated || uncertain || checking}
          recovery={
            uncertain ? (
              <div className={styles.recovery}>
                <a href={pull.url} target="_blank" rel="noreferrer">
                  {t('Check on GitHub')}
                </a>
                <button
                  className={styles.button}
                  type="button"
                  disabled={checking}
                  onClick={() => void recover()}
                >
                  {t('Check submission status')}
                </button>
                {!retryConfirmation ? (
                  <button
                    className={styles.button}
                    type="button"
                    disabled={checking}
                    onClick={() => setRetryConfirmation(true)}
                  >
                    {t('I checked GitHub; allow retry')}
                  </button>
                ) : (
                  <div>
                    <p>
                      {t(
                        'Retrying can create a duplicate review. Confirm only after checking GitHub and finding no submitted review.',
                      )}
                    </p>
                    <button
                      className={styles.button}
                      type="button"
                      disabled={checking}
                      onClick={() => void allowRetry()}
                    >
                      {t('Confirm allow retry')}
                    </button>
                    <button
                      className={styles.button}
                      type="button"
                      disabled={checking}
                      onClick={() => setRetryConfirmation(false)}
                    >
                      {t('Keep draft protected')}
                    </button>
                  </div>
                )}
              </div>
            ) : undefined
          }
          error={error}
          event={event}
          setEvent={setEvent}
          body={body}
          setBody={setBody}
          close={() => {
            if (!posting.current) setOpen(false);
          }}
          submit={submit}
        />
      )}
    </div>
  );
}

interface ReviewDialogProps {
  closed: boolean;
  commitId: string;
  revisionChanged: boolean;
  self: boolean;
  disabled: boolean;
  pending: boolean;
  loading: boolean;
  recovery?: import('react').ReactNode;
  error: string;
  event: PullRequestReviewEvent;
  setEvent(event: PullRequestReviewEvent): void;
  body: string;
  setBody(body: string): void;
  close(): void;
  submit(): Promise<void>;
}

function ReviewDialog({
  closed,
  commitId,
  revisionChanged,
  self,
  disabled,
  pending,
  loading,
  recovery,
  error,
  event,
  setEvent,
  body,
  setBody,
  close,
  submit,
}: ReviewDialogProps) {
  const t = useT();
  const inline = useInlineReview();
  const dialog = useRef<HTMLDialogElement>(null);
  const previous = useRef(document.activeElement);
  useSuspendShortcuts();
  useEffect(() => {
    dialog.current?.showModal();
    return () => {
      const element = previous.current;
      if (element instanceof HTMLElement && element.isConnected && !element.closest('[hidden]'))
        element.focus();
    };
  }, []);
  const focusRequest = inline?.request;
  useEffect(() => {
    if (!focusRequest) return;
    const input = dialog.current?.querySelector<HTMLTextAreaElement>(
      'textarea[data-new-comment="true"]',
    );
    input?.focus();
    input?.scrollIntoView?.({ block: 'nearest' });
  }, [focusRequest]);
  return (
    <dialog
      className={styles.dialog}
      ref={dialog}
      aria-label={t('Review pull request')}
      aria-busy={pending}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2>{t('Review pull request')}</h2>
      <p className={styles.subtitle}>
        {t('This submits your review to GitHub, not an AI review.')}
      </p>
      <p className={styles.commit}>
        {t('Reviewing commit {commit}', { commit: commitId.slice(0, 7) })}
      </p>
      {closed && <p role="alert">{t('Reviews can only be submitted to open pull requests.')}</p>}
      {revisionChanged && (
        <p role="alert">{t('The revision changed. Close and reopen Review before submitting.')}</p>
      )}
      <ReviewMarkdownEditor
        label={t('Review comment')}
        disabled={pending || loading}
        maxLength={65536}
        aria-describedby={
          event === 'REQUEST_CHANGES' && !body.trim() ? 'review-summary-required' : undefined
        }
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      {event === 'REQUEST_CHANGES' && !body.trim() && (
        <p id="review-summary-required" className={styles.hint}>
          {t('Add a summary to request changes.')}
        </p>
      )}
      {body.length >= 65000 && <small>{body.length} / 65536</small>}
      {!!inline?.comments.length && (
        <section aria-label={t('Queued review comments')} className={styles.queue}>
          {inline.comments.map((comment, index) => (
            <div key={comment.id} className={styles.inlineComment}>
              <button
                className={styles.source}
                type="button"
                disabled={pending || inline.stale}
                aria-label={`${t('Show code')} ${comment.path}:${comment.startLine}–${comment.endLine} (${comment.side})`}
                onClick={() => {
                  close();
                  inline.showCode(comment);
                }}
              >
                {comment.path}:{comment.startLine}–{comment.endLine} ({comment.side})
              </button>
              <ReviewMarkdownEditor
                label={t('Inline comment')}
                disabled={pending || loading}
                aria-label={`${t('Inline comment')} ${comment.path}:${comment.startLine}–${comment.endLine} (${comment.side})`}
                aria-describedby={`review-comment-${comment.id}-issue`}
                maxLength={65536}
                data-new-comment={comment.id === inline.firstNewId && !comment.body.trim()}
                value={comment.body}
                onChange={(event) => inline.edit(comment.id, event.target.value)}
              />
              <p id={`review-comment-${comment.id}-issue`} className={styles.hint}>
                {inline.issues
                  .filter((issue) => issue.index === index)
                  .map((issue) => issue.message)
                  .join(' ') || (!comment.body.trim() ? t('Add a comment for this range.') : '')}
              </p>
              {comment.body.length >= 65000 && <small>{comment.body.length} / 65536</small>}
              <button
                className={styles.button}
                type="button"
                disabled={pending || loading}
                aria-label={`${t('Delete comment')} ${comment.path}:${comment.startLine}–${comment.endLine} (${comment.side})`}
                onClick={() => inline.remove(comment.id)}
              >
                {t('Delete comment')}
              </button>
            </div>
          ))}
        </section>
      )}
      {inline?.stale && (
        <p role="alert">
          {t(
            'Queued comments refer to an older diff. Delete them and select the current code again.',
          )}
        </p>
      )}
      {self && <p>{t('You cannot approve your own pull request.')}</p>}
      {inline?.validationPending && !inline.validationError && !inline.stale && (
        <p className={styles.hint} role="status">
          {t('Checking comment ranges…')}
        </p>
      )}
      {inline?.validationError && (
        <div>
          <p role="alert">{t(inline.validationError)}</p>
          <button
            className={styles.button}
            type="button"
            disabled={pending || loading}
            onClick={() => inline.retryValidation()}
          >
            {t('Retry')}
          </button>
        </div>
      )}
      {inline?.storageError && <p role="alert">{t(inline.storageError)}</p>}
      {error && <p role="alert">{error}</p>}
      {recovery}
      <div className={styles.footer}>
        <div className={styles.outcome}>
          <Select
            aria-label={t('Review action')}
            disabled={pending || loading}
            value={event}
            onChange={(change) => setEvent(change.target.value as PullRequestReviewEvent)}
          >
            <option value="COMMENT">{t('Comment')}</option>
            <option value="APPROVE" disabled={self}>
              {t('Approve')}
            </option>
            <option value="REQUEST_CHANGES" disabled={self}>
              {t('Request changes')}
            </option>
          </Select>
        </div>
        <button className={styles.button} type="button" disabled={pending} onClick={close}>
          {inline?.comments.length ? t('Continue reviewing') : t('Cancel')}
        </button>
        <button
          className={styles.primary}
          type="button"
          disabled={disabled || pending}
          onClick={() => void submit()}
        >
          {pending ? t('Submitting review…') : t('Submit review')}
        </button>
      </div>
    </dialog>
  );
}
