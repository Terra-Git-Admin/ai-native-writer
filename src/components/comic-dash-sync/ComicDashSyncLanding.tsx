"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function ComicDashSyncLanding({ documentId }: { documentId: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("Preparing your Comic Dash changes…");

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const savedRaw = sessionStorage.getItem(`comic-dash-sync:${documentId}`);
    let saved: { comicDashSyncId?: string; code?: string } = {};
    try { saved = savedRaw ? JSON.parse(savedRaw) : {}; } catch { sessionStorage.removeItem(`comic-dash-sync:${documentId}`); }
    const comicDashSyncId = params.get("sync") ?? saved.comicDashSyncId ?? null;
    const code = params.get("code") ?? saved.code ?? null;
    window.history.replaceState(null, "", window.location.pathname);
    if (!comicDashSyncId || !code) {
      queueMicrotask(() => setMessage("This sync link is incomplete. Create a new Sync to Writer link in Comic Dash."));
      return;
    }
    fetch(`/api/documents/${documentId}/comic-dash-sync/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comicDashSyncId, code }),
    })
      .then(async (response) => {
        const body = await response.json();
        if (response.status === 401) {
          sessionStorage.setItem(`comic-dash-sync:${documentId}`, JSON.stringify({ comicDashSyncId, code }));
          window.location.assign(`/login?callbackUrl=${encodeURIComponent(window.location.pathname)}`);
          return;
        }
        if (!response.ok) throw new Error(body.error || "The sync could not be opened.");
        sessionStorage.removeItem(`comic-dash-sync:${documentId}`);
        router.replace(`/doc/${documentId}?comicDashSync=${encodeURIComponent(body.sessionId)}`);
      })
      .catch((error) => setMessage(error instanceof Error ? error.message : "The sync could not be opened."));
  }, [documentId, router]);

  return (
    <main className="min-h-screen bg-stone-50 px-6 py-20 text-stone-900">
      <div className="mx-auto max-w-xl rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-700">Comic Dash → Writer</p>
        <h1 className="mt-3 text-2xl font-semibold">Review before anything changes</h1>
        <p className="mt-3 text-sm leading-6 text-stone-600">{message}</p>
      </div>
    </main>
  );
}

