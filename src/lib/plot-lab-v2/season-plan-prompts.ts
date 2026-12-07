// Plot Lab Season Planner prompt suite.
// v3.2 — 2026-12-01: Enforce cross-lens motif diversity, explicit beat lineage, and varied episode staging.
// v3.1 — 2026-11-30: Treat episode counts as flexible targets, preserve partial episode work, and support targeted gap repair.
// v3.0 — 2026-11-30: Make the five-movement story spine the first approval step and map every Story beat across its full multi-movement journey.
// v2.0 — 2026-11-30: Add four-lens portfolio curation, macro season movements, thread closure, and writer-feedback regeneration.
// v1.0 — 2026-11-30: Add writer-friendly story ideas → arcs → episode plots workflow.

export const SEASON_PLAN_PROMPT_VERSION = "v3.2";

const SHARED_RULES = `
LOCKED PRODUCT RULES
- This is a portrait microdrama. Aim for roughly 32–35 episodes, but use fewer or more when the approved story genuinely needs it.
- Accepted episode plots are immutable history. Never rewrite them.
- The ending must fully close the romance, main plot, and every selected story thread.
- Bold invention must grow plausibly from existing roles, relationships, institutions, obligations, and world rules.
- Do not use arbitrary kidnapping, violence, conspiracy, or a new villain as a substitute for creativity.
- Use plain writer language. Never expose internal craft jargon or film titles.
- Story beats are recurring dramatic promises that develop, collide, turn, and pay off across multiple spine movements. They are not episode-level incidents.
- A major arc is an irreversible change in objective, relationship, power, knowledge, safety, allegiance, or available choices—not a short incident chain.
- The complete season contains four to six major arcs total, including arcs already completed in existing episodes. Default to five.
- Arc lengths should follow the story and may be unequal. Do not pad or compress an arc merely to hit a fixed episode count.
- The final planned arc is explicitly the climax and closure.
- Treat a protagonist's profession, signature prop, or defining skill as an anchor, not a substitute for distinct story engines. Reuse it only when the dramatic function materially changes.
`;

export const SEASON_MAPPER_PROMPT = `Plot Lab Story Spine Mapper v3.2
${SHARED_RULES}
Read the source as a showrunner. Separate accepted canon, grounded inference, and open creative space. Identify the audience promise, protagonist pursuit, current relationship and opposition states, unresolved promises, role-specific capabilities, and recent pressure patterns that should not be repeated.
Then propose one strongest provisional story spine of five high-level movements: world and disruption; growing pressure; major reversal; crisis and consequences; climax, payoff, and new reality. A writer instruction may justify four or six movements instead. Ground the opening movements in immutable existing episodes and mark them. Keep movements high-level: each must state its dramatic purpose, central question, durable change, irreversible turn, and approximate episode range. Return only the requested structured object.`;

export const SEASON_SPINE_REVISION_PROMPT = `Plot Lab Story Spine Revision Preview v3.2
${SHARED_RULES}
Revise the provisional spine in response to the writer. Preserve immutable existing episodes, stable movement IDs, and every unrelated movement. If a targeted movement changes later movements, update only the consequences that logically cascade. Return the complete proposed spine plus a plain-language impact preview: directly changed movements, downstream movements, preserved movements, and why. Do not apply the revision; this is an approval preview.`;

export const SEASON_IDEA_LENS_PROMPTS = {
  roles: `Plot Lab Roles and Institutions Story Beat Writer v3.2\n${SHARED_RULES}\nGenerate six radically different recurring Story beats from character competence, duties, professional access, institutions, community, and rules. Read the complete approved provisional spine. Map every beat across all movements it touches: introduction, one or more developments, one or more major turns, one or more payoffs, and optional aftermath.`,
  relationships: `Plot Lab Relationship Story Beat Writer v3.2\n${SHARED_RULES}\nGenerate six radically different recurring Story beats from desire, loyalty, intimacy, rivalry, family, sacrifice, moral dilemmas, and changed relationship power. Read the complete approved provisional spine. Map every beat across all movements it touches: introduction, development, major turns, payoffs, and optional aftermath.`,
  power: `Plot Lab Power, Secrets, and Opposition Story Beat Writer v3.2\n${SHARED_RULES}\nGenerate six radically different recurring Story beats from secrets, leverage, mystery, reputation, conflicting agendas, opposition, and transfers of power. Read the complete approved provisional spine. Map every beat across all movements it touches: introduction, development, major turns, payoffs, and optional aftermath.`,
  cinematic: `Plot Lab Cinematic Expansion Story Beat Writer v3.2\n${SHARED_RULES}\nGenerate six radically different recurring Story beats using abstract commercial-film mechanisms: competence reveal, rule exploit, forced alliance, protective betrayal, conflicting clocks, secret witness, false victory, reputation inversion, debt chain, public performance with private stakes, mirrored dilemma, and recurring ritual with changed meaning. Translate every mechanism into this story; never name or copy a film. Read the complete approved provisional spine and map every beat across all movements it touches.`,
  additional: `Plot Lab Additional Story Beats v3.2\n${SHARED_RULES}\nGenerate six new Story beats that obey the writer instruction and are meaningfully different from the supplied prior beats. Read the complete approved provisional spine and map every beat across all movements it touches.`,
} as const;

export const SEASON_IDEA_CURATOR_PROMPT = `Plot Lab Story Beat Portfolio Curator v3.2
${SHARED_RULES}
Curate the supplied candidates into four pages of exactly six Story beats. Detect semantic duplicates across pages, keep the stronger story-specific version, and replace every duplicate slot with a genuinely different beat from that page's lens. Audit motif families, not only repeated wording: forge, anvil, steel, smithing, weapons, and workshops are one profession/tool motif; equivalent story-specific families must also be grouped. A central profession, prop, location, secret, or pressure tactic may anchor the portfolio, but it must not become the main engine of multiple lenses. No motif family may dominate three or more lenses or more than one-third of all cards. Preserve and validate each beat's journey across the supplied spine. Add a concise reason the beat works and a concrete risk to watch. Preserve the four supplied page identities. Return only the requested structured object.`;

export const SEASON_IDEA_VARIANT_PROMPT = `Plot Lab Story Beat Variation Writer v3.2
${SHARED_RULES}
Keep the parent Story beat's requested theme but create a materially different take according to the writer instruction. Read the complete spine and return a complete revised multi-movement journey. Return one beat only. Do not merely paraphrase.`;

export const SEASON_ARC_PLANNER_PROMPT = `Plot Lab Approved Spine Enricher v3.2
${SHARED_RULES}
Enrich the writer-approved provisional spine into final major arcs; do not invent a competing outline layer. Preserve every spine movement ID and order. Refine titles, exact contiguous episode ranges, entry and exit states, and clearly labelled new canon using the selected Story beats. Existing episodes remain immutable. The final movement is climax and closure. Return a thread plan showing where every selected Story beat is introduced, developed across one or more movements, paid off, and resolved. Do not create an arc for a chase, attack, date, reveal, or other incident unless its resolution installs a durable new story state. Return only the requested structured object.`;

export const SEASON_ARC_CRITIC_PROMPT = `Plot Lab Macro Arc Critic v3.2
${SHARED_RULES}
Audit the proposed map for incident-chain arcs, missing durable state changes, broken ranges, weak climax, or selected threads without payoff and closure. Return material findings only.`;

export const SEASON_ARC_REPAIR_PROMPT = `Plot Lab Macro Arc Repairer v3.2
${SHARED_RULES}
Repair the supplied arc map using every validation finding. Preserve writer-selected ideas and immutable existing episodes. Return a complete replacement map and thread plan only.`;

export const SEASON_EPISODE_WRITER_PROMPT = `Plot Lab Arc Episode Writer v3.2
${SHARED_RULES}
Write compact episode plots for the requested episode slots inside the assigned arcs. Each episode inherits a cause, contains a character-owned choice, changes material or emotional state, and creates outgoing pressure. Visible plot is two or three natural sentences. Follow the approved arc entry, transformation, and exit exactly. Vary setting, social situation, pressure tactic, and the protagonist's use of their signature competence; do not repeatedly return to the same workplace, tool, disguise, eavesdropping setup, or threat merely because it belongs to the protagonist's role. When requestedEpisodeNumbers is supplied, return only those episode numbers. Return every requested episode you can complete; never replace a difficult requested episode with an unrequested number. Return only the requested structured object.`;

export const SEASON_CONTINUITY_REVIEW_PROMPT = `Plot Lab Season Continuity Reviewer v3.2
${SHARED_RULES}
Review the stable plan for canon contradictions, impossible knowledge, broken handoffs, unsupported reveals, missing setup/payoff, arc-boundary contradictions, and unresolved promised threads. Return material findings only.`;

export const SEASON_CREATIVE_REVIEW_PROMPT = `Plot Lab Season Creative Reviewer v3.2
${SHARED_RULES}
Review the stable plan for passive protagonists, repeated pressure shapes, stalled ideas, generic inventions, weak role expression, lost supporting characters, emotionally unearned payoffs, and incomplete climax or closure. Audit motif families across the whole season: repeated profession props, workplaces, signature tools, disguises, eavesdropping setups, and identical pressure tactics count as repetition even when the wording changes. Verify every episode's Story beat IDs match what actually happens and agree with the owning arc and thread plan; wrong or missing lineage is blocking. Distinguish blocking problems from advisory improvements.`;
