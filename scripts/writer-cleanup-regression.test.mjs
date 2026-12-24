import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  RECOVERY_ONLY_TAB_TYPES,
  RETIRED_AI_JOB_KINDS,
  RETIRED_AI_MODES,
  RETIRED_PROMPT_IDS,
  isRecoveryOnlyTabType,
} from "../src/lib/feature-lifecycle.ts";

const root = path.resolve(import.meta.dirname, "..");
const read = (...segments) => fs.readFileSync(path.join(root, ...segments), "utf8");

for (const type of [
  "series_skeleton",
  "ads",
  "world_state",
  "beat_sequence",
  "episode_sketches",
  "story_logic",
  "pipeline_playground",
]) {
  assert.equal(isRecoveryOnlyTabType(type), true, `${type} must be recovery-only`);
  assert.ok(RECOVERY_ONLY_TAB_TYPES.includes(type));
}

for (const kind of [
  "next_episode_plot",
  "next_reference_episode",
  "pilot_episode",
  "series_skeleton",
  "series_skeleton_predefined",
  "series_skeleton_auto",
]) {
  assert.ok(RETIRED_AI_JOB_KINDS.has(kind), `${kind} must be rejected`);
}

for (const mode of ["pipe_world_state", "pipe_plot_synth", "ad_lab_draft"]) {
  assert.ok(RETIRED_AI_MODES.has(mode), `${mode} must be rejected`);
  assert.ok(RETIRED_PROMPT_IDS.has(mode), `${mode} must be hidden from the prompt registry`);
}

const canonicalTabs = read("src", "lib", "canonical-tabs.ts");
assert.match(canonicalTabs, /filter\(\(spec\) => !isRecoveryOnlyTabType\(spec\.type\)\)/);
assert.match(canonicalTabs, /title: "Document Studio"/);

const tabsRoute = read("src", "app", "api", "documents", "[id]", "tabs", "route.ts");
assert.match(tabsRoute, /isRecoveryOnlyTabType\(type\)/);
assert.match(tabsRoute, /code: "FEATURE_RETIRED"/);
assert.match(tabsRoute, /title: "Document Studio"/);

const jobRoute = read("src", "app", "api", "ai", "jobs", "route.ts");
assert.match(jobRoute, /RETIRED_AI_JOB_KINDS\.has\(promptKind\)/);
assert.match(jobRoute, /status: 410/);

const editRoute = read("src", "app", "api", "ai", "edit", "route.ts");
assert.match(editRoute, /RETIRED_AI_MODES\.has\(safeMode\)/);
assert.match(editRoute, /status: 410/);

const promptRoute = read("src", "app", "api", "prompts", "route.ts");
assert.match(promptRoute, /session\.user\.role !== "admin"/);
assert.match(promptRoute, /READ_ONLY_REGISTRY/);

const documentPage = read("src", "app", "doc", "[id]", "page.tsx");
assert.match(documentPage, /AI Chat/);
assert.doesNotMatch(documentPage, />Export Ads</);
assert.doesNotMatch(documentPage, />Ad Lab</);
assert.doesNotMatch(documentPage, /aiJob\.start\("pilot_episode"\)/);

const qualityRoute = read("src", "app", "api", "documents", "[id]", "quality-eval", "route.ts");
assert.match(qualityRoute, /eq\(tabs\.type, "series_overview"\)/);
assert.doesNotMatch(qualityRoute, /eq\(tabs\.type, "series_skeleton"\)/);

const classificationRoute = read("src", "app", "api", "documents", "[id]", "classify-characters", "route.ts");
assert.match(classificationRoute, /tab\.type === "series_overview"/);
assert.doesNotMatch(classificationRoute, /tab\.type === "series_skeleton"/);

console.log("Writer cleanup regression checks passed.");
