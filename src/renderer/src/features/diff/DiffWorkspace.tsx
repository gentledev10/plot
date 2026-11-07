import type { ReviewCodeSelection, ReviewUnitFile } from '@shared/review-unit';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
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
}: DiffWorkspaceProps) {
  const t = useT();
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
  const sourceKey = targetKey(target);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new file, revision scope or target invalidates the previous editor selection
  useEffect(() => setCodeSelection(undefined), [current?.path, scopeKey, sourceKey]);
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
    const outcome = decideNavigation({
      direction,
      moved: viewer.current?.goToChange(direction),
      armed: state.armed,
      neighbor: adjacentFile(files, current.path, direction),
    });
    switch (outcome.kind) {
      case 'moved':
        update({
          position: outcome.position,
          armed: undefined,
          hint: undefined,
        });
        break;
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
  useCommand('diff.nextDifference', () => navigate('next'));
  useCommand('diff.previousDifference', () => navigate('previous'));
  useCommand('diff.nextFile', () => switchFile('next'));
  useCommand('diff.previousFile', () => switchFile('previous'));
  useCommand('diff.toggleSideBySide', () => toggleSetting('sideBySide'));
  useCommand('diff.toggleCollapseUnchanged', () => toggleSetting('collapseUnchanged'));
  useCommand('diff.toggleIgnoreWhitespace', () => toggleSetting('ignoreWhitespace'));
  useCommand('navigation.refresh', onRefresh);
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
        <FileDiff
          key={current.path}
          onCodeSelection={setCodeSelection}
          target={target}
          file={current}
          settings={settings}
          initialChange={activeReveal ? undefined : jump?.path === current.path ? jump.at : 'first'}
          revealLine={activeReveal}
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
