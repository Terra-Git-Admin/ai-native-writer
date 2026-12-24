"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { signOut, useSession } from "next-auth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, MessageSquarePlus, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pencil, Search, Trash2 } from "lucide-react";
import UnifiedStudioWorkspace from "@/components/ai/UnifiedStudioWorkspace";
import PromptEditor from "@/components/settings/PromptEditor";
import { ThemeToggle } from "@/components/theme/ThemeToggle";

type Conversation = {
  id: string;
  title: string;
  status: "active" | "archived";
  updatedAt: string;
  lastMessageAt: string | null;
};

export default function GlobalStudioShell({ conversationId, detached = false }: { conversationId: string; detached?: boolean }) {
  const router = useRouter();
  const { data: session } = useSession();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [search, setSearch] = useState("");
  const [railOpen, setRailOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [promptsOpen, setPromptsOpen] = useState(false);

  useEffect(() => {
    queueMicrotask(() => setRailOpen(!detached && window.matchMedia("(min-width: 1024px)").matches));
  }, [detached]);

  const load = useCallback(async () => {
    const response = await fetch("/api/studio/workspaces");
    const data = await response.json();
    if (response.ok && Array.isArray(data)) setConversations(data);
  }, []);
  useEffect(() => {
    queueMicrotask(() => { void load(); });
  }, [load, conversationId]);

  const createConversation = useCallback(async () => {
    const response = await fetch("/api/studio/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await response.json();
    if (!response.ok) return;
    await load();
    router.push(`/studio/c/${data.id}`);
    if (!window.matchMedia("(min-width: 1024px)").matches) setRailOpen(false);
  }, [load, router]);

  const updateConversation = useCallback(async (id: string, changes: Record<string, unknown>) => {
    const response = await fetch(`/api/studio/workspaces/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
    });
    if (response.ok) await load();
    setMenuId(null);
  }, [load]);

  const openConversation = useCallback((id: string) => {
    router.push(`/studio/c/${id}`);
    if (!window.matchMedia("(min-width: 1024px)").matches) setRailOpen(false);
  }, [router]);

  const renameConversation = useCallback((conversation: Conversation) => {
    const title = window.prompt("Rename conversation", conversation.title)?.trim();
    if (title && title !== conversation.title) void updateConversation(conversation.id, { title });
    else setMenuId(null);
  }, [updateConversation]);

  const deleteConversation = useCallback(async (conversation: Conversation) => {
    if (!window.confirm(`Delete “${conversation.title}”? This cannot be undone.`)) return;
    const response = await fetch(`/api/studio/workspaces/${conversation.id}`, { method: "DELETE" });
    if (!response.ok) return;
    const remaining = conversations.filter((item) => item.id !== conversation.id && item.status === "active");
    await load();
    if (conversation.id === conversationId) {
      if (remaining[0]) router.push(`/studio/c/${remaining[0].id}`);
      else void createConversation();
    }
    setMenuId(null);
  }, [conversationId, conversations, createConversation, load, router]);

  const toggleArchive = useCallback(async (conversation: Conversation) => {
    const restoring = conversation.status === "archived";
    await updateConversation(conversation.id, { status: restoring ? "active" : "archived" });
    if (!restoring && conversation.id === conversationId) {
      const next = conversations.find((item) => item.id !== conversation.id && item.status === "active");
      if (next) router.push(`/studio/c/${next.id}`);
      else void createConversation();
    }
  }, [conversationId, conversations, createConversation, router, updateConversation]);

  const visible = useMemo(() => conversations.filter((item) => {
    if (showArchived ? item.status !== "archived" : item.status !== "active") return false;
    return item.title.toLowerCase().includes(search.toLowerCase());
  }), [conversations, search, showArchived]);

  return (
    <div className="flex h-screen min-h-0 flex-col bg-background">
      {!detached && <>
        <header className="shrink-0 border-b border-border bg-card">
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
            <Link href="/docs" className="text-xl font-bold">AI Writer</Link>
            <nav aria-label="Primary navigation" className="ml-4 flex min-w-0 items-center gap-4 overflow-x-auto whitespace-nowrap text-sm">
              <Link href="/" className="text-muted-foreground hover:text-foreground">Home</Link>
              <Link href="/docs" className="text-muted-foreground hover:text-foreground">Documents</Link>
              <span className="font-medium text-foreground" aria-current="page">Studio</span>
              <Link href="/pitch-lab" className="text-muted-foreground hover:text-foreground">Pitch Lab</Link>
              <ThemeToggle />
              <button type="button" onClick={() => setPromptsOpen(true)} className="text-muted-foreground hover:text-foreground">Prompts</button>
              {session?.user?.role === "admin" && <Link href="/admin" className="text-muted-foreground hover:text-foreground">Admin</Link>}
              <span className="hidden text-foreground md:inline">{session?.user?.name}</span>
              <button type="button" onClick={() => signOut()} className="text-muted-foreground hover:text-foreground">Sign out</button>
            </nav>
          </div>
        </header>
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-background px-4">
          <button type="button" onClick={() => setRailOpen((value) => !value)} className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" aria-label={railOpen ? "Close conversations" : "Open conversations"} aria-expanded={railOpen} aria-controls="studio-conversation-list">{railOpen ? <PanelLeftClose className="h-4 w-4" aria-hidden="true" /> : <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />}</button>
          <span className="text-sm font-semibold">Global AI Studio</span>
          <span className="hidden text-xs text-muted-foreground sm:inline">Works across your Writer documents</span>
        </div>
      </>}
      {promptsOpen && <div className="fixed inset-0 z-50 flex justify-end"><button aria-label="Close prompts" className="absolute inset-0 bg-black/30" onClick={() => setPromptsOpen(false)} /><div className="relative h-full w-full max-w-[480px] bg-muted shadow-xl"><PromptEditor onClose={() => setPromptsOpen(false)} /></div></div>}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {railOpen && !detached && <button type="button" className="absolute inset-0 z-20 bg-slate-950/30 lg:hidden" aria-label="Close conversations" onClick={() => setRailOpen(false)} />}
        {railOpen && !detached && <aside id="studio-conversation-list" className="absolute inset-y-0 left-0 z-30 flex w-[min(18rem,calc(100vw-3rem))] shrink-0 flex-col border-r border-border bg-card shadow-xl lg:static lg:w-72 lg:shadow-none" aria-label="Studio conversations">
          <div className="border-b border-border p-3"><button type="button" onClick={() => void createConversation()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-indigo-600 px-3 text-sm font-semibold text-white hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"><MessageSquarePlus className="h-4 w-4" aria-hidden="true" />New conversation</button><label className="relative mt-3 block"><span className="sr-only">Search conversations</span><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search conversations" className="min-h-11 w-full rounded-md border border-border bg-background py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" /></label></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">{visible.map((item) => <div key={item.id} className={`relative mb-1 flex items-start rounded-md ${item.id === conversationId ? "bg-indigo-50 text-indigo-800 dark:bg-indigo-950/30 dark:text-indigo-200" : "hover:bg-muted"}`}><button type="button" onClick={() => openConversation(item.id)} aria-current={item.id === conversationId ? "page" : undefined} className="min-h-12 min-w-0 flex-1 px-3 py-2 text-left"><span className="block truncate text-sm font-medium">{item.title}</span><span className="mt-1 block truncate text-[11px] text-muted-foreground">{new Date(item.updatedAt).toLocaleString()}</span></button><button type="button" onClick={() => setMenuId((current) => current === item.id ? null : item.id)} className="mt-1 mr-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" aria-label={`Manage ${item.title}`} aria-haspopup="menu" aria-expanded={menuId === item.id}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></button>{menuId === item.id && <div role="menu" className="absolute right-1 top-11 z-20 w-40 rounded-md border border-border bg-popover p-1 text-foreground shadow-lg"><button type="button" role="menuitem" onClick={() => renameConversation(item)} className="flex min-h-10 w-full items-center gap-2 rounded px-2 text-xs hover:bg-muted"><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Rename</button><button type="button" role="menuitem" onClick={() => void toggleArchive(item)} className="flex min-h-10 w-full items-center gap-2 rounded px-2 text-xs hover:bg-muted">{item.status === "archived" ? <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" /> : <Archive className="h-3.5 w-3.5" aria-hidden="true" />}{item.status === "archived" ? "Restore" : "Archive"}</button><button type="button" role="menuitem" onClick={() => void deleteConversation(item)} className="flex min-h-10 w-full items-center gap-2 rounded px-2 text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Delete</button></div>}</div>)}</div>
          <button type="button" onClick={() => setShowArchived((value) => !value)} className="flex min-h-11 items-center gap-2 border-t border-border px-4 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"><Archive className="h-4 w-4" aria-hidden="true" />{showArchived ? "Back to conversations" : "Archived"}</button>
        </aside>}
        <UnifiedStudioWorkspace
          scope="global"
          workspaceId={conversationId}
          detached={detached}
          onNewGlobalConversation={createConversation}
          onDetached={() => {
            if (window.history.length > 1) router.back();
            else router.push("/docs");
          }}
        />
      </div>
    </div>
  );
}
