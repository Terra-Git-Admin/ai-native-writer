import assert from "node:assert/strict";
import { extractEpisodeSections } from "../src/lib/editor/episode-sections";
import { retainEpisodeOne, stripAllManagedSections, unwrapAllManagedSections } from "../src/lib/plot-lab-v2/season-plan-managed-content";

const text = (value: string) => ({ type: "text", text: value });
const heading = (value: string, uid?: string) => ({
  type: "heading",
  attrs: { level: 3, ...(uid ? { anwSectionUid: uid } : {}) },
  content: [text(value)],
});
const paragraph = (value: string) => ({ type: "paragraph", content: [text(value)] });

const writerEpisodeUid = "anwsec_tVWHKThbWE0Z";
const plotLabEpisodeUid = "5452577b-8073-465c-8883-9232d2f082c2:episode:2";
const content = JSON.stringify({
  type: "doc",
  content: [
    heading("Microdrama Plots"),
    heading("Episode 1: The Pilot", writerEpisodeUid),
    paragraph("Writer-authored Episode 1 must remain source canon."),
    heading("Episode 2: Levi Draft", plotLabEpisodeUid),
    paragraph("Levi-managed output must not become source canon."),
    heading("Writer notes", "anwsec_writer_notes"),
    paragraph("Writer content after a managed section must remain."),
  ],
});

const stripped = stripAllManagedSections(content);
assert.deepEqual(extractEpisodeSections(stripped).map((episode) => episode.number), [1]);
assert.match(stripped, /Writer-authored Episode 1 must remain source canon/);
assert.doesNotMatch(stripped, /Levi-managed output must not become source canon/);
assert.match(stripped, /Writer content after a managed section must remain/);

const unwrapped = unwrapAllManagedSections(content);
assert.deepEqual(extractEpisodeSections(unwrapped).map((episode) => episode.number), [1, 2]);
assert.match(unwrapped, /Levi-managed output must not become source canon/);
assert.doesNotMatch(unwrapped, /anwSectionUid":"5452577b-8073-465c-8883-9232d2f082c2:episode:2/);

const episodeOneOnly = retainEpisodeOne(content);
assert.deepEqual(extractEpisodeSections(episodeOneOnly).map((episode) => episode.number), [1]);
assert.match(episodeOneOnly, /Writer-authored Episode 1 must remain source canon/);
assert.doesNotMatch(episodeOneOnly, /Levi Draft/);
assert.throws(() => retainEpisodeOne(JSON.stringify({ type: "doc", content: [heading("Microdrama Plots")] })), /must contain Episode 1/);
assert.throws(() => retainEpisodeOne(JSON.stringify({ type: "doc", content: [heading("Episode 1"), paragraph("One"), heading("Episode 1"), paragraph("Two")] })), /more than one Episode 1/);
assert.throws(() => retainEpisodeOne(JSON.stringify({ type: "doc", content: [heading("Episode 1"), heading("Episode 2"), paragraph("Two")] })), /Episode 1 is empty/);

console.log("Plot Lab managed-content regression passed.");
