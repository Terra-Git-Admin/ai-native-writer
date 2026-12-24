export interface ComicDashSyncLink {
  syncId: string;
  code: string;
}

export function parseComicDashSyncLink(value: string, writerDocumentId: string): ComicDashSyncLink {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Paste the complete Comic Dash sync link.");
  }
  if (parsed.searchParams.has("code")) {
    throw new Error("This link exposes its one-time code in the query string. Generate a new link in Comic Dash.");
  }
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const syncId = fragment.get("sync");
  const code = fragment.get("code");
  const pathDocumentId = parsed.pathname.match(/\/doc\/([^/]+)\/comic-dash-sync/)?.[1];
  if (!syncId || !code) {
    throw new Error("This link is missing its sync ID or one-time code. Generate a new link in Comic Dash.");
  }
  if (pathDocumentId && decodeURIComponent(pathDocumentId) !== writerDocumentId) {
    throw new Error("This link belongs to a different Writer document.");
  }
  return { syncId, code };
}
