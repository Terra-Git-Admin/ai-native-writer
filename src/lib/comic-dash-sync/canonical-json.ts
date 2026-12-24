import { createHash } from "node:crypto";

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      // Comic Dash's wire contract uses JavaScript's default UTF-16 code-unit
      // ordering. localeCompare is locale/case aware and can hash identical
      // package bytes differently (for example `aA` sorts before `aa` here).
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, stable(entry)])
  );
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(stable(value));
}

export function syncHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

