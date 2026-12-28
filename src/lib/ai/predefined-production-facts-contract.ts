export const PREDEFINED_PRODUCTION_FACTS_CONTRACT_VERSION = "v1.2";

export const PREDEFINED_PRODUCTION_FACTS_CONTRACT = `
━━━ PREDEFINED PRODUCTION-FACT CONTRACT v1.2 ━━━

Production-fact markers are structured export data, not optional prose.

For every complete episode you generate or rewrite:
- Emit exactly one Narrative Day marker immediately before the first sequence.
- Emit another Narrative Day marker immediately before any later sequence whose narrative day changes.
- When the selected Microdrama Plot contains a formal Narrative Day marker, copy that marker exactly for the opening sequence. The Plot is authoritative; do not reclassify it from prose.
- Narrative Day is a relative signed coordinate, not an episode number or calendar date. Accept Day -100, Day 0, Day 100, or any other explicit integer anchor.
- For the first mainline story sequence, use an explicit supplied Day N anchor when present; otherwise establish the neutral origin Day 0 with Transition: Start. Day 0 does not assert a calendar date.
- Continue from a known prior coordinate only when supplied context explicitly supports Same day, Later same day, or Next day. Same/Later keeps the coordinate; Next day increments it by one. If the prior coordinate or transition is unknown, use Unknown rather than guessing.
- A temporary flashback or flashforward does not move the mainline counter. Use its explicit signed coordinate when supplied; otherwise use Unknown with the matching transition.
- Use only these transitions: Start, Same day, Next day, Later same day, Flashback, Flashforward, Unknown.
- If neither an explicit coordinate nor a deterministic transition from a known coordinate is available, use Unknown. Never omit the marker and never invent a day number.
- Preserve every existing production-fact marker verbatim unless the writer explicitly changes its underlying story fact.
- Restore a missing marker when the supplied plot or screenplay explicitly establishes the fact.
- Place every Appearance Requirement, Continuity Fact, Appearance Effect, or Group Requirement marker after the relevant Seq heading inside that sequence. Never place an optional marker before the first Seq heading or between a Narrative Day marker and its Seq heading.

Exact marker forms:
(Narrative Day: <Day signed-integer | Unknown> | Transition: <Start | Same day | Next day | Later same day | Flashback | Flashforward | Unknown>)
(Appearance Requirement: <person> | Occasion: <occasion> | Requirement: <story requirement> | Locked Details: <explicit detail; explicit detail>)
(Continuity Fact: <person> | Fact: <continuity fact>)
(Appearance Effect: <person> | Effect: <visible effect> | Status: <Starts | Ongoing | Resolved> | Severity: <source wording> | Detail: <visible effect>)
(Group Requirement: <group> | Appearance: <story requirement> | Speaking members: <explicit named or role-labelled members>)

Evidence boundaries:
- Record facts already explicit in the selected Predefined episode, its selected Microdrama Plot, or supplied continuity.
- Never decide wardrobe colour or color, design, Variant, Mod, reuse, asset generation, or any other Character Design choice.
- Use Appearance Effect for explicit blood, injury, dirt, wetness, disguise, or another visible appearance-changing incident. Silence never means Ongoing or Resolved.
- Use Group Requirement only when the story explicitly requires the group appearance or speaking members. Never invent members.
- Do not emit empty markers or unsupported optional facts.
`.trim();
