'use client';

import { useEffect, useState } from 'react';
import { settingsOver } from '../local/navigation';
import { ScreenAt } from './ScreenAt';

/**
 * What is behind Settings when it is a page of its own: the screen it was opened from, which the shell remembered (`src/local/navigation.tsx`), or Home for
 * a link or a reload.
 */
export function UnderSettings() {
  const [over, setOver] = useState<URL | undefined>(undefined);
  useEffect(() => {
    setOver(new URL(settingsOver() ?? '/', window.location.origin));
  }, []);
  if (!over) return null;
  return <ScreenAt pathname={over.pathname} params={over.searchParams} />;
}
