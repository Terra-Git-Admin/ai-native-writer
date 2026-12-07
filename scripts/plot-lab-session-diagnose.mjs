import { readFile } from "node:fs/promises";

const path = process.argv[2];
if (!path) { console.error("Usage: npm run plot-lab:diagnose -- <plot-lab-export.json>"); process.exit(1); }
const raw = path === "-"
  ? await new Promise((resolve, reject) => { let value = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", (chunk) => { value += chunk; }); process.stdin.on("end", () => resolve(value)); process.stdin.on("error", reject); })
  : await readFile(path, "utf8");
const data = JSON.parse(raw);
if (data.schemaVersion !== 1 || !data.metadata?.sessionId) { console.error("Unsupported Plot Lab session export."); process.exit(2); }
const decisions = data.decisionEvents ?? [];
const feedback = data.feedbackEvents ?? [];
const failures = data.failures ?? [];
const calls = data.aiCalls ?? [];
const ratings = (value) => feedback.filter((event) => event.rating === value).length;
const links = data.generationLinks ?? [];
const unusedFeedback = feedback.filter((event) => !links.some((link) => (link.inputArtifactRefs ?? []).some((ref) => ref.artifactType === event.artifactType && ref.artifactId === event.artifactId)));

console.log(`# Plot Lab session ${data.metadata.sessionId}`);
console.log(`- Exported: ${data.exportedAt}`);
console.log(`- Mode: ${data.configuration?.mode ?? "unknown"}`);
console.log(`- Artifacts: ${data.integrity?.counts?.ideas ?? 0} ideas, ${data.integrity?.counts?.arcs ?? 0} arcs, ${data.integrity?.counts?.episodes ?? 0} episodes`);
console.log(`- Feedback: ${ratings("up")} up, ${ratings("down")} down, ${ratings("neutral")} neutral`);
console.log(`- AI calls: ${calls.length}; failed jobs: ${failures.length}`);
console.log("\n## Stage funnel");
for (const call of calls) console.log(`- ${call.stage ?? "unknown"} attempt ${call.attempt ?? 1}: ${call.status ?? "unknown"} (${call.durationMs ?? "?"} ms)`);
console.log("\n## Decisions");
for (const event of decisions) console.log(`- ${event.type}: ${event.status}`);
console.log("\n## Failures");
if (!failures.length) console.log("- None recorded");
for (const failure of failures) console.log(`- ${failure.stage ?? "unknown"}: ${failure.reason ?? "No safe diagnostic"}`);
console.log("\n## Feedback without a traced follow-up");
if (!unusedFeedback.length) console.log("- None detected");
for (const event of unusedFeedback) console.log(`- ${event.artifactType}:${event.artifactId} ${event.rating}${event.note ? ` — ${event.note}` : ""}`);
