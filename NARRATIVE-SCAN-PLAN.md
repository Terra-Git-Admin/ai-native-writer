# Narrative Scan — Rework Plan
> Historical design snapshot. Re-audit current `main` and reactivate through `BACKLOG.md` before execution.

**Status: NOT CODED**
**Created: 2026-08-03**
**Project: ai-native-writer**

---

## What This Is

A series-wide story logic scanner. Admin-only. Scans all predefined episodes and surfaces moments where a character action, decision, inaction, or dialogue is not earned by prior viewer context. Designed for 35-episode series.

Not a quality tool. Not a grammar or prose tool. Specifically: moments where the viewer would be confused or feel something is off because the necessary setup was never established on screen.

---

## Current State (what exists, what's broken)

### What exists
- `src/app/api/documents/[id]/narrative-scan/route.ts` — single blocking POST, `maxDuration=300`
- `src/components/ai/NarrativeScanPanel.tsx` — static panel, no streaming, spinner UI
- Two prompts seeded to DB: `narrative_scan_state`, `narrative_scan_audit`
- Button in `page.tsx` — admin + predefined_episodes tab gated

### What's broken at 35 episodes
1. **Both passes receive full episode text** — Pass 2 sends state map + all episodes again. ~50k+ tokens. Attention degrades badly across that span.
2. **Blocking `generateText`** — user waits 3+ minutes with a spinner. No visibility into what's happening.
3. **Pass 1 extracts too little** — extracts actions/decisions/inactions but NOT the three things Pass 2 actually needs to audit: information acquisition log, relationship state timeline, capability register. So Pass 2 has to re-derive cross-episode facts from raw prose — which it drops.
4. **Five gap types not covered** — current prompts catch knowledge gaps and motivation gaps partially. Miss relationship gaps, capability gaps, emotional build gaps entirely.
5. **Panel is not a chat window** — no streaming, no two-phase interaction, no way to trigger Pass 2 from within the UI after reviewing Pass 1 output.

---

## New Architecture

### Core principle
Pass 1 externalizes all memory that Pass 2 needs. Pass 2 receives ONLY the state map — not the raw episode text again. This halves Pass 2's context and makes its audit focused.

### Two streaming routes (replace current single route)

```
POST /api/documents/[id]/narrative-scan/state
  Input:  { episodeTabId }
  Output: streaming text (readable state map)
  Also:   structured stateMap object returned in final chunk for client to store

POST /api/documents/[id]/narrative-scan/audit
  Input:  { stateMap }   ← from component state, NOT re-fetched from DB
  Output: streaming flags (ScanFlag[] built progressively)
```

### UI — chat-style two-phase panel

```
[Idle]
  Description text
  "Scan All Episodes" button

[Pass 1 streaming]
  Text streams into chat window — readable state map
  User can see it being built in real time

[Pass 1 complete]
  Summary line: "X characters mapped, Y episodes, Z key information transfers"
  "Run Gap Audit →" button appears in chat

[Pass 2 streaming]
  Flag cards appear one by one as they stream
  Episode heading groups auto-appear as first flag for that episode arrives

[Done]
  Summary: N critical, M notable
  "Re-scan" option
```

---

## Five Gap Types (what Pass 2 must test for)

| # | Gap Type | Test Question |
|---|---|---|
| 1 | **Knowledge gap** | Character X acts on fact F in episode N. Is there an episode ≤N where F was shown entering X's awareness on screen? |
| 2 | **Motivation gap** | Character X makes major decision D. Is there an established goal before episode N that explains D? |
| 3 | **Relationship gap** | Characters X and Y interact as if they have [trust/history/antagonism]. Was that dynamic established on screen before this episode? |
| 4 | **Capability gap** | Character X does something requiring skill/access S. Was S established on screen before this episode? |
| 5 | **Emotional build gap** | This moment is a payoff (betrayal, confession, breakdown, loyalty shift). Are there 2+ prior episodes that build the emotional weight for it? |

---

## Prompt Redesign

### Pass 1 — State Extraction (three layers)

**Layer A — Character Profile (series-wide)**
```
name, role, goal, goal_established_episode
capabilities: list of skills/access with episode first established
```

**Layer B — Information Acquisition Log (per character, per episode)**
```
For each named character:
  what_they_learn: fact or secret acquired
  episode: which episode
  how: "on_screen" | "implied_offscreen"
  source: who/what revealed it
```
This is the key missing layer. Enables Pass 2 to answer "when did X first know F?" without re-reading 35 episodes.

**Layer C — Relationship State Timeline (per significant pair)**
```
character_a, character_b
baseline: relationship at series start
changes: [ { episode, shift, trigger, on_screen: true|false } ]
```

**Layer D — Per-episode actions (existing, keep)**
```
actions, decisions, inactions, key_dialogue per character per episode
```

**Pass 1 output format — readable text, NOT raw JSON**

Streams as human-readable structured text so the writer can review it:

```
CHARACTER GOALS
━━━━━━━━━━━━━━━
Jin Yoo — Expose the Gao syndicate (established: Ep 3)
  Role: investigative journalist
  Capabilities: financial record access [ep 6], source network [ep 1]
  Information acquired:
    [Ep 3]  Marcus is the Gao family's retained lawyer — on screen (ledger found)
    [Ep 8]  Extortion ledger exists and has been copied — implied offscreen
    [Ep 14] Marcus specifically manages Gao wealth — ⚠ implied offscreen

RELATIONSHIP STATES
━━━━━━━━━━━━━━━━━━
Jin ↔ Marcus
  Baseline: unknown to each other
  [Ep 5]  Adversarial — Marcus threatens Jin via Gao contact (on screen)
  [Ep 19] Stalemate — Jin backs off (on screen: negotiation scene)

Jin ↔ Elena
  Baseline: strangers
  [Ep 9]  Reluctant alliance — warehouse scene (on screen)
  [Ep 22] Full trust — ⚠ implied offscreen (no scene establishing shift)

EPISODE ACTIONS
━━━━━━━━━━━━━━
Episode 15
  Jin: blackmails Marcus by revealing knowledge of Gao wealth management role [action]
  Marcus: agrees to cooperate [decision — chose cooperation over resistance]
  Elena: absent despite knowing Marcus's location [inaction — goal demands presence]
```

The `⚠ implied offscreen` markers are signals for Pass 2 to flag.

**Pass 1 instructions — key rules:**
- Mark every information acquisition as `on_screen` or `implied_offscreen`. If it's implied, use `⚠`.
- For inactions: only include meaningful absences — where the character's established goal/role demands they act and they don't.
- For relationship changes: only include on-screen events that caused the shift, or explicitly mark the shift as having no on-screen cause.
- Be exhaustive on information acquisition. This is the most important layer. Every piece of knowledge a character acts on in a later episode must appear here.

---

### Pass 2 — Gap Audit

**Input:** State map text (from Pass 1) only. No raw episode text.

**Output:** JSON array of ScanFlag, streamed progressively.

**Instruction structure:**

For each character moment in the state map, run the applicable test:

```
KNOWLEDGE GAP TEST
For every item marked ⚠ implied_offscreen in Layer B:
  → Flag it. The character uses information they were never shown receiving.
  → episode: when they first use it, character: who, type: "action"|"dialogue",
    moment: what they do with the knowledge, gap: "Never shown receiving [fact] — first appears in ep N but no prior scene establishes how."

For every action/decision in Layer D: ask "does this require the character to know something?
  If yes, check Layer B: is that fact listed as acquired (on_screen) before this episode?
  If not found in Layer B at all → flag as knowledge gap.

MOTIVATION GAP TEST
For every major decision in Layer D: check Layer A — does the character have an established goal?
  If no goal → flag as no_goal.
  If goal exists but decision does not serve/hinder/respond to it and no alternative motivation is established → flag.

RELATIONSHIP GAP TEST
For every interaction where characters treat each other with trust, fear, loyalty, or enmity:
  Check Layer C — was that dynamic established on screen before this episode?
  If Layer C shows the shift as implied_offscreen or shows no change → flag.

CAPABILITY GAP TEST
For every action requiring a specific skill or access:
  Check Layer A capabilities — is it listed with an episode ≤ this episode?
  If not listed → flag.

EMOTIONAL BUILD GAP TEST
For every payoff moment (betrayal, confession, major breakdown, loyalty sacrifice):
  Count prior episodes in Layer D with emotional build toward this moment (vulnerability shown, stakes raised, relationship tested).
  If fewer than 2 → flag as notable. If zero → flag as critical.
```

**Severity rules:**
- `critical` — viewer would be confused or pulled out of the story. Moment cannot land without missing setup.
- `notable` — viewer would feel something is off. Logic is thin. Worth addressing.

**Explicit instruction:** Do not be conservative. If a connection is thin or implied, flag it. The writer decides whether to fix or accept. Missing real gaps is worse than surfacing debatable ones.

---

## ScanFlag Schema (unchanged)

```typescript
interface ScanFlag {
  episode: string;
  character: string;
  type: "action" | "decision" | "inaction" | "dialogue" | "no_goal";
  moment: string;   // what they do/say/decide/don't do — one sentence
  gap: string;      // what's missing — specific: which episode should have established this
  severity: "critical" | "notable";
}
```

---

## Files to Change

| File | Change | Notes |
|---|---|---|
| `src/app/api/documents/[id]/narrative-scan/route.ts` | DELETE | Replaced by two new routes |
| `src/app/api/documents/[id]/narrative-scan/state/route.ts` | CREATE | `streamText`, Pass 1 |
| `src/app/api/documents/[id]/narrative-scan/audit/route.ts` | CREATE | `streamText`, Pass 2, receives stateMap in body |
| `src/components/ai/NarrativeScanPanel.tsx` | FULL REWRITE | Chat-style, two-phase, streaming |
| `src/lib/ai/prompts.ts` | EDIT | Rewrite `NARRATIVE_SCAN_STATE_PROMPT` + `NARRATIVE_SCAN_AUDIT_PROMPT` |
| `src/lib/ai/seed-prompts.ts` | NO CHANGE | IDs unchanged, new content auto-seeds on restart |
| `src/app/doc/[id]/page.tsx` | NO CHANGE | Button + panel mount unchanged |

---

## Implementation Order

1. **Prompts first** — write and review both prompts. Can test in isolation via admin Prompts panel before wiring.
2. **Routes** — split into two streaming routes. Test Pass 1 stream independently.
3. **UI** — rework panel to chat-style. Wire Pass 1 → store stateMap in state → Pass 2 trigger.

---

## Open Questions

- **Pass 1 output length at 35 episodes**: The readable state map could be long (good for writer review, but check Gemini output token limits). May need to cap detail depth per episode if output exceeds ~8k tokens.
- **Pass 2 without raw text**: If the state map misses something, Pass 2 has no fallback. Pass 1 must be thorough. Consider a "flag if uncertain" directive in Pass 2 for moments it can't fully verify from the state map alone.
- **Re-scan on tab switch**: stateMap is stored in component state — lost on panel close/reopen. Acceptable for now. Could cache in sessionStorage if needed.

---

## What Does NOT Change

- Admin-only gating
- `predefined_episodes` tab requirement
- Episode section parsing (`extractEpisodeSections`)
- `safeParseJson` utility
- DB prompt seeding pattern
