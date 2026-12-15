# Execution Plan — Tab-Switch / Auto-Save Data-Loss Fix
> Historical execution snapshot. Current save behavior and the separate reviewer poll/comment race must be re-audited before reuse.


**Status: NOT CODED. This is a literal spec for the executor (4.6). Implement exactly as written.**

**Owner context:** Writers lose work when this breaks. This is the document auto-save + tab-switch flush path in the AI writing tool. Treat as sensitive — correctness over cleverness. Do not refactor anything outside the edits listed here.

---

## 0. Branch & baseline (do this first)

- Base branch: **`main`** at tip `d992d23` (current prod). All line numbers below are against this commit.
- Create a NEW branch: `fix/save-race-dirty-ref`.
- **Do NOT build on `fix/flush-pending-save-race` / PR #94.** That PR is superseded by this plan — its `hadPendingTimeout` hack is replaced by the dirty-ref in Phase 1. After this lands, close PR #94 unmerged.
- Files you will touch (only these):
  - `src/components/editor/Editor.tsx`
  - `src/app/api/documents/[id]/tabs/[tabId]/content/route.ts` (Phase 3 only)
  - `src/app/doc/[id]/page.tsx` (Phase 3 only — thread one prop)

---

## 1. Root cause (why the fix looks like this)

The dirty signal is `saveStatus` (a React state) read through `saveStatusRef`. It is **not monotonic**: `saveDocument` sets it to `"saved"` on PUT success (Editor.tsx:780) using content captured when the save *started*. If the writer types while that PUT is in flight, `onUpdate` sets `"unsaved"` — then the older PUT resolves and flips it back to `"saved"`, even though the editor now holds newer, unsent content.

**Four independent save gates all read this raceable signal**, so all four skip when it lies:
1. `flushPendingSave` (tab switch) — Editor.tsx:575 `if (saveStatusRef.current === "saved") return;`
2. **60s hard-cap auto-save** — Editor.tsx:987 `if (saveStatusRef.current === "unsaved")` — this is the backstop that is *supposed* to cap loss at 60s. When the race lies, it also skips. **This is why 3+ minutes were lost, not ≤60s.**
3. `visibilitychange` (browser-tab-away) — Editor.tsx:1003 `if (saveStatusRef.current === "saved") return;`
4. Unmount cleanup — Editor.tsx:616 `if (saveStatusRef.current !== "saved")`

Compounding (confirmed in prod logs):
- Save latency is **5–12 seconds** on prod (not ~300ms). Overlap windows are huge.
- `saveDocument` has **no in-flight lock** (Editor.tsx:726-820) → concurrent saves.
- The PUT route does plain last-writer-wins `db.update(tabs).set({content})` with **no concurrency check** (route.ts:391-397). The shrink check (route.ts:367-378) only *warns*.
- Prod log evidence (incident tab `9ddgTDA6NPKO`, 2026-08-10 06:58): editor mounted with **11,170 bytes**, a `tab-switch` flush wrote **5,335 bytes** over it, and every later mount reloaded 5,335. Over half the document destroyed by a flush writing older/smaller content.

**Fix strategy:** (Phase 1) make the dirty signal monotonic and route all four gates through it; (Phase 2) serialize saves so a client's own saves can't reorder; (Phase 3) reject stale cross-instance overwrites on the server.

Phase 1 alone fixes the reported multi-minute revert. Phases 2–3 close the overwrite/concurrency tail. Ship Phase 1 first; Phases 2–3 can be the same PR or a follow-up, but do NOT skip them.

---

## PHASE 1 — Monotonic dirty ref (PRIMARY, self-contained)

All edits in `src/components/editor/Editor.tsx`. Keep every existing `setSaveStatus(...)` call unchanged — `saveStatus` still drives the UI indicator. We are only adding a parallel, authoritative dirty ref and repointing the four gates at it.

### 1.1 Declare the ref
After the `saveTimeout` ref (line 134):
```ts
  const saveTimeout = useRef<NodeJS.Timeout | null>(null);
```
add:
```ts
  // Authoritative "there is unsaved content" flag. Unlike saveStatus (a React
  // state that a completing in-flight PUT can race back to "saved"), this is
  // monotonic: set true on every edit, cleared ONLY when a save actually
  // captures the content being sent. Every save gate reads this, never saveStatus.
  const hasUnsavedEdits = useRef(false);
```

### 1.2 Set dirty on edit — `onUpdate` (line 205-213)
Change:
```ts
    onUpdate: ({ editor }) => {
      if (!isOwner) return;
      setSaveStatus("unsaved");

      if (saveTimeout.current) clearTimeout(saveTimeout.current);
      saveTimeout.current = setTimeout(() => {
        saveDocument(editor.getJSON());
      }, 60_000);
    },
```
to:
```ts
    onUpdate: ({ editor }) => {
      if (!isOwner) return;
      hasUnsavedEdits.current = true;
      setSaveStatus("unsaved");

      if (saveTimeout.current) clearTimeout(saveTimeout.current);
      saveTimeout.current = setTimeout(() => {
        saveDocument(editor.getJSON());
      }, 60_000);
    },
```

### 1.3 Set dirty on programmatic edits — `triggerSave` (line 1046-1051)
Change:
```ts
  const triggerSave = useCallback(() => {
    if (!editor) return;
    setSaveStatus("unsaved");
    if (saveTimeout.current) clearTimeout(saveTimeout.current);
    saveTimeout.current = setTimeout(() => {
      saveDocument(editor.getJSON());
    }, 500);
```
to:
```ts
  const triggerSave = useCallback(() => {
    if (!editor) return;
    hasUnsavedEdits.current = true;
    setSaveStatus("unsaved");
    if (saveTimeout.current) clearTimeout(saveTimeout.current);
    saveTimeout.current = setTimeout(() => {
      saveDocument(editor.getJSON());
    }, 500);
```

### 1.4 Clear dirty when the save captures content — `saveDocument` (line 726+)
Two edits inside `saveDocument`:

(a) Clear at snapshot time. Right after `const contentStr = JSON.stringify(content);` (line 731), add:
```ts
      // Clear at snapshot time, NOT on completion. Any edit that lands during
      // the in-flight PUT re-sets this to true via onUpdate, so it can never be
      // lost by a racing completion. This is the whole point of the ref.
      hasUnsavedEdits.current = false;
```

(b) Re-arm dirty on save FAILURE so the content is retried. In BOTH failure branches, set the ref back to true:
- In the non-2xx branch, next to `setSaveStatus("unsaved");` (line 795), add `hasUnsavedEdits.current = true;`
- In the `catch` branch, next to `setSaveStatus("unsaved");` (line 808), add `hasUnsavedEdits.current = true;`

> Correctness note for executor: (b) is mandatory. Without it, a failed save leaves dirty=false and the content is never retried by any gate — a silent loss. Do not skip.

### 1.5 Repoint the four gates
Replace each gate's `saveStatusRef` read with the dirty ref:

1. `flushPendingSave` line 575:
   `if (saveStatusRef.current === "saved") return;`
   → `if (!hasUnsavedEdits.current) return;`

2. Hard-cap interval line 987:
   `if (saveStatusRef.current === "unsaved") {`
   → `if (hasUnsavedEdits.current) {`

3. `visibilitychange` handler line 1003:
   `if (saveStatusRef.current === "saved") return;`
   → `if (!hasUnsavedEdits.current) return;`

4. Unmount cleanup line 616:
   `if (saveStatusRef.current !== "saved") {`
   → `if (hasUnsavedEdits.current) {`

> Leave the `trace(...)` calls and their `saveStatus: saveStatusRef.current` fields as-is — they are diagnostics, harmless to keep.
> Do NOT delete `saveStatusRef` or its sync effect (line 126-127) — the poll/conflict logic at lines 872-915 still uses it and is out of scope.

### 1.6 Phase 1 done-check
- The word `saveStatusRef` should now appear ONLY in: the declaration+sync (126-127), the poll/conflict block (~872-915), and trace payloads. It must NOT appear in any of the four save gates.
- `hasUnsavedEdits.current` set true in exactly 2 places (onUpdate, triggerSave), set false in exactly 1 place (saveDocument snapshot), set true again in exactly 2 failure branches.

---

## PHASE 2 — Serialize client saves (no overlap / no reorder)

Prod latency is 5–12s; hard-cap + flush + unmount saves overlap and can land out of order. Coalesce so only one PUT is ever in flight and the LAST requested content always wins.

All edits in `Editor.tsx`, inside/around `saveDocument`.

### 2.1 Refs (declare next to `hasUnsavedEdits`)
```ts
  const saveInFlight = useRef(false);
  // Latest save requested while a PUT was in flight. Coalesced: only the most
  // recent content is queued; forceVersion is OR-ed so a Ctrl+S/tab-switch
  // snapshot request is never dropped by a plain debounce save.
  const pendingSave = useRef<{ content: object; opts?: { forceVersion?: boolean; reason?: string } } | null>(null);
```

### 2.2 Guard + drain in `saveDocument`
At the very top of the `saveDocument` callback body (before `const reqId = newId();`), add:
```ts
      if (saveInFlight.current) {
        // Coalesce: keep the newest content; preserve any forceVersion intent.
        const mergedForce = !!(pendingSave.current?.opts?.forceVersion || opts?.forceVersion);
        pendingSave.current = {
          content,
          opts: { ...opts, forceVersion: mergedForce },
        };
        return;
      }
      saveInFlight.current = true;
```
Then wrap the existing `try { ... } catch { ... }` body so that a `finally` releases the lock and drains the queue. Change the existing `try`/`catch` to `try`/`catch`/`finally`, adding:
```ts
      } finally {
        saveInFlight.current = false;
        const queued = pendingSave.current;
        if (queued) {
          pendingSave.current = null;
          // Drain the coalesced save. Fire-and-forget; it re-enters the guard.
          void saveDocument(queued.content, queued.opts);
        }
      }
```

> Interaction with Phase 1: the dirty ref is cleared at snapshot time for the save that actually runs. A coalesced (queued) request does not clear it until it runs — correct, because that content is still unsaved.
> `flushPendingSave` awaits `saveDocument`. With serialization, if a save was in flight the flush's call coalesces and returns immediately (resolved), and the queued drain runs after. That is acceptable: the content is captured in `pendingSave` and will be written. Do NOT try to make flush await the drain — keep it simple.

---

## PHASE 3 — Server-side stale-write rejection (cross-instance / stale-mount)

Protects against a second editor instance / second browser window / stale mount writing OLD content over NEW (the 11,170→5,335 prod event). Mechanism: optimistic concurrency on `updatedAt`.

### 3.1 Client: thread the last-known server updatedAt into the PUT
The client already tracks `lastSavedServerUpdatedAtRef` (Editor.tsx:133), set from PUT/poll responses. It also needs a baseline from the INITIAL load, or the check never engages on first edits.

- `Editor.tsx`: add a prop `initialUpdatedAt?: string | null` to `EditorProps`. On mount, seed the ref:
  ```ts
  useEffect(() => {
    if (initialUpdatedAt) lastSavedServerUpdatedAtRef.current = initialUpdatedAt;
  }, [initialUpdatedAt]);
  ```
- In `saveDocument`, add the base to the payload for owner content saves (not comment-mark-only):
  ```ts
  if (isOwner && !opts?.commentMarkOnly && lastSavedServerUpdatedAtRef.current) {
    payload.baseUpdatedAt = lastSavedServerUpdatedAtRef.current;
  }
  ```
- `src/app/doc/[id]/page.tsx`: pass `initialUpdatedAt={activeTab?.updatedAt ?? null}` where `<Editor>` is rendered (near `initialContent={activeTabContent}`, ~line 780). `handleTabSwitch` already fetches `fresh.updatedAt` into `tabs` state (page.tsx:279), so the remounted editor gets the correct baseline.

### 3.2 Server: reject stale writes
In `route.ts` PUT handler, AFTER the tab is loaded and BEFORE the `db.update(tabs)` (line 391), add:
```ts
  // Optimistic concurrency: reject a write whose baseline is older than what's
  // stored. Prevents a stale editor instance / second window from clobbering
  // newer content (lost update). Only for owner content saves — comment-mark
  // and forced snapshots are exempt (deliberate writes). tab.updatedAt is
  // seconds-precision; compare as epoch seconds.
  const baseUpdatedAt = typeof body.baseUpdatedAt === "string" ? body.baseUpdatedAt : null;
  if (isOwner && !commentMarkOnly && !forceVersion && baseUpdatedAt && tab.updatedAt) {
    const baseSec = Math.floor(new Date(baseUpdatedAt).getTime() / 1000);
    const storedSec = Math.floor(new Date(tab.updatedAt).getTime() / 1000);
    if (storedSec > baseSec) {
      warnTrace("tab.put.stale.reject", {
        ...entryLog,
        baseUpdatedAt,
        storedUpdatedAt: new Date(tab.updatedAt).toISOString(),
      });
      return NextResponse.json(
        { error: "Stale write rejected", conflict: true, updatedAt: new Date(tab.updatedAt).toISOString() },
        { status: 409 }
      );
    }
  }
```

### 3.3 Client: handle the 409
In `saveDocument`'s non-2xx branch (line ~795), before the generic error handling, special-case `res.status === 409`: do NOT set `saveError` as a hard failure; instead surface the existing conflict path. Minimal safe behavior: set `hasUnsavedEdits.current = true` (so we retry after re-syncing) and trigger the poll/conflict banner already wired at lines 872-915 / 1185. Do not silently drop.

> `forceVersion` saves (Ctrl+S, tab-switch flush) are exempt from the stale check by design — they are deliberate "save this state" gestures. This means the tab-switch flush can still overwrite; that overlap is instead handled by Phase 1 (only fires when genuinely dirty) + Phase 2 (serialized). Accept this; do not add the check to forced saves without a separate discussion.

---

## PHASE 0 — Diagnostic to confirm before/after (do alongside Phase 1)

The prod logs showed TWO `flushPendingSave.start` events 1.5s apart for one tab interleaved with a fresh mount — a possible double-mounted editor. Confirm or rule out:
1. Check `next.config.*` for `reactStrictMode` (dev double-invoke is expected in dev, NOT prod — do not chase a StrictMode artifact).
2. Grep `handleTabSwitch` call sites in `page.tsx` — confirm it cannot fire twice per switch (e.g. rapid double-click, or an effect re-run).
3. Confirm the `<Editor>` is keyed per tab so the old instance unmounts before the new mounts.

If double-mount is real in prod, Phase 3's cross-instance CAS covers the data-loss; note it in the PR. This phase is investigation only — no code change unless it finds a concrete double-fire, in which case add a guard and describe it in the PR.

---

## Verification (required before PR — do not skip)

**Build/lint (per repo rule):**
```
npm run build   # must exit clean, no TS errors (Turbopack dev does NOT catch all)
npm run lint    # errors only; warnings ok. If errors: npm run lint:fix then re-check
```

**Manual dogfood (the exact repro) on local or a preview:**
1. Open a doc, go to a plots tab, type continuously for >90 seconds (past one hard-cap tick). Watch Network tab: a PUT should fire ~every 60s while typing (Phase 1 hard-cap now fires on the dirty ref).
2. Keep typing; within a few seconds of a keystroke, switch to another in-app tab, then switch back. Content must be intact — no revert.
3. Repeat but switch to another BROWSER tab (visibilitychange) and back. Content intact.
4. Ctrl+S then immediately switch tabs. No error banner; content intact.

**Log check (optional, if deploying to staging):** query client-event traces for the test doc/tab and confirm:
- `client.save.start` `bytes` never drops sharply on a `reason=tab-switch` save.
- Hard-cap saves appear during continuous typing (proves the dirty ref re-enables the backstop).

---

## Out of scope — DO NOT TOUCH

- Prompt files, plot-scan, narrative-scan, any AI route.
- The poll / conflict-banner logic beyond the minimal 409 handling in 3.3 and leaving `saveStatusRef` intact for it.
- The 5-min version-snapshot throttle / duplicate guard in `route.ts` (`maybeCreateTabVersion`).
- The `saveStatus` UI indicator behavior.
- Do not delete `saveStatusRef` or its sync effect.

---

## PR / handoff notes

- Title: `fix(editor): monotonic dirty-ref + save serialization + stale-write reject`
- In the PR body, state: supersedes PR #94 (close it); Phase 1 fixes the reported multi-minute revert; Phases 2–3 close the concurrency/overwrite tail; include the Phase 0 finding.
- Deploy is via GitHub webhook on merge to `main` (no terminal deploy logs). Confirm by exercising the repro on the live app after merge, not by watching push output.

**Reminder: this document is the spec. Implement it literally. If any step conflicts with what you find in the code, STOP and flag it rather than improvising.**
