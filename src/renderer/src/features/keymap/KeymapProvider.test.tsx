import { fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { writePreference } from '../../lib/preferences';
import type { CommandId } from './commands';
import { KeymapProvider, useCommand, useSuspendShortcuts } from './KeymapProvider';

function Handler({ id, run, enabled = true }: { id: CommandId; run(): void; enabled?: boolean }) {
  useCommand(id, run, enabled);
  return null;
}

function Suspender() {
  useSuspendShortcuts();
  return null;
}

const pressF7 = (target: Element = document.body) => fireEvent.keyDown(target, { key: 'F7' });

function AfterDismissal({ dismissed }: { dismissed: boolean }) {
  useLayoutEffect(() => {
    if (dismissed)
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'F7', bubbles: true, cancelable: true }),
      );
  }, [dismissed]);
  return null;
}

describe('KeymapProvider', () => {
  it('removes disabled workspace commands before layout can receive another input', () => {
    const run = vi.fn();
    const { rerender } = render(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} />
        <AfterDismissal dismissed={false} />
      </KeymapProvider>,
    );
    rerender(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} enabled={false} />
        <AfterDismissal dismissed />
      </KeymapProvider>,
    );
    expect(run).not.toHaveBeenCalled();
  });
  it('releases modal ownership synchronously when its owner unmounts', () => {
    const run = vi.fn();
    const { rerender } = render(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} />
        <Suspender />
        <AfterDismissal dismissed={false} />
      </KeymapProvider>,
    );
    rerender(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} />
        <AfterDismissal dismissed />
      </KeymapProvider>,
    );
    expect(run).toHaveBeenCalledOnce();
  });
  it('consumes document navigation defaults even at an empty application history boundary', () => {
    render(<KeymapProvider platform="darwin">{null}</KeymapProvider>);
    expect(fireEvent.keyDown(document.body, { key: 'BrowserBack' })).toBe(false);
    expect(fireEvent.keyDown(document.body, { key: '[', code: 'BracketLeft', metaKey: true })).toBe(
      false,
    );
  });
  it('dispatches side buttons once per press through the same navigation action', () => {
    const back = vi.fn();
    const forward = vi.fn();
    render(
      <KeymapProvider platform="darwin">
        <Handler id="navigation.back" run={back} />
        <Handler id="navigation.forward" run={forward} />
      </KeymapProvider>,
    );
    for (let i = 0; i < 2; i++) {
      fireEvent.mouseDown(document.body, { button: 3 });
      fireEvent.mouseUp(document.body, { button: 3 });
      fireEvent(
        document.body,
        new MouseEvent('auxclick', { button: 3, bubbles: true, cancelable: true }),
      );
    }
    expect(back).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document.body, { key: 'BrowserForward' });
    expect(forward).toHaveBeenCalledOnce();
  });

  it('allows safe view commands in inputs but leaves composition and ordinary editing alone', () => {
    const restore = vi.fn();
    const toggle = vi.fn();
    render(
      <KeymapProvider platform="darwin">
        <Handler id="view.restoreReview" run={restore} />
        <Handler id="view.toggleReview" run={toggle} />
        <textarea aria-label="draft" />
      </KeymapProvider>,
    );
    const field = screen.getByLabelText('draft');
    fireEvent.keyDown(field, { key: '2', code: 'Digit2', metaKey: true });
    expect(toggle).toHaveBeenCalledOnce();
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    expect(restore).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(restore).toHaveBeenCalledOnce();
  });
  it('runs the command bound to a key and keeps the key from the page', () => {
    const run = vi.fn();
    const later = vi.fn();
    render(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} />
      </KeymapProvider>,
    );
    document.body.addEventListener('keydown', later);

    pressF7();

    expect(run).toHaveBeenCalledOnce();
    expect(later).not.toHaveBeenCalled();
    document.body.removeEventListener('keydown', later);
  });

  it('lets keys through when no handler is mounted for their command', () => {
    const later = vi.fn();
    render(<KeymapProvider platform="darwin">{null}</KeymapProvider>);
    document.body.addEventListener('keydown', later);

    pressF7();

    expect(later).toHaveBeenCalledOnce();
    document.body.removeEventListener('keydown', later);
  });

  it('gives the key to the handler mounted last', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    const { rerender } = render(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={outer} />
        <Handler id="diff.nextDifference" run={inner} />
      </KeymapProvider>,
    );

    pressF7();
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();

    rerender(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={outer} />
      </KeymapProvider>,
    );
    pressF7();
    expect(outer).toHaveBeenCalledOnce();
  });

  it('skips disabled handlers', () => {
    const run = vi.fn();
    render(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} enabled={false} />
      </KeymapProvider>,
    );
    pressF7();
    expect(run).not.toHaveBeenCalled();
  });

  it('leaves keys alone while the user types or a dialog is open', () => {
    const run = vi.fn();
    const { rerender } = render(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} />
        <input aria-label="url" />
      </KeymapProvider>,
    );
    pressF7(screen.getByLabelText('url'));
    expect(run).not.toHaveBeenCalled();

    rerender(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} />
        <Suspender />
      </KeymapProvider>,
    );
    pressF7();
    expect(run).not.toHaveBeenCalled();
  });

  it('reads customized shortcuts from the preferences', () => {
    writePreference('keymap', { 'diff.nextDifference': ['Meta+J'] });
    const run = vi.fn();
    render(
      <KeymapProvider platform="darwin">
        <Handler id="diff.nextDifference" run={run} />
      </KeymapProvider>,
    );

    pressF7();
    expect(run).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true });
    expect(run).toHaveBeenCalledOnce();
  });
});
