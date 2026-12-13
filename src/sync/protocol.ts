import '../zod-jitless';
import { z } from 'zod';
import { isId } from '../actions/format';

/**
 * **The sync protocol** (DESIGN.md §12.3): one request, `POST /api/sync`, carrying the device's outbox in order and a cursor for each household it holds,
 * and one answer carrying what was applied or refused, the account's current households, and what changed since each cursor. A **version** travels with every
 * request: a device that is too old is told to update, and keeps its outbox.
 */
/**
 * 2: content can travel encrypted (RFC 0001), so a page from before is told to update rather than send it in plain text to a household that moved. 3: a
 * card travels encrypted in a group that has not moved too (§7.7), which a page from before would take as a card with nothing on it, and keep so.
 */
export const PROTOCOL = 3;

/** The header a device names its account in, so that a sign-in as someone else in the same browser never takes one account's outbox as another's. */
export const ACCOUNT_HEADER = 'x-shopper-account';

/** The most mutations one request carries, and the most the server will read of one. */
export const MAX_OUTBOX = 200;
export const MAX_BODY = 2 * 1024 * 1024;

export const syncRequest = z.object({
  version: z.number().int(),
  /** The mutations the device has not had answered, oldest first. Each is checked by `validateMutation` when applied. */
  outbox: z.array(z.unknown()).max(MAX_OUTBOX),
  /** For each household the device holds, the `seq` it has pulled to; 0 for a household it has none of. */
  cursors: z.record(z.string().refine(isId, 'not an id'), z.number().int().min(0)),
});

export type SyncRequest = z.infer<typeof syncRequest>;

/** What a pull of one household answers: rows past the cursor, up to a `seq` that is whole (every row of every change at it), and whether there is more. */
export interface HouseholdPull {
  readonly household: string;
  /** The `seq` the device has now pulled to: the next cursor. */
  readonly cursor: number;
  readonly more: boolean;
  /** The household as the reader sees it. */
  readonly view: { label: string; own: boolean; role: 'admin' | 'member'; seq: number };
  /**
   * How the group's content travels (RFC 0001), its latest key epoch, the group's keyring wrapped for its own account (and nobody else), and the reader's
   * own copies of the keys of lists they were given by a link, by list (RFC 0004).
   */
  readonly encryption: {
    readonly state: 'plain' | 'encrypted';
    readonly epoch: number;
    readonly keyring: string | null;
    readonly lists?: Readonly<Record<string, string>>;
    /** The reader's own copies of the keys of cards they are on (RFC 0007), by card; a server from before cards sends none. */
    readonly cards?: Readonly<Record<string, string>>;
    /** The reader's own person, whom the keyring is wrapped for. */
    readonly person: string | null;
  };
  readonly lists: readonly Record<string, unknown>[];
  readonly items: readonly Record<string, unknown>[];
  readonly products: readonly Record<string, unknown>[];
  readonly categories: readonly Record<string, unknown>[];
  /**
   * The reader's own Inventory (§8.8): rows of the reader's own group only, and **none for anyone else** (a person on one of the group's lists is handed
   * nothing of it). Absent from a server that does not have it yet, which a device reads as none.
   */
  readonly inventory?: readonly Record<string, unknown>[];
  /** The copies of people's categories on the lists the reader is on (§8.3), their names ciphertext under the list's keys; a server from before them sends none. */
  readonly listCategories?: readonly Record<string, unknown>[];
  /** The people of the reader's lists, one row a person a list (`listId`), as the reader may see them (§6.1). */
  readonly members: readonly Record<string, unknown>[];
  /** Every list of this group the reader may see now (RFC 0004): the device forgets any other it holds. */
  readonly visibleLists?: readonly string[];
  /** The cards the reader is on in this group (RFC 0007), their fields ciphertext under each card's keys; a server from before cards sends none. A card is its people's alone. */
  readonly cards?: readonly Record<string, unknown>[];
  /** The people of the reader's cards, one row a person a card (`cardId`), as the reader may see them (§6.1). */
  readonly cardMembers?: readonly Record<string, unknown>[];
  /** Every card of this group the reader may see now: the device forgets any other it holds. */
  readonly visibleCards?: readonly string[];
  /** The cards linked to the reader's lists, for the reader who is on both the list and the card (§7.7, 24.6): the pair and an unlink, nothing sealed. A server from before them sends none. */
  readonly listCards?: readonly Record<string, unknown>[];
  readonly tombstones: readonly { table: string; id: string; seq: number }[];
  readonly aliases: readonly {
    table: string;
    from: string;
    to: string;
    seq: number;
    /** An encrypted household's second note of a fold, for the device to join (RFC 0001). */
    carried?: string;
  }[];
}

export interface SyncAnswer {
  readonly protocol: number;
  readonly applied: readonly {
    mutationId: string;
    status: 'applied' | 'replayed';
    seq: number;
    folds: readonly { table: string; from: string; to: string }[];
  }[];
  readonly refused: readonly { mutationId: string; reason: string; sentence: string }[];
  readonly households: readonly HouseholdPull[];
  /** Households the device holds that the account is no longer in: it deletes its copy. */
  readonly gone: readonly string[];
  /** Settings the browser needs and cannot read from its own build (DESIGN.md §12.6). */
  readonly settings: { readonly intervalSeconds: number };
}
