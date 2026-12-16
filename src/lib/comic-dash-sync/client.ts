import "server-only";

import { validateComicDashSyncPackage } from "./contracts";
import type { ComicDashSyncPackage } from "./types";

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

function configuration() {
  const baseUrl = process.env.COMIC_DASH_WRITER_SYNC_BASE_URL?.replace(/\/$/, "");
  const token = process.env.COMIC_DASH_WRITER_SYNC_TOKEN;
  if (!baseUrl || !token) throw new Error("Comic Dash reverse sync is not configured.");
  return { baseUrl, token };
}

async function comicDashRequest(path: string, init: RequestInit): Promise<unknown> {
  const { baseUrl, token } = configuration();
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json; charset=utf-8",
      ...init.headers,
    },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const raw = await response.text();
  if (raw.length > MAX_RESPONSE_BYTES) throw new Error("Comic Dash sync package is too large.");
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error("Comic Dash returned an invalid JSON response.");
  }
  if (!response.ok) {
    const message = (payload as { error?: { message?: string }; message?: string })?.error?.message
      ?? (payload as { message?: string })?.message
      ?? `Comic Dash returned HTTP ${response.status}.`;
    throw new Error(message);
  }
  return payload;
}

export async function redeemComicDashPackage(input: {
  syncId: string;
  code: string;
  documentId: string;
  idempotencyKey: string;
}): Promise<ComicDashSyncPackage> {
  const envelope = await comicDashRequest(`/writer-sync-exports/${encodeURIComponent(input.syncId)}/redeem`, {
    method: "POST",
    headers: { "Idempotency-Key": input.idempotencyKey },
    body: JSON.stringify({
      code: input.code,
      redeemer: { service: "ai-native-writer", documentId: input.documentId },
    }),
  });
  const data = (envelope as { data?: unknown })?.data;
  return validateComicDashSyncPackage(data);
}

export async function getComicDashRevision(scriptId: string): Promise<string> {
  const envelope = await comicDashRequest(`/story-board/${encodeURIComponent(scriptId)}/writer-sync-revision`, {
    method: "GET",
  });
  const revision = (envelope as { data?: { currentRevision?: unknown } })?.data?.currentRevision;
  if (typeof revision !== "string" || !revision) throw new Error("Comic Dash revision response is invalid.");
  return revision;
}

