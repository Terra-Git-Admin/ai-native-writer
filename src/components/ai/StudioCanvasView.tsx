"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, FileText, MessageSquareText } from "lucide-react";
import type {
  StudioCanvasBeat,
  StudioCanvasRelation,
  StudioCanvasV1,
} from "@/lib/ai/studio-canvas";

const RELATION_LABELS: Record<StudioCanvasRelation, string> = {
  because: "Because",
  therefore: "Therefore",
  but_then: "But then",
  meanwhile: "Meanwhile",
  result: "Result",
  missing_beat: "Missing beat",
};

const RELATION_STYLES: Record<StudioCanvasRelation, string> = {
  because: "border-t-indigo-500",
  therefore: "border-t-sky-500",
  but_then: "border-t-amber-500",
  meanwhile: "border-t-teal-500",
  result: "border-t-violet-500",
  missing_beat: "border-dashed border-t-rose-500",
};

type Props = {
  canvas: StudioCanvasV1;
  selectedBeatId: string | null;
  onBack: () => void;
  onSelectBeat: (beatId: string) => void;
  onAskBeat: (beatId: string) => void;
};

function BeatCard({
  beat,
  canvas,
  selected,
  onSelect,
  onAsk,
}: {
  beat: StudioCanvasBeat;
  canvas: StudioCanvasV1;
  selected: boolean;
  onSelect: () => void;
  onAsk: () => void;
}) {
  const sourceNames = beat.sourceIds
    .map((id) => canvas.sources.find((source) => source.id === id)?.title)
    .filter(Boolean) as string[];
  return (
    <article
      className={`rounded-lg border border-border border-t-4 bg-card shadow-sm ${RELATION_STYLES[beat.relation]} ${selected ? "ring-2 ring-indigo-500 ring-offset-2 ring-offset-background" : ""}`}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-expanded={selected}
        className="min-h-11 w-full cursor-pointer p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500"
      >
        <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
          {RELATION_LABELS[beat.relation]}
          {beat.grounding === "inference" ? " · Inference" : ""}
        </span>
        <strong className="mt-1.5 block text-xs leading-5 text-foreground">
          {beat.label}
        </strong>
      </button>
      {selected && (
        <div className="border-t border-border px-3 pb-3 pt-2">
          {beat.body && (
            <p className="text-xs leading-5 text-muted-foreground">
              {beat.body}
            </p>
          )}
          <div className="mt-2 flex items-start gap-1.5 text-[10px] leading-4 text-muted-foreground">
            <FileText className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{sourceNames.join(" · ")}</span>
          </div>
          <button
            type="button"
            onClick={onAsk}
            className="mt-3 inline-flex min-h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
          >
            <MessageSquareText className="h-4 w-4" aria-hidden="true" />
            Ask about this beat
          </button>
        </div>
      )}
    </article>
  );
}

export default function StudioCanvasView({
  canvas,
  selectedBeatId,
  onBack,
  onSelectBeat,
  onAskBeat,
}: Props) {
  const lanes = useMemo(
    () => [...canvas.lanes].sort((left, right) => left.order - right.order),
    [canvas.lanes],
  );
  const stages = useMemo(
    () => [...canvas.stages].sort((left, right) => left.order - right.order),
    [canvas.stages],
  );
  const [activeLaneId, setActiveLaneId] = useState(lanes[0]?.id ?? "");
  const activeLane = lanes.find((lane) => lane.id === activeLaneId) ?? lanes[0];
  const beatsFor = (laneId: string, stageId: string) =>
    canvas.beats
      .filter((beat) => beat.laneId === laneId && beat.stageId === stageId)
      .sort((left, right) => left.order - right.order);

  return (
    <section
      className="flex min-h-0 flex-1 flex-col bg-muted/25"
      aria-label={`${canvas.title} Canvas`}
    >
      <header className="shrink-0 border-b border-border bg-background px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                aria-label="Back to conversation"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-foreground">
                  {canvas.title}
                </h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {canvas.beats.length} beats · {canvas.sources.length}{" "}
                  {canvas.sources.length === 1 ? "source" : "sources"}
                </p>
              </div>
            </div>
            <p className="mt-2 max-w-3xl text-xs leading-5 text-muted-foreground">
              {canvas.description}
            </p>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-7xl">
          <label
            htmlFor="studio-canvas-lane"
            className="block text-xs font-medium text-foreground md:hidden"
          >
            Lane
          </label>
          <select
            id="studio-canvas-lane"
            value={activeLane?.id ?? ""}
            onChange={(event) => setActiveLaneId(event.target.value)}
            className="mt-1.5 min-h-11 w-full rounded-md border border-border bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 md:hidden"
          >
            {lanes.map((lane) => (
              <option key={lane.id} value={lane.id}>
                {lane.label}
              </option>
            ))}
          </select>

          {activeLane && (
            <div className="mt-4 space-y-4 md:hidden">
              {stages.map((stage) => (
                <section
                  key={stage.id}
                  aria-labelledby={`mobile-stage-${stage.id}`}
                >
                  <h3
                    id={`mobile-stage-${stage.id}`}
                    className="mb-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground"
                  >
                    {stage.label}
                  </h3>
                  <div className="space-y-2">
                    {beatsFor(activeLane.id, stage.id).map((beat) => (
                      <BeatCard
                        key={beat.id}
                        beat={beat}
                        canvas={canvas}
                        selected={selectedBeatId === beat.id}
                        onSelect={() => onSelectBeat(beat.id)}
                        onAsk={() => onAskBeat(beat.id)}
                      />
                    ))}
                    {!beatsFor(activeLane.id, stage.id).length && (
                      <p className="rounded-lg border border-dashed border-border px-3 py-4 text-xs text-muted-foreground">
                        No beat in this stage.
                      </p>
                    )}
                  </div>
                </section>
              ))}
            </div>
          )}

          <div
            className="hidden overflow-x-auto rounded-xl border border-border bg-background md:block"
            tabIndex={0}
            aria-label="Causal lanes. Scroll horizontally if needed."
          >
            <table className="w-full min-w-[760px] table-fixed border-collapse">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="w-36 border-b border-r border-border bg-muted/50 p-3 text-left text-[10px] font-bold uppercase tracking-wide text-muted-foreground"
                  >
                    Lane
                  </th>
                  {stages.map((stage) => (
                    <th
                      key={stage.id}
                      scope="col"
                      className="border-b border-border bg-muted/50 p-3 text-left text-[10px] font-bold uppercase tracking-wide text-muted-foreground"
                    >
                      {stage.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lanes.map((lane) => (
                  <tr key={lane.id} className="align-top">
                    <th
                      scope="row"
                      className="border-r border-t border-border p-3 text-left text-xs font-semibold text-foreground first:border-t-0"
                    >
                      {lane.label}
                    </th>
                    {stages.map((stage) => (
                      <td
                        key={stage.id}
                        className="border-t border-border p-2 first:border-t-0"
                      >
                        <div className="space-y-2">
                          {beatsFor(lane.id, stage.id).map((beat) => (
                            <BeatCard
                              key={beat.id}
                              beat={beat}
                              canvas={canvas}
                              selected={selectedBeatId === beat.id}
                              onSelect={() => onSelectBeat(beat.id)}
                              onAsk={() => onAskBeat(beat.id)}
                            />
                          ))}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
