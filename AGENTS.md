# AGENTS.md

Guidance for every AI agent working in this repository (Codex reads this file directly; Claude Code loads it through `CLAUDE.md`). It is the one copy
of the conventions. Do not duplicate them elsewhere, and do not add task history or release narrative to it: those belong in `ROADMAP.md`, the task's
epic and the PR body.

This repository follows the conventions of [`sovereignfs/sovereign`](https://github.com/sovereignfs/sovereign) (its `AGENTS.md`,
`docs/building-an-app.md` and `docs/development-workflow.md`) and of [`sovereignfs/tusk`](https://github.com/sovereignfs/tusk) (its `AGENTS.md`, the
closest model: an app of its own built from a roadmap, whose offline Desk is the shape of Shopper's sync). Tally's design is the model for shared data
offline (a counter per group) and invitations; Roam's for sealed rows. Where this file is silent, do what Tusk does; where they differ, this file says
which.

## What this is

**Shopper**, an app of the Sovereign suite exactly as Tusk, Fjord, Tally and Roam are: shopping lists shared one by one (each with its own
people, catalog and keys), a catalog that learns what is bought, ticking things off in the shop (into trips, from phase 2), and a shopping mode made for the aisle, all working with no network and
syncing in the background, with others' changes arriving as fast as each person chooses (up to live, from phase 2). A Sovereign instance can host it, and **it runs fully on its
own, with every feature, needing no instance**: its own accounts, people, mail and notices. It replaces the legacy plugin
`sovereignfs/sovereign-plugin-shopper`, whose behaviour is the starting point and none of whose code or interface is carried over; its export can be
imported. It is a PWA on Next.js, with its own database (sqld, a SQLite file or PostgreSQL), signing people in through a Sovereign core in a suite
or with its own accounts alone, never both, from one image.

`DESIGN.md` is the design, and `ROADMAP.md` the order of the work and where it stands. The infrastructure began as a copy of Tusk's (`DESIGN.md`
§5.1).

**Phase 1 (0.1.0) is a minimum viable product,** built to be used as soon as it can be: sign-in by password or through a core, lists and items offline,
ticking and a light shopping mode, sharing by a link, everything sealed at rest. **Before phase 2, workstream 0001**
(`docs/workstreams/0001-suite-model.md`) moves it onto the suite's encryption, push and exports. `DESIGN.md` §2.2 says exactly what it holds and what waits. **A task
of phase 2 or later is not started before 0.1.0 is released** unless the owner decides it, and a phase 1 task builds the design's data model
and rules as written, leaving out only the screens and features §2.2 lists, so that phase 2 adds to it and moves nothing.

## Source of truth

Read the relevant document before a task. Where two disagree, the earlier one wins and the later one is stale and should be fixed:

1. **The contracts Sovereign publishes**, in the `sovereign` repository: `contracts/app-manifest.md`, `contracts/env.md`, `docs/using-the-sdk.md` and
   `docs/specs/sdk.md`, `docs/specs/design-system.md` and `docs/design-system.md`, `docs/connecting-an-app.md`. A gap is raised in `sovereign`, not
   patched here.
2. **`DESIGN.md`**: what Shopper is and how it is built, with numbered sections that tasks cite.
3. **`ROADMAP.md`**: the order of work, one row per task, canonical for status.
4. **`docs/epics/`**: each task's detail (goal, "Accepts when", and once done, how it was done and what was left out).

Directories are created when they are needed. Research (`docs/research/`), RFCs (`docs/rfcs/`), ADRs (`docs/adrs/`), workstreams (`docs/workstreams/`)
and security reviews (`docs/security/`) are used as Sovereign and Tusk use them. A documented "not now" is a valid outcome.

## Planning workflow

- **The developer assigns the task** at the start of a session. There is no "next task" pointer in any file; read `ROADMAP.md` for the queue and ask
  which to pick up.
- **Task IDs are permanent** (`4.3`): use them in cross-references and dependency lists, never in branch names, commit messages or PR titles.
- **A finished task is marked done in its roadmap row and written up in its epic** (Done as: what, where, what was left out), in the same change as
  the work.
- **Copying from Tusk, Tally, Roam or Ledger is said, not hidden:** a task that copies a file names it in its Done as, and changes in behaviour are
  stated.
- **Epic 16 is work in `sovereign`;** a Shopper task that depends on it waits for the published release. **Epic 15 is candidates;** nothing in it is
  started without the owner's decision.

<!-- sovereign:shared:begin -->

## Working conventions (shared by every app of the suite)

- **Two branches.** Work lands on `develop`, committed directly or through a feature branch (`feat/`, `fix/`, `docs/`, `chore/` and a
  slug) cut from an up-to-date `develop` and merged into it by draft pull request with rebase and merge. `main` is what is released: it
  is protected and changes only by a promotion pull request from `develop`, merged with a merge commit (`CONTRIBUTING.md`).
- **Never commit or push without being asked.** Prepare changes in the working tree and stop. **Never merge a pull request
  automatically.**
- **Commits explain why, not just what:** `type(scope): summary` (`feat`, `fix`, `docs`, `chore`) under 72 characters, a body wrapped at
  100, a `Verified:` line naming what was run, one logical change each. An agent's commits end with its own model-agnostic trailer:
  `Co-Authored-By: Claude Code <noreply@anthropic.com>`, `Co-Authored-By: Codex <noreply@openai.com>` or `Co-Authored-By: pi <noreply@pi.dev>`,
  never one naming a model (the promotion check refuses it).
- **Pull requests into `develop` are drafts,** marked ready only on instruction; the body says what changed and why and ends with the
  agent's footer.
- **A version is set with its changelog section,** in the same change: `version` in `package.json` (or, in a repository of several
  components, the file `sovereign.json` names for it) and `## [X.Y.Z] - date` in its changelog, in plain words for someone upgrading. A
  promotion titled `Release` with that version's tag publishes it on merge (`RELEASING.md`).
- **The version follows the change, by semver:** a `fix/` is a patch, a `feat/` a minor, a breaking change a major with a note for whoever
  upgrades; `chore/` and `docs/` change no version unless they change what the app offers. Its tag is `vX.Y.Z`, with the `tagPrefix`
  `package.json` names in front, made on the promotion's merge commit, never by hand.
- **One task, one branch, one pull request,** reviewed before the next begins. `develop` and `main` are never rewritten: fix a commit
  message before it reaches `develop`.
- **CI runs only for `main`:** on pull requests into it that are not drafts, before a release and by hand; never for `develop` or a
  feature branch, which the pre-push hook (`pnpm run verify`) checks locally.
- **Verify before claiming done,** and show the output. A regression test is trusted only after it has been seen to fail against the code
  it guards.
- **Docs are part of the change:** a statement a change makes false is fixed in the same change.
- **Flag Docker-config impact immediately:** a new or renamed environment variable, port, on-disk path or native dependency may need the
  `Dockerfile`, `.dockerignore` or `compose.yml` changed. Those are shared files, the same in every app: change them in the template, or
  list the one this app must keep as its own under `sovereign.unmanaged` and change it here, in the same change.
- **Shared files are written, not edited:** the files `npm create @sovereignfs app sync` writes (this section among them) are changed
  in the template, in sovereignfs/sovereign, and taken with the next sync; a file this app keeps as its own is listed in `package.json`
  under `sovereign.unmanaged`.
- **Commands are this app's package manager's:** `pnpm install`, `pnpm run dev`, `pnpm run build`, `pnpm run verify`. Never add a second
  lockfile.

## Rules every app of the suite keeps

- **Naming:** user-facing text says "app"; "client" is the protocol term, for code and the settings that register one. Every environment
  variable carries the app's prefix (`SHOPPER_`), and every one the code reads is declared in `.env.example`, a secret also as
  `NAME_FILE`.
- **No secret has a default:** a required setting the app cannot start without stops it at start-up, saying which; it is never filled in.
- **Every server action and route decides for itself:** it asks who is calling (the session) before it reads or changes anything, and
  one that changes something checks the request came from the app's own origin. A page's guard protects nothing, since a `'use server'`
  function is a public endpoint.
- **A person's data is theirs alone:** every statement that reads, changes or deletes it names the owner, from the session, never from
  the request; their data and files are deleted with the notice that they deleted their account.
- **People's files go only through `@sovereignfs/storage`,** in the app's own folder; a type is judged by the bytes, and only an image is
  shown inline.
- **Tokens and keys are compared in constant time,** never logged, and the refresh token is the SDK's to send; nothing from a request is
  put into a shell command.
- **Every outbound `fetch` has a timeout,** and a server render never waits on another service without one.
- **The data layer is async and migrations only move forward:** a migration in `migrations/` is applied once, in name order, at start;
  one that has been released is never edited, and a change is a new file.
- **Configuration is read at run time:** never `NEXT_PUBLIC_*` for a value that differs between instances, since it is fixed at build;
  the image bakes in no environment and no `.env` file.
- **The interface is `@sovereignfs/ui`'s:** its components, and its semantic `--sv-*` tokens for colour; no hard-coded colour, no
  Tailwind, no CSS-in-JS. The content security policy is a nonce, never `'unsafe-inline'` for scripts.
- **Read the Next.js docs that come with the installed version** (`node_modules/next/dist/docs/`) before writing Next.js code; it
  changes faster than anything remembered.

<!-- sovereign:shared:end -->

## Rules of an app

Tusk's rules, as they apply here, and Shopper's own. They describe the app as `DESIGN.md` designs it.

- **Every feature works with no Sovereign instance.** In a suite, core is the way in (never beside Shopper's own, `DESIGN.md` §15.1) and adds a directory, a bell and email; a feature that only works with core is not
  done. A call to core that fails, is refused or is not supported changes nothing but that call (`DESIGN.md` §15.4).
- **An account is known by its better-auth user id (`account_id`); someone on a shared row is a `person`.** Every account has exactly one person and
  exactly one group (`household`, `own_of`) made with it, holding the lists it makes and **never shown** (RFC 0004): others are invited to a list,
  never to the group. Names are read from `person`, never from the auth store. A `sub` is identity; an email is never matched to an account or
  a person at sign-in.
- **People join a list, or a card, only by accepting an invitation to it;** nobody is added without agreeing, and joining one list shows nothing else of its
  group. An email is shown only to whom `DESIGN.md` §6.1
  allows, through the one visibility function, and never in a notice or another person's export.
- **Everything personal of an account is removed by `People.deletePerson`** (`src/sovereign/people.ts`), which keeps only the name on the shared
  record, safe to run twice. **A new table is handled there, and exported and imported, in the same change,** with a test that seeds one of each.
- **Every row of a group carries `household_id`, and the permission is in the statement:** for a list, its items and its products, being on the list
  (`list_member`, `onList` in `src/access/membership.ts`) as a condition of the same query (`DESIGN.md` §5.2, RFC 0004), never checked first and then
  touched; a list's Admin's operation adds the role to it. **A person's Inventory and own categories are their account's alone:** the statement names
  the group whose `own_of` is the session's account (`ownerOf`), and no pull hands an `inventory_item` to anyone else (`DESIGN.md` §8.8). **A card is a list's equal** (`card_member`, `onCard`, §7.7). Anything a change points at must be the same group's, in the same statement. **A refusal reads as not found.** A route, operation, mutation or stream finds the session first,
  checks `Origin` on a write, is listed in `src/access/routes.ts`, and has a test calling it as a second person.
- **What people write is encrypted in the browser** (`DESIGN.md` §13, RFC 0001): names, notes, prices, shops and barcodes (and a list's icon and colour, a card's fields, an Inventory item's name and note), under the list's
  keys (derived from the group's, RFC 0004; Inventory's from the group's too, given to nobody, and a card's of its own), through `src/keys/` on `@sovereignfs/sdk`, never Shopper's own cipher. **The server never decrypts, shows or logs them,** and they are never in
  a `WHERE`, `ORDER BY` or index. A product's identity on a list is its **name key** (`DESIGN.md` §13.3), made in the browser, never its name.
  What the server must hold itself (a person's name and email, an invitation's email, credentials) is sealed through `src/crypto/sealed.ts`
  (§13.4). A table that adds such a field adds it to §13.1's or §13.4's table and its registry test in the same change. **The words "not yet
  audited" go wherever Shopper describes its encryption.**
- **Lists, items, products, categories, a list's categories, Inventory items, cards and their links to lists, shops, trips and trip lines are written only through the one path:** an action in `src/actions/` makes the
  mutation, and `src/sync/apply.ts` applies it, re-checking membership and limits, merging field by field, folding duplicates (`src/sync/fold.ts`), in
  one short transaction that increments the group's `seq`. A replayed mutation writes nothing. The property tests pass.
- **Changes merge by field;** a field's later write wins; an edit restores a deleted row; **the first tick stands** (and, from phase 2, a second makes no trip line);
  the same product twice on a list, or open twice on one list, folds into one, recorded as an alias. Nothing anyone typed is thrown away: a
  refused change goes to Couldn't sync, never to nowhere.
- **A list's or a card's people, roles, invitations and deleting it are online operations** (`/api/ops`), decided by the server at once. They are not queued offline.
- **The live stream carries signals only** (`{household, seq}`), never a row; the device pulls through `/api/sync`. The hub is in the process;
  `LISTEN/NOTIFY` is not used.
- **Quantities are canonical decimal strings and money is integer minor units,** calculated in `src/quantity/`; no binary float touches either. One
  figure has one implementation, pure, shared by the browser, the server and the tests (suggestions, totals, unit prices, aisle order).
- **The device's store is per account and holds only the lists and cards the account is on, and its own Inventory;** it is deleted at sign-out. **The service worker caches the shell
  only,** by allow-list; no page or answer with a person's data is ever in a cache.
- **Notices are raised in the change's transaction or by the digest job, never for the person who acted.** Mail goes
  through `mail_outbox`, in the background; no address or content is logged.
- **An invitation token is random, stored only as its hash, compared in constant time,** single-use and expiring; every invalid link shows the same
  page.
- **A job claims its work in the database** and is safe to run twice and from two processes.
- **Logs hold no item, product, list, household, shop or person names, notes, prices or addresses:** an id and a kind of failure.
- **The database has three forms and two dialects:** a schema and migrations per dialect, generated with `pnpm db:generate`, never written by hand or
  `push`ed; standard SQL, values bound; no `LISTEN/NOTIFY`, trigger, extension or foreign key; every deletion names what it deletes, in a transaction;
  short transactions, nothing held across a call to core or SMTP. A data-layer test runs on sqld, a `file:` database and PostgreSQL. **Tests read
  `SHOPPER_TEST_*` and never the app's variables.**
- **A released migration is never edited:** a fix is a new migration.
- **Credentials (core's refresh token) are stored only through `src/crypto/`** (envelope encryption under `SHOPPER_ENCRYPTION_KEY`). Secrets never
  appear in an error, a log, a URL or the browser.
- **The manifest is the one copy** (`sovereign.manifest.json`) of what an instance reads. `pnpm manifest:check` passes, and the image is built with
  `pnpm exec sovereign-manifest docker-args`. The port is 3007 everywhere.
- **Environment variables carry the prefix `SHOPPER_`,** declared once through `@sovereignfs/config`; every one is in `.env.example`; every limit is a
  setting with a default; the server refuses to start on a wrong setting; no secret has a default; never `NEXT_PUBLIC_*` for a value that varies at
  run time.
- **The design system is imported from `@sovereignfs/ui` directly,** pinned exactly; style with `--sv-*` tokens only; Hanken Grotesk served by the
  app. **Reusable UI is built in `@sovereignfs/ui` in `sovereign`, released, then used** (epic 16), never forked here.
- **Never fork a navigation decision by viewport;** fork only what is rendered.
- **No third-party loads and no third-party requests from the browser.** What people write is rendered as text, never as HTML. A lookup by barcode
  (phase 4) is made by the server.
- **User-facing words are "list", "item", "catalog", "Inventory", "Home", "card", "loyalty card", "trip", "shop", "bought", "basket", "shopping", "Admin", "Member", "app"**
  (`DESIGN.md` §4), never "household" or "group" (RFC 0004: the group is never shown), "ledger", "purchase transaction", "owner", "viewer",
  "editor", "tenant", "client" or "plugin".
- **Next.js tracks the latest stable release.** Read the guide bundled with the installed version (`node_modules/next/dist/docs/`) before writing Next
  code.
- **TypeScript is strict.** No `any` without a comment; prefix an intentionally unused identifier with `_`; never disable a lint rule inline without a
  comment.

## pnpm

As Tusk's: `pnpm install --frozen-lockfile` for every routine install; `pnpm-workspace.yaml` carries pnpm's settings and the Dockerfile copies it;
pnpm refuses a release less than a day old and an install script nobody decided on; an exception in `minimumReleaseAgeExclude` only for a package of
ours, exact-pinned. Never accept pnpm's offer to add one.

## Commands

Tusk's set is brought by Milestone A, and this list is where each is written as it lands. Until a command is here, `verify` for it means what the
task's "Accepts when" says.

| Command                   | What                                                                                                                                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                | The app on port 3007                                                                                                                                                                                              |
| `pnpm build`              | The production build, a standalone server                                                                                                                                                                         |
| `pnpm typecheck`          | `next typegen && tsc --noEmit`                                                                                                                                                                                    |
| `pnpm format:check`       | Prettier over everything (`pnpm format` writes); the documents are wrapped at 150 columns                                                                                                                         |
| `pnpm lint`               | ESLint, strict TypeScript and jsx-a11y (`pnpm lint:fix` fixes)                                                                                                                                                    |
| `pnpm test`               | Vitest, files one after another                                                                                                                                                                                   |
| `pnpm seed`               | Three development accounts with shared and own lists, items and a link (`-- --reset` makes them again, `-- --remove` takes them away; local databases only)                                                       |
| `pnpm manifest:check`     | `sovereign-manifest check`: `sovereign.manifest.json` against the contract's schema (`src/sovereign-manifest.test.ts` holds it to the code)                                                                       |
| `scripts/deploy-check.sh` | Brings each setup of `deploy/` up from nothing in Docker, as an instance would host it (`SHOPPER_IMAGE=shopper:ci`; build with `eval "docker build $(pnpm exec sovereign-manifest docker-args) -t shopper:ci ."`) |
| `pnpm icons`              | The PNG icons, made again from `public/icons/icon.svg` (committed; needed only if the mark changes)                                                                                                               |

## Layout

`DESIGN.md` §5.1 is where things go as the app is built: `app/` for routes, `src/` for everything else, tests beside the code. Directories are made
when a task needs them.
