import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const includes = (source, value, message) => assert.ok(source.includes(value), message);
const excludes = (source, value, message) => assert.ok(!source.includes(value), message);

const [
  sidebar,
  documentPage,
  editRoute,
  jobsRoute,
  applyRoute,
  promptsRoute,
  seedPrompts,
  prompts,
  workbookPlotRevisions,
  contentRoute,
] = await Promise.all([
  read("src/components/ai/AIChatSidebar.tsx"),
  read("src/app/doc/[id]/page.tsx"),
  read("src/app/api/ai/edit/route.ts"),
  read("src/app/api/ai/jobs/route.ts"),
  read("src/app/api/ai/jobs/[id]/apply/route.ts"),
  read("src/app/api/prompts/route.ts"),
  read("src/lib/ai/seed-prompts.ts"),
  read("src/lib/ai/prompts.ts"),
  read("src/lib/ai/workbook-plot-revisions.ts"),
  read("src/app/api/documents/[id]/tabs/[tabId]/content/route.ts"),
]);
const chatPrompt = prompts.slice(
  prompts.indexOf("export const CHAT_SYSTEM_PROMPT"),
  prompts.indexOf("// ───", prompts.indexOf("export const CHAT_SYSTEM_PROMPT") + 1)
);

includes(sidebar, 'tabType === "microdrama_plots"', "Plots should have contextual Assistant guidance.");
includes(sidebar, 'tabType === "predefined_episodes"', "Predefined Episodes should have contextual Assistant guidance.");
includes(sidebar, 'tabType === "characters"', "Characters should have contextual Assistant guidance.");
includes(sidebar, 'tabType === "workbook"', "Workbook should have a dedicated story-room empty state.");
includes(sidebar, "View threads", "Workbook should surface the thread map action.");
includes(sidebar, "Explore directions", "Workbook should surface alternative-chain brainstorming.");
includes(sidebar, "Compress / extend", "Workbook should surface season restructuring.");
includes(sidebar, "Review & apply to Microdrama Plots", "Workbook proposals should require explicit apply.");
includes(sidebar, 'entry.type === "message" && entry.mode === "chat"', "Workbook chat branches should be restored into model conversation state.");
includes(sidebar, "Open Predefined Lab", "Predefined Episodes should link to Predefined Lab.");
includes(sidebar, "Add Character", "Characters should retain the Add Character action.");
includes(sidebar, 'placeholder={plotLabActive ? "Chat with Levi..." : "What would you like to do?"}', "Chat composer should remain available.");
includes(sidebar, 'disabled={isStreaming || !input.trim()}', "Sending should not depend on character profiles.");
excludes(sidebar.toLowerCase(), "questionnaire", "The retired questionnaire should not appear in the Assistant UI.");
excludes(sidebar, 'handleStartJob("next_reference_episode")', "Assistant should not create predefined episodes through the legacy job action.");
includes(documentPage, 'document.title = documentName ? `${documentName} · AI Writer` : "AI Writer";', "The browser tab should follow the current document title.");

includes(documentPage, "onOpenPredefinedLab={handleOpenPredefinedLab}", "Assistant should use the page-level Predefined Lab handoff.");
includes(documentPage, "setAiSidebarOpen(false)", "Successful Predefined Lab handoff should close the Assistant.");
includes(documentPage, "const AI_SIDEBAR_DEFAULT = 560", "Workbook story-room chat should open at a readable width.");
includes(documentPage, 'activeTab?.type === "workbook" && aiSidebarWidth < 560', "Saved narrow sidebars should widen for Workbook review.");
assert.ok(
  documentPage.indexOf('activeTab?.type === "workbook" && aiSidebarWidth < 560') < documentPage.indexOf("if (loading)"),
  "Document page hooks must run before conditional loading and empty-state returns.",
);

excludes(editRoute, "getCharacterQuestionnaireStatus", "Chat/edit modes should not query questionnaire status.");
excludes(editRoute, "CHARACTER_QUESTIONNAIRE_INCOMPLETE", "Chat/edit modes should not be questionnaire-gated.");

includes(jobsRoute, 'promptKind === "prepare_character_questionnaire"', "Legacy questionnaire job creation should be recognized.");
includes(jobsRoute, "status: 410", "Legacy questionnaire job creation should return Gone.");
excludes(jobsRoute, '"prepare_character_questionnaire",\n]);', "The questionnaire should not be an active job kind.");
excludes(jobsRoute, "PERSONA_DEPENDENT_KINDS", "Predefined episode jobs should not be character-profile gated.");
includes(applyRoute, 'job.promptKind === "prepare_character_questionnaire"', "Historical questionnaire jobs should be recognized during apply.");
includes(applyRoute, "status: 410", "Historical questionnaire jobs should not apply.");

includes(promptsRoute, 'new Set(["prepare_character_questionnaire"])', "Retired prompts should be centrally filtered.");
includes(promptsRoute, "!RETIRED_PROMPT_IDS.has(row.id)", "Retired prompts should be hidden from all prompt lists.");
includes(promptsRoute, "status: 410", "Retired prompts should not be updateable.");
excludes(seedPrompts, 'id: "prepare_character_questionnaire"', "Retired questionnaire prompt should not be seeded.");
includes(seedPrompts, 'label: "Workbook Chat Mode v1.3"', "The revised Workbook chat prompt should carry a new version label.");
includes(seedPrompts, 'label: "Predefined Lab: Write Episode Draft v1.17"', "The predefined draft prompt should carry the current version.");
includes(seedPrompts, 'label: "Predefined Lab: Iterate Draft v1.16"', "The predefined revision prompt should carry the current version.");
includes(seedPrompts, 'label: "Predefined Lab: Sequence Annotation + Fidelity Finisher v2.3"', "The non-blocking repair prompt should carry a versioned label.");
includes(prompts, "make the first beat a standalone (Visual: ...)", "Predefined drafts should restore an establishing Visual after location changes.");
includes(prompts, "Establish every location change in its Seq heading and restore a standalone first Visual", "Predefined revisions should preserve full screenplay Visual coverage across location changes.");

includes(prompts, "Chat Mode prompt v1.3", "Chat prompt should document its version.");
includes(prompts, "2026-12-10", "Workbook direct-action prompt should include the dated changelog entry.");
includes(prompts, "2026-12-09", "Workbook thread prompt should include the dated changelog entry.");
includes(prompts, "2026-11-11", "Chat prompt should include the dated changelog entry.");
includes(chatPrompt, "The Characters tab is authoritative for any completed character profiles.", "Completed Character profiles should remain authoritative.");
includes(chatPrompt, "Microdrama Plots, Predefined Episodes, and Original Research", "Incomplete Characters should fall back to established story context.");
includes(chatPrompt, "clearly label them as proposals", "New fictional details should be identified as proposals.");
excludes(chatPrompt, "use only the names from the Characters tab. Never use the name of any real person", "Chat should no longer require names to originate in Characters.");
includes(chatPrompt, "WORKBOOK PLOT ROOM", "Workbook chat should carry the thread-aware plot-room contract.");
includes(chatPrompt, "[PLOT_REVISION_START]", "Workbook chat should emit apply-ready plot boundaries.");
includes(chatPrompt, "treat the request as an execution command", "Workbook revisions should execute immediately.");
includes(chatPrompt, "at most one sentence outside the markers", "Workbook revision prose should be strictly capped.");
includes(chatPrompt, "Never include unchanged or unrequested episodes", "Only changed episodes should enter revision markers.");
includes(chatPrompt, "exact locked decision", "Locked conflicts should produce one focused confirmation path.");
excludes(chatPrompt, "For an apply-ready plot revision, first state:", "Direct revisions must not require an impact preview.");
includes(sidebar, "Preserve everything not mentioned. Return only the complete revised episode blocks", "The Workbook quick prompt should request direct replacement blocks.");
includes(chatPrompt, "Extend or compress the season", "Workbook chat should support user-directed season length changes.");
includes(workbookPlotRevisions, "mergeWorkbookPlotRevision", "Workbook revisions should merge exact episode sections.");
includes(workbookPlotRevisions, "new Set(episodeNumbers)", "Workbook revision parsing should reject duplicate episode numbers.");
includes(contentRoute, 'versionReason === "workbook_levi_plot_revision"', "Workbook plot saves should attach bounded lineage metadata.");
includes(contentRoute, "affectedEpisodeNumbers", "Workbook plot lineage should retain affected episode scope.");

console.log("AI Assistant regression checks passed.");
