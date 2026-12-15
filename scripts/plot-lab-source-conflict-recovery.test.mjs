import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const service = await readFile(
  new URL("../src/lib/plot-lab-v2/season-plan-service.ts", import.meta.url),
  "utf8",
);
const approveStart = service.indexOf(
  '} else if (envelope.action.kind === "approve_story_spine")',
);
const beginStart = service.lastIndexOf(
  '} else if (envelope.action.kind === "begin_season_plan")',
  approveStart,
);
const beginBlock = service.slice(beginStart, approveStart);

assert.ok(beginBlock.length > 0, "begin_season_plan branch must exist");
assert.doesNotMatch(
  beginBlock,
  /draft\.sourceReceipt\?\.sourceHash[\s\S]*SOURCE_CONFLICT/,
  "begin_season_plan must not reject a stale pre-generation intake receipt",
);
assert.match(
  beginBlock,
  /sourceReceipt: currentSource\.receipt, sourceBaseline: currentSource/,
  "begin_season_plan must pin the new route to the latest saved canon",
);

console.log("Plot Lab source-conflict recovery regression passed");
