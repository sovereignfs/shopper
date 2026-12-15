'use client';

import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@sovereignfs/ui';
import styles from './Undo.module.css';

/**
 * **A tick, an untick and _Clear bought_ offer Undo** (DESIGN.md §12.7), for five seconds: undo is a new mutation that reverses the old, so it works
 * offline and syncs like any other. The design system's toast has no action to press, so this is the small bar that has one (a gap to raise in
 * `sovereign`). One at a time: a second change takes the place of the first, whose Undo is gone, which is what a person who has just ticked something
 * else expects, and what keeps the bar from becoming a stack.
 */
interface Offer {
  message: string;
  undo: () => void | Promise<void>;
}

const Context = createContext<((message: string, undo: Offer['undo']) => void) | null>(null);
/** Says how tall a bar fixed to the bottom of the screen is, which the Undo bar must float above (shopping mode's _Finish shopping_). */
const ClearanceContext = createContext<((px: number) => void) | null>(null);

export const UNDO_MS = 5000;

export function useUndo(): (message: string, undo: Offer['undo']) => void {
  const offer = useContext(Context);
  if (!offer) throw new Error('useUndo is used inside an UndoProvider');
  return offer;
}

/**
 * **Keeps the Undo bar clear of a bar of the screen's own at the bottom** (shopping mode's _Finish shopping_), which would otherwise be covered on a
 * phone: the bar floats above `ref`'s height while the screen is shown.
 */
export function useUndoClearance(ref: RefObject<HTMLElement | null>): void {
  const setClearance = useContext(ClearanceContext);
  useEffect(() => {
    const element = ref.current;
    if (!setClearance || !element) return;
    const measure = () => setClearance(element.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      setClearance(0);
    };
  }, [ref, setClearance]);
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<(Offer & { id: number }) | null>(null);
  const [clearance, setClearance] = useState(0);
  const counter = useRef(0);

  const offer = useCallback((message: string, undo: Offer['undo']) => {
    setCurrent({ message, undo, id: ++counter.current });
  }, []);

  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => setCurrent(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [current]);

  const value = useMemo(() => offer, [offer]);
  return (
    <Context.Provider value={value}>
      <ClearanceContext.Provider value={setClearance}>{children}</ClearanceContext.Provider>
      {current
        ? // Drawn inside the shell, where the phone's footer publishes its height, so that the bar floats above the footer and not under it.
          createPortal(
            <div
              className={styles.bar}
              role="status"
              aria-live="polite"
              style={{ '--undo-clearance': `${clearance}px` } as CSSProperties}
            >
              <span>{current.message}</span>
              <Button
                variant="secondary"
                onClick={() => {
                  const { undo } = current;
                  setCurrent(null);
                  void undo();
                }}
              >
                Undo
              </Button>
            </div>,
            document.getElementById('sv-app-shell') ?? document.body,
          )
        : null}
    </Context.Provider>
  );
}
