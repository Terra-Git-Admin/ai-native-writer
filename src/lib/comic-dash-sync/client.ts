import "server-only";

import { comicDashPackageBindingIssue, validateComicDashSyncPackage } from "./contracts";
import type { ComicDashSyncPackage } from "./types";

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

export class ComicDashSyncError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly retryAfter: string | null = null
  ) {
    super(message);
  }
}

export type ComicDashImportStatus = "imported" | "pending" | "not_imported";

export interface ComicDashImportStatusResult {
  exportId: string;
  writerSectionUid: string;
  status: ComicDashImportStatus;
  importedAt: string | null;
}

function baseUrl(): string {
  const value = process.env.COMIC_DASH_WRITER_SYNC_BASE_URL?.replace(/\/$/, "");
  if (!value) throw new Error("Comic Dash reverse sync is not configured.");
  return value;
}

async function readLimited(response: Response): Promise<string> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new ComicDashSyncError("Comic Dash sync package is too large.", 413, "PACKAGE_TOO_LARGE");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    bytes += next.value.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new ComicDashSyncError("Comic Dash sync package is too large.", 413, "PACKAGE_TOO_LARGE");
    }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

async function comicDashRequest(path: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json; charset=utf-8",
      ...init.headers,
    },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const raw = await readLimited(response);
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new ComicDashSyncError("Comic Dash returned an invalid JSON response.", 502, "INVALID_UPSTREAM_RESPONSE");
  }
  if (!response.ok) {
    const error = (payload as { error?: { code?: unknown; message?: unknown }; message?: unknown })?.error;
    const code = typeof error?.code === "string" ? error.code : `HTTP_${response.status}`;
    const message = typeof error?.message === "string"
      ? error.message
      : typeof (payload as { message?: unknown })?.message === "string"
        ? String((payload as { message?: unknown }).message)
        : `Comic Dash returned HTTP ${response.status}.`;
    throw new ComicDashSyncError(message, response.status, code, response.headers.get("retry-after"));
  }
  return payload;
}

function isSafeNetworkFailure(cause: unknown): boolean {
  if (cause instanceof ComicDashSyncError) return false;
  if (cause instanceof TypeError) return true;
  return cause instanceof Error && ["AbortError", "TimeoutError"].includes(cause.name);
}

async function withOneSafeRetry<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (cause) {
    if (!isSafeNetworkFailure(cause)) throw cause;
    return operation();
  }
}

export async function redeemComicDashPackage(input: {
  syncId: string;
  code: string;
  documentId: string;
  idempotencyKey: string;
}): Promise<ComicDashSyncPackage> {
  const envelope = await withOneSafeRetry(() => comicDashRequest(`/writer-sync-exports/${encodeURIComponent(input.syncId)}/redeem`, {
    method: "POST",
    headers: { "Idempotency-Key": input.idempotencyKey },
    body: JSON.stringify({
      code: input.code,
      redeemer: { service: "ai-native-writer", documentId: input.documentId },
    }),
  }));
  const data = (envelope as { data?: unknown })?.data;
  const pkg = validateComicDashSyncPackage(data);
  const bindingIssue = comicDashPackageBindingIssue(pkg, {
    syncId: input.syncId,
    writerDocumentId: input.documentId,
  });
  if (bindingIssue === "sync_id_mismatch") {
    throw new ComicDashSyncError("Comic Dash returned a package for a different sync.", 502, "INVALID_UPSTREAM_RESPONSE");
  }
  if (bindingIssue === "writer_document_mismatch") {
    throw new ComicDashSyncError("This Comic Dash sync cannot be redeemed for this Writer document.", 422, "SOURCE_MAPPING_INVALID");
  }
  return pkg;
}

export async function getComicDashRevision(input: { scriptId: string; syncId: string; code: string }): Promise<string> {
  const envelope = await comicDashRequest(`/story-board/${encodeURIComponent(input.scriptId)}/writer-sync-revision`, {
    method: "GET",
    headers: {
      "X-Writer-Sync-Id": input.syncId,
      "X-Writer-Sync-Code": input.code,
    },
  });
  const revision = (envelope as { data?: { currentRevision?: unknown } })?.data?.currentRevision;
  if (typeof revision !== "string" || !revision) throw new ComicDashSyncError("Comic Dash revision response is invalid.", 502, "INVALID_UPSTREAM_RESPONSE");
  return revision;
}

export async function getComicDashImportStatus(input: {
  exportId: string;
  writerSectionUid: string;
}): Promise<ComicDashImportStatusResult> {
  const envelope = await withOneSafeRetry(() => comicDashRequest(
    `/writer-exports/${encodeURIComponent(input.exportId)}/import-status?writerSectionUid=${encodeURIComponent(input.writerSectionUid)}`,
    { method: "GET" }
  ));
  const data = (envelope as { success?: unknown; data?: Record<string, unknown> })?.data;
  const status = data?.status;
  const importedAt = data?.importedAt;
  if (
    (envelope as { success?: unknown }).success !== true
    || data?.exportId !== input.exportId
    || data?.writerSectionUid !== input.writerSectionUid
    || !["imported", "pending", "not_imported"].includes(String(status))
    || !(importedAt === null || typeof importedAt === "string")
  ) {
    throw new ComicDashSyncError("Comic Dash import status response is invalid.", 502, "INVALID_UPSTREAM_RESPONSE");
  }
  return {
    exportId: input.exportId,
    writerSectionUid: input.writerSectionUid,
    status: status as ComicDashImportStatus,
    importedAt: importedAt as string | null,
  };
}
