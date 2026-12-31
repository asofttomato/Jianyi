import { modes, views, names, type View, preset } from "./appearance";
import { translationName } from "./browser";
import { type Options } from "./shared";

type Actions = {
  view: (v: View) => void;
  change: (data: Partial<Options>) => void;
  columns: () => void;
  repair: () => void;
  hide: () => void;
};
export function toolbar(actions: Actions) {
  const host = document.createElement("jy-toolbar");
  host.className = "notranslate";
  host.setAttribute("translate", "no");
  host.dir = "ltr";
  host.style.cssText =
    "all:initial;position:fixed!important;z-index:2147483646!important;display:block!important;width:40px!important;height:40px!important;right:12px;bottom:20%";
  const sh = host.attachShadow({ mode: "open" });
  const css = document.createElement("style");
  css.textContent = `
  *{box-sizing:border-box}
  button,select{font:13px/1.45 "Microsoft YaHei",system-ui;cursor:pointer;border:0;border-radius:7px;background:transparent;color:inherit;padding:6px 8px}
  button:hover,.active{color:#075e51;background:#dcf2e8}button:focus-visible,select:focus-visible{outline:2px solid #368e7e}
  .handle{background:#0e6457;color:#fff;font:600 16px system-ui;width:40px;height:40px;border-radius:13px;box-shadow:0 3px 16px #082c2430;touch-action:none;cursor:grab;opacity:.82;transition:opacity .15s;border:1px solid #ffffff70}
  :host(:hover) .handle,.handle:focus{opacity:1}
  .panel{position:absolute;right:40px;top:0;padding:0 8px;max-height:96vh;overflow:auto;overscroll-behavior:contain;width:min(256px,calc(100vw - 58px));color:#193d35;font:13px/1.5 "Microsoft YaHei",system-ui;filter:drop-shadow(0 4px 12px #16382e1f)}
  .inside{background:#fff;padding:10px;border:1px solid #d8e6df;border-radius:15px;display:grid;gap:8px}
  .row{display:flex;align-items:center;justify-content:space-between;gap:3px}
  .tab{background:#f0f5f3;border-radius:9px;padding:3px}
  .tab button{flex:1}.tab .active{background:#106858;color:white}
  select{background:#f0f5f3;min-width:110px;max-width:140px}b{font-size:14px;color:#106858}
  .foot{border-top:1px solid #e3ede9;padding-top:6px}
  .label{padding-left:5px}.small{background:#f0f5f3;color:#116759;font-size:15px;line-height:1.2;min-width:30px}
  [hidden]{display:none!important}
 `;
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cl = "",
    text = "",
  ) => {
    const el = document.createElement(tag);
    el.className = cl;
    el.textContent = text;
    return el;
  };
  const handle = make("button", "handle", "双"),
    panel = make("div", "panel"),
    inner = make("div", "inside");
  handle.title = "间译 · 拖动可贴边，点击固定工具栏";
  handle.setAttribute("aria-label", "双语阅读工具栏");
  panel.hidden = true;
  panel.append(inner);
  sh.append(css, handle, panel);
  const row = (text = "", cl = "") => {
    const r = make("div", "row " + cl);
    if (text) r.append(make("span", "label", text));
    inner.append(r);
    return r;
  };
  const button = (r: HTMLElement, name: string, fn: () => void, cl = "") => {
    const el = make("button", cl, name);
    el.onclick = fn;
    r.append(el);
    return el;
  };
  const selector = (
    r: HTMLElement,
    values: Record<string, string>,
    fn: (v: string) => void,
  ) => {
    const el = make("select");
    el.setAttribute("aria-label", r.textContent || "");
    for (const [k, v] of Object.entries(values)) el.add(new Option(v, k));
    el.onchange = () => fn(el.value);
    r.append(el);
    return el;
  };
  let side = "right",
    ratio = 0.8,
    locked = false,
    drag = false,
    timeout = 0,
    moved = false;
  let prefs: Options;
  const head = row();
  head.append(make("b", "label", "间译"));
  button(head, "收起", () => {
    locked = false;
    close();
  });
  const tabs = row("", "tab");
  for (const [k, v] of Object.entries(views))
    button(tabs, v, () => actions.view(k as View)).dataset.view = k;
  const layout = selector(row("对照方式"), modes, (mode) =>
    actions.change({ mode }),
  );
  let saved: Record<string, { name: string; values: Partial<Options> }> = {};
  const currentTheme = () => {
    if (!prefs) return;
    const matches = (values: Partial<Options>) =>
      Object.entries(values).every(([k, v]) => prefs[k as keyof Options] === v);
    theme.value =
      Object.entries(saved).find(([, s]) => matches(s.values))?.[0] ||
      (matches(preset(prefs.theme)) ? prefs.theme : "custom");
  };
  const theme = selector(row("阅读主题"), names, (key) => {
    if (key !== "custom") actions.change(saved[key]?.values ?? preset(key));
  });
  const custom = new Option("自定义", "custom");
  custom.disabled = true;
  theme.add(custom);
  function refreshThemes(data: unknown) {
    saved = (data || {}) as typeof saved;
    for (const option of Array.from(theme.options))
      if (option.value.startsWith("style-")) option.remove();
    for (const [id, s] of Object.entries(saved))
      theme.add(new Option("★ " + s.name, id), custom);
    currentTheme();
  }
  function storageChanged(
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) {
    if (area === "local" && changes.savedStyles)
      refreshThemes(changes.savedStyles.newValue);
  }
  chrome.storage.onChanged.addListener(storageChanged);
  void chrome.storage.local
    .get("savedStyles")
    .then((data) => refreshThemes(data.savedStyles));
  const sizes = row("译文字号");
  const step = (n: number) =>
    actions.change({
      size: Math.max(10, Math.min(40, (prefs.size || 16) + n)),
    });
  button(sizes, "−", () => step(-1), "small");
  const value = make("span");
  sizes.append(value);
  button(sizes, "+", () => step(1), "small");
  const google = row(translationName() + " · 保留网页样式");
  const foot = row("", "foot");
  button(foot, "双栏", actions.columns).title = "打开或关闭双栏 · Alt + 4";
  const repair = button(foot, "重排", actions.repair);
  const hide = button(foot, "隐藏工具", actions.hide);
  hide.title = "在扩展的偏好设置中可重新开启";
  function place() {
    host.style.setProperty(
      "right",
      side === "right" ? "10px" : "auto",
      "important",
    );
    host.style.setProperty(
      "left",
      side === "left" ? "10px" : "auto",
      "important",
    );
    host.style.setProperty("bottom", "auto", "important");
    host.style.setProperty(
      "top",
      Math.max(4, Math.min(innerHeight - 44, ratio * innerHeight - 20)) + "px",
      "important",
    );
    panel.style.right = side === "right" ? "40px" : "auto";
    panel.style.left = side === "left" ? "40px" : "auto";
    if (!panel.hidden) {
      const y = host.getBoundingClientRect().top,
        h = panel.offsetHeight;
      panel.style.top =
        Math.max(6 - y, Math.min(20 - h / 2, innerHeight - h - 6 - y)) + "px";
    }
  }
  function open() {
    clearTimeout(timeout);
    panel.hidden = false;
    place();
    handle.setAttribute("aria-expanded", "true");
  }
  function close() {
    panel.hidden = true;
    handle.setAttribute("aria-expanded", "false");
  }
  function leave() {
    clearTimeout(timeout);
    timeout = window.setTimeout(() => {
      if (!locked && !drag && !host.matches(":hover")) close();
    }, 350);
  }
  handle.onmouseenter = () => {
    if (!drag) open();
  };
  host.onmouseenter = () => clearTimeout(timeout);
  host.onmouseleave = leave;
  handle.onclick = () => {
    if (moved) {
      moved = false;
      return;
    }
    locked = !locked;
    locked ? open() : close();
  };
  handle.onpointerdown = (e) => {
    if (e.button !== 0) return;
    drag = true;
    moved = false;
    handle.setPointerCapture(e.pointerId);
    const x = e.clientX,
      y = e.clientY;
    handle.onpointermove = (ev) => {
      if (!drag || Math.hypot(ev.clientX - x, ev.clientY - y) < 6) return;
      moved = true;
      locked = false;
      close();
      ratio = Math.max(0, Math.min(1, ev.clientY / innerHeight));
      side = ev.clientX < innerWidth / 2 ? "left" : "right";
      place();
    };
  };
  handle.onlostpointercapture = () => {
    drag = false;
    handle.onpointermove = null;
    if (moved) void chrome.storage.local.set({ dock: { ratio, side } });
  };
  host.onkeydown = (e) => {
    if (e.key === "Escape") {
      locked = false;
      close();
      handle.focus();
    }
  };
  document.documentElement.append(host);
  place();
  void chrome.storage.local.get("dock").then(({ dock }) => {
    if (!dock || drag || moved) return;
    const d = dock as { side: string; ratio: number };
    if (Number.isFinite(d.ratio)) {
      ratio = d.ratio;
      side = d.side;
      place();
    }
  });
  window.addEventListener("resize", place);
  return {
    update(o: Options, v: View) {
      prefs = o;
      handle.textContent = { both: "双", chinese: "中", original: "原" }[v];
      for (const b of tabs.querySelectorAll("button")) {
        b.classList.toggle("active", b.dataset.view === v);
        b.setAttribute("aria-pressed", String(b.dataset.view === v));
      }
      const chinese = v === "chinese";
      google.hidden = !chinese;
      for (const item of [
        layout.parentElement!,
        theme.parentElement!,
        sizes,
        repair,
      ])
        item.hidden = chinese;
      if (!panel.hidden) place();
      layout.value = o.mode;
      currentTheme();
      value.textContent = o.size ? o.size + " px" : "跟随";
    },
    close() {
      clearTimeout(timeout);
      chrome.storage.onChanged.removeListener(storageChanged);
      window.removeEventListener("resize", place);
      host.remove();
    },
  };
}
