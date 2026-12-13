'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppsLauncher, appsLauncherItems } from '@sovereignfs/ui';
import {
  type AppTile,
  asksAtLoad,
  readApps,
  rememberApps,
  rememberAsked,
  tilesOf,
} from './launcher-apps';
import styles from './ShopperLauncher.module.css';

/**
 * **The launcher** (RFC 0005, DESIGN.md §16.2), in the header, **in suite mode only**: the apps the person may open on the instance, as the design system's
 * `AppsLauncher` draws them. It opens at once from what this device kept of them (`launcher-apps.ts`, per account, so it opens with no network), and
 * **asks the server for the list again when it is opened** (`GET /api/account/apps`, which asks core as the person), keeping the answer. A page opening
 * asks nothing, so that opening Shopper does not reach core; only a device with none to draw asks then, once a day at most (`asksAtLoad`). **A call that
 * fails changes nothing but that call:** core being out, a core that lists no apps, or no token for the person yet (they signed in before the launcher)
 * leaves what the device had, and with nothing, no launcher is drawn. Never on a phone: the frame draws none there. Icons are core's own addresses, the
 * one image that comes from beyond this app.
 */
export function ShopperLauncher({ accountId, core }: { accountId: string; core: string }) {
  // Not known until the page is in the browser: the server renders nothing of what this device kept.
  const [tiles, setTiles] = useState<AppTile[] | undefined>(undefined);
  const ask = useCallback(
    () =>
      fetch('/api/account/apps', { cache: 'no-store' })
        .then(async (reply) => {
          if (!reply.ok) return;
          const { apps } = (await reply.json()) as { apps?: unknown };
          rememberAsked(window.localStorage, accountId, Date.now());
          if (!Array.isArray(apps)) return;
          const fresh = tilesOf(apps, core);
          rememberApps(window.localStorage, accountId, fresh);
          setTiles(fresh);
        })
        .catch(() => undefined),
    [accountId, core],
  );
  useEffect(() => {
    setTiles(readApps(window.localStorage, accountId, core));
    if (asksAtLoad(window.localStorage, accountId, core, Date.now())) void ask();
  }, [accountId, core, ask]);
  const items = useMemo(() => appsLauncherItems(tiles ?? []), [tiles]);
  if (items.length === 0) return null;
  return (
    <span
      className={styles.watch}
      // `AppsLauncher` does not say when it opens, so its button is watched: a click that reaches it while it is shut is the one that opens it.
      onClickCapture={(event) => {
        if ((event.target as Element).closest('button[aria-expanded="false"]')) void ask();
      }}
    >
      <AppsLauncher items={items} aria-label="Apps" align="right" />
    </span>
  );
}
