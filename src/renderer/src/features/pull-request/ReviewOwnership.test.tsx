import type { PullRequestRef, PullRequestReviewDraft } from '@shared/github';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { anAccount, anAccountList, aPullRequestDetail } from '../../../test/builders';
import { renderWithApi } from '../../../test/render';
import { useAccountActions, useBrowserSignIn } from '../accounts/queries';
import { HumanReview } from './HumanReview';
import { InlineReviewProvider, useInlineReview } from './InlineReviewProvider';

const pull = aPullRequestDetail();
const otherPull = { ...pull, ref: { ...pull.ref, number: pull.ref.number + 1 } };
const first = anAccount('first');
const second = anAccount('second');
type Owner = NonNullable<ReturnType<typeof useInlineReview>>;
function Capture({ capture }: { capture?: (owner: Owner) => void }) {
  const owner = useInlineReview();
  if (owner) capture?.(owner);
  return null;
}
function Harness({ capture }: { capture?: (owner: Owner) => void }) {
  const actions = useAccountActions();
  const browser = useBrowserSignIn();
  const [target, setTarget] = useState(pull);
  return (
    <>
      <button type="button" onClick={() => void browser.start()}>
        Browser sign in
      </button>
      <button type="button" onClick={() => actions.switchAccount.mutate(second.id)}>
        Switch reviewer
      </button>
      <button
        type="button"
        onClick={() => setTarget({ ...pull, head: { ...pull.head, sha: 'f'.repeat(40) } })}
      >
        Change revision
      </button>
      <button type="button" onClick={() => setTarget(pull)}>
        Restore revision
      </button>
      <button type="button" onClick={() => setTarget(otherPull)}>
        Switch pull request
      </button>
      <InlineReviewProvider target={target.ref} head={target.head.sha}>
        <Capture capture={capture} />
        <HumanReview pull={target} />
      </InlineReviewProvider>
    </>
  );
}

it.each([
  'pending switch',
  'switch refresh',
  'resolved switch',
  'cancelled switch',
  'browser finish',
  'browser refresh',
  'PR change',
  'revision round trip',
] as const)('does not POST after pending draft writes cross %s', async (transition) => {
  let owner!: Owner;
  let current = first.id;
  let finishSave!: () => void;
  let finishChange!: () => void;
  let cancelChange!: () => void;
  let finishRefresh!: () => void;
  const draft: PullRequestReviewDraft = {
    commitId: pull.head.sha,
    snapshot: '',
    body: 'First private draft',
    event: 'COMMENT',
    comments: [],
    stale: false,
  };
  const saved = new Map([[first.id, structuredClone(draft)]]);
  const list = vi.fn(async () => ({ ...anAccountList([first, second]), currentId: current }));
  if (transition === 'switch refresh' || transition === 'browser refresh') {
    list.mockImplementationOnce(async () => ({
      ...anAccountList([first, second]),
      currentId: first.id,
    }));
    list.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishRefresh = () => resolve({ ...anAccountList([first, second]), currentId: current });
        }),
    );
  }
  const change = new Promise<void>((resolve, reject) => {
    finishChange = () => {
      current = second.id;
      resolve();
    };
    cancelChange = () => reject(new Error('Account switch cancelled'));
  });
  // Bind the save to the account selected at dispatch, like the real IPC service.
  const save = vi.fn((_ref: PullRequestRef, value: PullRequestReviewDraft | null) => {
    const account = current;
    return new Promise<void>((resolve) => {
      finishSave = () => {
        if (value) saved.set(account, structuredClone(value));
        resolve();
      };
    });
  });
  const submit = vi.fn().mockResolvedValue(undefined);
  const switchAccount = vi.fn(() => change);
  const finishBrowserSignIn = vi.fn(async () => {
    await change;
    return second;
  });
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    renderWithApi(
      <Harness
        capture={(value) => {
          owner = value;
        }}
      />,
      {
        listAccounts: list,
        getPullRequestReviewDraft: vi.fn(async () => saved.get(current) ?? null),
        savePullRequestReviewDraft: save,
        switchAccount,
        startBrowserSignIn: vi.fn().mockResolvedValue({
          id: 'pending-browser-sign-in',
          flow: 'web',
          authorizeUrl: 'https://github.com/login/oauth/authorize',
        }),
        finishBrowserSignIn,
        submitPullRequestReview: submit,
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await waitFor(() => expect(owner.hydrated).toBe(true));
    fireEvent.change(screen.getByRole('textbox', { name: 'Review comment' }), {
      target: { value: 'First updated private draft' },
    });
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    expect(submit).not.toHaveBeenCalled();
    if (transition === 'PR change') {
      fireEvent.click(screen.getByRole('button', { name: 'Switch pull request' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    } else if (transition === 'revision round trip') {
      fireEvent.click(screen.getByRole('button', { name: 'Change revision' }));
      fireEvent.click(screen.getByRole('button', { name: 'Restore revision' }));
    } else {
      const browser = transition.startsWith('browser');
      fireEvent.click(
        screen.getByRole('button', {
          name: browser ? 'Browser sign in' : 'Switch reviewer',
        }),
      );
      await waitFor(() =>
        expect(browser ? finishBrowserSignIn : switchAccount).toHaveBeenCalledTimes(1),
      );
      await waitFor(() => expect(owner.hydrated).toBe(false));
      if (transition === 'cancelled switch') {
        await act(async () => cancelChange());
        await waitFor(() => expect(owner.hydrated).toBe(true));
        expect(owner.draft.body).toBe('First updated private draft');
      } else if (transition !== 'pending switch' && transition !== 'browser finish') {
        await act(async () => finishChange());
        await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
        if (transition === 'resolved switch') {
          await waitFor(() => expect(owner.hydrated).toBe(true));
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        } else {
          expect(owner.hydrated).toBe(false);
        }
      }
    }
    const countBefore = save.mock.calls.length;
    await act(async () => finishSave());
    expect(submit).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(countBefore);
    expect(saved.get(first.id)?.body).toBe('First updated private draft');
    expect(saved.has(second.id)).toBe(false);
    if (transition === 'cancelled switch' || transition === 'revision round trip') {
      expect(owner.draft.body).toBe('First updated private draft');
    }
  } finally {
    await act(async () => {
      finishSave?.();
      finishChange();
      finishRefresh?.();
    });
    open.mockRestore();
  }
});

it.each([
  ['account', 'undefined'],
  ['account', 'wrong URL'],
  ['PR', 'undefined'],
  ['PR', 'wrong URL'],
] as const)(
  'does not save obsolete %s draft after a late %s submission response',
  async (change, response) => {
    let current = first.id;
    let finish!: (value: unknown) => void;
    const key = (account: string, ref: PullRequestRef) => JSON.stringify([account, ref]);
    const draft = (body: string): PullRequestReviewDraft => ({
      commitId: pull.head.sha,
      snapshot: '',
      body,
      event: 'COMMENT',
      comments: [],
      stale: false,
    });
    const nextRef = change === 'account' ? pull.ref : otherPull.ref;
    const nextAccount = change === 'account' ? second.id : first.id;
    const drafts = new Map([
      [key(first.id, pull.ref), draft('First private draft')],
      [key(nextAccount, nextRef), draft('Second private draft')],
    ]);
    const save = vi.fn(async (ref: PullRequestRef, value: PullRequestReviewDraft | null) => {
      if (value) drafts.set(key(current, ref), structuredClone(value));
      else drafts.delete(key(current, ref));
    });
    renderWithApi(<Harness />, {
      listAccounts: vi.fn(async () => ({ ...anAccountList([first, second]), currentId: current })),
      switchAccount: vi.fn(async () => {
        current = second.id;
      }),
      getPullRequestReviewDraft: vi.fn(async (ref) => drafts.get(key(current, ref)) ?? null),
      savePullRequestReviewDraft: save,
      submitPullRequestReview: vi.fn().mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      ),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(
        'First private draft',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    fireEvent.click(
      screen.getByRole('button', {
        name: change === 'account' ? 'Switch reviewer' : 'Switch pull request',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(
        'Second private draft',
      ),
    );
    const savedBefore = structuredClone([...drafts]);
    const countBefore = save.mock.calls.length;
    await act(async () =>
      finish(
        response === 'undefined'
          ? undefined
          : {
              id: 8,
              commitId: pull.head.sha,
              body: 'First private draft',
              state: 'COMMENTED',
              url: 'https://github.com/another/repository/pull/99#pullrequestreview-8',
            },
      ),
    );
    expect(save).toHaveBeenCalledTimes(countBefore);
    expect([...drafts]).toEqual(savedBefore);
    expect(drafts.get(key(nextAccount, nextRef))?.body).toBe('Second private draft');
    expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(
      'Second private draft',
    );
  },
);

it.each(['account', 'PR'] as const)(
  'refuses all writes from a retired owner after a %s change',
  async (change) => {
    let current = first.id;
    let owner!: Owner;
    const save = vi.fn().mockResolvedValue(undefined);
    renderWithApi(
      <Harness
        capture={(value) => {
          owner = value;
        }}
      />,
      {
        listAccounts: vi.fn(async () => ({
          ...anAccountList([first, second]),
          currentId: current,
        })),
        switchAccount: vi.fn(async () => {
          current = second.id;
        }),
        savePullRequestReviewDraft: save,
      },
    );
    await waitFor(() => expect(owner.hydrated).toBe(true));
    const retired = owner;
    act(() => retired.update({ ...retired.draft, body: '  Flush before leaving  ' }));
    expect(save).toHaveBeenLastCalledWith(
      pull.ref,
      expect.objectContaining({ body: '  Flush before leaving  ' }),
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: change === 'account' ? 'Switch reviewer' : 'Switch pull request',
      }),
    );
    await waitFor(() => expect(owner.hydrated && owner !== retired).toBe(true));
    const countBefore = save.mock.calls.length;
    let prepared: boolean | undefined;
    await act(async () => {
      retired.update({ ...retired.draft, body: 'Obsolete' });
      retired.protect();
      prepared = await retired.prepareSubmission('obsolete');
      retired.edit(0, 'Obsolete inline');
      retired.remove(0);
      retired.clear();
      retired.add([{ path: 'file.ts', side: 'modified', startLine: 1, endLine: 2 }]);
      retired.showCode({ path: 'file.ts', side: 'RIGHT', startLine: 1, endLine: 2, body: '' });
      retired.retryValidation();
    });
    expect(save).toHaveBeenCalledTimes(countBefore);
    expect(prepared).toBe(false);
    expect(owner.draft.body).toBe('');
  },
);

it('blocks old submission writes throughout browser sign-in and deferred account refresh', async () => {
  let current = first.id;
  let owner!: Owner;
  let finishSignIn!: () => void;
  let finishSubmit!: (value: unknown) => void;
  let finishRefresh!: () => void;
  const drafts = new Map<string, PullRequestReviewDraft>(
    [first, second].map((account) => [
      account.id,
      {
        commitId: pull.head.sha,
        snapshot: '',
        body: `${account.login} private draft`,
        event: 'COMMENT',
        comments: [],
        stale: false,
      },
    ]),
  );
  const list = vi.fn(async () => ({ ...anAccountList([first, second]), currentId: current }));
  list.mockImplementationOnce(async () => ({
    ...anAccountList([first, second]),
    currentId: current,
  }));
  list.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishRefresh = () => resolve({ ...anAccountList([first, second]), currentId: current });
      }),
  );
  const finish = vi.fn().mockReturnValue(
    new Promise((resolve) => {
      finishSignIn = () => {
        current = second.id;
        resolve(second);
      };
    }),
  );
  const save = vi.fn(async (_ref: PullRequestRef, draft: PullRequestReviewDraft | null) => {
    if (draft) drafts.set(current, structuredClone(draft));
  });
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    renderWithApi(
      <Harness
        capture={(value) => {
          owner = value;
        }}
      />,
      {
        listAccounts: list,
        startBrowserSignIn: vi.fn().mockResolvedValue({
          id: 'browser-sign-in',
          flow: 'web',
          authorizeUrl: 'https://github.com/login/oauth/authorize',
        }),
        finishBrowserSignIn: finish,
        getPullRequestReviewDraft: vi.fn(async () => drafts.get(current) ?? null),
        savePullRequestReviewDraft: save,
        submitPullRequestReview: vi.fn().mockReturnValue(
          new Promise((resolve) => {
            finishSubmit = resolve;
          }),
        ),
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(
        'first private draft',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    fireEvent.click(screen.getByRole('button', { name: 'Browser sign in' }));
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(owner.hydrated).toBe(false);
    await act(async () => finishSignIn());
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(owner.hydrated).toBe(false);
    const before = structuredClone([...drafts]);
    const countBefore = save.mock.calls.length;
    await act(async () => finishSubmit(undefined));
    expect(save).toHaveBeenCalledTimes(countBefore);
    expect([...drafts]).toEqual(before);
    await act(async () => finishRefresh());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Review comment' })).toHaveValue(
        'second private draft',
      ),
    );
    expect(screen.getByRole('textbox', { name: 'Review comment' })).toBeEnabled();
  } finally {
    open.mockRestore();
  }
});
