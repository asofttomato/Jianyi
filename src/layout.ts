import { type Options } from "./shared";

const blocks =
  "p,li,dt,dd,h1,h2,h3,h4,h5,h6,div,article,section,blockquote,figcaption,caption,td,th,summary,pre,address,main,aside,header,footer,body,nav,form,figure,details,section,[role=cell],[role=gridcell],[role=heading]";
const fixed =
  "script,style,textarea,input,select,button,option,iframe,canvas,svg,math,video,audio,noscript,template,dialog:not([open]),[contenteditable]:not([contenteditable=false]),[role=textbox],[role=button],[translate=no],.notranslate,.katex,.MathJax,mjx-container,[aria-hidden=true],[hidden],jy-toolbar,jy-original,jy-reader";
export function ignored(o: Options) {
  return [
    fixed,
    o.tables &&
      "table,[role=table],[role=grid],[role=treegrid],[role=row],[role=cell],[role=gridcell]",
    o.code && "pre,code,kbd,samp",
    o.nav && "nav,[role=navigation],[role=menu],[role=menubar]",
    o.headings && "h1,h2,h3,h4,h5,h6,[role=heading]",
    o.lists && "li,ol,ul,dl,[role=list]",
    o.captions && "figcaption,caption",
    o.comments && "#comments,.comments,.comment,[role=comment]",
  ]
    .filter(Boolean)
    .join(",");
}
export function rootOf(n: Node) {
  return (
    n.nodeType === 1 ? (n as Element) : n.parentElement
  )?.closest<HTMLElement>(blocks);
}
export function readable(text: string, skipHan: boolean, lang: string) {
  if (!/\p{L}/u.test(text) || /^(?:https?:\/\/|www\.)\S+$/i.test(text))
    return false;
  if (!skipHan || lang === "ja" || /[\u3040-\u30ff\uac00-\ud7af]/.test(text))
    return true;
  const han = text.match(/\p{Script=Han}/gu)?.length || 0;
  return !han || han * 3 < (text.match(/\p{L}/gu)?.length || 0);
}
export type Run = {
  text: string;
  nodes: { node: Text; at: number }[];
  breaks?: HTMLElement[];
};
// Treat inline formatting as part of the same sentence, preserving source DOM nodes.
export function runs(root: HTMLElement, skip: string, mask?: string) {
  const list: Run[] = [];
  let run: Run = { text: "", nodes: [] };
  function finish() {
    if (run.text.trim()) list.push(run);
    run = { text: "", nodes: [] };
  }
  function visit(parent: Element) {
    for (const n of parent.childNodes) {
      if (n instanceof Text) {
        if (n.data) {
          run.nodes.push({ node: n, at: run.text.length });
          run.text += n.data;
        }
      } else if (n instanceof HTMLElement) {
        if (n.tagName === "JY-ORIGINAL") continue;
        if (n.tagName === "BR") {
          (run.breaks ??= []).push(n);
          run.text += "\n";
          continue;
        }
        if (n.matches(blocks) || n.matches(skip)) {
          finish();
          continue;
        }
        if (n.childNodes.length) {
          const style = getComputedStyle(n);
          if (
            (style.display === "none" || style.visibility === "hidden") &&
            !(mask && n.hasAttribute(mask))
          )
            continue;
          const separate = [
            "block",
            "flex",
            "grid",
            "list-item",
            "table-cell",
          ].includes(style.display);
          if (separate) finish();
          visit(n);
          if (separate) finish();
        }
      } else if (n instanceof Element) finish();
    }
  }
  visit(root);
  finish();
  return list;
}
export function rootsIn(parent: Element, skip: string) {
  const roots = new Set<HTMLElement>();
  if (parent.closest(skip)) return roots;
  const walker = document.createTreeWalker(
    parent,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(n) {
        if (n instanceof Element)
          return n.matches(skip)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP;
        return n.textContent?.trim()
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      },
    },
  );
  while (walker.nextNode()) {
    const el = rootOf(walker.currentNode);
    if (el) roots.add(el);
  }
  return roots;
}
export function dark(el: Element) {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const parts = getComputedStyle(e)
      .backgroundColor.match(/[\d.]+/g)
      ?.map(Number);
    if (parts && parts.length >= 3 && (parts[3] ?? 1) > 0.5)
      return parts[0] * 0.3 + parts[1] * 0.58 + parts[2] * 0.12 < 135;
  }
  const rgb = getComputedStyle(el).color.match(/\d+/g)?.map(Number);
  return !!rgb && rgb.slice(0, 3).reduce((s, v) => s + v, 0) > 520;
}
