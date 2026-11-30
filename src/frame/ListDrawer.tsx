'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { EmptyState, Icon, type IconName } from '@sovereignfs/ui';
import { useLocalQuery } from '../local/react';
import { placesOf } from '../local/places';
import { listIconOf } from '../lists/appearance';
import styles from './ListDrawer.module.css';

/**
 * The phone's drawer for lists (DESIGN.md §16.2): shown when the footer's Lists button is tapped on mobile.
 * Displays lists in a grid style with icons, not the sidebar's list style.
 */
export function ListDrawer() {
  const pathname = usePathname();
  const places = useLocalQuery(placesOf).data ?? [];

  // Get all lists from all places
  const allLists = places.flatMap((place) => place.lists);

  return (
    <div className={styles.drawer}>
      {allLists.length === 0 ? (
        <div className={styles.emptyState}>
          <EmptyState
            icon="list-todo"
            heading="No lists yet"
            description="Lists you join or create will appear here."
          />
        </div>
      ) : (
        <div className={styles.grid}>
          {allLists.map(({ list, open, by, synced }) => {
            // Use listIconOf to get a valid IconName, defaulting to list-todo if invalid
            const icon: IconName = listIconOf(list.icon);
            return (
              <Link
                key={list.id}
                href={`/l/${list.id}`}
                className={styles.item}
                aria-current={pathname === `/l/${list.id}` ? 'page' : undefined}
              >
                <div className={styles.iconWrapper}>
                  <Icon name={icon} className={styles.icon} aria-hidden />
                  {open > 0 && <span className={styles.badge}>{open}</span>}
                </div>
                <span className={styles.name}>{list.name}</span>
                {by && <span className={styles.by}>{by}</span>}
                {!synced && <span className={styles.synced}>Not synced yet</span>}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
