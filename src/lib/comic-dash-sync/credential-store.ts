import { and, isNotNull, lte } from "drizzle-orm";

import { db } from "@/lib/db";
import { comicDashSyncRedemptions } from "@/lib/db/schema";

// Revision credentials are short-lived and are cleared lazily on ordinary sync
// traffic. This avoids a scheduler while ensuring expired secrets do not remain
// usable or persist indefinitely.
export async function cleanupExpiredComicDashCredentials(now = new Date()): Promise<number> {
  const result = await db.update(comicDashSyncRedemptions).set({
    encryptedSyncCode: null,
    updatedAt: now,
  }).where(and(
    isNotNull(comicDashSyncRedemptions.encryptedSyncCode),
    isNotNull(comicDashSyncRedemptions.revisionCredentialExpiresAt),
    lte(comicDashSyncRedemptions.revisionCredentialExpiresAt, now)
  ));
  return result.changes;
}
