#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const DEFAULT_REPOSITORY_URL = "https://github.com/Terra-Git-Admin/ai-native-writer";
const MAX_NOTES = 12;
const HIDDEN_COMMIT_TYPES = new Set(["build", "chore", "ci", "docs", "style", "test"]);
const RELEASE_GROUPS = new Map([
  ["ai-studio", "AI Studio"],
  ["export", "Imports & exports"],
  ["predefined", "Predefined Episodes"],
  ["plot-lab", "Portrait & Landscape planning"],
  ["landscape", "Portrait & Landscape planning"],
]);
const USER_FACING_SUMMARIES = new Map([
  ["preserve landscape chapter headings", "Preserve Landscape chapter headings so imported episodes stay in the correct chapter"],
  ["generate visual intention pairs", "Generate paired Visual and Intention tags"],
  ["remove episode cliffhanger pressure", "Stop forcing a cliffhanger on every Landscape episode"],
  ["align chapter milestone guidance", "Use chapter-specific milestone guidance"],
  ["separate portrait and landscape contracts", "Keep Portrait and Landscape planning rules separate"],
  ["decouple visual and sequence tags", "Keep Visual density independent from sequence-level Drama and Intention tags"],
  ["preserve conversational revisions", "Keep the latest revision during follow-up edits instead of reverting to older source text"],
  ["surface empty provider responses", "Show a clear error when the AI provider returns no response"],
]);
const INTERNAL_ONLY_SUMMARIES = new Set([
  "prefer local environment provider keys",
]);
const TECHNICAL_ONLY_WORDS = /\b(api|database|dependency|env|environment|hash|key|lineage|migration|provider|refactor|schema|sha|stream|telemetry)\b/i;

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function escapeSlackText(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function parseReleaseNotes(value) {
  return String(value ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean);
}

function sentenceCase(value) {
  const normalized = clean(value).replace(/\s+/g, " ").replace(/[.!]+$/, "");
  return normalized ? `${normalized[0].toUpperCase()}${normalized.slice(1)}` : "";
}

function conventionalCommit(subject) {
  const match = clean(subject).match(/^([a-z]+)(?:\(([^)]+)\))?!?:\s*(.+)$/i);
  if (!match) return { type: "", scope: "", summary: clean(subject) };
  return { type: match[1].toLowerCase(), scope: match[2]?.toLowerCase() || "", summary: match[3] };
}

function groupLabel(scope) {
  if (RELEASE_GROUPS.has(scope)) return RELEASE_GROUPS.get(scope);
  if (!scope) return "Writer";
  return sentenceCase(scope.replaceAll(/[-_]+/g, " "));
}

function userFacingSummary(summary) {
  const normalized = clean(summary).replace(/\s+/g, " ").replace(/[.!]+$/, "");
  const lower = normalized.toLowerCase();
  if (USER_FACING_SUMMARIES.has(lower)) return USER_FACING_SUMMARIES.get(lower);
  if (INTERNAL_ONLY_SUMMARIES.has(lower) || TECHNICAL_ONLY_WORDS.test(normalized)) return "";
  return sentenceCase(normalized);
}

function lowerFirst(value) {
  return value ? `${value[0].toLowerCase()}${value.slice(1)}` : "";
}

function joinSummaries(summaries) {
  if (summaries.length === 1) return summaries[0];
  if (summaries.length === 2) return `${summaries[0]} and ${lowerFirst(summaries[1])}`;
  return `${summaries[0]}; ${summaries.slice(1, -1).map(lowerFirst).join("; ")}; and ${lowerFirst(summaries.at(-1))}`;
}

export function curateCommitSubjects(subjects) {
  const groups = new Map();
  for (const subject of subjects) {
    const commit = conventionalCommit(subject);
    if (HIDDEN_COMMIT_TYPES.has(commit.type)) continue;
    const summary = userFacingSummary(commit.summary);
    if (!summary) continue;
    const label = groupLabel(commit.scope);
    const summaries = groups.get(label) || [];
    if (!summaries.includes(summary)) summaries.push(summary);
    groups.set(label, summaries);
  }
  const notes = [...groups].map(([label, summaries]) => `${label}: ${joinSummaries(summaries)}.`);
  return notes.length ? notes : ["Maintenance and reliability updates."];
}

export function releaseNotesFromGit({ fromSha, toSha = "HEAD", cwd = process.cwd() }) {
  if (!clean(fromSha)) throw new Error("A previous deployed SHA is required (--from or RELEASE_FROM_SHA).");
  const range = `${fromSha}..${toSha}`;
  const runLog = (args) => execFileSync("git", ["log", ...args, range], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const nonMerge = parseReleaseNotes(runLog(["--no-merges", "--reverse", "--format=%s"]));
  if (nonMerge.length) return curateCommitSubjects(nonMerge);
  return curateCommitSubjects(parseReleaseNotes(runLog(["--first-parent", "--reverse", "--format=%s"])));
}

function shortSha(value) {
  const normalized = clean(value);
  return normalized === "HEAD" ? "HEAD" : normalized.slice(0, 8);
}

export function buildSlackReleaseMessage({
  channel,
  notes,
  fromSha,
  toSha,
  environment = "Production",
  appName = "AI Native Writer",
  appUrl = "https://writer.plotpix.ai",
  repositoryUrl = DEFAULT_REPOSITORY_URL,
  deployedBy,
}) {
  if (!clean(channel)) throw new Error("SLACK_RELEASE_CHANNEL_ID is required.");
  if (!Array.isArray(notes) || notes.length === 0) throw new Error("At least one release note is required.");
  const visibleNotes = notes.slice(0, MAX_NOTES);
  const extraCount = Math.max(0, notes.length - visibleNotes.length);
  const bulletLines = visibleNotes.map((note) => `• ${escapeSlackText(note)}`);
  if (extraCount) bulletLines.push(`• …and ${extraCount} more change${extraCount === 1 ? "" : "s"}`);
  const compareUrl = `${repositoryUrl}/compare/${encodeURIComponent(fromSha)}...${encodeURIComponent(toSha)}`;
  const actorLine = clean(deployedBy) ? `\nDeployed by: ${escapeSlackText(deployedBy)}` : "";
  const fallbackText = `${appName} deployed to ${environment}: ${visibleNotes.map((note) => note.replace(/[.!]+$/, "")).join("; ")}`;

  return {
    channel,
    text: fallbackText.slice(0, 2900),
    unfurl_links: false,
    unfurl_media: false,
    blocks: [
      {
        type: "header",
        text: { type: "plain_text", text: `✅ ${appName} released`, emoji: true },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*Environment:* ${escapeSlackText(environment)}\n*Version:* \`${escapeSlackText(shortSha(toSha))}\`${actorLine}`,
        },
      },
      {
        type: "section",
        text: { type: "mrkdwn", text: `*What changed*\n${bulletLines.join("\n")}` },
      },
      {
        type: "actions",
        elements: [
          { type: "button", text: { type: "plain_text", text: "Open Writer" }, url: appUrl },
          { type: "button", text: { type: "plain_text", text: "View changes" }, url: compareUrl },
        ],
      },
    ],
  };
}

export async function postSlackRelease({ token, payload, fetchImpl = fetch }) {
  if (!clean(token)) throw new Error("SLACK_BOT_TOKEN is required.");
  const response = await fetchImpl("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) {
    throw new Error(`Slack release notification failed (${result.error || `HTTP ${response.status}`}).`);
  }
  return { channel: result.channel, timestamp: result.ts };
}

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === "--dry-run") {
      values.dryRun = true;
      continue;
    }
    if (!item.startsWith("--")) throw new Error(`Unknown argument: ${item}`);
    const [rawKey, inlineValue] = item.slice(2).split("=", 2);
    const value = inlineValue ?? argv[index + 1];
    if (inlineValue === undefined) index += 1;
    if (!value || value.startsWith("--")) throw new Error(`Missing value for --${rawKey}`);
    values[rawKey.replaceAll(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
  }
  return values;
}

export async function run(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  const fromSha = clean(args.from || env.RELEASE_FROM_SHA);
  const toSha = clean(args.to || env.RELEASE_TO_SHA || "HEAD");
  const manualNotes = parseReleaseNotes(args.notes || env.RELEASE_NOTES);
  const notes = manualNotes.length ? manualNotes : releaseNotesFromGit({ fromSha, toSha });
  const payload = buildSlackReleaseMessage({
    channel: clean(args.channel || env.SLACK_RELEASE_CHANNEL_ID),
    notes,
    fromSha,
    toSha,
    environment: clean(args.environment || env.RELEASE_ENVIRONMENT || "Production"),
    appName: clean(args.app || env.RELEASE_APP_NAME || "AI Native Writer"),
    appUrl: clean(args.appUrl || env.RELEASE_APP_URL || "https://writer.plotpix.ai"),
    repositoryUrl: clean(args.repositoryUrl || env.RELEASE_REPOSITORY_URL || DEFAULT_REPOSITORY_URL),
    deployedBy: clean(args.deployedBy || env.RELEASE_DEPLOYED_BY),
  });
  if (args.dryRun) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return { dryRun: true, payload };
  }
  const result = await postSlackRelease({ token: env.SLACK_BOT_TOKEN, payload });
  process.stdout.write(`Slack release notification sent to ${result.channel}.\n`);
  return result;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  run().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}

