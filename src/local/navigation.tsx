'use client';

import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';
import { readIdentity } from '../identity';
import { answersOffline } from '../sw/shared';

/**
 * **Moving between the signed-in screens without asking the server** (DESIGN.md §16.11). The screens read the device, so an address among them needs
 * nothing but to be written to the history, which Next follows (`usePathname`, `useSearchParams`) with no request. Next's own router would fetch the page
 * from the server each time, which on a connection that answers nothing leaves a tap doing nothing.
 *
 * In the shell every such address is chosen by the history. In a page the server rendered, the screen is the server's choice, so another screen is a new
 * document, which the worker answers with the shell at once. Without a worker in charge, Next's router is used as ever.
 */
export type Way = 'history' | 'document' | 'router';

export function wayTo(
  to: { pathname: string },
  from: { pathname: string },
  at: { shell: boolean; workerAnswers: boolean },
): Way {
  // The same screen with another query (a dialog over it, a view of it): it reads the query itself. Shopping mode's page is the one that is given it.
  if (to.pathname === from.pathname && (at.shell || to.pathname !== '/shop')) return 'history';
  if (at.shell) return answersOffline(to.pathname) ? 'history' : 'document';
  return at.workerAnswers && answersOffline(to.pathname) ? 'document' : 'router';
}

const SETTINGS_OVER_KEY = 'shopper.settings-over';
let over: string | null | undefined;

/**
 * Where Settings was opened from, for the page it loads to show underneath, and to go back to (`UnderSettings`, `SettingsHost`). Taken once by the document
 * that was loaded for it, so that a later link to Settings is over Home.
 */
export function settingsOver(): string | null {
  if (over === undefined) {
    over = sessionStorage.getItem(SETTINGS_OVER_KEY);
    sessionStorage.removeItem(SETTINGS_OVER_KEY);
  }
  return over;
}

const InShell = createContext(false);

const workerAnswers = () => !!navigator.serviceWorker?.controller && readIdentity() !== null;

/** Goes to `to` by history or as a document, and says that it did; `false` leaves it to Next's router. */
function go(to: string, shell: boolean, replace: boolean): boolean {
  const from = window.location;
  const url = new URL(to, from.href);
  if (url.origin !== from.origin) return false;
  const way = wayTo(url, from, { shell, workerAnswers: workerAnswers() });
  if (way === 'router') return false;
  if (way === 'document') {
    if (url.pathname.startsWith('/settings') && answersOffline(from.pathname))
      sessionStorage.setItem(SETTINGS_OVER_KEY, `${from.pathname}${from.search}`);
    window.location[replace ? 'replace' : 'assign'](url.href);
    return true;
  }
  const another = url.pathname !== from.pathname;
  window.history[replace ? 'replaceState' : 'pushState'](null, '', url.href);
  // Another screen starts at its top, as a page does.
  if (another) {
    window.scrollTo(0, 0);
    document.querySelector('main')?.scrollTo(0, 0);
  }
  return true;
}

/** `router.push`, `replace` and `back`, asking the server for nothing where the screen is the device's. */
export function useGo() {
  const router = useRouter();
  const shell = useContext(InShell);
  return useMemo(
    () => ({
      push: (to: string) => {
        if (!go(to, shell, false)) router.push(to);
      },
      replace: (to: string) => {
        if (!go(to, shell, true)) router.replace(to);
      },
      back: () => router.back(),
    }),
    [router, shell],
  );
}

/** The same for every link inside: a plain click on one is taken before Next's `Link` acts on it (it does nothing once the click is prevented). */
export function LocalNavigation({
  shell = false,
  children,
}: {
  shell?: boolean;
  children: ReactNode;
}) {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download')) return;
      if (link.target && link.target !== '_self') return;
      // A link to a place in this page is the browser's.
      if (link.getAttribute('href')?.startsWith('#')) return;
      if (go(link.href, shell, false)) event.preventDefault();
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, [shell]);
  return <InShell value={shell}>{children}</InShell>;
}
