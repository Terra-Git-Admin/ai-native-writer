"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, Loader2 } from "lucide-react";

export default function StudioLandingPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const open = async () => {
      try {
        const listResponse = await fetch("/api/studio/workspaces");
        const list = await listResponse.json();
        if (!listResponse.ok) throw new Error(list.error || "Studio could not be loaded.");
        let id = Array.isArray(list) && list.find((item) => item.status === "active")?.id;
        if (!id) {
          const createResponse = await fetch("/api/studio/workspaces", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          const created = await createResponse.json();
          if (!createResponse.ok) throw new Error(created.error || "Studio conversation could not be created.");
          id = created.id;
        }
        if (!cancelled) router.replace(`/studio/c/${id}`);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Studio could not be loaded.");
      }
    };
    void open();
    return () => { cancelled = true; };
  }, [router]);
  return <main className="flex min-h-screen items-center justify-center p-8 text-sm text-muted-foreground">{error ? <span className="text-red-600">{error}</span> : <><Loader2 className="mr-2 h-4 w-4 animate-spin" /><Bot className="mr-2 h-4 w-4" />Opening Studio…</>}</main>;
}
