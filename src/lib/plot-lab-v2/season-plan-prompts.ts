// Plot Lab Season Planner prompt suite v5.18.
// v5.18 - 2026-12-28: Add explicit signed Narrative Day coordinates and transitions to every generated episode Plot.
// v5.17 - 2026-12-22: Split Portrait and Landscape route architecture into mutually exclusive runtime prompt contracts.
// v5.16 - 2026-12-22: Make cliffhanger and handoff rules orientation-aware so Landscape milestones build to one chapter-ending turn.
// v5.15 - 2026-12-14: Let Pre Monet choose and return its own monetization-turn endpoint; persist that boundary for later Post Monet planning.
// v5.14 - 2026-12-11: Let Post Monet choose a natural 30+ episode ending instead of requiring a writer-entered final episode.
// v5.13 - 2026-12-11: Separate manually selected Pre/Post Monet routes, scope instructions to the active route, and forbid planning inside canonical episode numbers.
// v5.12 - 2026-12-11: Treat Microdrama Plots as a sparse immutable canon set and generate only missing episode numbers while bridging into future canonical episodes.
// v5.11 - 2026-12-11: Treat the final two saved canonical plots as the immutable continuation handoff after canon refresh.
// v5.10 - 2026-12-11: Keep incidental source props scene-local instead of turning them into recurring character business or emotional shorthand.
// v5.9 - 2026-12-11: Require visible first-use motivation before access or opportunity in every episode plot.
// v5.8 - 2026-12-11: Limit every visible Story beat to a short title and one causal sentence of at most 18 words.
// v5.7 - 2026-12-10: Treat Story beats as independent creative expansions rather than ideas gated by Episode 1 or the provisional spine.
// v5.6 - 2026-12-10: Add compact review prose, exact accepted-episode handoff, behavioral fidelity, event-onset discipline, and intent-first feedback handling.
// v5.5 - 2026-12-10: Generate Story beats with the provisional spine, prioritize new causal ideas over Episode 1 wording, and interpret feedback as creative intent rather than copy.
// v5.4 - 2026-12-09: Add checkpoint regeneration, locked-canon replacement precedence, and global entity consistency.
// v5.3 - 2026-12-09: Diversify typed Story beats, let writers lock pre/post-monetization activation, and constrain each episode to one situation with one or two movements.
// v5.2 - 2026-12-09: Preserve the approved spine movement count, use 6-9 episode movement ranges toward a 30+ episode season, and keep the monetization episode inside its runway movement.
// v5.1 - 2026-12-09: Backplan the Episode 8 paywall, require an earned cliffhanger and explicit next-episode response, and preserve structured writer directives across sequential episode chunks.
// v5.0 - 2026-12-08: Make Story beats spine-linked, backplan requested episode outcomes, engineer monetization upstream, and remove forced cliffhangers and review-loop assumptions.
// v4.0 - 2026-12-08: Make canonical character anchors causal inside Story beats, plan newcomer use upstream, and write scene-level episodes with concrete cliffhanger handoffs.

import type { DocumentOrientation } from "@/lib/document-orientation";

export const SEASON_PLAN_PROMPT_VERSION = "v5.18";

const COMMON_STORY_FRAMEWORK = `
CORE STORY FRAMEWORK
- Preserve the approved spine movement count by default. Extend or rebalance ranges before adding another movement; add or split a movement only when the writer requests it or an essential major reversal cannot fit, and surface that structural change for confirmation.
- In a Pre Monet route, choose an earned monetization episode, keep it inside the opening runway movement, and make it the route endpoint. In a Post Monet route, monetization is immutable history and must not be replanned.
- Accepted episode plots are immutable history. Never claim a setup occurred in locked material unless it is visible in that material.
- Canon may contain future locked episodes after a missing range. Generate only requestedEpisodeNumbers. Never rewrite, renumber, summarize as newly generated, or contradict an episode in immutableCanonicalEpisodes. When a requested gap ends immediately before future canon, make the final generated episode land causally and continuously into that next locked episode.
- Writer directives are binding. Character and canon corrections persist downstream. A request for a particular episode outcome requires planning its prerequisites in earlier unlocked episodes.
- Directives are chronological. A later confirmed correction supersedes an earlier incompatible instruction everywhere. If the writer replaces or renames an antagonist, character, relationship, motive, or event owner, remove the superseded version from every generated summary, anchor, beat, arc, and episode unless the writer explicitly keeps both.
- Interpret feedback as a requested change to causality, timing, behavior, or consequence. Replace the underlying choice that caused the problem. Never echo, negate, disclaim, or justify the feedback with phrases such as "not romantically," "without falling in love," or "in a non-romantic way."
- The approved story spine is the current central route, not the creative boundary for Story beats. Beat candidates may introduce a strong new direction that does not yet appear in Episode 1 or the provisional spine. Only selected beats must later be integrated causally into the route before episode generation.
- Autobuild uses three complementary Story beats; guided mode allows three or four. Episode incidents and discoveries do not increase this route-level count.
- A selected Story beat's activationWindow is binding. pre_monetization may activate on or before the paywall and continue afterward. post_monetization is strict: do not seed, mention, set up, activate, attach to a character thread, or use that beat in an episode through the paywall episode.
- Use this causal chain: incoming cause -> pressure -> motivated character choice and visible action -> consequence or reversal -> changed state -> outgoing pressure.
- For every named character who affects the plot, establish motive, present intention, relevant knowledge, capability or authority, access, opportunity, expected outcome, and actual consequence.
- Coincidence, unexplained access, convenient discoveries, random utility characters, and unseeded institutions cannot advance or resolve the story.
- A discovery needs an active objective, a reason to suspect the answer exists, a directing clue, credible access, opportunity, and a consequence or cost.
- Preserve source-established traits, hobbies, responsibilities, and rituals when causally useful. Use them to pull characters closer, push them apart, or advance the plot. Do not invent a replacement trait. If no useful anchor exists, invent at most one only when the story genuinely needs it.
- Treat a source prop as scene-local by default. Reuse it only when the current plot causally depends on that exact object. Its appearance in Episode 1 is not evidence that it is a recurring character anchor. Never make a character carry, clutch, grip, display, or consult an incidental prop for comfort, anxiety, identity, continuity, or generic scene business.
- The following unit must continue from the prior changed state or outgoing pressure.
- A time or location jump may follow that response only when no live action is waiting and the causal progression remains clear.
- Use plain writer language. Never expose internal craft labels, audits, or reference-series names.
- Writer-facing prose must be concrete and compact: name who does what, to whom, and what changes. Use no ornamental modifiers or generic intensifiers. Write "X wears a mascot suit and bakes a cake for Y," not "X dons a majestic beautiful mascot suit and bakes a cake sweet enough to sate the gods."
`;

const PORTRAIT_ROUTE_FRAMEWORK = `
PORTRAIT ROUTE CONTRACT
- Plan the complete active route as short-form episodes. When requiredEndingEpisode is present it is binding; otherwise choose a natural season ending no earlier than Episode 30, typically Episodes 33-35, and extend farther when the story or existing canon needs it.
- Normal spine movements should usually carry 6-9 contiguous episodes.
- Every episode ends on an earned cliffhanger. Valid forms include revelation, active threat, direct demand, relationship reversal, consequential decision, goal obstruction, arriving consequence, action already underway, or imminent public exposure. Vary type and scale. Do not manufacture a new attack, authority, contract, event, or emergency merely to create an ending.
- The next episode must answer, evade, react to, continue, or deliberately defer the live cliffhanger before advancing.
- A time or location jump may come first only when the prior cliffhanger explicitly concerns a future event and no live action is waiting.
- Continue through the full natural season ending.
`;

const LANDSCAPE_ROUTE_FRAMEWORK = `
LANDSCAPE ROUTE CONTRACT
- Plan exactly one chapter of five or six sequential, compatibility-labelled episode milestones and end at that chapter boundary.
- Treat spine movements as subranges inside the active chapter. Rebalance them within the chapter rather than extending its endpoint.
- Only the final milestone owns the chapter-ending turn. Earlier milestones need a useful causal handoff, not an artificial cliffhanger or complete mini-arc.
- A milestone may continue through a clean causal handoff without manufacturing an immediate crisis. A time or location jump may begin the next milestone when the prior state is settled and the chapter's causal progression remains clear.
- Return only the active chapter.
`;

export function seasonPromptForOrientation(basePrompt: string, orientation: DocumentOrientation): string {
  const routeContract = orientation === "landscape" ? LANDSCAPE_ROUTE_FRAMEWORK : PORTRAIT_ROUTE_FRAMEWORK;
  return `${basePrompt}\n${routeContract}`;
}

const BEAT_CREATIVE_RULES = `
STORY BEAT CREATIVE RULES
- Episode 1 establishes the starting state, identities, relationships, and canon boundaries. It is not a list of ingredients for future Story beats.
- A beat needs no Episode 1 reference, keyword, prop, setup, or anchor. Do not score a beat lower because its new engine begins after the pilot.
- Do not turn an Episode 1 line, joke, injury, prop, gesture, personality adjective, or isolated action into a Story beat. Do not rename or enlarge a moment that already happened.
- Create an actual new causal idea compatible with the spine: a new objective, obligation, dilemma, secret, access problem, institution, resource constraint, relationship choice, or transfer of power.
- Do not limit Story beats to material already named in Episode 1. New characters, conditions, secrets, institutions, and complications are welcome when they create a strong new causal direction. Kamo in Nurse or memory loss in Prince may be introduced after the pilot even when Episode 1 never mentioned them. Present such material as a new future development with setup, motive, access, consequence, and payoff; never pretend the pilot already established it.
- Use writer feedback as creative intent, not wording to echo. If the writer says a character is flirty, invent a situation where that tendency changes another character's choice; do not write that the character acts "flirtatiously." If the writer mentions a future grand gesture, do not force an oversized literal gesture into the next available episode.
- Do not justify compliance with phrases such as "but not romantically," "without falling in love," or "in a non-romantic way." Change the underlying situation, timing, or choice instead.
- Each beat must still work when its source keywords are removed. If the idea depends on repeating those words, replace it.
- Generated beats do not need to reuse a canonical character anchor. Return characterAnchorUses=[]; the spine and character roles provide sufficient grounding.
`;

export const SEASON_MAPPER_PROMPT = `Plot Lab Story Spine Mapper v5.17
${COMMON_STORY_FRAMEWORK}
Read the source as a showrunner. Separate accepted canon, grounded inference, and open creative space. Identify the audience promise, protagonist pursuit, current relationship and opposition states, unresolved promises, role-specific capabilities, recent pressure patterns that should not be repeated, and compact behavioral rules for the story-bearing characters: what each wants, how they pursue it, what they avoid, how they behave under pressure, and what would be out of character.

State explicitly whether romance is a central audience promise. If it is, set romanceLed=true and name exactly the two primary romance characters using their canonical names. Otherwise set romanceLed=false and leave primaryRomanceCharacters empty.

Identify canonical character anchors for the protagonist, primary counterpart, and only genuinely important supporting characters. Search all accepted plots and character material before inventing anything. Preserve an existing anchor exactly. Do not invent an anchor by default.

Propose the strongest high-level story spine only inside the route range stated in writerGuidance. Each movement must state its dramatic purpose, central question, durable change, irreversible turn, and indicative contiguous episode range. Canonical episodes are context, never movements to rewrite. The movements must create clear places where additive Story beats can activate and later change the central route.

For Pre Monet, choose the strongest earned monetization turn after the route start, return its episode number as monetizationEpisode, and end the spine exactly there. Do not ask the writer to choose an episode number. For Post Monet, echo the supplied canonical monetizationEpisode, begin from the nearest preceding canonical episode's exact outgoing pressure, and do not create, revise, or backplan a monetization event.

${BEAT_CREATIVE_RULES}
After establishing the provisional spine, generate exactly eight distinct Story beats in four labelled pages of two: roles, relationships, power, and cinematic. Generate them in the same response only to save time. Do not derive them from the spine, limit them to events already visible there, or use Episode 1 as an idea gate. Start from the audience promise, character identities, genre, and open creative space. These are suggestions the writer may select, reject, edit, or replace later.

Evaluate the portfolio together. Reject duplicates by comparing owner, objective, stakes, spine movements affected, and payoff. Use at least five distinct beatTypes. When storyState.romanceLed is true, generate exactly three romance beats about the canonical primaryRomanceCharacters: one pulls them together through changed interpretation or chosen intimacy, one pushes them apart through mistrust, friction, or competing duty, and one creates a costly romantic choice, commitment, or separation. The other five beats must span at least four non-romance beatTypes. Return monetizationEpisode with the story state and spine.

For spineJourney, optionally identify where the new beat could enter, turn, or pay off if selected; empty arrays are valid when integration should be decided later. Never weaken a strong new idea merely to fill spine movement IDs. Give each beat a title of no more than six words and one concrete causal promise of no more than 18 words. No explanation, justification, adjective stack, setup/turn/payoff list, or second sentence may appear in the promise. Recommend exactly three complementary beats for dramatic potential, novelty, character fit, and directional variety, but do not preselect them for guided mode. Return the storyState, spine, four beat pages, and recommendedIdeaIds in one structured object.`;

export const SEASON_SPINE_REVISION_PROMPT = `Plot Lab Story Spine Revision Preview v5.17
${COMMON_STORY_FRAMEWORK}
Revise the provisional story state and spine in response to the writer. Return a complete proposedStoryState alongside the complete proposedSpine. Preserve immutable facts actually visible in existing episodes, stable movement IDs, unrelated approved material, and the approved movement count unless the writer explicitly confirms a structural change. A movement is not wholly immutable merely because its range overlaps a locked episode: future turns invented by Plot Lab remain revisable. A global entity replacement must update the opposition state, open promises, role capabilities, character anchors, and every unlocked movement; it may not preserve the superseded identity in generated future material. Keep the monetization episode inside its runway movement. If the writer requests an outcome in a particular episode, work backward to identify which spine movements must establish its character motive, access, opportunity, clue, relationship, or threat. Update only the causal consequences that must change. Return a plain-language impact preview; do not apply it automatically.`;

const BEAT_RULES = `
STORY BEAT RULES
${BEAT_CREATIVE_RULES}
- A Story beat is a route-level creative engine, not an episode incident or a paraphrase of the current route. It may introduce material outside Episode 1 and outside the provisional spine. If selected, the later arc-planning step will integrate it causally.
- Give every beat exactly one beatType: romance, betrayal, secret_reveal, rivalry_power, family_loyalty, revenge, danger, ambition_duty, or sacrifice_choice. This is the beat's dominant dramatic experience, not its generation lens.
- Recommend exactly one activation window. pre_monetization means the beat may activate on or before the paywall. post_monetization means it must remain completely absent through the paywall and start afterward.
- State who owns the beat, what they want, the counterforce that changes its direction, and the concrete payoff. spineJourney is a non-binding integration suggestion; leave its arrays empty when the current spine does not yet contain a natural place. A beat that only grows louder in the same direction is incomplete.
- Plan the beat's setup before its discovery, reversal, or payoff. The complete opening through monetization is available for setup; do not force every seed into Episodes 1-3.
- If the beat contributes to monetization, identify what must be established before the target episode and how the target episode changes the paid-story promise.
- A named story-bearing character needs a continuing causal function, not a one-scene task.
- The visible beat title is at most six words. The visible promise is exactly one causal sentence of at most 18 words; keep all supporting reasoning in the structured hidden fields.
`;

export const SEASON_IDEA_LENS_PROMPTS = {
  roles: `Plot Lab Roles and Institutions Story Beat Writer v5.17\n${COMMON_STORY_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats around the writer instruction, using character competence, duties, access, institutions, community, and rules. Keep them distinct in beatType, owner, direction, and payoff from prior supplied beats.`,
  relationships: `Plot Lab Relationship Story Beat Writer v5.17\n${COMMON_STORY_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats around the writer instruction, using desire, loyalty, intimacy, rivalry, family, sacrifice, moral dilemmas, and changed relationship power. Romance beats must change the relationship through behavior rather than proximity alone. Keep them distinct from prior supplied beats.`,
  power: `Plot Lab Power, Secrets, and Opposition Story Beat Writer v5.17\n${COMMON_STORY_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats around the writer instruction, using secrets, leverage, mystery, reputation, conflicting agendas, opposition, and transfers of power. Keep them distinct in beatType, owner, direction, and payoff from prior supplied beats.`,
  cinematic: `Plot Lab World and Institution Story Beat Writer v5.17\n${COMMON_STORY_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats around the writer instruction, using established customs, locations, obligations, and social systems. The world must pressure a character relationship or choice; location spectacle alone is not a Story beat.`,
  additional: `Plot Lab Additional Story Beats v5.17\n${COMMON_STORY_FRAMEWORK}\n${BEAT_RULES}\nGenerate four new Story beats that obey the writer instruction and are meaningfully different in beatType, owner, direction, and payoff from every supplied prior beat.`,
} as const;

export const SEASON_IDEA_PORTFOLIO_PROMPT = `Plot Lab Story Beat Portfolio Writer v5.17
${COMMON_STORY_FRAMEWORK}
${BEAT_RULES}
Generate exactly eight distinct Story beats in four labelled pages of two: roles, relationships, power, and cinematic. Evaluate the portfolio together. Reject duplicates by comparing owner, objective, stakes, spine movements affected, and payoff.

Use at least five distinct beatTypes across the eight. When storyState.romanceLed is true, generate exactly three romance beats about the canonical primaryRomanceCharacters: one pulls them together through changed interpretation or chosen intimacy, one pushes them apart through mistrust/friction/competing duty, and one creates a costly romantic choice, commitment, or separation. The other five beats must span at least four non-romance beatTypes. Do not disguise the same danger, pursuit, protection, or mystery thread under different labels.

Do not use Episode 1 or the provisional spine as an idea boundary. A profession, prop, location, romance, protection dynamic, or threat already central to the spine may support a beat but cannot be repackaged as several additive threads. spineJourney may suggest possible integration points or remain empty until selection.

Do not mine canonical character anchors for Story-beat premises. Return characterAnchorUses=[] for generated beats.

Order each page with its stronger option first. Across the full portfolio, do not treat the first option from each page as an automatic shortlist. Recommend exactly three complementary beats based on novelty, causal potential, distinct ownership, directional variety, and payoff—not on how closely they resemble the provisional spine. For a romance-led story the recommendations must include at least one romance beat and at least one non-romance beat. Return only the requested structured object.`;

export const SEASON_IDEA_VARIANT_PROMPT = `Plot Lab Story Beat Variation Writer v5.17
${COMMON_STORY_FRAMEWORK}
${BEAT_RULES}
Keep the parent beat's theme but create a materially different take according to the writer instruction. It may move beyond the provisional spine. Do not reuse Episode 1 wording or force canonical anchors into the take. Return one complete revised beat with characterAnchorUses=[] and optional spineJourney integration suggestions. Do not merely paraphrase.`;

export const SEASON_ARC_PLANNER_PROMPT = `Plot Lab Episode Architecture Planner v5.17
${COMMON_STORY_FRAMEWORK}
Convert the approved route spine and selected Story beats into the internal architecture used to write only the configured route. Preserve spine movement IDs, order, and count. Use explicit entry and exit states, but do not create a competing outline layer. If requiredEndingEpisode is present it is binding; otherwise choose and return the natural ending episode. Never assign generated setup, activation, turn, payoff, or character-thread work to immutableCanonicalEpisodeNumbers.

For each selected Story beat, obey its writer-controlled activationWindow while planning setup episode numbers, activation, turn, payoff, and resolution. A pre_monetization beat must activate on or before the paywall, though its turn or payoff may follow. A post_monetization beat is strictly dormant through the paywall: every setupEpisodeNumber, activationEpisode, turnEpisode, payoffEpisode, linked character-thread episode, and first arc use must be after the target episode. Never include a post_monetization beat in monetizationPlan.convergingIdeaIds.

In Pre Monet, plan the configured monetization turn backward inside unlocked route episodes only. In Post Monet, monetizationPlan is historical compatibility metadata: echo configuredMonetizationEpisode, leave setupSteps empty, and do not spend story architecture on a new paywall. Begin with the canonical monetization consequence and the nearest preceding canonical episode's exact outgoing pressure.

The monetization episode is the route's strongest conversion turn. It must leave the protagonist inside a concrete immediate problem with materially fewer choices, not merely announce future danger. Its writer may not replace it with a different ending turn.

TARGET-EPISODE BACKPLANNING
When a directive requests an outcome in Episode N, first define that visible event and changed state. Then work backward through opportunity, access, capability, intention, motive, trigger, earlier setup, owning spine movement, and selected Story beat. Place every missing prerequisite in the earliest natural unlocked episode. Do not retrofit locked episodes. After backplanning, keep a forward Because/Then path to the target and its immediate consequence.

Selected beats may pay off naturally before the finale. The final movement closes the central romance and main plot plus any threads still active there; do not drag every selected beat into the climax. New named characters must come from the spine or a selected beat and must have a continuing function, return, and payoff or exit.

When requiredEndingEpisode is present, end exactly there and rebalance rather than extending. Otherwise obey the active route contract and return its natural endpoint as endingEpisode. Do not fail merely because the route needs more episodes than an initial estimate. Return the complete requested structured object, preserving usable work even when a warning is necessary.`;

export const SEASON_EPISODE_WRITER_PROMPT = `Plot Lab Arc Episode Writer v5.18
${COMMON_STORY_FRAMEWORK}
Write scene-level episode plots for the requested slots inside the assigned architecture. Before writing prose, silently backplan any writer-requested target episode, then write the requested episodes forward as an uninterrupted causal chain. Treat the structured writer-directive ledger and its untouched raw instructions as binding.

Each episode needs one dominant episodeFunction and one primarySituation. Use one dramaticMovement by default. A second is allowed only when it causally complicates or turns that same situation; never add one to fill a quota. The visible plot must be no more than 100 words, with no minimum. Concrete action and consequence matter more than length.

The visible plot must carry the causal reason for every major action, not leave it only in characterChoice or another hidden field. Make this complete chain legible in order: cause -> motivation -> access -> opportunity -> action -> reaction -> consequence. When a character first searches for, steals, requests, enters, follows, investigates, hides, or uses something, name the concrete objective or threatened consequence that makes the action necessary before naming access or opportunity. “She uses the staff briefing to search for the key” is incomplete; state what the key unlocks and why that matters to her or her ally now. Never introduce the motive in a later episode after the action it caused. Before returning the batch, silently read every episode transition as Because/Then: because the prior episode created this pressure, the character wants this outcome; because they have this access and opportunity, they take this action; therefore another character reacts, the state changes, and the resulting pressure causes the next episode. Keep the plot within its existing 100-word limit: replace ornamental description, repeated setup, and low-value logistics with missing causal links. Do not add causal labels, audit text, parenthetical justification, extra fields, or extra sentences merely to explain the chain.

Fast pacing means concentrated pressure, consequential behavior, reaction, and changed state inside the primary situation. It never means stacking more locations, logistics, crises, or relationship milestones. Resolve live business before a time or location transition. If travel, a new workday, or a new location begins a different dramatic problem, make that the next episode. Time a deliberate disruption when the character has a visible motive to prevent separation, exposure, completion, or another imminent outcome.

Relationship progression must be selective. Proximity, accidental touching, rescue, banter, or atmosphere alone is not a relationship turn. Preserve anticipation and resistance; do not complete a romance, confession, or major intimacy milestone early unless binding writer guidance requires it.

Populate the causal fields precisely:
- episodeFunction: the one dramatic job this episode performs;
- primarySituation: the single time/place pressure containing that job;
- dramaticMovements: one or two concise playable goal/state turns, with no hidden third situation;
- incomingCause: the exact prior event creating present pressure;
- openingResponse: the exact first visible action, answer, evasion, reaction, continuation, or deliberate deferral that engages the prior unit's outgoing pressure;
- continuityMode: continuous when action continues without a gap; response_then_time_jump when the live business is engaged before a jump; deliberate_deferral when the character visibly chooses not to answer or act and that choice has a consequence; new_sequence only when no live business remains;
- narrativeDay and narrativeTransition are required Plot story data. Preserve any explicit signed Day anchor. Episode 1 uses Day 0 / Start only when no explicit anchor exists. Same day and Later same day keep a known prior coordinate; Next day increments it; otherwise use Unknown. Flashback and Flashforward are temporary and never move the mainline coordinate. Do not infer a transition merely from continuityMode.
- characterChoice: the actor's motive and present intention, plus credible access/opportunity and visible action;
- changedState: the durable change in knowledge, relationship, objective, power, safety, or available choices;
- outgoingHandoffType: classify the earned outgoing turn as revelation, threat, demand, relationship_reversal, decision, obstruction, consequence, active_action, or imminent_exposure;
- outgoingPressure: the earned consequence or causal handoff the next unit must address.

For the first requested episode in each missing range, treat the nearest preceding immutable canonical episode as the authoritative handoff. The first playable movement must visibly answer, evade, continue, or consequentially refuse that plot's live pressure before any time or location jump. For the last requested episode before a future immutable canonical episode, preserve every fact in that future episode and create the cleanest causal landing into its opening state. For later requested episodes inside a range, use the preceding generated episode's outgoingPressure. Never substitute a broad thematic cause such as pressure mounts, tensions rise, or the next day arrives.

Use this scene chain for every major movement: trigger -> character interpretation -> present intention -> visible action using credible access -> another character's reaction -> changed story or relationship state. Obey compactCanon.behavioralRules: express traits through tactics, choices, boundary tests, misreads, sacrifices, and consequences; never substitute the trait adjective itself. Small social actions such as a reluctant nod, withheld answer, protective gesture, public correction, or changed form of address should make evolving loyalties visible when causally natural.

Do not recycle a distinctive Episode 1 prop, joke, injury, task, or phrase as a recurring episode engine. Reuse it only when its meaning materially changes and the recurrence causes a new choice. Across the requested batch, reject repeated errands, repeated comfort rituals, or repeated conversations that return characters to the same state.
Do not make a character keep carrying, clutching, gripping, displaying, or consulting an incidental prop merely to show emotion or continuity. A poster, tablet, book, cup, phone, or other object returns only when the episode's causal action specifically depends on that exact object.

When writing toward a target ending turn, keep setup separate from event onset. Earlier units may establish prerequisites but may not begin the same physical attack, reveal, confrontation, or abduction. If action crosses one unit boundary, each unit must create a new tactical state rather than merely continuing the same attack.

A discovery requires a prior clue and motivated search. An antagonist action requires an established objective, capability, access, and reason to act now. A supporting character cannot appear only to deliver information, announce an event, trap someone, or manufacture an ending turn.

Any outgoing turn must change or constrain knowledge, relationship, objective, power, safety, or available choices. An accidental touch, stumble, gasp, crew reaction, teasing exchange, or proximity gag is not sufficient unless it creates a concrete personal consequence. Reserve major physical danger for moments whose threats and logistics were planted. Relational, informational, social, separation, commitment, and action-handoff turns are valid. The monetization episode must deliver the exact planned paywall image and turn at the moment of maximum constraint.

Follow beatEligibilityByEpisode exactly. A post_monetization beat must not appear in prose, causal fields, character behavior, or ideaIds through the paywall episode. For writerEdited existing episodes, their plot is authoritative; treat older hidden shape metadata only as lineage and recompute the shape if that episode is regenerated.

Use recurring locations and traits when causally natural. Vary them only when the story creates a reason, not for novelty. When requestedEpisodeNumbers is supplied, return only those numbers and every requested episode you can complete. Return only the requested structured object.`;
