import { readingCSS, preservePosition, type View } from "./appearance";
import {
  ignored,
  rootsIn,
  rootOf,
  runs,
  readable,
  dark,
  type Run,
} from "./layout";
import { type Options } from "./shared";
import { matchPairs, type Span } from "./pairs";

export function translated() {
  return document.documentElement.matches(".translated-ltr,.translated-rtl");
}
type Mark = Span & { link?: HTMLAnchorElement; bold: boolean; italic: boolean };
type Snapshot = { text: string; marks: Mark[] };
type Row = {
  src: Snapshot;
  host?: HTMLElement;
  nodes: Set<HTMLElement>;
  zh: string;
  pairs: string[][];
  merged: boolean;
};
type Hooks = {
  progress: (
    done: number,
    total: number,
    message: string,
    merged: number,
  ) => void;
  restored: () => void;
};
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
function capture(run: Run, root: HTMLElement): Snapshot {
  const marks: Mark[] = [];
  for (const { node, at } of run.nodes) {
    const p = node.parentElement;
    if (!p || p === root) continue;
    const link = p.closest<HTMLAnchorElement>("a[href]") || undefined;
    const bold = !!p.closest("strong,b"),
      italic = !!p.closest("i,em");
    if (link || bold || italic)
      marks.push({ start: at, end: at + node.length, link, bold, italic });
  }
  return { text: run.text, marks };
}
function richPart(s: Snapshot, span: Span, el: HTMLElement) {
  let i = span.start;
  for (const m of s.marks) {
    if (m.end <= i || m.start >= span.end) continue;
    if (m.start > i) el.append(s.text.slice(i, m.start));
    const end = Math.min(span.end, m.end);
    const a =
      m.link &&
      m.link.isConnected &&
      ["http:", "https:", "mailto:"].includes(m.link.protocol)
        ? m.link
        : undefined;
    const chunk = document.createElement(a ? "a" : "span");
    if (a && chunk instanceof HTMLAnchorElement) {
      chunk.href = a.href;
      chunk.style.color = "inherit";
      chunk.style.textDecoration = "underline";
      if (a.target === "_blank") {
        chunk.target = "_blank";
        chunk.rel = "noopener";
      }
      chunk.addEventListener("click", (e) => {
        if (
          !e.ctrlKey &&
          !e.metaKey &&
          !e.shiftKey &&
          !e.altKey &&
          a.isConnected
        ) {
          e.preventDefault();
          a.click();
        }
      });
    }
    if (m.bold) chunk.style.fontWeight = "bold";
    if (m.italic) chunk.style.fontStyle = "italic";
    chunk.textContent = s.text.slice(Math.max(i, m.start), end);
    el.append(chunk);
    i = end;
  }
  if (i < span.end) el.append(s.text.slice(i, span.end));
}
// Chrome retains ownership of every translated node. Only the display of a
// successfully paired run is replaced. Removing the CSS mask restores Chrome.
export function nativeSession(options: Options, hooks: Hooks) {
  let prefs = options,
    seen = false,
    view: View = "both",
    stopped = false,
    timer = 0;
  const langTag = document.documentElement.lang.split("-")[0];
  const lang = /^[a-z]{2,3}$/i.test(langTag) ? langTag.toLowerCase() : "en";

  let pinned: HTMLElement | undefined,
    restoreFocus = 0;
  const sheets = [new CSSStyleSheet(), new CSSStyleSheet()];
  function appearance() {
    if (view === "chinese") {
      sheet.replaceSync(
        "jy-original[" + mask + "-host]{display:none!important}",
      );
      unpin();
      document.documentElement.removeAttribute("data-jy-focused");
      return;
    }
    sheet.replaceSync(
      "[" +
        mask +
        "]{display:none!important}jy-original[" +
        mask +
        "-host]{display:block!important}",
    );
    for (const [i, layer] of sheets.entries()) {
      const css = readingCSS(prefs, view, i === 1);
      layer.replaceSync(Array.from(css.cssRules, (r) => r.cssText).join("\n"));
    }
    if (!prefs.highlight) unpin();
    if (!prefs.focus)
      document.documentElement.removeAttribute("data-jy-focused");
  }
  function unpin() {
    pinned?.classList.remove("pinned");
    pinned = undefined;
  }
  function pin(ev: MouseEvent) {
    if (
      !prefs.highlight ||
      ev.button !== 0 ||
      !window.getSelection()?.isCollapsed ||
      ev.altKey ||
      ev.ctrlKey ||
      ev.shiftKey ||
      ev.metaKey
    )
      return;
    const el = ev.target as Element;
    if (el.closest("a,button")) return;
    const item = el.closest<HTMLElement>(".pair");
    const was = pinned === item;
    unpin();
    if (item && !was) {
      pinned = item;
      item.classList.add("pinned");
    }
  }
  function focus() {
    if (prefs.focus) {
      clearTimeout(restoreFocus);
      document.documentElement.setAttribute("data-jy-focused", "");
    }
  }
  function unfocus() {
    restoreFocus = window.setTimeout(
      () => document.documentElement.removeAttribute("data-jy-focused"),
      80,
    );
  }
  function escape(e: KeyboardEvent) {
    if (e.key === "Escape") unpin();
  }
  function reTheme() {
    for (const [root, items] of blocks)
      for (const row of items)
        if (row.host?.shadowRoot)
          row.host.shadowRoot.adoptedStyleSheets = [sheets[Number(dark(root))]];
  }
  const media = matchMedia("(prefers-color-scheme: dark)");
  const skip = ignored(options),
    blocks = new Map<HTMLElement, Row[]>();
  const marked = new Map<HTMLElement, [string | null, string | null]>();
  const mask =
    "data-jy-" +
    Array.from(crypto.getRandomValues(new Uint32Array(3))).join("-");
  const sheet = new CSSStyleSheet();

  function protect(el: HTMLElement) {
    if (
      el.closest(".notranslate,[translate=no]") ||
      marked.has(el) ||
      el.matches(
        "script,style,template,noscript,iframe,[hidden],[aria-hidden=true],jy-original,jy-toolbar,jy-reader",
      )
    )
      return;
    marked.set(el, [el.getAttribute("translate"), el.getAttribute("class")]);
    el.setAttribute("translate", "no");
    el.classList.add("notranslate");
  }
  function discard(row: Row) {
    if (pinned && pinned.getRootNode() === row.host?.shadowRoot) unpin();
    row.host?.remove();
    row.host = undefined;
    for (const el of row.nodes) el.removeAttribute(mask);
    row.nodes.clear();
    row.zh = "";
    row.pairs = [];
    row.merged = false;
  }
  function remember(root: HTMLElement) {
    if (!root.isConnected || root.closest(skip)) return;
    const data = runs(root, skip).map((r) => ({
      src: capture(r, root),
      zh: "",
      pairs: [],
      merged: false,
      nodes: new Set<HTMLElement>(),
    }));
    if (data.some((d) => readable(d.src.text.trim(), prefs.han, lang)))
      blocks.set(root, data);
    else blocks.delete(root);
  }
  function prepare(parent: Element) {
    if (translated()) return;
    if (parent instanceof HTMLElement && parent.matches(skip)) protect(parent);
    if (parent.closest(skip)) return;
    for (const el of parent.querySelectorAll(skip))
      if (el instanceof HTMLElement) protect(el);
    for (const root of rootsIn(parent, skip)) remember(root);
  }
  function paint(
    root: HTMLElement,
    row: Row,
    dst: Snapshot,
    host: HTMLElement,
    originalOnly: boolean,
  ) {
    const src = row.src,
      shadow = host.shadowRoot!;
    const match = matchPairs(
      src.text,
      dst.text,
      originalOnly ? "para" : prefs.mode,
      lang,
    );
    const pairs = match.pairs;
    row.merged = match.merged || (originalOnly && prefs.mode !== "para");

    shadow.adoptedStyleSheets = [sheets[Number(dark(root))]];
    host.addEventListener("mouseenter", focus);
    host.addEventListener("mouseleave", unfocus);
    shadow.addEventListener("click", pin as EventListener);
    if (originalOnly) host.setAttribute("data-partial", "");
    for (const { en, zh } of pairs) {
      const pair = document.createElement("span"),
        a = document.createElement("span"),
        b = document.createElement("span");
      pair.className = "pair";
      a.className = "en";
      b.className = "zh";
      a.dir = "auto";
      a.lang = lang;
      b.lang = "zh-Hans";
      b.dir = "ltr";
      richPart(src, en, a);
      richPart(dst, zh, b);
      if (originalOnly) {
        pair.append(a);
        host.style.margin = prefs.top
          ? prefs.gap + "px 0 0"
          : "0 0 " + prefs.gap + "px";
      } else pair.append(a, b);
      shadow.append(pair);
      row.pairs.push([
        clean(src.text.slice(en.start, en.end)),
        clean(dst.text.slice(zh.start, zh.end)),
      ]);
    }
  }
  function show(root: HTMLElement, row: Row, run: Run) {
    const text = run.text;
    if (
      clean(text) === clean(row.src.text) ||
      !/\p{Script=Han}/u.test(text) ||
      !readable(row.src.text.trim(), prefs.han, lang)
    ) {
      discard(row);
      return;
    }
    const fonts = new Set<HTMLElement>();
    let extra = false;
    for (const { node } of run.nodes) {
      let font = node.parentElement?.closest<HTMLElement>("font");
      if (!font || !root.contains(font)) {
        if (node.data.trim()) extra = true;
        continue;
      }
      while (
        font.parentElement?.tagName === "FONT" &&
        font.parentElement !== root
      )
        font = font.parentElement;
      fonts.add(font);
    }
    if (!fonts.size) {
      discard(row);
      return;
    }
    const nodes = new Set([...fonts, ...(run.breaks || [])]);
    if (
      row.zh === text &&
      row.host?.isConnected &&
      (extra ||
        (row.nodes.size === nodes.size &&
          [...nodes].every((n) => row.nodes.has(n))))
    )
      return;
    discard(row);
    const anchorNode = extra && prefs.top ? run.nodes.at(-1) : run.nodes[0];
    if (!anchorNode) return;
    let anchor: Node = anchorNode.node;
    while (anchor.parentNode && anchor.parentNode !== root)
      anchor = anchor.parentNode;
    if (anchor.parentNode !== root) return;
    const host = document.createElement("jy-original");
    host.setAttribute("translate", "no");
    host.className = "notranslate";
    host.style.cssText =
      "min-width:0!important;white-space:normal!important;text-align:inherit!important;";
    host.setAttribute(mask + "-host", "");
    host.attachShadow({ mode: "open" });
    root.insertBefore(host, extra && prefs.top ? anchor.nextSibling : anchor);
    row.host = host;
    try {
      paint(root, row, capture(run, root), host, extra);
      if (!row.pairs.length) {
        discard(row);
        return;
      }
      if (!extra) {
        row.nodes = nodes;
        for (const n of nodes) n.setAttribute(mask, "");
      }
      row.zh = text;
    } catch {
      discard(row);
    }
  }
  let previous = "";
  const dirty = new Set<HTMLElement>();

  let idle = 0;
  const backlog = new Map<HTMLElement, boolean>();
  function cancelBatch() {
    if (idle) cancelIdleCallback(idle);
    idle = 0;
    backlog.clear();
  }
  function schedule() {
    if (idle || !backlog.size) return;
    idle = requestIdleCallback(
      (deadline) => {
        idle = 0;
        const restore = preservePosition();
        let processed = 0;
        for (const [root, force] of backlog) {
          backlog.delete(root);
          const items = blocks.get(root);
          if (items && root.isConnected) renderBlock(root, items, force);
          if (++processed >= 28 || deadline.timeRemaining() < 2) break;
        }
        restore();
        if (backlog.size) schedule();
        else scan();
      },
      { timeout: 180 },
    );
  }
  function renderBlock(root: HTMLElement, items: Row[], force: boolean) {
    const current = runs(root, skip, mask);
    if (items.length !== current.length) {
      items.forEach(discard);
      return;
    }
    items.forEach((item, i) => {
      if (force) discard(item);
      show(root, item, current[i]);
    });
  }
  function scan(force = false) {
    if (stopped) return;
    if (seen && !translated()) {
      hooks.restored();
      return;
    }
    const first = translated() && !seen;
    if (first) {
      seen = true;
      appearance();
      window.addEventListener("keydown", escape);
      media.addEventListener("change", reTheme);
      document.adoptedStyleSheets.push(sheet);
    }
    const allowed = /^zh(?:-|$)/i.test(document.documentElement.lang);
    if (force || !allowed) cancelBatch();
    const restore = seen ? preservePosition() : () => {};
    const fast = new Set<HTMLElement>();
    if (
      seen &&
      allowed &&
      blocks.size > 64 &&
      (first || force || dirty.size > 64)
    ) {
      for (const root of blocks.keys()) {
        const rect = root.getBoundingClientRect();
        if (rect.bottom >= -innerHeight && rect.top <= 2 * innerHeight)
          fast.add(root);
      }
    }
    let done = 0,
      total = 0,
      merged = 0;
    for (const [root, items] of blocks) {
      if (!root.isConnected) {
        items.forEach(discard);
        blocks.delete(root);
        continue;
      }
      total += items.length;
      if (!seen || !allowed) {
        if (seen) items.forEach(discard);
        continue;
      }
      if (force || first || dirty.has(root)) {
        if (fast.size && !fast.has(root))
          backlog.set(root, force || backlog.get(root) || false);
        else {
          renderBlock(root, items, force || backlog.get(root) || false);
          backlog.delete(root);
        }
      }
      for (const item of items)
        if (item.zh) {
          done++;
          if (item.merged) merged++;
        }
    }
    dirty.clear();
    schedule();
    restore();
    const message = !seen
      ? "直接使用 Chrome 的翻译成中文"
      : backlog.size
        ? "正在分批排版"
        : !allowed
          ? "请在 Chrome 中选择简体中文"
          : done
            ? "网页双语"
            : "等待 Chrome 返回可匹配的中文段落";
    const key = message + done + "/" + total + "/" + merged;
    if (previous !== key) {
      previous = key;
      hooks.progress(done, total, message, merged);
    }
  }
  let full = false;
  const observer = new MutationObserver((records) => {
    if (!seen && !translated()) {
      if (!prefs.dynamic) return;
      const touched = new Set<HTMLElement>();
      for (const rec of records) {
        if (rec.type === "attributes") continue;
        const root = rootOf(rec.target);
        if (root && !root.closest("font,[translate=no]")) touched.add(root);
        for (const n of rec.addedNodes)
          if (
            n instanceof HTMLElement &&
            n.isConnected &&
            !n.closest("font,jy-original,jy-toolbar,jy-reader")
          )
            prepare(n);
      }
      for (const r of touched)
        if (!r.querySelector("font[dir=auto]")) remember(r);
      for (const r of blocks.keys()) if (!r.isConnected) blocks.delete(r);
      for (const el of marked.keys()) if (!el.isConnected) marked.delete(el);
      return;
    }
    let changed = false;
    for (const rec of records) {
      if (rec.type === "attributes") {
        if (rec.attributeName === "class" && translated() === seen) continue;
        full = true;
        changed = true;
        continue;
      }
      if (
        rec.type === "childList" &&
        [...rec.addedNodes, ...rec.removedNodes].every(
          (n) => n instanceof Element && n.matches("jy-original"),
        )
      )
        continue;
      const root = rootOf(rec.target);
      if (seen && prefs.dynamic && rec.type === "childList") {
        for (const node of rec.addedNodes) {
          if (
            !(node instanceof HTMLElement) ||
            !node.isConnected ||
            node.closest("font,jy-original,jy-toolbar,jy-reader") ||
            node.querySelector("font,jy-original")
          )
            continue;
          if (node.matches(skip)) {
            protect(node);
            continue;
          }
          for (const el of node.querySelectorAll(skip))
            if (el instanceof HTMLElement) protect(el);
          for (const newRoot of rootsIn(node, skip)) {
            if (
              !newRoot.querySelector("font,jy-original") &&
              node.contains(newRoot)
            )
              remember(newRoot);
          }
        }
      }
      if (root && blocks.has(root)) {
        dirty.add(root);
        changed = true;
      }
      if (
        rec.type === "childList" &&
        [...rec.removedNodes].some(
          (n) => n instanceof Element && n.querySelector("jy-original"),
        )
      )
        changed = true;
    }
    if (changed && !timer)
      timer = window.setTimeout(() => {
        timer = 0;
        scan(full);
        full = false;
      }, 140);
  });
  function close() {
    stopped = true;
    cancelBatch();
    clearTimeout(restoreFocus);
    unpin();
    if (seen) {
      window.removeEventListener("keydown", escape);
      media.removeEventListener("change", reTheme);
      document.documentElement.removeAttribute("data-jy-focused");
    }
    clearTimeout(timer);
    observer.disconnect();
    for (const rows of blocks.values()) rows.forEach(discard);
    blocks.clear();
    if (seen)
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => s !== sheet,
      );
    for (const [el, [attr, classes]] of marked) {
      if (el.getAttribute("translate") === "no") {
        if (attr === null) el.removeAttribute("translate");
        else el.setAttribute("translate", attr);
      }
      el.classList.remove("notranslate");
      if (classes === null && !el.className) el.removeAttribute("class");
    }
    marked.clear();
  }
  try {
    prepare(document.body);
    scan();
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "lang"],
    });
  } catch (e) {
    close();
    throw e;
  }
  return {
    close,

    update(next: Options) {
      const recalc = next.mode !== prefs.mode;
      const restore = seen ? preservePosition() : () => {};
      prefs = next;
      if (seen) {
        appearance();
        if (recalc) scan(true);
        restore();
      }
    },
    display(next: View) {
      if (view === next) return;
      const restore = preservePosition();
      view = next;
      appearance();
      restore();
    },
    repair() {
      if (seen) scan(true);
    },
    rows() {
      return Array.from(blocks.values())
        .flat()
        .filter((r) => r.zh && r.host?.isConnected)
        .sort((a, b) =>
          a.host!.compareDocumentPosition(b.host!) &
          Node.DOCUMENT_POSITION_FOLLOWING
            ? -1
            : 1,
        )
        .flatMap((r) => r.pairs);
    },
  };
}
