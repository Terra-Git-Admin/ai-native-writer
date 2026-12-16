import { redirect } from "next/navigation";

export default async function Page({ params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id, sessionId } = await params;
  redirect(`/doc/${id}?comicDashSync=${encodeURIComponent(sessionId)}`);
}

