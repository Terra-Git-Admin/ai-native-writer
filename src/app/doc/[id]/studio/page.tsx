"use client";

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import AIStudioWorkspace from "@/components/ai/AIStudioWorkspace";
import type { TabRow } from "@/components/editor/TabRail";

type Model = { id: string; label: string; provider: string; thinking?: boolean };

export default function DetachedDocumentStudioPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const [tabs, setTabs] = useState<TabRow[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [modelId, setModelId] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    Promise.all([
      fetch(`/api/documents/${params.id}/tabs`).then((response) => response.json()),
      fetch("/api/ai/models").then((response) => response.json()),
    ]).then(([tabRows, modelRows]) => {
      setTabs(Array.isArray(tabRows) ? tabRows : []);
      const available = Array.isArray(modelRows) ? modelRows : modelRows.models;
      setModels(Array.isArray(available) ? available : []);
      setModelId(Array.isArray(available) ? available[0]?.id || "" : "");
    }).finally(() => setLoading(false));
  }, [params.id]);
  if (loading) return <main className="flex h-screen items-center justify-center text-sm text-muted-foreground">Loading Document Studio…</main>;
  return <main className="flex h-screen min-h-0"><AIStudioWorkspace documentId={params.id} tabs={tabs} models={models} modelId={modelId} thinking={true} onSetModel={setModelId} detached={searchParams.get("view") === "detached"} /></main>;
}
