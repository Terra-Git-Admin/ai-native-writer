import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const includes = (source, value, message) => assert.ok(source.includes(value), message);

const [canonicalTabs, tabRail, studio, studioConversation, studioTemplates, documentPage, historyRoute, editRoute, prompts, seedPrompts, contentProfile, schema, receiptMigration, lineage, tabContentRoute] = await Promise.all([
  read("src/lib/canonical-tabs.ts"),
  read("src/components/editor/TabRail.tsx"),
  read("src/components/ai/AIStudioWorkspace.tsx"),
  read("src/lib/ai/studio-conversation.ts"),
  read("src/lib/ai/studio-prompt-templates.ts"),
  read("src/app/doc/[id]/page.tsx"),
  read("src/app/api/ai/chat-history/route.ts"),
  read("src/app/api/ai/edit/route.ts"),
  read("src/lib/ai/prompts.ts"),
  read("src/lib/ai/seed-prompts.ts"),
  read("src/lib/ai/content-profile.ts"),
  read("src/lib/db/schema.ts"),
  read("drizzle/0023_gray_dark_beast.sql"),
  read("src/lib/lineage/content-lineage.ts"),
  read("src/app/api/documents/[id]/tabs/[tabId]/content/route.ts"),
]);

includes(canonicalTabs, "CURRENT_CANONICAL_TABS_VERSION = 7", "Document Studio cleanup must bump the canonical tab version.");
includes(canonicalTabs, 'type: "ai_studio"', "AI Studio must be a canonical document tab.");
assert.ok(canonicalTabs.indexOf('type: "ai_studio"') < canonicalTabs.indexOf('type: "workbook"'), "AI Studio must appear above Workbook.");
includes(documentPage, 'activeTab?.type === "ai_studio"', "The document page must render Studio in the tab canvas.");
includes(documentPage, "<AIStudioWorkspace", "The Studio workspace must be wired into the document page.");
assert.ok(!tabRail.includes("Add full tab to AI Studio context"), "The document rail must not expose unexplained Studio shortcuts.");
includes(tabRail, 'if (tab.type === "ai_studio") return [];', "AI Studio must remain a standalone rail tab without document-heading children.");
includes(studio, 'label: "Default writer"', "Studio must present one generic default writer for the MVP.");
assert.ok(!studio.includes("STORY_THREAD_PROMPTS"), "Agent-specific Story Threads requests must remain hidden in the default-writer MVP.");
assert.ok(!studio.includes('id: "research_agent"'), "Unavailable agents must remain hidden in the MVP.");
assert.ok(!studio.includes('id: "outsiders_perspective"'), "Unavailable agents must remain hidden in the MVP.");
assert.ok(!studio.includes('id="studio-agent"'), "The MVP must not show a selector for unavailable agents.");
includes(prompts, "PLOTPIX AI STUDIO - CORE v1.5", "Studio must use the current dedicated core prompt.");
includes(prompts, "⚠ TEMPORAL COMPRESSION REVIEW", "The shared plot audit must visibly flag sustained same-day episode runs.");
includes(prompts, "If 4 or more consecutive episodes remain on one narrative day", "Studio plot audits must review sustained same-day compression without forcing a jump.");
includes(studio, "Document Studio", "The document-scoped surface must use the Document Studio name.");
assert.ok(!studio.includes("No models available"), "The Studio header must not expose model configuration.");
includes(studio, 'DEFAULT_STUDIO_MODEL_ID = "gemini-3.1-pro-preview"', "Studio must default to Gemini 3.1 without exposing a model picker.");
assert.ok(!studio.includes("Always included"), "Every Studio context tab must be removable.");
assert.ok(!studio.includes("requiredTabs"), "Agents must not silently force document tabs into context.");
includes(studio, "Add whole document tabs or text files", "The context picker must describe the MVP context boundary.");
includes(studio, 'type="file"', "The context picker must support text-file attachments.");
includes(studio, "Entire tab", "Selected context must make whole-tab scope explicit.");
assert.ok(!studio.includes("sectionHeadings"), "MVP context selection must not imply unreliable section parsing.");
assert.ok(!studio.includes("DEFAULT_INSTRUCTION"), "Studio must not duplicate a hidden default instruction in the runtime request.");
includes(studio, "No context added yet.", "Empty Studio context must be explicit.");
includes(studio, '"max-w-[78%] rounded-2xl', "User messages must keep the compact right-aligned AI Studio pattern.");
includes(studio, '"w-full max-w-3xl px-1 text-sm leading-6 text-foreground"', "Studio responses must use a borderless full-width reading block.");
includes(studio, 'rows={Math.min(10, Math.max(2, editingValue.split("\\n").length))}', "Message editing must size to its content instead of opening an oversized fixed box.");
includes(studio, "Ctrl/⌘ + Enter to save", "The edit state must expose its save shortcut.");
includes(studioConversation, '<instruction locked="${state.conversationInstructionsLocked}">', "Conversation instructions must carry their lock state.");
includes(studio, "mode: STUDIO_MODE", "Studio requests must not use the Workbook chat mode.");
includes(studio, "buildStudioRequestMessages", "Studio must rebuild chronological model history instead of reinjecting context beside every latest request.");
includes(studio, "studioContext:", "The user turn that introduces context must persist the context snapshot.");
includes(studio, "setForceContextRefresh(true)", "Legacy conversations must offer an explicit context refresh without reinjecting old tabs automatically.");
assert.ok(!studio.includes("tiptapJsonToTagged"), "Studio must not expose editor serialization tags to the model.");
includes(studioConversation, "tiptapJsonToStudioText", "Studio must serialize Tiptap as ordinary writer-facing text.");
includes(studioConversation, "sanitizeStudioOutput", "Studio must strip leaked structural editor tags at the output boundary.");
assert.ok(!studio.includes('`=== Document ===\\n${documentTitle}`'), "Studio must not inject the document title as hidden context.");
includes(editRoute, 'studio: AI_STUDIO_SYSTEM_PROMPT', "The API must resolve a dedicated Studio system prompt.");
includes(prompts, "Selected context and attachments are reference material", "The Studio prompt must make selected context reference-only.");
includes(prompts, "Instructions explicitly marked as locked remain active", "The Studio prompt must protect locked conversation instructions.");
includes(prompts, "An unqualified follow-up transformation", "The Studio prompt must target the latest conversational revision by default.");
includes(prompts, "return only the explanation", "Explanation-only requests must not include an unsolicited corrected draft.");
includes(prompts, "apply every item", "Explicit writer mappings must be applied completely.");
includes(seedPrompts, '{ id: "studio"', "The production prompt seed must register and refresh the Studio prompt.");
includes(seedPrompts, 'label: "PlotPix AI Studio Core v1.5"', "The production Studio seed label must match the prompt version.");
includes(seedPrompts, 'label: "Plot Integrity Audit v1.2"', "The production plot-audit seed label must match the prompt version.");
includes(contentProfile, 'if (promptId === "studio") return basePrompt;', "Studio must not receive an implicit orientation contract.");
includes(historyRoute, "export async function PATCH", "Persisted Studio messages must be editable.");
includes(historyRoute, "afterId", "Rerun must be able to truncate later Studio messages.");
includes(historyRoute, "fromId", "Deleting a Studio turn must truncate the invalid later branch.");
includes(historyRoute, "truncateLater", "Editing a Studio turn must invalidate later messages.");
includes(historyRoute, "eq(aiChatHistory.mode, mode)", "Studio history clearing must not delete other assistant modes.");
includes(historyRoute, "metadata: Object.keys(storedMetadata).length ? JSON.stringify(storedMetadata) : null", "Studio receipts must persist with assistant messages.");
includes(schema, 'metadata: text("metadata")', "Chat history must expose receipt metadata.");
includes(receiptMigration, 'ALTER TABLE `ai_chat_history` ADD `metadata` text;', "The receipt migration must remain additive.");
includes(studio, "active {message.receipt.sources.length", "Assistant messages must label sources as active context rather than claiming fresh use.");
includes(studio, "setContextRefs([])", "A new conversation must clear selected tabs.");
includes(studio, "setContextAttachments([])", "A new conversation must clear attachments.");
includes(studio, 'setConversationInstructions("")', "A new conversation must clear conversation instructions.");
includes(studio, "Prompt templates", "Studio setup must expose prompt templates.");
includes(studio, "Only templates saved by writers appear here.", "Studio must explain that only writer-saved templates are listed.");
includes(studio, "navigator.clipboard.writeText", "Selecting or copying a template must write its text to the clipboard.");
includes(studio, "Add to templates", "Edited prompt text must be addable as a template.");
includes(studio, "The last selected template stays visible here.", "The selected template text must remain visible.");
includes(studio, "new AbortController()", "Studio generation must be cancellable from the composer.");
includes(studio, 'aria-label="Stop generating"', "Studio must expose a compact Stop control while generating.");
includes(studio, '<Square className="h-3.5 w-3.5 fill-current"', "The Stop control must remain a small square icon beside Send.");
includes(studio, "onMouseDown={handleResizeStart}", "Studio must reuse the existing AI sidebar drag-to-resize interaction.");
includes(studio, "Math.min(containerHeight * 0.5, Math.max(120", "Studio composer resizing must use the existing sidebar bounds.");
includes(studio, 'generationStatus: "stopped"', "Stopped partial responses must retain an explicit incomplete status.");
includes(studio, "requireStudioOutput", "Studio must surface provider failures that produce an empty text stream.");
assert.ok(!studioTemplates.includes("DEFAULT_STUDIO_PROMPT_TEMPLATES"), "Studio must not ship built-in prompt templates.");
assert.ok(!studioTemplates.includes("Revise this plot"), "Removed built-in templates must not remain in source.");
includes(editRoute, '"x-ai-request-sha256"', "Studio responses must expose the exact request hash for forensic replay.");
includes(editRoute, '"x-ai-prompt-sha256"', "Studio responses must expose the resolved system prompt hash.");
includes(historyRoute, "captureStudioPlotSnapshots", "Assistant messages must capture Studio plot lineage.");
includes(historyRoute, 'turn.generationStatus !== "stopped"', "Stopped partial responses must not enter Studio lineage.");
includes(historyRoute, 'shouldCaptureStudioPlotLineage(turn.requestIntent)', "Explanation and Canvas responses must not enter Studio plot lineage.");
includes(editRoute, "abortSignal: req.signal", "Client cancellation must propagate to the provider stream.");
includes(historyRoute, 'snapshotStatus: status', "Discarded Studio messages must be excluded from active training lineage.");
includes(schema, '"ai_studio", "microdrama_plots"', "Lineage source surfaces must distinguish Studio and Microdrama Plot saves.");
includes(lineage, 'matchReason: "ai_studio_episode_identity"', "Studio revisions must link by stable document and episode identity.");
includes(tabContentRoute, "captureFinalSnapshots: true", "Microdrama Plot saves must close the Studio revision chain.");

console.log("AI Studio regression checks passed.");
