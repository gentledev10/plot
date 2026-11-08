import type { PullRequestRef, RepositoryRef } from '@shared/github';
import type { LocalRepository } from '@shared/local';
import { formatPullRequestRef, pullRequestKey } from '@shared/pull-request-ref';
import { formatRepositoryRef } from '@shared/repository-ref';
import type { CodeLocation } from '@shared/review';
import { useQueryClient } from '@tanstack/react-query';
import { FolderGit2, GitPullRequest, Settings, Sparkles } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useCurrentAccount } from '../features/accounts/queries';
import type { LocationRequest } from '../features/diff/DiffWorkspace';
import { diffKeys } from '../features/diff/queries';
import { type DiffTarget, localTargetOf, targetKey } from '../features/diff/target';
import { FilesPanel } from '../features/files/FilesPanel';
import { InboxPanel } from '../features/inbox/InboxPanel';
import { ChangedFileSearch, CommandSearch } from '../features/keymap/CommandSearch';
import { CommandScope, useCommand, useShortcutLabel } from '../features/keymap/KeymapProvider';
import { formatStroke } from '../features/keymap/keystroke';
import { useT } from '../features/language/LanguageProvider';
import { LocalChangesPanel } from '../features/local/LocalChangesPanel';
import { LocalPullRequestLink } from '../features/local/LocalPullRequestLink';
import { LocalReviewWorkspace } from '../features/local/LocalReviewWorkspace';
import { LocalWorkspace } from '../features/local/LocalWorkspace';
import { useLocalRepositories, useLocalRepositoryActions } from '../features/local/queries';
import { PullRequestWorkspace } from '../features/pull-request/PullRequestWorkspace';
import { pullRequestKeys } from '../features/pull-request/queries';
import { RepositoryPullsPanel } from '../features/repositories/RepositoryPullsPanel';
import { ReviewPanel } from '../features/review/ReviewPanel';
import type { ReadingFocus } from '../features/review/ReviewReadingProvider';
import { useReviewReading } from '../features/review/ReviewReadingProvider';
import { SettingsDialog, type SettingsSection } from '../features/settings/SettingsDialog';
import { usePreference } from '../lib/preferences';
import styles from './App.module.css';
import { LocationContext, type SourcePosition } from './location-history';
import {
  DEFAULT_LAYOUT,
  DEFAULT_SIZES,
  DEFAULT_TOOL_WINDOW,
  fitPanels,
  MIN_WORKSPACE_WIDTH,
  type PanelId,
  type PanelLayout,
  parseLayout,
  parseSizes,
  parseToolWindow,
  SIZE_LIMITS,
  TOOL_BARS_WIDTH,
  type ToolWindowId,
  togglePanel,
} from './panels';
import { useMenuCommand, usePlatform } from './providers';
import { ResizeHandle } from './ResizeHandle';
import { ToolWindowBar, ToolWindowButton } from './ToolWindowBar';
export function App() {
  const t = useT();
  const queryClient = useQueryClient();
  const reading = useReviewReading();
  const currentAccount = useCurrentAccount();
  const platform = usePlatform();
  const [open, setOpen] = useState<DiffTarget>();
  const [lastOpened, setLastOpened] = useState<DiffTarget>();
  const [browsing, setBrowsing] = useState<RepositoryRef>();
  const localRepositories = useLocalRepositories();
  const { open: chooseLocalRepository } = useLocalRepositoryActions();
  const [selectedPath, setSelectedPath] = useState<string>();
  const [reveal, setReveal] = useState<LocationRequest>();
  type Visit = {
    browsing?: RepositoryRef;
    target?: DiffTarget;
    path?: string;
    focus?: ReadingFocus;
    source?: SourcePosition;
  };
  const history = useRef<{ back: Visit[]; forward: Visit[] }>({ back: [], forward: [] });
  const reader = useRef<(() => SourcePosition | undefined) | undefined>(undefined);
  const [restoredSource, setRestoredSource] = useState<SourcePosition & { key: number }>();
  const [, setHistoryVersion] = useState(0);
  const sequence = useRef(0);
  const restoring = useRef(false);
  function snapshot(): Visit {
    return {
      browsing,
      target: open,
      path: selectedPath,
      focus: reading.focus,
      source: open ? reader.current?.() : undefined,
    };
  }
  function beforeJump() {
    if (restoring.current) return;
    history.current.back.push(snapshot());
    if (history.current.back.length > 100) history.current.back.shift();
    history.current.forward = [];
    setRestoredSource(undefined);
    setHistoryVersion((version) => version + 1);
  }
  function traverse(direction: 'back' | 'forward') {
    const visit = history.current[direction].pop();
    if (!visit) return;
    history.current[direction === 'back' ? 'forward' : 'back'].push(snapshot());
    restoring.current = true;
    setOpen(visit.target);
    setBrowsing(visit.browsing);
    if (visit.target)
      setToolWindow(visit.target.kind === 'local' ? 'local-changes' : 'pull-requests');
    setSelectedPath(visit.source?.path ?? visit.path);
    setReveal(undefined);
    reading.restoreFocus(visit.focus);
    setRestoredSource(visit.source ? { ...visit.source, key: ++sequence.current } : undefined);
    setMaximized(false);
    setHistoryVersion((version) => version + 1);
    restoring.current = false;
  }
  const beforeScopeJump = useRef(beforeJump);
  beforeScopeJump.current = beforeJump;
  useEffect(
    () => reading.observeSelection(() => beforeScopeJump.current()),
    [reading.observeSelection],
  );
  const [layout, setLayout] = usePreference('layout.panels', DEFAULT_LAYOUT, parseLayout);
  const [toolWindow, setToolWindow] = usePreference(
    'layout.toolWindow',
    DEFAULT_TOOL_WINDOW,
    parseToolWindow,
  );
  const [restore, setRestore] = useState<PanelLayout>();
  const [sizes, setSizes] = usePreference('layout.sizes', DEFAULT_SIZES, parseSizes);
  const [maximized, setMaximized] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [panelPriority, setPanelPriority] = useState<PanelId>('sidebar');
  const [contextReview, setContextReview] = useState(false);
  const requestedLayout = {
    sidebar: layout.sidebar,
    review: open?.kind === 'pull-request' ? layout.review : contextReview,
  };
  const fitted = fitPanels(viewportWidth, sizes, requestedLayout, panelPriority);
  const sidebarShown = fitted.layout.sidebar && !maximized;
  const reviewShown = fitted.layout.review || maximized;
  useEffect(() => {
    if (
      !reading.question ||
      open?.kind !== 'pull-request' ||
      reading.question.target !== pullRequestKey(open.ref)
    )
      return;
    setMaximized(false);
    setPanelPriority('review');
    if (!layout.review) setLayout({ ...layout, review: true });
  }, [reading.question, open, layout, setLayout]);
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const shell = useRef<HTMLDivElement>(null);
  const regionFocus = useRef(new Map<string, HTMLElement>());
  function visibleRegions() {
    return ['tree', 'diff', 'ai'].flatMap((id) => {
      const region = shell.current?.querySelector<HTMLElement>(`[data-input-region="${id}"]`);
      return region &&
        !region.closest('[hidden]') &&
        (id !== 'tree' || region.querySelector('[role="tree"]')) &&
        (id !== 'diff' || open)
        ? [{ id, region }]
        : [];
    });
  }
  function focusRegion(id: string, region: HTMLElement) {
    const previous = regionFocus.current.get(id);
    if (previous?.isConnected && !previous.closest('[hidden]')) {
      previous.focus();
      return;
    }
    const side = reader.current?.()?.side ?? 'modified';
    const selectors =
      id === 'tree'
        ? ['[role="treeitem"][aria-selected="true"]', '[role="treeitem"]']
        : id === 'diff'
          ? [`.editor.${side} .native-edit-context`, `.editor.${side} textarea`, 'button']
          : ['textarea', 'button', 'input'];
    const destination = selectors
      .map((selector) => region.querySelector<HTMLElement>(selector))
      .find((element) => element && !element.closest('[hidden]'));
    (destination ?? region).focus();
  }
  function cycleRegion(offset: number) {
    const regions = visibleRegions();
    if (!regions.length) return;
    const active =
      document.activeElement?.closest<HTMLElement>('[data-input-region]')?.dataset.inputRegion;
    const index = regions.findIndex((entry) => entry.id === active);
    const next = regions[(index + offset + regions.length) % regions.length];
    if (next) focusRegion(next.id, next.region);
  }
  useEffect(() => {
    const track = (event: FocusEvent) => {
      const element = event.target;
      if (!(element instanceof HTMLElement)) return;
      const id = element.closest<HTMLElement>('[data-input-region]')?.dataset.inputRegion;
      if (id && !element.closest('[hidden]')) regionFocus.current.set(id, element);
    };
    window.addEventListener('focusin', track);
    return () => window.removeEventListener('focusin', track);
  }, []);
  useEffect(() => {
    if (!document.activeElement?.closest('[hidden]')) return;
    const next =
      visibleRegions().find((entry) => entry.id === (maximized ? 'ai' : 'diff')) ??
      visibleRegions()[0];
    if (next) focusRegion(next.id, next.region);
  });
  const [settings, setSettings] = useState<SettingsSection>();
  const [focusOpenField, setFocusOpenField] = useState(false);
  const pullRequestsShortcut = useShortcutLabel('view.togglePullRequests');
  const localChangesShortcut = useShortcutLabel('view.toggleLocalChanges');
  const reviewShortcut = useShortcutLabel('view.toggleReview');
  function show(target: DiffTarget) {
    beforeJump();
    reading.reset();
    if (
      open?.kind !== 'local' ||
      target.kind !== 'local' ||
      open.repositoryId !== target.repositoryId
    ) {
      setContextReview(false);
    }
    setOpen(target);
    setLastOpened(target);
    setToolWindow(target.kind === 'local' ? 'local-changes' : 'pull-requests');
    setSelectedPath(undefined);
    setReveal(undefined);
  }
  function openPullRequest(ref: PullRequestRef) {
    show({
      kind: 'pull-request',
      ref,
    });
  }
  function openLocalRepository(repository: LocalRepository) {
    show({
      kind: 'local',
      repositoryId: repository.id,
      compare: 'uncommitted',
    });
  }
  function chooseAndOpenLocalRepository() {
    chooseLocalRepository.mutate(undefined, {
      onSuccess: (repository) => {
        if (repository) {
          openLocalRepository(repository);
        }
      },
    });
  }
  function titleOf(target: DiffTarget): string {
    if (target.kind === 'pull-request') {
      return formatPullRequestRef(target.ref);
    }
    const repository = localRepositories.data?.find((item) => item.id === target.repositoryId);
    return repository?.name ?? 'Local repository';
  }
  function backToList() {
    beforeJump();
    reading.reset();
    setContextReview(false);
    setMaximized(false);
    setOpen(undefined);
    setSelectedPath(undefined);
    setReveal(undefined);
  }
  function openLocation(location: CodeLocation) {
    beforeJump();
    if (
      reading.focus &&
      reading.focus.mode !== 'all' &&
      !reading.focus.paths?.includes(location.path)
    )
      reading.restoreFocus({ ...reading.focus, mode: 'all', unitId: undefined });
    setMaximized(false);
    setSelectedPath(location.path);
    setReveal({
      path: location.path,
      line: location.line,
      endLine: location.endLine,
      side: location.side,
      key: Date.now(),
    });
  }
  function selectFile(path: string) {
    if (path === selectedPath && !restoredSource) return;
    beforeJump();
    if (reading.focus && !reading.focus.paths?.includes(path))
      reading.restoreFocus({ ...reading.focus, mode: 'all', unitId: undefined });
    setSelectedPath(path);
    setReveal(undefined);
  }
  function toggle(panel: PanelId) {
    setMaximized(false);
    setPanelPriority(panel);
    if (panel === 'review' && open?.kind !== 'pull-request') setContextReview(!reviewShown);
    else
      setLayout(
        togglePanel(
          {
            ...layout,
            [panel]: fitted.layout[panel],
          },
          panel,
        ),
      );
    setRestore(undefined);
  }
  function toggleWindow(id: ToolWindowId) {
    setMaximized(false);
    setPanelPriority('sidebar');
    setLayout({
      ...layout,
      sidebar: !(sidebarShown && toolWindow === id),
    });
    setToolWindow(id);
    setRestore(undefined);
  }
  function toggleAll() {
    setMaximized(false);
    if (sidebarShown || reviewShown) {
      setRestore(requestedLayout);
      setLayout({
        sidebar: false,
        review: false,
      });
      setContextReview(false);
    } else {
      const next = restore ?? DEFAULT_LAYOUT;
      setLayout(next);
      setContextReview(next.review);
      setRestore(undefined);
    }
  }
  function maxPanelWidth(panel: PanelId) {
    const other = panel === 'sidebar' ? 'review' : 'sidebar';
    const available = viewportWidth - TOOL_BARS_WIDTH - MIN_WORKSPACE_WIDTH - fitted.sizes[other];
    return Math.max(SIZE_LIMITS[panel].min, Math.min(SIZE_LIMITS[panel].max, available));
  }
  function previewSize(panel: PanelId, width: number) {
    shell.current?.style.setProperty(
      `--${panel}-width`,
      `${Math.min(width, maxPanelWidth(panel))}px`,
    );
  }
  function resizeHandle(panel: PanelId, label: string, edge: 'left' | 'right') {
    return (
      <ResizeHandle
        label={label}
        edge={edge}
        width={fitted.sizes[panel]}
        min={SIZE_LIMITS[panel].min}
        max={maxPanelWidth(panel)}
        onPreview={(width) => previewSize(panel, width)}
        onResize={(width) => {
          setPanelPriority(panel);
          setSizes({
            ...sizes,
            [panel]: Math.min(width, maxPanelWidth(panel)),
          });
        }}
        onReset={() =>
          setSizes({
            ...sizes,
            [panel]: DEFAULT_SIZES[panel],
          })
        }
      />
    );
  }
  function goBack() {
    if (open) {
      backToList();
    } else {
      beforeJump();
      setBrowsing(undefined);
    }
  }
  function startOpeningPullRequest() {
    backToList();
    setBrowsing(undefined);
    setPanelPriority('sidebar');
    if (!sidebarShown) {
      setLayout({
        ...layout,
        sidebar: true,
      });
    }
    setToolWindow('pull-requests');
    setFocusOpenField(true);
  }
  useCommand('view.nextRegion', () => cycleRegion(1));
  useCommand('view.previousRegion', () => cycleRegion(-1));
  useCommand('view.togglePullRequests', () => toggleWindow('pull-requests'));
  useCommand('view.toggleLocalChanges', () => toggleWindow('local-changes'));
  useCommand('view.toggleReview', () => toggle('review'));
  useCommand('view.maximizeReview', () => setMaximized(!maximized));
  useCommand('view.restoreReview', () => setMaximized(false), maximized);
  useCommand(
    'navigation.refresh',
    () => {
      if (open?.kind === 'pull-request') {
        void queryClient.invalidateQueries({ queryKey: pullRequestKeys.detail(open.ref) });
      } else if (open?.kind === 'local') {
        void queryClient.invalidateQueries({ queryKey: diffKeys.local(open.repositoryId) });
        void queryClient.invalidateQueries({ queryKey: ['local-history', open.repositoryId] });
      }
    },
    maximized && open !== undefined,
  );
  useCommand(
    'review.viewAll',
    () => {
      if (reading.focus)
        reading.select({ target: reading.focus.target, head: reading.focus.head, mode: 'all' });
    },
    maximized &&
      open?.kind === 'pull-request' &&
      reading.focus?.target === pullRequestKey(open.ref) &&
      reading.focus.mode !== 'all',
  );
  useCommand('view.toggleAllPanels', toggleAll);
  useCommand('pullRequest.open', startOpeningPullRequest);
  useCommand(
    'navigation.backToList',
    goBack,
    open !== undefined || (browsing !== undefined && toolWindow === 'pull-requests'),
  );
  useCommand('navigation.back', () => traverse('back'), history.current.back.length > 0);
  useCommand('navigation.forward', () => traverse('forward'), history.current.forward.length > 0);
  useCommand('local.open', chooseAndOpenLocalRepository);
  useMenuCommand('open-local-repository', chooseAndOpenLocalRepository);
  useMenuCommand('open-settings', () => setSettings('accounts'));
  useMenuCommand('open-keymap', () => setSettings('keymap'));
  return (
    <LocationContext.Provider value={{ beforeJump, reader, restore: restoredSource }}>
      <div
        ref={shell}
        className={styles.app}
        style={
          {
            '--sidebar-width': sidebarShown ? `${fitted.sizes.sidebar}px` : '0px',
            '--review-width': reviewShown ? `${fitted.sizes.review}px` : '0px',
          } as CSSProperties
        }
        data-platform={platform}
        data-sidebar={sidebarShown ? 'visible' : 'hidden'}
        data-review={reviewShown ? 'visible' : 'hidden'}
        data-maximized={maximized ? 'review' : undefined}
      >
        <div className={styles.leftBar}>
          <ToolWindowBar
            side="left"
            label={t('Left tool windows')}
            footer={
              <ToolWindowButton
                label={t('Settings')}
                shortcut={formatStroke('Meta+,', platform)}
                onClick={() => setSettings('accounts')}
              >
                <Settings size={16} />
              </ToolWindowButton>
            }
          >
            <ToolWindowButton
              label={t('Pull requests')}
              shortcut={pullRequestsShortcut}
              pressed={sidebarShown && toolWindow === 'pull-requests'}
              onClick={() => toggleWindow('pull-requests')}
            >
              <GitPullRequest size={16} />
            </ToolWindowButton>
            <ToolWindowButton
              label={t('Local changes')}
              shortcut={localChangesShortcut}
              pressed={sidebarShown && toolWindow === 'local-changes'}
              onClick={() => toggleWindow('local-changes')}
            >
              <FolderGit2 size={16} />
            </ToolWindowButton>
          </ToolWindowBar>
        </div>
        <div
          className={styles.sidebar}
          hidden={!sidebarShown}
          data-input-region="tree"
          tabIndex={-1}
        >
          {resizeHandle('sidebar', 'Resize the sidebar', 'right')}
          <div className={styles.toolWindow} hidden={toolWindow !== 'pull-requests'}>
            {open?.kind === 'pull-request' ? (
              <FilesPanel
                target={open}
                title={titleOf(open)}
                backLabel={browsing ? formatRepositoryRef(browsing) : 'Pull requests'}
                selectedPath={selectedPath}
                onSelectFile={selectFile}
                onBack={backToList}
              />
            ) : browsing ? (
              <RepositoryPullsPanel
                repository={browsing}
                selected={lastOpened?.kind === 'pull-request' ? lastOpened.ref : undefined}
                onSelect={openPullRequest}
                onBack={() => {
                  beforeJump();
                  setBrowsing(undefined);
                }}
              />
            ) : (
              <InboxPanel
                selected={lastOpened?.kind === 'pull-request' ? lastOpened.ref : undefined}
                onSelect={openPullRequest}
                focusOpenField={focusOpenField}
                onOpenFieldFocused={() => setFocusOpenField(false)}
                onManageAccounts={() => setSettings('accounts')}
                onOpenRepository={(repository) => {
                  beforeJump();
                  setBrowsing(repository);
                }}
              />
            )}
          </div>
          <div className={styles.toolWindow} hidden={toolWindow !== 'local-changes'}>
            {open?.kind === 'local' ? (
              <FilesPanel
                target={open}
                title={titleOf(open)}
                backLabel="Local changes"
                details={
                  <LocalPullRequestLink repositoryId={open.repositoryId} onOpen={openPullRequest} />
                }
                selectedPath={selectedPath}
                onSelectFile={selectFile}
                onBack={backToList}
              />
            ) : (
              <LocalChangesPanel
                selectedId={lastOpened?.kind === 'local' ? lastOpened.repositoryId : undefined}
                active={sidebarShown && toolWindow === 'local-changes'}
                onOpen={openLocalRepository}
              />
            )}
          </div>
        </div>
        <main
          className={styles.workspace}
          hidden={maximized}
          data-input-region="diff"
          tabIndex={-1}
        >
          <CommandScope active={!maximized}>
            {open?.kind === 'pull-request' && (
              <PullRequestWorkspace
                key={targetKey(open)}
                target={open.ref}
                reviewVisible={reviewShown}
                selectedPath={selectedPath}
                reveal={reveal}
                onSelectPath={setSelectedPath}
              />
            )}
            {open?.kind === 'local' && (
              <LocalWorkspace
                key={open.repositoryId}
                target={localTargetOf(open)}
                onTargetChange={(target) => show({ kind: 'local', ...target })}
                selectedPath={selectedPath}
                reveal={reveal}
                onSelectPath={setSelectedPath}
              />
            )}
            {!open && (
              <div className={styles.placeholder}>
                <h1>{t('Open changes')}</h1>
                <p className={styles.startDescription}>
                  {t('Open a local folder or a pull request to compare changes file by file.')}
                </p>
                <div className={styles.startActions}>
                  <button type="button" onClick={chooseAndOpenLocalRepository}>
                    {t('Open a local folder…')}
                  </button>
                  <button
                    type="button"
                    onClick={
                      currentAccount ? startOpeningPullRequest : () => setSettings('accounts')
                    }
                  >
                    {currentAccount ? t('Open a pull request…') : t('Connect GitHub…')}
                  </button>
                </div>
                <p className={styles.startHint}>
                  {t('Local changes work without a GitHub account.')}
                </p>
              </div>
            )}
          </CommandScope>
        </main>
        <div className={styles.review} hidden={!reviewShown} data-input-region="ai" tabIndex={-1}>
          {!maximized && resizeHandle('review', 'Resize the AI panel', 'left')}
          {open?.kind === 'local' ? (
            <LocalReviewWorkspace
              key={targetKey(open)}
              target={localTargetOf(open)}
              onOpenLocation={openLocation}
              onConfigureAi={() => setSettings('ai')}
              onConfigurePlan={() => setSettings('review-format')}
              maximized={maximized}
              onToggleMaximize={() => setMaximized(!maximized)}
            />
          ) : (
            <ReviewPanel
              target={open?.kind === 'pull-request' ? open.ref : undefined}
              onOpenLocation={openLocation}
              onConfigureAi={() => setSettings('ai')}
              onConfigurePlan={() => setSettings('review-format')}
              maximized={maximized}
              onToggleMaximize={() => setMaximized(!maximized)}
            />
          )}
        </div>
        <div className={styles.rightBar}>
          <ToolWindowBar side="right" label={t('Right tool windows')}>
            <ToolWindowButton
              label={t('AI overview')}
              shortcut={reviewShortcut}
              pressed={reviewShown}
              onClick={() => toggle('review')}
            >
              <Sparkles size={16} />
            </ToolWindowButton>
          </ToolWindowBar>
        </div>
        <CommandSearch onKeymap={() => setSettings('keymap')} />
        {open && (
          <ChangedFileSearch
            key={targetKey(open)}
            target={open}
            onSelect={(path) => {
              setMaximized(false);
              selectFile(path);
              requestAnimationFrame(() => {
                const region = visibleRegions().find((entry) => entry.id === 'diff');
                if (region) focusRegion(region.id, region.region);
              });
            }}
          />
        )}
        {settings && (
          <SettingsDialog
            section={settings}
            onSectionChange={setSettings}
            onClose={() => setSettings(undefined)}
          />
        )}
      </div>
    </LocationContext.Provider>
  );
}
