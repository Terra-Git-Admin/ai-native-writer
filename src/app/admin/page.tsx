"use client";

import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OrientationBadge, OrientationSelect } from "@/components/documents/OrientationControl";
import type { DocumentOrientation } from "@/lib/document-orientation";
import PromptEditor from "@/components/settings/PromptEditor";

interface User {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: "admin" | "user";
  active: boolean;
  createdAt: string;
}

interface Doc {
  id: string;
  title: string;
  orientation: DocumentOrientation;
  ownerId: string;
  archivedAt: string | null;
  updatedAt: string;
}

interface AIConfig {
  anthropic: boolean;
  google: boolean;
  openai: boolean;
}

interface PitchLabTasteBrief {
  content: string;
  source: "db" | "default";
  updatedAt: string | null;
}

interface StudioConversation {
  id: string;
  scope: "global" | "document";
  documentId: string | null;
  title: string;
  status: string;
  ownerName: string | null;
  ownerEmail: string;
  updatedAt: string;
}

interface StudioConversationDetail {
  workspace: StudioConversation;
  messages: Array<{ id: string; role: "user" | "assistant"; content: string; createdAt: string }>;
  runs: Array<{ id: string; status: string; modelId: string; createdAt: string }>;
}

interface LegacyDocumentDetail {
  document: { id: string; title: string; ownerId: string };
  tabs: Array<{ id: string; title: string; type: string; content: string | null; updatedAt: string }>;
}

export default function AdminPage() {
  const { data: session } = useSession();
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [aiConfig, setAiConfig] = useState<AIConfig | null>(null);
  const [tasteBrief, setTasteBrief] = useState<PitchLabTasteBrief | null>(null);
  const [studioConversations, setStudioConversations] = useState<StudioConversation[]>([]);
  const [studioDetail, setStudioDetail] = useState<StudioConversationDetail | null>(null);
  const [legacyDetail, setLegacyDetail] = useState<LegacyDocumentDetail | null>(null);
  const [tab, setTab] = useState<"users" | "docs" | "studio" | "pitch" | "prompts" | "ai">("users");
  const [userView, setUserView] = useState<"active" | "inactive">("active");
  const [documentView, setDocumentView] = useState<"active" | "archived">("active");
  const [documentSearch, setDocumentSearch] = useState("");
  const [documentOwner, setDocumentOwner] = useState("all");

  // AI settings form
  const [anthropicKey, setAnthropicKey] = useState("");
  const [googleKey, setGoogleKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [aiSaving, setAiSaving] = useState<string | null>(null);
  const [aiSaveError, setAiSaveError] = useState<string | null>(null);
  const [tasteDraft, setTasteDraft] = useState("");
  const [tasteSaving, setTasteSaving] = useState(false);
  const [tasteSaved, setTasteSaved] = useState(false);
  const [tasteSaveError, setTasteSaveError] = useState<string | null>(null);

  // Transfer ownership
  const [transferDocId, setTransferDocId] = useState<string | null>(null);
  const [transferUserId, setTransferUserId] = useState("");

  const fetchData = useCallback(async () => {
    const [usersRes, docsRes, aiRes, tasteRes, studioRes] = await Promise.all([
      fetch("/api/admin/users"),
      fetch("/api/documents?includeArchived=all"),
      fetch("/api/admin/ai-settings"),
      fetch("/api/admin/pitch-lab/taste-brief"),
      fetch("/api/admin/studio/conversations"),
    ]);
    if (usersRes.ok) setUsers(await usersRes.json());
    if (docsRes.ok) setDocs(await docsRes.json());
    if (aiRes.ok) {
      setAiConfig(await aiRes.json());
    }
    if (tasteRes.ok) {
      const data = (await tasteRes.json()) as PitchLabTasteBrief;
      setTasteBrief(data);
      setTasteDraft(data.content);
    }
    if (studioRes.ok) setStudioConversations(await studioRes.json());
  }, []);

  useEffect(() => {
    if (session?.user?.role !== "admin") {
      router.push("/");
      return;
    }
    queueMicrotask(() => {
      fetchData();
    });
  }, [session, router, fetchData]);

  const toggleRole = async (userId: string, currentRole: string) => {
    const newRole = currentRole === "admin" ? "user" : "admin";
    await fetch(`/api/admin/users/${userId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: newRole }),
    });
    fetchData();
  };

  const toggleActive = async (userId: string, currentActive: boolean) => {
    await fetch(`/api/admin/users/${userId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !currentActive }),
    });
    fetchData();
  };

  const transferOwnership = async (docId: string) => {
    if (!transferUserId) return;
    await fetch(`/api/admin/documents/${docId}/owner`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newOwnerId: transferUserId }),
    });
    setTransferDocId(null);
    setTransferUserId("");
    fetchData();
  };

  const openLegacyContent = async (docId: string) => {
    const response = await fetch(`/api/admin/documents/${docId}/legacy-tabs`);
    if (response.ok) setLegacyDetail(await response.json());
  };

  const changeOrientation = async (doc: Doc, orientation: DocumentOrientation) => {
    if (orientation === doc.orientation) return;
    const confirmed = window.confirm(`Change ${doc.title || "Untitled"} to ${orientation}? Existing content is unchanged; future AI generations use the new format.`);
    if (!confirmed) return;
    const response = await fetch(`/api/admin/documents/${doc.id}/orientation`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orientation }),
    });
    if (response.ok) await fetchData();
  };

  const saveAIKey = async (provider: string, apiKey: string) => {
    if (!apiKey) return;
    setAiSaving(provider);
    setAiSaveError(null);
    try {
      const res = await fetch("/api/admin/ai-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, apiKey }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Save failed with HTTP ${res.status}`);
      }
      if (provider === "anthropic") setAnthropicKey("");
      else if (provider === "google") setGoogleKey("");
      else setOpenaiKey("");
      fetchData();
    } catch (err) {
      setAiSaveError(err instanceof Error ? err.message : "Could not save API key.");
    } finally {
      setAiSaving(null);
    }
  };

  const saveTasteBrief = async () => {
    const content = tasteDraft.trim();
    if (!content) {
      setTasteSaveError("Taste brief cannot be empty.");
      return;
    }
    setTasteSaving(true);
    setTasteSaved(false);
    setTasteSaveError(null);
    try {
      const res = await fetch("/api/admin/pitch-lab/taste-brief", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Save failed with HTTP ${res.status}`);
      }
      setTasteSaved(true);
      await fetchData();
      window.setTimeout(() => setTasteSaved(false), 2000);
    } catch (err) {
      setTasteSaveError(err instanceof Error ? err.message : "Could not save Taste Brief.");
    } finally {
      setTasteSaving(false);
    }
  };

  const openStudioConversation = async (id: string) => {
    const response = await fetch(`/api/admin/studio/conversations/${id}`);
    if (response.ok) setStudioDetail(await response.json());
  };

  if (session?.user?.role !== "admin") return null;

  const ownerName = (ownerId: string) => {
    const u = users.find((u) => u.id === ownerId);
    return u?.name || u?.email || ownerId;
  };

  const visibleUsers = users.filter((user) => userView === "active" ? user.active : !user.active);
  const visibleDocs = docs.filter((doc) => {
    if (documentView === "active" ? Boolean(doc.archivedAt) : !doc.archivedAt) return false;
    if (documentOwner !== "all" && doc.ownerId !== documentOwner) return false;
    const query = documentSearch.trim().toLocaleLowerCase();
    return !query || (doc.title || "Untitled").toLocaleLowerCase().includes(query) || ownerName(doc.ownerId).toLocaleLowerCase().includes(query);
  });

  return (
    <div className="min-h-screen">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-4">
            <Link href="/" className="text-sm text-muted-foreground hover:text-foreground">
              &larr; Back
            </Link>
            <h1 className="text-xl font-bold">Admin Panel</h1>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-6">
        {/* Tabs */}
        <div className="mb-6 flex gap-1 border-b border-border">
          {(["users", "docs", "studio", "pitch", "prompts", "ai"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                tab === t
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {t === "users" ? "Users" : t === "docs" ? "Documents" : t === "studio" ? "Studio conversations" : t === "pitch" ? "Pitch Lab" : t === "prompts" ? "Prompts" : "AI Settings"}
            </button>
          ))}
        </div>

        {/* Users Tab */}
        {tab === "users" && (
          <div className="space-y-2">
            <div className="mb-4 flex gap-2" role="group" aria-label="User status">
              {(["active", "inactive"] as const).map((view) => (
                <button key={view} type="button" onClick={() => setUserView(view)} className={`min-h-10 rounded-md border px-3 text-sm font-medium ${userView === view ? "border-indigo-500 bg-indigo-950/30 text-indigo-300" : "border-border text-muted-foreground hover:text-foreground"}`}>
                  {view === "active" ? "Active" : "Inactive"}
                </button>
              ))}
            </div>
            {visibleUsers.map((user) => {
              return (
              <div
                key={user.id}
                className={`flex items-center justify-between rounded-lg border px-4 py-3 ${
                  user.active ? "border-border" : "border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40"
                }`}
              >
                <div className="flex items-center gap-3">
                  {user.image && (
                    <img
                      src={user.image}
                      alt=""
                      className="h-8 w-8 rounded-full"
                    />
                  )}
                  <div>
                    <p className="font-medium">
                      {user.name || "No name"}
                      {!user.active && (
                        <span className="ml-2 text-xs text-red-600">
                          (Deactivated)
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">{user.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full ${
                      user.role === "admin"
                        ? "bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {user.role}
                  </span>
                  {user.id !== session.user.id && (
                    <>
                      <button
                        onClick={() => toggleRole(user.id, user.role)}
                        className="text-xs text-indigo-600 hover:text-indigo-800"
                      >
                        {user.role === "admin"
                          ? "Remove admin"
                          : "Make admin"}
                      </button>
                      <button
                        onClick={() => toggleActive(user.id, user.active)}
                        className={`text-xs ${
                          user.active
                            ? "text-red-600 hover:text-red-800"
                            : "text-green-600 hover:text-green-800"
                        }`}
                      >
                        {user.active ? "Deactivate" : "Activate"}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
            })}
            {visibleUsers.length === 0 && (
              <p className="py-8 text-center text-muted-foreground">No {userView} users</p>
            )}
          </div>
        )}

        {/* Documents Tab */}
        {tab === "docs" && (
          <div className="space-y-2">
            <div className="mb-4 grid gap-3 rounded-lg border border-border bg-card p-4 md:grid-cols-[1fr_220px_auto]">
              <label className="text-xs font-medium text-muted-foreground">Search documents
                <input value={documentSearch} onChange={(event) => setDocumentSearch(event.target.value)} placeholder="Title or owner" className="mt-2 min-h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" />
              </label>
              <label className="text-xs font-medium text-muted-foreground">Owner
                <select value={documentOwner} onChange={(event) => setDocumentOwner(event.target.value)} className="mt-2 min-h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
                  <option value="all">All owners</option>
                  {users.map((user) => <option key={user.id} value={user.id}>{user.name || user.email}</option>)}
                </select>
              </label>
              <div className="flex items-end gap-2" role="group" aria-label="Document status">
                {(["active", "archived"] as const).map((view) => (
                  <button key={view} type="button" onClick={() => setDocumentView(view)} className={`min-h-10 rounded-md border px-3 text-sm font-medium ${documentView === view ? "border-indigo-500 bg-indigo-950/30 text-indigo-300" : "border-border text-muted-foreground hover:text-foreground"}`}>
                    {view === "active" ? "Active" : "Archived"}
                  </button>
                ))}
              </div>
            </div>
            {visibleDocs.map((doc) => (
              <div
                key={doc.id}
                className="flex items-center justify-between rounded-lg border border-border px-4 py-3"
              >
                <div>
                  <div className="flex items-center gap-2"><p className="font-medium">{doc.title || "Untitled"}</p><OrientationBadge orientation={doc.orientation} /></div>
                  <p className="text-sm text-muted-foreground">
                    Owner: {ownerName(doc.ownerId)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void openLegacyContent(doc.id)}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    Legacy content
                  </button>
                  <OrientationSelect value={doc.orientation} onChange={(orientation) => void changeOrientation(doc, orientation)} ariaLabel={`Format for ${doc.title || "Untitled"}`} />
                  {transferDocId === doc.id ? (
                    <div className="flex items-center gap-2">
                      <select
                        value={transferUserId}
                        onChange={(e) => setTransferUserId(e.target.value)}
                        className="rounded border border-border px-2 py-1 text-sm"
                      >
                        <option value="">Select user...</option>
                        {users
                          .filter((u) => u.id !== doc.ownerId && u.active)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name || u.email}
                            </option>
                          ))}
                      </select>
                      <button
                        onClick={() => transferOwnership(doc.id)}
                        className="text-xs font-medium text-indigo-600"
                      >
                        Transfer
                      </button>
                      <button
                        onClick={() => setTransferDocId(null)}
                        className="text-xs text-muted-foreground"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setTransferDocId(doc.id)}
                      className="text-xs text-indigo-600 hover:text-indigo-800"
                    >
                      Transfer ownership
                    </button>
                  )}
                </div>
              </div>
            ))}
            {visibleDocs.length === 0 && (
              <p className="py-8 text-center text-muted-foreground">
                No matching {documentView} documents
              </p>
            )}
          </div>
        )}

        {legacyDetail && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="legacy-content-title">
            <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
              <div className="flex items-center justify-between border-b border-border px-5 py-4">
                <div>
                  <h2 id="legacy-content-title" className="font-semibold">Legacy content · {legacyDetail.document.title || "Untitled"}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">Read-only recovery view</p>
                </div>
                <button type="button" aria-label="Close legacy content" onClick={() => setLegacyDetail(null)} className="grid h-10 w-10 place-items-center rounded-md text-xl text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">&times;</button>
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
                {legacyDetail.tabs.length === 0 && <p className="text-sm text-muted-foreground">No retired tabs in this document.</p>}
                {legacyDetail.tabs.map((legacyTab) => (
                  <section key={legacyTab.id} className="rounded-lg border border-border p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div><h3 className="font-medium">{legacyTab.title}</h3><p className="text-xs text-muted-foreground">{legacyTab.type}</p></div>
                      <button type="button" onClick={() => void navigator.clipboard.writeText(legacyTab.content ?? "")} className="min-h-10 rounded-md border border-border px-3 text-xs font-medium hover:bg-muted">Copy raw content</button>
                    </div>
                    <textarea readOnly value={legacyTab.content ?? ""} aria-label={`${legacyTab.title} raw content`} className="h-52 w-full resize-y rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed text-muted-foreground" />
                  </section>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "studio" && (
          <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
            <div className="space-y-2">
              {studioConversations.map((conversation) => (
                <button key={conversation.id} type="button" onClick={() => void openStudioConversation(conversation.id)} className={`w-full rounded-lg border px-4 py-3 text-left hover:bg-muted ${studioDetail?.workspace.id === conversation.id ? "border-indigo-400 bg-indigo-50/50 dark:bg-indigo-950/20" : "border-border"}`}>
                  <span className="block truncate text-sm font-medium">{conversation.title}</span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">{conversation.ownerName || conversation.ownerEmail} · {conversation.scope}</span>
                  <span className="mt-1 block text-[11px] text-muted-foreground">{new Date(conversation.updatedAt).toLocaleString()}</span>
                </button>
              ))}
              {!studioConversations.length && <p className="py-8 text-center text-sm text-muted-foreground">No Studio conversations yet</p>}
            </div>
            <div className="min-h-[420px] rounded-lg border border-border bg-card">
              {!studioDetail ? <div className="flex h-full min-h-[420px] items-center justify-center p-8 text-sm text-muted-foreground">Choose a conversation to inspect.</div> : <div className="flex h-full max-h-[70vh] flex-col"><div className="border-b p-4"><h2 className="font-semibold">{studioDetail.workspace.title}</h2><p className="mt-1 text-xs text-muted-foreground">Read-only admin view · {studioDetail.messages.length} messages · {studioDetail.runs.length} runs</p></div><div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">{studioDetail.messages.map((message) => <article key={message.id} className={message.role === "user" ? "ml-auto max-w-[80%]" : "max-w-[90%]"}><p className="mb-1 text-[11px] text-muted-foreground">{message.role === "user" ? "Writer" : "Studio"} · {new Date(message.createdAt).toLocaleString()}</p><div className={`whitespace-pre-wrap text-sm leading-6 ${message.role === "user" ? "rounded-xl bg-muted px-3 py-2" : ""}`}>{message.content}</div></article>)}</div></div>}
            </div>
          </div>
        )}

        {/* Pitch Lab Tab */}
        {tab === "pitch" && (
          <div className="max-w-3xl space-y-4">
            <div>
              <h2 className="text-lg font-semibold">Pitch Lab Taste Brief</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Hidden creative calibration used by Pitch Lab generation and refinement. Writers see only story ideas, not this framework text.
              </p>
            </div>

            <div className="rounded-lg border border-border p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="pitch-lab-taste-brief" className="text-sm font-medium">
                  Active hidden taste brief
                </label>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="rounded-full bg-muted px-2 py-0.5">
                    {tasteBrief?.source === "db" ? "Saved override" : "Default"}
                  </span>
                  {tasteSaved && <span className="font-medium text-green-600">Saved</span>}
                </div>
              </div>

              {tasteSaveError && (
                <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
                  {tasteSaveError}
                </div>
              )}

              <textarea
                id="pitch-lab-taste-brief"
                value={tasteDraft}
                onChange={(e) => {
                  setTasteDraft(e.target.value);
                  setTasteSaved(false);
                }}
                rows={18}
                className="w-full resize-y rounded-lg border border-border bg-card px-3 py-2 text-sm leading-6 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-950"
              />

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs leading-5 text-muted-foreground">
                  Keep this story-first: taste direction, positive/negative examples, and calibration notes. Avoid credentials or private source data.
                </p>
                <button
                  onClick={saveTasteBrief}
                  disabled={tasteSaving || !tasteDraft.trim()}
                  className="min-h-11 rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-colors hover:bg-foreground/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {tasteSaving ? "Saving..." : "Save Taste Brief"}
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "prompts" && (
          <div className="h-[70vh] min-h-[520px] overflow-hidden rounded-lg border border-border bg-card">
            <PromptEditor onClose={() => setTab("users")} />
          </div>
        )}

        {/* AI Settings Tab */}
        {tab === "ai" && (
          <div className="max-w-lg space-y-6">
            <p className="text-sm text-muted-foreground">
              Add API keys for one or more providers. Writers choose which model to use in the editor.
            </p>

            {aiSaveError && (
              <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-200">
                {aiSaveError}
              </div>
            )}

            {/* OpenAI */}
            <div className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-medium">OpenAI (GPT)</h4>
                {aiConfig?.openai ? (
                  <span className="text-xs bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 px-2 py-0.5 rounded-full">Configured</span>
                ) : (
                  <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full">Not set</span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={openaiKey}
                  onChange={(e) => setOpenaiKey(e.target.value)}
                  placeholder={aiConfig?.openai ? "Enter new key to replace..." : "sk-..."}
                  className="flex-1 rounded-lg border border-border px-3 py-2 text-sm"
                />
                <button
                  onClick={() => saveAIKey("openai", openaiKey)}
                  disabled={aiSaving !== null || !openaiKey}
                  className="rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
                >
                  {aiSaving === "openai" ? "Saving..." : "Save"}
                </button>
              </div>
            </div>

            {/* Anthropic */}
            <div className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-medium">Anthropic (Claude)</h4>
                {aiConfig?.anthropic ? (
                  <span className="text-xs bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 px-2 py-0.5 rounded-full">Configured</span>
                ) : (
                  <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full">Not set</span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={anthropicKey}
                  onChange={(e) => setAnthropicKey(e.target.value)}
                  placeholder={aiConfig?.anthropic ? "Enter new key to replace..." : "sk-ant-..."}
                  className="flex-1 rounded-lg border border-border px-3 py-2 text-sm"
                />
                <button
                  onClick={() => saveAIKey("anthropic", anthropicKey)}
                  disabled={aiSaving !== null || !anthropicKey}
                  className="rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
                >
                  {aiSaving === "anthropic" ? "Saving..." : "Save"}
                </button>
              </div>
            </div>

            {/* Google */}
            <div className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-medium">Google (Gemini)</h4>
                {aiConfig?.google ? (
                  <span className="text-xs bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 px-2 py-0.5 rounded-full">Configured</span>
                ) : (
                  <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full">Not set</span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={googleKey}
                  onChange={(e) => setGoogleKey(e.target.value)}
                  placeholder={aiConfig?.google ? "Enter new key to replace..." : "AIza..."}
                  className="flex-1 rounded-lg border border-border px-3 py-2 text-sm"
                />
                <button
                  onClick={() => saveAIKey("google", googleKey)}
                  disabled={aiSaving !== null || !googleKey}
                  className="rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
                >
                  {aiSaving === "google" ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
