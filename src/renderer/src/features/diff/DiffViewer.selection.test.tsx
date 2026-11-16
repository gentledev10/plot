import { act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderWithApi } from '../../../test/render';
import { DiffViewer } from './DiffViewer';

const native = vi.hoisted(() => {
  const disposal = () => ({ dispose() {} });
  function source() {
    let listener: (event: { source: string; selection: (typeof ranges)[number] }) => void =
      () => {};
    const ranges = [
      { startLineNumber: 2, startColumn: 1, endLineNumber: 5, endColumn: 1 },
      { startLineNumber: 9, startColumn: 1, endLineNumber: 10, endColumn: 4 },
    ];
    return {
      getSelections: vi.fn(() => ranges),
      emit(source: string) {
        listener({ source, selection: ranges[0] as (typeof ranges)[number] });
      },
      onDidChangeCursorSelection(callback: typeof listener) {
        listener = callback;
        return disposal();
      },
      onDidChangeCursorPosition: disposal,
      onDidFocusEditorText: disposal,
      createDecorationsCollection: () => ({ set() {} }),
      getModel: () => ({ getLineCount: () => 20 }),
      setSelection() {},
      revealLinesInCenter() {},
      focus() {},
    };
  }
  const original = source();
  const modified = source();
  return {
    original,
    modified,
    editor: {
      getOriginalEditor: () => original,
      getModifiedEditor: () => modified,
      onDidUpdateDiff: disposal,
      getModel: () => null,
      setModel() {},
      updateOptions() {},
      dispose() {},
    },
  };
});
vi.mock('./monaco', () => ({
  monaco: {
    editor: {
      createDiffEditor: () => native.editor,
      createModel: () => ({ dispose() {} }),
      defineTheme() {},
      setTheme() {},
      remeasureFonts() {},
    },
    languages: { getLanguages: () => [] },
  },
}));
it('reports every native range separately while preserving the primary AI selection and clears human selections on API navigation', () => {
  const human = vi.fn();
  const ai = vi.fn();
  renderWithApi(
    <DiffViewer
      path="renamed.ts"
      original="before"
      modified="after"
      settings={{ sideBySide: true, ignoreWhitespace: false, collapseUnchanged: false }}
      onCodeSelections={human}
      onCodeSelection={ai}
    />,
  );
  act(() => native.original.emit('keyboard'));
  expect(native.original.getSelections).toHaveBeenCalledOnce();
  expect(human).toHaveBeenLastCalledWith([
    { path: 'renamed.ts', side: 'original', startLine: 2, endLine: 4 },
    { path: 'renamed.ts', side: 'original', startLine: 9, endLine: 10 },
  ]);
  expect(ai).toHaveBeenLastCalledWith({
    path: 'renamed.ts',
    side: 'original',
    startLine: 2,
    endLine: 4,
  });
  act(() => native.modified.emit('mouse'));
  expect(human).toHaveBeenLastCalledWith([
    { path: 'renamed.ts', side: 'modified', startLine: 2, endLine: 4 },
    { path: 'renamed.ts', side: 'modified', startLine: 9, endLine: 10 },
  ]);
  const previousAiCalls = ai.mock.calls.length;
  act(() => native.modified.emit('api'));
  expect(human).toHaveBeenLastCalledWith([]);
  expect(ai).toHaveBeenCalledTimes(previousAiCalls);
});
