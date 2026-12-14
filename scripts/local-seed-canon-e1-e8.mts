const plots = [
  "Mira delivers a sealed memory to the wrong buyer and sees her own childhood inside it. Ilan urges her to run, but quietly alerts the exchange.",
  "Mira escapes through the market and learns the stolen childhood was registered under another woman. Ilan erases their route log before the exchange can trace her.",
  "Mira blackmails a memory broker for the buyer list. Ilan secretly trades the broker a second route in exchange for keeping Mira alive.",
  "Mira finds the woman from the memory and is rejected as an impostor. The woman recognizes Ilan and calls him the man who sold her daughter.",
  "Ilan admits he arranged one memory sale but claims he was protecting Mira from the exchange. Mira discovers his debt contract contains her real name.",
  "Mira breaks into the exchange archive while Ilan creates a diversion. She finds proof that her identity was divided into eight sealed memories.",
  "The exchange captures Ilan and offers Mira a choice: surrender the childhood memory or lose him. Mira pretends to accept while marking the vial for a swap.",
  "Mira completes the swap, but the opened vial reveals Ilan personally authorized the original sale. She confronts him as the exchange locks every exit.",
];

const heading = (text: string, level: number) => ({
  type: "heading",
  attrs: { textAlign: null, level },
  content: [{ type: "text", text }],
});
const paragraph = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const content = JSON.stringify({
  type: "doc",
  content: [
    heading("Microdrama Plots", 1),
    ...plots.flatMap((plot, index) => [
      heading(`Episode ${index + 1}`, 3),
      paragraph(plot),
    ]),
  ],
});

const origin = process.argv[2] ?? "http://localhost:3001";
const documentId = process.argv[3] ?? "plot-lab-v2-demo";
const tabId = process.argv[4] ?? "demo-plots";
const response = await fetch(`${origin}/api/documents/${documentId}/tabs/${tabId}/content`, {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ content, forceVersion: true, versionReason: "preset-canon-e1-e8" }),
});

if (!response.ok) throw new Error(`Seed failed (${response.status}): ${await response.text()}`);
console.log(JSON.stringify({ documentId, tabId, canonicalEpisodes: plots.length, result: await response.json() }, null, 2));
