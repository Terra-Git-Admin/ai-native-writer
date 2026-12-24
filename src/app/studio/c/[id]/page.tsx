"use client";

import { useParams, useSearchParams } from "next/navigation";
import GlobalStudioShell from "@/components/ai/GlobalStudioShell";

export default function GlobalStudioConversationPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  return <GlobalStudioShell conversationId={params.id} detached={searchParams.get("view") === "detached"} />;
}
