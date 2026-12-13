import { TAKE_OVER_MESSAGE } from '@sovereignfs/pwa';

/**
 * **Taking a new version** (DESIGN.md §16.11). The app opens from what the worker keeps, so a new build reaches a device as a new worker, which installs
 * beside the old one and waits. It is told to take over **as a page opens**, before anything is typed or in flight, and the page is loaded again to be of
 * the new version. What is waiting to be sent is on the device and stays.
 */
export function takeOverWaiting(
  registration: Pick<ServiceWorkerRegistration, 'waiting'>,
  container: Pick<ServiceWorkerContainer, 'controller' | 'addEventListener'>,
  reload: () => void,
): boolean {
  const waiting = registration.waiting;
  // With no worker in charge there is no old version to leave.
  if (!waiting || !container.controller) return false;
  container.addEventListener('controllerchange', reload, { once: true });
  waiting.postMessage(TAKE_OVER_MESSAGE);
  return true;
}

/** For a server that says this version is too old to talk to it: fetches the new one now, and takes it. Without one, nothing happens. */
export async function updateNow(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;
  await registration.update().catch(() => undefined);
  const installing = registration.installing;
  if (installing)
    await new Promise<void>((done) =>
      installing.addEventListener('statechange', () => {
        if (installing.state !== 'installing') done();
      }),
    );
  takeOverWaiting(registration, navigator.serviceWorker, () => window.location.reload());
}
