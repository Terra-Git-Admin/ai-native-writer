"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type { StudioPromptTemplate } from "@/lib/ai/studio-prompt-templates";
import StudioCanvasView from "@/components/ai/StudioCanvasView";
import {
  buildStudioRequestMessages,
  classifyStudioRequestIntent,
  selectDefaultStudioCanvasTab,
  selectDefaultStudioCanvasTabs,
  studioContextFingerprintPayload,
  tiptapJsonToStudioText,
  type StudioContextSourceSnapshot,
  type StudioContextState,
} from "@/lib/ai/studio-conversation";
import {
  getCanvasBeatContext,
  isStudioCanvas,
  type SelectedCanvasBeatContext,
  type StudioCanvas,
} from "@/lib/ai/studio-canvas";

type StudioModel = {
  id: string;
  label: string;
  provider: string;
  thinking?: boolean;
};

const EMPTY_STUDIO_TABS: StudioTab[] = [];
const EMPTY_STUDIO_MODELS: StudioModel[] = [];

function uniqueStudioModels(items: StudioModel[]) {
  return Array.from(new Map(items.map((item) => [item.id, item])).values());
}
type StudioTab = {
  id: string;
  documentId?: string;
  documentTitle?: string;
  title: string;
  type: string;
  content: string | null;
  sequenceNumber?: number | null;
  updatedAt?: string | Date | null;
};
type StudioMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  metadata: string | null;
  createdAt: string;
};
type ContextRef = {
  id: string;
  documentId: string;
  documentTitle: string;
  tabId: string;
  tabTitle: string;
  tabType: string;
  content: string | null;
  updatedAt: string;
};
type ContextAttachment = {
  id: string;
  name: string;
  content: string;
  size: number;
};
type Workspace = {
  id: string;
  scope: "global" | "document";
  documentId: string | null;
  title: string;
  draftText: string;
  instructions: string;
  instructionsLocked: boolean;
  activeRunId: string | null;
};
type WorkspacePayload = {
  workspace: Workspace;
  messages: StudioMessage[];
  contextRefs: ContextRef[];
  activeRun?: { id: string; status: string; partialOutput?: string } | null;
};

type Props = {
  scope: "global" | "document";
  workspaceId?: string;
  documentId?: string;
  tabs?: StudioTab[];
  models?: StudioModel[];
  modelId?: string;
  thinking?: boolean;
  detached?: boolean;
  onSetModel?: (id: string) => void;
  onDetached?: () => void;
  onNewGlobalConversation?: () => void;
};

const MAX_ATTACHMENT_SIZE = 1024 * 1024;
const MAX_ATTACHMENTS = 5;
const ACCEPTED_ATTACHMENT_TYPES =
  ".txt,.md,.markdown,.csv,.tsv,.json,.srt,.vtt,text/plain,text/markdown,text/csv,application/json";
const CUSTOM_TEMPLATES_STORAGE_KEY = "ai-studio-prompt-templates-v1";
const SELECTED_TEMPLATE_STORAGE_KEY = "ai-studio-selected-prompt-template-v1";
const TEMPLATE_TEXT_STORAGE_KEY = "ai-studio-selected-prompt-text-v2";

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function messageMetadata(
  message: StudioMessage,
): Record<string, unknown> | undefined {
  if (!message.metadata) return undefined;
  try {
    const parsed = JSON.parse(message.metadata);
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function messageCanvas(message: StudioMessage): StudioCanvas | null {
  const canvas = messageMetadata(message)?.studioCanvas;
  return isStudioCanvas(canvas) ? canvas : null;
}

export default function UnifiedStudioWorkspace({
  scope,
  workspaceId,
  documentId,
  tabs = EMPTY_STUDIO_TABS,
  models: suppliedModels = EMPTY_STUDIO_MODELS,
  modelId: suppliedModelId,
  thinking = true,
  detached = false,
  onSetModel,
  onDetached,
  onNewGlobalConversation,
}: Props) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [messages, setMessages] = useState<StudioMessage[]>([]);
  const [contextRefs, setContextRefs] = useState<ContextRef[]>([]);
  const [contextAttachments, setContextAttachments] = useState<
    ContextAttachment[]
  >([]);
  const [forceContextRefresh, setForceContextRefresh] = useState(false);
  const [input, setInput] = useState("");
  const [instructions, setInstructions] = useState("");
  const [instructionsLocked, setInstructionsLocked] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(detached);
  const [contextOpen, setContextOpen] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(true);
  const [customTemplates, setCustomTemplates] = useState<
    StudioPromptTemplate[]
  >([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [templateText, setTemplateText] = useState("");
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const [documents, setDocuments] = useState<
    Array<{ id: string; title: string }>
  >([]);
  const [pickerDocumentId, setPickerDocumentId] = useState(documentId ?? "");
  const [pickerTabs, setPickerTabs] = useState<StudioTab[]>(tabs);
  const [models, setModels] = useState<StudioModel[]>(() =>
    uniqueStudioModels(suppliedModels),
  );
  const [internalModelId, setInternalModelId] = useState(suppliedModelId ?? "");
  const [thinkingEnabled, setThinkingEnabled] = useState(thinking);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeCanvasMessageId, setActiveCanvasMessageId] = useState<
    string | null
  >(null);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [selectedCanvasBeatId, setSelectedCanvasBeatId] = useState<
    string | null
  >(null);
  const [selectedCanvasBeat, setSelectedCanvasBeat] =
    useState<SelectedCanvasBeatContext | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const currentWorkspaceIdRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const draftSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef("");
  const instructionsRef = useRef("");
  const instructionsLockedRef = useRef(false);
  const promptTemplates = customTemplates;
  const selectedTemplate =
    promptTemplates.find((template) => template.id === selectedTemplateId) ??
    null;
  const templateHasChanges =
    Boolean(templateText.trim()) &&
    templateText.trim() !== selectedTemplate?.content.trim();
  const resolvedModelId =
    suppliedModelId ||
    internalModelId ||
    models[0]?.id ||
    "gemini-3.1-pro-preview";

  const persistWorkspaceState = useCallback(
    async (id: string, keepalive = false) => {
    await fetch(`/api/studio/workspaces/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        draftText: inputRef.current,
        instructions: instructionsRef.current,
        instructionsLocked: instructionsLockedRef.current,
      }),
      keepalive,
    });
    },
    [],
  );

  const loadWorkspace = useCallback(
    async (id: string) => {
    const response = await fetch(`/api/studio/workspaces/${id}`);
    const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Studio could not be loaded.");
    const payload = data as WorkspacePayload;
    const previousId = currentWorkspaceIdRef.current;
    if (previousId && previousId !== payload.workspace.id) {
      await persistWorkspaceState(previousId, true);
    }
    currentWorkspaceIdRef.current = payload.workspace.id;
    setWorkspace(payload.workspace);
    setMessages(payload.messages);
      const latestMessage = payload.messages[payload.messages.length - 1];
      const latestCanvas = latestMessage ? messageCanvas(latestMessage) : null;
      setActiveCanvasMessageId(latestCanvas ? latestMessage.id : null);
      setCanvasOpen(Boolean(latestCanvas));
      setSelectedCanvasBeatId(null);
      setSelectedCanvasBeat(null);
    setContextRefs(payload.contextRefs);
    setInput(payload.workspace.draftText || "");
    setInstructions(payload.workspace.instructions || "");
    setInstructionsLocked(Boolean(payload.workspace.instructionsLocked));
    setActiveRunId(payload.activeRun?.id ?? null);
    return payload;
    },
    [persistWorkspaceState],
  );

  const subscribe = useCallback(
    (runId: string) => {
    eventSourceRef.current?.close();
    setActiveRunId(runId);
    setStreamingText("");
    const source = new EventSource(`/api/studio/runs/${runId}/stream`);
    eventSourceRef.current = source;
    source.addEventListener("token", (event) => {
      const chunk = JSON.parse((event as MessageEvent).data) as string;
      setStreamingText((current) => current + chunk);
    });
    source.addEventListener("snapshot", (event) => {
      const content = JSON.parse((event as MessageEvent).data) as string;
      setStreamingText(content);
    });
    const finish = async () => {
      source.close();
      if (eventSourceRef.current === source) eventSourceRef.current = null;
      setStreamingText("");
      setActiveRunId(null);
        if (currentWorkspaceIdRef.current)
          await loadWorkspace(currentWorkspaceIdRef.current);
    };
    source.addEventListener("done", () => void finish());
    source.addEventListener("cancelled", () => void finish());
    source.addEventListener("error", (event) => {
      if (source.readyState === EventSource.CLOSED) return;
      const messageEvent = event as MessageEvent;
      if (messageEvent.data) {
        try {
          const data = JSON.parse(messageEvent.data) as { reason?: string };
          setError(data.reason || "Studio response failed.");
        } catch {
          setError("Studio response failed.");
        }
        source.close();
        if (eventSourceRef.current === source) eventSourceRef.current = null;
        setActiveRunId(null);
          if (currentWorkspaceIdRef.current)
            void loadWorkspace(currentWorkspaceIdRef.current);
      }
    });
    },
    [loadWorkspace],
  );

  useEffect(() => {
    let cancelled = false;
    const start = async () => {
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
      setActiveRunId(null);
      setStreamingText("");
      setLoading(true);
      setError(null);
      try {
        let id = workspaceId;
        if (scope === "document") {
          const response = await fetch(`/api/studio/document/${documentId}`);
          const data = await response.json();
          if (!response.ok)
            throw new Error(
              data.error || "Document Studio could not be loaded.",
            );
          id = data.id;
        }
        if (!id) throw new Error("Studio conversation is missing.");
        const payload = await loadWorkspace(id);
        if (!cancelled && payload.activeRun?.id)
          subscribe(payload.activeRun.id);
      } catch (cause) {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Studio could not be loaded.",
          );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void start();
    return () => {
      cancelled = true;
    };
  }, [documentId, loadWorkspace, scope, subscribe, workspaceId]);

  useEffect(() => {
    if (suppliedModels.length)
      return setModels(uniqueStudioModels(suppliedModels));
    fetch("/api/ai/models")
      .then((response) => response.json())
      .then((data) => {
        const available = Array.isArray(data) ? data : data.models;
        if (Array.isArray(available)) {
          setModels(uniqueStudioModels(available));
          setInternalModelId((current) => current || available[0]?.id || "");
        }
      })
      .catch(() => {});
  }, [suppliedModels]);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const savedCustom = JSON.parse(
          window.localStorage.getItem(CUSTOM_TEMPLATES_STORAGE_KEY) ?? "[]",
        ) as StudioPromptTemplate[];
        const validCustom = Array.isArray(savedCustom)
          ? savedCustom
              .filter(
                (template) =>
                  template?.id && template?.name && template?.content,
              )
              .map((template) => ({ ...template, builtIn: false }))
          : [];
        const available = validCustom;
        const savedId = window.localStorage.getItem(
          SELECTED_TEMPLATE_STORAGE_KEY,
        );
        const selected =
          available.find((template) => template.id === savedId) ??
          available[0] ??
          null;
        setCustomTemplates(validCustom);
        setSelectedTemplateId(selected?.id ?? "");
        setTemplateText(
          selected
            ? selected.id === savedId
              ? (window.localStorage.getItem(TEMPLATE_TEXT_STORAGE_KEY) ??
                selected.content)
              : selected.content
            : "",
        );
      } catch {
        setCustomTemplates([]);
      } finally {
        setTemplatesLoaded(true);
      }
    });
  }, []);

  useEffect(() => {
    if (!templatesLoaded) return;
    window.localStorage.setItem(
      CUSTOM_TEMPLATES_STORAGE_KEY,
      JSON.stringify(customTemplates),
    );
    if (selectedTemplateId) {
      window.localStorage.setItem(
        SELECTED_TEMPLATE_STORAGE_KEY,
        selectedTemplateId,
      );
      window.localStorage.setItem(TEMPLATE_TEXT_STORAGE_KEY, templateText);
    } else {
      window.localStorage.removeItem(SELECTED_TEMPLATE_STORAGE_KEY);
      window.localStorage.removeItem(TEMPLATE_TEXT_STORAGE_KEY);
    }
  }, [customTemplates, selectedTemplateId, templateText, templatesLoaded]);

  useEffect(() => () => eventSourceRef.current?.close(), []);
  useEffect(() => {
    inputRef.current = input;
  }, [input]);
  useEffect(() => {
    instructionsRef.current = instructions;
  }, [instructions]);
  useEffect(() => {
    instructionsLockedRef.current = instructionsLocked;
  }, [instructionsLocked]);
  useEffect(
    () => () => {
    const id = currentWorkspaceIdRef.current;
    if (!id) return;
    void persistWorkspaceState(id, true);
    },
    [persistWorkspaceState],
  );
  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, streamingText]);

  useEffect(() => {
    if (!contextOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [contextOpen]);

  useEffect(() => {
    if (!workspace) return;
    if (draftSaveRef.current) clearTimeout(draftSaveRef.current);
    draftSaveRef.current = setTimeout(() => {
      void fetch(`/api/studio/workspaces/${workspace.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftText: input }),
      });
    }, 300);
    return () => {
      if (draftSaveRef.current) clearTimeout(draftSaveRef.current);
    };
  }, [input, workspace]);

  useEffect(() => {
    if (scope !== "global" || !contextOpen || documents.length) return;
    fetch("/api/documents")
      .then((response) => response.json())
      .then((data) => setDocuments(Array.isArray(data) ? data : []))
      .catch(() => setError("Documents could not be loaded."));
  }, [contextOpen, documents.length, scope]);

  const openDocumentInPicker = useCallback(
    async (id: string) => {
    setPickerDocumentId(id);
    if (scope === "document") return setPickerTabs(tabs);
    const response = await fetch(`/api/documents/${id}/tabs`);
    const data = await response.json();
      if (!response.ok)
        return setError(data.error || "Document tabs could not be loaded.");
      const documentTitle =
        documents.find((item) => item.id === id)?.title || "Document";
      setPickerTabs(
        (data as StudioTab[]).map((tab) => ({
          ...tab,
          documentId: id,
          documentTitle,
        })),
      );
    },
    [documents, scope, tabs],
  );

  const toggleContext = useCallback(
    async (tab: StudioTab) => {
    if (!workspace) return;
    const selectedIds = contextRefs.map((item) => item.tabId);
    const nextIds = selectedIds.includes(tab.id)
      ? selectedIds.filter((id) => id !== tab.id)
      : [...selectedIds, tab.id];
    const response = await fetch(`/api/studio/workspaces/${workspace.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contextTabIds: nextIds }),
    });
    const data = await response.json();
      if (!response.ok)
        return setError(data.error || "Context could not be updated.");
    await loadWorkspace(workspace.id);
    },
    [contextRefs, loadWorkspace, workspace],
  );

  const saveSetup = useCallback(async () => {
    if (!workspace) return;
    const response = await fetch(`/api/studio/workspaces/${workspace.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instructions, instructionsLocked }),
    });
    if (!response.ok) setError("Studio instructions could not be saved.");
  }, [instructions, instructionsLocked, workspace]);

  const addAttachments = useCallback(
    async (files: FileList | null) => {
    if (!files?.length) return;
      const remainingSlots = Math.max(
        0,
        MAX_ATTACHMENTS - contextAttachments.length,
      );
    const selectedFiles = Array.from(files).slice(0, remainingSlots);
      if (!selectedFiles.length)
        return setError(`You can attach up to ${MAX_ATTACHMENTS} files.`);
    const next: ContextAttachment[] = [];
    for (const file of selectedFiles) {
      if (file.size > MAX_ATTACHMENT_SIZE) {
        setError(`${file.name} is larger than 1 MB.`);
        continue;
      }
      const content = (await file.text()).trim();
      if (!content) {
        setError(`${file.name} is empty.`);
        continue;
      }
        next.push({
          id: `${file.name}-${file.size}-${file.lastModified}`,
          name: file.name,
          content,
          size: file.size,
        });
    }
    setContextAttachments((current) => {
      const known = new Set(current.map((attachment) => attachment.id));
        return [
          ...current,
          ...next.filter((attachment) => !known.has(attachment.id)),
        ];
    });
    if (attachmentInputRef.current) attachmentInputRef.current.value = "";
    },
    [contextAttachments.length],
  );

  const selectPromptTemplate = useCallback(
    (id: string) => {
    const selected = customTemplates.find((template) => template.id === id);
    if (!selected) return;
    setSelectedTemplateId(selected.id);
    setTemplateText(selected.content);
      void navigator.clipboard
        .writeText(selected.content)
        .then(() => setTemplateNotice("Template copied."))
        .catch(() => setTemplateNotice("Template selected."));
    },
    [customTemplates],
  );

  const copyTemplateText = useCallback(async () => {
    if (!templateText.trim()) return;
    await navigator.clipboard.writeText(templateText);
    setTemplateNotice("Prompt text copied.");
  }, [templateText]);

  const addEditedTemplate = useCallback(() => {
    if (!templateHasChanges) return;
    const name = window.prompt("Name this prompt template")?.trim();
    if (!name) return;
    const template: StudioPromptTemplate = {
      id: `custom-${crypto.randomUUID()}`,
      name,
      content: templateText.trim(),
      builtIn: false,
    };
    setCustomTemplates((current) => [...current, template]);
    setSelectedTemplateId(template.id);
    setTemplateNotice("Template added.");
  }, [templateHasChanges, templateText]);

  const submit = useCallback(
    async (overrideContent?: string, historyOverride?: StudioMessage[]) => {
    const content = (overrideContent ?? input).trim();
    if (!workspace || !content || activeRunId) return;
    setError(null);
    const requestIntent = classifyStudioRequestIntent(content);
    const snapshots: StudioContextSourceSnapshot[] = [];
    for (const ref of contextRefs) {
      const text = tiptapJsonToStudioText(ref.content).trim();
      if (!text || (requestIntent === "visualize" && text === ref.tabTitle.trim())) continue;
      snapshots.push({
        id: ref.tabId,
          title:
            scope === "global"
              ? `${ref.documentTitle} / ${ref.tabTitle}`
              : ref.tabTitle,
        type: "document_tab",
        sourceKind: ref.tabType,
        content: text,
        contentVersion: await sha256(text),
      });
    }
    for (const attachment of contextAttachments) {
      snapshots.push({
        id: attachment.id,
        title: attachment.name,
        type: "attachment",
        content: attachment.content,
        contentVersion: await sha256(attachment.content),
      });
    }
    let autoSelectedCanvasSource = false;
    if (
      requestIntent === "visualize" &&
      snapshots.length === 0 &&
      scope === "document"
    ) {
      for (const tab of selectDefaultStudioCanvasTabs(tabs)) {
        const text = tiptapJsonToStudioText(tab.content).trim();
        snapshots.push({
          id: tab.id,
          title: tab.title,
          type: "document_tab",
          sourceKind: tab.type,
          content: text,
          contentVersion: await sha256(text),
        });
        autoSelectedCanvasSource = true;
      }
    }
    if (requestIntent === "visualize" && snapshots.length === 0) {
      setError("Add Microdrama Plots, Predefined Episodes, or selected story context to create a story map.");
      setCanvasOpen(true);
      return;
    }
    const trimmedInstructions = instructions.trim();
    const instructionVersion = trimmedInstructions
      ? await sha256(`${instructionsLocked}:${trimmedInstructions}`)
      : null;
      const fingerprint = await sha256(
        studioContextFingerprintPayload({
      conversationInstructionVersion: instructionVersion,
      conversationInstructionsLocked: instructionsLocked,
      sources: snapshots,
        }),
      );
    const contextState: StudioContextState = {
      fingerprint,
      conversationInstructions: trimmedInstructions,
      conversationInstructionVersion: instructionVersion,
      conversationInstructionsLocked: instructionsLocked,
      sources: snapshots,
    };
    const userMetadata = {
      conversationInstructionVersion: instructionVersion,
      conversationInstructionsLocked: instructionsLocked,
      sources: snapshots,
      contextFingerprint: fingerprint,
      contextDisposition: autoSelectedCanvasSource
        ? "auto_selected_plot"
        : forceContextRefresh
          ? "updated"
          : "reused",
      studioContext: contextState,
        ...(selectedCanvasBeat
          ? {
              selectedCanvasBeat: {
                canvasMessageId: selectedCanvasBeat.canvasMessageId,
                beatId: selectedCanvasBeat.beatId,
                label: selectedCanvasBeat.label,
              },
              selectedCanvasBeatContext: selectedCanvasBeat,
            }
          : {}),
    };
    const requestMessages = buildStudioRequestMessages([
      ...(historyOverride ?? messages).map((message) => ({
        role: message.role,
        content: message.content,
          contextState: messageMetadata(message)?.studioContext as
            | StudioContextState
            | undefined,
          canvasBeatContext: messageMetadata(message)
            ?.selectedCanvasBeatContext as
            | SelectedCanvasBeatContext
            | undefined,
      })),
        {
          role: "user",
          content,
          contextState,
          canvasBeatContext: selectedCanvasBeat ?? undefined,
        },
    ]);
    const response = await fetch("/api/studio/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId: workspace.id,
        modelId: resolvedModelId,
        thinking: thinkingEnabled,
        idempotencyKey: crypto.randomUUID(),
        request: {
          messages: requestMessages,
          userContent: content,
          userMetadata,
          requestIntent,
        },
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      if (data.runId) subscribe(data.runId);
      return setError(data.error || "Studio response could not be started.");
    }
    setInput("");
      setSelectedCanvasBeat(null);
    setForceContextRefresh(false);
      setMessages((current) => [
        ...current,
        {
      id: data.userMessageId,
      role: "user",
      content,
      metadata: JSON.stringify(userMetadata),
      createdAt: new Date().toISOString(),
        },
      ]);
    subscribe(data.id);
    },
    [
      activeRunId,
      contextAttachments,
      contextRefs,
      forceContextRefresh,
      input,
      instructions,
      instructionsLocked,
      messages,
      resolvedModelId,
      scope,
      selectedCanvasBeat,
      subscribe,
      tabs,
      thinkingEnabled,
      workspace,
    ],
  );

  const mutateMessageHistory = useCallback(
    async (
      message: StudioMessage,
      method: "PATCH" | "DELETE",
      body?: Record<string, unknown>,
    ) => {
    if (!workspace) return false;
      const response = await fetch(
        `/api/studio/workspaces/${workspace.id}/messages/${message.id}`,
        {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
        },
      );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(data.error || "The conversation could not be updated.");
      return false;
    }
    return true;
    },
    [workspace],
  );

  const saveEdit = useCallback(
    async (message: StudioMessage) => {
    const content = editingValue.trim();
    const index = messages.findIndex((item) => item.id === message.id);
    if (!content || index < 0) return;
    const laterCount = messages.length - index - 1;
      if (
        laterCount > 0 &&
        !window.confirm(
          `Saving this edit will remove ${laterCount} later ${laterCount === 1 ? "message" : "messages"}. Continue?`,
        )
      )
        return;
      if (!(await mutateMessageHistory(message, "PATCH", { content }))) return;
      setMessages((current) =>
        current
          .slice(0, index + 1)
          .map((item) =>
            item.id === message.id ? { ...item, content } : item,
          ),
      );
    setEditingId(null);
    },
    [editingValue, messages, mutateMessageHistory],
  );

  const deleteMessage = useCallback(
    async (message: StudioMessage) => {
    const index = messages.findIndex((item) => item.id === message.id);
    if (index < 0) return;
    const laterCount = messages.length - index - 1;
      if (
        laterCount > 0 &&
        !window.confirm(
          `Delete this message and ${laterCount} later ${laterCount === 1 ? "message" : "messages"}?`,
        )
      )
        return;
      if (!(await mutateMessageHistory(message, "DELETE"))) return;
    setMessages((current) => current.slice(0, index));
    },
    [messages, mutateMessageHistory],
  );

  const copyMessage = useCallback(async (message: StudioMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      window.setTimeout(
        () =>
          setCopiedId((current) => (current === message.id ? null : current)),
        1500,
      );
    } catch {
      setError("The message could not be copied.");
    }
  }, []);

  const rerunFrom = useCallback(
    async (message: StudioMessage) => {
    if (message.role !== "user" || activeRunId) return;
    const index = messages.findIndex((item) => item.id === message.id);
    if (index < 0) return;
      if (!(await mutateMessageHistory(message, "DELETE"))) return;
    const history = messages.slice(0, index);
    setMessages(history);
    await submit(message.content, history);
    },
    [activeRunId, messages, mutateMessageHistory, submit],
  );

  const stop = useCallback(async () => {
    if (!activeRunId) return;
    await fetch(`/api/studio/runs/${activeRunId}/stop`, { method: "POST" });
  }, [activeRunId]);

  const detach = useCallback(async () => {
    if (!workspace) return;
    const url =
      scope === "global"
      ? `/studio/c/${workspace.id}?view=detached`
      : `/doc/${workspace.documentId}/studio?view=detached`;
    const popup = window.open(
      "about:blank",
      `plotpix-studio-${workspace.id}`,
      "popup=yes,width=1320,height=900,resizable=yes,scrollbars=yes",
    );
    if (!popup)
      return setError(
        "Your browser blocked the Studio window. Allow pop-ups for Writer and try again.",
      );
    try {
      await persistWorkspaceState(workspace.id, true);
    } catch {
      setError("The latest Studio draft could not be saved before detaching.");
    } finally {
      popup.location.replace(url);
      popup.focus();
      onDetached?.();
    }
  }, [onDetached, persistWorkspaceState, scope, workspace]);

  const resetDocumentStudio = useCallback(async () => {
    if (!workspace || scope !== "document") return;
    if (
      !window.confirm(
        "Start a new document Studio conversation? The current conversation, context, and instructions will be cleared.",
      )
    )
      return;
    const response = await fetch(
      `/api/studio/workspaces/${workspace.id}/reset`,
      { method: "POST" },
    );
    const data = await response.json();
    if (!response.ok)
      return setError(data.error || "Document Studio could not be reset.");
    await loadWorkspace(workspace.id);
  }, [loadWorkspace, scope, workspace]);

  const openCanvas = useCallback((messageId: string) => {
    setCanvasOpen(true);
    setActiveCanvasMessageId(messageId);
    setSelectedCanvasBeatId(null);
    setSelectedCanvasBeat(null);
  }, []);

  const askAboutCanvasBeat = useCallback(
    (messageId: string, beatId: string) => {
      const message = messages.find((candidate) => candidate.id === messageId);
      const canvas = message ? messageCanvas(message) : null;
      if (!canvas) return;
      const context = getCanvasBeatContext(messageId, canvas, beatId);
      if (!context) return;
      setSelectedCanvasBeat(context);
      setSelectedCanvasBeatId(null);
      setActiveCanvasMessageId(null);
      setCanvasOpen(false);
    },
    [messages],
  );

  const retryCanvas = useCallback(
    (message: StudioMessage) => {
      const index = messages.findIndex(
        (candidate) => candidate.id === message.id,
      );
      const userMessage =
        index > 0
          ? [...messages.slice(0, index)]
              .reverse()
              .find((candidate) => candidate.role === "user")
          : null;
      if (userMessage) void rerunFrom(userMessage);
    },
    [messages, rerunFrom],
  );

  const availablePickerTabs =
    scope === "document"
      ? tabs.filter((tab) => tab.type !== "ai_studio")
      : pickerTabs.filter((tab) => tab.type !== "ai_studio");
  const defaultCanvasTab =
    scope === "document" ? selectDefaultStudioCanvasTab(tabs) : null;
  const canvasMessages = messages.filter(
    (message) => message.role === "assistant" && messageCanvas(message),
  );
  const activeCanvasMessage = activeCanvasMessageId
    ? messages.find((message) => message.id === activeCanvasMessageId)
    : null;
  const activeCanvas = activeCanvasMessage
    ? messageCanvas(activeCanvasMessage)
    : null;

  if (loading)
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading Studio…
      </div>
    );
  if (!workspace)
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-red-600">
        {error || "Studio is unavailable."}
      </div>
    );

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-1 bg-background"
      aria-label={scope === "global" ? "Global Studio" : "Document Studio"}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 shrink-0 items-center justify-between gap-4 border-b border-border px-5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Bot
              className="h-5 w-5 shrink-0 text-indigo-600"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-foreground">
                {scope === "global" ? "Global Studio" : "Document Studio"}
              </h1>
              <p
                className="truncate text-[11px] text-muted-foreground"
                title={workspace.title}
              >
                {scope === "global"
                  ? `Global Studio · Across documents · ${workspace.title}`
                  : "Document Studio · Context stays with this document"}
                {detached ? " · Detached window" : ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="global-studio-model" className="sr-only">
              Generation model
            </label>
            <select
              id="global-studio-model"
              value={resolvedModelId}
              onChange={(event) => {
                setInternalModelId(event.target.value);
                onSetModel?.(event.target.value);
              }}
              className="hidden max-w-44 rounded-lg border border-border bg-muted px-2 py-1.5 text-xs text-foreground focus:border-indigo-300 focus:outline-none md:block"
            >
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.label}
                </option>
              ))}
            </select>
            <label className="hidden cursor-pointer select-none items-center gap-1.5 text-xs text-muted-foreground lg:flex">
              <input
                type="checkbox"
                checked={thinkingEnabled}
                onChange={(event) => setThinkingEnabled(event.target.checked)}
                className="h-3.5 w-3.5 rounded border-border text-indigo-600 focus:ring-indigo-500"
              />
              Thinking
            </label>
            <div className="mx-1 hidden h-5 w-px bg-border lg:block" />
            {scope === "global" && onNewGlobalConversation && (
              <button
                type="button"
                onClick={onNewGlobalConversation}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">New conversation</span>
              </button>
            )}
            {scope === "document" && (
              <button
                type="button"
                onClick={() => void resetDocumentStudio()}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">New conversation</span>
              </button>
            )}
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
              onClick={() => setSetupOpen((value) => !value)}
              aria-label={
                setupOpen ? "Close Studio setup" : "Open Studio setup"
              }
              aria-expanded={setupOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground xl:hidden"
            >
              {setupOpen ? (
                <PanelRightClose className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        <nav
          className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border bg-background px-4 sm:px-6"
          aria-label="Studio view"
        >
            <button
              type="button"
              onClick={() => {
                setCanvasOpen(false);
                setActiveCanvasMessageId(null);
                setSelectedCanvasBeatId(null);
              }}
              aria-pressed={!canvasOpen}
              className={`min-h-9 cursor-pointer rounded-md px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${!canvasOpen ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-200" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
            >
              Conversation
            </button>
            <button
              type="button"
              onClick={() => {
                const latest = canvasMessages[canvasMessages.length - 1];
                if (latest) openCanvas(latest.id);
                else {
                  setCanvasOpen(true);
                  setActiveCanvasMessageId(null);
                  setSelectedCanvasBeatId(null);
                }
              }}
              aria-pressed={canvasOpen}
              className={`min-h-9 cursor-pointer rounded-md px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${canvasOpen ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-200" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
            >
              Canvas
            </button>
        </nav>

        {activeCanvas && activeCanvasMessage ? (
          <StudioCanvasView
            canvas={activeCanvas}
            selectedBeatId={selectedCanvasBeatId}
            onBack={() => {
              setCanvasOpen(false);
              setActiveCanvasMessageId(null);
              setSelectedCanvasBeatId(null);
            }}
            onSelectBeat={setSelectedCanvasBeatId}
            onAskBeat={(beatId) =>
              askAboutCanvasBeat(activeCanvasMessage.id, beatId)
            }
          />
        ) : canvasOpen ? (
          <div className="flex min-h-0 flex-1 items-center justify-center bg-muted/25 p-6">
            <div className="w-full max-w-xl rounded-xl border border-border bg-card p-6 text-center shadow-sm">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200">
                <FileText className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-foreground">
                {defaultCanvasTab
                  ? "Visualize your existing plots"
                  : "Add story context to begin"}
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                {defaultCanvasTab
                  ? `Story Visualizer will use ${selectDefaultStudioCanvasTabs(tabs).length > 1 ? "the existing episode tabs" : defaultCanvasTab.title} from this document to map the spine, characters, and story threads.`
                  : "Canvas needs generated Microdrama Plots, Predefined Episodes, or story context you select."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {defaultCanvasTab ? (
                  <button
                    type="button"
                    disabled={Boolean(activeRunId)}
                    onClick={() =>
                      void submit(
                        "Visualize the story spine, characters, and story threads.",
                      )
                    }
                    className="inline-flex min-h-10 items-center gap-2 rounded-md bg-indigo-600 px-4 text-xs font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {activeRunId ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-4 w-4" aria-hidden="true" />
                    )}
                    {activeRunId ? "Creating story map…" : "Create story map"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSetupOpen(true);
                      setContextOpen(true);
                    }}
                    className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border bg-background px-4 text-xs font-semibold text-foreground hover:bg-muted"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" /> Add context
                  </button>
                )}
              </div>
              {error && <p role="alert" className="mt-3 text-xs text-red-600 dark:text-red-400">{error}</p>}
              {defaultCanvasTab && (
                <p className="mt-3 text-[11px] text-muted-foreground">
                  Source: {selectDefaultStudioCanvasTabs(tabs).length > 1 ? "Existing episode tabs" : defaultCanvasTab.title} · Existing document content only
                </p>
              )}
            </div>
          </div>
        ) : (
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto bg-muted/25"
          >
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-8">
              {!messages.length && !activeRunId && (
                <div className="py-20 text-center">
                  <Bot className="mx-auto h-8 w-8 text-indigo-500" />
                  <h2 className="mt-4 text-lg font-semibold">
                    Start a Studio conversation
                  </h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Attach context when you need it, then ask Studio to review,
                    compare, plan, or rewrite.
                  </p>
                </div>
              )}
            {messages.map((message) => {
              const isUser = message.role === "user";
              const isEditing = editingId === message.id;
                const metadata = messageMetadata(message);
                const canvas = messageCanvas(message);
                const canvasFailed = metadata?.studioCanvasStatus === "failed";
                return (
                  <article
                    key={message.id}
                    className={`group flex flex-col ${isUser ? "items-end" : "items-start"}`}
                  >
                    <div className="mb-1.5 flex items-center gap-2 px-1 text-[11px] text-muted-foreground">
                      <span>{isUser ? "You" : "Studio"}</span>
                      <time dateTime={message.createdAt}>
                        {new Date(message.createdAt).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
            })}
                      </time>
                    </div>
                    <div
                      className={
                        isEditing
                          ? `w-fit min-w-72 max-w-[86%] rounded-xl border border-indigo-400 p-3 ${isUser ? "bg-slate-100 dark:bg-slate-800" : "bg-card"}`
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
                            onChange={(event) =>
                              setEditingValue(event.target.value)
                            }
                            onKeyDown={(event) => {
                              if (event.key === "Escape") setEditingId(null);
                              if (
                                event.key === "Enter" &&
                                (event.ctrlKey || event.metaKey)
                              ) {
                                event.preventDefault();
                                void saveEdit(message);
                              }
                            }}
                            rows={Math.min(
                              10,
                              Math.max(2, editingValue.split("\n").length),
                            )}
                            aria-label={`Edit ${isUser ? "your" : "Studio"} message`}
                            className="block max-h-72 min-h-16 w-full min-w-72 resize-y bg-transparent px-1 text-sm leading-6 text-foreground outline-none"
                          />
                          <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3">
                            <span className="text-[10px] text-muted-foreground">
                              Ctrl/⌘ + Enter to save
                            </span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="min-h-9 rounded-md px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => void saveEdit(message)}
                                disabled={!editingValue.trim()}
                                className="min-h-9 rounded-md bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                Save
                              </button>
          </div>
        </div>
                        </div>
                      ) : (
                        <div className="whitespace-pre-wrap">
                          {message.content}
                        </div>
                      )}
                    </div>
                    {!isEditing && canvas && (
                      <button
                        type="button"
                        onClick={() => openCanvas(message.id)}
                        className="mt-3 inline-flex min-h-10 cursor-pointer items-center rounded-md border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-200"
                      >
                        Open canvas · {canvas.beats.length} beats
                      </button>
                    )}
                    {!isEditing && canvasFailed && (
                      <button
                        type="button"
                        onClick={() => retryCanvas(message)}
                        disabled={Boolean(activeRunId)}
                        className="mt-3 inline-flex min-h-10 cursor-pointer items-center rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Retry canvas
                      </button>
                    )}
                    {!isEditing && (
                      <div
                        className={`mt-1 flex items-center gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 ${isUser ? "justify-end" : "justify-start"}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(message.id);
                            setEditingValue(message.content);
                          }}
                          aria-label="Edit message"
                          title="Edit"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        {isUser && (
                          <button
                            type="button"
                            onClick={() => void rerunFrom(message)}
                            disabled={Boolean(activeRunId)}
                            aria-label="Rerun from this message"
                            title="Rerun"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <RefreshCw
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void copyMessage(message)}
                          aria-label={
                            copiedId === message.id
                              ? "Message copied"
                              : "Copy message"
                          }
                          title={copiedId === message.id ? "Copied" : "Copy"}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          {copiedId === message.id ? (
                            <Check
                              className="h-3.5 w-3.5 text-emerald-500"
                              aria-hidden="true"
                            />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteMessage(message)}
                          aria-label="Delete this message and later messages"
                          title="Delete from here"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
              {activeRunId && (
                <article className="flex flex-col items-start">
                  <div className="mb-1 px-1 text-[11px] text-muted-foreground">
                    Studio · Running
                  </div>
                  <div className="w-full max-w-3xl whitespace-pre-wrap px-1 text-sm leading-6">
                    {streamingText || (
                      <span className="animate-pulse text-muted-foreground">
                        Thinking…
                      </span>
                    )}
                  </div>
                </article>
              )}
              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"
                >
                  {error}
                </div>
              )}
            </div>
          </div>
        )}

        <footer className="shrink-0 border-t border-border bg-background px-4 py-3 sm:px-6">
          <div className="mx-auto max-w-4xl rounded-xl border border-border bg-card shadow-sm focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100 dark:focus-within:ring-indigo-950">
            {selectedCanvasBeat && (
              <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2">
                <div className="min-w-0">
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-300">
                    Regarding this beat
                  </span>
                  <span className="block truncate text-xs font-medium text-foreground">
                    {selectedCanvasBeat.label}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCanvasBeat(null)}
                  aria-label={`Remove ${selectedCanvasBeat.label} from the message`}
                  className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
            <label htmlFor="studio-message" className="sr-only">
              Message Studio
            </label>
            <textarea
              id="studio-message"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void submit();
                }
              }}
              rows={4}
              placeholder="Ask Studio to review, plan, compare, or rewrite…"
              className="block min-h-24 w-full resize-y rounded-t-xl bg-transparent px-4 pt-4 text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
            <div className="flex items-center justify-between gap-3 px-3 pb-3">
              <button
                type="button"
                onClick={() => setContextOpen(true)}
                className="inline-flex min-h-10 items-center gap-2 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add context
                {contextRefs.length + contextAttachments.length
                  ? ` (${contextRefs.length + contextAttachments.length})`
                  : ""}
              </button>
              <div className="flex items-center gap-3">
                <span className="hidden text-[11px] text-muted-foreground sm:inline">
                  Ctrl/⌘ + Enter
                </span>
                {activeRunId && (
                  <button
                    type="button"
                    onClick={() => void stop()}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    aria-label="Stop generating"
                    title="Stop generating"
                  >
                    <Square
                      className="h-3.5 w-3.5 fill-current"
                      aria-hidden="true"
                    />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void submit()}
                  disabled={!input.trim() || Boolean(activeRunId)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label="Send message"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </footer>
      </div>

      <aside
        className={`${setupOpen ? "flex" : "hidden"} absolute inset-y-0 right-0 z-20 w-80 shrink-0 flex-col border-l border-border bg-card shadow-xl xl:static xl:flex xl:shadow-none`}
        aria-label="Agent configuration"
      >
        <div className="flex min-h-16 items-center justify-between border-b border-border px-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Studio setup
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Persists for this conversation
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSetupOpen(false)}
            aria-label="Close Studio setup"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground xl:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <section className="border-b border-border pb-5">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Agent
            </p>
            <div className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border border-border bg-background px-3">
              <span className="text-sm font-medium text-foreground">
                Default writer
              </span>
              <span className="rounded-full bg-muted px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Default
              </span>
            </div>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Uses your request with the context and instructions below.
            </p>
          </section>
          <section className="border-b border-border py-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Context
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Reference-only tabs and attachments
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setForceContextRefresh(true)}
                  disabled={
                    forceContextRefresh ||
                    (contextRefs.length === 0 &&
                      contextAttachments.length === 0 &&
                      !instructions.trim())
                  }
                  title="Send the current context snapshot with the next message"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {forceContextRefresh ? "Queued" : "Refresh"}
                </button>
                <button
                  type="button"
                  onClick={() => setContextOpen(true)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add
                </button>
              </div>
            </div>
            <div className="mt-4 space-y-2">
              {contextRefs.length === 0 && contextAttachments.length === 0 && (
                <p className="rounded-md border border-dashed border-border bg-background px-3 py-4 text-center text-xs text-muted-foreground">
                  No context added yet.
                </p>
              )}
              {contextRefs.map((ref) => (
                <div
                  key={ref.id}
                  className="flex items-start gap-2 rounded-md border border-border bg-background p-3 text-xs"
                >
                  <FileText
                    className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">
                      {ref.tabTitle}
                    </span>
                    {scope === "global" && (
                      <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                        {ref.documentTitle}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void toggleContext({
                        id: ref.tabId,
                        documentId: ref.documentId,
                        documentTitle: ref.documentTitle,
                        title: ref.tabTitle,
                        type: ref.tabType,
                        content: ref.content,
                        updatedAt: ref.updatedAt,
                      })
                    }
                    aria-label={`Remove ${ref.tabTitle} from context`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
              {contextAttachments.map((attachment) => (
                <div
                  key={attachment.id}
                  className="flex items-start gap-2 rounded-md border border-border bg-background p-3 text-xs"
                >
                  <Paperclip
                    className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">
                      {attachment.name}
                    </span>
                    <span className="mt-0.5 block text-[10px] text-muted-foreground">
                      {Math.max(1, Math.round(attachment.size / 1024))} KB
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setContextAttachments((current) =>
                        current.filter((item) => item.id !== attachment.id),
                      )
                    }
                    aria-label={`Remove ${attachment.name} from context`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </section>
          <section className="border-b border-border py-5">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Prompt templates
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Only templates saved by writers appear here.
              </p>
            </div>
            <label
              htmlFor="global-studio-prompt-template"
              className="mt-4 block text-xs font-medium text-foreground"
            >
              Template
            </label>
            <select
              id="global-studio-prompt-template"
              value={selectedTemplateId}
              onChange={(event) => selectPromptTemplate(event.target.value)}
              disabled={promptTemplates.length === 0}
              className="mt-1.5 min-h-11 w-full rounded-md border border-border bg-background px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {promptTemplates.length === 0 && (
                <option value="">No saved templates</option>
              )}
              {promptTemplates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
            <label
              htmlFor="global-studio-prompt-template-text"
              className="mt-3 block text-xs font-medium text-foreground"
            >
              Prompt text
            </label>
            <textarea
              id="global-studio-prompt-template-text"
              value={templateText}
              onChange={(event) => setTemplateText(event.target.value)}
              rows={7}
              className="mt-1.5 w-full resize-y rounded-md border border-border bg-background p-3 text-xs leading-5 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyTemplateText()}
                disabled={!templateText.trim()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy
              </button>
              <button
                type="button"
                onClick={addEditedTemplate}
                disabled={!templateHasChanges}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-indigo-600 px-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add to templates
              </button>
            </div>
            <p
              className="mt-2 min-h-4 text-[11px] text-muted-foreground"
              aria-live="polite"
            >
              {templateNotice ??
                (templateHasChanges
                  ? "Edited text can be saved as a new template."
                  : "The last selected template stays visible here.")}
            </p>
          </section>
          <section className="py-5">
            <button
              type="button"
              onClick={() => setInstructionsOpen((open) => !open)}
              aria-expanded={instructionsOpen}
              className="flex min-h-10 w-full items-center justify-between text-left"
            >
              <span>
                <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Instructions
                </span>
                <span
                  id="studio-instructions-help"
                  className="mt-1 block text-xs text-muted-foreground"
                >
                  Your persistent conversation rules
                </span>
              </span>
              <ChevronDown
                className={`h-4 w-4 text-muted-foreground transition-transform ${instructionsOpen ? "rotate-180" : ""}`}
                aria-hidden="true"
              />
            </button>
            {instructionsOpen && (
              <div className="mt-3">
                <label
                  htmlFor="studio-instructions"
                  className="block text-xs font-medium text-foreground"
                >
                  For this conversation
                </label>
                <textarea
                  id="studio-instructions"
                  aria-describedby="studio-instructions-help"
                  value={instructions}
                  onChange={(event) => setInstructions(event.target.value)}
                  onBlur={() => void saveSetup()}
                  rows={6}
                  className="mt-1.5 w-full resize-y rounded-md border border-border bg-background p-3 text-xs leading-5 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  placeholder="Add constraints, tone, or output preferences…"
                />
                <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border bg-background px-3 py-2 focus-within:ring-2 focus-within:ring-indigo-500">
                  <input
                    type="checkbox"
                    checked={instructionsLocked}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setInstructionsLocked(next);
                      if (workspace)
                        void fetch(`/api/studio/workspaces/${workspace.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            instructions,
                            instructionsLocked: next,
                          }),
                        });
                    }}
                    disabled={!instructions.trim()}
                    className="h-4 w-4 rounded border-border text-indigo-600 disabled:opacity-40"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-foreground">
                      Lock these instructions
                    </span>
                    <span className="block text-[10px] leading-4 text-muted-foreground">
                      Studio asks before following a conflicting request.
                    </span>
                  </span>
                </label>
              </div>
            )}
          </section>
        </div>
      </aside>

      {contextOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="global-context-picker-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setContextOpen(false);
          }}
        >
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-4">
              <div>
                <h2
                  id="global-context-picker-title"
                  className="text-base font-semibold text-foreground"
                >
                  Add context
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Add document tabs or text files to this conversation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setContextOpen(false)}
                aria-label="Close context picker"
                className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-2 border-b border-border p-4">
              <input
                ref={attachmentInputRef}
                type="file"
                multiple
                accept={ACCEPTED_ATTACHMENT_TYPES}
                onChange={(event) => void addAttachments(event.target.files)}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => attachmentInputRef.current?.click()}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-dashed border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-muted"
              >
                <Paperclip className="h-4 w-4" aria-hidden="true" />
                Attach files
              </button>
              <p className="text-[11px] text-muted-foreground">
                TXT, Markdown, CSV, JSON, SRT, or VTT. Up to 1 MB each.
              </p>
            </div>
            <div className="grid min-h-0 flex-1 md:grid-cols-[220px_1fr]">
              {scope === "global" && (
                <div className="max-h-56 overflow-y-auto border-b border-border p-3 md:max-h-none md:border-r md:border-b-0">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Documents
                  </p>
                  {documents.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => void openDocumentInPicker(doc.id)}
                      aria-pressed={pickerDocumentId === doc.id}
                      className={`mb-1 flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${pickerDocumentId === doc.id ? "bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-200" : "text-foreground hover:bg-muted"}`}
                    >
                      <FolderOpen
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{doc.title}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="overflow-y-auto p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Tabs
                </p>
                {!availablePickerTabs.length ? (
                  <p className="p-6 text-center text-sm text-muted-foreground">
                    {scope === "global" && !pickerDocumentId
                      ? "Choose a document."
                      : "No tabs available."}
                  </p>
                ) : (
                  availablePickerTabs.map((tab) => {
                    const selected = contextRefs.some(
                      (ref) => ref.tabId === tab.id,
                    );
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => void toggleContext(tab)}
                        aria-pressed={selected}
                        className="mb-2 flex min-h-11 w-full items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-left text-foreground hover:bg-muted"
                      >
                        <FileText
                          className="h-4 w-4 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {tab.title}
                        </span>
                        {selected && (
                          <>
                            <span className="sr-only">Selected</span>
                            <Check
                              className="h-4 w-4 text-indigo-600"
                              aria-hidden="true"
                            />
                          </>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
            <footer className="flex items-center justify-between gap-3 border-t border-border px-5 py-3">
              <span className="text-xs text-muted-foreground">
                {contextRefs.length + contextAttachments.length} added
              </span>
              <button
                type="button"
                onClick={() => setContextOpen(false)}
                className="min-h-10 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-500"
              >
                Done
              </button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
