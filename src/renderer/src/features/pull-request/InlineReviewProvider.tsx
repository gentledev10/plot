import type { PullRequestDiff } from '@shared/diff';
import type {
  PullRequestRef,
  PullRequestReviewComment,
  PullRequestReviewDraft,
} from '@shared/github';
import type { ReviewCodeSelection } from '@shared/review-unit';
import { useIsMutating } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { useApi } from '../../app/providers';
import { ACCOUNT_CHANGE_KEY, useAccounts } from '../accounts/queries';
import type { LocationRequest } from '../diff/DiffWorkspace';

export interface InlineDraft extends PullRequestReviewComment {
  id: number;
}
const Context = createContext<ReturnType<typeof useDraft> | undefined>(undefined);
export const useInlineReview = () => useContext(Context);
function useDraft(
  ref: PullRequestRef | undefined,
  diff?: PullRequestDiff,
  head?: string,
  ready = true,
) {
  const api = useApi();
  const snapshot = diff ? JSON.stringify({ diff, head }) : '';
  const [draft, setDraft] = useState<PullRequestReviewDraft>({
    commitId: head ?? '',
    snapshot,
    body: '',
    event: 'COMMENT',
    comments: [],
    stale: false,
  });
  const [hydrated, setHydrated] = useState(!ref);
  const [storageError, setStorageError] = useState('');
  const [request, setRequest] = useState(0);
  const [firstNewId, setFirstNewId] = useState<number>();
  const [reveal, setReveal] = useState<LocationRequest>();
  const alive = useRef(true);
  // Async callbacks retain old render closures while account selection is pending.
  const ownerReady = useRef(ready);
  ownerReady.current = ready;
  const ownership = useRef({ ready, snapshot, head, epoch: 0 });
  if (
    ownership.current.ready !== ready ||
    ownership.current.snapshot !== snapshot ||
    ownership.current.head !== head
  ) {
    // A readiness or comparison round trip must not revive an in-flight preparation.
    ownership.current = { ready, snapshot, head, epoch: ownership.current.epoch + 1 };
  }
  const latest = useRef(draft);
  const sequence = useRef(0);
  const writeSequence = useRef(0);
  const writes = useRef(new Set<Promise<boolean>>());
  const [ids, setIds] = useState<number[]>([]);
  const [validation, setValidation] = useState<{
    key: string;
    issues: { index: number; message: string }[];
  }>();
  const [validationAttempt, setValidationAttempt] = useState(0);
  const validationKey = JSON.stringify([
    draft.commitId,
    head,
    draft.comments.map(({ path, side, startLine, endLine }) => [path, side, startLine, endLine]),
    snapshot,
    validationAttempt,
  ]);
  const [validationError, setValidationError] = useState('');
  useEffect(() => {
    alive.current = true;
    let restoring = true;
    if (ref && ready && !hydrated)
      void api
        .getPullRequestReviewDraft(ref)
        .then((saved) => {
          if (!alive.current || !restoring) return;
          if (saved) {
            latest.current = saved;
            setDraft(saved);
            setIds(saved.comments.map(() => sequence.current++));
          }
          setHydrated(true);
        })
        .catch(() => {
          if (alive.current)
            setStorageError(
              'Could not restore review draft. Your saved draft has not been overwritten.',
            );
        });
    return () => {
      restoring = false;
      alive.current = false;
    };
  }, [api, ref, ready, hydrated]);
  function update(next: PullRequestReviewDraft, clear = false) {
    if (!alive.current || !ownerReady.current) return;
    latest.current = next;
    setDraft(next);
    if (ref && hydrated && ready) {
      const write = ++writeSequence.current;
      // Dispatch every edit immediately. IPC/main serialize these writes; no cleanup closure or delayed account lookup.
      const pendingWrite = api
        .savePullRequestReviewDraft(ref, clear ? null : next)
        .then(() => {
          if (alive.current && write === writeSequence.current) setStorageError('');
          return true;
        })
        .catch(() => {
          if (alive.current && write === writeSequence.current)
            setStorageError(
              'Could not save review draft. Keep this window open and copy your text before leaving.',
            );
          return false;
        });
      writes.current.add(pendingWrite);
      void pendingWrite.finally(() => writes.current.delete(pendingWrite));
    }
  }
  useEffect(() => {
    if (!ready || !hydrated || !head) return;
    const current = latest.current;
    const stale =
      current.comments.length > 0 &&
      (current.stale ||
        current.commitId !== head ||
        (!!snapshot && !!current.snapshot && current.snapshot !== snapshot));
    if (stale !== current.stale || (!current.commitId && head) || (!current.snapshot && snapshot))
      update({
        ...current,
        stale,
        commitId: current.commitId || head,
        snapshot: current.snapshot || snapshot,
      });
  });
  useEffect(() => {
    const current = latest.current;
    if (!ref || !ready || !hydrated || !current.comments.length || draft.stale || current.stale)
      return;
    let active = true;
    setValidation(undefined);
    setValidationError('');
    void api
      .validatePullRequestReviewComments({
        ref,
        commitId: current.commitId,
        comments: current.comments,
      })
      .then((issues) => {
        if (active) setValidation({ key: validationKey, issues });
      })
      .catch(() => {
        if (active) setValidationError('Could not validate comment ranges. Try checking again.');
      });
    return () => {
      active = false;
    };
  }, [api, ref, ready, hydrated, draft.stale, validationKey]);
  return {
    draft,
    hydrated: hydrated && ready,
    storageError,
    request,
    reveal,
    firstNewId,
    comments: draft.comments.map((comment, index) => ({ ...comment, id: ids[index] ?? index })),
    stale: draft.stale,
    validationPending: !!ref && !!draft.comments.length && validation?.key !== validationKey,
    issues: validation?.key === validationKey ? validation.issues : [],
    validationError,
    retryValidation() {
      if (!alive.current || !ownerReady.current) return;
      setValidation(undefined);
      setValidationAttempt((attempt) => attempt + 1);
    },
    update,
    prepareSubmission(commitId: string) {
      if (!alive.current || !ownerReady.current) return Promise.resolve(false);
      const epoch = ownership.current.epoch;
      const current = latest.current;
      const normalized = {
        ...current,
        commitId,
        body: current.body.trim(),
        comments: current.comments.map((comment) => ({ ...comment, body: comment.body.trim() })),
      };
      if (JSON.stringify(normalized) !== JSON.stringify(current)) update(normalized);
      return writes.current.size
        ? Promise.all([...writes.current]).then(
            (results) =>
              alive.current &&
              ownerReady.current &&
              ownership.current.epoch === epoch &&
              results.every(Boolean),
          )
        : undefined;
    },
    protect() {
      if (!alive.current || !ownerReady.current) return;
      update({ ...latest.current, uncertain: true });
    },
    showCode(comment: PullRequestReviewComment) {
      if (!alive.current || !ownerReady.current) return;
      setReveal({
        path: comment.path,
        line: comment.startLine,
        endLine: comment.endLine,
        side: comment.side === 'LEFT' ? 'original' : 'modified',
        key: ++sequence.current,
      });
    },
    add(ranges: ReviewCodeSelection[]) {
      if (!alive.current || !ownerReady.current) return;
      const current = latest.current;
      if (
        !hydrated ||
        current.uncertain ||
        !diff ||
        (head !== undefined && diff.head !== head) ||
        current.stale ||
        !ranges.length ||
        current.comments.length + ranges.length > 50
      )
        return;
      if (
        ranges.some(
          (range) =>
            !diff.files.some(
              (file) =>
                file.path === range.path &&
                file.kind === 'file' &&
                (range.side === 'original' ? file.oldBlob : file.newBlob),
            ),
        )
      )
        return;
      setFirstNewId(sequence.current);
      setIds([...ids, ...ranges.map(() => sequence.current++)]);
      update({
        ...current,
        commitId: head ?? diff.head,
        snapshot,
        comments: [
          ...current.comments,
          ...ranges.map((range) => ({
            path: range.path,
            side: range.side === 'original' ? ('LEFT' as const) : ('RIGHT' as const),
            startLine: range.startLine,
            endLine: range.endLine,
            body: '',
          })),
        ],
      });
      setRequest((value) => value + 1);
    },
    edit(id: number, body: string) {
      if (!alive.current || !ownerReady.current) return;
      update({
        ...latest.current,
        comments: latest.current.comments.map((item, index) =>
          ids[index] === id ? { ...item, body } : item,
        ),
      });
    },
    remove(id: number) {
      if (!alive.current || !ownerReady.current) return;
      const comments = latest.current.comments.filter((_, index) => ids[index] !== id);
      setIds(ids.filter((item) => item !== id));
      update({
        ...latest.current,
        comments,
        ...(comments.length ? {} : { stale: false, commitId: head ?? '', snapshot }),
      });
    },
    clear() {
      if (!alive.current || !ownerReady.current) return;
      setIds([]);
      update(
        { commitId: head ?? '', snapshot, body: '', event: 'COMMENT', comments: [], stale: false },
        true,
      );
    },
  };
}
export function InlineReviewProvider({
  target,
  diff,
  head,
  children,
}: {
  target?: PullRequestRef;
  diff?: PullRequestDiff;
  head?: string;
  children: ReactNode;
}) {
  const accountQuery = useAccounts();
  const changingAccount = useIsMutating({ mutationKey: ACCOUNT_CHANGE_KEY }) > 0;
  const accounts = accountQuery.data;
  const account =
    accounts?.accounts.find(
      (item) => item.id === accounts.currentId && item.host === target?.host,
    ) ?? accounts?.accounts.find((item) => item.host === target?.host);
  const firstAccount = useRef<{ id?: string } | undefined>(undefined);
  if (!accountQuery.isPending && !firstAccount.current) firstAccount.current = { id: account?.id };
  return (
    <DraftOwner
      key={JSON.stringify([
        target?.host,
        target?.owner,
        target?.repo,
        target?.number,
        firstAccount.current?.id === account?.id ? 0 : account?.id,
      ])}
      target={target}
      diff={diff}
      head={head}
      ready={!accountQuery.isPending && !changingAccount}
    >
      {children}
    </DraftOwner>
  );
}
function DraftOwner({
  target: initialTarget,
  diff,
  head,
  ready,
  children,
}: {
  target?: PullRequestRef;
  diff?: PullRequestDiff;
  head?: string;
  ready: boolean;
  children: ReactNode;
}) {
  // Exact target/account changes remount this owner; equivalent refreshed objects do not rehydrate it.
  const target = useRef(initialTarget).current;
  const value = useDraft(target, diff, head, ready);
  return <Context value={value}>{children}</Context>;
}
