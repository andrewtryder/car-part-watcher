# Phase 3 — Specialist Ergonomics (Optional Follow-Up)

This document outlines a clean architectural proposal for higher-impact
specialist ergonomics. It is intentionally NOT scoped into Phase 1–2 so the core
ops-console work ships without over-reach.

## 1. Run/Date grouping + collapsible noise buckets on `/new-parts`

**Problem**: High-volume feeds dump every minor metadata edit as its own card,
causing signal-to-noise collapse.

**Proposal**:

- Group notifications by `searchRunId` (i.e. by run) under a collapsible bucket
  header showing run start time, new count, and changed count.
- Within each run, further bucket changes by severity:
  - `price` changes → expanded by default (high signal)
  - `grade` / `damageCode` / `description` → collapsed by default
  - `imageUrl` / `photoUrl` / `quoteUrl` → excluded entirely (already handled in
    Phase 1.4 ingestion-level diff filtering)
- Each bucket header shows a count and a "Show all / Collapse" toggle.
- Keyboard: `j`/`k` moves focus between bucket headers; `Enter`/`Space`
  expands/collapses.

**Files affected**: `web/src/Inbox.tsx`, `web/src/styles.css` **Backend**: None
required — grouping is client-side on `searchRunId`.

## 2. Compact table view toggle on `/new-parts`

**Problem**: Card layout consumes vertical space, slowing high-volume triage.

**Proposal**:

- Add a `View` toggle in the Inbox filter toolbar: `Cards` (default) | `Table`.
- Table view renders each notification as a row: thumbnail, title, price, stock
  #, grade, damage, recycler, watch, and date — all right-aligned numerics with
  `tabular-nums`.
- Toggle persists in `localStorage` (key `car-part-watcher:inbox-view`).
- Reuses the same `Notification[]` data; no backend change.

**Files affected**: `web/src/Inbox.tsx`, `web/src/styles.css` **Backend**: None.

## 3. Slide-over part detail drawer with `j`/`k` navigation

**Problem**: Opening each listing in a new tab breaks triage flow.

**Proposal**:

- Clicking a notification title opens a slide-over drawer (right side,
  `position: fixed`, `inset-y-0`, `w-full max-w-[640px]`) instead of navigating
  away.
- Drawer contains: larger photo preview (lightbox-ready), full change history
  from `listing_changes`, stock #, grade, damage, recycler, and both `Photos` /
  `Request Quote` links.
- `j` / `k` keyboard navigation moves focus to the previous/next notification in
  the current filtered set and refreshes the drawer content without re-mounting.
- `Escape` closes the drawer and returns focus to the triggering card.

**Files affected**: `web/src/Inbox.tsx` (new drawer component),
`web/src/styles.css` **Backend**: None required — drawer reads existing
`Notification` payload + `listing_changes` via `/api/watches/:id/listings`.

## Implementation sequencing (when ready)

1. Add the compact table toggle first (lowest risk, pure CSS + data reuse).
2. Add run/date grouping with collapsible buckets.
3. Add the slide-over drawer with `j`/`k` navigation last (highest interaction
   complexity; verify focus management).
