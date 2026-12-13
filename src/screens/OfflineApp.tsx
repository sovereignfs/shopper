'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { EmptyState } from '@sovereignfs/ui';
import { AccountProvider } from '../account/AccountProvider';
import { type Identity, markSignedIn, readIdentity, readKeySource } from '../identity';
import { KeyPrompt } from '../keys/KeyPrompt';
import { KeysProvider, parseKeySource } from '../keys/keys';
import { LocalNavigation } from '../local/navigation';
import { LocalProvider } from '../local/react';
import { PlainFrame } from '../frame/PlainFrame';
import { ShopperLauncher } from '../frame/ShopperLauncher';
import { SignedInFrame } from '../frame/SignedInFrame';
import { AccountMenu } from './AccountMenu';
import { ScreenAt } from './ScreenAt';
import { UndoProvider } from './Undo';

/**
 * **Shopper with no server document** (DESIGN.md §16.11): how the app opens for someone signed in on the device, with or without a network. The service
 * worker answers a signed-in address with the one page it keeps, `/shell`, which holds nothing of a person and is the same for everyone; this is what
 * that page is. It finds who is signed in on the device (`src/identity.ts`), makes the composition the server's layout makes, and **chooses the screen
 * from the address** (`ScreenAt`), since the page it came in is not the page of the address. The screens read the device's store and write through
 * `commit`, and moving between them writes the address and no more (`LocalNavigation`), so none of them needs the server.
 */
export function OfflineApp() {
  // Not known until the page is in the browser: the server renders nothing of a person.
  const [who, setWho] = useState<Identity | null | undefined>(undefined);
  useEffect(() => {
    const found = readIdentity();
    setWho(found);
    // Said again, in case the browser cleared the worker's note and kept the rest.
    if (found) void markSignedIn();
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
          action={
            <Link href="/sign-in" prefetch={false}>
              Sign in
            </Link>
          }
        />
      </PlainFrame>
    );
  return (
    <KeysProvider source={keySource}>
      <LocalProvider accountId={who.id}>
        <UndoProvider>
          <AccountProvider name={who.name} locale={who.locale} timeZone={who.timeZone}>
            <LocalNavigation shell>
              <SignedInFrame
                account={<AccountMenu name={who.name} email={who.email} picture={who.picture} />}
                // In suite mode (the key comes from core) the apps this device kept for the account, with no network to ask for more.
                launcher={
                  keySource?.kind === 'core' ? (
                    <ShopperLauncher accountId={who.id} core={keySource.core} />
                  ) : undefined
                }
              >
                <KeyPrompt />
                <Screen />
              </SignedInFrame>
            </LocalNavigation>
          </AccountProvider>
        </UndoProvider>
      </LocalProvider>
    </KeysProvider>
  );
}

function Screen() {
  const pathname = usePathname();
  // Home has one address, `/` (DESIGN.md §16.4), as the proxy has it for a page asked of the server.
  useEffect(() => {
    if (pathname === '/home') window.history.replaceState(null, '', '/');
  }, [pathname]);
  return <ScreenAt pathname={pathname} params={useSearchParams()} />;
}
