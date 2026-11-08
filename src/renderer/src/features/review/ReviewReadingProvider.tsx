import type { ReviewCodeSelection } from '@shared/review-unit';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

export interface ReadingFocus {
  target: string;
  head: string;
  mode: 'unit' | 'all' | 'remaining';
  unitId?: string;
  paths?: string[];
}
interface QuestionContext {
  target: string;
  head: string;
  unitId?: string;
  selection?: ReviewCodeSelection;
}
const Context = createContext<{
  focus?: ReadingFocus;
  question?: QuestionContext;
  select(focus: ReadingFocus): void;
  ask(context: QuestionContext | undefined): void;
  reset(): void;
  restoreFocus(focus: ReadingFocus | undefined): void;
  observeSelection(listener: () => void): () => void;
}>({
  select: () => {},
  ask: () => {},
  reset: () => {},
  restoreFocus: () => {},
  observeSelection: () => () => {},
});

export function ReviewReadingProvider({ children }: { children: ReactNode }) {
  const [focus, restoreFocus] = useState<ReadingFocus>();
  const listeners = useRef(new Set<() => void>());
  const observeSelection = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);
  const select = useCallback((next: ReadingFocus) => {
    for (const listener of listeners.current) listener();
    restoreFocus(next);
  }, []);
  const [question, ask] = useState<QuestionContext>();
  const reset = useCallback(() => {
    restoreFocus(undefined);
    ask(undefined);
  }, []);
  const value = useMemo(
    () => ({ focus, question, select, ask, reset, restoreFocus, observeSelection }),
    [focus, question, reset, select, observeSelection],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const useReviewReading = () => useContext(Context);
