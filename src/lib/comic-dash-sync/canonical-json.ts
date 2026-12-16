import { createHash } from "node:crypto";

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, stable(entry)])
  );
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(stable(value));
}

export function syncHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

