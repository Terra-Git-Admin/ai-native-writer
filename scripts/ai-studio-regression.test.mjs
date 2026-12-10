import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const includes = (source, value, message) => assert.ok(source.includes(value), message);

const [canonicalTabs, tabRail, studio, documentPage, historyRoute] = await Promise.all([
  read("src/lib/canonical-tabs.ts"),
  read("src/components/editor/TabRail.tsx"),
  read("src/components/ai/AIStudioWorkspace.tsx"),
  read("src/app/doc/[id]/page.tsx"),
  read("src/app/api/ai/chat-history/route.ts"),
]);

includes(canonicalTabs, "CURRENT_CANONICAL_TABS_VERSION = 5", "AI Studio must bump the canonical tab version.");
includes(canonicalTabs, 'type: "ai_studio"', "AI Studio must be a canonical document tab.");
includes(documentPage, 'activeTab?.type === "ai_studio"', "The document page must render Studio in the tab canvas.");
includes(documentPage, "<AIStudioWorkspace", "The Studio workspace must be wired into the document page.");
assert.ok(!tabRail.includes("Add full tab to AI Studio context"), "The document rail must not expose unexplained Studio shortcuts.");
includes(tabRail, 'if (tab.type === "ai_studio") return [];', "AI Studio must remain a standalone rail tab without document-heading children.");
includes(studio, 'label: "Default writer"', "Studio must present one generic default writer for the MVP.");
assert.ok(!studio.includes("STORY_THREAD_PROMPTS"), "Agent-specific Story Threads requests must remain hidden in the default-writer MVP.");
assert.ok(!studio.includes('id: "research_agent"'), "Unavailable agents must remain hidden in the MVP.");
assert.ok(!studio.includes('id: "outsiders_perspective"'), "Unavailable agents must remain hidden in the MVP.");
assert.ok(!studio.includes('id="studio-agent"'), "The MVP must not show a selector for unavailable agents.");
includes(studio, "Respond directly and specifically to the writer’s request", "All Studio agents must share one concise default instruction.");
includes(studio, "PlotPix AI Studio", "Studio must use the PlotPix product name.");
assert.ok(!studio.includes("No models available"), "The Studio header must not expose model configuration.");
includes(studio, 'DEFAULT_STUDIO_MODEL_ID = "gemini-3.1-pro-preview"', "Studio must default to Gemini 3.1 without exposing a model picker.");
assert.ok(!studio.includes("Always included"), "Every Studio context tab must be removable.");
assert.ok(!studio.includes("requiredTabs"), "Agents must not silently force document tabs into context.");
includes(studio, "Add whole document tabs or text files", "The context picker must describe the MVP context boundary.");
includes(studio, 'type="file"', "The context picker must support text-file attachments.");
includes(studio, "Entire tab", "Selected context must make whole-tab scope explicit.");
assert.ok(!studio.includes("sectionHeadings"), "MVP context selection must not imply unreliable section parsing.");
includes(studio, "Default instruction", "The shared agent instruction must be inspectable.");
includes(studio, "No context added yet.", "Empty Studio context must be explicit.");
includes(studio, '"max-w-[78%] rounded-2xl', "User messages must keep the compact right-aligned AI Studio pattern.");
includes(studio, '"w-full max-w-3xl px-1 text-sm leading-6 text-foreground"', "Studio responses must use a borderless full-width reading block.");
includes(studio, 'rows={Math.min(10, Math.max(2, editingValue.split("\\n").length))}', "Message editing must size to its content instead of opening an oversized fixed box.");
includes(studio, "Ctrl/⌘ + Enter to save", "The edit state must expose its save shortcut.");
includes(studio, "Writer instructions for this conversation", "Conversation instructions must reach the request.");
includes(historyRoute, "export async function PATCH", "Persisted Studio messages must be editable.");
includes(historyRoute, "afterId", "Rerun must be able to truncate later Studio messages.");
includes(historyRoute, "eq(aiChatHistory.mode, mode)", "Studio history clearing must not delete other assistant modes.");

console.log("AI Studio regression checks passed.");
