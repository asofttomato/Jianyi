import { appearance, paper, sourceStyle, names, preset } from "./appearance";
import { browserKind, browserName, translationName } from "./browser";
import {
  defaults,
  fonts,
  getPrefs,
  inject,
  settingsKey,
  pauseKey,
  styleFor,
  type Options,
  type Status,
} from "./shared";
const $ = <T extends HTMLElement = HTMLElement>(s: string) =>
  document.querySelector<T>(s)!;
const all = (s: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(s));
let o = { ...defaults },
  host = "",
  tabId = 0,
  ready = false,
  last = "",
  until = 0;
let native = false;
const follow = $<HTMLInputElement>("#followSite"),
  display = $<HTMLButtonElement>("#repair");
const local = $<HTMLInputElement>("#local");
function note(msg: string) {
  $("#status").textContent = msg;
  until = Date.now() + 3000;
}
function send(action: string) {
  return chrome.tabs.sendMessage(tabId, { action });
}
function select(k: string, entries: Record<string, string>) {
  for (const [value, name] of Object.entries(entries))
    $<HTMLSelectElement>("[data-k=" + k + "]").add(new Option(name, value));
}
const palette = [
  "#116d60",
  "#2862c1",
  "#8551b1",
  "#bd5624",
  "#24282d",
  "#ebf1ef",
];
function slider(k: string, label: string, min: number, max: number, step = 1) {
  return (
    "<label>" +
    label +
    '<input data-k="' +
    k +
    '" type="range" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '"><output></output></label>'
  );
}
function check(k: string, title: string) {
  return (
    '<label><input type="checkbox" data-k="' + k + '">' + title + "</label>"
  );
}
function line(...fields: string[]) {
  return '<div class="row">' + fields.join("") + "</div>";
}
const theme = $<HTMLSelectElement>("#theme");
let styles: Record<string, { name: string; values: Partial<Options> }> = {};
function themeList() {
  theme.replaceChildren();
  for (const [id, title] of Object.entries(names))
    theme.add(new Option(title, id));
  for (const [id, s] of Object.entries(styles))
    theme.add(new Option("★ " + s.name, id));
  const custom = new Option("自定义", "custom");
  custom.disabled = true;
  theme.add(custom);
}
function applyStyles(key: string) {
  Object.assign(o, styles[key]?.values ?? preset(key));
  save();
  theme.value = key;
  $("#forget").hidden = !styles[key];
}
theme.onchange = () => applyStyles(theme.value);
$("#storeStyle").onclick = () => {
  $("#saveBox").hidden = false;
  $("#themeName").focus();
};
$("#cancel").onclick = () => {
  $("#saveBox").hidden = true;
};
$("#confirmStyle").onclick = async () => {
  const input = $<HTMLInputElement>("#themeName"),
    name = input.value.trim();
  if (!name) return note("请填写主题名称");
  const key = "style-" + crypto.randomUUID();
  styles[key] = { name, values: appearance(o) };
  await chrome.storage.local.set({ savedStyles: styles });
  themeList();
  theme.value = key;
  $("#forget").hidden = false;
  input.value = "";
  $("#saveBox").hidden = true;
  note("主题已保存在本机");
};
$("#forget").onclick = async () => {
  if (!styles[theme.value]) return;
  delete styles[theme.value];
  await chrome.storage.local.set({ savedStyles: styles });
  themeList();
  render();
  note("已移除这个主题，当前样式仍保留");
};
$("#spaceSliders").innerHTML =
  line(slider("gap", "中英间距", 0, 32), slider("pairGap", "组间距", 0, 40)) +
  line(
    slider("blockGap", "段前留白", 0, 40),
    slider("indent", "中文缩进", 0, 60),
  ) +
  line(
    slider("maxWidth", "译文最大宽度", 0, 1200, 20),
    "<small>0 为跟随网页</small>",
  );
for (const en of [false, true]) {
  const pane = en ? "original" : "style";
  const key = (name: string) =>
    en ? "en" + name[0].toUpperCase() + name.slice(1) : name;
  const autoKey = en ? "enAuto" : "autoColor",
    colorKey = en ? "enColor" : "color";
  $("#" + pane).innerHTML =
    line(
      '<label>字体<select data-k="' + key("font") + '"></select></label>',
      '<label>字号<select data-k="' + key("size") + '"></select></label>',
      check(key("bold"), "加粗"),
    ) +
    line(
      "<span>颜色</span>",
      '<button class="adaptive">自动</button>',
      '<div class="palette" id="' + (en ? "enPalette" : "palette") + '"></div>',
      '<input type="color" aria-label="自选颜色" data-k="' + colorKey + '">',
    ) +
    line(
      slider(key("line"), "行高", en ? 0 : 1, 2.6, 0.05),
      slider(key("alpha"), "不透明度", 10, 100),
    ) +
    line(
      check(key("box"), "底纹"),
      check(key("underline"), "下划线"),
      en ? "" : check("border", "左侧线"),
      '<button class="resetStyle">还原样式</button>',
    );
  select(
    key("font"),
    Object.fromEntries(Object.keys(fonts).map((k) => [k, k])),
  );
  select(key("size"), {
    "0": "跟随网页",
    ...Object.fromEntries(
      Array.from({ length: 31 }, (_, i) => [i + 10, i + 10 + " px"]),
    ),
  });
  for (const c of palette) {
    const b = document.createElement("button");
    b.title = c;
    b.style.background = c;
    b.onclick = () => {
      o[colorKey] = c;
      o[autoKey] = false;
      save();
    };
    $("#" + pane + " .palette").append(b);
  }
  $("#" + pane + " .adaptive").onclick = () => {
    o[autoKey] = true;
    save();
  };
  $("#" + pane + " .resetStyle").onclick = () => {
    for (const el of all("#" + pane + " [data-k]")) {
      const k = el.dataset.k as keyof Options;
      Object.assign(o, { [k]: defaults[k] });
    }
    o[autoKey] = true;
    save();
  };
}

for (const [k, v] of Object.entries({
  tables: "表格与数据网格",
  code: "代码与预格式文本",
  nav: "导航栏与菜单",
  han: "已有中文",
  headings: "标题",
  lists: "列表",
  comments: "评论区",
  captions: "图片说明",
})) {
  const label = document.createElement("label"),
    input = document.createElement("input");
  input.type = "checkbox";
  input.dataset.k = k;
  label.append(input, v);
  $("#filters").append(label);
}
function preview() {
  const box = $("#sample");
  box.replaceChildren();

  const samples: Record<string, string> = {
    para: "每段原文下显示整段中文",
    sentence: "按句对应，句数不一致时整段显示",
    smart: "长句优先按对应的逗号、分号等分开",
  };
  $("#hint").textContent = samples[o.mode];
  const pairs =
    o.mode === "para"
      ? [
          [
            "It rained all night. The sky is clear now.",
            "雨下了一整夜。现在天晴了。",
          ],
        ]
      : [["It rained all night.", "雨下了一整夜。"]];
  for (const [en, zh] of pairs) {
    const a = document.createElement("div"),
      b = document.createElement("div");
    box.style.background = paper(o);
    Object.assign(a.style, sourceStyle(o));
    a.textContent = en;
    b.textContent = zh;
    Object.assign(
      b.style,
      styleFor(o, matchMedia("(prefers-color-scheme: dark)").matches),
      { [o.top ? "marginBottom" : "marginTop"]: o.gap + "px" },
    );
    box.append(...(o.top ? [b, a] : [a, b]));
  }
}
function render() {
  for (const el of all("[data-k]")) {
    const i = el as HTMLInputElement,
      v = o[i.dataset.k as keyof Options];
    if (i.type === "checkbox") i.checked = !!v;
    else i.value = String(v);
    if (i.type === "range")
      i.nextElementSibling!.textContent =
        (i.dataset.k === "enLine" && !v ? "继承" : String(v)) +
        (i.dataset.k === "gap"
          ? "px"
          : ["enAlpha", "alpha", "markStrength"].includes(i.dataset.k!)
            ? "%"
            : "");
  }
  for (const b of all("[data-m]"))
    b.classList.toggle("on", b.dataset.m === o.mode);

  for (const en of [false, true]) {
    const auto = en ? o.enAuto : o.autoColor,
      color = en ? o.enColor : o.color,
      sel = en ? "#original" : "#style";
    for (const b of all(sel + " .palette button"))
      b.classList.toggle("on", !auto && b.title === color);
    $(sel + " .adaptive").classList.toggle("on", auto);
    $(sel + " input[type=color]").classList.toggle(
      "on",
      !auto && !palette.includes(color),
    );
  }
  const chosen = Object.entries(styles).find(([, s]) =>
    Object.entries(s.values).every(([k, v]) => o[k as keyof Options] === v),
  )?.[0];
  const standard = Object.entries(preset(o.theme)).every(
    ([k, v]) => o[k as keyof Options] === v,
  );
  theme.value = chosen || (standard ? o.theme : "custom");
  $("#forget").hidden = !chosen;
  preview();
}
function save() {
  render();
  void chrome.storage.local.set({
    [local.checked ? settingsKey(host) : "options"]: o,
  });
}
for (const el of all("[data-k]")) {
  const i = el as HTMLInputElement;
  i.oninput = () => {
    const k = i.dataset.k as keyof Options;
    Object.assign(o, {
      [k]:
        i.type === "checkbox"
          ? i.checked
          : typeof defaults[k] === "number"
            ? Number(i.value)
            : i.value,
    });
    if (k === "color") o.autoColor = false;
    if (k === "enColor") o.enAuto = false;
    if (k === "enLine" && o.enLine < 1) o.enLine = o.enLine < 0.5 ? 0 : 1;
    save();
  };
}
for (const b of all("[data-m]"))
  b.onclick = () => {
    o.mode = b.dataset.m!;
    save();
  };
for (const b of all("[data-t]"))
  b.onclick = () => {
    $("#options").scrollTop = 0;
    for (const item of all("[data-t]")) item.classList.toggle("on", item === b);
    for (const sec of all("section")) sec.hidden = sec.id !== b.dataset.t;
  };
$("#reset").onclick = () => {
  o = { ...defaults };
  save();
  note("已恢复当前设置的默认值");
};
$("#key").onclick = () =>
  chrome.tabs.create({
    url:
      (browserKind() === "edge" ? "edge" : "chrome") +
      "://extensions/shortcuts",
  });
$("#copy").onclick = async () => {
  try {
    const t = await send("copy");
    if (!t) return note("请先翻译网页");
    await navigator.clipboard.writeText(t);
    note("已复制当前已翻译的双语内容");
  } catch {
    note("复制失败，请检查剪贴板权限");
  }
};
local.onchange = async () => {
  if (local.checked) save();
  else {
    await chrome.storage.local.remove(settingsKey(host));
    o = (await getPrefs(host)).prefs;
    render();
  }
};
$("#dual").onclick = async () => {
  if (await send("dual")) window.close();
  else note("请等待网页完成翻译");
};
$("#backup").onclick = () => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(o, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "jianyi-reader.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
const upload = $<HTMLInputElement>("#upload");
$("#restore").onclick = () => upload.click();
upload.onchange = async () => {
  const file = upload.files?.[0];
  if (!file) return;
  upload.value = "";
  try {
    if (file.size > 20000) throw Error();
    const data = JSON.parse(await file.text());
    const next = { ...defaults };
    for (const key of Object.keys(defaults) as (keyof Options)[]) {
      const value = data[key] === undefined ? defaults[key] : data[key];
      if (typeof value !== typeof defaults[key]) throw Error();
      const input = $<HTMLInputElement>("[data-k=" + key + "]");
      if (
        input?.type === "range" &&
        (!Number.isFinite(value) || value < +input.min || value > +input.max)
      )
        throw Error();
      if (
        input instanceof HTMLSelectElement &&
        !Array.from(input.options).some((x) => x.value === String(value))
      )
        throw Error();
      Object.assign(next, { [key]: value });
    }
    if (
      ![next.color, next.enColor, next.markColor].every((c) =>
        /^#[a-f0-9]{6}$/i.test(c),
      ) ||
      !Object.hasOwn(names, next.theme) ||
      !["line", "visual", "sentence", "para", "smart"].includes(next.mode)
    )
      throw Error();
    if (next.mode === "visual" || next.mode === "line")
      next.mode = defaults.mode;
    o = next;
    save();
    note("已导入当前偏好");
  } catch {
    note("无法导入，请选择间译导出的设置文件");
  }
};
function update(s: Status) {
  native = !!s.native;
  const kind = s.browser || browserKind(),
    brand = browserName(kind),
    engine = translationName(kind);

  display.hidden = !native || s.view === "chinese";

  for (const b of all("[data-view]")) {
    const on = b.dataset.view === (s.view || "both");
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
  $("#copy").hidden = !s.done;
  $("#filterHint").textContent = s.chromeTranslated
    ? "先让 " + brand + " 恢复原文，再修改跳过范围"
    : "勾选要跳过的内容";

  follow.disabled = !ready || !!s.chromeTranslated;
  for (const input of all("#filters input"))
    (input as HTMLInputElement).disabled = !!s.chromeTranslated;
  $<HTMLButtonElement>("#dual").disabled = !s.done;
  if (Date.now() < until) return;

  const desc =
    native && s.view === "chinese"
      ? engine + " · 保留网页样式"
      : s.notice ||
        (!native && s.chromeTranslated && !follow.checked
          ? "此网站已暂停自动对照"
          : !native && s.chromeTranslated
            ? "请先让 " + brand + " 显示原文，再重新翻译"
            : !native && s.armed
              ? "在网页上右键翻译成中文，即可自动对照"
              : [
                  s.phase,
                  s.total && native ? s.done + " / " + s.total : "",
                  s.merged ? s.merged + " 处整段显示" : "",
                ]
                  .filter(Boolean)
                  .join(" · "));
  if (desc !== last || $("#status").textContent !== desc)
    $("#status").textContent = last = desc;
}
async function poll(action = "status") {
  try {
    update(await send(action));
  } catch {
    ready = false;
    follow.disabled = true;
    note("页面已变化，请重新打开插件");
  }
}

follow.onchange = async () => {
  const key = pauseKey(host);
  if (follow.checked) await chrome.storage.local.remove(key);
  else await chrome.storage.local.set({ [key]: true });
  note(
    follow.checked
      ? "已启用，直接使用 " + browserName() + " 翻译即可"
      : "已暂停此网站的自动对照",
  );
};
display.onclick = () => {
  until = 0;
  void poll("repair");
  note("已重新排版");
};
for (const b of all("[data-view]"))
  b.onclick = () => {
    if (!native)
      return note("请先使用 " + browserName() + " 网页翻译，再切换显示语言");
    until = 0;
    void poll(b.dataset.view!);
  };
async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = new URL(tab.url || "about:blank");
  host = url.hostname;
  tabId = tab.id!;
  $("#domain").textContent = host || "当前页面";
  styles = ((await chrome.storage.local.get("savedStyles")).savedStyles ||
    {}) as typeof styles;
  themeList();
  const saved = await getPrefs(host);
  follow.checked = !(await chrome.storage.local.get(pauseKey(host)))[
    pauseKey(host)
  ];
  o = saved.prefs;
  local.checked = saved.local;
  render();
  local.disabled = true;
  try {
    if (!["http:", "https:", "file:"].includes(url.protocol)) throw Error();
    await inject(tabId);
    if (host && url.protocol !== "file:") {
      local.disabled = false;
    }
    ready = true;
    await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    await poll();
    setInterval(() => {
      if (ready) void poll();
    }, 550);
  } catch {
    note(
      url.protocol === "file:"
        ? "请在扩展详情中允许访问文件网址"
        : "此页无法注入，请打开普通网页后再试",
    );
  }
}
void init();
