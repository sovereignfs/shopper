'use client';

import { useCallback, useState } from 'react';

/**
 * A hook that detects horizontal swipe gestures on a touch device.
 * 
 * **DESIGN.md §16.11**: on mobile, navigation should be efficient. This hook provides
 * swipe detection for navigating between lists, similar to Tusk's workspace swiping.
 * 
 * The hook returns the horizontal drag distance, allowing for visual feedback during
 * the swipe (like a carousel).
 */
export function useSwipe(onSwipeEnd?: (direction: 'left' | 'right' | 'none') => void) {
  const [dragStart, setDragStart] = useState<number | null>(null);
  const [currentX, setCurrentX] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const onTouchStart = useCallback((event: React.TouchEvent) => {
    const touch = event.touches[0];
    if (touch) {
      setDragStart(touch.clientX);
      setCurrentX(0);
      setIsDragging(true);
    }
  }, []);

  const onTouchMove = useCallback(
    (event: React.TouchEvent) => {
      if (dragStart === null) return;
      
      const touch = event.touches[0];
      if (touch) {
        const currentX = touch.clientX;
        const deltaX = currentX - dragStart;
        setCurrentX(deltaX);
      }
    },
    [dragStart]
  );

  const onTouchEnd = useCallback(
    (event: React.TouchEvent) => {
      if (dragStart === null) return;
      
      const touch = event.changedTouches[0];
      if (touch) {
        const endX = touch.clientX;
        const deltaX = endX - dragStart;
        const threshold = 50; // Minimum swipe distance in pixels
        
        setIsDragging(false);
        setDragStart(null);
        setCurrentX(0);

        if (Math.abs(deltaX) >= threshold) {
          const direction = deltaX > 0 ? 'right' : 'left';
          onSwipeEnd?.(direction);
        } else {
          onSwipeEnd?.('none');
        }
      }
    },
    [dragStart, onSwipeEnd]
  );

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    isDragging,
    deltaX: currentX,
  };
}
