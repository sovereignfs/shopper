import { serviceWorkerSource } from '@sovereignfs/pwa';
import { SHELL_ADDRESSES, SIGNED_IN_CACHE, SIGNED_IN_PATH, SYNC_MESSAGE, SYNC_TAG } from './shared';

export { SYNC_MESSAGE, SYNC_TAG };

/**
 * The service worker (DESIGN.md §16.11), as the text served at `/sw.js`: **`@sovereignfs/pwa`'s**, the one every app of the suite runs (task 17.2). It is
 * a string and not a module because a worker is its own script, with no bundler between it and the browser, so that a test evaluates the very text that
 * is served.
 *
 * **What it keeps, and nothing else** (the package's allow-list): the build's own files under `/_next/static/`, the icons and the manifest, and **the one
 * shell page, `/shell`**, which holds nothing of a person. Only plain answers of this origin with no query, no `Authorization` and no cookie. Every API
 * answer, every list and every page with a person's data goes to the network and is never stored: **no data is ever in a cache**, it is in IndexedDB,
 * named for the account and deleted at sign-out.
 *
 * **Once someone is signed in on the device, the signed-in addresses are answered with the kept shell at once, the network not asked** (`shellFirst`):
 * not for the page, not for who is signed in. A connection that answers nothing, or an instance down behind its reverse proxy, costs only the sync,
 * which is what finds that a session has ended. **Any other navigation that fails,** or a signed-in one before anyone is signed in, is answered with the
 * same shell, which carries the policy and the nonce it was sent with. The shell chooses the screen from the address and says that anything else needs
 * a connection (`answersOffline`, `OfflineApp`). Without a kept shell, the package's own page says so.
 *
 * **A new version** waits until a page asks it to take over, which `RegisterWorker` does as a page opens and at no other time, so what is in flight and
 * the outbox are not disturbed.
 *
 * **Background Sync** (DESIGN.md §12.3), the package's: where the browser has it, it wakes the worker when a connection is back after a write made without
 * one, and the worker tells the pages that are open to sync, which they do through their own loop. A worker has none of the working copy's code, so with
 * every page closed the changes wait for the next time Shopper is opened.
 */
export const CACHE_PREFIX = 'shopper-shell-';

/** The worker of a production build, for `version` (Next's build id), keeping `files` (the build's static files) at install. */
export function workerSource(
  version: string,
  files: readonly string[] = [],
  /** Whether Shopper sends pushes (RFC 0002): only then does the worker show them. A push says what happened and who did it, never a name. */
  push = false,
): string {
  return (
    shellFirst(CACHE_PREFIX + version) +
    serviceWorkerSource({
      version,
      cachePrefix: CACHE_PREFIX,
      precache: files,
      shell: '/shell',
      sync: { tags: [SYNC_TAG], message: SYNC_MESSAGE },
      ...(push ? { push: { name: 'Shopper', icon: '/icons/icon-192.png' } } : {}),
    })
  );
}

/**
 * Shopper's own answer to a navigation, **ahead of the package's** (which asks the network first and waits for it): for a signed-in address with someone
 * signed in on this device, the kept shell. It is registered first and stops the event there, so the package's listener is not asked twice. With no one
 * signed in, or no shell kept, it is the package's `navigate` after all. `@sovereignfs/pwa` 0.3.0 has no option for this.
 */
function shellFirst(cache: string): string {
  return `'use strict';
var SHELL_CACHE = ${JSON.stringify(cache)};
var SIGNED_IN_CACHE = ${JSON.stringify(SIGNED_IN_CACHE)};
var SIGNED_IN_PATH = ${JSON.stringify(SIGNED_IN_PATH)};
var SHELL_ADDRESSES = ${JSON.stringify(SHELL_ADDRESSES)}.map(function (source) { return new RegExp(source); });

function keptShell() {
  return caches.open(SIGNED_IN_CACHE)
    .then(function (marks) { return marks.match(self.location.origin + SIGNED_IN_PATH); })
    .then(function (signedIn) {
      if (!signedIn) return undefined;
      return caches.open(SHELL_CACHE).then(function (kept) { return kept.match(self.location.origin + '/shell'); });
    })
    .catch(function () { return undefined; });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!SHELL_ADDRESSES.some(function (pattern) { return pattern.test(url.pathname); })) return;
  event.stopImmediatePropagation();
  event.respondWith(keptShell().then(function (shell) { return shell || navigate(request); }));
});
`;
}

/**
 * The worker for a server that is not a production build (\`next dev\`): it keeps nothing, and removes itself and the caches of any other. A worker that kept
 * files there would show yesterday's code, since a development server's files do not change their names when they change.
 */
export function inertWorkerSource(): string {
  return `'use strict';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith(${JSON.stringify(CACHE_PREFIX)})).map((name) => caches.delete(name))))
      .then(() => self.registration.unregister()),
  );
});
`;
}
