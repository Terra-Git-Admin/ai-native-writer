import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const root = path.resolve(import.meta.dirname, "..");
const db = new Database(":memory:");
db.pragma("foreign_keys = ON");
db.exec(`
  CREATE TABLE users (id text PRIMARY KEY NOT NULL);
  CREATE TABLE documents (id text PRIMARY KEY NOT NULL);
  CREATE TABLE tabs (
    id text PRIMARY KEY NOT NULL,
    document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE
  );
`);

const migration = fs.readFileSync(path.join(root, "drizzle", "0025_global_studio.sql"), "utf8");
for (const statement of migration.split("--> statement-breakpoint")) {
  if (statement.trim()) db.exec(statement);
}

db.prepare("insert into users (id) values (?)").run("writer-1");
db.prepare("insert into documents (id) values (?)").run("doc-1");
db.prepare("insert into tabs (id, document_id) values (?, ?)").run("tab-1", "doc-1");

const insertWorkspace = db.prepare(`
  insert into studio_workspaces
    (id, scope, owner_id, document_id, title, status, draft_text, instructions,
     instructions_locked, created_at, updated_at)
  values
    (@id, @scope, @ownerId, @documentId, 'New conversation', 'active', '', '', 0, 1, 1)
`);

insertWorkspace.run({ id: "global-1", scope: "global", ownerId: "writer-1", documentId: null });
insertWorkspace.run({ id: "global-2", scope: "global", ownerId: "writer-1", documentId: null });
insertWorkspace.run({ id: "document-1", scope: "document", ownerId: "writer-1", documentId: "doc-1" });
assert.throws(
  () => insertWorkspace.run({ id: "document-duplicate", scope: "document", ownerId: "writer-1", documentId: "doc-1" }),
  /UNIQUE/
);

db.prepare(`
  insert into studio_messages (id, workspace_id, role, content, created_by, created_at)
  values ('message-1', 'global-1', 'user', 'hello', 'writer-1', 1)
`).run();
const insertRun = db.prepare(`
  insert into studio_runs
    (id, workspace_id, user_message_id, status, idempotency_key, model_id, thinking,
     request_json, partial_output, created_by, created_at)
  values
    (@id, 'global-1', 'message-1', 'pending', 'request-1', 'test-model', 0, '{}', '', 'writer-1', 1)
`);
insertRun.run({ id: "run-1" });
assert.throws(() => insertRun.run({ id: "run-2" }), /UNIQUE/);

db.prepare(`
  insert into studio_context_refs (id, workspace_id, document_id, tab_id, added_by, added_at)
  values ('context-1', 'global-1', 'doc-1', 'tab-1', 'writer-1', 1)
`).run();
assert.equal(
  db.prepare("select count(*) as count from studio_context_refs where workspace_id = 'global-1'").get().count,
  1
);

const documentPage = fs.readFileSync(path.join(root, "src", "app", "doc", "[id]", "page.tsx"), "utf8");
assert.match(documentPage, /activeTab\?\.type === "ai_studio" \? "contents" : "hidden"/);
assert.match(documentPage, /onDetached=/);

const documentStudio = fs.readFileSync(path.join(root, "src", "components", "ai", "AIStudioWorkspace.tsx"), "utf8");
assert.match(documentStudio, /Open in new window/);
assert.match(documentStudio, /useState\(detached\)/);
assert.match(documentStudio, /width=1320,height=900/);
assert.match(documentStudio, />Document Studio</);
assert.match(documentStudio, />Context stays with this document/);
assert.match(documentStudio, /ai-studio-draft:/);
assert.match(documentStudio, /instructionStorageKey\(documentId\)/);
assert.match(documentStudio, /new BroadcastChannel\(`plotpix-document-studio:/);
assert.match(documentStudio, /type: "request-state"/);
assert.match(documentStudio, /type: "stream-state"/);
assert.match(documentStudio, /type: "stream-done"/);
assert.match(documentStudio, /type: "stop-request"/);
assert.match(documentStudio, /loadStudioMessages\(documentId\)\.then\(setMessages\)/);
assert.doesNotMatch(documentStudio, /window\.location\.reload\(\)/);

const runtime = fs.readFileSync(path.join(root, "src", "lib", "ai", "studio-runtime.ts"), "utf8");
assert.match(runtime, /idempotencyKey/);
assert.match(runtime, /partialOutput/);
assert.doesNotMatch(runtime, /req\.signal.*abort/);

const unifiedWorkspace = fs.readFileSync(path.join(root, "src", "components", "ai", "UnifiedStudioWorkspace.tsx"), "utf8");
assert.match(unifiedWorkspace, /const EMPTY_STUDIO_MODELS: StudioModel\[\] = \[\]/);
assert.doesNotMatch(unifiedWorkspace, /models: suppliedModels = \[\]/);
assert.doesNotMatch(unifiedWorkspace, /PlotPix AI Studio/);
assert.match(unifiedWorkspace, /"Global Studio" : "Document Studio"/);
assert.match(unifiedWorkspace, /Global Studio · Across documents/);
assert.match(unifiedWorkspace, /Prompt templates/);
assert.match(unifiedWorkspace, /Only templates saved by writers appear here/);
assert.doesNotMatch(unifiedWorkspace, /DEFAULT_STUDIO_PROMPT_TEMPLATES/);
assert.match(unifiedWorkspace, /Attach files/);
assert.match(unifiedWorkspace, /Rerun from this message/);
assert.match(unifiedWorkspace, /Delete this message and later messages/);
assert.match(unifiedWorkspace, /useState\(detached\)/);
assert.match(unifiedWorkspace, /width=1320,height=900/);
assert.match(unifiedWorkspace, /persistWorkspaceState\(previousId, true\)/);
assert.match(unifiedWorkspace, /persistWorkspaceState\(id, true\)/);
assert.match(unifiedWorkspace, /window\.open\(\s*"about:blank"/);
assert.match(unifiedWorkspace, /StudioCanvasView/);
assert.match(unifiedWorkspace, /Open canvas/);
assert.match(unifiedWorkspace, /Regarding this beat/);
assert.ok(unifiedWorkspace.indexOf("await persistWorkspaceState(workspace.id, true)") < unifiedWorkspace.indexOf("popup.location.replace(url)"));
assert.match(unifiedWorkspace, /payload\.activeRun\?\.id/);
assert.match(unifiedWorkspace, /eventSourceRef\.current\?\.close\(\)/);
assert.match(unifiedWorkspace, /aria-label=\{\s*setupOpen\s*\?\s*"Close Studio setup"\s*:\s*"Open Studio setup"\s*\}/);
assert.match(unifiedWorkspace, /xl:static xl:flex xl:shadow-none/);
assert.match(unifiedWorkspace, /role="dialog"\s+aria-modal="true"/);
assert.match(unifiedWorkspace, /min-h-11 w-full rounded-md border border-border/);

const globalShell = fs.readFileSync(path.join(root, "src", "components", "ai", "GlobalStudioShell.tsx"), "utf8");
assert.match(globalShell, /aria-controls="studio-conversation-list"/);
assert.match(globalShell, /lg:static lg:w-72 lg:shadow-none/);
assert.match(globalShell, /aria-current=\{item\.id === conversationId \? "page" : undefined\}/);

const homePage = fs.readFileSync(path.join(root, "src", "app", "page.tsx"), "utf8");
assert.match(homePage, /Create new pilot ideas/);
assert.match(homePage, /View my docs/);
assert.match(homePage, /Global Studio/);
assert.ok(homePage.indexOf("Create new pilot ideas") < homePage.indexOf("View my docs"));
assert.ok(homePage.indexOf(">View my docs</h2>") < homePage.indexOf(">Global Studio</h2>"));
assert.doesNotMatch(homePage, /pitchLabEnabled/);
assert.match(homePage, /href="\/pitch-lab"/);
assert.match(homePage, /href="\/studio"/);
assert.match(homePage, /href="\/docs"/);

const messageRoute = fs.readFileSync(path.join(root, "src", "app", "api", "studio", "workspaces", "[id]", "messages", "[messageId]", "route.ts"), "utf8");
assert.match(messageRoute, /getOwnedStudioWorkspace/);
assert.match(messageRoute, /Stop the active response before changing history/);
assert.match(messageRoute, /export async function PATCH/);
assert.match(messageRoute, /export async function DELETE/);

const streamRoute = fs.readFileSync(path.join(root, "src", "app", "api", "studio", "runs", "[id]", "stream", "route.ts"), "utf8");
assert.match(streamRoute, /send\("snapshot", runner\.buffer\)/);

console.log("global-studio regression: ok");
