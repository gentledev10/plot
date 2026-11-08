import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { usePreference } from '../../lib/preferences';
import type { CommandId } from './commands';
import {
  type Bindings,
  commandsByStroke,
  type KeymapOverrides,
  parseOverrides,
  resolveBindings,
} from './keymap';
import { formatStroke, isTypingTarget, strokeFromEvent } from './keystroke';

type Handler = () => void;

const TYPING_SAFE_COMMANDS = new Set<CommandId>([
  'view.togglePullRequests',
  'view.toggleLocalChanges',
  'view.toggleReview',
  'view.maximizeReview',
  'view.restoreReview',
  'view.toggleAllPanels',
  'view.nextRegion',
  'view.previousRegion',
  'navigation.back',
  'navigation.forward',
  'navigation.commands',
  'navigation.files',
]);

function allowsTyping(id: CommandId): boolean {
  return TYPING_SAFE_COMMANDS.has(id);
}

interface KeymapContextValue {
  platform: string;
  bindings: Bindings;
  overrides: KeymapOverrides;
  setOverrides(overrides: KeymapOverrides): void;
  register(id: CommandId, handler: Handler): () => void;
  suspend(): () => void;
  execute(id: CommandId): boolean;
  available(id: CommandId): boolean;
  subscribe(listener: () => void): () => void;
  version(): number;
}

const KeymapContext = createContext<KeymapContextValue | null>(null);
const ScopeContext = createContext(true);
export function CommandScope({ active, children }: { active: boolean; children: ReactNode }) {
  const parent = useContext(ScopeContext);
  return <ScopeContext.Provider value={parent && active}>{children}</ScopeContext.Provider>;
}

function useKeymapContext(): KeymapContextValue {
  const context = useContext(KeymapContext);
  if (!context) {
    throw new Error('Keymap hooks must be used inside <KeymapProvider>');
  }
  return context;
}

interface KeymapProviderProps {
  platform: string;
  children: ReactNode;
}

export function KeymapProvider({ platform, children }: KeymapProviderProps) {
  const [overrides, setOverrides] = usePreference<KeymapOverrides>('keymap', {}, parseOverrides);
  const bindings = useMemo(() => resolveBindings(overrides), [overrides]);
  const lookup = useRef(commandsByStroke(bindings));
  const handlers = useRef(new Map<CommandId, Handler[]>());
  const suspensions = useRef(0);
  const revision = useRef(0);
  const subscribers = useRef(new Set<() => void>());
  const changed = useCallback(() => {
    revision.current++;
    for (const listener of subscribers.current) listener();
  }, []);
  const version = useCallback(() => revision.current, []);
  const subscribe = useCallback((listener: () => void) => {
    subscribers.current.add(listener);
    return () => {
      subscribers.current.delete(listener);
    };
  }, []);
  const available = useCallback((id: CommandId) => !!handlers.current.get(id)?.length, []);
  const execute = useCallback((id: CommandId) => {
    const handler = handlers.current.get(id)?.at(-1);
    if (!handler) return false;
    handler();
    return true;
  }, []);

  useEffect(() => {
    lookup.current = commandsByStroke(bindings);
  }, [bindings]);

  useEffect(() => {
    let composing = false;
    const compositionStart = () => {
      composing = true;
    };
    const compositionEnd = () => {
      composing = false;
    };
    function onKeyDown(event: KeyboardEvent) {
      if (suspensions.current > 0 || event.isComposing || composing) {
        return;
      }
      const stroke = strokeFromEvent(event);
      const id =
        event.key === 'BrowserBack'
          ? 'navigation.back'
          : event.key === 'BrowserForward'
            ? 'navigation.forward'
            : stroke === undefined
              ? undefined
              : lookup.current.get(stroke);
      if (event.key === 'Escape') return;
      if (isTypingTarget(event.target) && (!id || !allowsTyping(id))) return;
      const handler = id === undefined ? undefined : handlers.current.get(id)?.at(-1);
      if (!handler && id !== 'navigation.back' && id !== 'navigation.forward') return;
      event.preventDefault();
      event.stopPropagation();
      if (id) execute(id);
    }
    function onEscape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        composing ||
        suspensions.current
      )
        return;
      if (
        [
          ...document.querySelectorAll<HTMLElement>(
            'dialog[open], [popover]:popover-open, .monaco-editor .find-widget.visible, .monaco-editor .quick-input-widget:not([style*="display: none"]), .monaco-editor .context-view:not(:empty)',
          ),
        ].some((element) => !element.closest('[hidden]') && element.getClientRects().length > 0)
      )
        return;
      const id = lookup.current.get(strokeFromEvent(event) ?? '');
      const handler = id && handlers.current.get(id)?.at(-1);
      if (!handler) return;
      event.preventDefault();
      event.stopPropagation();
      if (id) execute(id);
    }
    // Dispatch on down only. Up/auxclick are consumed, never dispatched: no
    // timer window can swallow a subsequent legitimate rapid press.
    function onMouse(event: MouseEvent) {
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type !== 'mousedown' || suspensions.current || composing) return;
      execute(event.button === 3 ? 'navigation.back' : 'navigation.forward');
    }
    window.addEventListener('compositionstart', compositionStart, true);
    window.addEventListener('compositionend', compositionEnd, true);
    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('keydown', onEscape);
    for (const type of ['mousedown', 'mouseup', 'auxclick'])
      window.addEventListener(type, onMouse as EventListener, true);
    return () => {
      window.removeEventListener('compositionstart', compositionStart, true);
      window.removeEventListener('compositionend', compositionEnd, true);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('keydown', onEscape);
      for (const type of ['mousedown', 'mouseup', 'auxclick'])
        window.removeEventListener(type, onMouse as EventListener, true);
    };
  }, [execute]);

  const register = useCallback(
    (id: CommandId, handler: Handler) => {
      const stack = handlers.current.get(id) ?? [];
      handlers.current.set(id, [...stack, handler]);
      changed();
      return () => {
        const current = handlers.current.get(id) ?? [];
        handlers.current.set(
          id,
          current.filter((candidate) => candidate !== handler),
        );
        changed();
      };
    },
    [changed],
  );

  const suspend = useCallback(() => {
    suspensions.current += 1;
    return () => {
      suspensions.current -= 1;
    };
  }, []);

  const value = useMemo(
    () => ({
      platform,
      bindings,
      overrides,
      setOverrides,
      register,
      suspend,
      available,
      execute,
      subscribe,
      version,
    }),
    [
      platform,
      bindings,
      overrides,
      setOverrides,
      register,
      suspend,
      available,
      execute,
      subscribe,
      version,
    ],
  );
  return <KeymapContext.Provider value={value}>{children}</KeymapContext.Provider>;
}

export function useCommand(id: CommandId, handler: Handler, enabled = true): void {
  const { register } = useKeymapContext();
  const active = useContext(ScopeContext);
  const latest = useRef(handler);
  latest.current = handler;

  useLayoutEffect(() => {
    if (!enabled || !active) {
      return;
    }
    return register(id, () => latest.current());
  }, [register, id, enabled, active]);
}

export function useSuspendShortcuts(): void {
  const { suspend } = useKeymapContext();
  useLayoutEffect(() => suspend(), [suspend]);
}

export function useKeymap() {
  const context = useKeymapContext();
  useSyncExternalStore(context.subscribe, context.version);
  return context;
}

export function useShortcutLabel(id: CommandId): string | undefined {
  const { bindings, platform } = useKeymapContext();
  const stroke = bindings[id][0];
  return stroke === undefined ? undefined : formatStroke(stroke, platform);
}

export function withShortcut(label: string, shortcut: string | undefined): string {
  return shortcut ? `${label} (${shortcut})` : label;
}
