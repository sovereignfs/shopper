import { CONTENT, type Mutation, type SyncedTable } from '../actions/format';
import { canonicalName } from '../catalog/canonical';
import { starterEntryByKey } from '../catalog/starter';
import type { Transport } from '../local/transport';
import { readPending, readPendingCards } from './pending';
import type { HouseholdPull, SyncAnswer, SyncRequest } from '../sync/protocol';
import {
  type Keyring,
  deriveCardKeyring,
  deriveInventoryKeyring,
  deriveListKeyring,
  deviceInventoryNameKey,
  listNameKey,
  newKeyring,
  openField,
  sealField,
  unwrapCardKeyring,
  unwrapKeyring,
  unwrapListKeyring,
  wrapKeyring,
} from './household';

/**
 * **Encryption at the sync** (RFC 0001, amendment 2; RFC 0004; DESIGN.md §13): the device's store keeps what it has opened, and this, between the sync
 * loop and the network, encrypts what goes to a group that has moved and opens what comes back from it, **each value under its own list's keys**. Its
 * rules:
 *
 * - **A group this device has seen encrypted is never sent plain text**, even from the offline shell after a restart: which groups have moved is kept on
 *   the device (`EncryptionMemory`).
 * - **A group whose keys this device cannot open yet is held:** none of its mutations are sent (they stay in the outbox, in order), and it is left out of
 *   the answer, so its cursor does not move past rows the device could not open. That is a locked app key, or a group not heard of since the page opened.
 * - **A change for a list whose keys this device will not get is refused here,** into Couldn't sync, rather than holding everything after it: a list the
 *   person was removed from while the change waited offline. The server would refuse it anyway.
 * - **A value is opened only for its list and the row it was encrypted for, or one folded into it** (the pull's aliases).
 * - **A card is encrypted for itself** (task 24.2, RFC 0007): each field under the card's own keys, bound to the card in the place of a list. A card's keys are the reader's own copy of them, given by a
 *   link, else derived from the group's keyring (`EncryptionMemory.cardKeyring`); a person on a card only has the first.
 * - **A card is encrypted whatever its group** (§7.7). In a group that has not moved, whose other content goes as it is, the group's keyring is made and kept on the server when a card first needs it
 *   (`EncryptionMemory.ownKeyring`). A card whose keys are not here yet waits by itself, with what names it, and holds nothing else back.
 * - **An Inventory item is encrypted for its group** (task 23.3), in the place of a list, under the group's Inventory keys, which are derived from the
 *   group's keyring alone (`EncryptionMemory.inventoryKeyring`) and never from a copy of a list's keys that a link gave: nobody else has them.
 */
export interface KeySide {
  /** The app key, while this browser holds it (`useKeys`); undefined while locked. */
  appKey(): CryptoKey | undefined;
}

/**
 * Where a row of the device's store is, **as the server has it** (its shadow, when it has changes not sent yet), or `undefined` for one the device does
 * not holds: the outbox's changes are then followed in order from there.
 */
export type ListOf = (table: SyncedTable, id: string) => Promise<string | undefined>;

/** An item's name and note as the device holds it: what goes again, encrypted for the new list, with a change of list that does not carry them. */
export type ContentOf = (id: string) => Promise<{ name: string; note: string | null } | undefined>;

/** The starter entry an Inventory item overrides, as the device holds it (never changed once made): what a change that names no starter entry needs for the name key. */
export type StarterOf = (id: string) => Promise<string | null | undefined>;

/** Keeps a group's keyring on the server, wrapped (`household.key.mine`), and answers **the one that stands there**; `undefined` if it could not. */
export type KeepKeyring = (household: string, record: string) => Promise<string | undefined>;

/** An Inventory override of a starter entry this version of Shopper does not have: its name key cannot be made here. */
export class UnknownEntry extends Error {}

/** What the device remembers of each group's encryption: its state, kept across restarts, and the keys, in memory only. */
export class EncryptionMemory {
  private readonly encrypted: Set<string>;
  private readonly rings = new Map<string, Keyring>();
  private readonly listRings = new Map<string, Keyring>();
  /** A group's Inventory keys, derived from its keyring and kept in memory only. */
  private readonly inventoryRings = new Map<string, Keyring>();
  private readonly records = new Map<string, { record: string; person: string }>();
  private readonly listRecords = new Map<string, { record: string; person: string }>();
  private readonly cardRings = new Map<string, Keyring>();
  private readonly cardRecords = new Map<string, { record: string; person: string }>();
  /** Groups a pull has said this session how to open: a list of one still without keys is one this device will not get keys for. */
  private readonly heard = new Set<string>();
  /** The reader's person in each group a pull has named, which a keyring made here is bound to. */
  private readonly persons = new Map<string, string>();

  constructor(
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
    private readonly key: string,
  ) {
    this.encrypted = new Set(readList(storage, key));
    // Copies of lists' keys from a link that the server has not taken yet (`pending.ts`): used meanwhile.
    for (const each of readPending(storage))
      this.listRecords.set(each.list, { record: each.record, person: each.person });
    // And a card's (RFC 0007), the same way.
    for (const each of readPendingCards(storage))
      this.cardRecords.set(each.card, { record: each.record, person: each.person });
  }

  isEncrypted(household: string): boolean {
    return this.encrypted.has(household);
  }

  hasHeard(household: string): boolean {
    return this.heard.has(household);
  }

  markEncrypted(household: string): void {
    if (this.encrypted.has(household)) return;
    this.encrypted.add(household);
    try {
      this.storage?.setItem(this.key, JSON.stringify([...this.encrypted]));
    } catch {
      // Storage that is full or blocked: this tab still knows, and the server holds plain text sent to a moved group anyway.
    }
  }

  /** What a pull said of a group's keys: the group's keyring (its own account's only) and the reader's copies of lists' keys. */
  hear(
    household: string,
    keys: {
      keyring: string | null;
      lists?: Readonly<Record<string, string>>;
      cards?: Readonly<Record<string, string>>;
      person: string | null;
    },
  ): void {
    this.heard.add(household);
    if (!keys.person) return;
    this.persons.set(household, keys.person);
    if (keys.keyring) this.remember(household, keys.keyring, keys.person);
    for (const [list, record] of Object.entries(keys.lists ?? {})) {
      if (this.listRecords.get(list)?.record === record) continue;
      this.listRecords.set(list, { record, person: keys.person });
      this.listRings.delete(list);
    }
    for (const [card, record] of Object.entries(keys.cards ?? {})) {
      if (this.cardRecords.get(card)?.record === record) continue;
      this.cardRecords.set(card, { record, person: keys.person });
      this.cardRings.delete(card);
    }
  }

  remember(household: string, record: string, person: string): void {
    const known = this.records.get(household);
    if (known?.record === record) return;
    this.records.set(household, { record, person });
    this.rings.delete(household);
    this.inventoryRings.delete(household);
  }

  /** The group's keyring, opened with the app key the first time it is asked for: its own account's only. */
  async keyring(household: string, appKey: CryptoKey | undefined): Promise<Keyring | undefined> {
    const open = this.rings.get(household);
    if (open) return open;
    const known = this.records.get(household);
    if (!known || !appKey) return undefined;
    const ring = await unwrapKeyring(appKey, known.record, { person: known.person, household });
    if (ring) this.rings.set(household, ring);
    return ring;
  }

  /**
   * **The group's own keyring, made if it has none** (§13.7): a group that has not moved has none until a card, which is encrypted whatever its group,
   * needs one. It is used only once the server has it, and **the one the server already has stands**, so that the account's devices and the later move are
   * all under one. `undefined` until a pull has said who the reader is, with the app key locked, or if it could not be kept now.
   */
  async ownKeyring(
    household: string,
    appKey: CryptoKey | undefined,
    keep: KeepKeyring,
  ): Promise<Keyring | undefined> {
    const open = await this.keyring(household, appKey);
    if (open) return open;
    const person = this.persons.get(household);
    // A keyring that is here and does not open is not one to make again.
    if (this.records.has(household) || !person || !appKey) return undefined;
    const record = await wrapKeyring(appKey, newKeyring(), { person, household });
    const stands = await keep(household, record);
    if (!stands) return undefined;
    this.remember(household, stands, person);
    return this.keyring(household, appKey);
  }

  /**
   * **A list's keyring** (RFC 0004): the reader's own copy of it if they have one, given by a link, else derived from the group's keyring, which only the
   * group's own account holds. `undefined` if neither is here (or the app key is locked).
   */
  async listKeyring(
    household: string,
    list: string,
    appKey: CryptoKey | undefined,
  ): Promise<Keyring | undefined> {
    const open = this.listRings.get(list);
    if (open) return open;
    const known = this.listRecords.get(list);
    let ring: Keyring | undefined;
    if (known && appKey)
      ring = await unwrapListKeyring(appKey, known.record, { person: known.person, list });
    if (!ring) {
      const group = await this.keyring(household, appKey);
      if (group) ring = await deriveListKeyring(group, list);
    }
    if (ring) this.listRings.set(list, ring);
    return ring;
  }

  /**
   * **A card's keyring** (RFC 0007): the reader's own copy of it if they have one (given by a link, handed back in every pull of a card they are on), else derived from the group's keyring, which only
   * the group's own account holds. `undefined` if neither is here (or the app key is locked): a person on a card only has the copy and nothing to derive it from.
   */
  async cardKeyring(
    household: string,
    card: string,
    appKey: CryptoKey | undefined,
  ): Promise<Keyring | undefined> {
    const open = this.cardRings.get(card);
    if (open) return open;
    const known = this.cardRecords.get(card);
    let ring: Keyring | undefined;
    if (known && appKey)
      ring = await unwrapCardKeyring(appKey, known.record, { person: known.person, card });
    if (!ring) {
      const group = await this.keyring(household, appKey);
      if (group) ring = await deriveCardKeyring(group, card);
    }
    if (ring) this.cardRings.set(card, ring);
    return ring;
  }

  /**
   * **A group's Inventory keyring** (§13.2), derived from the group's own keyring and from nothing else: a list's copy of keys, which a link gives, is never
   * a way to it. `undefined` while the group's keyring is not open (a locked app key).
   */
  async inventoryKeyring(
    household: string,
    appKey: CryptoKey | undefined,
  ): Promise<Keyring | undefined> {
    const open = this.inventoryRings.get(household);
    if (open) return open;
    const group = await this.keyring(household, appKey);
    if (!group) return undefined;
    const ring = await deriveInventoryKeyring(group, household);
    this.inventoryRings.set(household, ring);
    return ring;
  }

  /** Sets a group's keyring this device just made (the move), so that it is used at once. */
  setKeyring(household: string, ring: Keyring): void {
    this.rings.set(household, ring);
    this.inventoryRings.delete(household);
    this.heard.add(household);
  }

  /** Sets a list's keyring this device was just given by a link, so that it is used at once. */
  setListKeyring(list: string, ring: Keyring): void {
    this.listRings.set(list, ring);
  }

  /** Sets a card's keyring this device was just given by a link, so that it is used at once. */
  setCardKeyring(card: string, ring: Keyring): void {
    this.cardRings.set(card, ring);
  }
}

function readList(storage: Pick<Storage, 'getItem'> | undefined, key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(key) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((each): each is string => typeof each === 'string')
      : [];
  } catch {
    return [];
  }
}

export function encryptingTransport(
  inner: Transport,
  keys: KeySide,
  memory: EncryptionMemory,
  listOf: ListOf,
  /** Told of the groups that came back still sealed by the server, so that they can be moved (`Mover`). */
  onPlain?: (households: readonly string[]) => void,
  contentOf: ContentOf = async () => undefined,
  starterOf: StarterOf = async () => undefined,
  keepKeyring: KeepKeyring = async () => undefined,
): Transport {
  return async (request) => {
    const appKey = keys.appKey();
    const { outbox, held, refused } = await encryptOutbox(
      request,
      memory,
      appKey,
      listOf,
      contentOf,
      starterOf,
      keepKeyring,
    );
    const result = await inner({ ...request, outbox });
    if (result.kind !== 'ok') return result;
    const plain = result.answer.households
      .filter((pull) => pull.encryption.state === 'plain')
      .map((pull) => pull.household);
    if (plain.length > 0) onPlain?.(plain);
    // The key as it is now: it may have opened while the request was on its way.
    const answer = await openAnswer(result.answer, memory, keys.appKey(), held);
    return {
      kind: 'ok',
      answer: refused.length > 0 ? { ...answer, refused: [...answer.refused, ...refused] } : answer,
    };
  };
}

const NO_KEYS =
  'That list is not shared with you any more, so this change could not be sent. It is kept here.';
const NO_INVENTORY_KEYS =
  'Your Inventory could not be opened on this device, so this change could not be sent. It is kept here.';
const NO_CARD_KEYS =
  'That card could not be opened on this device, so this change could not be sent. It is kept here.';
const UNKNOWN_ENTRY =
  'This change names an entry of the starter catalog that this version of Shopper does not have, so it could not be sent. It is kept here.';

/**
 * The outbox as it goes: a moved group's mutations encrypted, a group whose keys cannot be opened yet held back with everything after it, and a change
 * for a list whose keys this device will not get refused here.
 */
async function encryptOutbox(
  request: SyncRequest,
  memory: EncryptionMemory,
  appKey: CryptoKey | undefined,
  listOf: ListOf,
  contentOf: ContentOf,
  starterOf: StarterOf,
  keepKeyring: KeepKeyring,
): Promise<{
  outbox: unknown[];
  held: Set<string>;
  refused: { mutationId: string; reason: string; sentence: string }[];
}> {
  const held = new Set<string>();
  const outbox: unknown[] = [];
  const refused: { mutationId: string; reason: string; sentence: string }[] = [];
  // Where each item is as the outbox goes, in order, from where the server has it: an edit sent before a move is for the list it was on then.
  const moved = new Map<string, string>();
  const listAt: ListOf = async (table, id) =>
    (table === 'item' ? moved.get(id) : undefined) ?? listOf(table, id);
  // The cards of unmoved groups, and their links, that are waiting for keys: what names one waits behind it, in order.
  const waiting = new Set<string>();
  // Those a card waits in because no pull has named the reader yet: this answer will.
  const unheard = new Set<string>();
  for (const raw of request.outbox) {
    const mutation = raw as Mutation;
    const household = mutation.householdId;
    if (held.has(household)) continue;
    if (!memory.isEncrypted(household)) {
      const named = cardsNamed(mutation);
      const sent = named.some((id) => waiting.has(id))
        ? undefined
        : await encryptCards(mutation, async (card) => {
            const ring = await memory.cardKeyring(household, card, appKey);
            if (ring) return ring;
            const group = await memory.ownKeyring(household, appKey, keepKeyring);
            return group ? memory.cardKeyring(household, card, appKey) : undefined;
          });
      if (sent) {
        outbox.push(sent);
        continue;
      }
      for (const id of named) waiting.add(id);
      // No pull has said who the reader is, which a new keyring is bound to: this answer will, and another round sends the card.
      if (!memory.hasHeard(household)) unheard.add(household);
      continue;
    }
    if (!appKey || !memory.hasHeard(household)) {
      held.add(household);
      continue;
    }
    let encrypted: Mutation | undefined;
    try {
      encrypted = await encryptMutation(
        await withContent(mutation, listAt, contentOf),
        (list) => memory.listKeyring(household, list, appKey),
        listAt,
        (group) => memory.inventoryKeyring(group, appKey),
        starterOf,
        (card) => memory.cardKeyring(household, card, appKey),
      );
    } catch (error) {
      if (!(error instanceof UnknownEntry)) throw error;
      refused.push({
        mutationId: mutation.mutationId,
        reason: 'invalid',
        sentence: UNKNOWN_ENTRY,
      });
      continue;
    }
    if (!encrypted) {
      // A change to Inventory or to the person's categories has no list to name: it is their group's own keys that are not here.
      const ofInventory = mutation.changes.every(
        (change) => change.table === 'inventory_item' || change.table === 'category',
      );
      // A change to a card names the card's own keys, which a person who has been taken off it will not get.
      const ofCard = mutation.changes.every((change) => change.table === 'card');
      refused.push({
        mutationId: mutation.mutationId,
        reason: 'not_found',
        sentence: ofCard ? NO_CARD_KEYS : ofInventory ? NO_INVENTORY_KEYS : NO_KEYS,
      });
      continue;
    }
    outbox.push(encrypted);
    for (const change of mutation.changes)
      if (change.table === 'item' && typeof change.fields.listId === 'string')
        moved.set(change.id, change.fields.listId);
  }
  return { outbox, held: new Set([...held, ...unheard]), refused };
}

/** The cards a mutation names, and the links to them: what has to wait if one of them does. */
function cardsNamed(mutation: Mutation): string[] {
  return mutation.changes.flatMap((change) => {
    if (change.table === 'card') return [change.id];
    if (change.table !== 'list_card') return [];
    const card = change.fields.cardId;
    return typeof card === 'string' ? [change.id, card] : [change.id];
  });
}

/** A mutation of a group that has not moved, with its cards encrypted and the rest as it is; `undefined` while a card's keys are not here. */
async function encryptCards(
  mutation: Mutation,
  cardRingOf: (card: string) => Promise<Keyring | undefined>,
): Promise<Mutation | undefined> {
  if (!mutation.changes.some((change) => change.table === 'card')) return mutation;
  const changes = [];
  for (const change of mutation.changes) {
    const sent = change.table === 'card' ? await encryptCard(change, cardRingOf) : change;
    if (!sent) return undefined;
    changes.push(sent);
  }
  return { ...mutation, changes };
}

/**
 * **A change of list carries the item's name and note** (RFC 0004): the server keeps them for one list's keys only, so an item that changes list (an
 * Undo of a move, a refused change moved to another list) sends them again, from the device, to be encrypted for the new one.
 */
async function withContent(
  mutation: Mutation,
  listAt: ListOf,
  contentOf: ContentOf,
): Promise<Mutation> {
  const changes = [];
  for (const change of mutation.changes) {
    const to = change.fields.listId;
    if (
      change.table !== 'item' ||
      change.create === true ||
      typeof to !== 'string' ||
      ('name' in change.fields && 'note' in change.fields) ||
      (await listAt('item', change.id)) === to
    ) {
      changes.push(change);
      continue;
    }
    const content = await contentOf(change.id);
    changes.push(
      content
        ? {
            ...change,
            fields: {
              name: content.name,
              note: content.note,
              ...change.fields,
            },
          }
        : change,
    );
  }
  return { ...mutation, changes };
}

/** The list a change's values are encrypted for: a list's own id, else the list it is on after the change. */
async function listOfChange(
  change: Mutation['changes'][number],
  listOf: ListOf,
  mutation: Mutation,
): Promise<string | undefined> {
  if (change.table === 'list') return change.id;
  const sent = change.fields.listId;
  if (typeof sent === 'string') return sent;
  // A product made with an item, and not told its list, is the item's list's, as the server makes it (`apply.ts`).
  if (change.table === 'product' && change.create) {
    const item = mutation.changes.find(
      (other) =>
        other.table === 'item' &&
        other.fields.productId === change.id &&
        typeof other.fields.listId === 'string',
    );
    if (item) return String(item.fields.listId);
  }
  return listOf(change.table, change.id);
}

/**
 * One mutation, its content encrypted field by field for its list and row, and a product's name key made beside its name. `undefined` if a list it
 * touches has no keys here.
 */
export async function encryptMutation(
  mutation: Mutation,
  ringOf: (list: string) => Promise<Keyring | undefined>,
  listOf: ListOf,
  /** A group's Inventory keys, for a change to an Inventory item (§13.2): never a list's. */
  inventoryRingOf: (household: string) => Promise<Keyring | undefined> = async () => undefined,
  starterOf: StarterOf = async () => undefined,
  /** A card's own keys, for a change to a card (§13.2): never a list's. */
  cardRingOf: (card: string) => Promise<Keyring | undefined> = async () => undefined,
): Promise<Mutation | undefined> {
  const changes = [];
  for (const change of mutation.changes) {
    if (change.table === 'card') {
      const sealed = await encryptCard(change, cardRingOf);
      if (!sealed) return undefined;
      changes.push(sealed);
      continue;
    }
    if (change.table === 'inventory_item') {
      const sealed = await encryptInventory(
        change,
        mutation.householdId,
        inventoryRingOf,
        starterOf,
      );
      if (!sealed) return undefined;
      changes.push(sealed);
      continue;
    }
    if (change.table === 'category') {
      const sealed = await encryptCategory(change, mutation.householdId, inventoryRingOf);
      if (!sealed) return undefined;
      changes.push(sealed);
      continue;
    }
    const fields: Record<string, string | number | null> = { ...change.fields };
    const content = CONTENT[change.table].filter((field) => typeof fields[field] === 'string');
    const naming = change.table === 'product' && typeof change.fields.name === 'string';
    if (content.length > 0 || naming) {
      const list = await listOfChange(change, listOf, mutation);
      const ring = list ? await ringOf(list) : undefined;
      if (!list || !ring) return undefined;
      for (const field of content)
        fields[field] = await sealField(
          ring,
          { list, table: change.table, row: change.id, field },
          String(fields[field]),
        );
      if (naming)
        fields.nameKey = await listNameKey(ring, list, canonicalName(String(change.fields.name)));
    }
    changes.push({ ...change, fields });
  }
  return { ...mutation, changes };
}

/**
 * **A card's change, encrypted for itself** (§13.1, RFC 0007): each text field under the card's own keys, bound to the card in the place of a list, the table, the row and the field. A field
 * cleared says `null` and is sent as it is. `undefined` if the card's keys are not open here.
 */
async function encryptCard(
  change: Mutation['changes'][number],
  cardRingOf: (card: string) => Promise<Keyring | undefined>,
): Promise<Mutation['changes'][number] | undefined> {
  const fields: Record<string, string | number | null> = { ...change.fields };
  const content = CONTENT.card.filter((field) => typeof fields[field] === 'string');
  if (content.length === 0) return change;
  const ring = await cardRingOf(change.id);
  if (!ring) return undefined;
  for (const field of content)
    fields[field] = await sealField(
      ring,
      { list: change.id, table: 'card', row: change.id, field },
      String(fields[field]),
    );
  return { ...change, fields };
}

/**
 * **A category's change, encrypted for its group** (§13.1): its name, when the change says one, under the group's Inventory keys, bound to the group in the place
 * of a list. There is no name key (a name is not folded). `undefined` if the group's keys are not open. A starter category given the code's name says `null`,
 * and there is nothing to encrypt.
 */
async function encryptCategory(
  change: Mutation['changes'][number],
  household: string,
  inventoryRingOf: (household: string) => Promise<Keyring | undefined>,
): Promise<Mutation['changes'][number] | undefined> {
  if (typeof change.fields.name !== 'string') return change;
  const ring = await inventoryRingOf(household);
  if (!ring) return undefined;
  return {
    ...change,
    fields: {
      ...change.fields,
      name: await sealField(
        ring,
        { list: household, table: 'category', row: change.id, field: 'name' },
        change.fields.name,
      ),
    },
  };
}

/**
 * **An Inventory item's change, encrypted for its group** (§13.1, §13.3): each text field under the group's Inventory keys, bound to the group (in the place of
 * a list), the table, the row and the field; and its name key, made beside the name, or, for an override that keeps the starter's name (or goes back to it),
 * from the starter entry's. The server cannot make it in a group that has moved, so it takes one with every make and every change that says a name.
 * `undefined` if the group's keys are not open; `UnknownEntry` if the starter entry is not one this version has.
 */
async function encryptInventory(
  change: Mutation['changes'][number],
  household: string,
  inventoryRingOf: (household: string) => Promise<Keyring | undefined>,
  starterOf: StarterOf,
): Promise<Mutation['changes'][number] | undefined> {
  const fields: Record<string, string | number | null> = { ...change.fields };
  const content = CONTENT.inventory_item.filter((field) => typeof fields[field] === 'string');
  const naming = change.create === true || 'name' in change.fields;
  if (content.length === 0 && !naming) return change;
  const ring = await inventoryRingOf(household);
  if (!ring) return undefined;
  for (const field of content)
    fields[field] = await sealField(
      ring,
      { list: household, table: 'inventory_item', row: change.id, field },
      String(fields[field]),
    );
  if (naming) {
    const starter =
      typeof change.fields.starterKey === 'string'
        ? change.fields.starterKey
        : ((await starterOf(change.id)) ?? '');
    const name =
      typeof change.fields.name === 'string'
        ? change.fields.name
        : starterEntryByKey(starter)?.name;
    if (name === undefined) throw new UnknownEntry();
    fields.nameKey = await deviceInventoryNameKey(ring, household, canonicalName(name));
  }
  return { ...change, fields };
}

/** The answer as the device takes it: a moved group's rows opened, and a group it cannot open left out, so that its cursor stays. */
async function openAnswer(
  answer: SyncAnswer,
  memory: EncryptionMemory,
  appKey: CryptoKey | undefined,
  held: Set<string>,
): Promise<SyncAnswer> {
  const households: HouseholdPull[] = [];
  for (const pull of answer.households) {
    if (pull.encryption.state !== 'encrypted') {
      memory.hear(pull.household, pull.encryption);
      const opened = await openCards(pull, (card) =>
        memory.cardKeyring(pull.household, card, appKey),
      );
      households.push(held.has(pull.household) ? { ...opened, more: true } : opened);
      continue;
    }
    memory.markEncrypted(pull.household);
    memory.hear(pull.household, pull.encryption);
    if (!appKey) continue;
    const opened = await openPull(
      (list) => memory.listKeyring(pull.household, list, appKey),
      pull,
      (group) => memory.inventoryKeyring(group, appKey),
      (card) => memory.cardKeyring(pull.household, card, appKey),
    );
    // Held this round for want of its keys, which this answer brought: another round at once sends what was held, rather than at the next interval.
    if (opened) households.push(held.has(pull.household) ? { ...opened, more: true } : opened);
  }
  return { ...answer, households };
}

const TABLE_OF: Record<
  'lists' | 'items' | 'products' | 'inventory' | 'categories' | 'listCategories',
  SyncedTable
> = {
  lists: 'list',
  items: 'item',
  products: 'product',
  inventory: 'inventory_item',
  categories: 'category',
  // A list's copy of a person's category (§8.3): its name is for its list, under the list's keys, like an item's.
  listCategories: 'list_category',
};

/** A card's row with each field opened under the card's own keys and bound to the card; `undefined` if its keys are not here or a value does not open. */
async function openCard(
  row: unknown,
  cardRingOf: (card: string) => Promise<Keyring | undefined>,
): Promise<Record<string, unknown> | undefined> {
  const { encrypted, ...rest } = row as Record<string, unknown> & {
    encrypted?: Record<string, string>;
  };
  const id = String(rest.id);
  const fields: Record<string, unknown> = { ...rest };
  for (const field of CONTENT.card) {
    const value = encrypted?.[field];
    if (value === undefined) {
      // A field a card does not have is nothing (the shop, the number, the kind and the code are never absent).
      if (!['shop', 'number', 'kind', 'code'].includes(field)) fields[field] = null;
      continue;
    }
    const ring = await cardRingOf(id);
    const text = ring
      ? await openField(ring, { list: id, table: 'card', row: id, field }, value)
      : undefined;
    if (text === undefined) return undefined;
    fields[field] = text;
  }
  return fields;
}

/**
 * **The cards of a group that has not moved** (§7.7), whose other content is as the server sent it. A card that does not open here (a locked app key) is
 * left out by itself, and the cursor is held before it, so that a later sync brings it again.
 */
async function openCards(
  pull: HouseholdPull,
  cardRingOf: (card: string) => Promise<Keyring | undefined>,
): Promise<HouseholdPull> {
  if (!pull.cards || pull.cards.length === 0) return pull;
  const cards: Record<string, unknown>[] = [];
  let shut: number | undefined;
  for (const row of pull.cards) {
    const opened = await openCard(row, cardRingOf);
    if (opened) cards.push(opened);
    else shut = Math.min(shut ?? Number.MAX_SAFE_INTEGER, Number((row as { seq: number }).seq));
  }
  const taken = { ...pull, cards } as HouseholdPull;
  return shut === undefined
    ? taken
    : { ...taken, cursor: Math.min(pull.cursor, shut - 1), more: false };
}

/** Every row of a moved group's pull, its content opened under its list's keys; `undefined` if a value does not open, so that none of the page is taken. */
export async function openPull(
  ringOf: (list: string) => Promise<Keyring | undefined>,
  pull: HouseholdPull,
  inventoryRingOf: (household: string) => Promise<Keyring | undefined> = async () => undefined,
  cardRingOf: (card: string) => Promise<Keyring | undefined> = async () => undefined,
): Promise<HouseholdPull | undefined> {
  const aliasesOf = (table: SyncedTable, row: string) =>
    pull.aliases.filter((each) => each.table === table && each.to === row).map((each) => each.from);
  const out: Record<
    'lists' | 'items' | 'products' | 'inventory' | 'categories' | 'listCategories',
    Record<string, unknown>[]
  > = {
    lists: [],
    items: [],
    products: [],
    inventory: [],
    categories: [],
    listCategories: [],
  };
  for (const key of [
    'lists',
    'items',
    'products',
    'inventory',
    'categories',
    'listCategories',
  ] as const) {
    const table = TABLE_OF[key];
    for (const row of pull[key] ?? []) {
      const { encrypted, ...rest } = row as Record<string, unknown> & {
        encrypted?: Record<string, string>;
      };
      const id = String(row.id);
      // A list's own id, an Inventory item's group (in the place of a list: its keys are the group's Inventory keys, §13.2), else the list it is on.
      const list =
        table === 'list'
          ? id
          : table === 'inventory_item' || table === 'category'
            ? pull.household
            : typeof row.listId === 'string'
              ? row.listId
              : undefined;
      const fields: Record<string, unknown> = { ...rest };
      for (const field of CONTENT[table]) {
        const value = encrypted?.[field];
        if (value === undefined) {
          if (field !== 'name') fields[field] = null;
          continue;
        }
        const ring = !list
          ? undefined
          : table === 'inventory_item' || table === 'category'
            ? await inventoryRingOf(list)
            : await ringOf(list);
        const text =
          ring && list
            ? await openField(ring, { list, table, row: id, field }, value, aliasesOf(table, id))
            : undefined;
        if (text === undefined) return undefined;
        fields[field] = text;
      }
      out[key].push(fields);
    }
  }
  // The cards the reader is on (RFC 0007), each field opened under the card's own keys and bound to the card; a card whose keys are not here, or a value that does not open, takes no page.
  const cards: Record<string, unknown>[] = [];
  for (const row of pull.cards ?? []) {
    const opened = await openCard(row, cardRingOf);
    if (!opened) return undefined;
    cards.push(opened);
  }
  // A folded item's second note, carried for a device to join (§12.4): shown joined with the first on every device alike.
  for (const alias of pull.aliases) {
    if (!alias.carried || alias.table !== 'item') continue;
    const item = out.items.find((each) => each.id === alias.to);
    const list = typeof item?.listId === 'string' ? item.listId : undefined;
    const ring = list ? await ringOf(list) : undefined;
    if (!item || !list || !ring) continue;
    const target = { list, table: 'item', row: alias.to, field: 'note' };
    const text = await openField(ring, target, alias.carried, [alias.from]);
    if (text === undefined) continue;
    const first = typeof item.note === 'string' && item.note !== '' ? item.note : null;
    if (first !== text) item.note = first === null ? text : `${first}\n${text}`;
  }
  return { ...pull, ...out, ...(pull.cards ? { cards } : {}) };
}
