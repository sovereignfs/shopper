'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { EmptyState } from '@sovereignfs/ui';
import { isId } from '../actions/format';
import { settingsOver, useGo } from '../local/navigation';
import { answersOffline } from '../sw/shared';
import { CardScreen } from './CardScreen';
import { CardsScreen } from './CardsScreen';
import { HomeScreen } from './HomeScreen';
import { InventoryScreen } from './InventoryScreen';
import { ListScreen } from './ListScreen';
import { ShopScreen } from './ShopScreen';

const LIST = /^\/l\/([0-9a-f-]{36})$/;
const LIST_SETTINGS = /^\/l\/([0-9a-f-]{36})\/settings$/;
const CARD = /^\/cards\/([0-9a-f-]{36})$/;

/**
 * **The screen of an address**, chosen in the browser, for the shell and for under Settings: the front address and `/home` are Home, `/l/<id>` that list
 * (its settings are a dialog over it, `?settings=`), `/l/<id>/settings` an old address that goes there, `/shop?l=<id>` shopping mode, `/inventory` the
 * person's Inventory, `/cards` their loyalty cards and `/cards/<id>` one of them. Any other says it needs a connection (`answersOffline`).
 */
export function ScreenAt({ pathname, params }: { pathname: string; params: URLSearchParams }) {
  if (!answersOffline(pathname)) return <NeedsConnection />;
  const settings = LIST_SETTINGS.exec(pathname)?.[1];
  if (settings) return <ToSettings id={settings} />;
  const list = LIST.exec(pathname)?.[1];
  if (list) return <ListScreen key={list} id={list} />;
  if (pathname === '/shop') {
    const id = params.get('l');
    return id && isId(id) ? <ShopScreen id={id} /> : <NotHere />;
  }
  if (pathname === '/inventory') return <InventoryScreen />;
  if (pathname === '/cards') return <CardsScreen />;
  const card = CARD.exec(pathname)?.[1];
  if (card) return <CardScreen key={card} id={card} />;
  return <HomeScreen />;
}

/** `/l/<id>/settings` is not a page any more: the dialog is over the list, which this goes to, with no server to do it. */
function ToSettings({ id }: { id: string }) {
  const go = useGo();
  useEffect(() => go.replace(`/l/${id}?settings=general`), [go, id]);
  return null;
}

function NeedsConnection() {
  // Settings asked for and not reached: what it was to be over is forgotten, and is not found under a later one.
  useEffect(() => void settingsOver(), []);
  return (
    <EmptyState
      icon="list-todo"
      heading="This needs a connection"
      description="Shopper could not reach the server, and this page is not kept on your device. Your lists are."
      action={
        <Link href="/" prefetch={false}>
          Your lists
        </Link>
      }
    />
  );
}

function NotHere() {
  return (
    <EmptyState
      icon="list-todo"
      heading="That is not here"
      description="Go back to your lists."
      action={
        <Link href="/" prefetch={false}>
          Your lists
        </Link>
      }
    />
  );
}
