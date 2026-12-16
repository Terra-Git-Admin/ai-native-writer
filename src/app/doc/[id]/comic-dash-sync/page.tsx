import ComicDashSyncLanding from "@/components/comic-dash-sync/ComicDashSyncLanding";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ComicDashSyncLanding documentId={id} />;
}

