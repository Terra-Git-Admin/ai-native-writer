"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, MessageSquareText, RotateCcw, X } from "lucide-react";
import {
  diagnosticsForBeat,
  getStudioCanvasFocus,
  isStudioCanvasStructured,
  isStudioCanvasV3,
  STUDIO_CANVAS_THREAD_TYPES,
  type StudioCanvas,
  type StudioCanvasBeatV2,
  type StudioCanvasStructured,
  type StudioCanvasThreadType,
} from "@/lib/ai/studio-canvas";

type Props = {
  canvas: StudioCanvas;
  selectedBeatId: string | null;
  onBack: () => void;
  onSelectBeat: (beatId: string | null) => void;
  onAskBeat: (beatId: string) => void;
};

type Lens = "spine" | "characters" | "threads";
type Zoom = "fit" | "episode" | "detail";

const THREAD_LABELS: Record<StudioCanvasThreadType, string> = {
  romance_intimacy: "Romance / Intimacy",
  investigation_mystery: "Investigation / Mystery",
  secret_deception: "Secret / Deception",
  betrayal_trust: "Betrayal / Trust",
  rivalry_power: "Rivalry / Power",
  family_loyalty: "Family / Loyalty",
  revenge_justice: "Revenge / Justice",
  danger_survival: "Danger / Survival",
  ambition_duty: "Ambition / Duty",
  identity_belonging: "Identity / Belonging",
  sacrifice_moral_choice: "Sacrifice / Choice",
  world_institutional_pressure: "World / Pressure",
};

const MOVEMENT_LABELS = {
  advance: "Advances",
  complicate: "Complicates",
  reverse: "Reverses",
  reveal: "Reveals",
  setup: "Sets up",
  payoff: "Pays off",
} as const;

const LINK_LABELS = {
  causes: "Causes",
  motivates: "Motivates",
  complicates: "Complicates",
  setup_payoff: "Pays off",
} as const;

function sorted<T extends { order: number }>(items: T[]) {
  return [...items].sort((a, b) => a.order - b.order);
}

function legacySpine(canvas: StudioCanvasStructured) {
  const linked = new Set(canvas.links.flatMap((link) => [link.fromBeatId, link.toBeatId]));
  const candidates = sorted(canvas.beats).filter((beat) => linked.has(beat.id));
  return (candidates.length >= 2 ? candidates : sorted(canvas.beats)).slice(0, 20);
}

function primaryCharacterId(beat: StudioCanvasBeatV2) {
  return "driverCharacterId" in beat
    ? beat.driverCharacterId ?? beat.characterIds[0] ?? null
    : beat.characterIds[0] ?? null;
}

function primaryThread(beat: StudioCanvasBeatV2) {
  return "primaryThreadType" in beat
    ? beat.primaryThreadType
    : beat.threadMovements[0]?.threadType ?? null;
}

function BeatCard({ beat, canvas, selected, muted, causalRole, onSelect }: {
  beat: StudioCanvasBeatV2;
  canvas: StudioCanvasStructured;
  selected: boolean;
  muted: boolean;
  causalRole: "cause" | "effect" | null;
  onSelect: () => void;
}) {
  const diagnostics = diagnosticsForBeat(canvas, beat.id);
  const movement = beat.threadMovements.find((item) => item.threadType === primaryThread(beat));
  return (
    <button
      type="button"
      data-beat-id={beat.id}
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${beat.label}. ${movement ? MOVEMENT_LABELS[movement.movement] : "Sequence only"}.`}
      className={`relative z-10 w-full min-w-0 rounded-lg border px-3 py-2.5 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
        selected
          ? "border-indigo-400 bg-indigo-600 text-white shadow-indigo-950/30"
          : causalRole
            ? "border-violet-400 bg-violet-50 text-violet-950 dark:bg-violet-950/60 dark:text-violet-50"
            : "border-border bg-card text-foreground hover:border-indigo-400"
      } ${muted ? "opacity-25" : "opacity-100"}`}
    >
      {causalRole && (
        <span className={`mb-1 block text-[9px] font-bold uppercase tracking-wide ${selected ? "text-indigo-100" : "text-violet-500"}`}>
          {causalRole === "cause" ? "Because" : "Leads to"}
        </span>
      )}
      <span className="block text-xs font-semibold leading-4">{beat.label}</span>
      <span className={`mt-1 block text-[10px] leading-4 ${selected ? "text-indigo-100" : "text-muted-foreground"}`}>
        {movement ? `${MOVEMENT_LABELS[movement.movement]} ${THREAD_LABELS[movement.threadType]}` : "Sequence only"}
      </span>
      {diagnostics.length > 0 && (
        <span className="mt-1.5 flex flex-wrap gap-1">
          {diagnostics.map((diagnostic) => (
            <span key={diagnostic} className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${selected ? "bg-white/15 text-white" : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"}`}>
              {diagnostic === "causal_gap" ? "Causal gap" : diagnostic === "open_setup" ? "Open setup" : "Unprepared"}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

function LegacyCanvas({ canvas, selectedBeatId, onSelectBeat }: Pick<Props, "canvas" | "selectedBeatId" | "onSelectBeat">) {
  return (
    <div className="space-y-2 p-4">
      <p className="text-xs text-muted-foreground">This earlier canvas is shown as a chronological story path.</p>
      {sorted(canvas.beats).map((beat) => (
        <button type="button" key={beat.id} onClick={() => onSelectBeat(beat.id)} className={`block w-full rounded-lg border p-3 text-left ${selectedBeatId === beat.id ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950" : "border-border bg-card"}`}>
          <span className="text-xs font-semibold">{beat.label}</span>
          <span className="mt-1 block text-xs text-muted-foreground">{beat.body}</span>
        </button>
      ))}
    </div>
  );
}

export default function StudioCanvasView({ canvas, selectedBeatId, onBack, onSelectBeat, onAskBeat }: Props) {
  const [lens, setLens] = useState<Lens>("spine");
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [characterFilter, setCharacterFilter] = useState("");
  const [threadFilter, setThreadFilter] = useState<StudioCanvasThreadType | "">("");
  const [dockOpen, setDockOpen] = useState(true);

  const structured = isStudioCanvasStructured(canvas) ? canvas : null;
  const stages = useMemo(() => sorted(canvas.stages), [canvas.stages]);
  const beats = useMemo(() => (structured ? sorted(structured.beats) : []), [structured]);
  const beatById = useMemo(() => new Map(beats.map((beat) => [beat.id, beat])), [beats]);
  const stageById = useMemo(() => new Map(stages.map((stage) => [stage.id, stage])), [stages]);
  const characterById = useMemo(() => new Map(structured?.characters.map((item) => [item.id, item]) ?? []), [structured]);

  const spineIds = useMemo(() => {
    if (!structured) return new Set<string>();
    const spine = isStudioCanvasV3(structured)
      ? structured.spineBeatIds.map((id) => beatById.get(id)).filter(Boolean)
      : legacySpine(structured);
    return new Set(spine.map((beat) => beat?.id).filter(Boolean) as string[]);
  }, [beatById, structured]);

  const lanes = useMemo(() => {
    if (!structured) return [];
    if (lens === "spine") return [{ id: "story-spine", label: "Story spine" }];
    if (lens === "characters") {
      return sorted(structured.characters)
        .filter((character) => beats.some((beat) => primaryCharacterId(beat) === character.id))
        .map((item) => ({ id: item.id, label: item.label }));
    }
    return STUDIO_CANVAS_THREAD_TYPES.filter((thread) => beats.some((beat) => primaryThread(beat) === thread))
      .map((thread) => ({ id: thread, label: THREAD_LABELS[thread] }));
  }, [beats, lens, structured]);

  const beatsForLane = (laneId: string) => beats.filter((beat) => {
    if (lens === "spine") return spineIds.has(beat.id);
    if (lens === "characters") return primaryCharacterId(beat) === laneId;
    return primaryThread(beat) === laneId;
  });

  const matchesFilter = (beat: StudioCanvasBeatV2) => {
    const characterMatch = !characterFilter || beat.characterIds.includes(characterFilter);
    const threadMatch = !threadFilter || beat.threadMovements.some((item) => item.threadType === threadFilter);
    return characterMatch && threadMatch;
  };

  const matchingCount = beats.filter(matchesFilter).length;
  const activeFilter = Boolean(characterFilter || threadFilter);
  const focus = useMemo(
    () => structured && selectedBeatId
      ? getStudioCanvasFocus(structured, selectedBeatId)
      : { causeIds: new Set<string>(), effectIds: new Set<string>() },
    [selectedBeatId, structured],
  );
  const selectedBeat = selectedBeatId ? beatById.get(selectedBeatId) ?? null : null;
  const selectedLinks = structured && selectedBeat
    ? structured.links.filter((link) => link.fromBeatId === selectedBeat.id || link.toBeatId === selectedBeat.id)
    : [];
  const causes = selectedLinks.filter((link) => link.toBeatId === selectedBeat?.id);
  const effects = selectedLinks.filter((link) => link.fromBeatId === selectedBeat?.id);

  const clearFilters = () => { setCharacterFilter(""); setThreadFilter(""); };
  const selectLens = (nextLens: Lens) => { setLens(nextLens); onSelectBeat(null); };

  const handleMapKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!structured) return;
    if (event.key === "Escape") { onSelectBeat(null); return; }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const visible = beats.filter((beat) => lens === "spine" ? spineIds.has(beat.id) : true);
    const index = visible.findIndex((beat) => beat.id === selectedBeatId);
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const next = visible[Math.max(0, Math.min(visible.length - 1, index + direction))];
    if (next) onSelectBeat(next.id);
  };

  const cellWidth = zoom === "fit" ? "120px" : zoom === "detail" ? "280px" : "220px";
  const gridColumns = `150px repeat(${stages.length}, ${cellWidth})`;

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-background" aria-label="Story visualizer">
      <header className="border-b border-border px-4 py-3 md:px-6">
        <div className="flex items-start gap-3">
          <button type="button" onClick={onBack} aria-label="Back to conversation" className="mt-0.5 rounded-md border border-border p-2 text-muted-foreground hover:bg-muted">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-foreground">{canvas.title}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{canvas.summary}</p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1" aria-label="Story lens">
            {([ ["spine", "Story spine"], ["characters", "Characters"], ["threads", "Story threads"] ] as Array<[Lens, string]>).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={lens === id} onClick={() => selectLens(id)} className={`rounded-md px-3 py-2 text-xs font-semibold ${lens === id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                {label}
              </button>
            ))}
          </div>

          {structured && lens !== "spine" && (
            <select value={characterFilter} onChange={(event) => setCharacterFilter(event.target.value)} aria-label="Filter by character" className="min-h-10 rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground">
              <option value="">All characters</option>
              {sorted(structured.characters).map((character) => <option key={character.id} value={character.id}>{character.label}</option>)}
            </select>
          )}
          {structured && lens !== "spine" && (
            <select value={threadFilter} onChange={(event) => setThreadFilter(event.target.value as StudioCanvasThreadType | "")} aria-label="Filter by story thread" className="min-h-10 rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground">
              <option value="">All story threads</option>
              {STUDIO_CANVAS_THREAD_TYPES.map((thread) => <option key={thread} value={thread}>{THREAD_LABELS[thread]}</option>)}
            </select>
          )}
          <select value={zoom} onChange={(event) => setZoom(event.target.value as Zoom)} aria-label="Map zoom" className="ml-auto hidden min-h-10 rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground md:block">
            <option value="fit">Fit story</option><option value="episode">Episode</option><option value="detail">Detail</option>
          </select>
          {(activeFilter || selectedBeatId) && (
            <button type="button" onClick={() => { clearFilters(); onSelectBeat(null); }} className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
              <RotateCcw className="h-3.5 w-3.5" /> Clear
            </button>
          )}
        </div>

        {activeFilter && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-live="polite">
            <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Showing movement for</span>
            {characterFilter && (
              <button type="button" onClick={() => setCharacterFilter("")} className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-1 text-[11px] font-semibold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-100">
                {characterById.get(characterFilter)?.label ?? characterFilter}<X className="h-3 w-3" />
              </button>
            )}
            {threadFilter && (
              <button type="button" onClick={() => setThreadFilter("")} className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-1 text-[11px] font-semibold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-100">
                {THREAD_LABELS[threadFilter]}<X className="h-3 w-3" />
              </button>
            )}
            <span className="text-xs text-muted-foreground">· {matchingCount} beat{matchingCount === 1 ? "" : "s"}</span>
          </div>
        )}
      </header>

      {!structured ? (
        <LegacyCanvas canvas={canvas} selectedBeatId={selectedBeatId} onSelectBeat={onSelectBeat} />
      ) : (
        <>
          {activeFilter && matchingCount === 0 && (
            <div className="mx-4 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
              No matching movement in this story range. The full map stays visible for context.
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-auto" onKeyDown={handleMapKeyDown}>
            <div className="hidden min-w-max pb-8 md:block">
              <div className="sticky top-0 z-30 grid border-b border-border bg-muted/95 backdrop-blur" style={{ gridTemplateColumns: gridColumns }}>
                <div className="sticky left-0 z-40 bg-muted px-4 py-3 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Lane</div>
                {stages.map((stage) => <div key={stage.id} className="border-l border-border px-3 py-3 text-center text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{stage.label}</div>)}
              </div>

              {lanes.map((lane) => {
                const laneBeats = beatsForLane(lane.id);
                return (
                  <div key={lane.id} className="grid min-h-28 border-b border-border" style={{ gridTemplateColumns: gridColumns }}>
                    <div className="sticky left-0 z-20 flex items-center border-r border-border bg-background px-4 py-3 text-xs font-semibold text-foreground">{lane.label}</div>
                    {stages.map((stage) => {
                      const cellBeats = laneBeats.filter((beat) => beat.stageId === stage.id);
                      return (
                        <div key={stage.id} className="relative flex min-w-0 items-center border-l border-border/60 px-2 py-3">
                          <span className="pointer-events-none absolute left-0 right-0 top-1/2 h-px bg-border" aria-hidden="true" />
                          <div className="relative z-10 w-full space-y-2">
                            {cellBeats.map((beat) => (
                              <BeatCard key={beat.id} beat={beat} canvas={structured} selected={selectedBeatId === beat.id} muted={activeFilter && !matchesFilter(beat)} causalRole={focus.causeIds.has(beat.id) ? "cause" : focus.effectIds.has(beat.id) ? "effect" : null} onSelect={() => onSelectBeat(selectedBeatId === beat.id ? null : beat.id)} />
                            ))}
                            {cellBeats.length === 0 && <span className="relative z-10 mx-auto block h-2 w-2 rounded-full border border-border bg-background" aria-hidden="true" />}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              {lanes.length === 0 && <div className="p-8 text-center text-sm text-muted-foreground">No beats are assigned to this lens yet.</div>}
            </div>

            <div className="space-y-4 p-4 md:hidden">
              <div><p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Story path</p><p className="mt-1 text-xs text-muted-foreground">Chronological on small screens</p></div>
              {beats.filter((beat) => lens !== "spine" || spineIds.has(beat.id)).map((beat, index) => (
                <div key={beat.id} className="relative pl-7">
                  {index > 0 && <span className="absolute bottom-1/2 left-[9px] top-[-18px] w-px bg-border" aria-hidden="true" />}
                  <span className="absolute left-1 top-5 h-3 w-3 rounded-full border-2 border-indigo-400 bg-background" aria-hidden="true" />
                  <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{stageById.get(beat.stageId)?.label}</p>
                  <BeatCard beat={beat} canvas={structured} selected={selectedBeatId === beat.id} muted={activeFilter && !matchesFilter(beat)} causalRole={focus.causeIds.has(beat.id) ? "cause" : focus.effectIds.has(beat.id) ? "effect" : null} onSelect={() => onSelectBeat(selectedBeatId === beat.id ? null : beat.id)} />
                </div>
              ))}
            </div>
          </div>

          {selectedBeat && (
            <aside className="sticky bottom-0 z-40 max-h-[45vh] overflow-y-auto border-t border-border bg-card/98 shadow-[0_-10px_30px_rgba(0,0,0,0.12)] backdrop-blur md:max-h-none md:overflow-visible" aria-label="Selected beat focus">
              <button type="button" onClick={() => setDockOpen((open) => !open)} className="flex w-full items-center gap-2 px-4 py-2 text-left md:px-6" aria-expanded={dockOpen}>
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">{selectedBeat.label}</span>
                <span className="text-[10px] text-muted-foreground">{stageById.get(selectedBeat.stageId)?.label}</span>
                {dockOpen ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronUp className="h-4 w-4 text-muted-foreground" />}
              </button>
              {dockOpen && (
                <div className="grid gap-3 border-t border-border px-4 py-3 md:grid-cols-[1fr_1.3fr_1fr_1fr_auto] md:px-6">
                  <div><p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">Because</p><p className="mt-1 text-xs text-foreground">{causes.length ? causes.map((link) => beatById.get(link.fromBeatId)?.label).filter(Boolean).join(" · ") : "No explicit cause mapped"}</p></div>
                  <div><p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">What changes</p><p className="mt-1 text-xs text-foreground">{selectedBeat.body}</p></div>
                  <div><p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">Leads to</p><p className="mt-1 text-xs text-foreground">{effects.length ? effects.map((link) => beatById.get(link.toBeatId)?.label).filter(Boolean).join(" · ") : "No explicit effect mapped"}</p></div>
                  <div><p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">Story job</p><p className="mt-1 text-xs text-foreground">{selectedLinks.length ? selectedLinks.map((link) => LINK_LABELS[link.type]).filter((value, index, all) => all.indexOf(value) === index).join(" · ") : "Sequence only"}</p></div>
                  <button type="button" onClick={() => onAskBeat(selectedBeat.id)} className="inline-flex min-h-10 items-center justify-center gap-2 self-center rounded-md bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-500"><MessageSquareText className="h-4 w-4" /> Work on beat</button>
                </div>
              )}
            </aside>
          )}
        </>
      )}
    </section>
  );
}
