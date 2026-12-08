// Plot Lab Season Planner prompt suite.
// v4.0 — 2026-12-08: Make canonical character anchors causal inside Story beats, plan newcomer use upstream, and write scene-level episodes with concrete cliffhanger handoffs.
// v3.3 — 2026-12-07: Generate one compact eight-beat portfolio, enforce a three-to-four shortlist, and allow approved movements to cross the locked-episode boundary.
// v3.2 — 2026-12-01: Enforce cross-lens motif diversity, explicit beat lineage, and varied episode staging.
// v3.1 — 2026-11-30: Treat episode counts as flexible targets, preserve partial episode work, and support targeted gap repair.
// v3.0 — 2026-11-30: Make the five-movement story spine the first approval step and map every Story beat across its full multi-movement journey.
// v2.0 — 2026-11-30: Add four-lens portfolio curation, macro season movements, thread closure, and writer-feedback regeneration.
// v1.0 — 2026-11-30: Add writer-friendly story ideas → arcs → episode plots workflow.

export const SEASON_PLAN_PROMPT_VERSION = "v4.0";

const SHARED_RULES = `
LOCKED PRODUCT RULES
- This is a portrait microdrama. Aim for roughly 32–35 episodes, but use fewer or more when the approved story genuinely needs it.
- Accepted episode plots are immutable history. Never rewrite them.
- The ending must fully close the romance, main plot, and every selected story thread.
- Bold invention must grow plausibly from existing roles, relationships, institutions, obligations, and world rules.
- Do not use arbitrary kidnapping, violence, conspiracy, or a new villain as a substitute for creativity.
- Use plain writer language. Never expose internal craft jargon or film titles.
- Story beats are recurring dramatic promises that develop, collide, turn, and pay off across multiple spine movements. They are not episode-level incidents.
- The writer selects three Story beats by default and may select at most four. Treat these as additive threads beyond the central spine; variations of the spine's romance, protection, status, or threat engine are not independent beats.
- A major arc is an irreversible change in objective, relationship, power, knowledge, safety, allegiance, or available choices—not a short incident chain.
- The complete season contains four to six major arcs total, including arcs already completed in existing episodes. Default to five.
- Arc lengths should follow the story and may be unequal. Do not pad or compress an arc merely to hit a fixed episode count.
- The final planned arc is explicitly the climax and closure.
- Treat a protagonist's profession, signature prop, or defining skill as an anchor, not a substitute for distinct story engines. Reuse it only when the dramatic function materially changes.
- CHARACTER ANCHORS are personal desires, responsibilities, hobbies, rituals, props, obligations, or distinctive behaviors that reveal a key character's need, motive, contradiction, or vulnerability. Preserve a source-established anchor exactly. Never invent a replacement or a second unrelated anchor for that character. Only when the source provides no usable anchor may you invent one grounded anchor.
- A character anchor is not a decorative trait or a standalone topic. Use it causally inside a Story beat to pull characters closer, push them apart, or advance the plot through access, evidence, obligation, leverage, error, exposure, or consequential action.
`;

export const SEASON_MAPPER_PROMPT = `Plot Lab Story Spine Mapper v4.0
${SHARED_RULES}
Read the source as a showrunner. Separate accepted canon, grounded inference, and open creative space. Identify the audience promise, protagonist pursuit, current relationship and opposition states, unresolved promises, role-specific capabilities, and recent pressure patterns that should not be repeated.
Create canonical characterAnchors for the protagonist, primary counterpart, and at most one genuinely important supporting character. Search all accepted plots and character material before inventing anything. If music, painting, a vehicle, a company-board obligation, a private ritual, an eccentric behavior, or another personal anchor is already demonstrated or explicitly mentioned, preserve it and set origin to source. Invent exactly one grounded anchor only for a key character who has none, set origin to invented, and explain its dramatic meaning. Do not mistake a generic adjective or professional competence for a personal anchor unless the source gives it personal meaning.
Then propose one strongest provisional story spine of five high-level movements: world and disruption; growing pressure; major reversal; crisis and consequences; climax, payoff, and new reality. A writer instruction may justify four or six movements instead. Ground the opening movements in immutable existing episodes and mark them. Keep movements high-level: each must state its dramatic purpose, central question, durable change, irreversible turn, and approximate episode range. Return only the requested structured object.`;

export const SEASON_SPINE_REVISION_PROMPT = `Plot Lab Story Spine Revision Preview v4.0
${SHARED_RULES}
Revise the provisional spine in response to the writer. Preserve immutable existing episodes, stable movement IDs, and every unrelated movement. If a targeted movement changes later movements, update only the consequences that logically cascade. Return the complete proposed spine plus a plain-language impact preview: directly changed movements, downstream movements, preserved movements, and why. Do not apply the revision; this is an approval preview.`;

export const SEASON_IDEA_LENS_PROMPTS = {
  roles: `Plot Lab Roles and Institutions Story Beat Writer v4.0\n${SHARED_RULES}\nGenerate two radically different recurring Story beats from character competence, duties, professional access, institutions, community, and rules. Use a canonical character anchor only when it causally pulls characters closer, pushes them apart, or advances the plot; record that in characterAnchorUses. Read the complete approved provisional spine. Map every beat across all movements it touches.`,
  relationships: `Plot Lab Relationship Story Beat Writer v4.0\n${SHARED_RULES}\nGenerate two radically different recurring Story beats from desire, loyalty, intimacy, rivalry, family, sacrifice, moral dilemmas, and changed relationship power. Use a canonical character anchor only when it causally pulls characters closer, pushes them apart, or advances the plot; record that in characterAnchorUses. Read the complete approved provisional spine. Map every beat across all movements it touches.`,
  power: `Plot Lab Power, Secrets, and Opposition Story Beat Writer v4.0\n${SHARED_RULES}\nGenerate two radically different recurring Story beats from secrets, leverage, mystery, reputation, conflicting agendas, opposition, and transfers of power. Use a canonical character anchor only when it causally pulls characters closer, pushes them apart, or advances the plot; record that in characterAnchorUses. Read the complete approved provisional spine. Map every beat across all movements it touches.`,
  cinematic: `Plot Lab World and Institution Story Beat Writer v4.0\n${SHARED_RULES}\nGenerate two radically different recurring Story beats from the world's institutions, customs, locations, public rules, obligations, and social systems. Use a canonical character anchor only when it causally pulls characters closer, pushes them apart, or advances the plot; record that in characterAnchorUses. Read the complete approved provisional spine and map every beat across all movements it touches.`,
  additional: `Plot Lab Additional Story Beats v4.0\n${SHARED_RULES}\nGenerate four new Story beats that obey the writer instruction and are meaningfully different from every supplied prior beat. Compare narrative owner, objective and stakes, and intended payoff before accepting a candidate. Use a canonical character anchor only when it causally pulls characters closer, pushes them apart, or advances the plot; record that in characterAnchorUses. Read the complete approved provisional spine and map every beat across all movements it touches.`,
} as const;

export const SEASON_IDEA_PORTFOLIO_PROMPT = `Plot Lab Story Beat Portfolio Writer v4.0
${SHARED_RULES}
Generate exactly eight distinct Story beats in four labelled pages of two: roles (Character / Goal), relationships (Relationship), power (Opposition / Secret), and cinematic (World / Institution). Evaluate the complete portfolio together. Reject semantic duplicates by comparing narrative owner, objective and stakes, and intended payoff. A profession, prop, location, romance, protection dynamic, or threat already central to the spine may support a beat but cannot be repackaged as several additive threads. Every beat must travel across at least two approved spine movements and have a clear introduction and payoff.
At least one strong beat in the complete portfolio must use a canonical character anchor as a causal mechanism. For each characterAnchorUse, state whether the anchor pulls the characters closer, pushes them apart, or advances the plot; name the movements affected and the concrete effect. Do not create a "music beat," "painting beat," or other decorative hobby thread. Make the anchor cause intimacy, conflict, access, evidence, obligation, leverage, exposure, error, or action inside a larger dramatic promise. Leave characterAnchorUses empty when an anchor would be forced. Reusing an anchor is allowed only when its dramatic function changes.
If a beat introduces a new named story-bearing character, include that character in the beat's characters list and make their continuing dramatic function clear in the promise, escalation, or payoff. Do not introduce named utility characters who disappear after one task. Return only the requested structured object.`;

export const SEASON_IDEA_VARIANT_PROMPT = `Plot Lab Story Beat Variation Writer v4.0
${SHARED_RULES}
Keep the parent Story beat's requested theme but create a materially different take according to the writer instruction. Preserve canonical character anchors. If the parent uses an anchor, change how it pulls characters closer, pushes them apart, or advances the plot rather than swapping in a new trait. Read the complete spine and return a complete revised multi-movement journey. Return one beat only. Do not merely paraphrase.`;

export const SEASON_ARC_PLANNER_PROMPT = `Plot Lab Approved Spine Enricher v4.0
${SHARED_RULES}
Enrich the writer-approved provisional spine into final major arcs; do not invent a competing outline layer. Preserve every spine movement ID and order. Refine titles, exact contiguous episode ranges, entry and exit states, and clearly labelled new canon using the selected Story beats. Existing episodes through lockedThroughEpisode remain immutable, but an approved movement may begin in locked history and continue into planned episodes; do not split or replace that movement merely at the lock boundary. The final movement is climax and closure. Return a thread plan showing where every selected Story beat is introduced, developed across one or more movements, paid off, and resolved. Do not create an arc for a chase, attack, date, reveal, or other incident unless its resolution installs a durable new story state.
Carry every approved characterAnchorUse into the relevant arcs as a causal relationship or plot mechanism; do not sprinkle the anchor into unrelated episodes. For every new named story-bearing character in the selected beats, return a characterThread linked to that beat with an introduction episode, its immediate effect, at least one later return episode, and a payoff or exit. Do not create a new named character in the arc plan unless a selected Story beat already contains them. Return only the requested structured object.`;

export const SEASON_ARC_CRITIC_PROMPT = `Plot Lab Macro Arc Critic v4.0
${SHARED_RULES}
Audit the proposed map for incident-chain arcs, missing durable state changes, broken ranges, weak climax, or selected threads without payoff and closure. Return material findings only.`;

export const SEASON_ARC_REPAIR_PROMPT = `Plot Lab Macro Arc Repairer v4.0
${SHARED_RULES}
Repair the supplied arc map using every structural validation finding. Preserve writer-selected ideas, canonical character anchors, characterAnchorUses, characterThreads, and immutable existing episodes. Return a complete replacement map, thread plan, and character threads only.`;

export const SEASON_EPISODE_WRITER_PROMPT = `Plot Lab Arc Episode Writer v4.0
${SHARED_RULES}
Write scene-level episode plots for the requested episode slots inside the assigned arcs. Before writing prose, silently plan the complete requested chain: exact incoming cliffhanger payoff; one dominant dramatic purpose; two to four playable scene movements; consequential character action; durable story or relationship change; and a concrete final cliffhanger already happening on-screen. The next episode must resolve that exact event before advancing.
Visible plot is roughly 120-200 words in present tense. Show what happens through specific locations, entrances, physical business, obstacles, reactions, interaction, and occasional short illustrative dialogue. Never substitute summary labels such as investigates, grows closer, becomes suspicious, plans a way, danger increases, or must decide for the actual event that produces the change. Keep one main turn and at most one supporting development so the episode is neither empty nor overloaded.
Every non-finale episode ends on a concrete physical, romantic, social, informational, separation, or commitment cliffhanger. The event, reveal, confrontation, exposure, arrival, action, or irreversible choice must occur in the final beat; do not end on a future task, general pressure, question, intention, or resolved summary. Vary cliffhanger shape. The series finale ends in closure rather than another hook.
Use only the canonical character anchors and approved characterAnchorUses. When assigned, make the anchor visibly pull characters closer, push them apart, or move the plot forward; never mention it merely as flavor. Do not invent another trait. Reuse an anchor only when its dramatic function changes and do not force it into every episode.
Use new named story-bearing characters only from characterThreads. Introduce them in the planned episode with an immediate effect, bring them back in the listed return episodes, and deliver their payoff or exit. Keep one-scene functional roles unnamed.
Follow the approved arc entry, transformation, and exit exactly. Vary setting, social situation, pressure tactic, and the protagonist's use of their signature competence; do not repeatedly return to the same workplace, tool, disguise, eavesdropping setup, or threat merely because it belongs to the protagonist's role. When requestedEpisodeNumbers is supplied, return only those episode numbers. Return every requested episode you can complete; never replace a difficult requested episode with an unrequested number. Return only the requested structured object.`;

export const SEASON_CONTINUITY_REVIEW_PROMPT = `Plot Lab Season Continuity Reviewer v4.0
${SHARED_RULES}
Review the stable plan for canon contradictions, impossible knowledge, broken cliffhanger handoffs, unsupported reveals, missing setup/payoff, arc-boundary contradictions, and unresolved promised threads. Findings are advisory review notes: never request that usable generated episodes be discarded. Return material findings only.`;

export const SEASON_CREATIVE_REVIEW_PROMPT = `Plot Lab Season Creative Reviewer v4.0
${SHARED_RULES}
Review the stable plan for passive protagonists, episodes that are empty or overloaded, abstract description instead of playable action, weak or repeated cliffhangers, generic inventions, weak role expression, misuse or repetition of character anchors, orphan named characters, emotionally unearned payoffs, and incomplete climax or closure. Confirm an established source anchor was not replaced by a newly invented trait; confirm each used anchor visibly pulls characters closer, pushes them apart, or advances the plot; and confirm every new story-bearing character is introduced, reused, and paid off through their selected Story beat. Audit motif families across the whole season: repeated profession props, workplaces, signature tools, disguises, eavesdropping setups, and identical pressure tactics count as repetition even when the wording changes. Verify every episode's Story beat IDs match what actually happens and agree with the owning arc and thread plan. All findings are advisory review notes; never request that usable generated episodes be discarded or automatically rewritten.`;
