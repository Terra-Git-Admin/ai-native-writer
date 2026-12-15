# Save Cadence + Click-Away Save — Plan
> Historical execution snapshot. Re-audit current editor save behavior before reuse.


**Status: NOT CODED.** Locked spec for the executor. Single file changes.
**Date:** 2026-08-06
**Project:** ai-native-writer

---

## Goal

1. Autosave the doc **every 1 minute** instead of every 3 minutes — including while the writer types non-stop.
2. Save immediately when the writer **switches away from the browser tab / minimizes** (click-away), instead of waiting for the timer.
3. **No change** to version-history cadence: keep "one snapshot per 5 min, or immediately on force-save (Ctrl+S / AI-apply)." This is already the server behavior — do not touch it.

---

## Audit summary (why these edits, grounded in current code)

Verified against `src/components/editor/Editor.tsx` and
`src/app/api/documents/[id]/tabs/[tabId]/content/route.ts`.

- Content save is `await`ed and durable before the HTTP response (`route.ts:390-402`).
- Non-2xx is surfaced, not masked as saved (`Editor.tsx:788-805`) — old silent-failure bug is fixed.
- Version snapshot is non-fatal try/catch (`route.ts:411-427`).
- **Data-loss window #1 (fixed by Edit 1 + Edit 2):** the debounce resets on every keystroke, so a non-stop typist is only saved by the 5-min hard cap. Both the debounce AND the hard cap must drop to 1 min to truly save every minute.
- **Data-loss window #2 (fixed by Edit 3):** no `visibilitychange`/`blur` handler exists — click-away does nothing until the timer fires.
- **Data-loss window #3 (OUT OF SCOPE, noted):** page-close (`beforeunload`/`pagehide`) does not reliably save — a normal `fetch` is killed during teardown. Would need `navigator.sendBeacon`. Not requested; flag for follow-up.

Version history: server throttles to 1 snapshot / 5 min per (doc,tab) at `route.ts:82-88`, `forceVersion` bypasses it. **Already matches the requirement — no backend change.**

---

## Edits — all in `src/components/editor/Editor.tsx`

### Edit 1 — typing debounce 3 min → 1 min

Location: `onUpdate` handler, currently line ~210-212.

```ts
// BEFORE
      saveTimeout.current = setTimeout(() => {
        saveDocument(editor.getJSON());
      }, 180_000);

// AFTER
      saveTimeout.current = setTimeout(() => {
        saveDocument(editor.getJSON());
      }, 60_000);
```

### Edit 2 — hard-cap-while-typing 5 min → 1 min

Location: the "Force-save every 5 minutes" effect, currently line ~982-992.
Update the comment too so it stays accurate.

```ts
// BEFORE
  // Force-save every 5 minutes even if the writer never stops typing.
  // Caps the maximum data-loss window regardless of debounce state.
  useEffect(() => {
    if (!editor || !isOwner) return;
    const interval = setInterval(() => {
      if (saveStatusRef.current === "unsaved") {
        saveDocument(editor.getJSON());
      }
    }, 300_000);
    return () => clearInterval(interval);
  }, [editor, isOwner, saveDocument]);

// AFTER
  // Force-save every 1 minute even if the writer never stops typing.
  // Caps the maximum data-loss window regardless of debounce state.
  useEffect(() => {
    if (!editor || !isOwner) return;
    const interval = setInterval(() => {
      if (saveStatusRef.current === "unsaved") {
        saveDocument(editor.getJSON());
      }
    }, 60_000);
    return () => clearInterval(interval);
  }, [editor, isOwner, saveDocument]);
```

### Edit 3 — save on click-away (`visibilitychange` only)

Add a NEW `useEffect`. Place it directly after the hard-cap effect (after
Edit 2's block, ~line 992). Mirrors the tab-switch flush: **non-forced**
snapshot (does NOT force a version — avoids flooding the 5-min window),
and only fires when there is genuinely unsaved work.

```ts
  // Save when the writer leaves the current view without switching in-app
  // tabs — e.g. switches to another browser tab, or minimizes the window.
  // Non-forced (no version snapshot forced — the 5-min throttle still governs
  // version history). Guarded by the unsaved check so a background/foreground
  // flip with no edits sends nothing.
  useEffect(() => {
    if (!editor || !isOwner) return;
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") return;
      if (saveStatusRef.current === "saved") return;
      if (saveTimeout.current) {
        clearTimeout(saveTimeout.current);
        saveTimeout.current = null;
      }
      saveDocument(editor.getJSON(), {
        forceVersion: false,
        reason: "leave-away",
      });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () =>
      document.removeEventListener("visibilitychange", onVisibility);
  }, [editor, isOwner, saveDocument]);
```

**Known limit of `visibilitychange` only (accepted by Vikas 2026-08-06):**
clicking to another *application window* while the browser tab stays visible
may not fire `visibilitychange` on some OS/browsers. Switching browser tabs
and minimizing are covered. If click-to-another-app coverage is later needed,
add a `window` `blur` listener calling the same handler.

---

## Files

- **Changed:** `src/components/editor/Editor.tsx` (Edits 1, 2, 3).
- **NOT touched:** the content route, `maybeCreateTabVersion`, version retention, GCS backup loop — all correct as-is.

---

## Pre-push checklist (per project rules)

1. `npm run build` — must exit clean (Turbopack dev misses TS errors).
2. `npm run lint` — errors only; the pre-existing `auth.ts` / `index.ts` Proxy-line warnings are not ours, do not touch.
3. Feature branch `feat/save-cadence-1min` → `gh pr create`. Never commit to `main`.

---

## Verification — browser dogfood on prod (chosen method)

Prod: https://ai-native-writer-936494534526.asia-south1.run.app/

After deploy, open a doc as the owner and, with DevTools → Network open:

1. **1-min debounce:** type, stop, wait ~60s → confirm exactly one
   `PUT .../content` fires and the save-status indicator flips to "saved".
2. **1-min hard cap:** type continuously for ~70s (keep a key firing) →
   confirm a `PUT` lands around the 60s mark even though you never stopped.
3. **Click-away:** type, then switch to another browser tab → return →
   confirm a `PUT` fired at the moment of switching (Network shows it before
   the debounce would have elapsed).
4. **Version cadence unchanged:** make edits over ~6 min without Ctrl+S →
   confirm version history gains at most ~1 entry per 5 min. Ctrl+S → a new
   version appears immediately.
5. **Failure surfacing:** confirm no PUT is silently marked saved — a non-2xx
   should show the save-error state, not "saved".

Optional deeper check (needs gcloud re-auth — billed, ask first): grep Cloud
Run logs for `tab.put.ok`, `tab.version.created`, `tab.version.throttled`,
`client.save.ok` to confirm writes land on disk and throttling behaves.

---

## Out of scope (flag for follow-up)

- **Page-close durability (data-loss window #3):** switch the unmount/close
  path to `navigator.sendBeacon` so closing the browser with a pending edit
  inside the 1-min window still persists. Not part of this change.
