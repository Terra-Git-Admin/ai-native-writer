// AI Studio writer prompt templates v1.1.
// v1.1 - 2026-12-23: Return ordinary writer-facing text without editor serialization tags.
// v1.0 - 2026-12-11: Add a small default template set for plot revision workflows.

export const STUDIO_PROMPT_TEMPLATE_VERSION = "v1.1";

export interface StudioPromptTemplate {
  id: string;
  name: string;
  content: string;
  builtIn: boolean;
}

export const DEFAULT_STUDIO_PROMPT_TEMPLATES: StudioPromptTemplate[] = [
  {
    id: "revise-plot",
    name: "Revise this plot",
    content: "Revise the plot below. Preserve its core intent and continuity, but strengthen character motivation, causal progression, and the ending turn. Return only the revised episode plot as ordinary text with an episode title and paragraphs. Do not use editor tags.",
    builtIn: true,
  },
  {
    id: "continuity-check",
    name: "Fix continuity",
    content: "Review the plot below against the supplied context. Fix continuity errors, unexplained access or knowledge, and contradictions with prior episodes. Return only the revised episode plot as ordinary text with an episode title and paragraphs. Do not use editor tags.",
    builtIn: true,
  },
  {
    id: "raise-drama",
    name: "Increase drama",
    content: "Strengthen the plot as a fast vertical microdrama. Sharpen the central pressure, make the character choice consequential, and end on an earned turn that changes the next episode. Return only the revised episode plot as ordinary text with an episode title and paragraphs. Do not use editor tags.",
    builtIn: true,
  },
  {
    id: "shorten-plot",
    name: "Shorten and sharpen",
    content: "Shorten the plot without losing causal steps. Remove repetition, ornamental description, and low-value logistics. Keep the motive, action, reaction, changed state, and cliffhanger. Return only the revised episode plot as ordinary text with an episode title and paragraphs. Do not use editor tags.",
    builtIn: true,
  },
];
