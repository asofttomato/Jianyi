import { defaults, fonts, styleFor, type Options } from "./shared";
export const names: Record<string, string> = {
  classic: "经典双语",
  study: "英语精读",
  zh: "中文优先",
  paper: "学术论文",
  night: "夜间阅读",
  warm: "暖纸护眼",
  subtitle: "字幕风格",
  minimal: "极简",
};
export const views: Record<string, string> = {
  original: "原文",
  both: "双语",
  chinese: "中文",
};
export const modes: Record<string, string> = {
  para: "逐段",
  sentence: "逐句",
  smart: "智能",
};
export const styleKeys = [
  "font",
  "color",
  "size",
  "alpha",
  "line",
  "autoColor",
  "underline",
  "bold",
  "box",
  "border",
  "gap",
  "pairGap",
  "blockGap",
  "indent",
  "maxWidth",
  "enFont",
  "enColor",
  "enSize",
  "enAlpha",
  "enLine",
  "enAuto",
  "enBold",
  "enUnderline",
  "enBox",
  "top",
  "theme",
  "markColor",
  "markStrength",
] as const;
export function appearance(o: Options): Partial<Options> {
  return Object.fromEntries(styleKeys.map((k) => [k, o[k]]));
}
export function preset(key: string): Partial<Options> {
  const styles: Record<string, Partial<Options>> = {
    classic: {},
    study: {
      enSize: 19,
      enLine: 1.68,
      enBold: true,
      alpha: 77,
      size: 14,
      autoColor: false,
      color: "#788685",
      gap: 3,
      pairGap: 13,
    },
    zh: { enSize: 14, enAlpha: 68, size: 19, line: 1.85, top: true, gap: 2 },
    paper: {
      enFont: "Times New Roman",
      enSize: 19,
      enLine: 1.55,
      font: "宋体",
      size: 17,
      line: 1.65,
      gap: 2,
      pairGap: 8,
    },
    night: {
      enColor: "#e8f0f2",
      enAuto: false,
      color: "#9ed5c7",
      autoColor: false,
      gap: 5,
      pairGap: 5,
      markColor: "#78d5bb",
    },
    warm: {
      enFont: "Georgia",
      enAuto: false,
      enColor: "#42362b",
      color: "#855436",
      autoColor: false,
      gap: 6,
      pairGap: 6,
    },
    subtitle: {
      enSize: 19,
      enBold: true,
      enAuto: false,
      enColor: "#f9fcfa",
      size: 18,
      bold: true,
      autoColor: false,
      color: "#ffe4a1",
      gap: 2,
      pairGap: 4,
    },
    minimal: { alpha: 83, size: 15, pairGap: 4, gap: 1 },
  };
  return { ...appearance(defaults), theme: key, ...styles[key] };
}
export function paper(o: Options) {
  return o.theme === "night"
    ? "#1d2a32"
    : o.theme === "warm"
      ? "#fcf3dc"
      : o.theme === "subtitle"
        ? "#202c32"
        : "transparent";
}
export function sourceStyle(o: Options) {
  return {
    fontFamily: fonts[o.enFont],
    fontSize: o.enSize ? o.enSize + "px" : "inherit",
    fontWeight: o.enBold ? "700" : "inherit",
    lineHeight: o.enLine ? String(o.enLine) : "inherit",
    color: o.enAuto ? "inherit" : o.enColor,
    opacity: String(o.enAlpha / 100),
    background: o.enBox
      ? "color-mix(in srgb,currentColor 8%,transparent)"
      : "transparent",
    padding: o.enBox ? "5px 10px" : "0",
    borderRadius: o.enBox ? "5px" : "0",
    textDecoration: o.enUnderline ? "underline" : "none",
  };
}
export type View = "original" | "both" | "chinese";
export function readingCSS(o: Options, view: View, dark: boolean) {
  const bg = paper(o),
    stack = view === "both";
  const css = new CSSStyleSheet();
  css.replaceSync(`
   :host{display:block;min-width:0}
   .pair{display:flex;flex-direction:column;text-indent:0;overflow-wrap:anywhere;white-space:normal;position:relative;margin-inline:0;box-sizing:border-box;text-align:${o.theme === "subtitle" ? "center" : "inherit"};border-radius:5px;background:${bg};padding:${bg === "transparent" ? "0" : "7px 12px"};row-gap:${o.gap}px}
   .pair+.pair{margin-top:${o.pairGap}px}
   .pair:first-child{margin-top:${o.blockGap}px}
   .en{display:block}
   .zh{display:${view === "original" ? "none" : "block"};margin-inline-start:${stack ? o.indent : 0}px;max-width:${o.maxWidth ? o.maxWidth + "px" : "none"};box-sizing:border-box;order:${o.top ? -1 : 1}}
   .pair.pinned{box-shadow:inset 3px 0 0 ${o.markColor}}
   ${o.highlight ? ".pair:is(:hover,.pinned,:focus-within){background:color-mix(in srgb," + o.markColor + " " + o.markStrength + "%," + bg + ")}" : ""}
   ${o.focus ? ":host-context([data-jy-focused]) .pair:not(:hover):not(.pinned){opacity:.45}" : ""}
 `);
  Object.assign((css.cssRules[4] as CSSStyleRule).style, sourceStyle(o));
  Object.assign((css.cssRules[5] as CSSStyleRule).style, styleFor(o, dark));
  return css;
}
// Reuse the same paragraph across a temporary view change until the user scrolls.
let anchor: { element: WeakRef<HTMLElement>; offset: number } | undefined;
export function preservePosition() {
  if (scrollY < 5) return () => {};
  let root =
    anchor && Math.abs(anchor.offset - scrollY) < 2
      ? anchor.element.deref()
      : undefined;
  if (!root?.isConnected || !root.querySelector(":scope > jy-original"))
    root = undefined;
  outer: for (const x of [0.5, 0.33, 0.66, 0.22, 0.78])
    if (!root)
      for (const y of [0.47, 0.5, 0.42, 0.3, 0.61, 0.24]) {
        let hit = document.elementFromPoint(innerWidth * x, innerHeight * y);
        while (hit && hit !== document.body) {
          if (
            hit instanceof HTMLElement &&
            hit.querySelector(":scope > jy-original")
          ) {
            root = hit;
            break outer;
          }
          hit = hit.parentElement;
        }
      }
  if (!root) return () => {};
  const next = root;
  const reference = next.getBoundingClientRect().top;
  return () => {
    if (!next.isConnected) return;
    const delta = next.getBoundingClientRect().top - reference;
    if (Math.abs(delta) > 1)
      window.scrollBy({ top: delta, behavior: "instant" });
    anchor = { element: new WeakRef(next), offset: scrollY };
  };
}
