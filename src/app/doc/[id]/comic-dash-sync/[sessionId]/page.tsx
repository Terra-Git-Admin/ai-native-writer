import { notFound, redirect } from "next/navigation";

import { comicDashReverseSyncEnabled } from "@/lib/comic-dash-sync/feature";

export default async function Page({ params }: { params: Promise<{ id: string; sessionId: string }> }) {
  if (!comicDashReverseSyncEnabled()) notFound();
  const { id, sessionId } = await params;
  redirect(`/doc/${id}?comicDashSync=${encodeURIComponent(sessionId)}`);
}

