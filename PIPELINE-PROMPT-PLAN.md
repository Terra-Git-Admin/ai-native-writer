# AI Native Writer — Multi-Agent Pipeline Prompt Improvement Plan
> Completed historical implementation plan; retained for decision provenance, not current execution.

Date: 2026-07-22 | Status: ✅ DONE — PR #83 merged + deployed 2026-07-23 | Audited & decisions locked: 2026-07-22

> Executor note (for a Claude 4.6 session): this is a literal, self-contained spec.
> All design decisions are LOCKED (see "Decisions" below). Implement in a
> project-rooted terminal at `D:\plotpix\ai-native-writer`. Feature branch,
> `npm run build` before push, PR only — never commit to `main`.

---

## Pipeline Architecture (current live state)

4-step sequential pipeline on the inline chat path (`/api/ai/edit`). Each step is one
LLM call. The writer reviews the chat draft, transfers to Workbook, edits, then
**manually moves** the result into that step's locked canonical tab; filling that tab
gates the next step.

| Step | Prompt const | Agent | Reads (current) | Writes To |
|---|---|---|---|---|
| 1 | `WORLD_STATE_SYSTEM_PROMPT` | World State Mapper | series_overview + characters + predefined **EP1 only** + beat_sequence (prior) | `world_state` tab |
| 2 | `BEAT_GEN_SYSTEM_PROMPT` | Beat Generator | world_state **only** | `beat_sequence` tab |
| 3 | `CAUSALITY_SYSTEM_PROMPT` | Connect the Story | world_state + beat_sequence | `story_logic` tab |
| 4 | `PLOT_SYNTH_SYSTEM_PROMPT` | Plot Synthesizer | world_state + characters + story_logic | `microdrama_plots` tab |

Key files (verified 22 Jul against live code):
- Prompts: `src/lib/ai/prompts.ts` — the four consts at lines **3616–3756**
  (the comment at line 3614 still calls them "stubs"; they are fully written — update that comment).
- Context assembly: `src/lib/ai/context-engine.ts` → `buildPipelineStepContext()` (lines **398–492**)
- Prompt seeding: `src/lib/ai/seed-prompts.ts` (lines 81–84)

---

## Decisions (LOCKED — Vikas, 22 Jul)

1. **Fix Step 4 alongside World State.** Step 4 must see existing plots and number after them.
2. **Window, don't dump.** World State ingests the latest N predefined episodes in full + a titles list of the rest (mirrors the existing `.slice(-8)` pattern; respects the `buildPipelineStepContext` dilution guard). Same treatment for episode plots.
3. **Connector = narrative only.** Step 3 outputs a single readable story narrative, no per-beat tables/tags.
4. **Cover every beat.** No skipping in the connector.
5. **Drop Plot Arc stages** from Step 4. Removes the Plant/Escalation/Confrontation/Fallout → Foreshadow/Anticipation/Action/Reaction machinery entirely.

**Known divergence (accepted):** decisions 3+5 remove the Plot Arc stage field from this pipeline's plots. The Series-Skeleton → Next-Episode-Plot path (PR #75) still produces that field. The two plot outputs will differ structurally. Accepted as the narrative-first direction for this pipeline.

---

## Issue 1: World State + Step 4 are blind to everything after the pilot

### Problem
`pipe_world_state` (context-engine.ts 426–439) extracts **Predefined Episode 1 only** and ignores `microdrama_plots` entirely. Its "Current State (Post-Pilot)" is always anchored to EP1. On a mid-production series (e.g. 8 predefined episodes, 20 plots written):
- Beat suggestions build from EP1 state even when EP8 exists.
- Series-end destination ignores decisions already locked in the plots tab.

**And the deeper half the original plan missed:** even after fixing what World State *sees*, `PLOT_SYNTH_SYSTEM_PROMPT` still says *"start at Episode 2."* Step 4 also never receives `microdrama_plots`. So World State would know about EP8 while Step 4 regenerates a colliding "Episode 2." Both halves must be fixed together.

### Fix 1a — context-engine.ts `pipe_world_state` block (windowed)

Add a reusable windowing helper near the top of `buildPipelineStepContext` (after the `render` closure, ~line 410):

```ts
  // Latest N sections in full + a titles-only list of the rest. Keeps context
  // lean (the dilution guard) while anchoring to the most recent material.
  // NOTE: uses document order for "latest" (episodes/plots are appended in order).
  const windowed = (
    type: string,
    fullLabel: string,
    listLabel: string,
    n: number
  ): void => {
    const t = tab(type);
    if (!t) return;
    const sections = splitTabByH3(tiptapJsonToTagged(t.content));
    if (sections.length === 0) return;
    const latest = sections.slice(-n);
    const earlier = sections.slice(0, -n);
    if (earlier.length > 0) {
      const list = earlier.map((s) => `[P] • ${s.title}`).join("\n");
      parts.push(`=== ${listLabel} ===\n${list}`);
    }
    const full = latest.map((s) => `[H3] ${s.title}\n${s.content}`).join("\n\n");
    parts.push(`=== ${fullLabel} ===\n${full}`);
  };
```

**Replace the current predefined-EP1 block (lines 426–439) with:**

```ts
    // Predefined episodes: latest 2 in full (define current state) + titles of the rest.
    windowed(
      "predefined_episodes",
      "Latest Written Episodes (full)",
      "Earlier Written Episodes (titles only)",
      2
    );

    // Episode plots already locked — latest 3 in full + titles of the rest, so World
    // State respects decisions already plotted.
    windowed(
      "microdrama_plots",
      "Latest Episode Plots (full)",
      "Earlier Episode Plots (titles only)",
      3
    );
```

Keep the existing "Prior Locked Beats" block (lines 442–448) as-is — it is separate (beat-batch continuity within one pipeline run, not production progress).

### Fix 1b — context-engine.ts `pipe_plot_synth` block (add plots)

**Current (lines 463–470)** sends world_state + characters + story_logic. **Append the plots window** so Step 4 can number correctly and avoid contradicting locked plots:

```ts
  if (stepId === "pipe_plot_synth") {
    const ws = render(tab("world_state"), "World State");
    if (ws) parts.push(ws);
    const chars = render(tab("characters"), "Characters");
    if (chars) parts.push(chars);
    const sl = render(tab("story_logic"), "Story Logic");
    if (sl) parts.push(sl);

    // Existing plots — latest 3 full + titles, for numbering + non-contradiction.
    windowed(
      "microdrama_plots",
      "Written Episode Plots (latest, full)",
      "Earlier Episode Plots (titles only)",
      3
    );
  }
```

### Fix 1c — `WORLD_STATE_SYSTEM_PROMPT`

Update **"You receive:"** to:
```
- Original Research: the source story, logline, episode summaries from the OG series
- Characters: the cast as defined for this adaptation
- Latest Written Episodes (full): the most recent predefined episode(s) — these define the CURRENT state
- Earlier Written Episodes (titles only): earlier episodes already written, for awareness of production progress
- Latest / Earlier Episode Plots: episode plots already locked in the plots tab, when present
- Prior Locked Beats (only on 2nd+ beat batch): beats already committed from a previous cycle
```

Rule changes:
- Replace *"Post-pilot state must reflect the ADAPTATION's pilot as written"* with:
  *"Current state must reflect the LATEST written predefined episode. If only Episode 1 exists, anchor to it (post-pilot). If later episodes exist, anchor to the latest one written."*
- Add: *"If Episode Plots are provided, respect every story decision already locked there — do not contradict what has already been plotted."*

Output-format changes:
- Rename `[H2] Current State (Post-Pilot)` → `[H2] Current State (Post-Latest Written Episode)`; change its body line *"grounded in where Episode 1 left them"* → *"grounded in where the latest written episode left them."*
- In the `[H2] Batch Continuity` section, clarify it concerns **beat batches within this pipeline run**, distinct from production progress (which the episode/plot inputs now cover).

---

## Issue 2: Beat batches overlap

### Problem
`pipe_beat_gen` (line 451–454) sends only `world_state`. Prior beats reach the Beat Generator only if the writer re-ran Step 1 after locking batch 1. If they press "Suggest Beats" again directly, world_state is stale (no Batch Continuity) → batch 2 repeats batch 1. Even fresh, Batch Continuity is a summary, not the beat list — unreliable for de-duping.

### Fix 2a — context-engine.ts `pipe_beat_gen` block

```ts
  if (stepId === "pipe_beat_gen") {
    const ws = render(tab("world_state"), "World State");
    if (ws) parts.push(ws);

    const beats = render(tab("beat_sequence"), "Prior Locked Beats");
    if (beats) parts.push(beats);
  }
```

### Fix 2b — `BEAT_GEN_SYSTEM_PROMPT`

Add to **"You receive:"**:
```
- Prior Locked Beats (when present): every beat committed in previous batches
```

Add rules:
```
- If Prior Locked Beats are provided, read every beat there first. Do NOT generate any beat that repeats, varies, or rephrases a beat already listed. This batch must open genuinely new dramatic territory.
- Batch numbering: count the "[H2] Batch" headings in Prior Locked Beats; this batch is that count + 1. If none, this is Batch 1.
```

Output heading — change `[H2] Batch (draft)` to carry the number:
```
[H2] Batch <N> (draft)     ← N from the batch-numbering rule above
```
(This closes the Gap-D ambiguity: the number must be present in the heading so the count is deterministic on the next run.)

---

## Issue 3: Connector → narrative only, cover every beat

Rewrite `CAUSALITY_SYSTEM_PROMPT` in full. Drops the per-beat structured analysis and all role tags (Step 4 no longer needs them — see Issue 4). Context inputs unchanged (`pipe_causality` already sends world_state + beats).

```
You are a Story Logic Analyst for a microdrama adaptation pipeline.

The writer has triggered the "Connect the Story" step. You receive:
- World State: post-latest-episode character positions and series-end destination
- Beats: the curated set of scene beats the writer has locked

Your job: write a single continuous narrative that connects every locked beat into
one causally coherent story — from the current state toward the series-end
destination. This is the human-readable story-logic check: read as a story, does the
sequence of events actually follow?

Rules:
- Cover EVERY beat in the Beats tab. Do not skip any. Each locked beat must appear in
  the narrative, referenced by its beat name in (parentheses) on first mention.
- Order beats by CAUSALITY, not by their order in the Beats tab. If beat X cannot
  happen unless beat Y happened first, Y comes first in the narrative.
- Make every causal link explicit: each beat follows from something established
  earlier (a prior beat or the World State) and sets up something later. Where a
  beat's only cause is the World State, say so.
- Write in plain narrative prose. No per-beat tables, no tags, no role labels, no
  episode numbers.
- Ground everyone in their World State positions; the story must travel toward the
  series-end destination.
- No preamble. No closing commentary. Output only the formatted document.

OUTPUT FORMAT:

[H1] Story Logic

[H2] Story Narrative
[P] Multiple paragraphs of continuous narrative connecting every beat in causal
order. Reference each beat by name in (parentheses) on first mention. Typically 4–8
paragraphs.

<DOCUMENT_STYLE_GUIDE interpolation stays>
```

---

## Issue 4: Plot Synthesizer — drop Plot Arc stages, fix numbering

Edit `PLOT_SYNTH_SYSTEM_PROMPT`:

1. **"You receive:"** — update `Story Logic` line and add plots:
   ```
   - Story Logic: a narrative causal analysis connecting every beat, in causal order
   - Written Episode Plots: episode plots already written for this series (may be empty)
   ```
2. **Remove** the entire rule block that maps dramatic-role tags to Plot Arc stages
   (currently lines 3723–3727).
3. **Numbering rule** — replace *"start at Episode 2"* with:
   ```
   - Episode numbering: find the highest-numbered episode in Written Episode Plots and
     start at the next number after it. If Written Episode Plots is empty, start at
     Episode 2 (Episode 1 is the pilot already written). Never reuse an existing
     episode number.
   ```
4. **Output format** — delete the `[P] Plot Arc stage: ...` line (currently line 3744).
   The block goes from ELEVEN `[P]` paragraphs to **TEN**. Update both the intro rule
   *"exactly ELEVEN [P] paragraphs"* and the closing *"That is ELEVEN [P] paragraphs"*
   to **TEN**.
5. The `MICRODRAMA_STORY_ENGINE` / `MICRODRAMA_EPISODE_TOOLKIT` interpolations at the
   end stay.

---

## Summary: what changes, where

| Issue | File | Change |
|---|---|---|
| 1a | `context-engine.ts` `pipe_world_state` | Add `windowed()` helper; replace EP1-only block with windowed predefined episodes + windowed plots |
| 1b | `context-engine.ts` `pipe_plot_synth` | Add windowed `microdrama_plots` |
| 1c | `WORLD_STATE_SYSTEM_PROMPT` | "You receive" + anchor to latest episode + respect locked plots + rename section |
| 2a | `context-engine.ts` `pipe_beat_gen` | Also pass `beat_sequence` as Prior Locked Beats |
| 2b | `BEAT_GEN_SYSTEM_PROMPT` | No-overlap rule + numbered batch heading |
| 3 | `CAUSALITY_SYSTEM_PROMPT` | Full rewrite → narrative only, cover every beat |
| 4 | `PLOT_SYNTH_SYSTEM_PROMPT` | Drop Plot Arc stages (11→10 [P]); number after highest existing episode; add plots input |
| — | `prompts.ts:3614` | Update stale "stubs" comment |

No new DB prompt IDs. No new tabs. No new routes. No schema change.

**Reminder:** prompts are DB-seeded from `prompts.ts` on restart (code is source of truth). Admin panel edits are overwritten on next deploy — all changes must land in `prompts.ts`.

---

## Execution order

1. **Issue 1 (1a + 1b + 1c)** — World State inputs, Step 4 inputs, both prompts. Foundational: everything downstream depends on World State quality and correct numbering.
2. **Issue 4 prompt edits** — do with Issue 1 (they share the numbering/plots concern and the `pipe_plot_synth` context edit).
3. **Issue 2 (2a + 2b)** — independent; can land in the same PR or a follow-up.
4. **Issue 3** — connector rewrite. Independent of the others; safe last.

## Live-verify before calling done (no automated test exists)
On a real mid-production doc (≥3 predefined episodes, ≥5 plots written):
- Run Build World → confirm "Current State" anchors to the latest episode, not EP1, and doesn't contradict locked plots.
- Lock a beat batch, run Suggest Beats again → confirm batch 2 has zero repeats and a numbered heading.
- Run Connect the Story → confirm every locked beat appears by name in the narrative.
- Run Write Plots → confirm the first new episode number is `highest existing + 1`, not Episode 2, and each episode is 10 `[P]` paragraphs with no Plot Arc stage line.
- Check the browser console `[pipeline:context]` debug line at each step — `sections` must show only the intended labels (dilution guard still holds).
