import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { composePromptForOrientation } from "../src/lib/ai/content-profile.ts";

const base = "PORTRAIT BASE PROMPT";

assert.equal(
  composePromptForOrientation(base, "next_reference_episode", "portrait"),
  base,
  "portrait prompts must remain byte-for-byte unchanged"
);

const landscapePlot = composePromptForOrientation(base, "plot_lab_chat", "landscape");
assert.ok(landscapePlot.startsWith(base), "landscape must preserve the selected base prompt");
assert.match(landscapePlot, /roughly 2 minutes/i);
assert.match(landscapePlot, /Five or six sequential milestones/i);
assert.match(landscapePlot, /Only the final milestone owns that ending turn/i);
assert.match(landscapePlot, /must not manufacture a cliffhanger/i);
assert.match(landscapePlot, /10-12 minute chapter/i);
assert.match(landscapePlot, /does not need an artificial cliffhanger/i);
assert.match(landscapePlot, /final milestone carry the strongest chapter-end turn/i);
assert.match(landscapePlot, /configured route range as one chapter of 5-6/i);
assert.match(landscapePlot, /Keep the existing \[H3\] Episode N headings/i);
assert.match(landscapePlot, /override conflicting portrait or microdrama pacing rules/i);

const landscapeScript = composePromptForOrientation(base, "next_reference_episode", "landscape");
assert.match(landscapeScript, /cinematic landscape frame/i);
assert.match(landscapeScript, /foreground\/midground\/background/i);
assert.match(landscapeScript, /Seq \/ Visual \/ Dialogue \/ V\.O\./i);
assert.match(landscapeScript, /Do not add camera jargon or shot lists/i);

const landscapeEvaluation = composePromptForOrientation(base, "feedback", "landscape");
assert.match(landscapeEvaluation, /chapter-level escalation/i);
assert.match(landscapeEvaluation, /Do not penalize.*portrait dialogue caps/i);

const schema = await readFile(new URL("../src/lib/db/schema.ts", import.meta.url), "utf8");
assert.match(schema, /orientation: text\("orientation".*\["portrait", "landscape"\]/s);
assert.match(schema, /\.default\("portrait"\)/);

const jobs = await readFile(new URL("../src/lib/ai/jobs.ts", import.meta.url), "utf8");
assert.match(jobs, /next_reference_episode" && orientation === "portrait"/);
assert.match(jobs, /contentProfileContractVersion/);

const seedPrompts = await readFile(new URL("../src/lib/ai/seed-prompts.ts", import.meta.url), "utf8");
assert.doesNotMatch(seedPrompts, /id:\s*["']landscape_/i, "landscape must not create duplicate prompt IDs");

const writerExport = await readFile(new URL("../src/lib/export/writer-export.ts", import.meta.url), "utf8");
const writerExportInterface = writerExport.match(/export interface WriterExport \{[\s\S]*?\n\}/)?.[0] ?? "";
assert.doesNotMatch(writerExportInterface, /orientation/, "Writer Export v3 must not leak document orientation into the handoff contract");
assert.match(writerExportInterface, /version: 4/);
assert.match(writerExportInterface, /storyContext/);
assert.match(writerExport, /parseH2Entities/);

console.log("Content profile regression checks passed.");
