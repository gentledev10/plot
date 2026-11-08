import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTargetDiff } from '../diff/queries';
import type { DiffTarget } from '../diff/target';
import { useT } from '../language/LanguageProvider';
import styles from './CommandSearch.module.css';
import { COMMANDS } from './commands';
import { useCommand, useKeymap, useSuspendShortcuts } from './KeymapProvider';
import { formatStroke } from './keystroke';

interface SearchItem {
  id: string;
  label: string;
  detail?: string;
  run(): void;
}
function SearchDialog({
  title,
  label,
  items,
  onClose,
  footer,
}: {
  title: string;
  label: string;
  items: SearchItem[];
  onClose(): void;
  footer?: ReactNode;
}) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef(document.activeElement);
  const committed = useRef(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const id = useId();
  const matches = items.filter((item) =>
    item.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const index = Math.min(cursor, Math.max(0, matches.length - 1));
  const composing = useRef(false);
  useSuspendShortcuts();
  useEffect(() => {
    document.getElementById(`${id}-${index}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [id, index]);
  useEffect(() => {
    dialog.current?.showModal();
    input.current?.focus();
    return () => {
      if (committed.current) return;
      const element = previous.current;
      if (element instanceof HTMLElement && element.isConnected && !element.closest('[hidden]'))
        element.focus();
    };
  }, []);
  function choose(item: SearchItem | undefined) {
    if (!item || !items.some((candidate) => candidate.id === item.id)) return;
    committed.current = true;
    dialog.current?.close();
    const element = previous.current;
    if (element instanceof HTMLElement && element.isConnected && !element.closest('[hidden]'))
      element.focus();
    onClose();
    item.run();
  }
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!composing.current) onClose();
      }}
    >
      <h2>{title}</h2>
      <input
        ref={input}
        role="combobox"
        aria-label={label}
        aria-controls={id}
        aria-expanded="true"
        aria-autocomplete="list"
        aria-activedescendant={matches.length ? `${id}-${index}` : undefined}
        value={query}
        autoComplete="off"
        spellCheck={false}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || composing.current) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setCursor(
              Math.max(
                0,
                Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)),
              ),
            );
          } else if (event.key === 'Enter') {
            event.preventDefault();
            choose(matches[index]);
          }
        }}
      />
      <div id={id} role="listbox" aria-label={title} className={styles.results}>
        {matches.map((item, i) => (
          <button
            type="button"
            tabIndex={-1}
            key={item.id}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === index}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(item)}
            onMouseMove={() => setCursor(i)}
          >
            <span>{item.label}</span>
            <kbd>{item.detail}</kbd>
          </button>
        ))}
        {!matches.length && <p>{t('No matches')}</p>}
      </div>
      {footer}
      <button type="button" onClick={onClose}>
        {t('Cancel')}
      </button>
    </dialog>
  );
}

export function CommandSearch({ onKeymap }: { onKeymap(): void }) {
  const t = useT();
  const keymap = useKeymap();
  const [open, setOpen] = useState(false);
  useCommand('navigation.commands', () => setOpen(true));
  if (!open) return null;
  const items = COMMANDS.filter(
    (command) => command.id !== 'navigation.commands' && keymap.available(command.id),
  ).map((command) => ({
    id: command.id,
    label: t(command.title),
    detail: keymap.bindings[command.id]
      .map((stroke) => formatStroke(stroke, keymap.platform))
      .join(' / '),
    run: () => {
      keymap.execute(command.id);
    },
  }));
  return (
    <SearchDialog
      title={t('Commands')}
      label={t('Search commands')}
      items={items}
      onClose={() => setOpen(false)}
      footer={
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onKeymap();
          }}
        >
          {t('Keyboard shortcuts')}
        </button>
      }
    />
  );
}

export function ChangedFileSearch({
  target,
  onSelect,
}: {
  target: DiffTarget;
  onSelect(path: string): void;
}) {
  const t = useT();
  const diff = useTargetDiff(target);
  const [open, setOpen] = useState(false);
  useCommand('navigation.files', () => setOpen(true), !!diff.data?.files.length && !diff.isError);
  if (!open) return null;
  return (
    <SearchDialog
      title={t('Changed files')}
      label={t('Search changed files')}
      onClose={() => setOpen(false)}
      items={(diff.data?.files ?? []).map((file) => ({
        id: file.path,
        label: file.path,
        run: () => onSelect(file.path),
      }))}
    />
  );
}
