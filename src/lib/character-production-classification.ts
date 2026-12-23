import {
  PRODUCTION_KINDS,
  PRODUCTION_ROLES,
  PRODUCTION_TIERS,
  type ProductionClassification,
  type ProductionKind,
  type ProductionRole,
  type ProductionTier,
} from "./production-continuity";

export interface NamedProductionClassification {
  name: string;
  classification: ProductionClassification;
}

interface TiptapNode {
  type?: string;
  attrs?: { level?: number; textAlign?: string | null };
  content?: TiptapNode[];
  text?: string;
}

interface TiptapDoc extends TiptapNode {
  type: string;
  content: TiptapNode[];
}

function normalizeName(value: string): string {
  return value.replace(/^Name\s*:\s*/i, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function textOf(node: TiptapNode): string {
  if (typeof node.text === "string") return node.text;
  return node.content?.map(textOf).join("") ?? "";
}

function parseEnum<T extends string>(value: string, allowed: readonly T[]): T | null {
  return allowed.find((item) => item.toLowerCase() === value.trim().toLowerCase()) ?? null;
}

export function parseProductionClassificationOutput(
  output: string
): NamedProductionClassification[] {
  const results: NamedProductionClassification[] = [];
  let currentName = "";
  let fields: Record<string, string> = {};

  const flush = () => {
    if (!currentName) return;
    const tier = parseEnum(fields.tier ?? "", PRODUCTION_TIERS);
    const role = parseEnum(fields.role ?? "", PRODUCTION_ROLES);
    const kind = parseEnum(fields.kind ?? "", PRODUCTION_KINDS);
    const introducedRaw = fields["introduced episode"]?.trim() ?? "";
    const introducedEpisode = /^\d+$/.test(introducedRaw) ? Number(introducedRaw) : null;
    if (tier && role && kind) {
      results.push({
        name: currentName.replace(/^Name\s*:\s*/i, "").trim(),
        classification: { tier, role, kind, introducedEpisode },
      });
    }
    currentName = "";
    fields = {};
  };

  for (const rawLine of output.split("\n")) {
    const line = rawLine.trim();
    const heading = line.match(/^\[H2\]\s*(.+)$/i);
    if (heading) {
      flush();
      currentName = heading[1].trim();
      continue;
    }
    if (!currentName) continue;
    const field = line.match(/^\[(?:P|UL|OL)\]\s*([^:]+):\s*(.*)$/i);
    if (field) fields[field[1].trim().toLowerCase()] = field[2].trim();
  }
  flush();
  return results;
}

export function validateProductionClassifications(
  classifications: NamedProductionClassification[],
  expectedNames: string[]
): string[] {
  const errors: string[] = [];
  const expected = new Map(expectedNames.map((name) => [normalizeName(name), name]));
  const seen = new Set<string>();

  for (const item of classifications) {
    const key = normalizeName(item.name);
    if (!expected.has(key)) errors.push(`Unknown character: ${item.name}.`);
    if (seen.has(key)) errors.push(`Duplicate classification: ${item.name}.`);
    seen.add(key);

    const { tier, role, kind, introducedEpisode } = item.classification;
    if (kind === "Group" && tier !== "T3") {
      errors.push(`${item.name}: groups must be T3.`);
    }
    if ((tier === "T1" || tier === "T2") && kind !== "Person") {
      errors.push(`${item.name}: ${tier} must be a Person.`);
    }
    if (tier === "T1") {
      if (!["Lead Actor", "Lead Actress", "Villain"].includes(role)) {
        errors.push(`${item.name}: T1 role must be Lead Actor, Lead Actress, or Villain.`);
      }
      if (introducedEpisode === null || introducedEpisode < 1 || introducedEpisode > 8) {
        errors.push(`${item.name}: T1 must be introduced in Episodes 1-8.`);
      }
    }
    if (tier === "T2" && role !== "Supporting") {
      errors.push(`${item.name}: T2 role must be Supporting.`);
    }
  }

  for (const [key, name] of expected) {
    if (!seen.has(key)) errors.push(`Missing classification: ${name}.`);
  }
  const t1Count = classifications.filter((item) => item.classification.tier === "T1").length;
  if (t1Count > 4) errors.push(`T1 has ${t1Count} characters; the maximum is 4.`);
  return errors;
}

function paragraph(text: string): TiptapNode {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function classificationNodes(classification: ProductionClassification): TiptapNode[] {
  return [
    {
      type: "heading",
      attrs: { level: 3, textAlign: null },
      content: [{ type: "text", text: "Production Classification" }],
    },
    paragraph(`Tier: ${classification.tier}`),
    paragraph(`Role: ${classification.role}`),
    paragraph(`Kind: ${classification.kind}`),
    paragraph(`Introduced Episode: ${classification.introducedEpisode ?? "Unknown"}`),
  ];
}

function entityHeadingName(node: TiptapNode): string | null {
  const raw = textOf(node).trim();
  if (!raw || /^(?:Characters|Relationships|Character Name)$/i.test(raw)) return null;
  if (
    ["heading", "paragraph", "bulletList", "orderedList"].includes(node.type ?? "") &&
    /^Name\s*:/i.test(raw)
  ) {
    return raw.replace(/^Name\s*:\s*/i, "").trim();
  }
  if (node.type !== "heading") return null;
  const level = node.attrs?.level ?? 1;
  return level === 2 ? raw : null;
}

function withoutExistingClassification(nodes: TiptapNode[]): TiptapNode[] {
  const result: TiptapNode[] = [];
  let skipping = false;
  for (const node of nodes) {
    if (node.type === "heading") {
      const level = node.attrs?.level ?? 1;
      const heading = textOf(node).trim();
      if (level === 3 && /^Production Classification$/i.test(heading)) {
        skipping = true;
        continue;
      }
      if (skipping && level <= 3) skipping = false;
    }
    if (!skipping) result.push(node);
  }
  return result;
}

export function applyProductionClassifications(
  contentJson: string | null,
  classifications: NamedProductionClassification[]
): { contentJson: string; updatedNames: string[] } {
  let doc: TiptapDoc;
  try {
    const parsed = JSON.parse(contentJson ?? "") as TiptapDoc;
    doc = {
      ...parsed,
      type: parsed.type || "doc",
      content: Array.isArray(parsed.content) ? parsed.content : [],
    };
  } catch {
    doc = { type: "doc", content: [] };
  }

  const byName = new Map(
    classifications.map((item) => [normalizeName(item.name), item] as const)
  );
  const starts: Array<{ index: number; name: string }> = [];
  doc.content.forEach((node, index) => {
    const name = entityHeadingName(node);
    if (name) starts.push({ index, name });
  });

  const updatedNames: string[] = [];
  for (let cursor = starts.length - 1; cursor >= 0; cursor -= 1) {
    const start = starts[cursor];
    const classification = byName.get(normalizeName(start.name));
    if (!classification) continue;
    const end = starts[cursor + 1]?.index ?? doc.content.length;
    const block = withoutExistingClassification(doc.content.slice(start.index, end));
    doc.content.splice(
      start.index,
      end - start.index,
      ...block,
      ...classificationNodes(classification.classification)
    );
    updatedNames.push(start.name);
  }

  return { contentJson: JSON.stringify(doc), updatedNames: updatedNames.reverse() };
}

export function isProductionTier(value: string): value is ProductionTier {
  return PRODUCTION_TIERS.includes(value as ProductionTier);
}

export function isProductionRole(value: string): value is ProductionRole {
  return PRODUCTION_ROLES.includes(value as ProductionRole);
}

export function isProductionKind(value: string): value is ProductionKind {
  return PRODUCTION_KINDS.includes(value as ProductionKind);
}
