'use client';

import type { ReactNode } from 'react';
import { useSwipe } from './useSwipe';
import styles from './SwipeableList.module.css';

/**
 * A container that supports horizontal swipe gestures to navigate between lists.
 * 
 * **DESIGN.md §16.11**: on mobile, navigation should be efficient. This component
 * wraps list content and allows swiping left/right to navigate between lists,
 * similar to Tusk's workspace swiping but for individual lists.
 * 
 * When swiped, it calls the onSwipe callback with the direction, allowing the
 * parent component to handle navigation.
 */
export function SwipeableList({
  children,
  onSwipe,
}: {
  children: ReactNode;
  onSwipe: (direction: 'left' | 'right' | 'none') => void;
}) {
  const { onTouchStart, onTouchMove, onTouchEnd, isDragging, deltaX } = useSwipe(onSwipe);

  // Apply transform based on drag position for visual feedback
  const transformStyle = isDragging
    ? { transform: `translateX(${deltaX}px)` }
    : { transform: 'translateX(0px)' };

  return (
    <div
      className={styles.container}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      style={transformStyle}
    >
      {children}
    </div>
  );
}
