# Tab-Switch Save Bug — Audit & Review Doc
> Historical audit snapshot. Do not confuse it with the still-open reviewer poll/comment-save race.

## For: claude-4.8 (or senior engineer) to audit, challenge, and improve the fix

---

## 1. The Bug — Verbatim User Report

**Scriptwriter: Ashirwad Gogoi** (document owner). Words used in Slack:

> "Never closed Chrome tab. Wrote some stuff for the AI assistant to help write the new plots. Wrote the new plots. Switched tabs to Predef. Switched tab back, plots had reverted."

**Vikas (product)** followed up:
> "time interval between writing and switching tabs — as in how long were you writing"

**Ashirwad:**
> "Shouldn't matter, right? Switching tabs saves anyway, it shows in the top left. But yeah, would've taken me longer than 3 mins to write right?"

**Vikas observed** (while looking at the doc):
> "user switched tabs - expecting it to be saved; the save was not made. revision history is also around 30 min ago"

**Vikas's direction during debugging:**
> "no you need to go deeper. this is a new issue so keep that in mind."
> "are you sure? also why is version history close to 30 min ago? if content was getting updated, the revision history should have triggered a new save"

**Key user assertion**: switching tabs is KNOWN to save — the UI confirms it ("it shows in the top left"). The revert means that flush-on-switch **silently skipped** a save it should have made.

---

## 2. Exact Sequence That Caused the Revert

1. **AI generates plots**: `applyToTab` (same-tab) → `editorRef.current?.setFullContent(content)` → triggers `onUpdate` (sets 60s debounce) → then `triggerSave()` clears the 60s, sets 500ms debounce
2. **500ms fires** → `saveDocument()` → content saved → `setSaveStatus("saved")` — **but `saveTimeout.current` was already cleared at step 1** (no ongoing timer)
3. **Ashirwad types manually on top of the AI-applied plots** → `onUpdate` fires → `setSaveStatus("unsaved")` → new 60s debounce set (`saveTimeout.current` now non-null)
4. **Hard cap interval fires** (every 60s, PR #93 reduced from 5min → 1min) → sees `saveStatus === "unsaved"` → calls `saveDocument()` → sets `setSaveStatus("saving")`
5. **Ashirwad types during the ~300ms API round-trip** → `onUpdate` fires → `setSaveStatus("unsaved")` AND new 60s timer set (`saveTimeout.current` reset)
6. **Hard cap save completes** → `setSaveStatus("saved")` — **RACES** with and overwrites the "unsaved" set in step 5
7. **Ashirwad switches to Predef tab** → `flushPendingSave()` is called by `handleTabSwitch`
8. **Old `flushPendingSave` (before fix)**:
   - Captured `hadPendingTimeout = !!saveTimeout.current` AFTER clearing the timer → but `saveTimeout.current` was the 60s timer set in step 5 (pending, not yet fired) → `hadPendingTimeout = true` in the FIXED version
   - **BUG**: old code saw `saveStatusRef.current === "saved"` (from step 6 race) and returned early → **save skipped**
9. **`handleTabSwitch` fetches fresh content from DB** for Predef tab, then on switch-back fetches fresh content for Plots tab → **loads pre-step-3 content** → appears "reverted"

**Why revision history was 30 min old**: The auto-save that completed in step 6 only updates `tabs.content` and then runs `maybeCreateTabVersion` — which has a 5-min throttle + duplicate guard. If the AI-applied content was already the most recent snapshot (step 2 saved it), the step 6 save hits the duplicate guard and creates no new version row. The manual typing in step 3 was lost and never versioned.

---

## 3. The Fix — What Was Changed

**File**: `D:/plotpix/ai-native-writer/src/components/editor/Editor.tsx`
**Branch**: `fix/flush-pending-save-race`
**PR**: #94
**Commits**: `acba540`, `a21b209`

### Change 1: `flushPendingSave` (line ~568)

**Before** (reconstructed — the exact original wasn't saved):
```javascript
async flushPendingSave() {
  if (!editor || !isOwner) return;
  if (saveTimeout.current) {
    clearTimeout(saveTimeout.current);
    saveTimeout.current = null;
  }
  if (saveStatusRef.current === "saved") return;  // BUG: misses race
  await saveDocument(editor.getJSON(), { forceVersion: false, reason: "tab-switch" });
}
```

**After (current code)**:
```javascript
async flushPendingSave() {
  if (!editor || !isOwner) return;
  // Capture BEFORE clearing — a pending timeout means onUpdate fired since
  // the last completed save, even if a concurrent save already finished and
  // raced the status back to "saved".
  const hadPendingTimeout = !!saveTimeout.current;
  if (saveTimeout.current) {
    clearTimeout(saveTimeout.current);
    saveTimeout.current = null;
  }
  // Skip only if status is "saved" AND no pending debounce was in flight.
  if (saveStatusRef.current === "saved" && !hadPendingTimeout) return;
  await saveDocument(editor.getJSON(), { forceVersion: false, reason: "tab-switch" });
}
```

### Change 2: `onUpdate` timer callback (line ~210)

Added `saveTimeout.current = null` at the START of the callback:
```javascript
saveTimeout.current = setTimeout(() => {
  saveTimeout.current = null;   // ← added
  saveDocument(editor.getJSON());
}, 60_000);
```

**Why this matters**: Without this, when the 60s timer fires and completes, `saveTimeout.current` still points to the (now-fired) timer object. The next `flushPendingSave` reads `hadPendingTimeout = true` for an already-fired timer — causing an unnecessary extra PUT. With the null assignment, `hadPendingTimeout` only reads `true` when there's a genuinely pending (not yet fired) timer.

### Change 3: `triggerSave` (line ~1053)

Same fix as Change 2:
```javascript
const triggerSave = useCallback(() => {
  if (!editor) return;
  setSaveStatus("unsaved");
  if (saveTimeout.current) clearTimeout(saveTimeout.current);
  saveTimeout.current = setTimeout(() => {
    saveTimeout.current = null;   // ← added
    saveDocument(editor.getJSON());
  }, 500);
}, [editor, saveDocument]);
```

---

## 4. What the Auditor Should Challenge

The 4.8 agent reviewing this should interrogate the following:

### Q1: Is `hadPendingTimeout` the right signal?

The claim is: "a pending timeout means `onUpdate` fired since the last completed save."
**Is this always true?** Consider:
- `triggerSave()` is also called by `applyCommentMark`, `replaceRange`, `removeCommentMark` — not just `onUpdate`. These set a 500ms timer. Does a pending 500ms timer from a comment mark change indicate "unsaved content the user would care about losing on tab switch"? Probably yes — comment marks ARE content changes.
- What if `setFullContent` is called (AI apply) → `onUpdate` fires → 60s timer set → `triggerSave()` fires → clears 60s, sets 500ms → 500ms timer is the pending one → user switches tab immediately. `hadPendingTimeout=true` → save fires. Is the content at that instant what was just AI-applied? Yes. **No issue.**

### Q2: Is `saveStatusRef` lag still a problem?

`saveStatusRef` is updated via:
```javascript
useEffect(() => { saveStatusRef.current = saveStatus; }, [saveStatus]);
```
This lags one render behind `saveStatus`. Could `flushPendingSave` ever read a stale `saveStatusRef.current`?

The race scenario: hard cap fires → `setSaveStatus("saving")` → render queued but not yet committed → `flushPendingSave` reads `saveStatusRef.current === "saved"` (stale). But now `hadPendingTimeout` catches this case — because the 60s timer from `onUpdate` (step 3/5 above) would be pending. So the ref lag is masked by the timeout check. **But what if there's no pending timer?** E.g., if the hard cap fires AND the last `onUpdate` timer has already fired... then `saveTimeout.current = null`, `hadPendingTimeout = false`, `saveStatusRef.current` could be stale "saved" → skip. However, if the hard cap just fired the timer, it called `saveDocument`, which calls `setSaveStatus("saving")` synchronously — so ref would update before flushPendingSave could be called synchronously. In practice this gap is sub-millisecond; user can't switch tabs that fast.

### Q3: Could the fix introduce double-saves?

If `hadPendingTimeout=true` AND `saveStatusRef.current === "saving"` (hard cap mid-flight), `flushPendingSave` calls `saveDocument` again concurrently. Two saves in flight simultaneously.

`saveDocument` uses `setSaveStatus("saving")` at start. There's no mutex/in-flight lock. Two concurrent PUTs could land out of order if the network is weird (e.g., save-A starts, save-B starts, save-B completes first with staler content, save-A completes after with newer content → DB has correct newer content). In practice save-A is always started before save-B and both carry the same `editor.getJSON()` at that instant, so they'd write identical content. **Low risk but worth confirming there's no optimistic-concurrency check on the server side that could reject one of them.**

Looking at the PUT route (`route.ts`): it does a plain `db.update(tabs).set({content, updatedAt})` — no version/ETag check. So two concurrent writes just overwrite each other, last writer wins. Since both have the same content at flush time, it's benign.

### Q4: Does `forceVersion: false` on tab-switch flush mean edits are un-versioned?

`flushPendingSave` calls `saveDocument` with `forceVersion: false`. The server's `maybeCreateTabVersion` will throttle to 1 version per 5 minutes. If Ashirwad wrote for 3 minutes then switched tabs, the tab-switch flush saves the content (the bug is fixed) but might NOT create a version snapshot (if a version was created within the last 5 min by the hard cap auto-save).

The content is safe (it's in `tabs.content`). The version history just might not show it as a separate entry. **This is acceptable behavior** — the primary guarantee is content preservation, not every edit having a version snapshot. But the auditor should confirm this is an intentional tradeoff.

### Q5: What about the `unmount` cleanup (line ~616)?

```javascript
useEffect(() => {
  return () => {
    if (!editor || !isOwner) return;
    if (saveTimeout.current) {
      clearTimeout(saveTimeout.current);
      saveTimeout.current = null;
    }
    if (saveStatusRef.current !== "saved") {
      trace("client.unmount.unsavedWork", { ... });
    }
  };
}, [...]);
```

This fires when the editor component unmounts (tab switch triggers a remount). But `handleTabSwitch` in `page.tsx` calls `flushPendingSave` BEFORE switching — so by the time unmount fires, the flush should have already cleared the pending timer and saved. The unmount cleanup is a last-resort fallback. With the fix, it should rarely (never?) see `saveStatusRef.current !== "saved"` on a deliberate tab switch.

**Question for auditor**: Is there a scenario where the unmount fires BEFORE `flushPendingSave` completes? `handleTabSwitch` awaits `flushPendingSave` — so no, React won't unmount until after the await resolves and `setActiveTabId` is called.

### Q6: The `visibilitychange` handler (PR #93)

```javascript
// line ~994
if (saveStatusRef.current === "saved") return;
```

This handler uses the same ref-based guard. With the same ref lag issue. But `visibilitychange` fires on browser tab switches, NOT in-app tab switches. This handler does NOT check `hadPendingTimeout`. Should it?

**Yes, probably.** If the user Browser-tabs away (switches browser tab, not in-app tab) during the race window, the same content loss could occur. The fix to `flushPendingSave` doesn't help here because `visibilitychange` calls `saveDocument` directly, not `flushPendingSave`.

**This is likely a remaining gap.** The auditor should flag this.

---

## 5. Files Touched

| File | Change |
|---|---|
| `src/components/editor/Editor.tsx` | Three changes: `flushPendingSave`, `onUpdate` timer, `triggerSave` timer |

**Not touched (intentionally):**
- `src/app/doc/[id]/page.tsx` — `handleTabSwitch` was not modified; it correctly awaits `flushPendingSave`
- `src/app/api/documents/[id]/tabs/[tabId]/content/route.ts` — no server changes needed
- `src/components/editor/VersionHistory.tsx` — no changes needed

---

## 6. Build Status

`npm run build` — clean exit, no TypeScript errors.

---

## 7. What the Auditor Should Produce

1. **Confirm or refute** each Q1–Q6 above with reasoning
2. **Flag any additional gaps** in the fix not covered above
3. **Specifically check** whether the `visibilitychange` handler (Q6) needs the same `hadPendingTimeout` guard — and if yes, propose the exact code change
4. **Rate the fix**: Is it correct and complete? Or is there a simpler/more robust approach (e.g., a dedicated `hasUnsavedEdits` ref that `onUpdate` sets to `true` and `saveDocument` resets to `false` — bypassing the status-ref lag entirely)?
5. **Do NOT change anything outside `Editor.tsx`** unless there's a clear bug in another file related to this specific issue

---

## 8. Reference: Key Code Locations

All in `D:/plotpix/ai-native-writer/src/components/editor/Editor.tsx`:

| Symbol | Approx line |
|---|---|
| `onUpdate` (Tiptap, sets 60s timer) | ~205 |
| `saveStatus` state + `saveStatusRef` | ~140 |
| `useEffect` for `saveStatusRef` sync | ~155 |
| Hard cap `setInterval` (every 60s) | ~170 |
| `flushPendingSave` (imperative handle) | ~568 |
| Unmount cleanup | ~616 |
| `visibilitychange` handler | ~994 |
| `triggerSave` | ~1053 |

`handleTabSwitch` lives in `D:/plotpix/ai-native-writer/src/app/doc/[id]/page.tsx` at line ~243.
