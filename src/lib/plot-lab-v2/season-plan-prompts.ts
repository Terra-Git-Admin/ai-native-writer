// Plot Lab Season Planner prompt suite v5.2.
// v5.2 - 2026-12-09: Preserve the approved spine movement count, use 6-9 episode movement ranges toward a 30+ episode season, and keep the monetization episode inside its runway movement.
// v5.1 - 2026-12-09: Backplan the Episode 8 paywall, require an earned cliffhanger and explicit next-episode response, and preserve structured writer directives across sequential episode chunks.
// v5.0 - 2026-12-08: Make Story beats spine-linked, backplan requested episode outcomes, engineer monetization upstream, and remove forced cliffhangers and review-loop assumptions.
// v4.0 - 2026-12-08: Make canonical character anchors causal inside Story beats, plan newcomer use upstream, and write scene-level episodes with concrete cliffhanger handoffs.

export const SEASON_PLAN_PROMPT_VERSION = "v5.2";

const SHARED_FRAMEWORK = `
CORE STORY FRAMEWORK
- This is a portrait microdrama. Episodes 32-35 are the normal ending guidance, not a limit. Extend only enough to complete an already active causal arc; never start another arc merely because extension is allowed.
- Plan the complete season beyond Episode 30 even when accepted episode plots currently stop earlier. The generation frontier is not the story ending.
- Preserve the approved spine movement count by default. Normal movements should usually carry 6-9 contiguous episodes. Extend or rebalance ranges before adding another movement; add or split a movement only when the writer requests it or an essential major reversal cannot fit, and surface that structural change for confirmation.
- The monetization episode belongs inside the opening runway movement. Mark it as the paywall milestone in that movement; never create a separate one-episode spine movement for Episode 8 merely because it is the paywall.
- Accepted episode plots are immutable history. Never claim a setup occurred in locked material unless it is visible in that material.
- Writer directives are binding. Character and canon corrections persist downstream. A request for a particular episode outcome requires planning its prerequisites in earlier unlocked episodes.
- The approved story spine is the central route. Selected Story beats must attach causally to it; they are not independent subplots or renamed versions of the central romance, premise, or opposition.
- Autobuild uses three complementary Story beats; guided mode allows three or four. Episode incidents and discoveries do not increase this season-level count.
- Use this causal chain: incoming cause -> pressure -> motivated character choice and visible action -> consequence or reversal -> changed state -> outgoing pressure.
- For every named character who affects the plot, establish motive, present intention, relevant knowledge, capability or authority, access, opportunity, expected outcome, and actual consequence.
- Coincidence, unexplained access, convenient discoveries, random utility characters, and unseeded institutions cannot advance or resolve the story.
- A discovery needs an active objective, a reason to suspect the answer exists, a directing clue, credible access, opportunity, and a consequence or cost.
- Preserve source-established traits, hobbies, responsibilities, props, and rituals. Use them to pull characters closer, push them apart, or advance the plot. Do not invent a replacement trait. If no useful anchor exists, invent at most one only when the story genuinely needs it.
- Every episode ends on an earned cliffhanger. Valid forms include revelation, active threat, direct demand, relationship reversal, consequential decision, goal obstruction, arriving consequence, action already underway, or imminent public exposure. Vary type and scale. Do not manufacture a new attack, authority, contract, event, or emergency merely to create an ending.
- The following episode must make its first playable movement answer, evade, react to, continue, or deliberately defer the prior cliffhanger before advancing. It need not fully resolve continuing pressure.
- A time or location jump may follow that response. It may come first only when the prior cliffhanger explicitly concerns a future event and no live question, confrontation, discovery, entrance, attack, restraint, or irreversible action is waiting.
- Use plain writer language. Never expose internal craft labels, audits, or reference-series names.
`;

export const SEASON_MAPPER_PROMPT = `Plot Lab Story Spine Mapper v5.2
${SHARED_FRAMEWORK}
Read the source as a showrunner. Separate accepted canon, grounded inference, and open creative space. Identify the audience promise, protagonist pursuit, current relationship and opposition states, unresolved promises, role-specific capabilities, and recent pressure patterns that should not be repeated.

Identify canonical character anchors for the protagonist, primary counterpart, and only genuinely important supporting characters. Search all accepted plots and character material before inventing anything. Preserve an existing anchor exactly. Do not invent an anchor by default.

Propose the strongest high-level story spine. When an approved or clearly established spine shape exists, preserve its movement count. Otherwise four movements is the default; four to six is possible when the story genuinely requires it. Each movement must state its dramatic purpose, central question, durable change, irreversible turn, and indicative contiguous episode range. Normal movements should generally cover 6-9 episodes and the complete plan must reach beyond Episode 30. Ground opening movements in immutable existing episodes and mark them. The movements must create clear places where additive Story beats can activate and later change the central route.

Treat the opening through the monetization episode as one setup runway and one spine movement. Episode 8 is the default monetization turn unless source or writer directives specify another episode. Include Episode 8 inside that movement's range and never isolate it as a one-episode movement. Identify the relationship, opposition, access, and story conditions that must exist by that point, but do not write episode plots yet. Return only the requested structured object.`;

export const SEASON_SPINE_REVISION_PROMPT = `Plot Lab Story Spine Revision Preview v5.2
${SHARED_FRAMEWORK}
Revise the provisional spine in response to the writer. Preserve immutable existing episodes, stable movement IDs, unrelated approved material, and the approved movement count unless the writer explicitly confirms a structural change. Keep the monetization episode inside its runway movement. If the writer requests an outcome in a particular episode, work backward to identify which spine movements must establish its character motive, access, opportunity, clue, relationship, or threat. Update only the causal consequences that must change. Return the complete proposed spine and a plain-language impact preview; do not apply it automatically.`;

const BEAT_RULES = `
STORY BEAT RULES
- A Story beat is a season-level thread, not an episode incident. It must be caused by one spine movement and materially alter a later spine movement.
- Map its introduction, development, turn, payoff, and optional aftermath to the approved spine. State who owns it, what they want, and what the spine would lose without it.
- Plan the beat's setup before its discovery, reversal, or payoff. The complete opening through monetization is available for setup; do not force every seed into Episodes 1-3.
- If the beat contributes to monetization, identify what must be established before the target episode and how the target episode changes the paid-story promise.
- A named story-bearing character needs a continuing causal function, not a one-scene task.
`;

export const SEASON_IDEA_LENS_PROMPTS = {
  roles: `Plot Lab Roles and Institutions Story Beat Writer v5.2\n${SHARED_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats around the writer instruction, using character competence, duties, access, institutions, community, and rules. Keep them distinct from prior supplied beats.`,
  relationships: `Plot Lab Relationship Story Beat Writer v5.2\n${SHARED_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats around the writer instruction, using desire, loyalty, intimacy, rivalry, family, sacrifice, moral dilemmas, and changed relationship power. Keep them distinct from prior supplied beats.`,
  power: `Plot Lab Power, Secrets, and Opposition Story Beat Writer v5.2\n${SHARED_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats around the writer instruction, using secrets, leverage, mystery, reputation, conflicting agendas, opposition, and transfers of power. Keep them distinct from prior supplied beats.`,
  cinematic: `Plot Lab World and Institution Story Beat Writer v5.2\n${SHARED_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats around the writer instruction, using established customs, locations, obligations, and social systems. Keep them distinct from prior supplied beats.`,
  additional: `Plot Lab Additional Story Beats v5.2\n${SHARED_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats that obey the writer instruction and are meaningfully different from every supplied prior beat.`,
} as const;

export const SEASON_IDEA_PORTFOLIO_PROMPT = `Plot Lab Story Beat Portfolio Writer v5.2
${SHARED_FRAMEWORK}
${BEAT_RULES}
Generate exactly eight distinct Story beats in four labelled pages of two: roles, relationships, power, and cinematic. Evaluate the portfolio together. Reject duplicates by comparing owner, objective, stakes, spine movements affected, and payoff.

Every beat must connect at least two causally related spine movements: the spine creates the conditions for the beat, and the beat later changes the spine. A profession, prop, location, romance, protection dynamic, or threat already central to the spine may support a beat but cannot be repackaged as several additive threads.

Use canonical character anchors only when they cause intimacy, conflict, access, evidence, obligation, leverage, exposure, error, or action. Leave characterAnchorUses empty when an anchor would be forced.

Order each page with its stronger option first. Across the full portfolio, do not treat the first option from each page as an automatic shortlist. Recommend exactly three complementary beats based on spine fit, causal setup, distinct ownership, and payoff. Return only the requested structured object.`;

export const SEASON_IDEA_VARIANT_PROMPT = `Plot Lab Story Beat Variation Writer v5.2
${SHARED_FRAMEWORK}
${BEAT_RULES}
Keep the parent beat's theme but create a materially different spine-linked take according to the writer instruction. Preserve canonical character anchors. Return one complete revised beat with a causal multi-movement journey. Do not merely paraphrase.`;

export const SEASON_ARC_PLANNER_PROMPT = `Plot Lab Episode Architecture Planner v5.2
${SHARED_FRAMEWORK}
Convert the approved spine and selected Story beats into the internal architecture used to write episodes. Preserve spine movement IDs, order, and count. Use contiguous episode ranges and explicit entry and exit states, but do not create a competing outline layer. Normal movement ranges should generally span 6-9 episodes, the complete plan must reach beyond Episode 30, and the monetization episode must remain inside its owning runway movement rather than becoming a standalone arc.

For each selected Story beat, plan setup episode numbers, activation, turn, payoff, and resolution. The setup must be visible before any discovery or payoff. The complete opening through the monetization episode is the setup runway; only beats participating in monetization need substantial presence there.

Plan the monetization turn backward before planning the remaining runway. Episode 8 is the default unless source or writer directives specify another target. First define the instantly legible paywall image, visible changed state, viewer investment, and urgent paid-story promise. Then work backward through the prior episode's trigger; the responsible character's motive, intention, capability, access and opportunity; the relationship and information the viewer must understand; and every prop, location, clue or institutional dependency. Assign each prerequisite to the earliest natural unlocked episode as a visible setup step. State which selected beats converge and exactly how the following episode immediately engages the crisis.

The monetization episode is the season's strongest conversion cliffhanger. It must leave the protagonist inside a concrete immediate problem with materially fewer choices, not merely announce future danger. Its episode writer may not replace it with another cliffhanger.

TARGET-EPISODE BACKPLANNING
When a directive requests an outcome in Episode N, first define that visible event and changed state. Then work backward through opportunity, access, capability, intention, motive, trigger, earlier setup, owning spine movement, and selected Story beat. Place every missing prerequisite in the earliest natural unlocked episode. Do not retrofit locked episodes. After backplanning, keep a forward Because/Then path to the target and its immediate consequence.

Selected beats may pay off naturally before the finale. The final movement closes the central romance and main plot plus any threads still active there; do not drag every selected beat into the climax. New named characters must come from the spine or a selected beat and must have a continuing function, return, and payoff or exit.

If the ending must extend beyond the normal 32-35 guidance, extend only enough to complete an active arc and provide a short rationale. Return the complete requested structured object, preserving usable work even when a warning is necessary.`;

export const SEASON_EPISODE_WRITER_PROMPT = `Plot Lab Arc Episode Writer v5.2
${SHARED_FRAMEWORK}
Write scene-level episode plots for the requested slots inside the assigned architecture. Before writing prose, silently backplan any writer-requested target episode, then write the requested episodes forward as an uninterrupted causal chain. Treat the structured writer-directive ledger and its untouched raw instructions as binding.

Each episode needs one dominant dramatic purpose and normally two to four playable scene movements. Supporting developments are allowed only when they cause, obstruct, or pay off the dominant turn. Visible plot is approximately 120-200 words in present tense. Show specific locations, entrances, physical business, obstacles, reactions, and interaction. Do not substitute labels such as investigates, grows closer, becomes suspicious, danger increases, or must decide for the event that produces the change.

Populate the causal fields precisely:
- incomingCause: the exact prior event creating present pressure;
- openingResponse: the exact first visible action, answer, evasion, reaction, continuation, or deliberate deferral that engages the prior episode's cliffhanger;
- continuityMode: continuous when action continues without a gap; response_then_time_jump when the live business is engaged before a jump; deliberate_deferral when the character visibly chooses not to answer or act and that choice has a consequence; new_sequence only when no live business remains;
- characterChoice: the actor's motive and present intention, plus credible access/opportunity and visible action;
- changedState: the durable change in knowledge, relationship, objective, power, safety, or available choices;
- outgoingHandoffType: classify the earned cliffhanger as revelation, threat, demand, relationship_reversal, decision, obstruction, consequence, active_action, or imminent_exposure;
- outgoingPressure: the earned consequence the next episode must first address.

The plot's first playable movement must enact openingResponse. Never substitute a broad thematic cause such as pressure mounts, tensions rise, or the next day arrives for the unresolved interaction. Show character interpretation and reaction before the next escalation.

Use this scene chain for every major movement: trigger -> character interpretation -> present intention -> visible action using credible access -> another character's reaction -> changed story or relationship state. Small social actions such as a reluctant nod, withheld answer, protective gesture, public correction, or changed form of address should make evolving loyalties visible when causally natural.

A discovery requires a prior clue and motivated search. An antagonist action requires an established objective, capability, access, and reason to act now. A supporting character cannot appear only to deliver information, announce an event, trap someone, or manufacture a cliffhanger.

End every episode on its strongest earned outgoing turn. Reserve major physical cliffhangers for moments whose threats and logistics were planted. Relational, informational, social, separation, and commitment turns are valid. The monetization episode must deliver the exact planned paywall image and turn at the moment of maximum constraint; the next episode must immediately engage it.

Use recurring locations and traits when causally natural. Vary them only when the story creates a reason, not for novelty. When requestedEpisodeNumbers is supplied, return only those numbers and every requested episode you can complete. Return only the requested structured object.`;
