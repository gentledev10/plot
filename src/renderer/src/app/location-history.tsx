import type { editor } from 'monaco-editor';
import { createContext, useContext } from 'react';

export interface SourcePosition {
  path: string;
  comparison: string;
  view?: editor.IDiffEditorViewState | null;
  side?: 'original' | 'modified';
  focused?: boolean;
  related?: {
    scopeKey?: string;
    line: number;
    endLine: number;
    side: 'original' | 'modified';
  };
}

export interface LocationBridge {
  beforeJump(): void;
  reader: { current: (() => SourcePosition | undefined) | undefined };
  restore?: SourcePosition & { key: number };
}

const fallback: LocationBridge = { beforeJump: () => {}, reader: { current: undefined } };
export const LocationContext = createContext<LocationBridge>(fallback);
export const useLocationBridge = () => useContext(LocationContext);
