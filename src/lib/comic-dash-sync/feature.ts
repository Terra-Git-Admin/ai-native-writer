export function comicDashReverseSyncEnabled(): boolean {
  return process.env.COMIC_DASH_REVERSE_SYNC_ENABLED === "true" || process.env.NODE_ENV !== "production";
}
