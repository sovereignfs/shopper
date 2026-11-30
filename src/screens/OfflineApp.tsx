'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { EmptyState } from '@sovereignfs/ui';
import { isId } from '../actions/format';
import { type Identity, readIdentity, readKeySource, rememberIdentity } from '../identity';
import { readIdentityFromDb } from '../local/identity';
import { KeysProvider, parseKeySource } from '../keys/keys';
import { LocalProvider } from '../local/react';
import { answersOffline } from '../sw/shared';
import { PlainFrame } from '../frame/PlainFrame';
import { ShopperLauncher } from '../frame/ShopperLauncher';
import { SignedInFrame } from '../frame/SignedInFrame';
import { AccountMenu } from './AccountMenu';
import { HomeScreen } from './HomeScreen';
import { CardScreen } from './CardScreen';
import { CardsScreen } from './CardsScreen';
import { InventoryScreen } from './InventoryScreen';
import { ListScreen } from './ListScreen';
import { ShopScreen } from './ShopScreen';
import { UndoProvider } from './Undo';

/**
 * Shopper with no server document (DESIGN.md §16.11). The service worker answers a signed-in address with the one page it keeps, `/shell`, which holds
 * nothing of a person and is the same for everyone; this is what that page is. It finds who is signed in on the device (`src/identity.ts`), makes the
 * composition the server's layout makes, and **chooses the screen from the address**, since the page it came in is not the page of the address: the front
 * address and `/home` are Home, `/l/<id>` that list (its settings are a dialog over it, `?settings=`), `/l/<id>/settings` an old address that goes there, `/shop?l=<id>` shopping mode, and `/inventory` the person's Inventory, `/cards` their loyalty cards and `/cards/<id>` one of them. The screens read the
 * device's store and write through `commit`, so they need none of the server. Any other address says it needs a connection (`answersOffline`).
 * 
 * **Identity persistence** (task 0003): The shell reads identity from localStorage first (for performance). If that's empty, it falls back to IndexedDB,
 * which now stores identity alongside the working copy data. This ensures that even if localStorage is cleared (e.g., Safari private browsing, browser
 * settings), the identity remains in IndexedDB and can be restored.
 */
const LIST = /^\/l\/([0-9a-f-]{36})$/;
const LIST_SETTINGS = /^\/l\/([0-9a-f-]{36})\/settings$/;
const CARD = /^\/cards\/([0-9a-f-]{36})$/;

export function OfflineApp() {
  // Not known until the page is in the browser: the server renders nothing of a person.
  const [who, setWho] = useState<Identity | null | undefined>(undefined);
  useEffect(() => {
    // Read identity - try localStorage first (fast, existing behavior), then IndexedDB as fallback
    void (async () => {
      try {
        const fromStorage = readIdentity();
        if (fromStorage) {
          setWho(fromStorage);
          return;
        }
        // If localStorage is empty, try IndexedDB (the new persistence method)
        // We need to find which account's database to read from
        // Look for any shopper-<account-id> localStorage entries to get account IDs
        const accounts: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('shopper-') && key !== 'shopper.me' && key !== 'shopper.keys') {
            const parts = key.split('-');
            const accountId = parts.slice(1).join('-'); // Handle multiple dashes in account ID
            if (accountId && /^[0-9a-f-]{36}$/.test(accountId)) {
              accounts.push(accountId);
            }
          }
        }
        // Also check for any IndexedDB databases by trying common account patterns
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('shopper.me-')) {
            const accountId = key.substring('shopper.me-'.length);
            if (accountId && /^[0-9a-f-]{36}$/.test(accountId)) {
              accounts.push(accountId);
            }
          }
        }
        // Remove duplicates
        const uniqueAccounts = Array.from(new Set(accounts));
        // Try each account's IndexedDB
        for (const accountId of uniqueAccounts) {
          try {
            const fromDb = await readIdentityFromDb(accountId);
            if (fromDb) {
              // Also update localStorage for future fast reads
              rememberIdentity(fromDb);
              setWho(fromDb);
              return;
            }
          } catch {
            // Continue to next account
          }
        }
        setWho(null);
      } catch {
        setWho(null);
      }
    })();
  }, []);
  // Read once: the provider makes its way to the key from it, and must not make a new one at each render.
  const [keySource] = useState(() => parseKeySource(readKeySource()));

  if (who === undefined) return null;
  if (who === null)
    return (
      <PlainFrame>
        <EmptyState
          icon="list-todo"
          heading="Shopper"
          description="Sign in to use Shopper. This needs a connection."
          action={<Link href="/sign-in">Sign in</Link>}
        />
      </PlainFrame>
    );
  return (
    <KeysProvider source={keySource}>
      <LocalProvider accountId={who.id}>
        <UndoProvider>
          <SignedInFrame
            account={<AccountMenu name={who.name} email={who.email} />}
            // In suite mode (the key comes from core) the apps this device kept for the account, with no network to ask for more.
            launcher={
              keySource?.kind === 'core' ? (
                <ShopperLauncher accountId={who.id} core={keySource.core} />
              ) : undefined
            }
          >
            <Screen />
          </SignedInFrame>
        </UndoProvider>
      </LocalProvider>
    </KeysProvider>
  );
}

function Screen() {
  const pathname = usePathname();
  const params = useSearchParams();
  // The worker answers every address with this page when there is no network; only the signed-in screens are here (DESIGN.md §16.11).
  if (!answersOffline(pathname)) return <NeedsConnection />;
  const settings = LIST_SETTINGS.exec(pathname)?.[1];
  if (settings) return <ToSettings id={settings} />;
  const list = LIST.exec(pathname)?.[1];
  if (list) return <ListScreen id={list} />;
  if (pathname === '/shop') {
    const id = params.get('l');
    return id && isId(id) ? <ShopScreen id={id} /> : <NotHere />;
  }
  if (pathname === '/inventory') return <InventoryScreen />;
  if (pathname === '/cards') return <CardsScreen />;
  const card = CARD.exec(pathname)?.[1];
  if (card) return <CardScreen id={card} />;
  return <HomeScreen />;
}

/** `/l/<id>/settings` is not a page any more: the dialog is over the list, which this goes to, with no server to do it. */
function ToSettings({ id }: { id: string }) {
  const router = useRouter();
  useEffect(() => router.replace(`/l/${id}?settings=general`), [router, id]);
  return null;
}

function NeedsConnection() {
  return (
    <EmptyState
      icon="list-todo"
      heading="This needs a connection"
      description="Shopper could not reach the server, and this page is not kept on your device. Your lists are."
      action={<Link href="/">Your lists</Link>}
    />
  );
}

function NotHere() {
  return (
    <EmptyState
      icon="list-todo"
      heading="That is not here"
      description="Go back to your lists."
      action={<Link href="/">Your lists</Link>}
    />
  );
}
