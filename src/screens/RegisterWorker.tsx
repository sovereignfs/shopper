'use client';

import { useEffect } from 'react';
import { takeOverWaiting } from '../local/update';

/**
 * Registers the service worker (DESIGN.md §16.11), once the page has loaded so that it does not compete with it. A development server's worker keeps nothing
 * and removes itself (`inertWorkerSource`), which is how this needs no ask of the environment. Failing to register is not an error to a person; the app works
 * without. A new version that was waiting is taken now, as the page opens (`src/local/update.ts`).
 */
export function RegisterWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) =>
        takeOverWaiting(registration, navigator.serviceWorker, () => window.location.reload()),
      )
      .catch(() => undefined);
  }, []);
  return null;
}
