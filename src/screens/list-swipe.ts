'use client';

import { type TouchEvent, useRef } from 'react';

/**
 * **Swiping from one list to the next** on a touch screen (DESIGN.md §16.5): left goes to the next list in the order the drawer shows them, right to the
 * previous one, round and round. It is the list screen's own and not a component to use elsewhere; a gesture other screens want belongs in
 * `@sovereignfs/ui`.
 *
 * What a finger is already doing comes first. The page still scrolls up and down (`touch-action: pan-y`, `ListScreen.module.css`), so a drag that sets
 * off up or down is a scroll and stays one, wherever it wanders afterwards. A drag that starts on a control is that control's (a tick, a drag handle, the
 * caret in the add field). A dialog is drawn outside the page but React still sends its events up through it, so a touch that is not inside the page on
 * the screen is not heard. A second finger is a zoom.
 */
export type SwipeDirection = 'left' | 'right';

/** How far sideways a finger has gone, in CSS pixels, when it is let go, for the drag to be a swipe. */
export const SWIPE_DISTANCE = 60;
/** How far a finger moves before the drag is said to be going one way or the other. */
const SLOP = 10;

/** Whether a movement is clearly sideways: half as far again across as up or down. */
const sideways = (dx: number, dy: number): boolean => Math.abs(dx) > Math.abs(dy) * 1.5;

/** The swipe a drag of this much was, if it was one. */
export function swipeOf(dx: number, dy: number): SwipeDirection | null {
  if (Math.abs(dx) < SWIPE_DISTANCE || !sideways(dx, dy)) return null;
  return dx < 0 ? 'left' : 'right';
}

/** The list a swipe goes to, or none when there is no other, or the one shown is not among them (an archived list). */
export function listBeside(
  ids: readonly string[],
  current: string,
  direction: SwipeDirection,
): string | null {
  const at = ids.indexOf(current);
  if (at === -1 || ids.length < 2) return null;
  return ids[(at + (direction === 'left' ? 1 : -1) + ids.length) % ids.length] ?? null;
}

const CONTROLS = 'a, button, input, label, select, textarea, [role="listbox"]';

/**
 * The handlers for the element that is swiped, and the ref of what moves with the finger inside it. The movement is written to the element itself, so that
 * a list is not drawn again for every step of a finger.
 */
export function useListSwipe(onSwipe: (direction: SwipeDirection) => void) {
  const moved = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; across: boolean } | null>(null);
  /** No transform at all at rest: one of any size would hold the page's fixed children to it. */
  const move = (dx: number) => {
    if (moved.current) moved.current.style.transform = dx ? `translateX(${dx}px)` : '';
  };
  const stop = () => {
    drag.current = null;
    move(0);
  };

  return {
    ref: moved,
    handlers: {
      onTouchStart(event: TouchEvent) {
        stop();
        const touch = event.touches[0];
        const target = event.target as Element;
        if (event.touches.length !== 1 || !touch) return;
        if (!event.currentTarget.contains(target) || target.closest(CONTROLS)) return;
        drag.current = { x: touch.clientX, y: touch.clientY, across: false };
      },
      onTouchMove(event: TouchEvent) {
        const from = drag.current;
        const touch = event.touches[0];
        if (!from || !touch) return;
        if (event.touches.length !== 1) return stop();
        const dx = touch.clientX - from.x;
        const dy = touch.clientY - from.y;
        if (!from.across) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
          if (!sideways(dx, dy)) return stop();
          from.across = true;
        }
        move(dx);
      },
      onTouchEnd(event: TouchEvent) {
        const from = drag.current;
        const touch = event.changedTouches[0];
        stop();
        if (!from?.across || !touch) return;
        const direction = swipeOf(touch.clientX - from.x, touch.clientY - from.y);
        if (direction) onSwipe(direction);
      },
      onTouchCancel: stop,
    },
  };
}
