"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  MessageSquarePlus,
  Paperclip,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type { TabRow } from "@/components/editor/TabRail";
import {
  buildStudioRequestMessages,
  classifyStudioRequestIntent,
  selectDefaultStudioCanvasTab,
  selectDefaultStudioCanvasTabs,
  requireStudioOutput,
  sameStudioContextSelection,
  sanitizeStudioOutput,
  studioContextFingerprintPayload,
  tiptapJsonToStudioText,
  type StudioContextSourceSnapshot,
  type StudioContextState,
} from "@/lib/ai/studio-conversation";
import type { StudioPromptTemplate } from "@/lib/ai/studio-prompt-templates";
import StudioCanvasView from "@/components/ai/StudioCanvasView";
import {
  getCanvasBeatContext,
  isStudioCanvas,
  type StudioCanvas,
} from "@/lib/ai/studio-canvas";

type StudioMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  metadata?: StudioMessageMetadata;
  receipt?: ContextReceipt;
};

type ContextReceiptSource = {
  id: string;
  title: string;
  type: "document_tab" | "attachment";
  sourceKind?: string;
  contentVersion: string;
};

type ContextReceipt = {
  conversationInstructionVersion: string | null;
  conversationInstructionsLocked: boolean;
  sources: ContextReceiptSource[];
  contextFingerprint?: string;
  contextDisposition?: "initial" | "updated" | "reused" | "legacy";
  requestHash?: string | null;
  promptProvenance?: {
    id: string;
    version: string;
    hash: string;
    source: string;
  };
  studioTurn?: {
    conversationId: string;
    turnIndex: number;
    userMessageId?: string;
    modelId?: string;
    promptTemplateId?: string | null;
    promptTemplateHash?: string | null;
    generationStatus?: "completed" | "stopped";
    requestIntent?: "explain" | "transform" | "visualize" | "general";
  };
  studioLineage?: {
    linked: Array<{ episodeNumber: number; lineageId: string; snapshotId: string | null }>;
    unlinkedEpisodeNumbers: number[];
  };
};

type StudioMessageMetadata = ContextReceipt & {
  studioContext?: StudioContextState;
  studioCanvas?: StudioCanvas;
  studioCanvasStatus?: "ready" | "failed";
};

type ContextRef = {
  tabId: string;
};

type ContextAttachment = {
  id: string;
  name: string;
  content: string;
  size: number;
};

interface Props {
  documentId: string;
  tabs: TabRow[];
  modelId: string;
  thinking: boolean;
  models: { id: string; label: string; provider: string; thinking?: boolean }[];
  onSetModel: (id: string) => void;
  detached?: boolean;
  onDetached?: () => void;
}

const STUDIO_MODE = "studio";
const DEFAULT_STUDIO_MODEL_ID = "gemini-3.1-pro-preview";
const MAX_ATTACHMENT_SIZE = 1024 * 1024;
const MAX_ATTACHMENTS = 5;
const ACCEPTED_ATTACHMENT_TYPES = ".txt,.md,.markdown,.csv,.tsv,.json,.srt,.vtt,text/plain,text/markdown,text/csv,application/json";
const DEFAULT_STUDIO_AGENT = {
  label: "Default writer",
  description: "Uses your request with the context and instructions below.",
};
const CUSTOM_TEMPLATES_STORAGE_KEY = "ai-studio-prompt-templates-v1";
const SELECTED_TEMPLATE_STORAGE_KEY = "ai-studio-selected-prompt-template-v1";
const TEMPLATE_TEXT_STORAGE_KEY = "ai-studio-selected-prompt-text-v2";

function contextStorageKey(documentId: string) {
  return `ai-studio-context-v2:${documentId}`;
}

function instructionStorageKey(documentId: string) {
  return `ai-studio-instructions:${documentId}`;
}

function instructionLockStorageKey(documentId: string) {
  return `ai-studio-instructions-locked:${documentId}`;
}

function conversationStorageKey(documentId: string) {
  return `ai-studio-conversation-id:${documentId}`;
}

function draftStorageKey(documentId: string) {
  return `ai-studio-draft:${documentId}`;
}

function contextRefKey(ref: ContextRef) {
  return ref.tabId;
}

function tabText(tab: TabRow): string {
  if (!tab.content || tab.type === "pipeline_playground" || tab.type === "ai_studio") return "";
  return tiptapJsonToStudioText(tab.content).trim();
}

function cleanStreamPrefix(value: string) {
  return value.replace(/^[012]\n/, "");
}

function formatAttachmentSize(size: number) {
  return size < 1024 ? `${size} B` : `${Math.ceil(size / 1024)} KB`;
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseMetadata(value: string | null | undefined): StudioMessageMetadata | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as StudioMessageMetadata;
    if (Array.isArray(parsed.sources)) return parsed;
    if (!isStudioCanvas(parsed.studioCanvas)) return undefined;
    return {
      ...parsed,
      sources: [],
      conversationInstructionVersion: null,
      conversationInstructionsLocked: false,
    };
  } catch {
    return undefined;
  }
}

async function loadStudioMessages(documentId: string): Promise<StudioMessage[]> {
  const response = await fetch(`/api/ai/chat-history?documentId=${documentId}&mode=${STUDIO_MODE}`);
  const entries = await response.json() as Array<{
    id: string;
    entryType: string;
    role: string | null;
    content: string | null;
    metadata: string | null;
    createdAt: string;
  }>;
  if (!response.ok || !Array.isArray(entries)) return [];
  return entries
    .filter((entry) => entry.entryType === "message" && (entry.role === "user" || entry.role === "assistant"))
    .map((entry) => {
      const metadata = parseMetadata(entry.metadata);
      return {
        id: entry.id,
        role: entry.role as "user" | "assistant",
        content: entry.content ?? "",
        createdAt: entry.createdAt,
        metadata,
        receipt: entry.role === "assistant" ? metadata : undefined,
      };
    });
}

function messageCanvas(message: StudioMessage): StudioCanvas | null {
  const canvas = message.metadata?.studioCanvas;
  return isStudioCanvas(canvas) ? canvas : null;
}

export default function AIStudioWorkspace({
  documentId,
  tabs,
  modelId,
  thinking,
  detached = false,
  onDetached,
}: Props) {
  const [messages, setMessages] = useState<StudioMessage[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [input, setInput] = useState("");
  const [streamingText, setStreamingText] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contextRefs, setContextRefs] = useState<ContextRef[]>([]);
  const [contextAttachments, setContextAttachments] = useState<ContextAttachment[]>([]);
  const [forceContextRefresh, setForceContextRefresh] = useState(false);
  const [conversationInstructions, setConversationInstructions] = useState("");
  const [conversationInstructionsLocked, setConversationInstructionsLocked] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [panelOpen, setPanelOpen] = useState(detached);
  const [instructionsOpen, setInstructionsOpen] = useState(true);
  const [customTemplates, setCustomTemplates] = useState<StudioPromptTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [templateText, setTemplateText] = useState("");
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const [studioConversationId, setStudioConversationId] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeCanvasMessageId, setActiveCanvasMessageId] = useState<string | null>(null);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [selectedCanvasBeatId, setSelectedCanvasBeatId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputPanelHeightRef = useRef(160);
  const [inputPanelHeight, setInputPanelHeight] = useState(160);
  const requestControllerRef = useRef<AbortController | null>(null);
  const discardStoppedResponseRef = useRef(false);
  const windowChannelRef = useRef<BroadcastChannel | null>(null);
  const isStreamingRef = useRef(false);
  const streamingTextRef = useRef("");

  const studioTab = tabs.find((tab) => tab.type === "ai_studio");
  const promptTemplates = useMemo(() => customTemplates, [customTemplates]);
  const selectedTemplate = promptTemplates.find((template) => template.id === selectedTemplateId) ?? null;
  const templateHasChanges = Boolean(templateText.trim()) && templateText.trim() !== selectedTemplate?.content.trim();
  const availableTabs = useMemo(
    () => tabs.filter((tab) => tab.id !== studioTab?.id && tab.type !== "pipeline_playground"),
    [studioTab?.id, tabs]
  );
  const handleResizeStart = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = inputPanelHeightRef.current;
    const onMove = (moveEvent: MouseEvent) => {
      const delta = startY - moveEvent.clientY;
      const containerHeight = containerRef.current?.getBoundingClientRect().height ?? 600;
      const nextHeight = Math.min(containerHeight * 0.5, Math.max(120, startHeight + delta));
      inputPanelHeightRef.current = nextHeight;
      setInputPanelHeight(nextHeight);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, []);
  useEffect(() => {
    try {
      const savedCustom = JSON.parse(window.localStorage.getItem(CUSTOM_TEMPLATES_STORAGE_KEY) ?? "[]") as StudioPromptTemplate[];
      const validCustom = Array.isArray(savedCustom)
        ? savedCustom.filter((template) => template?.id && template?.name && template?.content).map((template) => ({ ...template, builtIn: false }))
        : [];
      const available = validCustom;
      const savedId = window.localStorage.getItem(SELECTED_TEMPLATE_STORAGE_KEY);
      const selected = available.find((template) => template.id === savedId) ?? available[0] ?? null;
      setCustomTemplates(validCustom);
      setSelectedTemplateId(selected?.id ?? "");
      setTemplateText(selected ? (selected.id === savedId ? window.localStorage.getItem(TEMPLATE_TEXT_STORAGE_KEY) ?? selected.content : selected.content) : "");
    } catch {
      setCustomTemplates([]);
    } finally {
      setTemplatesLoaded(true);
    }
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem(conversationStorageKey(documentId));
    const conversationId = saved || crypto.randomUUID();
    setStudioConversationId(conversationId);
    if (!saved) window.localStorage.setItem(conversationStorageKey(documentId), conversationId);
  }, [documentId]);

  useEffect(() => {
    setInput(window.localStorage.getItem(draftStorageKey(documentId)) ?? "");
    const onStorage = (event: StorageEvent) => {
      if (event.key === draftStorageKey(documentId)) setInput(event.newValue ?? "");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [documentId]);

  useEffect(() => {
    window.localStorage.setItem(draftStorageKey(documentId), input);
  }, [documentId, input]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(`plotpix-document-studio:${documentId}`);
    windowChannelRef.current = channel;
    channel.onmessage = (event: MessageEvent<{ type?: string; text?: string; running?: boolean }>) => {
      if (event.data.type === "request-state") {
        channel.postMessage({ type: "stream-state", text: streamingTextRef.current, running: isStreamingRef.current });
      } else if (event.data.type === "stream-state") {
        setStreamingText(event.data.text ?? "");
        setIsStreaming(Boolean(event.data.running));
      } else if (event.data.type === "stop-request") {
        requestControllerRef.current?.abort();
      } else if (event.data.type === "stream-done") {
        setStreamingText("");
        setIsStreaming(false);
        void loadStudioMessages(documentId).then(setMessages);
      }
    };
    channel.postMessage({ type: "request-state" });
    return () => {
      channel.close();
      if (windowChannelRef.current === channel) windowChannelRef.current = null;
    };
  }, [documentId]);

  useEffect(() => {
    isStreamingRef.current = isStreaming;
    streamingTextRef.current = streamingText;
  }, [isStreaming, streamingText]);

  useEffect(() => {
    if (!templatesLoaded) return;
    window.localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(customTemplates));
    if (selectedTemplateId) {
      window.localStorage.setItem(SELECTED_TEMPLATE_STORAGE_KEY, selectedTemplateId);
      window.localStorage.setItem(TEMPLATE_TEXT_STORAGE_KEY, templateText);
    } else {
      window.localStorage.removeItem(SELECTED_TEMPLATE_STORAGE_KEY);
      window.localStorage.removeItem(TEMPLATE_TEXT_STORAGE_KEY);
    }
  }, [customTemplates, selectedTemplateId, templateText, templatesLoaded]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(contextStorageKey(documentId));
      if (saved) setContextRefs(JSON.parse(saved) as ContextRef[]);
      setConversationInstructions(window.localStorage.getItem(instructionStorageKey(documentId)) ?? "");
      setConversationInstructionsLocked(window.localStorage.getItem(instructionLockStorageKey(documentId)) === "true");
    } catch {
      setContextRefs([]);
    }
  }, [documentId]);

  useEffect(() => {
    window.localStorage.setItem(contextStorageKey(documentId), JSON.stringify(contextRefs));
  }, [contextRefs, documentId]);

  useEffect(() => {
    window.localStorage.setItem(instructionStorageKey(documentId), conversationInstructions);
  }, [conversationInstructions, documentId]);

  useEffect(() => {
    window.localStorage.setItem(instructionLockStorageKey(documentId), String(conversationInstructionsLocked));
  }, [conversationInstructionsLocked, documentId]);

  useEffect(() => {
    loadStudioMessages(documentId)
      .then((loadedMessages) => {
        setMessages(loadedMessages);

        const latestContext = [...loadedMessages]
          .reverse()
          .find((message) => message.metadata?.studioContext)
          ?.metadata?.studioContext;
        if (latestContext) {
          if (!window.localStorage.getItem(contextStorageKey(documentId))) {
            setContextRefs(latestContext.sources
              .filter((source) => source.type === "document_tab")
              .map((source) => ({ tabId: source.id })));
          }
          setContextAttachments(latestContext.sources
            .filter((source) => source.type === "attachment")
            .map((source) => ({
              id: source.id,
              name: source.title,
              content: source.content,
              size: source.size ?? new TextEncoder().encode(source.content).length,
            })));
          if (!window.localStorage.getItem(instructionStorageKey(documentId))) {
            setConversationInstructions(latestContext.conversationInstructions);
            setConversationInstructionsLocked(latestContext.conversationInstructionsLocked);
          }
        }
      })
      .catch(() => setError("Studio history could not be loaded."))
      .finally(() => setHistoryLoaded(true));
  }, [documentId]);

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, streamingText]);

  useEffect(() => {
    if (!pickerOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPickerOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [pickerOpen]);

  const persistMessage = useCallback(
    async (role: "user" | "assistant", content: string, metadata?: StudioMessageMetadata): Promise<StudioMessage> => {
      const response = await fetch("/api/ai/chat-history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId,
          entryType: "message",
          role,
          content,
          metadata,
          mode: STUDIO_MODE,
        }),
      });
      if (!response.ok) throw new Error("The message could not be saved.");
      const data = (await response.json()) as { id: string; createdAt?: string; metadata?: StudioMessageMetadata };
      const storedMetadata = data.metadata ?? metadata;
      return {
        id: data.id,
        role,
        content,
        createdAt: data.createdAt ?? new Date().toISOString(),
        metadata: storedMetadata,
        receipt: role === "assistant" ? storedMetadata : undefined,
      };
    },
    [documentId]
  );

  const addContext = useCallback((ref: ContextRef) => {
    setContextRefs((current) => {
      if (current.some((item) => item.tabId === ref.tabId)) return current;
      return [...current, ref];
    });
  }, []);

  const removeContext = useCallback((ref: ContextRef) => {
    setContextRefs((current) => current.filter((item) => contextRefKey(item) !== contextRefKey(ref)));
  }, []);

  const addAttachments = useCallback(async (files: FileList | null) => {
    if (!files?.length) return;
    const remainingSlots = Math.max(0, MAX_ATTACHMENTS - contextAttachments.length);
    const selectedFiles = Array.from(files).slice(0, remainingSlots);
    if (!selectedFiles.length) {
      setError(`You can attach up to ${MAX_ATTACHMENTS} files.`);
      return;
    }
    const next: ContextAttachment[] = [];
    for (const file of selectedFiles) {
      if (file.size > MAX_ATTACHMENT_SIZE) {
        setError(`${file.name} is larger than 1 MB.`);
        continue;
      }
      try {
        const content = (await file.text()).trim();
        if (!content) {
          setError(`${file.name} is empty.`);
          continue;
        }
        next.push({
          id: `${file.name}-${file.size}-${file.lastModified}`,
          name: file.name,
          size: file.size,
          content,
        });
      } catch {
        setError(`${file.name} could not be read.`);
      }
    }
    setContextAttachments((current) => {
      const known = new Set(current.map((attachment) => attachment.id));
      return [...current, ...next.filter((attachment) => !known.has(attachment.id))];
    });
    if (attachmentInputRef.current) attachmentInputRef.current.value = "";
  }, [contextAttachments.length]);

  const buildContextSnapshot = useCallback(async (forCanvas = false): Promise<{ state: StudioContextState; receipt: ContextReceipt }> => {
    const deduped = Array.from(new Map(contextRefs.map((ref) => [contextRefKey(ref), ref])).values());
    if (forCanvas && deduped.length === 0 && contextAttachments.length === 0) {
      for (const tab of selectDefaultStudioCanvasTabs(tabs)) deduped.push({ tabId: tab.id });
    }
    const sourceSnapshots = await Promise.all(deduped.map(async (ref) => {
        const tab = tabs.find((candidate) => candidate.id === ref.tabId);
        if (!tab) return null;
        const content = tabText(tab);
        if (!content || (forCanvas && content === tab.title.trim())) return null;
        const contentVersion = await sha256(content);
        return { id: tab.id, title: tab.title, type: "document_tab" as const, sourceKind: tab.type, contentVersion, content };
      }));
    const attachmentSnapshots = await Promise.all(contextAttachments.map(async (attachment) => {
      const contentVersion = await sha256(attachment.content);
      return {
        id: attachment.id,
        title: attachment.name,
        type: "attachment" as const,
        contentVersion,
        content: attachment.content,
        size: attachment.size,
      };
    }));
    const tabSnapshots = sourceSnapshots.filter(
      (value): value is Exclude<(typeof sourceSnapshots)[number], null> => value !== null
    );
    const snapshots: StudioContextSourceSnapshot[] = [...tabSnapshots, ...attachmentSnapshots];
    const trimmedInstructions = conversationInstructions.trim();
    const instructionVersion = trimmedInstructions
      ? await sha256(`${conversationInstructionsLocked}:${trimmedInstructions}`)
      : null;
    const receipt: ContextReceipt = {
      conversationInstructionVersion: instructionVersion,
      conversationInstructionsLocked,
      sources: snapshots.map(({ id, title, type, sourceKind, contentVersion }) => ({ id, title, type, sourceKind, contentVersion })),
    };
    const fingerprint = await sha256(studioContextFingerprintPayload(receipt));
    const state: StudioContextState = {
      fingerprint,
      conversationInstructions: trimmedInstructions,
      conversationInstructionVersion: instructionVersion,
      conversationInstructionsLocked,
      sources: snapshots,
    };
    return {
      state,
      receipt: { ...receipt, contextFingerprint: fingerprint },
    };
  }, [contextAttachments, contextRefs, conversationInstructions, conversationInstructionsLocked, tabs]);

  const runRequest = useCallback(
    async (conversation: StudioMessage[]) => {
      const controller = new AbortController();
      requestControllerRef.current?.abort();
      requestControllerRef.current = controller;
      discardStoppedResponseRef.current = false;
      setIsStreaming(true);
      setStreamingText("");
      isStreamingRef.current = true;
      streamingTextRef.current = "";
      windowChannelRef.current?.postMessage({ type: "stream-state", text: "", running: true });
      setError(null);
      let accumulated = "";
      let responseProvenance: ContextReceipt["promptProvenance"];
      let responseRequestHash: string | null = null;
      let responseModelId = modelId || DEFAULT_STUDIO_MODEL_ID;
      try {
        const userMessage = [...conversation].reverse().find((message) => message.role === "user");
        const turnIndex = conversation.filter((message) => message.role === "user").length;
        const requestIntent = classifyStudioRequestIntent(userMessage?.content ?? "");
        const activeMetadata = userMessage?.metadata
          ?? [...conversation].reverse().find((message) => message.metadata)?.metadata;
        const receiptFor = (generationStatus: "completed" | "stopped"): ContextReceipt => ({
          conversationInstructionVersion: activeMetadata?.conversationInstructionVersion ?? null,
          conversationInstructionsLocked: activeMetadata?.conversationInstructionsLocked ?? false,
          sources: activeMetadata?.sources ?? [],
          contextFingerprint: activeMetadata?.contextFingerprint,
          contextDisposition: activeMetadata?.contextDisposition,
          requestHash: responseRequestHash,
          promptProvenance: responseProvenance,
          studioTurn: {
            conversationId: studioConversationId,
            turnIndex,
            userMessageId: userMessage?.id ?? "",
            modelId: responseModelId,
            promptTemplateId: null,
            promptTemplateHash: null,
            generationStatus,
            requestIntent,
          },
        });
        const requestMessages = buildStudioRequestMessages(conversation.map((message) => ({
          role: message.role,
          content: message.content,
          contextState: message.metadata?.studioContext,
        })));
        if (requestIntent === "visualize") {
          const sources = activeMetadata?.studioContext?.sources ?? [];
          if (!sources.length) throw new Error("Add story context to create a story map.");
          const canvasResponse = await fetch("/api/ai/studio-canvas", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ documentId, modelId: modelId || DEFAULT_STUDIO_MODEL_ID, messages: requestMessages, sources, contextFingerprint: activeMetadata?.contextFingerprint }),
            signal: controller.signal,
          });
          const result = await canvasResponse.json() as {
            canvas?: StudioCanvas;
            modelId?: string;
            requestHash?: string;
            promptProvenance?: ContextReceipt["promptProvenance"];
            error?: string;
          };
          if (!canvasResponse.ok || !result.canvas) throw new Error(result.error || "Story map generation failed.");
          const saved = await persistMessage("assistant", result.canvas.summary, {
            ...receiptFor("completed"),
            requestHash: result.requestHash ?? null,
            promptProvenance: result.promptProvenance,
            studioTurn: {
              ...receiptFor("completed").studioTurn!,
              modelId: result.modelId ?? responseModelId,
            },
            studioCanvas: result.canvas,
            studioCanvasStatus: "ready",
          });
          setMessages((current) => [...current, saved]);
          setActiveCanvasMessageId(saved.id);
          setCanvasOpen(true);
          return;
        }
        const response = await fetch("/api/ai/edit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: requestMessages,
            mode: STUDIO_MODE,
            modelId: modelId || DEFAULT_STUDIO_MODEL_ID,
            thinking,
            documentId,
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error ?? "Studio request failed.");
        }
        responseRequestHash = response.headers.get("x-ai-request-sha256");
        responseModelId = response.headers.get("x-ai-model-id") ?? responseModelId;
        const promptHash = response.headers.get("x-ai-prompt-sha256");
        if (promptHash) {
          responseProvenance = {
            id: response.headers.get("x-ai-prompt-id") ?? STUDIO_MODE,
            version: response.headers.get("x-ai-prompt-version") ?? "unknown",
            hash: promptHash,
            source: response.headers.get("x-ai-prompt-source") ?? "unknown",
          };
        }
        const reader = response.body?.getReader();
        const decoder = new TextDecoder();
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          accumulated += decoder.decode(value, { stream: true });
          const visible = sanitizeStudioOutput(cleanStreamPrefix(accumulated));
          setStreamingText(visible);
          streamingTextRef.current = visible;
          windowChannelRef.current?.postMessage({ type: "stream-state", text: visible, running: true });
        }
        if (controller.signal.aborted) {
          throw new DOMException("Studio generation stopped.", "AbortError");
        }
        const content = requireStudioOutput(sanitizeStudioOutput(cleanStreamPrefix(accumulated)));
        const saved = await persistMessage("assistant", content, receiptFor("completed"));
        setMessages((current) => [...current, saved]);
      } catch (requestError) {
        if (controller.signal.aborted) {
          const partialContent = sanitizeStudioOutput(cleanStreamPrefix(accumulated)).trim();
          if (partialContent && !discardStoppedResponseRef.current) {
            const userMessage = [...conversation].reverse().find((message) => message.role === "user");
            const turnIndex = conversation.filter((message) => message.role === "user").length;
            const requestIntent = classifyStudioRequestIntent(userMessage?.content ?? "");
            const activeMetadata = userMessage?.metadata
              ?? [...conversation].reverse().find((message) => message.metadata)?.metadata;
            const saved = await persistMessage("assistant", partialContent, {
              conversationInstructionVersion: activeMetadata?.conversationInstructionVersion ?? null,
              conversationInstructionsLocked: activeMetadata?.conversationInstructionsLocked ?? false,
              sources: activeMetadata?.sources ?? [],
              contextFingerprint: activeMetadata?.contextFingerprint,
              contextDisposition: activeMetadata?.contextDisposition,
              requestHash: responseRequestHash,
              promptProvenance: responseProvenance,
              studioTurn: {
                conversationId: studioConversationId,
                turnIndex,
                userMessageId: userMessage?.id ?? "",
                modelId: responseModelId,
                promptTemplateId: null,
                promptTemplateHash: null,
                generationStatus: "stopped",
                requestIntent,
              },
            });
            setMessages((current) => [...current, saved]);
          }
        } else {
          setError(requestError instanceof Error ? requestError.message : "Studio request failed.");
        }
      } finally {
        if (requestControllerRef.current === controller) requestControllerRef.current = null;
        discardStoppedResponseRef.current = false;
        setStreamingText("");
        setIsStreaming(false);
        streamingTextRef.current = "";
        isStreamingRef.current = false;
        windowChannelRef.current?.postMessage({ type: "stream-done" });
      }
    },
    [documentId, modelId, persistMessage, studioConversationId, thinking]
  );

  const stopGeneration = useCallback(() => {
    discardStoppedResponseRef.current = false;
    if (requestControllerRef.current) requestControllerRef.current.abort();
    else windowChannelRef.current?.postMessage({ type: "stop-request" });
  }, []);

  useEffect(() => () => {
    discardStoppedResponseRef.current = true;
    requestControllerRef.current?.abort();
  }, []);

  const handleSubmit = useCallback(async (overrideContent?: string) => {
    const content = (overrideContent ?? input).trim();
    if (!content || isStreaming) return;
    setCanvasOpen(false);
    setInput("");
    window.localStorage.setItem(draftStorageKey(documentId), "");
    try {
      const requestIntent = classifyStudioRequestIntent(content);
      const snapshot = await buildContextSnapshot(requestIntent === "visualize");
      if (requestIntent === "visualize" && snapshot.state.sources.length === 0) {
        setCanvasOpen(true);
        throw new Error("Add Microdrama Plots, Predefined Episodes, or selected story context to create a story map.");
      }
      const previousMetadata = [...messages].reverse().find((message) => message.metadata)?.metadata;
      const previousFingerprint = previousMetadata?.contextFingerprint
        ?? (previousMetadata
          ? await sha256(studioContextFingerprintPayload(previousMetadata))
          : null);
      const hasPersistedContext = messages.some((message) => Boolean(message.metadata?.studioContext));
      const matchingLegacyReceipt = Boolean(
        previousMetadata
        && !previousMetadata.contextFingerprint
        && !hasPersistedContext
        && sameStudioContextSelection(previousMetadata, snapshot.receipt)
      );
      const contextDisposition: NonNullable<ContextReceipt["contextDisposition"]> = forceContextRefresh
        ? "updated"
        : messages.length === 0
        ? "initial"
        : matchingLegacyReceipt
          ? "legacy"
          : previousFingerprint === snapshot.state.fingerprint
          ? hasPersistedContext ? "reused" : "legacy"
          : "updated";
      const turnIndex = messages.filter((message) => message.role === "user").length + 1;
      const userMetadata: StudioMessageMetadata = {
        ...snapshot.receipt,
        contextDisposition,
        studioContext: requestIntent === "visualize" || contextDisposition === "initial" || contextDisposition === "updated"
          ? snapshot.state
          : undefined,
        studioTurn: {
          conversationId: studioConversationId,
          turnIndex,
        },
      };
      const userMessage = await persistMessage("user", content, userMetadata);
      setForceContextRefresh(false);
      const next = [...messages, userMessage];
      setMessages(next);
      await runRequest(next);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The message could not be sent.");
      setInput(content);
    }
  }, [buildContextSnapshot, documentId, forceContextRefresh, input, isStreaming, messages, persistMessage, runRequest, studioConversationId]);

  const deleteMessage = useCallback(async (message: StudioMessage) => {
    const index = messages.findIndex((item) => item.id === message.id);
    if (index < 0) return;
    const laterCount = messages.length - index - 1;
    if (laterCount > 0 && !window.confirm(`Delete this message and ${laterCount} later ${laterCount === 1 ? "message" : "messages"}?`)) return;
    const response = await fetch(`/api/ai/chat-history?fromId=${message.id}&mode=${STUDIO_MODE}`, { method: "DELETE" });
    if (!response.ok) {
      setError("The message could not be deleted.");
      return;
    }
    setMessages((current) => current.slice(0, index));
  }, [messages]);

  const saveEdit = useCallback(async (message: StudioMessage) => {
    const content = editingValue.trim();
    if (!content) return;
    const messageIndex = messages.findIndex((item) => item.id === message.id);
    const laterCount = messageIndex < 0 ? 0 : messages.length - messageIndex - 1;
    if (laterCount > 0 && !window.confirm(`Saving this edit will remove ${laterCount} later ${laterCount === 1 ? "message" : "messages"}. Continue?`)) return;
    const response = await fetch("/api/ai/chat-history", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: message.id, content, truncateLater: true }),
    });
    if (!response.ok) {
      setError("The edit could not be saved.");
      return;
    }
    const data = (await response.json()) as { metadata?: StudioMessageMetadata };
    setMessages((current) => {
      const index = current.findIndex((item) => item.id === message.id);
      if (index < 0) return current;
      return current.slice(0, index + 1).map((item) => (
        item.id === message.id
          ? {
              ...item,
              content,
              metadata: data.metadata ?? item.metadata,
              receipt: item.role === "assistant" ? data.metadata ?? item.receipt : item.receipt,
            }
          : item
      ));
    });
    setEditingId(null);
  }, [editingValue, messages]);

  const copyMessage = useCallback(async (message: StudioMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((current) => current === message.id ? null : current), 1500);
    } catch {
      setError("The message could not be copied.");
    }
  }, []);

  const copyTemplateText = useCallback(async (content = templateText) => {
    if (!content.trim()) return;
    try {
      await navigator.clipboard.writeText(content);
      setTemplateNotice("Copied to clipboard");
    } catch {
      setTemplateNotice("Copy failed. Select the text and copy it manually.");
    }
    window.setTimeout(() => setTemplateNotice(null), 1800);
  }, [templateText]);

  const selectPromptTemplate = useCallback((templateId: string) => {
    const template = promptTemplates.find((candidate) => candidate.id === templateId);
    if (!template) return;
    setSelectedTemplateId(template.id);
    setTemplateText(template.content);
    void copyTemplateText(template.content);
  }, [copyTemplateText, promptTemplates]);

  const addEditedTemplate = useCallback(() => {
    const content = templateText.trim();
    if (!content) return;
    const requestedName = window.prompt("Name this prompt template", selectedTemplate ? `${selectedTemplate.name} copy` : "My Studio prompt");
    const name = requestedName?.trim();
    if (!name) return;
    const template: StudioPromptTemplate = {
      id: `custom-${crypto.randomUUID()}`,
      name: name.slice(0, 80),
      content,
      builtIn: false,
    };
    setCustomTemplates((current) => [...current, template]);
    setSelectedTemplateId(template.id);
    setTemplateText(template.content);
    setTemplateNotice("Added to templates");
    window.setTimeout(() => setTemplateNotice(null), 1800);
  }, [selectedTemplate, templateText]);

  const rerunFrom = useCallback(async (message: StudioMessage) => {
    if (message.role !== "user" || isStreaming) return;
    const index = messages.findIndex((item) => item.id === message.id);
    if (index < 0) return;
    const response = await fetch(`/api/ai/chat-history?afterId=${message.id}&mode=${STUDIO_MODE}`, { method: "DELETE" });
    if (!response.ok) {
      setError("Later messages could not be cleared.");
      return;
    }
    const next = messages.slice(0, index + 1);
    setMessages(next);
    await runRequest(next);
  }, [isStreaming, messages, runRequest]);

  const startNewConversation = useCallback(async () => {
    if (messages.length > 0 && !window.confirm("Start a new Studio conversation? The current history, context, attachments, and conversation instructions will be cleared.")) return;
    discardStoppedResponseRef.current = true;
    requestControllerRef.current?.abort();
    const response = await fetch(`/api/ai/chat-history?documentId=${documentId}&mode=${STUDIO_MODE}`, { method: "DELETE" });
    if (!response.ok) {
      setError("The conversation could not be cleared.");
      return;
    }
    setMessages([]);
    setContextRefs([]);
    setContextAttachments([]);
    setForceContextRefresh(false);
    setConversationInstructions("");
    setConversationInstructionsLocked(false);
    window.localStorage.removeItem(contextStorageKey(documentId));
    window.localStorage.removeItem(instructionStorageKey(documentId));
    window.localStorage.removeItem(instructionLockStorageKey(documentId));
    const nextConversationId = crypto.randomUUID();
    setStudioConversationId(nextConversationId);
    window.localStorage.setItem(conversationStorageKey(documentId), nextConversationId);
    setError(null);
  }, [documentId, messages.length]);

  const filteredPickerTabs = availableTabs.filter((tab) =>
    `${tab.title} ${tab.type}`.toLowerCase().includes(pickerSearch.toLowerCase())
  );

  const renderedContextRefs = contextRefs
    .map((ref) => ({ ref, tab: tabs.find((tab) => tab.id === ref.tabId) }))
    .filter((item): item is { ref: ContextRef; tab: TabRow } => Boolean(item.tab));

  const detach = useCallback(() => {
    const popup = window.open(
      `/doc/${documentId}/studio?view=detached`,
      `plotpix-document-studio-${documentId}`,
      "popup=yes,width=1320,height=900,resizable=yes,scrollbars=yes"
    );
    if (!popup) {
      setError("Your browser blocked the Studio window. Allow pop-ups for Writer and try again.");
      return;
    }
    popup.focus();
    onDetached?.();
  }, [documentId, onDetached]);

  const canvasMessages = messages.filter(
    (message) => message.role === "assistant" && messageCanvas(message),
  );
  const activeCanvasMessage = activeCanvasMessageId
    ? messages.find((message) => message.id === activeCanvasMessageId) ?? null
    : null;
  const activeCanvas = activeCanvasMessage ? messageCanvas(activeCanvasMessage) : null;
  const defaultCanvasTab = selectDefaultStudioCanvasTab(tabs);

  const workOnCanvasBeat = useCallback((canvas: StudioCanvas, beatId: string) => {
    const context = getCanvasBeatContext(activeCanvasMessageId ?? "canvas", canvas, beatId);
    if (!context) return;
    const causes = context.causes.map((item) => item.label).join("; ") || "none shown";
    const effects = context.effects.map((item) => item.label).join("; ") || "none shown";
    const setupPayoffs = context.setupPayoffs.map((item) => item.label).join("; ") || "none shown";
    setInput(
      `Work on beat: ${context.label}\nBeat: ${context.body}\nCauses: ${causes}\nEffects: ${effects}\nSetup/payoff: ${setupPayoffs}\nHelp me strengthen this beat without changing the story's intent.`,
    );
    setActiveCanvasMessageId(null);
    setCanvasOpen(false);
    setSelectedCanvasBeatId(null);
    queueMicrotask(() => inputRef.current?.focus());
  }, [activeCanvasMessageId]);

  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 bg-background" aria-label="Document Studio">
      <div ref={containerRef} className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 shrink-0 items-center justify-between gap-4 border-b border-border px-5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-5 w-5 text-indigo-600" aria-hidden="true" />
            <div className="min-w-0"><h1 className="truncate text-base font-semibold text-foreground">Document Studio</h1><p className="truncate text-[11px] text-muted-foreground">Context stays with this document{detached ? " · Detached window" : ""}</p></div>
          </div>
          <div className="flex items-center gap-2">
            {!detached && (
              <button
                type="button"
                onClick={detach}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Open in new window</span>
              </button>
            )}
            <button
              type="button"
              onClick={startNewConversation}
              className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">New conversation</span>
            </button>
            <button
              type="button"
              onClick={() => setPanelOpen((open) => !open)}
              aria-label={panelOpen ? "Close agent panel" : "Open agent panel"}
              aria-expanded={panelOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground xl:hidden"
            >
              {panelOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <nav className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border bg-background px-4 sm:px-6" aria-label="Studio view">
          <button type="button" onClick={() => { setCanvasOpen(false); setActiveCanvasMessageId(null); setSelectedCanvasBeatId(null); }} aria-pressed={!canvasOpen} className={`min-h-9 rounded-md px-3 text-xs font-semibold ${!canvasOpen ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-200" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>Conversation</button>
          <button type="button" onClick={() => { const latest = canvasMessages[canvasMessages.length - 1]; setCanvasOpen(true); setActiveCanvasMessageId(latest?.id ?? null); setSelectedCanvasBeatId(null); }} aria-pressed={canvasOpen} className={`min-h-9 rounded-md px-3 text-xs font-semibold ${canvasOpen ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-200" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>Canvas</button>
        </nav>

        {activeCanvas ? (
          <StudioCanvasView
            canvas={activeCanvas}
            selectedBeatId={selectedCanvasBeatId}
            onBack={() => { setCanvasOpen(false); setActiveCanvasMessageId(null); setSelectedCanvasBeatId(null); }}
            onSelectBeat={setSelectedCanvasBeatId}
            onAskBeat={(beatId) => workOnCanvasBeat(activeCanvas, beatId)}
          />
        ) : canvasOpen ? (
          <div className="flex min-h-0 flex-1 items-center justify-center bg-muted/25 p-6">
            <div className="w-full max-w-xl rounded-xl border border-border bg-card p-6 text-center">
              <h2 className="text-base font-semibold text-foreground">{defaultCanvasTab ? "Visualize your existing plots" : "Add story context to begin"}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{defaultCanvasTab ? `Story Visualizer will use ${selectDefaultStudioCanvasTabs(tabs).length > 1 ? "the existing episode tabs" : defaultCanvasTab.title} from this document.` : "Canvas needs Microdrama Plots, Predefined Episodes, or story context you select."}</p>
              {defaultCanvasTab ? (
                <button type="button" disabled={isStreaming} onClick={() => void handleSubmit("Visualize the story spine, characters, and story threads.")} className="mt-4 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{isStreaming ? "Creating story map…" : "Create story map"}</button>
              ) : (
                <button type="button" onClick={() => { setPanelOpen(true); setPickerOpen(true); }} className="mt-4 rounded-md border border-border px-4 py-2 text-xs font-semibold">Add context</button>
              )}
              {error && <p role="alert" className="mt-3 text-xs text-red-500">{error}</p>}
            </div>
          </div>
        ) : <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto bg-muted/25">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-8">
            {!historyLoaded && <p className="text-center text-sm text-muted-foreground">Loading Studio conversation…</p>}
            {messages.map((message) => {
              const isUser = message.role === "user";
              const isEditing = editingId === message.id;
              const editColumns = Math.min(72, Math.max(22, ...editingValue.split("\n").map((line) => line.length)));
              return (
                <article key={message.id} className={`group flex w-full flex-col ${isUser ? "items-end" : "items-start"}`}>
                  <div className="mb-1.5 flex items-center gap-2 px-1 text-[11px] text-muted-foreground">
                    <span>
                      {isUser ? "You" : "Studio"}
                      {!isUser && message.receipt?.studioTurn?.generationStatus === "stopped" ? " - Stopped" : ""}
                    </span>
                    <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
                  </div>
                  <div
                    className={isEditing
                      ? `w-fit min-w-72 max-w-[86%] rounded-xl border p-3 ${isUser ? "border-indigo-400 bg-slate-100 dark:bg-slate-800" : "border-indigo-400 bg-card"}`
                      : isUser
                        ? "max-w-[78%] rounded-2xl bg-slate-100 px-4 py-3 text-sm leading-6 text-slate-950 dark:bg-slate-800 dark:text-slate-50"
                        : "w-full max-w-3xl px-1 text-sm leading-6 text-foreground"
                    }
                  >
                    {isEditing ? (
                      <div className="space-y-3">
                        <textarea
                          autoFocus
                          value={editingValue}
                          onChange={(event) => setEditingValue(event.target.value)}
                          cols={editColumns}
                          onKeyDown={(event) => {
                            if (event.key === "Escape") {
                              event.preventDefault();
                              setEditingId(null);
                            }
                            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                              event.preventDefault();
                              void saveEdit(message);
                            }
                          }}
                          rows={Math.min(10, Math.max(2, editingValue.split("\n").length))}
                          aria-label={`Edit ${isUser ? "your" : "Studio"} message`}
                          className="block max-h-72 min-h-16 max-w-full resize-y bg-transparent px-1 py-0 text-sm leading-6 text-foreground outline-none"
                        />
                        <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3">
                          <span className="text-[10px] text-muted-foreground">Ctrl/⌘ + Enter to save</span>
                          <div className="flex gap-2">
                            <button type="button" onClick={() => setEditingId(null)} className="min-h-9 rounded-md px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">Cancel</button>
                            <button type="button" onClick={() => void saveEdit(message)} disabled={!editingValue.trim()} className="min-h-9 rounded-md bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">Save</button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap">{message.content}</div>
                    )}
                  </div>
                  {!isUser && message.receipt && (
                    <details className="mt-2 max-w-3xl rounded-md border border-border/70 bg-background px-3 py-2 text-[11px] text-muted-foreground">
                      <summary className="cursor-pointer select-none font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
                        {message.receipt.sources.length} active {message.receipt.sources.length === 1 ? "source" : "sources"}
                        {message.receipt.contextDisposition ? ` · context ${message.receipt.contextDisposition}` : ""}
                        {message.receipt.conversationInstructionVersion ? " · conversation instructions active" : ""}
                      </summary>
                      <div className="mt-2 space-y-1 border-t border-border/70 pt-2">
                        {message.receipt.sources.length === 0 && <p>No document or attachment context was supplied.</p>}
                        {message.receipt.sources.map((source) => (
                          <p key={`${source.type}:${source.id}:${source.contentVersion}`} className="break-words">
                            {source.title} · {source.type === "document_tab" ? "document tab" : "attachment"} · {source.contentVersion.slice(0, 10)}
                          </p>
                        ))}
                        {message.receipt.conversationInstructionVersion && (
                          <p>
                            Conversation instructions · {message.receipt.conversationInstructionsLocked ? "locked" : "editable"} · {message.receipt.conversationInstructionVersion.slice(0, 10)}
                          </p>
                        )}
                        {message.receipt.promptProvenance && (
                          <p>
                            System prompt · {message.receipt.promptProvenance.version} · {message.receipt.promptProvenance.source}{message.receipt.promptProvenance.hash ? ` · ${message.receipt.promptProvenance.hash.slice(0, 10)}` : ""}
                          </p>
                        )}
                        {message.receipt.requestHash && <p>Request · {message.receipt.requestHash.slice(0, 10)}</p>}
                        {message.receipt.studioLineage?.linked.length ? (
                          <p>
                            Plot lineage Â· Episode {message.receipt.studioLineage.linked.map((item) => item.episodeNumber).join(", ")} captured
                          </p>
                        ) : null}
                      </div>
                    </details>
                  )}
                  {!isEditing && (
                    <div className={`mt-1 flex items-center gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 ${isUser ? "justify-end" : "justify-start"}`}>
                      <button type="button" onClick={() => { setEditingId(message.id); setEditingValue(message.content); }} aria-label="Edit message" title="Edit" className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"><Pencil className="h-3.5 w-3.5" aria-hidden="true" /></button>
                      {isUser && <button type="button" onClick={() => void rerunFrom(message)} disabled={isStreaming} aria-label="Rerun from this message" title="Rerun" className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /></button>}
                      <button type="button" onClick={() => void copyMessage(message)} aria-label={copiedId === message.id ? "Message copied" : "Copy message"} title={copiedId === message.id ? "Copied" : "Copy"} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">{copiedId === message.id ? <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}</button>
                      <button type="button" onClick={() => void deleteMessage(message)} aria-label="Delete this message and later messages" title="Delete from here" className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-950/30"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button>
                    </div>
                  )}
                </article>
              );
            })}

            {isStreaming && (
              <article className="flex w-full flex-col items-start" aria-live="polite">
                <div className="mb-1.5 px-1 text-[11px] text-muted-foreground">Studio</div>
                <div className="w-full max-w-3xl px-1 text-sm leading-6 text-foreground">
                  {streamingText ? <div className="whitespace-pre-wrap">{streamingText}</div> : <span className="animate-pulse text-muted-foreground">Thinking…</span>}
                </div>
              </article>
            )}
            {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</div>}
          </div>
        </div>}

        <div
          onMouseDown={handleResizeStart}
          className={activeCanvas ? "hidden" : "group flex h-2.5 shrink-0 cursor-ns-resize select-none items-center justify-center bg-muted transition-colors hover:bg-indigo-100 dark:hover:bg-indigo-900/40"}
          title="Drag to resize"
          aria-label="Resize Studio message box"
        >
          <div className="h-0.5 w-8 rounded-full bg-border transition-colors group-hover:bg-indigo-400" />
        </div>

        <footer style={{ height: inputPanelHeight }} className={activeCanvas ? "hidden" : "shrink-0 border-t border-border bg-background px-4 py-3 sm:px-6"}>
          <div className="mx-auto flex h-full max-w-4xl flex-col rounded-xl border border-border bg-card shadow-sm focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100 dark:focus-within:ring-indigo-950">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                if (event.target.value.endsWith("@")) setPickerOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Ask Studio to review, plan, compare, or rewrite…"
              className="block min-h-0 w-full flex-1 resize-none rounded-t-xl bg-transparent px-4 pt-4 text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
            <div className="flex items-center justify-between gap-3 px-3 pb-3">
              <button type="button" onClick={() => setPickerOpen(true)} className="inline-flex min-h-10 items-center gap-2 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                <Plus className="h-4 w-4" aria-hidden="true" /> Add context
              </button>
              <div className="flex items-center gap-3">
                <span className="hidden text-[11px] text-muted-foreground sm:inline">Ctrl/⌘ + Enter</span>
                {isStreaming && (
                  <button type="button" onClick={stopGeneration} aria-label="Stop generating" title="Stop generating" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
                    <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  </button>
                )}
                <button type="button" onClick={() => void handleSubmit()} disabled={!input.trim() || isStreaming} aria-label="Send message" className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </footer>
      </div>

      <aside className={activeCanvas ? "hidden" : `${panelOpen ? "flex" : "hidden"} absolute inset-y-0 right-0 z-20 w-80 shrink-0 flex-col border-l border-border bg-card shadow-xl xl:static xl:flex xl:shadow-none`} aria-label="Agent configuration">
        <div className="flex min-h-16 items-center justify-between border-b border-border px-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Studio setup</h2>
            <p className="text-[11px] text-muted-foreground">Persists for this conversation</p>
          </div>
          <button type="button" onClick={() => setPanelOpen(false)} aria-label="Close agent panel" className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted xl:hidden"><X className="h-4 w-4" /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <section className="border-b border-border pb-5">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Agent</p>
            <div className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border border-border bg-background px-3">
              <span className="text-sm font-medium text-foreground">{DEFAULT_STUDIO_AGENT.label}</span>
              <span className="rounded-full bg-muted px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Default</span>
            </div>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">{DEFAULT_STUDIO_AGENT.description}</p>
          </section>

          <section className="border-b border-border py-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Context</h3>
                <p className="mt-1 text-xs text-muted-foreground">Reference-only tabs and attachments</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setForceContextRefresh(true)}
                  disabled={forceContextRefresh || (contextRefs.length === 0 && contextAttachments.length === 0 && !conversationInstructions.trim())}
                  title="Send the current context snapshot with the next message"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> {forceContextRefresh ? "Queued" : "Refresh"}
                </button>
                <button type="button" onClick={() => setPickerOpen(true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted"><Plus className="h-3.5 w-3.5" /> Add</button>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {renderedContextRefs.length === 0 && contextAttachments.length === 0 && (
                <p className="rounded-md border border-dashed border-border bg-background px-3 py-4 text-center text-xs text-muted-foreground">
                  No context added yet.
                </p>
              )}
              {renderedContextRefs.map(({ ref, tab }) => (
                <div key={contextRefKey(ref)} className="rounded-md border border-border bg-background p-3">
                  <div className="flex items-start gap-2">
                    <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <div className="min-w-0 flex-1"><p className="truncate text-xs font-medium text-foreground">{tab.title}</p><p className="mt-0.5 truncate text-[10px] text-muted-foreground">Entire tab</p></div>
                    <button type="button" onClick={() => removeContext(ref)} aria-label={`Remove ${tab.title} from context`} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
                  </div>
                </div>
              ))}
              {contextAttachments.map((attachment) => (
                <div key={attachment.id} className="rounded-md border border-border bg-background p-3">
                  <div className="flex items-start gap-2">
                    <Paperclip className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <div className="min-w-0 flex-1"><p className="truncate text-xs font-medium text-foreground">{attachment.name}</p><p className="mt-0.5 truncate text-[10px] text-muted-foreground">{formatAttachmentSize(attachment.size)}</p></div>
                    <button type="button" onClick={() => setContextAttachments((current) => current.filter((item) => item.id !== attachment.id))} aria-label={`Remove ${attachment.name} from context`} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="border-b border-border py-5">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Prompt templates</h3>
            <p className="mt-1 text-xs text-muted-foreground">Only templates saved by writers appear here.</p>
            </div>
            <label htmlFor="studio-prompt-template" className="mt-4 block text-xs font-medium text-foreground">Template</label>
            <select
              id="studio-prompt-template"
              value={selectedTemplateId}
              onChange={(event) => selectPromptTemplate(event.target.value)}
              disabled={promptTemplates.length === 0}
              className="mt-1.5 min-h-11 w-full rounded-md border border-border bg-background px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              {promptTemplates.length === 0 && <option value="">No saved templates</option>}
              {promptTemplates.map((template) => (
                <option key={template.id} value={template.id}>{template.name}</option>
              ))}
            </select>
            <label htmlFor="studio-prompt-template-text" className="mt-3 block text-xs font-medium text-foreground">Prompt text</label>
            <textarea
              id="studio-prompt-template-text"
              value={templateText}
              onChange={(event) => setTemplateText(event.target.value)}
              rows={7}
              className="mt-1.5 w-full resize-y rounded-md border border-border bg-background p-3 text-xs leading-5 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => void copyTemplateText()} disabled={!templateText.trim()} className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40">
                <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copy
              </button>
              <button type="button" onClick={addEditedTemplate} disabled={!templateHasChanges} className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-indigo-600 px-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add to templates
              </button>
            </div>
            <p className="mt-2 min-h-4 text-[11px] text-muted-foreground" aria-live="polite">
              {templateNotice ?? (templateHasChanges ? "Edited text can be saved as a new template." : "The last selected template stays visible here.")}
            </p>
          </section>

          <section className="py-5">
            <button type="button" onClick={() => setInstructionsOpen((open) => !open)} aria-expanded={instructionsOpen} className="flex min-h-10 w-full items-center justify-between text-left">
              <span><span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Instructions</span><span className="mt-1 block text-xs text-muted-foreground">Your persistent conversation rules</span></span>
              <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${instructionsOpen ? "rotate-180" : ""}`} />
            </button>
            {instructionsOpen && (
              <div className="mt-3 space-y-4">
                <div>
                  <label htmlFor="studio-conversation-instructions" className="mb-1.5 block text-xs font-medium text-foreground">For this conversation</label>
                  <textarea id="studio-conversation-instructions" aria-describedby="studio-conversation-instructions-help" value={conversationInstructions} onChange={(event) => setConversationInstructions(event.target.value)} rows={5} placeholder="Add constraints, tone, or output preferences…" className="w-full resize-y rounded-md border border-border bg-background p-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" />
                  <p id="studio-conversation-instructions-help" className="mt-1.5 text-[11px] leading-4 text-muted-foreground">These instructions apply until you start a new conversation.</p>
                  <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border bg-background px-3 py-2 focus-within:ring-2 focus-within:ring-indigo-500">
                    <input type="checkbox" checked={conversationInstructionsLocked} onChange={(event) => setConversationInstructionsLocked(event.target.checked)} disabled={!conversationInstructions.trim()} className="h-4 w-4 rounded border-border text-indigo-600 disabled:opacity-40" />
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-foreground">Lock these instructions</span>
                      <span className="block text-[10px] leading-4 text-muted-foreground">Studio asks before following a conflicting request.</span>
                    </span>
                  </label>
                </div>
              </div>
            )}
          </section>
        </div>
      </aside>

      {pickerOpen && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="context-picker-title" onMouseDown={(event) => { if (event.target === event.currentTarget) setPickerOpen(false); }}>
          <div className="flex max-h-[78vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
            <header className="flex items-center justify-between gap-4 border-b border-border px-5 py-4">
              <div><h2 id="context-picker-title" className="text-base font-semibold text-foreground">Add context</h2><p className="mt-1 text-xs text-muted-foreground">Add whole document tabs or text files.</p></div>
              <button type="button" onClick={() => setPickerOpen(false)} aria-label="Close context picker" className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
            </header>
            <div className="space-y-3 border-b border-border p-4">
              <input ref={attachmentInputRef} type="file" multiple accept={ACCEPTED_ATTACHMENT_TYPES} onChange={(event) => void addAttachments(event.target.files)} className="sr-only" />
              <button type="button" onClick={() => attachmentInputRef.current?.click()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-dashed border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-muted">
                <Paperclip className="h-4 w-4" aria-hidden="true" /> Attach files
              </button>
              <p className="text-[11px] text-muted-foreground">TXT, Markdown, CSV, JSON, SRT, or VTT. Up to 1 MB each.</p>
              <label className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><span className="sr-only">Search document tabs</span><input autoFocus value={pickerSearch} onChange={(event) => setPickerSearch(event.target.value)} placeholder="Search tabs…" className="min-h-11 w-full rounded-md border border-border bg-background pl-10 pr-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" /></label>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {filteredPickerTabs.map((tab) => {
                const isSelected = contextRefs.some((ref) => ref.tabId === tab.id);
                return (
                  <div key={tab.id} className="mb-2 flex items-center gap-3 rounded-lg border border-border bg-background p-3">
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-foreground">{tab.title}</p><p className="text-[11px] text-muted-foreground">{tab.type === "custom" ? "Workbook page" : "Document tab"}</p></div>
                    {isSelected ? (
                      <button type="button" onClick={() => removeContext({ tabId: tab.id })} className="min-h-9 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-muted">Remove</button>
                    ) : (
                      <button type="button" onClick={() => addContext({ tabId: tab.id })} className="min-h-9 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-muted">Add</button>
                    )}
                  </div>
                );
              })}
            </div>
            <footer className="flex items-center justify-between gap-3 border-t border-border px-5 py-3"><span className="text-xs text-muted-foreground">{contextRefs.length + contextAttachments.length} added</span><button type="button" onClick={() => { setPickerOpen(false); inputRef.current?.focus(); }} className="min-h-10 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-500">Done</button></footer>
          </div>
        </div>
      )}
    </section>
  );
}
