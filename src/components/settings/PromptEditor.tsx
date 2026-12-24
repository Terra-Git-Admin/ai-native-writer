"use client";

import { useEffect, useState } from "react";

interface Prompt {
  id: string;
  label: string;
  content: string;
  updatedAt: string;
}

export default function PromptEditor({ onClose }: { onClose: () => void }) {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const response = await fetch("/api/prompts");
      if (!response.ok || cancelled) return;
      const rows = (await response.json()) as Prompt[];
      if (cancelled) return;
      setPrompts(rows);
      setSelectedId(rows[0]?.id ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = prompts.find((prompt) => prompt.id === selectedId);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div>
          <h3 className="font-semibold">Prompt Registry</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Read-only · managed in code</p>
        </div>
        <button
          type="button"
          aria-label="Close prompt registry"
          onClick={onClose}
          className="grid h-10 w-10 place-items-center rounded-md text-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          &times;
        </button>
      </div>

      <div className="border-b border-border px-4 py-3">
        <label className="block text-xs font-medium text-muted-foreground">
          Active prompt
          <select
            value={selectedId ?? ""}
            onChange={(event) => setSelectedId(event.target.value)}
            className="mt-2 min-h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {prompts.map((prompt) => (
              <option key={prompt.id} value={prompt.id}>{prompt.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-4">
        {selected ? (
          <>
            <p className="mb-2 text-xs text-muted-foreground">{selected.id}</p>
            <textarea
              value={selected.content}
              readOnly
              aria-label={`${selected.label} prompt content`}
              className="min-h-0 flex-1 cursor-default resize-none rounded-lg border border-border bg-muted px-3 py-2 font-mono text-xs leading-relaxed text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No active prompts found.</p>
        )}
      </div>
    </div>
  );
}
