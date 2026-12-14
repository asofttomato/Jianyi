// Keep UTF-16 offsets stable so a sentence can span markup and hard breaks.
export function sentenceStarts(raw: string, lang: string) {
  const text = raw.replace(/[\r\n\t\u2028\u2029]/g, " ");
  const cuts: number[] = [];
  for (const part of new Intl.Segmenter(lang, {
    granularity: "sentence",
  }).segment(text)) {
    const i = part.index;
    if (!i) continue;
    if (
      lang === "en" &&
      /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|e\.g|i\.e|vs|Fig|No)\.\s*$/i.test(
        text.slice(Math.max(0, i - 16), i),
      )
    )
      continue;
    cuts.push(i);
  }
  return cuts;
}
