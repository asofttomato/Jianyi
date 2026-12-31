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
import {
  translated,
  isEdge,
  browserName,
  edgeChunk,
  EDGE_MARK,
} from "./browser";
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
// The browser retains ownership of every translated node. Only the display of
// a successfully paired run is replaced. Removing the CSS mask restores it.
export function nativeSession(options: Options, hooks: Hooks) {
  let prefs = options,
    seen = false,
    view: View = "both",
    stopped = false,
    timer = 0;
  const langTag = document.documentElement.lang.split("-")[0];
  const lang = /^[a-z]{2,3}$/i.test(langTag) ? langTag.toLowerCase() : "en";
  const edge = isEdge(),
    brand = browserName();
  // Edge mutates translated text nodes in place, so the original view swaps
  // them back to their pre-translation values without touching structure or
  // styles. Chrome replaces text nodes with <font> wrappers and keeps the
  // reconstructed-original view instead.
  const originalText = new Map<Text, string>();
  const rootMasked = new Set<HTMLElement>();
  const suppressed = new Set<Node>();
  let revertStack: { node: Text; value: string }[] = [];
  // Chrome wraps translated text in <font> elements; map each font back to the
  // original text node it replaced so the original view can restore in place.
  const origByRoot = new Map<
    HTMLElement,
    { parent: HTMLElement; data: string }[]
  >();
  const fontOriginal = new Map<HTMLElement, string>();
  let fontStack: { el: HTMLElement; value: string }[] = [];
  let softProtected: {
    el: HTMLElement;
    translate: string | null;
    cls: string | null;
  }[] = [];
  let cssKey = "";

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
    if (view === "original" && inplace()) {
      // The live page already shows the restored original text; keep the
      // bilingual hosts out of the way without touching page layout.
      sheet.replaceSync("jy-original{display:none!important}");
      unpin();
      document.documentElement.removeAttribute("data-jy-focused");
      return;
    }
    sheet.replaceSync(
      edge
        ? "[" +
            mask +
            "]:not([" +
            rootMask +
            "]){display:none!important}[" +
            rootMask +
            "]{font-size:0!important;line-height:0!important}[" +
            rootMask +
            "] *:not(jy-original){font-size:0!important;line-height:0!important}jy-original[" +
            mask +
            "-host]{display:block!important}"
        : "[" +
            mask +
            "]{display:none!important}jy-original[" +
            mask +
            "-host]{display:block!important}",
    );
    // Rebuilding the reading stylesheets parses CSS on every view switch;
    // reuse them until the preferences or the view actually change.
    const key = view + "|" + JSON.stringify(prefs);
    if (key !== cssKey) {
      cssKey = key;
      for (const [i, layer] of sheets.entries()) {
        const css = readingCSS(prefs, view, i === 1);
        layer.replaceSync(
          Array.from(css.cssRules, (r) => r.cssText).join("\n"),
        );
      }
    }
    if (!prefs.highlight) unpin();
    if (!prefs.focus)
      document.documentElement.removeAttribute("data-jy-focused");
  }
  function unpin() {
    pinned?.classList.remove("pinned");
    pinned = undefined;
  }
  function captureText(parent: Element) {
    if (translated()) return;
    const walker = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = (n as Text).parentElement;
        return p &&
          !p.closest(
            "script,style,noscript,template,textarea,jy-original,jy-toolbar,jy-reader",
          )
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });
    while (walker.nextNode()) {
      const n = walker.currentNode as Text;
      if (!originalText.has(n)) originalText.set(n, n.data);
    }
  }
  function undoProtection() {
    for (const { el, translate, cls } of softProtected) {
      suppressed.add(el);
      if (translate === null) el.removeAttribute("translate");
      else el.setAttribute("translate", translate);
      if (cls === null) el.removeAttribute("class");
      else el.setAttribute("class", cls);
    }
    softProtected = [];
  }
  // Temporarily swap every translated text node back to its pre-translation
  // value. Structure, styles and listeners stay untouched, so buttons, icons
  // and links render exactly as they did before translation.
  const inplace = () => edge || fontOriginal.size > 0;
  function softRevert() {
    if (revertStack.length || fontStack.length) return;
    if (edge) {
      for (const [node, value] of originalText) {
        if (!node.isConnected || node.data === value) continue;
        revertStack.push({ node, value: node.data });
        suppressed.add(node);
        node.data = value;
      }
    } else {
      for (const [font, orig] of fontOriginal) {
        if (!font.isConnected || font.textContent === orig) continue;
        fontStack.push({ el: font, value: font.textContent || "" });
        suppressed.add(font);
        font.textContent = orig;
      }
    }
    const prot = edge
      ? Array.from(
          document.querySelectorAll<HTMLElement>("[" + EDGE_MARK + "]"),
        )
      : Array.from(fontOriginal.keys());
    for (const el of prot) {
      if (marked.has(el)) continue;
      suppressed.add(el);
      softProtected.push({
        el,
        translate: el.getAttribute("translate"),
        cls: el.getAttribute("class"),
      });
      el.setAttribute("translate", "no");
      el.classList.add("notranslate");
    }
    for (const el of masked.keys()) {
      el.removeAttribute(mask);
      el.removeAttribute(rootMask);
    }
  }
  function softRestore() {
    for (const { node, value } of revertStack) {
      if (!node.isConnected) continue;
      suppressed.add(node);
      node.data = value;
    }
    revertStack = [];
    for (const { el, value } of fontStack) {
      if (!el.isConnected) continue;
      suppressed.add(el);
      el.textContent = value;
    }
    fontStack = [];
    undoProtection();
    for (const el of masked.keys()) {
      suppressed.add(el);
      el.setAttribute(mask, "");
      if (rootMasked.has(el)) el.setAttribute(rootMask, "");
    }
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
  const rootMask = mask + "-root";
  const sheet = new CSSStyleSheet();
  const masked = new Map<HTMLElement, number>();
  const typography = new WeakMap<
    HTMLElement,
    { fontSize: string; lineHeight: string }
  >();

  function maskNode(el: HTMLElement, rootChunk: boolean) {
    const current = masked.get(el);
    if (current) {
      masked.set(el, current + 1);
      return;
    }
    masked.set(el, 1);
    el.setAttribute(mask, "");
    if (rootChunk) {
      el.setAttribute(rootMask, "");
      rootMasked.add(el);
    }
  }
  function unmaskNode(el: HTMLElement) {
    const current = masked.get(el);
    if (current) {
      if (current > 1) {
        masked.set(el, current - 1);
        return;
      }
      masked.delete(el);
    }
    el.removeAttribute(mask);
    el.removeAttribute(rootMask);
    rootMasked.delete(el);
  }
  // Edge can translate a block element itself (instead of wrapping text in
  // <font> elements). Its text is hidden with font-size:0 while our shadow
  // host stays visible and keeps the original typography.
  function rootTypography(root: HTMLElement) {
    if (!root.hasAttribute(mask)) {
      const css = getComputedStyle(root);
      const value = { fontSize: css.fontSize, lineHeight: css.lineHeight };
      typography.set(root, value);
      return value;
    }
    return (
      typography.get(root) || { fontSize: "inherit", lineHeight: "inherit" }
    );
  }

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
    for (const el of row.nodes) unmaskNode(el);
    row.nodes.clear();
    row.zh = "";
    row.pairs = [];
    row.merged = false;
  }
  function remember(root: HTMLElement) {
    if (!root.isConnected || root.closest(skip)) return;
    const list = runs(root, skip);
    origByRoot.set(
      root,
      list.flatMap((r) =>
        r.nodes
          .filter((n) => n.node.parentElement)
          .map((n) => ({
            parent: n.node.parentElement as HTMLElement,
            data: n.node.data,
          })),
      ),
    );
    const data = list.map((r) => ({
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
  function topFont(node: Text, root: HTMLElement) {
    let font = node.parentElement?.closest<HTMLElement>("font");
    if (!font || !root.contains(font)) return undefined;
    while (
      font.parentElement?.tagName === "FONT" &&
      font.parentElement !== root
    )
      font = font.parentElement;
    return font;
  }
  function mapFonts(root: HTMLElement, run: Run) {
    const orig = origByRoot.get(root);
    if (!orig?.length) return;
    const byParent = new Map<HTMLElement, string[]>();
    for (const o of orig) {
      const list = byParent.get(o.parent) || [];
      list.push(o.data);
      byParent.set(o.parent, list);
    }
    const used = new Map<HTMLElement, number>();
    for (const { node } of run.nodes) {
      const font = topFont(node, root);
      const parent = font?.parentElement as HTMLElement | undefined;
      if (!font || !parent || fontOriginal.has(font)) continue;
      const list = byParent.get(parent);
      if (!list) continue;
      const i = used.get(parent) || 0;
      used.set(parent, i + 1);
      if (i < list.length) fontOriginal.set(font, list[i]);
    }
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
      if (edge) {
        pair.setAttribute("translate", "no");
        pair.classList.add("notranslate");
      }
      a.className = "en";
      b.className = "zh";
      a.dir = "auto";
      a.lang = lang;
      b.lang = "zh-Hans";
      b.dir = "ltr";
      if (edge) {
        a.setAttribute("translate", "no");
        b.setAttribute("translate", "no");
      }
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
    const chunks = new Set<HTMLElement>();
    let extra = false;
    if (edge) {
      for (const { node } of run.nodes) {
        const chunk = edgeChunk(node, root);
        if (!chunk) {
          if (node.data.trim()) extra = true;
          continue;
        }
        chunks.add(chunk);
      }
    } else {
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
        chunks.add(font);
      }
      mapFonts(root, run);
    }
    if (!chunks.size) {
      discard(row);
      return;
    }
    const nodes = new Set([...chunks, ...(run.breaks || [])]);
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
    if (edge && chunks.has(root)) {
      const style = rootTypography(root);
      host.style.setProperty("font-size", style.fontSize);
      host.style.setProperty("line-height", style.lineHeight);
    }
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
        for (const n of nodes) maskNode(n, edge && n === root);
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
    if (view === "original" && inplace()) return;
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
    const allowed = edge || /^zh(?:-|$)/i.test(document.documentElement.lang);
    const frozen = view === "original" && inplace();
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
      if (!frozen && (force || first || dirty.has(root))) {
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
      ? edge
        ? "请在 " + brand + " 中右键翻译成中文"
        : "直接使用 " + brand + " 的翻译成中文"
      : backlog.size
        ? "正在分批排版"
        : !allowed
          ? "请在 " + brand + " 中选择简体中文"
          : done
            ? "网页双语"
            : edge
              ? "请在 Edge 中将网页翻译为中文"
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
      for (const rec of records) {
        if (rec.type === "characterData" && rec.target instanceof Text)
          originalText.set(rec.target, rec.target.data);
        if (rec.type === "childList")
          for (const n of rec.addedNodes)
            if (n instanceof HTMLElement && n.isConnected) captureText(n);
      }
      if (!prefs.dynamic) return;
      const touched = new Set<HTMLElement>();
      for (const rec of records) {
        if (rec.type === "attributes") continue;
        const root = rootOf(rec.target);
        if (
          root &&
          !root.closest(edge ? "[translate=no]" : "font,[translate=no]")
        )
          touched.add(root);
        for (const n of rec.addedNodes)
          if (
            n instanceof HTMLElement &&
            n.isConnected &&
            !n.closest(
              edge
                ? "jy-original,jy-toolbar,jy-reader"
                : "font,jy-original,jy-toolbar,jy-reader",
            )
          )
            prepare(n);
      }
      for (const r of touched)
        if (edge || !r.querySelector("font[dir=auto]")) remember(r);
      for (const r of blocks.keys()) if (!r.isConnected) blocks.delete(r);
      for (const el of marked.keys()) if (!el.isConnected) marked.delete(el);
      return;
    }
    let changed = false;
    for (const rec of records) {
      if (suppressed.has(rec.target)) continue;
      if (rec.type === "attributes") {
        if (rec.attributeName === EDGE_MARK) {
          if (edge) {
            const root = rootOf(rec.target);
            if (root && blocks.has(root)) dirty.add(root);
            if (translated() !== seen) full = true;
            changed = true;
            continue;
          }
        }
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
            node.closest(
              edge
                ? "jy-original,jy-toolbar,jy-reader"
                : "font,jy-original,jy-toolbar,jy-reader",
            ) ||
            node.querySelector(
              edge ? "jy-original,jy-toolbar,jy-reader" : "font,jy-original",
            )
          )
            continue;
          if (
            edge &&
            (node.matches("[" + EDGE_MARK + "]") ||
              node.querySelector("[" + EDGE_MARK + "]"))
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
              !newRoot.querySelector(
                edge ? "jy-original,jy-toolbar,jy-reader" : "font,jy-original",
              ) &&
              node.contains(newRoot)
            ) {
              remember(newRoot);
              if (blocks.has(newRoot)) changed = true;
            }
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
    suppressed.clear();
    if (translated() !== seen) {
      full = true;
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
    revertStack = [];
    fontStack = [];
    undoProtection();
    suppressed.clear();
    observer.disconnect();
    for (const rows of blocks.values()) rows.forEach(discard);
    blocks.clear();
    for (const el of masked.keys()) {
      el.removeAttribute(mask);
      el.removeAttribute(rootMask);
    }
    masked.clear();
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
    captureText(document.body);
    prepare(document.body);
    scan();
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      ...(edge ? { attributes: true, attributeFilter: [EDGE_MARK] } : {}),
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: edge ? ["class", "lang", EDGE_MARK] : ["class", "lang"],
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
      if (view === "original" && inplace()) softRestore();
      view = next;
      if (next === "original" && inplace()) softRevert();
      appearance();
      restore();
    },
    repair() {
      if (seen && !(view === "original" && inplace())) scan(true);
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
