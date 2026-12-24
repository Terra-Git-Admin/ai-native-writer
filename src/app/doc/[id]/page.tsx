"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { useSession } from "next-auth/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Editor, { EditorHandle, HeadingItem } from "@/components/editor/Editor";
import TabRail, { TabRow } from "@/components/editor/TabRail";
import AIChatSidebar from "@/components/ai/AIChatSidebar";
import AIStudioWorkspace from "@/components/ai/AIStudioWorkspace";
import QualityAgentModal from "@/components/ai/QualityAgentModal";
import QualityAgentPanel from "@/components/ai/QualityAgentPanel";
import ResearchAgentPanel from "@/components/ai/ResearchAgentPanel";
import OutsidersPerspectivePanel from "@/components/ai/OutsidersPerspectivePanel";
import OutsidersPerspectiveModal from "@/components/ai/OutsidersPerspectiveModal";
import NarrativeScanPanel from "@/components/ai/NarrativeScanPanel";
import PlotScanPanel from "@/components/ai/PlotScanPanel";
import CommentSidebar from "@/components/comments/CommentSidebar";
import VersionHistory from "@/components/editor/VersionHistory";
import TextToSpeechButton from "@/components/editor/TextToSpeechButton";
import PredefinedLabStageWorkspace from "@/components/labs/PredefinedLabStageWorkspace";
import type { PredefinedBulkRunSummary } from "@/components/labs/PredefinedBulkWorkspace";
import PlotLabWorkspace from "@/components/labs/PlotLabWorkspace";
import PlotLabV2Workspace from "@/components/labs/PlotLabV2Workspace";
import { useJob } from "@/lib/ai/useJob";
import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { taggedTextToTiptapDoc } from "@/lib/editor/tagged-parser";
import { clientTrace } from "@/lib/clientTrace";
import { OrientationBadge } from "@/components/documents/OrientationControl";
import type { DocumentOrientation } from "@/lib/document-orientation";
import SmartMicNotes from "@/components/voice/SmartMicNotes";
import ComicDashSyncLauncher from "@/components/comic-dash-sync/ComicDashSyncLauncher";

export type ApplyToTabResult = {
  ok: boolean;
  reason?: string;
  landedTabId?: string;
  fellBack?: boolean;
};

const LAB_PANE_DEFAULT = 0.5;
const LAB_PANE_MIN = 0.32;
const LAB_PANE_MAX = 0.62;

function confirmLandscapeCompatibility(
  orientation: DocumentOrientation,
  toolName: string
): boolean {
  return (
    orientation !== "landscape" ||
    window.confirm(
      `${toolName} was developed for portrait microdrama workflows and has not been fully adapted for landscape chapters yet. Its results may still reflect portrait assumptions. Continue?`
    )
  );
}

interface DocumentData {
  id: string;
  title: string;
  orientation: DocumentOrientation;
  content: string | null;
  activeTabId: string | null;
  ownerId: string;
  isOwner: boolean;
}

interface HandoffExportResult {
  exportId: string;
  exportUrl: string;
  preview: {
    hasTitle: boolean;
    episodes: number;
    ads?: number;
    hasSummary: boolean;
    hasLogline: boolean;
    payloadBytes: number;
    episodeRange: {
      from: number;
      to: number;
      availableEpisodes: number;
      selectedEpisodes: number;
    } | null;
  };
}

interface FirstPassReport {
  rubricVersion: string;
  exportId: string | null;
  matched: number;
  excluded: Array<{ episode: number | null; reason: string }>;
  judgingErrors?: Array<{ episode: number; reason: string }>;
  aiCalls?: number;
  episodes: Array<{
    episode: number;
    fitScore: number | null;
    scoreStatus: string;
    wordEditRate: number | null;
    changedGroups: number;
    pendingGroups: number;
    categoryPointsLost: Record<string, number | null>;
  }>;
}

interface ExportEpisodeOption {
  episodeNumber: number;
  label: string;
}

interface ExportHistoryEpisode {
  writerSectionUid: string;
  episodeNumber: number;
  title: string;
  state: "handoff_reserved" | "dash_owned" | "released" | "unbound";
  releasedAt: string | null;
}

interface ExportHistoryBatch {
  exportId: string;
  exportUrl: string;
  createdAt: string;
  expiresAt: string;
  linkActive: boolean;
  episodes: ExportHistoryEpisode[];
}

interface PlotLabAccessState {
  canUsePlotLab: boolean;
  canUsePlotLabTesterTools: boolean;
  usePlotLabV2: boolean;
  reason: string;
}

function getExportEpisodeOptions(contentJson: string | null): ExportEpisodeOption[] {
  const tagged = tiptapJsonToTagged(contentJson ?? null);
  if (!tagged) return [];

  const seen = new Set<number>();
  const options: ExportEpisodeOption[] = [];
  for (const line of tagged.split("\n")) {
    const match = line.match(/^\[H[123]\]\s*(Episode\s+(\d+)(?:\s*[:\u2014\u2013-]\s*.*)?)$/i);
    if (!match) continue;
    const episodeNumber = Number(match[2]);
    if (!Number.isInteger(episodeNumber) || seen.has(episodeNumber)) continue;
    seen.add(episodeNumber);
    options.push({
      episodeNumber,
      label: match[1].trim(),
    });
  }
  return options.sort((a, b) => a.episodeNumber - b.episodeNumber);
}

function getStructuredEntityCount(
  contentJson: string | null,
  kind: "character" | "location"
): number {
  const tagged = tiptapJsonToTagged(contentJson ?? null);
  if (!tagged) return 0;
  const reservedHeadings = new Set([
    "characters",
    "locations",
    "narrative canon",
    "comic dash design reference",
    "production classification",
  ]);
  return tagged.split("\n").filter((line) => {
    const heading = line.match(/^\[H2\]\s*(.+)$/i)?.[1]?.trim();
    if (!heading || reservedHeadings.has(heading.toLowerCase())) return false;
    const explicit = heading.match(new RegExp(`^(?:${kind === "character" ? "Name" : "Location"})\\s*:\\s*(.+)$`, "i"));
    return Boolean((explicit?.[1] ?? heading).trim());
  }).length;
}


export default function DocumentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const isAdmin = (session?.user as { role?: string } | undefined)?.role === "admin";
  const editorRef = useRef<EditorHandle>(null);
  const exportDialogRef = useRef<HTMLDivElement>(null);
  const restoreExportFocusRef = useRef(true);
  const [doc, setDoc] = useState<DocumentData | null>(null);
  const [tabs, setTabs] = useState<TabRow[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [editorContentKey, setEditorContentKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [titleSaveTimeout, setTitleSaveTimeout] =
    useState<NodeJS.Timeout | null>(null);

  useEffect(() => {
    const documentName = title.trim();
    document.title = documentName ? `${documentName} · AI Writer` : "AI Writer";
    return () => {
      document.title = "AI Writer";
    };
  }, [title]);

  const [aiSidebarOpen, setAiSidebarOpen] = useState(false);
  const [plotLabActive, setPlotLabActive] = useState(false);
  const [plotLabAccess, setPlotLabAccess] = useState<PlotLabAccessState>({
    canUsePlotLab: false,
    canUsePlotLabTesterTools: false,
    usePlotLabV2: false,
    reason: "loading",
  });

  const [commentSidebarOpen, setCommentSidebarOpen] = useState(false);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const [, setOpenCommentCount] = useState(0);
  const [pendingComment, setPendingComment] = useState<{
    markId: string;
    quotedText: string;
    from: number;
    to: number;
  } | null>(null);

  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [predefinedLabOpen, setPredefinedLabOpen] = useState(false);
  const [predefinedLabMounted, setPredefinedLabMounted] = useState(false);
  const [predefinedBulkRun, setPredefinedBulkRun] = useState<PredefinedBulkRunSummary | null>(null);
  const [sourcePaneCollapsed, setSourcePaneCollapsed] = useState(false);
  const [qualityModalOpen, setQualityModalOpen] = useState(false);
  const [qualityPanelRequest, setQualityPanelRequest] = useState<{
    episodeTabId: string;
    episodeLabel: string;
    episodeIndex: number;
  } | null>(null);
  const [researchAgentOpen, setResearchAgentOpen] = useState(false);
  const [outsidersModalOpen, setOutsidersModalOpen] = useState(false);
  const [outsidersPanelRequest, setOutsidersPanelRequest] = useState<{
    episodeTabId: string;
    episodeLabel: string;
    episodeIndex: number;
  } | null>(null);
  const [narrativeScanOpen, setNarrativeScanOpen] = useState(false);
  const [plotScanOpen, setPlotScanOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [handoffExport, setHandoffExport] = useState<HandoffExportResult | null>(null);
  const [firstPassReport, setFirstPassReport] = useState<FirstPassReport | null>(null);
  const [firstPassReportLoading, setFirstPassReportLoading] = useState(false);
  const [firstPassReportError, setFirstPassReportError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [exportFromEpisode, setExportFromEpisode] = useState("1");
  const [exportToEpisode, setExportToEpisode] = useState("");
  const [handedOffEpisodeNumbers, setHandedOffEpisodeNumbers] = useState<number[]>([]);
  const [exportBatches, setExportBatches] = useState<ExportHistoryBatch[]>([]);
  const [openExportBatchId, setOpenExportBatchId] = useState<string | null>(null);
  const [importStatusByBatch, setImportStatusByBatch] = useState<Record<string, "imported" | "pending" | "not_imported" | "unknown">>({});
  const [releaseConfirmations, setReleaseConfirmations] = useState<Record<string, boolean>>({});
  const [releaseBusyUid, setReleaseBusyUid] = useState<string | null>(null);
  const [releaseMessage, setReleaseMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!exportModalOpen) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    restoreExportFocusRef.current = true;
    const focusTimer = window.setTimeout(() => {
      exportDialogRef.current?.querySelector<HTMLElement>("[data-export-initial-focus]")?.focus();
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setExportModalOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...(exportDialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      ) ?? [])];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (restoreExportFocusRef.current) previouslyFocused?.focus();
      restoreExportFocusRef.current = true;
    };
  }, [exportModalOpen]);

  // Live headings of the active tab — fed by the editor on every transaction
  // and consumed by the rail for the active tab's nested outline, so a newly
  // typed [H3] appears in the rail immediately rather than waiting for a
  // tabs-refetch.
  const [activeTabHeadings, setActiveTabHeadings] = useState<HeadingItem[]>([]);
  const [commentMarkPositions, setCommentMarkPositions] = useState<Record<string, number>>({});

  const [aiModels, setAiModels] = useState<
    { id: string; label: string; provider: string; thinking?: boolean }[]
  >([]);
  const [selectedModelId, setSelectedModelId] = useState("");
  const [thinkingEnabled, setThinkingEnabled] = useState(true);

  // Preserve any historical in-flight durable job while AI Chat is closed.
  const aiJob = useJob({
    documentId: params.id,
    tabId: activeTabId ?? "",
    orientation: doc?.orientation ?? "portrait",
    modelId: selectedModelId,
    thinking: thinkingEnabled,
  });

  const AI_SIDEBAR_DEFAULT = 560;
  const AI_SIDEBAR_MIN = 320;
  const AI_SIDEBAR_MAX = 900;
  const [aiSidebarWidth, setAiSidebarWidth] = useState(AI_SIDEBAR_DEFAULT);
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const lastNonStudioTabIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (activeTab && activeTab.type !== "ai_studio") {
      lastNonStudioTabIdRef.current = activeTab.id;
    }
  }, [activeTab]);
  useEffect(() => {
    if (aiSidebarOpen && activeTab?.type === "workbook" && aiSidebarWidth < 560) {
      setAiSidebarWidth(560);
    }
  }, [activeTab?.type, aiSidebarOpen, aiSidebarWidth]);
  const aiSidebarWidthRef = useRef(AI_SIDEBAR_DEFAULT);
  useEffect(() => {
    aiSidebarWidthRef.current = aiSidebarWidth;
  }, [aiSidebarWidth]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = Number(window.localStorage.getItem("aiSidebarWidth"));
    if (saved >= AI_SIDEBAR_MIN && saved <= AI_SIDEBAR_MAX) {
      setAiSidebarWidth(saved);
    }
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("aiSidebarWidth", String(aiSidebarWidth));
  }, [aiSidebarWidth]);
  useEffect(() => {
    if (!doc?.id || !session?.user) {
      setPlotLabAccess({
        canUsePlotLab: false,
        canUsePlotLabTesterTools: false,
        usePlotLabV2: false,
        reason: "unauthenticated",
      });
      setPlotLabActive(false);
      return;
    }

    let cancelled = false;
    fetch(`/api/plot-lab/access?documentId=${encodeURIComponent(doc.id)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Plot Lab access check failed (${res.status})`);
        return (await res.json()) as PlotLabAccessState;
      })
      .then((access) => {
        if (cancelled) return;
        setPlotLabAccess(access);
        if (!access.canUsePlotLab) setPlotLabActive(false);
      })
      .catch(() => {
        if (cancelled) return;
        setPlotLabAccess({
          canUsePlotLab: false,
          canUsePlotLabTesterTools: false,
          usePlotLabV2: false,
          reason: "error",
        });
        setPlotLabActive(false);
      });

    return () => {
      cancelled = true;
    };
  }, [doc?.id, session?.user]);
  const startAiSidebarDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = aiSidebarWidthRef.current;
    const onMove = (ev: MouseEvent) => {
      const delta = startX - ev.clientX;
      const next = Math.max(
        AI_SIDEBAR_MIN,
        Math.min(AI_SIDEBAR_MAX, startW + delta)
      );
      setAiSidebarWidth(next);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, []);

  const [labPaneRatio, setLabPaneRatio] = useState(LAB_PANE_DEFAULT);
  const labPaneRatioRef = useRef(LAB_PANE_DEFAULT);
  useEffect(() => {
    labPaneRatioRef.current = labPaneRatio;
  }, [labPaneRatio]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedRatio = Number(window.localStorage.getItem("predefinedLabPaneRatio"));
    if (savedRatio >= LAB_PANE_MIN && savedRatio <= LAB_PANE_MAX) {
      setLabPaneRatio(savedRatio);
    }
    setSourcePaneCollapsed(window.localStorage.getItem("predefinedLabSourceCollapsed") === "true");
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("predefinedLabPaneRatio", String(labPaneRatio));
  }, [labPaneRatio]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("predefinedLabSourceCollapsed", String(sourcePaneCollapsed));
  }, [sourcePaneCollapsed]);
  const startLabPaneDrag = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = e.currentTarget.parentElement;
    const bounds = container?.getBoundingClientRect();
    if (!bounds) return;
    const startX = e.clientX;
    const startRatio = labPaneRatioRef.current;
    const onMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX;
      const next = Math.max(
        LAB_PANE_MIN,
        Math.min(LAB_PANE_MAX, startRatio - delta / bounds.width)
      );
      setLabPaneRatio(next);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, []);

  const fetchTabs = useCallback(async (): Promise<TabRow[]> => {
    const res = await fetch(`/api/documents/${params.id}/tabs`, { cache: "no-store" });
    if (!res.ok) return [];
    const data: TabRow[] = await res.json();
    setTabs(data);
    return data;
  }, [params.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [docRes, tabsRes] = await Promise.all([
          fetch(`/api/documents/${params.id}`),
          fetch(`/api/documents/${params.id}/tabs`),
        ]);
        if (!docRes.ok) throw new Error("Not found");
        const docData: DocumentData = await docRes.json();
        const tabList: TabRow[] = tabsRes.ok ? await tabsRes.json() : [];
        if (cancelled) return;

        setDoc(docData);
        setTitle(docData.title);
        setTabs(tabList);

        const urlTab = searchParams.get("tab");
        let target: string | null = null;
        if (urlTab && tabList.find((t) => t.id === urlTab)) {
          target = urlTab;
        } else if (
          docData.activeTabId &&
          tabList.find((t) => t.id === docData.activeTabId)
        ) {
          target = docData.activeTabId;
        } else if (tabList[0]) {
          target = tabList[0].id;
        }

        setActiveTabId(target);
        setLoading(false);

        if (target && !urlTab) {
          const url = new URL(window.location.href);
          url.searchParams.set("tab", target);
          window.history.replaceState({}, "", url.toString());
        }

        if (target) {
          fetch(`/api/comments?documentId=${params.id}&tabId=${target}`)
            .then((r) => r.json())
            .then((comments) => {
              if (Array.isArray(comments) && comments.length > 0) {
                setCommentSidebarOpen(true);
              }
            })
            .catch(() => {});
        }
      } catch {
        if (!cancelled) router.push("/docs");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  useEffect(() => {
    fetch("/api/ai/models")
      .then((r) => r.json())
      .then((models) => {
        if (Array.isArray(models) && models.length > 0) {
          const nonThinking = models.filter((m: { thinking?: boolean }) => !m.thinking);
          setAiModels(models);
          if (nonThinking.length > 0) {
            setSelectedModelId((current) =>
              current && nonThinking.some((m: { id: string }) => m.id === current)
                ? current
                : nonThinking[0].id
            );
          }
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTabSwitch = useCallback(
    async (tabId: string, scrollToHeadingText?: string) => {
      // Same-tab click with a heading target: scroll immediately.
      if (tabId === activeTabId) {
        if (predefinedLabOpen && sourcePaneCollapsed) {
          setSourcePaneCollapsed(false);
        }
        if (scrollToHeadingText) {
          editorRef.current?.scrollToHeadingByText(scrollToHeadingText);
        }
        return;
      }

      // 1. Flush any pending debounced save for the CURRENT tab before the
      // editor unmounts. Without this, a 1-second debounced save in progress
      // when the writer clicked a new tab was thrown away.
      try {
        await editorRef.current?.flushPendingSave?.();
      } catch {
        /* logged via client-trace */
        return;
      }

      // 2. Fetch fresh content for the TARGET tab. The `tabs` state cache is
      // populated at page load and never refreshed by editing, so switching
      // back to a tab previously showed a stale snapshot — the exact mechanism
      // behind "my work disappeared when I switched tabs" and the source of
      // the yellow-banner loop.
      try {
        const res = await fetch(
          `/api/documents/${params.id}/tabs/${tabId}/content`
        );
        if (res.ok) {
          const fresh = await res.json();
          setTabs((prev) =>
            prev.map((t) =>
              t.id === tabId
                ? {
                    ...t,
                    content: fresh.content ?? null,
                    updatedAt: fresh.updatedAt ?? t.updatedAt,
                  }
                : t
            )
          );
        }
      } catch {
        /* fall back to cached content — editor will remount with whatever we have */
      }

      // 3. Swap the active tab. Editor remount now reads the freshly-fetched
      // activeTabContent derived from updated tabs state.
      setActiveTabId(tabId);
      if (tabs.find((tab) => tab.id === tabId)?.type === "ai_studio") {
        setAiSidebarOpen(false);
        setPlotLabActive(false);
        setPredefinedLabOpen(false);
        setCommentSidebarOpen(false);
        setVersionHistoryOpen(false);
        setResearchAgentOpen(false);
        setOutsidersPanelRequest(null);
        setQualityPanelRequest(null);
        setNarrativeScanOpen(false);
        setPlotScanOpen(false);
      }
      if (predefinedLabOpen && sourcePaneCollapsed) {
        setSourcePaneCollapsed(false);
      }
      // KEEP the AI sidebar open across tab switches — the writer expects
      // the assistant to follow them as they navigate. The sidebar component
      // re-scopes its state to the new (documentId, activeTabId) on its own.
      setActiveCommentId(null);
      setPendingComment(null);
      setActiveTabHeadings([]);
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tabId);
      window.history.pushState({}, "", url.toString());
      if (scrollToHeadingText) {
        setTimeout(() => {
          editorRef.current?.scrollToHeadingByText(scrollToHeadingText);
        }, 400);
      }
    },
    [activeTabId, params.id, predefinedLabOpen, sourcePaneCollapsed, tabs]
  );

  const handleTabsChange = useCallback(async () => {
    const list = await fetchTabs();
    if (activeTabId && !list.find((t) => t.id === activeTabId)) {
      if (list[0]) handleTabSwitch(list[0].id);
    }
  }, [activeTabId, fetchTabs, handleTabSwitch]);

  const handleForceTabRefresh = useCallback(async (tabId: string) => {
    try {
      const res = await fetch(`/api/documents/${params.id}/tabs/${tabId}/content`);
      if (res.ok) {
        const fresh = await res.json();
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? { ...t, content: fresh.content ?? null, updatedAt: fresh.updatedAt ?? t.updatedAt }
              : t
          )
        );
      }
    } catch { /* fall back to cached content */ }
    setEditorContentKey((k) => k + 1);
  }, [params.id]);

  const handleEditorSaved = useCallback((saved: {
    tabId: string;
    content: string;
    updatedAt: string | null;
  }) => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === saved.tabId
          ? {
              ...tab,
              content: saved.content,
              updatedAt: saved.updatedAt ?? tab.updatedAt,
            }
          : tab
      )
    );
  }, []);

  const handlePredefinedLabRefreshTabs = useCallback(async (): Promise<TabRow[]> => {
    return fetchTabs();
  }, [fetchTabs]);

  const handleOpenPredefinedLab = useCallback(async (): Promise<void> => {
    const refreshedTabs = await handlePredefinedLabRefreshTabs();
    if (refreshedTabs.length === 0) {
      throw new Error("Could not refresh tabs before opening Predefined Lab.");
    }

    if (selectedModelId === "local-sample") {
      setSelectedModelId(aiModels.find((model) => !model.thinking)?.id ?? "");
    }
    setPredefinedLabMounted(true);
    setPredefinedLabOpen(true);
    setPlotLabActive(false);
    setAiSidebarOpen(false);
    setCommentSidebarOpen(false);
    setVersionHistoryOpen(false);
    setResearchAgentOpen(false);
    setOutsidersPanelRequest(null);
    setQualityPanelRequest(null);
    setNarrativeScanOpen(false);
    setPlotScanOpen(false);
  }, [aiModels, handlePredefinedLabRefreshTabs, selectedModelId]);

  const handlePredefinedLabPrepareRunSource = useCallback(async (): Promise<TabRow[]> => {
    await editorRef.current?.flushPendingSave?.();
    const refreshedTabs = await fetchTabs();
    if (refreshedTabs.length === 0) {
      throw new Error("Could not load the latest saved plot.");
    }
    return refreshedTabs;
  }, [fetchTabs]);

  const handlePredefinedBulkStateChange = useCallback((run: PredefinedBulkRunSummary | null) => {
    setPredefinedBulkRun(run);
  }, []);

  const handleReviewPredefinedEpisodes = useCallback(() => {
    const target = tabs.find((tab) => tab.type === "predefined_episodes");
    if (!target) return;
    setPredefinedBulkRun(null);
    setPredefinedLabOpen(false);
    void handleTabSwitch(target.id);
  }, [handleTabSwitch, tabs]);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/documents/${params.id}/predefined-bulk-runs`, { cache: "no-store" })
      .then(async (response) => response.ok ? response.json() : null)
      .then((body: { run?: PredefinedBulkRunSummary | null } | null) => {
        if (cancelled) return;
        const run = body?.run ?? null;
        if (run && ["pending", "running", "paused"].includes(run.status)) setPredefinedBulkRun(run);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [params.id]);

  const handleAIJobApplied = useCallback(
    async (landedTabId: string) => {
      const list = await fetchTabs();
      const landed = list.find((t) => t.id === landedTabId);
      if (landed) {
        setTabs(list);
        if (landedTabId !== activeTabId) {
          setActiveTabId(landedTabId);
          const url = new URL(window.location.href);
          url.searchParams.set("tab", landedTabId);
          window.history.pushState({}, "", url.toString());
        }
      }
      await handleForceTabRefresh(landedTabId);
    },
    [activeTabId, fetchTabs, handleForceTabRefresh]
  );

  const handleTitleChange = useCallback(
    (newTitle: string) => {
      setTitle(newTitle);
      if (titleSaveTimeout) clearTimeout(titleSaveTimeout);
      const timeout = setTimeout(async () => {
        await fetch(`/api/documents/${params.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: newTitle }),
        });
      }, 1000);
      setTitleSaveTimeout(timeout);
    },
    [params.id, titleSaveTimeout]
  );

  // Route AI output to its origin tab. Same-tab uses the live editor
  // (picks up unsaved edits); cross-tab uses the tab-content PUT endpoint
  // (durable, version-snapshotted). Falls back to workbook if origin tab
  // was deleted; returns reason="target_tab_missing" if no workbook either.
  // Caller is ResearchAgentPanel; AI job apply now goes through /api/ai/jobs/:id/apply.
  const applyToTab = useCallback(
    async (
      originTabId: string,
      taggedContent: string,
      mode: "replace" | "append",
      opts?: { label?: string }
    ): Promise<ApplyToTabResult> => {
      let target = tabs.find((t) => t.id === originTabId);
      let fellBack = false;
      if (!target) {
        target = tabs.find((t) => t.type === "workbook");
        fellBack = true;
      }
      if (!target) {
        return { ok: false, reason: "target_tab_missing", fellBack };
      }
      const targetTabId = target.id;

      // Workbook append → create a new "Page N" tab so each AI output gets
      // its own named page rather than accumulating inside the workbook body.
      if (mode === "append" && target.type === "workbook") {
        const nextN = tabs.filter((t) => t.type === "custom").length + 1;
        const timestamp = new Date().toLocaleString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
        const note = `[P] ${opts?.label ?? "AI Output"} · ${timestamp}`;
        const fullContent = `${note}\n\n${taggedContent.trim()}`;

        const createRes = await fetch(`/api/documents/${params.id}/tabs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: `Page ${nextN}` }),
        });
        if (!createRes.ok) {
          return {
            ok: false,
            reason: `create_tab_failed_${createRes.status}`,
            landedTabId: targetTabId,
            fellBack,
          };
        }
        const newTabRow = await createRes.json();
        const newTabId: string = newTabRow.id;

        const tiptapDoc = taggedTextToTiptapDoc(fullContent);
        const jsonString = JSON.stringify(tiptapDoc);
        const putRes = await fetch(
          `/api/documents/${params.id}/tabs/${newTabId}/content`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              content: jsonString,
              forceVersion: true,
              versionReason: "ai_apply",
            }),
          }
        );
        if (!putRes.ok) {
          return {
            ok: false,
            reason: `put_page_failed_${putRes.status}`,
            landedTabId: newTabId,
            fellBack,
          };
        }

        setTabs((prev) => [
          ...prev,
          { ...newTabRow, content: jsonString, isProtected: false, updatedAt: new Date() },
        ]);
        setActiveTabId(newTabId);
        const url = new URL(window.location.href);
        url.searchParams.set("tab", newTabId);
        window.history.pushState({}, "", url.toString());
        return { ok: true, landedTabId: newTabId, fellBack };
      }

      // Same tab as the active editor: write through editorRef so the
      // user sees the change immediately and any unsaved live edits in
      // the active editor are merged correctly for append mode.
      if (targetTabId === activeTabId) {
        let content = taggedContent;
        if (mode === "append") {
          const liveJson =
            editorRef.current?.getContentJSON() ?? target.content ?? null;
          const liveTagged = tiptapJsonToTagged(liveJson);
          content = liveTagged.trim()
            ? `${liveTagged.trim()}\n\n${taggedContent.trim()}`
            : taggedContent.trim();
        }
        editorRef.current?.setFullContent(content);
        return { ok: true, landedTabId: targetTabId, fellBack };
      }

      // Cross-tab: build merged tagged text, parse to Tiptap JSON, PUT.
      let outgoing = taggedContent;
      if (mode === "append") {
        const existingTagged = tiptapJsonToTagged(target.content ?? null);
        outgoing = existingTagged.trim()
          ? `${existingTagged.trim()}\n\n${taggedContent.trim()}`
          : taggedContent.trim();
      }
      const doc = taggedTextToTiptapDoc(outgoing);
      const jsonString = JSON.stringify(doc);
      const res = await fetch(
        `/api/documents/${params.id}/tabs/${targetTabId}/content`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: jsonString,
            forceVersion: true,
            versionReason: "ai_apply",
          }),
        }
      );
      if (!res.ok) {
        return {
          ok: false,
          reason: `put_failed_${res.status}`,
          landedTabId: targetTabId,
          fellBack,
        };
      }
      setTabs((prev) =>
        prev.map((t) =>
          t.id === targetTabId
            ? { ...t, content: jsonString, updatedAt: new Date() }
            : t
        )
      );
      return { ok: true, landedTabId: targetTabId, fellBack };
    },
    [tabs, activeTabId, params.id]
  );

  const handleAddComment = useCallback(
    (commentMarkId: string, quotedText: string, from: number, to: number) => {
      console.log("[save-trace]", {
        event: "client.comment.addStart",
        documentId: params.id,
        tabId: activeTabId,
        commentMarkId,
        quotedTextLen: quotedText.length,
        selectionFrom: from,
        selectionTo: to,
      });
      setPendingComment({ markId: commentMarkId, quotedText, from, to });
      setCommentSidebarOpen(true);
      setAiSidebarOpen(false);
    },
    [params.id, activeTabId]
  );

  const handleActiveCommentChange = useCallback(
    (commentMarkId: string | null) => {
      setActiveCommentId(commentMarkId);
      if (commentMarkId && editorRef.current) {
        editorRef.current.scrollToComment(commentMarkId);
      }
    },
    []
  );

  const handleCommentMarkClick = useCallback(
    (commentMarkId: string) => {
      setCommentSidebarOpen(true);
      setAiSidebarOpen(false);
      setVersionHistoryOpen(false);
      setActiveCommentId(commentMarkId);
    },
    []
  );

  const loadFirstPassReport = useCallback(async (exportId?: string) => {
    if (!isAdmin) return;
    setFirstPassReportLoading(true);
    setFirstPassReportError(null);
    try {
      const query = exportId ? `?exportId=${encodeURIComponent(exportId)}` : "";
      const response = await fetch(`/api/documents/${params.id}/first-pass-report${query}`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Report failed");
      setFirstPassReport(data as FirstPassReport);
    } catch (error) {
      setFirstPassReportError(error instanceof Error ? error.message : "Report failed");
    } finally {
      setFirstPassReportLoading(false);
    }
  }, [isAdmin, params.id]);

  const handleCreateHandoffExport = useCallback(async () => {
    const from = Number(exportFromEpisode);
    const to = Number(exportToEpisode);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < 1) {
      setExportError("Choose a valid episode range.");
      return;
    }
    if (from > to) {
      setExportError("Start episode must be before end episode.");
      return;
    }

    const episodeRange = { from, to };
    setExportLoading(true);
    setExportError(null);
    setCopyStatus("idle");
    try {
      await editorRef.current?.flushPendingSave?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Save failed before export.";
      clientTrace("export.client.flush_failed", {
        docId: params.id,
        mode: "flush_before_export",
        episodeRange,
        message,
      });
      setHandoffExport(null);
      setExportError("Save failed before export. Please retry.");
      setExportLoading(false);
      return;
    }
    clientTrace("export.client.click", {
      docId: params.id,
      mode: "flush_before_export",
      episodeRange,
    });
    try {
      const res = await fetch(`/api/documents/${params.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ episodeRange }),
      });
      const data = await res.json().catch(() => null);
      clientTrace("export.client.response", {
        docId: params.id,
        mode: "flush_before_export",
        episodeRange,
        ok: res.ok,
        status: res.status,
        exportId: data?.exportId ?? null,
        preview: data?.preview ?? null,
      });
      if (!res.ok) {
        throw new Error(data?.error || "Export failed");
      }
      setHandoffExport(data as HandoffExportResult);
      setFirstPassReport(null);
      if (isAdmin) void loadFirstPassReport(data.exportId);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Export failed";
      clientTrace("export.client.fail", {
        docId: params.id,
        mode: "flush_before_export",
        episodeRange,
        message,
      });
      setHandoffExport(null);
      setExportError(message);
    } finally {
      setExportLoading(false);
    }
  }, [exportFromEpisode, exportToEpisode, isAdmin, loadFirstPassReport, params.id]);

  const handleCopyExportUrl = useCallback(async () => {
    if (!handoffExport?.exportUrl) return;
    try {
      await navigator.clipboard.writeText(handoffExport.exportUrl);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }, [handoffExport?.exportUrl]);

  const exportEpisodeOptions = useMemo(() => {
    const episodesTab = tabs.find((tab) => tab.type === "predefined_episodes");
    return getExportEpisodeOptions(episodesTab?.content ?? null);
  }, [tabs]);

  const emptyExportEntityTabs = useMemo(() => ([
    { type: "characters", label: "Characters", kind: "character" as const },
    { type: "locations", label: "Locations", kind: "location" as const },
  ]).flatMap((entry) => {
    const tab = tabs.find((candidate) => candidate.type === entry.type);
    return !tab || getStructuredEntityCount(tab.content, entry.kind) === 0
      ? [{ ...entry, tabId: tab?.id ?? null }]
      : [];
  }), [tabs]);

  const loadExportOwnership = useCallback(async () => {
    try {
      const response = await fetch(`/api/documents/${params.id}/export`, { cache: "no-store" });
      const data = await response.json().catch(() => null) as {
        handedOffEpisodes?: Array<{ episodeNumber?: unknown }>;
        exportBatches?: ExportHistoryBatch[];
        error?: string;
      } | null;
      if (!response.ok) throw new Error(data?.error || "Could not load export history.");
      const handedOff = (data?.handedOffEpisodes ?? [])
        .map((item) => Number(item.episodeNumber))
        .filter((value) => Number.isInteger(value) && value > 0)
        .sort((left, right) => left - right);
      setHandedOffEpisodeNumbers(handedOff);
      setExportBatches(Array.isArray(data?.exportBatches) ? data.exportBatches : []);
      const handedOffSet = new Set(handedOff);
      const newEpisodes = exportEpisodeOptions.filter((option) => !handedOffSet.has(option.episodeNumber));
      if (newEpisodes.length) {
        setExportFromEpisode(String(newEpisodes[0].episodeNumber));
        setExportToEpisode(String(newEpisodes[newEpisodes.length - 1].episodeNumber));
      } else {
        setExportFromEpisode("");
        setExportToEpisode("");
      }
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : "Could not load export history.");
    }
  }, [exportEpisodeOptions, params.id]);

  const checkExportImportStatus = useCallback(async (batch: ExportHistoryBatch) => {
    const episode = batch.episodes.find((item) => item.state !== "released");
    if (!episode) return;
    setReleaseMessage(null);
    try {
      const response = await fetch(
        `/api/documents/${params.id}/export/${encodeURIComponent(batch.exportId)}/import-status?writerSectionUid=${encodeURIComponent(episode.writerSectionUid)}`,
        { cache: "no-store" }
      );
      const data = await response.json().catch(() => null) as { status?: "imported" | "pending" | "not_imported"; error?: string } | null;
      if (!response.ok || !data?.status) throw new Error(data?.error || "Could not verify Comic Dash import status.");
      setImportStatusByBatch((current) => ({ ...current, [batch.exportId]: data.status! }));
      if (data.status === "imported") void loadExportOwnership();
    } catch (cause) {
      setImportStatusByBatch((current) => ({ ...current, [batch.exportId]: "unknown" }));
      setReleaseMessage(cause instanceof Error ? cause.message : "Could not verify Comic Dash import status.");
    }
  }, [loadExportOwnership, params.id]);

  const releaseExportEpisode = useCallback(async (batch: ExportHistoryBatch, episode: ExportHistoryEpisode) => {
    if (!releaseConfirmations[episode.writerSectionUid]) return;
    setReleaseBusyUid(episode.writerSectionUid);
    setReleaseMessage(null);
    try {
      const response = await fetch(`/api/documents/${params.id}/export/${encodeURIComponent(batch.exportId)}/release`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ writerSectionUid: episode.writerSectionUid, confirmedNoExternalImport: true }),
      });
      const data = await response.json().catch(() => null) as { error?: string; status?: "imported" | "pending" } | null;
      if (!response.ok) throw new Error(data?.error || "Episode could not be released.");
      setReleaseMessage(`Episode ${episode.episodeNumber} was released back to Writer.`);
      setReleaseConfirmations((current) => ({ ...current, [episode.writerSectionUid]: false }));
      setImportStatusByBatch((current) => ({ ...current, [batch.exportId]: "not_imported" }));
      await loadExportOwnership();
    } catch (cause) {
      setReleaseMessage(cause instanceof Error ? cause.message : "Episode could not be released.");
    } finally {
      setReleaseBusyUid(null);
    }
  }, [loadExportOwnership, params.id, releaseConfirmations]);

  useEffect(() => {
    if (exportEpisodeOptions.length === 0) return;
    setExportFromEpisode((current) => current || String(exportEpisodeOptions[0].episodeNumber));
    setExportToEpisode((current) =>
      current || String(exportEpisodeOptions[exportEpisodeOptions.length - 1].episodeNumber)
    );
  }, [exportEpisodeOptions]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (!doc || !activeTabId) return null;

  const activeTabContent = activeTab?.content ?? null;
  const bulkRunActive = predefinedBulkRun != null && ["pending", "running", "paused"].includes(predefinedBulkRun.status);
  const bulkSourceLocked = bulkRunActive && (activeTab?.type === "microdrama_plots" || activeTab?.type === "predefined_episodes");
  const predefinedLabActive = predefinedLabOpen && predefinedLabMounted;
  const sourcePaneHidden = predefinedLabActive && sourcePaneCollapsed;
  const labPaneWidth = sourcePaneHidden ? "calc(100% - 0px)" : `${Math.round(labPaneRatio * 1000) / 10}%`;
  const sourcePaneWidth = `${Math.round((1 - labPaneRatio) * 1000) / 10}%`;
  const sourceLabel =
    activeTab?.type === "microdrama_plots"
      ? "Microdrama Plots"
      : activeTab?.type === "predefined_episodes"
        ? "Predefined Episodes"
        : activeTab?.title ?? "Document Tab";
  const canExport = doc.isOwner || isAdmin;
  const exportFromNumber = Number(exportFromEpisode);
  const exportToNumber = Number(exportToEpisode);
  const exportRangeReady =
    Number.isInteger(exportFromNumber) &&
    Number.isInteger(exportToNumber) &&
    exportFromNumber >= 1 &&
    exportToNumber >= 1 &&
    exportFromNumber <= exportToNumber;
  const selectedRangeLabel = exportRangeReady
    ? `Episodes ${exportFromNumber}-${exportToNumber}`
    : "Selected episodes";

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center justify-between border-b border-border bg-card px-4 py-2">
        <div className="flex items-center gap-3">
          <button
            onClick={async () => {
              try {
                await editorRef.current?.flushPendingSave?.();
              } catch {
                return;
              }
              router.push("/docs");
            }}
            className="text-sm text-muted-foreground hover:text-foreground"
          >
            &larr; Back
          </button>
          <div className="flex min-w-0 items-center gap-2">
            {doc.isOwner ? (
              <input
                type="text"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                aria-label="Document title"
                style={{
                  width: `${Math.min(Math.max(title.length + 1, 8), 48)}ch`,
                  maxWidth: "40vw",
                }}
                className="min-w-0 border-0 bg-transparent text-lg font-semibold focus:outline-none focus:ring-0"
                placeholder="Untitled"
              />
            ) : (
              <h1 className="truncate text-lg font-semibold">{title}</h1>
            )}
            <OrientationBadge orientation={doc.orientation} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {doc.isOwner && (
            <SmartMicNotes
              documentId={doc.id}
            />
          )}
          {doc.isOwner && aiModels.length > 0 && (
            <>
              <select
                value={selectedModelId}
                onChange={(e) => setSelectedModelId(e.target.value)}
                className="rounded-lg border border-border bg-muted px-2 py-1.5 text-xs text-foreground focus:border-indigo-300 focus:outline-none"
              >
                {aiModels
                  .filter((m) => !m.thinking)
                  .map((m) => (
                    <option key={`${m.provider}-${m.id}`} value={m.id}>
                      {m.label}
                    </option>
                  ))}
              </select>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={thinkingEnabled}
                  onChange={(e) => setThinkingEnabled(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-border text-indigo-600 focus:ring-indigo-500"
                />
                Thinking
              </label>
              <div className="mx-1 h-5 w-px bg-border" />
            </>
          )}
          <button
            type="button"
            onClick={() => router.push("/studio")}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            Global Studio
          </button>
          <ThemeToggle />
          {doc.isOwner && (
            <>
              <button
                onClick={() => {
                  setVersionHistoryOpen(!versionHistoryOpen);
                  if (!versionHistoryOpen) {
                    setAiSidebarOpen(false);
                    setCommentSidebarOpen(false);
                    setPredefinedLabOpen(false);
                  }
                }}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  versionHistoryOpen
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted"
                }`}
              >
                History
              </button>
              {activeTab?.type !== "ai_studio" && <button
                disabled={predefinedLabOpen}
                onClick={() => {
                  if (predefinedLabOpen) return;
                  const nextOpen = !aiSidebarOpen;
                  setAiSidebarOpen(nextOpen);
                  setPlotLabActive(false);
                  if (!aiSidebarOpen) {
                    setCommentSidebarOpen(false);
                    setVersionHistoryOpen(false);
                    setPredefinedLabOpen(false);
                  }
                }}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  predefinedLabOpen
                    ? "cursor-not-allowed text-muted-foreground opacity-45"
                    : aiSidebarOpen && !plotLabActive
                    ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300"
                    : "text-muted-foreground hover:bg-muted"
                }`}
              >
                AI Chat
              </button>}
            </>
          )}
          {doc.isOwner && (
            <details className="relative">
              <summary
                className={`cursor-pointer list-none rounded-lg px-3 py-1.5 text-sm font-medium transition-colors marker:hidden ${
                  predefinedLabOpen
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted"
                }`}
              >
                Labs
              </summary>
              <div className="absolute right-0 z-30 mt-2 w-44 rounded-md border border-border bg-card p-1 shadow-lg">
                <button
                  type="button"
                  onClick={async (event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    const nextOpen = !predefinedLabOpen;
                    if (nextOpen) {
                      try {
                        await handleOpenPredefinedLab();
                      } catch {
                        // Keep the current workspace visible if the lab cannot initialize.
                      }
                      return;
                    }
                    setPredefinedLabOpen(false);
                    setPlotLabActive(false);
                    setAiSidebarOpen(false);
                    setCommentSidebarOpen(false);
                    setVersionHistoryOpen(false);
                    setResearchAgentOpen(false);
                    setOutsidersPanelRequest(null);
                    setQualityPanelRequest(null);
                    setNarrativeScanOpen(false);
                    setPlotScanOpen(false);
                  }}
                  className={`w-full rounded px-3 py-2 text-left text-sm transition-colors ${
                    predefinedLabOpen
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : "hover:bg-muted"
                  }`}
                >
                  Predefined
                </button>
                <Link
                  href="/pitch-lab"
                  className="block w-full rounded px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
                >
                  Pitch Lab
                </Link>
                {plotLabAccess.canUsePlotLab && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.currentTarget.closest("details")?.removeAttribute("open");
                      setPlotLabActive(true);
                      setAiSidebarOpen(true);
                      setPredefinedLabOpen(false);
                      setCommentSidebarOpen(false);
                      setVersionHistoryOpen(false);
                      setResearchAgentOpen(false);
                      setOutsidersPanelRequest(null);
                      setQualityPanelRequest(null);
                      setNarrativeScanOpen(false);
                      setPlotScanOpen(false);
                    }}
                    className={`w-full rounded px-3 py-2 text-left text-sm transition-colors ${
                      aiSidebarOpen && plotLabActive
                        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300"
                        : "hover:bg-muted"
                    }`}
                  >
                    Plot Lab
                  </button>
                )}
              </div>
            </details>
          )}
          {doc.isOwner && predefinedBulkRun && (bulkRunActive || predefinedBulkRun.status === "completed" || predefinedBulkRun.status === "approved") && (
            <button
              type="button"
              onClick={() => void handleOpenPredefinedLab()}
              className={`inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                predefinedBulkRun.status === "paused"
                  ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
                  : predefinedBulkRun.status === "completed" || predefinedBulkRun.status === "approved"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
                    : "border-cyan-200 bg-cyan-50 text-cyan-800 hover:bg-cyan-100 dark:border-cyan-900 dark:bg-cyan-950/30 dark:text-cyan-200"
              }`}
            >
              {predefinedBulkRun.status === "paused"
                ? `Bulk paused · Ep ${predefinedBulkRun.currentEpisode ?? "—"}`
                : predefinedBulkRun.status === "approved"
                  ? `${predefinedBulkRun.completedItems} episodes moved`
                  : predefinedBulkRun.status === "completed"
                    ? `${predefinedBulkRun.completedItems} episodes ${predefinedBulkRun.workflowVersion >= 2 ? "staged" : "saved"}`
                  : `Bulk ${predefinedBulkRun.completedItems + predefinedBulkRun.skippedItems}/${predefinedBulkRun.totalItems}`}
            </button>
          )}
          {canExport && (
            <button
              onClick={() => {
                setExportModalOpen(true);
                setExportError(null);
                setHandoffExport(null);
                setCopyStatus("idle");
                void loadExportOwnership();
              }}
              disabled={exportLoading}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                exportModalOpen
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted"
              }`}
            >
              Export
            </button>
          )}
          {doc.isOwner && <ComicDashSyncLauncher documentId={params.id} />}
          {isAdmin && activeTab?.type === "predefined_episodes" && (
            <TextToSpeechButton
              cancelKey={activeTabId}
              getContentJSON={() => editorRef.current?.getContentJSON() ?? activeTab.content}
            />
          )}
          {isAdmin && <details className={`relative ${predefinedLabOpen ? "pointer-events-none opacity-45" : ""}`}>
            <summary className="cursor-pointer list-none rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors marker:hidden hover:bg-muted">
              Admin
            </summary>
            <div className="absolute right-0 z-30 mt-2 w-52 rounded-md border border-border bg-card p-1 shadow-lg">
              {activeTab?.type === "workbook" && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    setResearchAgentOpen((open) => !open);
                    setPredefinedLabOpen(false);
                  }}
                  className={`w-full rounded px-3 py-2 text-left text-sm transition-colors ${
                    researchAgentOpen
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : "hover:bg-muted"
                  }`}
                >
                  Research Agent
                </button>
              )}
              {activeTab?.type === "predefined_episodes" && (
                <button
                  type="button"
                  onClick={(event) => {
                    if (!confirmLandscapeCompatibility(doc.orientation, "Outsiders View")) return;
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    setOutsidersModalOpen(true);
                  }}
                  className="w-full rounded px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
                >
                  Outsiders View
                </button>
              )}
              {isAdmin && activeTab?.type === "predefined_episodes" && (
                <>
                  <button
                    type="button"
                    onClick={(event) => {
                      if (!confirmLandscapeCompatibility(doc.orientation, "Quality Agent")) return;
                      event.currentTarget.closest("details")?.removeAttribute("open");
                      setQualityModalOpen(true);
                    }}
                    className="w-full rounded px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
                  >
                    Quality Agent
                  </button>
                  <button
                    type="button"
                    onClick={(event) => {
                      if (
                        !narrativeScanOpen &&
                        !confirmLandscapeCompatibility(doc.orientation, "Story Scan")
                      ) return;
                      event.currentTarget.closest("details")?.removeAttribute("open");
                      setNarrativeScanOpen((open) => !open);
                    }}
                    className={`w-full rounded px-3 py-2 text-left text-sm transition-colors ${
                      narrativeScanOpen
                        ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                        : "hover:bg-muted"
                    }`}
                  >
                    Story Scan
                  </button>
                </>
              )}
              {isAdmin && activeTab?.type === "microdrama_plots" && (
                <button
                  type="button"
                  onClick={(event) => {
                    if (
                      !plotScanOpen &&
                      !confirmLandscapeCompatibility(doc.orientation, "Plot Scan")
                    ) return;
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    setPlotScanOpen((open) => !open);
                  }}
                  className={`w-full rounded px-3 py-2 text-left text-sm transition-colors ${
                    plotScanOpen
                      ? "bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300"
                      : "hover:bg-muted"
                  }`}
                >
                  Plot Scan
                </button>
              )}
              {!(doc?.isOwner && activeTab?.type === "workbook") &&
                activeTab?.type !== "predefined_episodes" &&
                !(isAdmin && activeTab?.type === "microdrama_plots") && (
                  <div className="border-t border-border px-3 py-2 text-sm text-muted-foreground">
                    No tab tools here
                  </div>
                )}
            </div>
          </details>}
          {session?.user?.name && (
            <div className="ml-2 flex items-center gap-2">
              {session.user.image && (
                <img
                  src={session.user.image}
                  alt=""
                  className="h-7 w-7 rounded-full"
                />
              )}
              <span className="text-sm text-muted-foreground">
                {session.user.name}
              </span>
            </div>
          )}
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <TabRail
          documentId={doc.id}
          tabs={tabs}
          activeTabId={activeTabId}
          activeTabHeadings={activeTabHeadings}
          isOwner={doc.isOwner}
          onSwitch={handleTabSwitch}
          onTabsChange={handleTabsChange}
          onFlushSave={async () => {
            await editorRef.current?.flushPendingSave?.();
          }}
          onForceTabRefresh={handleForceTabRefresh}
        />

        {!sourcePaneHidden && (
          <div
            className={
              predefinedLabActive
                ? "source-pane-shell flex min-w-[420px] flex-col overflow-hidden border-r border-border bg-background"
                : "contents"
            }
            style={predefinedLabActive ? { width: sourcePaneWidth } : undefined}
          >
            {predefinedLabActive && (
              <div className="pane-tab-header flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-foreground">
                    {sourceLabel}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSourcePaneCollapsed(true)}
                  aria-label="Collapse tab pane"
                  title="Collapse tab pane"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className={activeTab?.type === "ai_studio" ? "contents" : "hidden"}>
              <AIStudioWorkspace
                documentId={doc.id}
                tabs={tabs}
                modelId={selectedModelId}
                thinking={thinkingEnabled}
                models={aiModels}
                onSetModel={setSelectedModelId}
                onDetached={() => {
                  const fallback = lastNonStudioTabIdRef.current
                    ?? tabs.find((tab) => tab.type !== "ai_studio")?.id;
                  if (fallback) void handleTabSwitch(fallback);
                }}
              />
            </div>
            {activeTab?.type !== "ai_studio" && (
              <>
                {bulkSourceLocked && (
                  <div role="status" className="border-b border-cyan-200 bg-cyan-50 px-4 py-2 text-sm text-cyan-900 dark:border-cyan-900 dark:bg-cyan-950/30 dark:text-cyan-100">
                    Bulk Generate is using this tab. Editing is paused until the run finishes or stops.
                  </div>
                )}
                <Editor
                  key={`${activeTabId}-${editorContentKey}-${bulkSourceLocked ? "locked" : "editable"}`}
                  ref={editorRef}
                  documentId={doc.id}
                  tabId={activeTabId}
                  tabType={activeTab?.type}
                  initialContent={activeTabContent}
                  initialUpdatedAt={activeTab?.updatedAt ? new Date(activeTab.updatedAt).toISOString() : null}
                  isOwner={doc.isOwner && !bulkSourceLocked}
                  activeCommentId={predefinedLabActive ? null : activeCommentId}
                  onAddComment={predefinedLabActive ? undefined : handleAddComment}
                  onCommentMarkClick={predefinedLabActive ? undefined : handleCommentMarkClick}
                  onHeadingsChange={setActiveTabHeadings}
                  onCommentMarkPositions={setCommentMarkPositions}
                  onSaved={handleEditorSaved}
                />
              </>
            )}
          </div>
        )}

        {predefinedLabMounted && (
          <div
            className={
              predefinedLabOpen
                ? "lab-pane-shell relative flex min-w-[440px] shrink-0 bg-background"
                : "hidden"
            }
            style={predefinedLabOpen ? { width: labPaneWidth } : undefined}
          >
            {!sourcePaneHidden && (
              <div
                onMouseDown={startLabPaneDrag}
                onDoubleClick={() => setLabPaneRatio(LAB_PANE_DEFAULT)}
                title="Drag to resize. Double-click to reset."
                className="lab-pane-divider absolute left-0 top-0 bottom-0 z-20 w-3 -translate-x-1.5 cursor-col-resize"
              />
            )}
            {sourcePaneHidden && (
              <button
                type="button"
                onClick={() => setSourcePaneCollapsed(false)}
                aria-label="Expand tab pane"
                title="Expand tab pane"
                className="absolute left-0 top-1/2 z-20 inline-flex h-12 w-7 -translate-y-1/2 items-center justify-center rounded-r-md border border-l-0 border-border bg-card text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <PredefinedLabStageWorkspace
              documentId={doc.id}
              orientation={doc.orientation}
              tabs={tabs}
              modelId={selectedModelId}
              thinking={thinkingEnabled}
              onRefreshTabs={handlePredefinedLabRefreshTabs}
              onPrepareRunSource={handlePredefinedLabPrepareRunSource}
              initialBulkRunSummary={predefinedBulkRun}
              onBulkRunStateChange={handlePredefinedBulkStateChange}
              onReviewPredefinedEpisodes={handleReviewPredefinedEpisodes}
            />
          </div>
        )}

        {!predefinedLabOpen && aiSidebarOpen && plotLabActive && plotLabAccess.canUsePlotLab && activeTab && (
          plotLabAccess.usePlotLabV2 ? (
            <PlotLabV2Workspace
              documentId={doc.id}
              orientation={doc.orientation}
              onFlushPendingSave={async () => {
                await editorRef.current?.flushPendingSave?.();
              }}
              onClose={() => {
                setAiSidebarOpen(false);
                setPlotLabActive(false);
              }}
            />
          ) : (
            <PlotLabWorkspace
              documentId={doc.id}
              tabs={tabs}
              activeTab={activeTab}
              editorRef={editorRef}
              modelId={selectedModelId}
              thinking={thinkingEnabled}
              isAdmin={isAdmin}
              canUseTesterTools={plotLabAccess.canUsePlotLabTesterTools}
              onFlushPendingSave={async () => {
                await editorRef.current?.flushPendingSave?.();
              }}
              onTabsChange={handleTabsChange}
              onOpenTab={handleTabSwitch}
              onClose={() => {
                setAiSidebarOpen(false);
                setPlotLabActive(false);
              }}
            />
          )
        )}

        {commentSidebarOpen && !predefinedLabOpen && !plotLabActive && (
          <div className="w-80 border-l border-border bg-muted">
            <CommentSidebar
              documentId={doc.id}
              tabId={activeTabId}
              activeCommentId={activeCommentId}
              onActiveCommentChange={handleActiveCommentChange}
              pendingComment={pendingComment}
              onPendingCommentDone={() => setPendingComment(null)}
              onApplyCommentMark={(commentMarkId) => {
                if (pendingComment) {
                  editorRef.current?.applyCommentMark(
                    commentMarkId,
                    pendingComment.from,
                    pendingComment.to
                  );
                }
              }}
              onRemoveCommentMark={(commentMarkId) => {
                editorRef.current?.removeCommentMark(commentMarkId);
              }}
              onCountChange={setOpenCommentCount}
              h3Headings={activeTabHeadings.filter((h) => h.level === 3)}
              commentMarkPositions={commentMarkPositions}
              showSectionFilter={
                activeTab?.type === "predefined_episodes" &&
                (doc.isOwner || isAdmin)
              }
            />
          </div>
        )}
        {aiSidebarOpen && !plotLabActive && activeTab && activeTab.type !== "ai_studio" && (
          <div
            className="relative shrink-0 border-l border-border bg-muted"
            style={{ width: aiSidebarWidth }}
          >
            <div
              onMouseDown={startAiSidebarDrag}
              title="Drag to resize"
              className="absolute left-0 top-0 bottom-0 z-10 w-1 cursor-col-resize hover:bg-indigo-200/60 active:bg-indigo-300/70"
            />
            <AIChatSidebar
              documentId={doc.id}
              tabs={tabs}
              activeTab={activeTab}
              editorRef={editorRef}
              editorIsEmpty={editorRef.current?.isEmpty() ?? !activeTabContent}
              modelId={selectedModelId}
              thinking={thinkingEnabled}
              isAdmin={isAdmin}
              plotLabActive={plotLabActive}
              canUsePlotLab={plotLabAccess.canUsePlotLab}
              aiJob={aiJob}
              onAIJobApplied={handleAIJobApplied}
              onOpenPredefinedLab={handleOpenPredefinedLab}
              onFlushPendingSave={async () => {
                await editorRef.current?.flushPendingSave?.();
              }}
              onPlotLabActiveChange={(next) => {
                setPlotLabActive(Boolean(next && plotLabAccess.canUsePlotLab));
              }}
              onSetTitle={(newTitle) => {
                setTitle(newTitle);
                fetch(`/api/documents/${params.id}`, {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ title: newTitle }),
                });
              }}
              onClose={() => {
                setAiSidebarOpen(false);
              }}
            />
          </div>
        )}
        {versionHistoryOpen && (
          <div className="w-80 border-l border-border bg-muted">
            <VersionHistory
              documentId={doc.id}
              tabId={activeTabId}
              tabTitle={activeTab?.title ?? null}
              onRevert={() => {
                setVersionHistoryOpen(false);
                window.location.reload();
              }}
              onClose={() => setVersionHistoryOpen(false)}
            />
          </div>
        )}
        {researchAgentOpen && (
          <div className="w-96 border-l border-border bg-muted">
            <ResearchAgentPanel
              documentId={doc.id}
              tabs={tabs}
              onApplyToTab={applyToTab}
              onClose={() => {
                setResearchAgentOpen(false);
              }}
            />
          </div>
        )}
        {outsidersPanelRequest && (
          <div className="w-96 border-l border-border bg-muted">
            <OutsidersPerspectivePanel
              documentId={doc.id}
              episodeTabId={outsidersPanelRequest.episodeTabId}
              episodeIndex={outsidersPanelRequest.episodeIndex}
              episodeLabel={outsidersPanelRequest.episodeLabel}
              onClose={() => setOutsidersPanelRequest(null)}
            />
          </div>
        )}
        {narrativeScanOpen && activeTabId && (
          <div className="w-96 border-l border-border bg-muted">
            <NarrativeScanPanel
              documentId={doc.id}
              episodeTabId={activeTabId}
              onClose={() => setNarrativeScanOpen(false)}
            />
          </div>
        )}
        {plotScanOpen && (
          <div className="w-96 border-l border-border bg-muted">
            <PlotScanPanel
              documentId={doc.id}
              onClose={() => setPlotScanOpen(false)}
            />
          </div>
        )}
        {qualityPanelRequest && (
          <div className="w-96 border-l border-border bg-muted">
            <QualityAgentPanel
              documentId={doc.id}
              episodeTabId={qualityPanelRequest.episodeTabId}
              episodeLabel={qualityPanelRequest.episodeLabel}
              episodeIndex={qualityPanelRequest.episodeIndex}
              onClose={() => setQualityPanelRequest(null)}
            />
          </div>
        )}
      </div>

      {outsidersModalOpen && activeTabId && (
        <OutsidersPerspectiveModal
          tabs={tabs}
          currentTabId={activeTabId}
          onConfirm={(episodeTabId, episodeLabel, episodeIndex) => {
            setOutsidersModalOpen(false);
            setOutsidersPanelRequest({ episodeTabId, episodeLabel, episodeIndex });
          }}
          onCancel={() => setOutsidersModalOpen(false)}
        />
      )}
      {qualityModalOpen && activeTabId && (
        <QualityAgentModal
          tabs={tabs}
          currentTabId={activeTabId}
          onConfirm={(episodeTabId, episodeLabel, episodeIndex) => {
            setQualityModalOpen(false);
            setQualityPanelRequest({ episodeTabId, episodeLabel, episodeIndex });
          }}
          onCancel={() => setQualityModalOpen(false)}
        />
      )}
      {exportModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 py-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-dialog-title"
        >
          <div ref={exportDialogRef} className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-card p-5 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 id="export-dialog-title" className="text-base font-semibold text-foreground">
                  Export
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Share this link with Comics Dash to import the last saved Writer snapshot.
                </p>
              </div>
              <button
                type="button"
                data-export-initial-focus
                onClick={() => setExportModalOpen(false)}
                className="inline-flex min-h-11 cursor-pointer items-center rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                Close
              </button>
            </div>

            {exportError && (
              <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                {exportError}
              </div>
            )}

            {isAdmin && !handoffExport && (
              <button
                type="button"
                onClick={() => void loadFirstPassReport()}
                disabled={firstPassReportLoading}
                className="mb-4 text-sm font-medium text-indigo-600 hover:underline disabled:opacity-60 dark:text-indigo-400"
              >
                {firstPassReportLoading ? "Loading report..." : "View latest first-pass report"}
              </button>
            )}

            {!handoffExport && (
              <div className="space-y-4">
                {exportBatches.length > 0 && (
                  <section className="rounded-lg border border-border bg-muted/25 p-3" aria-labelledby="recent-comic-dash-exports">
                    <h3 id="recent-comic-dash-exports" className="text-sm font-semibold">Recent Comic Dash exports</h3>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">Reopen an export to verify import or release an episode Comic Dash never imported.</p>
                    <div className="mt-3 space-y-2">
                      {exportBatches.map((batch) => {
                        const expanded = openExportBatchId === batch.exportId;
                        const liveStatus = importStatusByBatch[batch.exportId];
                        return (
                          <div key={batch.exportId} className="rounded-md border border-border bg-background p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div><p className="text-sm font-medium">{batch.episodes.map((episode) => `E${episode.episodeNumber}`).join(", ")}</p><p className="mt-1 text-xs text-muted-foreground">{batch.linkActive ? "Link active" : "Link expired"} · {new Date(batch.createdAt).toLocaleString()}</p></div>
                              <button type="button" onClick={() => setOpenExportBatchId(expanded ? null : batch.exportId)} className="min-h-11 cursor-pointer rounded-md border border-border px-3 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">{expanded ? "Close" : "Reopen"}</button>
                            </div>
                            {expanded && (
                              <div className="mt-3 space-y-3 border-t border-border pt-3">
                                <div className="flex flex-wrap gap-2">
                                  {batch.linkActive && <button type="button" onClick={() => void navigator.clipboard.writeText(batch.exportUrl)} className="min-h-11 rounded-md border border-border px-3 text-sm font-semibold hover:bg-muted">Copy same export link</button>}
                                  {batch.episodes.some((episode) => episode.state !== "released") && <button type="button" onClick={() => void checkExportImportStatus(batch)} className="min-h-11 rounded-md border border-border px-3 text-sm font-semibold hover:bg-muted">Check Comic Dash status</button>}
                                </div>
                                {liveStatus && <p role="status" className={`rounded-md px-3 py-2 text-sm ${liveStatus === "not_imported" ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100" : liveStatus === "unknown" ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-100" : "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100"}`}>Comic Dash status: {liveStatus === "not_imported" ? "Not imported — eligible for release after confirmation" : liveStatus === "pending" ? "Import open or running — release blocked" : liveStatus === "imported" ? "Imported — Comic Dash owns this batch" : "Unknown — release blocked"}</p>}
                                {batch.episodes.map((episode) => (
                                  <div key={episode.writerSectionUid} className="rounded-md border border-border p-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium">Episode {episode.episodeNumber}{episode.title ? `: ${episode.title}` : ""}</p><span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{episode.state === "handoff_reserved" ? "Reserved" : episode.state === "dash_owned" ? "Imported" : episode.state === "released" ? "Released" : "Unbound"}</span></div>
                                    {episode.state === "handoff_reserved" && liveStatus === "not_imported" && (
                                      <div className="mt-3 space-y-3">
                                        <label className="flex items-start gap-2 text-sm leading-5"><input type="checkbox" checked={Boolean(releaseConfirmations[episode.writerSectionUid])} onChange={(event) => setReleaseConfirmations((current) => ({ ...current, [episode.writerSectionUid]: event.target.checked }))} className="mt-1 h-4 w-4" /><span>I confirm this episode was not manually imported or pasted into Comic Dash and no old import window remains open.</span></label>
                                        <button type="button" disabled={!releaseConfirmations[episode.writerSectionUid] || releaseBusyUid === episode.writerSectionUid} onClick={() => void releaseExportEpisode(batch, episode)} className="min-h-11 rounded-md bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50">{releaseBusyUid === episode.writerSectionUid ? "Rechecking status..." : "Release episode to Writer"}</button>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {releaseMessage && <p role="status" className="mt-3 rounded-md border border-border bg-background px-3 py-2 text-sm">{releaseMessage}</p>}
                  </section>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground">
                      From episode
                    </span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={exportFromEpisode}
                      onChange={(event) => {
                        setExportFromEpisode(event.target.value);
                        setCopyStatus("idle");
                      }}
                      disabled={exportLoading}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-60"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground">
                      To episode
                    </span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={exportToEpisode}
                      onChange={(event) => {
                        setExportToEpisode(event.target.value);
                        setCopyStatus("idle");
                      }}
                      disabled={exportLoading}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-60"
                    />
                  </label>
                </div>

                {exportEpisodeOptions.length > 0 && (
                  <div className="space-y-1 text-xs text-muted-foreground">
                    <p>Detected {exportEpisodeOptions.length} saved episodes: {exportEpisodeOptions[0].label} to {exportEpisodeOptions[exportEpisodeOptions.length - 1].label}.</p>
                    <p>{handedOffEpisodeNumbers.length} already handed to Comic Dash. Only new episodes can be exported.</p>
                  </div>
                )}
                {exportEpisodeOptions.length === 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    No saved episode headings detected. You can still enter a range manually.
                  </p>
                )}
                {emptyExportEntityTabs.length > 0 && (
                  <div role="status" aria-live="polite" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100">
                    <p className="font-semibold">Complete the story context before handoff</p>
                    <p className="mt-1 text-xs leading-5">
                      The saved {emptyExportEntityTabs.map((entry) => entry.label).join(" and ")} tab{emptyExportEntityTabs.length === 1 ? " is" : "s are"} empty. Export can continue, but Comic Dash will not receive structured {emptyExportEntityTabs.map((entry) => entry.label.toLowerCase()).join(" or ")}.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-3">
                      {emptyExportEntityTabs.map((entry) => entry.tabId ? (
                        <button
                          key={entry.type}
                          type="button"
                          onClick={() => {
                            restoreExportFocusRef.current = false;
                            setExportModalOpen(false);
                            void handleTabSwitch(entry.tabId!);
                          }}
                          className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-amber-400 px-3 text-sm font-semibold hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700 dark:border-amber-700 dark:hover:bg-amber-900/50 dark:focus-visible:ring-amber-300"
                        >
                          Open {entry.label}
                        </button>
                      ) : (
                        <span key={entry.type} className="text-xs font-semibold">{entry.label} tab is missing</span>
                      ))}
                    </div>
                  </div>
                )}
                {exportFromEpisode &&
                  exportToEpisode &&
                  !exportRangeReady && (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      Start episode must be before end episode.
                    </p>
                  )}

                <button
                  onClick={handleCreateHandoffExport}
                  disabled={exportLoading || !exportRangeReady}
                  className="w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-300"
                >
                  {exportLoading ? "Creating export..." : "Generate export link"}
                </button>
              </div>
            )}

            {handoffExport && !exportLoading && (
              <div className="space-y-4">
                <div className="rounded-md border border-border bg-muted px-3 py-2">
                  <div className="text-lg font-semibold text-foreground">
                    {handoffExport.preview.episodes}
                  </div>
                  <div className="text-xs text-muted-foreground">Episodes</div>
                </div>

                <div className="rounded-md border border-border bg-muted/70 px-3 py-2 text-sm text-muted-foreground">
                  {selectedRangeLabel} from the last saved Writer snapshot. Link active for 4 hours.
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Export link
                  </label>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      value={handoffExport.exportUrl}
                      className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      onClick={handleCopyExportUrl}
                      className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                    >
                      Copy
                    </button>
                  </div>
                  {copyStatus === "copied" && (
                    <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">
                      Copied.
                    </p>
                  )}
                  {copyStatus === "failed" && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                      Copy failed. Select the link manually.
                    </p>
                  )}
                </div>

                <button
                  onClick={() => {
                    setHandoffExport(null);
                    setCopyStatus("idle");
                  }}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  Choose a different range
                </button>
              </div>
            )}

            {isAdmin && firstPassReportError && (
              <p className="mt-4 text-sm text-red-600 dark:text-red-400">First-pass report: {firstPassReportError}. The export is still available.</p>
            )}
            {isAdmin && handoffExport && firstPassReportLoading && (
              <p className="mt-4 text-sm text-muted-foreground">AI is scoring the first draft against this export. The export link is ready to use.</p>
            )}
            {isAdmin && firstPassReport && (
              <div className="mt-4 max-h-64 overflow-auto rounded-md border border-border p-3 text-sm">
                <div className="font-semibold">First-pass report</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {firstPassReport.matched} matched episode(s), {firstPassReport.excluded.length} excluded. AI scores are provisional until calibrated against human review.
                </p>
                {firstPassReport.episodes.map((episode) => (
                  <div key={episode.episode} className="mt-2 border-t border-border pt-2">
                    Episode {episode.episode}: fit {episode.fitScore === null ? "pending" : `${episode.fitScore}/100 (${episode.scoreStatus})`} · word edits {episode.wordEditRate ?? "—"}% · {episode.pendingGroups} changes awaiting labels
                    {episode.fitScore !== null && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        Points lost: {Object.entries(episode.categoryPointsLost).filter(([, value]) => value && value > 0).map(([name, value]) => `${name.replaceAll("_", " ")} ${value}`).join(", ") || "none"}
                      </div>
                    )}
                  </div>
                ))}
                {firstPassReport.judgingErrors?.map((item, index) => (
                  <div key={`${item.episode}-${index}`} className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    Episode {item.episode}: {item.reason.replaceAll("_", " ")}
                  </div>
                ))}
                {firstPassReport.excluded.map((item, index) => (
                  <div key={`${item.episode}-${index}`} className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    Episode {item.episode ?? "?"}: {item.reason.replaceAll("_", " ")}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
