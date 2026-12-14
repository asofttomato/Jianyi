import { sentenceStarts } from "./segments";
export type Span = { start: number; end: number };
export type Pair = { en: Span; zh: Span };
function spans(text: string, cuts: number[]) {
  const out: Span[] = [];
  let from = 0;
  for (const at of [...cuts, text.length]) {
    const part = text.slice(from, at);
    if (part.trim())
      out.push({
        start: from + part.length - part.trimStart().length,
        end: from + part.trimEnd().length,
      });
    from = at;
  }
  return out;
}
function pair(left: Span[], right: Span[]): Pair[] {
  return left.map((en, i) => ({ en, zh: right[i] }));
}
function sentences(text: string, lang: string) {
  return spans(text, sentenceStarts(text, lang));
}
function clauses(s: string, p: Span, lang: string) {
  const part = s.slice(p.start, p.end);
  const cuts = Array.from(
    part.matchAll(/(?<!\d)[,，;；:：]\s+|[，；：]|[,;:]\s+(?=[a-zA-Z])/gu),
    (m) => m.index! + m[0].length,
  );
  const pieces = spans(part, cuts);
  if (
    pieces.some((x) => x.end - x.start < (lang === "zh" ? 4 : 11)) ||
    pieces.length > 5
  )
    return [p];
  return pieces.map((x) => ({
    start: x.start + p.start,
    end: x.end + p.start,
  }));
}
export function matchPairs(en: string, zh: string, mode: string, lang: string) {
  const whole = pair(spans(en, []), spans(zh, []));
  if (mode === "para") return { pairs: whole, merged: false };
  const left = sentences(en, lang),
    right = sentences(zh, "zh");
  if (left.length !== right.length) return { pairs: whole, merged: true };
  const base = pair(left, right);
  if (mode !== "smart") return { pairs: base, merged: false };
  const pairs = base.flatMap((p) => {
    if (p.en.end - p.en.start < 48 || p.zh.end - p.zh.start < 15) return [p];
    const x = clauses(en, p.en, lang),
      y = clauses(zh, p.zh, "zh");
    if (x.length !== y.length || x.length < 2) return [p];
    return pair(x, y);
  });
  return { pairs, merged: false };
}
