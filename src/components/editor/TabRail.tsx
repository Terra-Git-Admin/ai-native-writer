"use client";

import { useState, useRef, useEffect, useMemo } from "react";

export type TabType =
  | "custom"
  | "series_overview"
  | "characters"
  | "locations"
  | "series_skeleton"
  | "microdrama_plots"
  | "predefined_episodes"
  | "ads"
  | "workbook"
  | "ai_studio"
  // Multi-Step Episode Pipeline tabs (pipeline positions 7–9).
  | "world_state"
  | "beat_sequence"
  | "episode_sketches"
  | "plot_lab_decisions"
  | "story_logic"
  // Pipeline Playground — curation surface (position 10).
  | "pipeline_playground"
  // Legacy values kept for docs that haven't been healed yet — a tab fetched
  // between migration and heal may still arrive with one of these. Badges
  // mirror the canonical replacement so the UI is already correct.
  | "episode_plot"
  | "reference_episode"
  | "research";

export interface TabRow {
  id: string;
  title: string;
  type: TabType;
  sequenceNumber: number | null;
  position: number;
  content: string | null;
  isProtected: boolean;
  updatedAt: string | Date;
}

const TYPE_BADGES: Record<TabType, { label: string; className: string }> = {
  custom: { label: "Page", className: "bg-teal-50 dark:bg-teal-950/40 text-teal-600 dark:text-teal-300" },
  series_overview: {
    label: "Original Research",
    className: "bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300",
  },
  characters: { label: "Characters", className: "bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300" },
  locations: { label: "Locations", className: "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300" },
  series_skeleton: {
    label: "Series Skeleton",
    className: "bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300",
  },
  microdrama_plots: {
    label: "Microdrama Plots",
    className: "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300",
  },
  predefined_episodes: {
    label: "Predefined Episodes",
    className: "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300",
  },
  ads: {
    label: "Ads",
    className: "bg-pink-100 dark:bg-pink-900/40 text-pink-700 dark:text-pink-300",
  },
  workbook: { label: "Workbook", className: "bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300" },
  ai_studio: { label: "Studio", className: "bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300" },
  world_state: { label: "World State", className: "bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300" },
  beat_sequence: { label: "Beats", className: "bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300" },
  episode_sketches: { label: "Episode Sketches", className: "bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300" },
  plot_lab_decisions: { label: "Plot Lab Decisions", className: "bg-fuchsia-100 dark:bg-fuchsia-900/40 text-fuchsia-700 dark:text-fuchsia-300" },
  story_logic: { label: "Story Logic", className: "bg-cyan-100 dark:bg-cyan-900/40 text-cyan-700 dark:text-cyan-300" },
  pipeline_playground: { label: "Playground", className: "bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300" },
  // Legacy aliases — render identically to their post-heal canonical.
  episode_plot: {
    label: "Microdrama Plots",
    className: "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300",
  },
  reference_episode: {
    label: "Predefined Episodes",
    className: "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300",
  },
  research: { label: "Research", className: "bg-muted text-muted-foreground" },
};

const isArchive = (title: string) => /\(archive\)/i.test(title);

// Parse a tab's Tiptap JSON content for its outline. Returns every heading
// (H1/H2/H3) the writer has placed inside the tab body, so the rail outline
// reflects whatever structure the writer has built — not just H3.
//
// The FIRST heading is skipped when it's level 1, since the splitter (and
// the writer's natural habit) puts the tab's title as the first H1. Showing
// it as an outline item would duplicate the tab row itself.
interface OutlineHeading {
  text: string;
  level: 1 | 2 | 3;
  order: number;
}

interface TiptapNode {
  type?: string;
  attrs?: { level?: number };
  content?: TiptapNode[];
  text?: string;
}

function extractOutlineFromContent(contentStr: string | null): OutlineHeading[] {
  if (!contentStr) return [];
  let doc: TiptapNode;
  try {
    doc = JSON.parse(contentStr);
  } catch {
    return [];
  }
  const raw: OutlineHeading[] = [];
  const textOf = (n: TiptapNode): string => {
    if (typeof n.text === "string") return n.text;
    if (!n.content) return "";
    return n.content.map(textOf).join("");
  };
  const walk = (n: TiptapNode) => {
    if (n.type === "heading") {
      const level = (n.attrs?.level ?? 1) as 1 | 2 | 3;
      if (level >= 1 && level <= 3) {
        const t = textOf(n).trim();
        if (t) raw.push({ text: t, level, order: raw.length });
      }
    }
    if (n.content) for (const c of n.content) walk(c);
  };
  if (doc.content) for (const c of doc.content) walk(c);
  return skipTitleH1(raw);
}

// Drop a leading level-1 heading — that's the tab title, already shown as
// the tab row itself. Everything after it is the real outline.
function skipTitleH1(headings: OutlineHeading[]): OutlineHeading[] {
  if (headings.length > 0 && headings[0].level === 1) {
    return headings.slice(1).map((h, i) => ({ ...h, order: i }));
  }
  return headings.map((h, i) => ({ ...h, order: i }));
}

interface CommentRow {
  id: string;
  tabId: string | null;
  resolved: boolean;
  parentId: string | null;
}

// The editor emits these on every transaction — we need them for the active
// tab so newly-typed [H3] headings show up in the rail instantly without
// waiting for a tabs-refetch from the DB.
interface LiveHeading {
  level: 1 | 2 | 3;
  text: string;
  pos: number;
}

interface Props {
  documentId: string;
  tabs: TabRow[];
  activeTabId: string;
  // Live heading stream from the active tab's editor (all levels). TabRail
  // filters to level 3 for the nested outline.
  activeTabHeadings?: LiveHeading[];
  isOwner: boolean;
  // When the writer clicks a nested sub-item, the rail asks the parent to
  // switch tabs AND (once the editor is mounted) scroll to that H3 by text.
  onSwitch: (tabId: string, scrollToHeadingText?: string) => void;
  onTabsChange: () => void;
  onFlushSave?: () => Promise<void>;
  onForceTabRefresh?: (tabId: string) => Promise<void>;
}

export default function TabRail({
  documentId,
  tabs,
  activeTabId,
  activeTabHeadings,
  isOwner,
  onSwitch,
  onTabsChange,
  onFlushSave,
  onForceTabRefresh,
}: Props) {
  const [showCreate, setShowCreate] = useState(false);
  const [createTitle, setCreateTitle] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(new Set());
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({});
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [syncingTabId, setSyncingTabId] = useState<string | null>(null);
  const [classifyingTabId, setClassifyingTabId] = useState<string | null>(null);
  const [syncResults, setSyncResults] = useState<Record<string, string>>({});
  const createTitleRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);

  const isWorkbookContext = useMemo(() => {
    const active = tabs.find((t) => t.id === activeTabId);
    return active?.type === "workbook" || active?.type === "custom";
  }, [tabs, activeTabId]);

  const nextPageN = useMemo(
    () => tabs.filter((t) => t.type === "custom").length + 1,
    [tabs]
  );

  useEffect(() => {
    if (showCreate) setTimeout(() => createTitleRef.current?.focus(), 50);
  }, [showCreate]);

  useEffect(() => {
    if (renamingId) setTimeout(() => renameRef.current?.focus(), 50);
  }, [renamingId]);

  // Fetch unresolved comment counts per tab. Lightweight — one fetch.
  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`/api/comments?documentId=${documentId}`);
        if (!res.ok) return;
        const rows: CommentRow[] = await res.json();
        const counts: Record<string, number> = {};
        for (const c of rows) {
          if (c.parentId || c.resolved) continue;
          if (!c.tabId) continue;
          counts[c.tabId] = (counts[c.tabId] || 0) + 1;
        }
        setCommentCounts(counts);
      } catch {
        /* ignore */
      }
    };
    load();
    const interval = setInterval(load, 15000);
    return () => clearInterval(interval);
  }, [documentId]);

  // Pure position sort — healFixedTabs guarantees protected canonical tabs
  // occupy 0-4 and archive/custom tabs trail at 5+.
  const sortedTabs = useMemo(
    () => [...tabs].sort((a, b) => a.position - b.position),
    [tabs]
  );

  // Page tabs (custom type) render as indented children under the Workbook tab.
  const pageTabs = useMemo(
    () => sortedTabs.filter((t) => t.type === "custom"),
    [sortedTabs]
  );

  const handleCreate = async () => {
    if (creating) return;
    const title = createTitle.trim() || "Untitled";
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch(`/api/documents/${documentId}/tabs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCreateError(data.error || `Create failed (HTTP ${res.status})`);
        return;
      }
      const newTab = await res.json();
      setShowCreate(false);
      setCreateTitle("");
      onTabsChange();
      setTimeout(() => onSwitch(newTab.id), 30);
    } finally {
      setCreating(false);
    }
  };

  // One-step page creation: instantly POSTs "Page N" and switches to it.
  const handleCreatePage = async () => {
    if (creating) return;
    const title = `Page ${nextPageN}`;
    setCreating(true);
    try {
      const res = await fetch(`/api/documents/${documentId}/tabs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        const newTab = await res.json();
        onTabsChange();
        setTimeout(() => onSwitch(newTab.id), 30);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleRename = async (tabId: string) => {
    const title = renameValue.trim();
    if (!title) {
      setRenamingId(null);
      return;
    }
    await fetch(`/api/documents/${documentId}/tabs/${tabId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    setRenamingId(null);
    setRenameValue("");
    onTabsChange();
  };

  const handleDelete = async (tabId: string, title: string) => {
    const msg = isArchive(title)
      ? `Delete the archive tab "${title}"?\n\nThis is your safety-net copy of the original document. Once deleted it cannot be recovered.`
      : `Delete tab "${title}"?\n\nThis removes the tab's content and all comments in it.`;
    if (!confirm(msg)) return;
    const res = await fetch(`/api/documents/${documentId}/tabs/${tabId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error || "Delete failed");
      return;
    }
    if (tabId === activeTabId) {
      const remaining = sortedTabs.filter((t) => t.id !== tabId);
      if (remaining[0]) onSwitch(remaining[0].id);
    }
    onTabsChange();
  };

  const handleSync = async (e: React.MouseEvent, tab: TabRow) => {
    e.stopPropagation();
    if (syncingTabId) return;
    setSyncingTabId(tab.id);
    setSyncResults((prev) => ({ ...prev, [tab.id]: "" }));
    try {
      await onFlushSave?.();
      const res = await fetch(`/api/documents/${documentId}/sync-entities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: tab.type }),
      });
      const data: { added?: string[]; error?: string } = await res.json();

      if (data.error) {
        setSyncResults((prev) => ({ ...prev, [tab.id]: "Failed" }));
        return;
      }

      const count: number = data.added?.length ?? 0;
      setSyncResults((prev) => ({ ...prev, [tab.id]: count > 0 ? `Added ${count}` : "No new entries" }));

      if (count > 0) {
        if (tab.id === activeTabId) {
          await onForceTabRefresh?.(tab.id);
        } else {
          onSwitch(tab.id);
        }
      }
      onTabsChange();
    } catch {
      setSyncResults((prev) => ({ ...prev, [tab.id]: "Failed" }));
    } finally {
      setSyncingTabId(null);
      setTimeout(() => setSyncResults((prev) => ({ ...prev, [tab.id]: "" })), 3000);
    }
  };

  const handleProductionClassification = async (e: React.MouseEvent, tab: TabRow) => {
    e.stopPropagation();
    if (classifyingTabId) return;
    setClassifyingTabId(tab.id);
    setSyncResults((prev) => ({ ...prev, [tab.id]: "Preparing previewâ€¦" }));
    try {
      await onFlushSave?.();
      const previewResponse = await fetch(`/api/documents/${documentId}/classify-characters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview" }),
      });
      const preview = (await previewResponse.json()) as {
        classifications?: Array<{
          name: string;
          classification: {
            tier: string;
            role: string;
            kind: string;
            introducedEpisode: number | null;
          };
        }>;
        baselineUpdatedAt?: string;
        error?: string;
        errors?: string[];
      };
      if (!previewResponse.ok || !preview.classifications || !preview.baselineUpdatedAt) {
        throw new Error(preview.errors?.join("\n") || preview.error || "Classification preview failed.");
      }

      const summary = preview.classifications
        .map(({ name, classification }) =>
          `${name}: ${classification.tier} Â· ${classification.role} Â· ${classification.kind} Â· introduced ${classification.introducedEpisode ?? "Unknown"}`
        )
        .join("\n");
      const approved = window.confirm(
        `Review production classification:\n\n${summary}\n\nApply this to the Characters tab?`
      );
      if (!approved) {
        setSyncResults((prev) => ({ ...prev, [tab.id]: "Preview cancelled" }));
        return;
      }

      const applyResponse = await fetch(`/api/documents/${documentId}/classify-characters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply",
          baselineUpdatedAt: preview.baselineUpdatedAt,
          classifications: preview.classifications,
        }),
      });
      const applied = (await applyResponse.json()) as { applied?: string[]; error?: string; errors?: string[] };
      if (!applyResponse.ok) {
        throw new Error(applied.errors?.join("\n") || applied.error || "Classification apply failed.");
      }
      setSyncResults((prev) => ({
        ...prev,
        [tab.id]: `Classified ${applied.applied?.length ?? 0}`,
      }));
      if (tab.id === activeTabId) await onForceTabRefresh?.(tab.id);
      else onSwitch(tab.id);
      onTabsChange();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Classification failed.";
      setSyncResults((prev) => ({ ...prev, [tab.id]: "Classification failed" }));
      window.alert(message);
    } finally {
      setClassifyingTabId(null);
      setTimeout(() => setSyncResults((prev) => ({ ...prev, [tab.id]: "" })), 4000);
    }
  };

  const toggleCollapse = (tabId: string) => {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) next.delete(tabId);
      else next.add(tabId);
      return next;
    });
  };

  // Drag reorder — only unprotected tabs (custom + archive) can move, and
  // they can only drop onto other unprotected tabs. The five canonical
  // protected tabs are frozen at positions 0-4 in whatever order healFixedTabs
  // assigns; the server enforces the same invariant in /tabs/reorder.
  const commitReorder = async (draggedId: string, targetId: string) => {
    if (draggedId === targetId) return;
    const protectedIds = sortedTabs.filter((t) => t.isProtected).map((t) => t.id);
    const movable = sortedTabs.filter((t) => !t.isProtected).map((t) => t.id);
    const fromIdx = movable.indexOf(draggedId);
    const toIdx = movable.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    movable.splice(fromIdx, 1);
    const adjusted = toIdx > fromIdx ? toIdx - 1 : toIdx;
    movable.splice(adjusted, 0, draggedId);
    const finalOrder = [...protectedIds, ...movable];

    await fetch(`/api/documents/${documentId}/tabs/reorder`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: finalOrder }),
    });
    onTabsChange();
  };

  // Resolve the outline headings for a tab — all levels, across every
  // formatting rule the writer might have used. For the active tab, prefer
  // the live stream from the editor so the outline updates as the writer
  // types. For other tabs, fall back to parsing the last-fetched content.
  const headingsForTab = (tab: TabRow): OutlineHeading[] => {
    // AI Studio is a standalone workspace, not a document editor. Never let
    // the shared active-editor heading stream make it look like it owns the
    // previously selected document tab's outline.
    if (tab.type === "ai_studio") return [];
    if (tab.id === activeTabId && activeTabHeadings) {
      const raw: OutlineHeading[] = activeTabHeadings.map((h, i) => ({
        text: h.text,
        level: h.level,
        order: i,
      }));
      return skipTitleH1(raw);
    }
    return extractOutlineFromContent(tab.content);
  };

  // Indentation per heading level so the outline reads as a tree. H1s live
  // at the top level, H2 children indent once, H3 twice.
  const LEVEL_INDENT: Record<1 | 2 | 3, string> = {
    1: "pl-3",
    2: "pl-6",
    3: "pl-9",
  };
  const LEVEL_TEXT: Record<1 | 2 | 3, string> = {
    1: "text-[12px] font-medium text-foreground",
    2: "text-[12px] text-muted-foreground",
    3: "text-[11px] text-muted-foreground",
  };

  const renderSubItems = (tab: TabRow) => {
    const headings = headingsForTab(tab);
    if (headings.length === 0) return null;
    return (
      <ul className="ml-5 border-l border-border">
        {headings.map((h) => (
          <li key={`${tab.id}::${h.order}::${h.level}`}>
            <button
              type="button"
              onClick={() => onSwitch(tab.id, h.text)}
              className={`block w-full text-left py-1 pr-2 hover:bg-muted hover:text-foreground truncate ${LEVEL_INDENT[h.level]} ${LEVEL_TEXT[h.level]}`}
              title={h.text}
            >
              {h.text}
            </button>
          </li>
        ))}
      </ul>
    );
  };

  // Render page tabs (custom type) as indented children of the Workbook tab.
  const renderPageTabs = () => {
    if (pageTabs.length === 0) return null;
    return (
      <ul className="ml-5 border-l border-border">
        {pageTabs.map((pageTab) => {
          const pageActive = pageTab.id === activeTabId;
          if (renamingId === pageTab.id) {
            return (
              <li key={pageTab.id} className="px-2 py-1">
                <input
                  ref={renameRef}
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => handleRename(pageTab.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleRename(pageTab.id);
                    if (e.key === "Escape") {
                      setRenamingId(null);
                      setRenameValue("");
                    }
                  }}
                  className="w-full rounded border border-indigo-400 px-2 py-0.5 text-xs focus:outline-none"
                />
              </li>
            );
          }
          return (
            <li
              key={pageTab.id}
              className={`group flex items-center gap-1 pl-2 pr-1 transition-colors ${
                pageActive ? "bg-indigo-100 dark:bg-indigo-900/40" : "hover:bg-muted"
              }`}
            >
              <button
                type="button"
                onClick={() => onSwitch(pageTab.id)}
                onDoubleClick={() => {
                  if (!isOwner) return;
                  setRenameValue(pageTab.title);
                  setRenamingId(pageTab.id);
                }}
                className={`flex-1 min-w-0 truncate py-1.5 text-left text-[12px] ${
                  pageActive ? "text-indigo-800 dark:text-indigo-200 font-medium" : "text-muted-foreground"
                }`}
                title={`${pageTab.title} (double-click to rename)`}
              >
                {pageTab.title}
              </button>
              {isOwner && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(pageTab.id, pageTab.title);
                  }}
                  className="hidden group-hover:block p-0.5 text-muted-foreground hover:text-red-600 rounded"
                  title="Delete page"
                  aria-label="Delete page"
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    <path d="M10 11v6M14 11v6" />
                    <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div className="w-60 flex-shrink-0 border-r border-border bg-muted overflow-y-auto flex flex-col">
      <div className="px-3 py-2 border-b border-border flex items-center justify-between">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          Tabs
        </span>
      </div>

      <nav className="py-1 flex-1">
        {sortedTabs.map((tab) => {
          // Custom/page tabs render as children under Workbook, not top-level.
          if (tab.type === "custom") return null;

          const active = tab.id === activeTabId;
          const badge = TYPE_BADGES[tab.type];
          const archive = isArchive(tab.title);
          const protectedTab = tab.isProtected;
          // Any tab with headings inside gets a nested outline. Archive tabs
          // skip the outline (they're frozen safety copies — no need to
          // surface their internal structure). Workbook also gets a collapse
          // toggle when it has page children.
          const outlineHeadings = archive ? [] : headingsForTab(tab);
          const hasNested =
            outlineHeadings.length > 0 ||
            (tab.type === "workbook" && pageTabs.length > 0);
          const subItemCount = outlineHeadings.length;
          const collapsed = collapsedParents.has(tab.id);
          const count = commentCounts[tab.id] || 0;

          if (renamingId === tab.id) {
            return (
              <div key={tab.id} className="px-2 py-1">
                <input
                  ref={renameRef}
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => handleRename(tab.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleRename(tab.id);
                    if (e.key === "Escape") {
                      setRenamingId(null);
                      setRenameValue("");
                    }
                  }}
                  className="w-full rounded border border-indigo-400 px-2 py-1 text-sm focus:outline-none"
                />
              </div>
            );
          }

          const isDropTarget = dropTargetId === tab.id && dragId && dragId !== tab.id;

          return (
            <div key={tab.id}>
              <div
                draggable={isOwner && !protectedTab}
                onDragStart={() => setDragId(tab.id)}
                onDragOver={(e) => {
                  if (!dragId || dragId === tab.id || protectedTab) return;
                  e.preventDefault();
                  setDropTargetId(tab.id);
                }}
                onDragLeave={() => {
                  if (dropTargetId === tab.id) setDropTargetId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragId && dragId !== tab.id) commitReorder(dragId, tab.id);
                  setDragId(null);
                  setDropTargetId(null);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setDropTargetId(null);
                }}
                className={`group flex items-center transition-colors ${
                  active ? "bg-indigo-100 dark:bg-indigo-900/40" : "hover:bg-muted"
                } ${isDropTarget ? "border-t-2 border-indigo-500" : ""} ${
                  dragId === tab.id ? "opacity-50" : ""
                } ${archive ? "border-b border-dashed border-border" : ""}`}
              >
                {hasNested && subItemCount > 0 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCollapse(tab.id);
                    }}
                    className="p-1 text-muted-foreground hover:text-foreground"
                    aria-label={collapsed ? "Expand" : "Collapse"}
                    title={collapsed ? "Expand" : "Collapse"}
                  >
                    <svg
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{
                        transform: collapsed ? "rotate(-90deg)" : "rotate(0deg)",
                        transition: "transform 120ms",
                      }}
                    >
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>
                ) : (
                  <span className="w-[19px]" /> // keep left margin aligned
                )}

                <button
                  type="button"
                  onClick={() => onSwitch(tab.id)}
                  onDoubleClick={() => {
                    if (!isOwner || protectedTab) return;
                    setRenameValue(tab.title);
                    setRenamingId(tab.id);
                  }}
                  className={`flex-1 min-w-0 text-left truncate py-2 pr-1 text-sm ${
                    active ? "text-indigo-800 dark:text-indigo-200 font-medium" : "text-foreground"
                  } ${archive ? "italic text-muted-foreground" : ""}`}
                  title={
                    protectedTab
                      ? tab.title
                      : `${tab.title} (double-click to rename)`
                  }
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`flex-shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${badge.className}`}
                    >
                      {archive ? "Archive" : badge.label}
                    </span>
                    <span className="truncate">{tab.title}</span>
                    {count > 0 && (
                      <span
                        className="flex-shrink-0 rounded-full bg-yellow-400 px-1.5 text-[10px] font-semibold text-yellow-900"
                        title={`${count} unresolved comment${count === 1 ? "" : "s"}`}
                      >
                        {count}
                      </span>
                    )}
                  </div>
                </button>

                {isOwner && tab.type === "characters" && (
                  <button
                    type="button"
                    onClick={(e) => handleProductionClassification(e, tab)}
                    disabled={!!classifyingTabId}
                    className="rounded px-1 py-0.5 text-[10px] font-semibold text-muted-foreground hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50 dark:hover:bg-blue-950/40 dark:hover:text-blue-300"
                    title={syncResults[tab.id] || "Classify T1/T2/T3 for production"}
                    aria-label="Classify characters for production"
                  >
                    {classifyingTabId === tab.id ? "..." : "T1-3"}
                  </button>
                )}

                {isOwner && tab.type === "locations" && (
                  <button
                    type="button"
                    onClick={(e) => handleSync(e, tab)}
                    disabled={!!syncingTabId}
                    className="p-1 text-muted-foreground hover:text-emerald-700 dark:hover:text-emerald-300 rounded disabled:opacity-50"
                    title={syncResults[tab.id] || "Sync from predefined episodes"}
                    aria-label="Sync"
                  >
                    {!!syncingTabId ? (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="animate-spin">
                        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                      </svg>
                    ) : (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="23 4 23 10 17 10" />
                        <polyline points="1 20 1 14 7 14" />
                        <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                      </svg>
                    )}
                  </button>
                )}
                {isOwner && !protectedTab && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(tab.id, tab.title);
                    }}
                    className="p-1.5 text-muted-foreground hover:text-red-600 rounded"
                    title="Delete"
                    aria-label="Delete tab"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                      <path d="M10 11v6M14 11v6" />
                      <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
                    </svg>
                  </button>
                )}
              </div>
              {hasNested && !collapsed && (
                <>
                  {renderSubItems(tab)}
                  {tab.type === "workbook" && renderPageTabs()}
                </>
              )}
            </div>
          );
        })}
      </nav>

      {isOwner && (
        <div className="border-t border-border p-2">
          {showCreate ? (
            <div className="space-y-2">
              <input
                ref={createTitleRef}
                type="text"
                value={createTitle}
                onChange={(e) => setCreateTitle(e.target.value)}
                placeholder="New tab name"
                className="w-full rounded border border-border px-2 py-1.5 text-sm focus:border-indigo-400 focus:outline-none"
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreate();
                  if (e.key === "Escape") {
                    setShowCreate(false);
                    setCreateTitle("");
                    setCreateError(null);
                  }
                }}
              />
              {createError && (
                <p className="text-[11px] text-red-600">{createError}</p>
              )}
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreate(false);
                    setCreateTitle("");
                    setCreateError(null);
                  }}
                  className="flex-1 rounded bg-muted px-2 py-1 text-xs text-foreground hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleCreate}
                  disabled={creating}
                  className="flex-1 rounded bg-indigo-600 px-2 py-1 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {creating ? "Creating..." : "Create"}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={isWorkbookContext ? handleCreatePage : () => setShowCreate(true)}
              disabled={creating}
              className="w-full rounded border border-dashed border-border px-2 py-2 text-sm text-muted-foreground hover:border-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors disabled:opacity-50"
            >
              {creating && isWorkbookContext ? "Creating..." : isWorkbookContext ? "+ New page" : "+ New tab"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
