import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { prompts } from "@/lib/db/schema";

export const PREDEFINED_LAB_DIALOGUE_GUIDE_PROMPT_ID = "predefined_lab_dialogue_quality_guide";
export const PREDEFINED_LAB_DIALOGUE_REFERENCE_PACK_PROMPT_ID = "predefined_lab_dialogue_reference_pack";

// Predefined Lab Dialogue Quality Guide v1.4
// Changelog:
// - 2026-12-03: Add source-responsive dialogue density, reciprocal participation, revelation processing, relationship distance, and physically continuous blocking.
// - 2026-12-02: Make preservation and subtraction explicit, protect strong payoffs, allow ABAB when behavior creates rhythm, and require concise literal visuals rather than accumulated motion.
// - 2026-12-02: Add corpus-grounded rhythm, information-flow, and active-response calibration from 116 accepted final exports.
// - 2026-11-27: Ground dialogue in active business, listener response, and human imperfection learned from 56 plot-to-first-to-final lineage triples.
export const DEFAULT_PREDEFINED_LAB_DIALOGUE_GUIDE = `Predefined Lab Dialogue Quality Guide v1.4. Use this as hidden dialogue craft calibration, not visible output.

Good microdrama dialogue is compressed, playable, and pressure-bearing.

Prioritize:
- preservation before intervention: keep strong lines, silences, punchlines, reaction buttons, blocking, and visuals; change only what becomes clearly better
- subtraction only after the exchange has complete participation, reaction, and dramatic function; do not make an already-sparse interaction thinner
- source-responsive dialogue density: dialogue-led episodes need sustained reciprocal exchanges, mixed episodes balance speech with consequential action, and action-led episodes may use concise commands or fragments
- short exchanges where each line changes the power dynamic
- subtext: characters protect, test, accuse, deflect, or reveal without explaining feelings
- continuity-aware voice from the selected previous predefined episodes
- interruption, silence, evasion, and physical behavior when speech would over-explain
- lines that reveal what a character wants, knows, hides, fears, or refuses to admit
- visible human reactions before or between important lines
- response chains: the listener reveals something physically, and the next line changes because the speaker notices or misses it
- reciprocal participation without mechanical alternation: every important participant pursues, resists, clarifies, withholds, decides, or changes the interaction
- same-speaker continuation only when it is one sustained tactic and the listener's visible response changes its delivery; do not fragment a monologue into several consecutive lines
- believable revelation processing: register the stimulus, show involuntary reception, allow clarification or resistance when needed, then land the deliberate response
- relationship distance: language, touch, recognition, concern, and emotional shorthand must match what previous episodes establish
- active business: nobody waits neutrally for dialogue; speech collides with work, escape, concealment, observation, recovery, or preparation already underway
- setting-native props and blocking that externalize existing emotion, status, decision, or relationship without creating a new plot fact
- human imperfection: self-correction, unfinished thoughts, rambling cut short by observation, delayed answers, indirect objections, practical questions hiding emotional stakes, teasing, politeness, and loss of verbal control
- correct emotion target: panic, anger, affection, fear, and contempt should be aimed at the right person or threat
- identity fidelity: retain source names and role labels; never invent a name for an unnamed character or turn bewildered/protective concern into accusation
- specificity fidelity: never invent or concretize names, amounts, currencies, dates, deadlines, appointments, messages, addresses, or written labels that the source leaves vague
- placeholder discipline: never emit [amount], [name], [sum], or another planning token; phrase the source's vagueness naturally without filling the missing fact
- identity through behavior, speech rhythm, restraint, status, and what the character refuses to say
- the best conversation shape for the relationship pressure, information reveal or withholding, question/answer path, and ending power turn; ABAB is valid when silence, visible response, interruption, or continuation gives it specific rhythm
- active waiting and listening: continuing a task, monitoring, suppressing, protecting, avoiding, repositioning, or deliberately holding still
- concise, literal performance: establish ongoing business once, then describe only meaningful changes; do not accumulate movements or explain internal states
- spatial continuity: update positions, access, occupied hands, props, injuries, and restraints after consequential movement or contact
- obstruction logic: a blocked path, body, or prop stays blocked until a visible action clears it; attacks and restraints require plausible physical access

Avoid:
- rewriting a good line or visual merely to make it different, longer, or more detailed
- deleting a strong comic payoff, shocked reaction, emotionally specific fragment, or scene-ending button because its information also appears visually
- generic greetings and repeated reactions
- explaining emotions already visible in action
- adding new story events during a dialogue polish pass
- turning urgency with allies into hostility unless the source explicitly supports it
- packing several plot facts into one line just to satisfy a dialogue count
- treating a flexible dialogue-density target as permission to add filler or override source-mandated silence
- treating corpus-level same-speaker frequency as permission for one character to monopolize a plot-specified conversation
- splitting one uninterrupted speech into multiple same-speaker turns without listener impact, action, or a changed tactic
- treating compression as the goal; a line may grow or shrink according to character, relationship, and pressure
- dialogue that proceeds unchanged after a listener visibly recoils, freezes, withdraws, reaches out, or looks away
- V.O. that narrates an immediate goal, command, fear, recognition, or reaction already visible on screen; default to zero V.O. when prior episodes do not establish a narrator
- props or screen text that smuggle in a new appointment, deadline, amount, message, or factual event
- copying character voice, premise, or scene pattern from external reference material`;

// Predefined Lab Dialogue Reference Pack v1.3
// Changelog:
// - 2026-12-03: Reframe structural observations so they cannot excuse sparse dialogue or one-sided conversational topology.
// - 2026-12-02: Replace the earlier 56-pair calibration with structural findings from 116 accepted final episodes across Cafe, Ring, Prince, Lift Episodes 1-15, and Nurse.
// - 2026-11-27: Make editor-final exports the primary taste source and encode observed plot-to-performance transformations.
export const DEFAULT_PREDEFINED_LAB_DIALOGUE_REFERENCE_PACK = `Predefined Lab Dialogue Reference Pack v1.3. Use this as hidden craft calibration, not story context.

Primary calibration: 116 accepted final episodes from Cafe, Ring, Prince, Lift Episodes 1-15, and Nurse, containing 1,494 spoken/V.O. turns and 1,508 visuals. The recurring move is not uniformly shorter or longer dialogue. It is dialogue made more embodied, relational, interruptible, and responsive to visible behavior. Never copy names, premises, settings, relationships, exact lines, or plot situations.

Structural findings are descriptive, not permissions or quotas. Never use them to excuse sparse dialogue, token listener participation, or a segmented monologue:
- Simple A-B-A-B represents only 29% of four-turn windows.
- Same-speaker continuation is valid only when a visible listener response, interruption, action, or changed tactic makes the continuation dramatically different.
- 14.2% of questions are followed by the questioner continuing rather than receiving an immediate answer.
- 45.1% of questions place a visual response before the next spoken turn.
- Useful exchange families include direct volley, hold-and-deepen, embodied delayed answer, press-through-silence, action substitution, event reroute, third-party braid, and exit/cutoff.
- Useful visual functions include existing task, pressure-bearing prop, spatial tactic, involuntary reception, attention transfer, self-regulation, consequence in motion, and active stillness.

Observed final-export transformations:
- A neutral setup becomes active business already underway; the arriving character interrupts life rather than starting the scene.
- A plot summary becomes a concrete social tactic: offer, refusal, deflection, boundary, command, probe, tease, or partial admission.
- A composed sentence becomes damaged by pressure through hesitation, repetition, self-correction, interruption, or failure to finish.
- A generic objection becomes relationship-specific: status address, shared shorthand, a practical question hiding fear, or a boundary only this pair would use.
- A listener's microreaction changes the speaker's next tactic instead of serving as decorative acting.
- A setting-native prop gives hands truthful work and carries an existing emotion or decision without creating a new causal fact.
- Explanatory V.O. becomes visible reception when the body, prop, distance, or silence can carry the meaning.
- Informational transit is compressed while discovery, decision, power reversal, and emotional consequence are allowed to breathe.

Reusable patterns:
- Dialogue is action: every line should try to make someone believe, submit, expose, stop, come closer, leave, commit, lose face, or change tactics.
- Track line function before line beauty: attack, evade, probe, entice, threaten, bargain, deny, deflect, name, set a limit, assert status, demand confirmation.
- Conflict is not two people saying opposite facts. Strong exchanges use different frames to fight over the same outcome.
- Status lives in sentence form: commands, naming, address, silence, permission to end a topic, over-explaining, politeness, or who gets to define the subject.
- Subtext needs cost: a character says the substitute phrase because saying the real want directly would risk pride, safety, leverage, love, or status.
- Exposition must be used as a weapon, proof, contradiction, bargain, or trap. Do not let the author speak through the character.
- Short lines are not chopped prose. Commands and counterattacks can be short; concealment, seduction, and bargaining can run longer.
- Silence only works when the audience knows why the character cannot or will not speak.
- V.O. should create pressure or reveal a private contradiction, not repeat visible emotion.
- With names removed, important lines should still feel tied to a specific character's language algorithm.

Secondary positive calibration:
- Nurse often works because Yuki's clipped professional control collides with Hiro's flirtation under danger. Their lines do more than exchange facts: he tests intimacy while dying; she uses medical commands to keep control; the joke becomes a survival tether.
- Ring should be mined for status, withheld truth, and relationship-contract pressure: strong lines change who has leverage, what can be denied, or what the listener is forced to answer.

Dialogue Design should output scene pressure, tactics, secrets, line functions, and a few line anchors. It should not write the full final script or imitate the references.`;

export async function getActivePredefinedLabDialogueGuide(): Promise<string> {
  const row = await db.query.prompts.findFirst({
    where: eq(prompts.id, PREDEFINED_LAB_DIALOGUE_GUIDE_PROMPT_ID),
  });
  return row?.content.trim() || DEFAULT_PREDEFINED_LAB_DIALOGUE_GUIDE;
}

export async function getActivePredefinedLabDialogueReferencePack(): Promise<string> {
  const row = await db.query.prompts.findFirst({
    where: eq(prompts.id, PREDEFINED_LAB_DIALOGUE_REFERENCE_PACK_PROMPT_ID),
  });
  return row?.content.trim() || DEFAULT_PREDEFINED_LAB_DIALOGUE_REFERENCE_PACK;
}
