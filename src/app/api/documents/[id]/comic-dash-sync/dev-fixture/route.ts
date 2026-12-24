import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { syncHash } from "@/lib/comic-dash-sync/canonical-json";
import { extractWriterContent } from "@/lib/comic-dash-sync/dialogue-diff";
import { ingestComicDashPackage } from "@/lib/comic-dash-sync/ingestion";
import { parseWriterDocument, type WriterSection } from "@/lib/comic-dash-sync/sections";
import type { ComicDashSyncPackage, WriterSourceRef } from "@/lib/comic-dash-sync/types";
import { db } from "@/lib/db";
import { documents, tabs } from "@/lib/db/schema";

function sourceRef(section: WriterSection | undefined, input: { number: number | null; name: string }): WriterSourceRef | null {
  if (!section) return null;
  return {
    writerSectionUid: section.uid,
    writerItemNumber: input.number,
    writerItemNameAtImport: input.name,
    writerBaselineHash: section.hash,
    importBatchId: "local_fixture",
    importedAt: new Date().toISOString(),
  };
}

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (process.env.NODE_ENV === "production") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, session.user.id)), columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const rows = await db.query.tabs.findMany({ where: eq(tabs.documentId, id) });
  const episodeTab = rows.find((tab) => tab.type === "predefined_episodes");
  const characterTab = rows.find((tab) => tab.type === "characters");
  const locationTab = rows.find((tab) => tab.type === "locations");
  if (!episodeTab || !characterTab || !locationTab) {
    return NextResponse.json({ error: "This document is missing a required Writer tab." }, { status: 409 });
  }
  const episode = parseWriterDocument(episodeTab.content, "predefined_episode").sections[0];
  const character = parseWriterDocument(characterTab.content, "character").sections[0];
  const location = parseWriterDocument(locationTab.content, "location").sections[0];
  const episodeNumber = episode ? Number(episode.key) : 1;
  const now = new Date();
  const syncId = `local_${now.getTime()}`;
  const sampleLabel = now.toISOString().slice(11, 19);
  const writerContent = episode ? extractWriterContent(episode.nodes) : [];
  const writerDialogue = writerContent.find((line) => line.contentType === "dialogue") ?? null;
  const writerBeat = writerContent.find((line) => line.contentType !== "dialogue") ?? null;
  const generatedBaselineBeat = {
    sourceBlockId: "local_beat",
    sourceSequenceId: "local_sequence_1",
    order: 0,
    type: "action" as const,
    text: writerBeat?.text ?? "The lead enters the room.",
    speakerKey: null,
    speakerName: null,
    delivery: null,
  };
  const generatedBaselineBlock = {
    sourceBlockId: "local_dialogue",
    sourceSequenceId: "local_sequence_1",
    order: 1,
    type: "dialogue" as const,
    text: writerDialogue?.text ?? "This is the generated Comic Dash baseline.",
    speakerKey: "local_lead",
    speakerName: writerDialogue?.speaker || "LEAD",
    delivery: null,
  };
  const pkg: ComicDashSyncPackage = {
    schema: "comic_dash.writer_sync",
    version: 1,
    sync: { id: syncId, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 4 * 60 * 60 * 1000).toISOString(), packageHash: "" },
    source: { scriptId: `local_story_${id}`, revision: syncId, updatedAt: now.toISOString() },
    target: { writerDocumentId: id },
    content: {
      predefinedEpisodes: [{
        sourceEpisodeId: "local_episode",
        order: 0,
        episodeNumber: Number.isInteger(episodeNumber) ? episodeNumber : 1,
        title: episode?.name ?? "Local Sync Test",
        description: `LOCAL SAMPLE ${sampleLabel}: Comic Dash tightened the opening action.`,
        cliffhanger: `LOCAL SAMPLE ${sampleLabel}: A phone lights up with an impossible message.`,
        writingBlocks: [
          { ...generatedBaselineBeat, text: `LOCAL SAMPLE ${sampleLabel}: The opening beat now ends on the ringing phone.` },
          { sourceBlockId: "local_dialogue", sourceSequenceId: "local_sequence_1", order: 1, type: "dialogue", text: `This localhost Comic Dash line was prepared at ${sampleLabel}.`, speakerKey: "local_lead", speakerName: "LEAD", delivery: { parenthetical: "quietly", tag: "tense" } },
        ],
        derivationContext: {
          pipelineKey: "local_writer_to_comic_dash",
          promptTemplateKey: "local_episode_adaptation",
          promptVersion: "fixture-v1",
          transformationGoal: "Convert Writer episode prose into Comic Dash editable writing blocks without changing story meaning.",
          generatedAt: now.toISOString(),
          sourceContext: {
            writerEpisodeText: JSON.stringify(episode?.nodes ?? []),
            characterCanon: [],
            locationCanon: [],
            additionalInstructions: ["Preserve dialogue meaning while adapting portal structure."],
          },
          generatedBaselineWritingBlocks: [generatedBaselineBeat, generatedBaselineBlock],
        },
        writerSourceRef: sourceRef(episode, { number: Number.isInteger(episodeNumber) ? episodeNumber : 1, name: episode?.name ?? "Local Sync Test" }),
        currentContentHash: syncHash({ fixture: "episode", syncId }),
      }],
      characters: [{
        sourceCharacterId: "local_character",
        order: 0,
        canonical: { name: character?.name ?? "Local Test Character", displayName: "", role: "Lead", gender: "", description: `LOCAL SAMPLE ${sampleLabel}: Character canon updated in Comic Dash.` },
        designReference: { outfit: "Local sample indigo coat", colors: "Indigo and brass" },
        writerSourceRef: sourceRef(character, { number: null, name: character?.name ?? "Local Test Character" }),
        currentContentHash: syncHash({ fixture: "character", syncId }),
      }],
      locations: [{
        sourceLocationId: "local_location",
        order: 0,
        canonical: { name: location?.name ?? "Local Test Location", description: `LOCAL SAMPLE ${sampleLabel}: Location canon updated in Comic Dash.`, aliases: [], tags: ["localhost fixture"] },
        designReference: { lighting: "Local sample warm practical light", palette: "Amber and slate" },
        writerSourceRef: sourceRef(location, { number: null, name: location?.name ?? "Local Test Location" }),
        currentContentHash: syncHash({ fixture: "location", syncId }),
      }],
    },
    tombstones: [],
    warnings: [{ code: "LOCAL_FIXTURE", message: "Development-only sample data." }],
  };
  pkg.sync.packageHash = syncHash({ ...pkg, sync: { id: pkg.sync.id, createdAt: pkg.sync.createdAt, expiresAt: pkg.sync.expiresAt } });
  const created = await ingestComicDashPackage({ documentId: id, userId: session.user.id, pkg });
  return NextResponse.json({ sessionId: created.id });
}

