import ComicDashSyncLanding from "@/components/comic-dash-sync/ComicDashSyncLanding";
import { comicDashReverseSyncEnabled } from "@/lib/comic-dash-sync/feature";
import { notFound } from "next/navigation";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (!comicDashReverseSyncEnabled()) notFound();
  const { id } = await params;
  return <ComicDashSyncLanding documentId={id} />;
}

