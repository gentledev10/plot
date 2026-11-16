import type { PullRequestReviewComment } from '@shared/github';
import type { ReviewCodeSelection, ReviewUnitFile } from '@shared/review-unit';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocationBridge } from '../../app/location-history';
import { useApi } from '../../app/providers';
import { StatusMessage } from '../../components/StatusMessage';
import { usePreference } from '../../lib/preferences';
import { buildFileTree, filesInTreeOrder } from '../files/file-tree';
import { useCommand, useShortcutLabel } from '../keymap/KeymapProvider';
import { useT } from '../language/LanguageProvider';
import { adjacentFile, decideNavigation } from '../pull-request/navigation';
import type { Direction } from './changes';
import { DiffToolbar } from './DiffToolbar';
import type { ChangePosition, DiffSettings, DiffViewerHandle } from './DiffViewer';
import styles from './DiffWorkspace.module.css';
import { FileDiff } from './FileDiff';
import { useTargetDiff } from './queries';
import { type DiffTarget, targetKey } from './target';
export interface LocationRequest {
  path: string;
  line: number;
  endLine?: number;
  side?: 'original' | 'modified';
  key: number;
}
export interface WorkspaceSelection {
  selectedPath?: string;
  reveal?: LocationRequest;
  onSelectPath(path: string): void;
}
interface DiffWorkspaceProps extends WorkspaceSelection {
  target: DiffTarget;
  header: ReactNode;
  onRefresh(): void;
  focusFiles?: ReviewUnitFile[];
  scopeKey?: string;
  onExitScope?(): void;
  scopeTitle?: string;
  showScopeExit?: boolean;
  onAskCode?(selection: ReviewCodeSelection): void;
  onReviewCode?(selections: ReviewCodeSelection[]): void;
  reviewCodeDisabled?: boolean;
  reviewCommentCount?: number;
  reviewComments?: PullRequestReviewComment[];
  reviewCommitId?: string;
  comparisonStamp?: string;
}
const DEFAULT_SETTINGS: DiffSettings = {
  collapseUnchanged: true,
  ignoreWhitespace: false,
  sideBySide: true,
};
interface FileState {
  path?: string;
  position?: ChangePosition;
  total?: number;
  armed?: Direction;
  hint?: string;
}
export function DiffWorkspace({
  target,
  header,
  onRefresh,
  selectedPath,
  reveal,
  onSelectPath,
  focusFiles,
  scopeKey,
  onExitScope,
  scopeTitle,
  showScopeExit = true,
  onAskCode,
  onReviewCode,
  reviewCodeDisabled,
  reviewCommentCount = 0,
  reviewComments,
  reviewCommitId,
  comparisonStamp,
}: DiffWorkspaceProps) {
  const t = useT();
  const api = useApi();
  const location = useLocationBridge();
  const diff = useTargetDiff(target);
  const files = useMemo(() => {
    const all = diff.data ? filesInTreeOrder(buildFileTree(diff.data.files)) : [];
    return focusFiles
      ? focusFiles.flatMap((entry) => all.filter((file) => file.path === entry.path))
      : all;
  }, [diff.data, focusFiles]);
  const current = files.find((file) => file.path === selectedPath) ?? files[0];
  // Keep the shared file-tree selection in sync with a scope fallback. Clearing
  // that scope must retain the file actually being read, not an older selection.
  useEffect(() => {
    if (current && current.path !== selectedPath) onSelectPath(current.path);
  }, [current, selectedPath, onSelectPath]);
  const [codeSelection, setCodeSelection] = useState<ReviewCodeSelection>();
  const [codeSelections, setCodeSelections] = useState<ReviewCodeSelection[]>([]);
  const sourceKey = targetKey(target);
  const diffStamp = JSON.stringify(diff.data);
  const selectedReviewKey = JSON.stringify([
    sourceKey,
    diffStamp,
    codeSelections,
    reviewComments,
    reviewCommitId,
  ]);
  const [preflight, setPreflight] = useState<{ key: string; messages: string[] }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the serialized key captures exact target, diff and all ranges without callback identity churn
  useEffect(() => {
    if (
      target.kind !== 'pull-request' ||
      !onReviewCode ||
      !reviewCommitId ||
      !diff.data ||
      !codeSelections.length ||
      reviewCodeDisabled ||
      reviewCommentCount + codeSelections.length > 50
    )
      return;
    let active = true;
    void api
      .validatePullRequestReviewComments({
        ref: target.ref,
        commitId: reviewCommitId,
        comments: [
          ...(reviewComments ?? []),
          ...codeSelections.map((range) => ({
            path: range.path,
            side: range.side === 'original' ? ('LEFT' as const) : ('RIGHT' as const),
            startLine: range.startLine,
            endLine: range.endLine,
            body: '',
          })),
        ],
      })
      .then((issues) => {
        if (active)
          setPreflight({ key: selectedReviewKey, messages: issues.map((issue) => issue.message) });
      })
      .catch(() => {
        if (active)
          setPreflight({
            key: selectedReviewKey,
            messages: [t('Could not validate selected ranges. Select the code again to retry.')],
          });
      });
    return () => {
      active = false;
    };
  }, [api, selectedReviewKey, reviewCodeDisabled]);
  const preflightPending = codeSelections.length > 0 && preflight?.key !== selectedReviewKey;
  const preflightMessages = preflight?.key === selectedReviewKey ? preflight.messages : [];
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new file, revision scope or target invalidates the previous editor selection
  useEffect(() => {
    setCodeSelection(undefined);
    setCodeSelections([]);
  }, [current?.path, scopeKey, sourceKey, diffStamp]);
  const [scopedReveal, setScopedReveal] = useState({ request: reveal, scopeKey, eligible: true });
  if (scopedReveal.request !== reveal)
    setScopedReveal({ request: reveal, scopeKey, eligible: true });
  else if (scopedReveal.scopeKey !== scopeKey)
    setScopedReveal({ request: reveal, scopeKey, eligible: false });
  const revealHere =
    scopedReveal.eligible && scopedReveal.scopeKey === scopeKey && reveal?.path === current?.path
      ? reveal
      : undefined;
  const focused = focusFiles?.find((file) => file.path === current?.path);
  const focusReveal = useMemo(() => {
    const range = focused?.ranges[0] ?? focused?.beforeRanges[0];
    return range
      ? {
          line: range.startLine,
          endLine: range.endLine,
          side: focused?.ranges.length ? ('modified' as const) : ('original' as const),
          key: `${scopeKey}:${current?.path}`,
        }
      : undefined;
  }, [focused, scopeKey, current?.path]);
  const hasSelectedUnit =
    onExitScope !== undefined &&
    (scopeTitle !== undefined ||
      focusFiles?.some((file) => file.ranges.length || file.beforeRanges.length));
  const related = useMemo(
    () =>
      hasSelectedUnit
        ? (focusFiles ?? [])
            .flatMap((file) => [
              ...file.ranges.map((range) => ({
                path: file.path,
                line: range.startLine,
                endLine: range.endLine,
                side: 'modified' as const,
              })),
              ...file.beforeRanges.map((range) => ({
                path: file.path,
                line: range.startLine,
                endLine: range.endLine,
                side: 'original' as const,
              })),
            ])
            .filter(
              (range, index, all) =>
                files.some((file) => file.path === range.path) &&
                all.findIndex(
                  (other) =>
                    other.path === range.path &&
                    other.side === range.side &&
                    other.line === range.line &&
                    other.endLine === range.endLine,
                ) === index,
            )
        : [],
    [focusFiles, hasSelectedUnit, files],
  );
  const [rangeCursor, setRangeCursor] = useState<{
    scopeKey?: string;
    index: number;
    key: number;
  }>();
  const rangeSequence = useRef(0);
  const rangeIndex =
    rangeCursor &&
    rangeCursor.scopeKey === scopeKey &&
    related[rangeCursor.index]?.path === current?.path
      ? rangeCursor.index
      : related.findIndex((range) => range.path === current?.path);
  const selectedRange =
    rangeCursor && rangeCursor.scopeKey === scopeKey && rangeCursor.index === rangeIndex
      ? related[rangeIndex]
      : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scope changes invalidate explicit navigation even when the cited file is unchanged
  useEffect(() => {
    setRangeCursor(undefined);
    setJump(undefined);
  }, [reveal, scopeKey]);
  function navigateRelated(offset: number) {
    const index = rangeIndex + offset;
    const range = related[index];
    if (!range) return;
    location.beforeJump();
    setJump(undefined);
    setRangeCursor({ scopeKey, index, key: ++rangeSequence.current });
    onSelectPath(range.path);
  }
  const [jump, setJump] = useState<{
    path: string;
    at: 'first' | 'last';
  }>();
  const [settings, setSettings] = usePreference('diff.settings', DEFAULT_SETTINGS);
  const activeReveal = useMemo(
    () =>
      jump?.path === current?.path
        ? undefined
        : selectedRange
          ? { ...selectedRange, key: `related:${rangeCursor?.key}` }
          : (revealHere ?? focusReveal),
    [jump, current?.path, selectedRange, rangeCursor?.key, revealHere, focusReveal],
  );
  const lastRevealKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = `${current?.path}:${activeReveal?.key}`;
    if (lastRevealKey.current === key) return;
    lastRevealKey.current = key;
    if (activeReveal?.side === 'original' && !settings.sideBySide)
      setSettings({ ...settings, sideBySide: true });
  }, [current?.path, activeReveal?.key, activeReveal?.side, settings, setSettings]);
  const [fileState, setFileState] = useState<FileState>({});
  const viewer = useRef<DiffViewerHandle>(null);
  const comparison = JSON.stringify({ diff: diff.data, stamp: comparisonStamp, scopeKey });
  const restoredRangeKey = useRef<number | undefined>(undefined);
  useEffect(() => {
    const restore = location.restore;
    if (
      !restore ||
      restore.key === restoredRangeKey.current ||
      restore.comparison !== comparison ||
      restore.path !== current?.path
    )
      return;
    restoredRangeKey.current = restore.key;
    const index = related.findIndex(
      (range) =>
        restore.related?.scopeKey === scopeKey &&
        range.path === restore.path &&
        range.side === restore.related?.side &&
        range.line === restore.related?.line &&
        range.endLine === restore.related?.endLine,
    );
    setRangeCursor(index < 0 ? undefined : { scopeKey, index, key: ++rangeSequence.current });
    setJump(undefined);
  }, [location.restore, comparison, current?.path, related, scopeKey]);
  const available =
    !diff.isError &&
    !!diff.data &&
    (!location.restore || location.restore.comparison === comparison) &&
    (!location.restore || files.some((file) => file.path === location.restore?.path));
  location.reader.current = () =>
    location.restore && location.restore.comparison !== comparison
      ? location.restore
      : current
        ? {
            path: current.path,
            comparison,
            ...viewer.current?.capture?.(),
            related: related[rangeIndex] ? { ...related[rangeIndex], scopeKey } : undefined,
          }
        : undefined;
  const nextShortcut = useShortcutLabel('diff.nextDifference');
  const previousShortcut = useShortcutLabel('diff.previousDifference');
  const state =
    fileState.path === current?.path
      ? fileState
      : {
          path: current?.path,
        };
  if (jump && jump.path !== current?.path) {
    setJump(undefined);
  }
  function update(changes: Omit<FileState, 'path'>) {
    setFileState({
      ...state,
      ...changes,
      path: current?.path,
    });
  }
  function mergeFileState(path: string, changes: Omit<FileState, 'path'>) {
    setFileState((previous) =>
      previous.path === path
        ? {
            ...previous,
            ...changes,
          }
        : {
            path,
            ...changes,
          },
    );
  }
  function openFile(path: string, at: 'first' | 'last') {
    location.beforeJump();
    setJump({
      path,
      at,
    });
    setFileState({
      path,
    });
    onSelectPath(path);
  }
  function navigate(direction: Direction) {
    if (!current) {
      return;
    }
    const prior = location.reader.current?.();
    const outcome = decideNavigation({
      direction,
      moved: viewer.current?.goToChange(direction),
      armed: state.armed,
      neighbor: adjacentFile(files, current.path, direction),
    });
    switch (outcome.kind) {
      case 'moved': {
        const capture = location.reader.current;
        location.reader.current = () => prior;
        location.beforeJump();
        location.reader.current = capture;
        update({
          position: outcome.position,
          armed: undefined,
          hint: undefined,
        });
        break;
      }
      case 'armed': {
        const shortcut = direction === 'next' ? nextShortcut : previousShortcut;
        update({
          armed: direction,
          hint: t('Press {shortcut} again to open {path}', {
            shortcut: shortcut ?? '',
            path: outcome.file.path,
          }),
        });
        break;
      }
      case 'open-file':
        openFile(outcome.file.path, outcome.at);
        break;
      case 'boundary':
        update({
          armed: undefined,
          hint:
            direction === 'next'
              ? t('This is the last difference.')
              : t('This is the first difference.'),
        });
        break;
    }
  }
  function switchFile(direction: Direction) {
    const neighbor = adjacentFile(files, current?.path, direction);
    if (neighbor) {
      openFile(neighbor.path, 'first');
    }
  }
  function toggleSetting(key: keyof DiffSettings) {
    setSettings({
      ...settings,
      [key]: !settings[key],
    });
  }
  useCommand('diff.nextDifference', () => navigate('next'), available);
  useCommand('diff.previousDifference', () => navigate('previous'), available);
  useCommand('diff.nextFile', () => switchFile('next'), available);
  useCommand('diff.previousFile', () => switchFile('previous'), available);
  useCommand('diff.toggleSideBySide', () => toggleSetting('sideBySide'), available);
  useCommand('diff.toggleCollapseUnchanged', () => toggleSetting('collapseUnchanged'), available);
  useCommand('diff.toggleIgnoreWhitespace', () => toggleSetting('ignoreWhitespace'), available);
  useCommand('navigation.refresh', onRefresh);
  useCommand('review.nextRelatedRange', () => navigateRelated(1), rangeIndex < related.length - 1);
  useCommand('review.previousRelatedRange', () => navigateRelated(-1), rangeIndex > 0);
  useCommand('review.viewAll', () => onExitScope?.(), !!onExitScope);
  return (
    <section className={styles.workspace}>
      {header}
      {renderBody()}
    </section>
  );
  function renderBody() {
    if (target.kind === 'local' && target.compare === 'commits' && !target.commits?.length) {
      return <StatusMessage>{t('Select commits to compare their changes.')}</StatusMessage>;
    }
    if (diff.isPending) {
      return (
        <StatusMessage title={t('Fetching changes…')}>
          {target.kind === 'pull-request'
            ? t('Downloading the two commits this pull request compares.')
            : t('Reading the changes in your repository.')}
        </StatusMessage>
      );
    }
    if (diff.isError) {
      return (
        <StatusMessage
          title={t('Could not load the changes')}
          tone="error"
          onRetry={() => void diff.refetch()}
        >
          {diff.error.message}
        </StatusMessage>
      );
    }
    if (location.restore && location.restore.comparison !== comparison)
      return (
        <StatusMessage tone="error">
          {t(
            'This visited comparison is no longer available. Choose a file to read the current changes.',
          )}
        </StatusMessage>
      );
    if (location.restore && !files.some((file) => file.path === location.restore?.path))
      return (
        <StatusMessage tone="error">{t('This visited file is no longer available.')}</StatusMessage>
      );
    if (!current) {
      return (
        <StatusMessage>
          {target.kind === 'pull-request'
            ? t('This pull request does not change any files.')
            : t('There are no changes to show.')}
        </StatusMessage>
      );
    }
    return (
      <>
        {onExitScope && (hasSelectedUnit || showScopeExit) && (
          <nav className={styles.relatedRanges} aria-label={t('Related ranges')}>
            {scopeTitle && <strong className={styles.scopeTitle}>{scopeTitle}</strong>}
            {hasSelectedUnit && (
              <>
                <button
                  type="button"
                  onClick={() => navigateRelated(-1)}
                  disabled={rangeIndex <= 0}
                >
                  {t('Previous related range')}
                </button>
                <span aria-live="polite">
                  {related.length
                    ? `${rangeIndex + 1} / ${related.length}`
                    : t('No related ranges')}
                </span>
                <button
                  type="button"
                  onClick={() => navigateRelated(1)}
                  disabled={rangeIndex >= related.length - 1}
                >
                  {t('Next related range')}
                </button>
              </>
            )}
            {showScopeExit && (
              <button type="button" onClick={onExitScope}>
                {t('View all changed files')}
              </button>
            )}
          </nav>
        )}
        <DiffToolbar
          file={current}
          position={state.position}
          total={state.total}
          hint={state.hint}
          settings={settings}
          onSettingsChange={setSettings}
          onNavigate={navigate}
        />
        {onAskCode && (
          <div className={styles.askCode}>
            <button
              type="button"
              disabled={!codeSelection || codeSelection.path !== current.path}
              onClick={() => {
                if (codeSelection) onAskCode(codeSelection);
              }}
            >
              {t('Ask about selected code')}
            </button>
            <span>{t('Select up to 120 lines on either side of the diff.')}</span>
          </div>
        )}
        {target.kind === 'pull-request' && onReviewCode && (
          <div className={styles.askCode}>
            <button
              type="button"
              disabled={
                reviewCodeDisabled ||
                preflightPending ||
                preflightMessages.length > 0 ||
                reviewCommentCount + codeSelections.length > 50 ||
                !codeSelections.length ||
                codeSelections.some((range) => range.path !== current.path)
              }
              onClick={() => onReviewCode(codeSelections)}
            >
              {t('Add review comment')}
            </button>
            {preflightMessages.map((message) => (
              <span key={message} role="status">
                {message}
              </span>
            ))}
            <span aria-live="polite">
              {reviewCommentCount + codeSelections.length > 50
                ? t('{queued} queued + {selected} selected exceeds the 50-comment limit.', {
                    queued: reviewCommentCount,
                    selected: codeSelections.length,
                  })
                : t('{selected} selected · {queued}/50 queued', {
                    selected: codeSelections.length,
                    queued: reviewCommentCount,
                  })}
            </span>
          </div>
        )}
        <FileDiff
          key={current.path}
          onCodeSelection={setCodeSelection}
          onCodeSelections={setCodeSelections}
          target={target}
          file={current}
          settings={settings}
          initialChange={
            location.restore || activeReveal
              ? undefined
              : jump?.path === current.path
                ? jump.at
                : 'first'
          }
          revealLine={location.restore ? undefined : activeReveal}
          restore={location.restore}
          focusRanges={
            focused ? { original: focused.beforeRanges, modified: focused.ranges } : undefined
          }
          onChangesComputed={(total) =>
            mergeFileState(current.path, {
              total,
            })
          }
          onReveal={(position) =>
            mergeFileState(current.path, {
              position,
            })
          }
          viewerRef={viewer}
        />
      </>
    );
  }
}
