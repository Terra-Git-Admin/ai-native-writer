# Predefined Episode Dialogue Quality Plan
> Historical planning input. Later Dialogue/Visual prompt releases supersede parts of this draft; re-audit before use.


Status: Draft plan for review. No code or prompts changed.
Date: 2026-09-16

## Goal

Raise the dialogue quality of generated full reference episodes from “mid at best” to a level writers can trust as a useful first draft. The work should improve both the writing itself and the predictability of the generation workflow, so writers can tell what they will get, why it works, and where they should intervene.

## Scope

Primary target: **Workbook → Create Next Reference Episode** (`next_reference_episode`), which expands the next unwritten episode plot into the Visual / Dialogue / V.O. format for the Predefined Episodes workflow.

Keep these adjacent paths visible during diagnosis, but do not fold them into implementation scope unless evidence shows they share the problem:

- **Write Pilot Episode** (`pilot_episode`): a separate episode-one generator with different inputs and objectives.
- **Create Next Episode Plot**: upstream plot quality may constrain dialogue, but this action writes a plot, not dialogue.
- General chat/edit generation and downstream shot/audio tools.

## What we know from the current implementation

- `src/components/ai/WorkbookActions.tsx` starts `next_reference_episode`; `src/lib/ai/actions.ts` builds the context in `loadNextReferenceEpisodeContext`.
- The context builder finds the next unwritten reference episode number, selects the matching numbered plot, rejects plots under 60 non-whitespace characters, and sends writer guidance, the full previous reference episode chain, the target plot, and canonical character profiles.
- Runtime context order is: writer guidance → prior reference episodes → target plot → characters. The system prompt's “Inputs you receive (in this order)” section instead describes target plot → prior episodes → characters. It also calls the plot “latest,” while runtime selects the plot for the next unwritten episode. Verify whether this mismatch causes attention or instruction conflicts.
- The context builder labels character profiles “lowest priority” and “for voice consistency only,” while the system prompt demands voice fidelity, scene register, knowledge consistency, and distinct dialogue. Test whether this priority understates the information needed to write well.
- The v1.2 prompt already contains many dialogue requirements: 13–18 lines, 4–6 lines between Visual beats, mandatory tone tags, power shift in every dialogue scene, cross-purpose agendas, subtext in key scenes, prepared-answer avoidance, physical reaction before speech, at least one silence beat, conditional V.O., plot-mechanics coverage, register, and voice tests. Adding more generic craft rules is not the default next move.
- Every previous reference episode is included in full. As the series grows, input size and salience competition may affect quality; measure this rather than assuming the model uses the whole chain equally well.
- `src/lib/ai/seed-prompts.ts` seeds the `next_reference_episode` prompt from `src/lib/ai/prompts.ts` at process boot. Confirm the exact prompt resolved for each test, since admin prompt edits and code-seeded content may differ during a running session.
- The Quality Agent and Outsiders Perspective prompts already evaluate dialogue qualities such as subtext, prepared answers, power shifts, cross-purpose, and voice. They can supply diagnostic labels, but their scores must be checked against writer judgment before using them as success metrics.

## Success definition

Agree on a short, writer-calibrated rubric before changing generation. Score scene-level dialogue and the episode as a whole on:

1. **Character ownership** — word choice, rhythm, tactics, and omissions feel specific to the speaker; a blind “cover the name” test works.
2. **Playable intent** — each speaker wants something in the scene and uses a tactic; lines respond to pressure rather than merely carrying information.
3. **Subtext and conversational movement** — what is said, avoided, misunderstood, or interrupted creates an exchange with turns; subtext appears where motivated, not as ritual evasion.
4. **Speakability and specificity** — lines sound natural aloud for this character, world, relationship, and genre; exposition is clear without sounding like an explanation to the audience.
5. **Emotional and relational change** — the exchange changes what a character feels, knows, risks, or can do; reactions are earned and visible.
6. **Economy and plot fidelity** — useful plot mechanics survive, while redundant lines and forced craft beats are removed.

Also track **writer confidence** directly: would the writer accept this as a workable draft, how much dialogue would they rewrite, and what specific failure made them distrust it? Keep technical-format and plot/continuity checks as guardrails separate from craft scores.

## Bottom-up investigation

### 1. Build a small, representative evidence set

Collect paired inputs and outputs for approximately 8–12 real generations, covering different genres, episode numbers, scene types, cast sizes, and plot detail levels. Include the source plot, character profiles, previous reference episodes, writer guidance, exact resolved system prompt/version, model and thinking setting, raw output, and the writer’s edits or rejection reason. Include examples the writer considers weak and any examples they would reuse.

Do not put raw scripts or customer material in this Codex plan. Keep test examples in the project’s approved working location and use IDs or redacted excerpts in analysis notes.

### 2. Trace the whole generation chain

Map action click → `ai_jobs` request (model, thinking, guidance) → context construction → prompt resolution → provider call → generated text → accept/append/edit workflow. Confirm which surface is meant by “predefined episode” and whether users are using the workbook action or another generation path.

Check for:

- Prompt/context order, duplicated rules, stale labels, and priority contradictions.
- Whether the target plot contains enough scene-specific wants, obstacles, tactics, reversals, relationship stakes, and line-worthy details to support strong dialogue.
- Whether character profiles provide usable voice evidence (rhythm, vocabulary, humor, defense, register, taboo topics, relationship-specific behavior) or mostly backstory and traits.
- How the full prior-episode chain grows with episode number and what the model actually attends to.
- Model/provider/thinking consistency and output variance across repeated runs.
- Where writers spend rewrite effort: generic voice, exposition, repeated information, unnatural phrasing, predictable turn-taking, weak emotional response, or another observed issue.

### 3. Separate failure sources

Classify each observed failure as one or more of:

- **Source material:** plot is too abstract, compressed, or outcome-only to imply a playable exchange.
- **Character material:** voices, wants, relationships, knowledge, or current emotional states are missing or hard to retrieve.
- **Context/data flow:** relevant information is absent, stale, too large, or wrongly prioritized.
- **Instruction design:** constraints conflict, overgeneralize, or encourage visible checklist compliance.
- **Model/runtime:** model choice, reasoning mode, prompt resolution, or sampling creates inconsistent results.
- **Workflow/evaluation:** the writer cannot easily compare, guide, revise, or trust what was generated.

Do not prescribe a prompt rewrite until the evidence shows which layer owns the largest share of the problem.

## Top-down design

Work backward from what the viewer and writer need, then define how a scene should accomplish it:

1. **Episode purpose:** what emotional promise, pressure, and change does this episode deliver? Which beat must the audience feel, not just understand?
2. **Scene purpose:** who wants what from whom, what blocks them, what leverage or risk changes, and what is different by the end?
3. **Conversation design:** what does each character say directly, conceal, misunderstand, or attempt? What tactics turn as the other character resists?
4. **Character expression:** how does this person speak under this relationship and pressure, using their own vocabulary, rhythm, status behavior, humor, and defenses?
5. **Line and performance:** is the line clear on first hearing, speakable, specific, and playable? Do physical behavior and pauses reveal something without mechanically interrupting every exchange?
6. **Writer experience:** can the writer see what the generation preserved, quickly identify a weak exchange, and request a targeted revision without risking the rest of the episode?

Translate this into a short dialogue design brief and a few positive/negative examples drawn from approved material. Make craft guidance conditional on dramatic need. Treat line counts and formatting as constraints only when the production contract requires them; avoid quotas that make every scene perform the same pattern.

## Improvement experiments

Run controlled, blinded A/B comparisons on the same representative inputs. Change one major factor at a time:

1. **Baseline:** reproduce the current resolved prompt/model configuration and score it with the agreed rubric.
2. **Prompt alignment:** make the prompt’s input order, target-episode wording, and context priorities match the actual runtime payload. Change no craft doctrine yet.
3. **Constraint simplification:** separate non-negotiable production requirements (format, continuity, plot fidelity) from scene-dependent craft guidance; test removing redundant or universal mandates.
4. **Character/scene preparation:** test a compact internal scene plan (wants, obstacle, tactics, withheld truth, turn, end-state) and stronger use of voice/relationship evidence before drafting lines.
5. **Context salience:** compare the current full prior-episode chain with a deliberately structured state/voice summary plus the most relevant excerpts, only if baseline evidence shows context length or dilution is a real failure source.
6. **Targeted revision:** test whether a dialogue-only revision pass improves weak exchanges while preserving plot mechanics, voice, episode structure, and continuity.

Do not combine all changes in one prompt revision; otherwise a win or regression will be hard to explain.

## Evaluation and release gates

- Have the writer rate outputs blind to variant, then compare automated Quality Agent/Outsiders findings with those ratings. Calibrate or reject automated criteria that do not predict writer preference.
- Use repeated generations for the same inputs to measure variance, not only one lucky sample per prompt.
- Include stress cases: sparse and detailed plots, first episode and later episodes, romance/confrontation/comedy, scenes with power imbalance, multiple observers, and exposition-heavy plot mechanics.
- Report dimension scores, overall writer preference, dialogue rewrite burden, factual/plot omissions, voice distinguishability, format validity, and variance. Keep guardrails visible so a craft gain cannot hide continuity or plot-fidelity regressions.
- Agree on a practical acceptance threshold with Vikas before implementation. Prefer a clear writer preference and materially lower rewrite burden over a small automated-score increase.
- Version and date any prompt change. Confirm the exact seeded/runtime prompt before dogfooding. No push, production prompt change, deploy, or other external release without Vikas’s explicit current-message approval.

## Proposed sequence

1. **Calibrate:** Vikas supplies or selects weak examples plus examples of dialogue he trusts; finalize what “good” means and choose test episodes.
2. **Baseline:** capture exact inputs, prompt, model settings, outputs, writer edits, and rubric scores.
3. **Diagnose:** rank source material, character data, context, prompt, model, and workflow causes by evidence.
4. **Design:** approve a concise dialogue brief and the minimum necessary prompt/context changes.
5. **Experiment:** run one-factor A/B tests, including repeat runs; keep a change log and retain the current prompt as a rollback point.
6. **Dogfood:** review the winning variant on real episodes and test targeted revisions; verify plot fidelity, continuity, format, and usable dialogue together.
7. **Release decision:** present the measured delta and exact prompt/code changes for approval. Push/deploy only after a specific current-message go-ahead.

## Open inputs for planning

- Which series and episode samples best represent the problem, and which generated dialogue (if any) should be treated as a positive reference?
- Is the main pain generic/unbelievable lines, weak character voice, low emotional impact, excessive exposition, or a broader mix? Rank the top two after sample review.
- What degree of editorial intervention is acceptable before writers consider the output genuinely useful?

## First recommended step

Run the calibration and baseline phase before editing prompts. The existing prompt already contains extensive dialogue doctrine; the highest-value first move is to find concrete weak exchanges, compare them with their exact source plot/character/context, and identify whether the failure begins upstream of the reference-episode generator or inside its generation constraints.
