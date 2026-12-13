'use client';

import Link from 'next/link';
import { EmptyState, Icon } from '@sovereignfs/ui';
import type { Place } from '../local/places';
import { ListGlyph } from '../screens/ListGlyph';
import styles from './ListDrawer.module.css';

/**
 * **The lists drawer of the phone's footer** (DESIGN.md §16.11): every list, the person's own then those shared with them, as a grid of tiles, each with its
 * icon in its colour, how many items are open on it and, under a shared one, whose it is; and _New list_ last. Choosing anything closes it. The header's menu
 * button opens the sidebar's drawer instead, which also has the archived lists. It is given the places and reads nothing, so that it is drawn too where
 * the device has no working copy yet.
 */
export function ListDrawer({
  places,
  pathname,
  onPick,
  onNew,
}: {
  places: readonly Place[];
  /** The page shown, whose tile is marked current. */
  pathname: string;
  /** A list was chosen, even the one shown: closes the drawer. */
  onPick: () => void;
  /** _New list_, given the person's own place, where it goes. */
  onNew: (place: Place) => void;
}) {
  const own = places.find((place) => place.household.own);
  const lists = places.flatMap((place) => place.lists);

  if (!own && lists.length === 0)
    return (
      <EmptyState
        icon="list-todo"
        heading="No lists yet"
        description="Lists you make or join appear here."
      />
    );

  return (
    <ul className={styles.grid}>
      {lists.map(({ list, open, by, synced }) => (
        <li key={list.id}>
          <Link
            prefetch={false}
            href={`/l/${list.id}`}
            className={styles.tile}
            aria-current={pathname === `/l/${list.id}` ? 'page' : undefined}
            onClick={onPick}
          >
            <span className={styles.mark}>
              <ListGlyph list={list} size="lg" />
              {open > 0 ? <span className={styles.badge}>{open}</span> : null}
            </span>
            <span className={styles.name}>{list.name}</span>
            {by ? <span className={styles.note}>{by}</span> : null}
            {synced ? null : <span className={styles.note}>Not synced yet</span>}
          </Link>
        </li>
      ))}
      {own ? (
        <li>
          <button type="button" className={styles.tile} onClick={() => onNew(own)}>
            <span className={styles.mark}>
              <Icon name="plus" size="lg" aria-hidden />
            </span>
            <span className={styles.name}>New list</span>
          </button>
        </li>
      ) : null}
    </ul>
  );
}
