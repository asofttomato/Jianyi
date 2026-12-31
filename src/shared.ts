export const fonts: Record<string, string> = {
  Georgia: "Georgia,serif",
  Arial: "Arial,sans-serif",
  "Times New Roman": "Times New Roman,serif",
  Consolas: "Consolas,monospace",
  系统默认: "system-ui, sans-serif",
  微软雅黑: '"Microsoft YaHei",sans-serif',
  宋体: "SimSun,serif",
  楷体: "KaiTi,STKaiti,serif",
  黑体: "SimHei,sans-serif",
  思源黑体: '"Source Han Sans SC","Noto Sans SC",sans-serif',
  思源宋体: '"Source Han Serif SC","Noto Serif SC",serif',
  苹方: '"PingFang SC",sans-serif',
  跟随网页: "inherit",
};
export const defaults = {
  mode: "para",
  theme: "classic",
  enFont: "跟随网页",
  enSize: 0,
  enColor: "#24372f",
  enAuto: true,
  enBold: false,
  enAlpha: 100,
  enLine: 0,
  enBox: false,
  enUnderline: false,
  pairGap: 9,
  blockGap: 0,
  indent: 0,
  maxWidth: 0,
  markColor: "#e8ad32",
  markStrength: 18,
  focus: false,

  font: "系统默认",
  size: 16,
  color: "#116d60",
  autoColor: true,
  bold: false,
  line: 1.65,
  gap: 5,
  box: false,
  border: false,
  underline: false,
  alpha: 100,
  highlight: true,
  top: false,
  tables: true,
  code: true,
  nav: true,
  headings: false,
  lists: false,
  captions: false,
  comments: false,
  han: true,
  dynamic: true,
  button: true,
};
export type Options = typeof defaults;
export type Status = {
  native?: boolean;
  armed?: boolean;
  view?: string;
  merged?: number;
  browser?: "chrome" | "edge";
  chromeTranslated?: boolean;
  phase: string;
  done: number;
  total: number;
  notice: string;
};
export const pauseKey = (host: string) => "pause:" + host;
export const settingsKey = (host: string) => "site:" + host;
export async function getPrefs(host: string) {
  const key = settingsKey(host),
    data = await chrome.storage.local.get(["options", key]);
  const prefs = { ...defaults };
  const saved = (data[key] || data.options || {}) as Partial<Options>;
  for (const k of Object.keys(defaults) as (keyof Options)[]) {
    if (typeof saved[k] === typeof defaults[k])
      Object.assign(prefs, { [k]: saved[k] });
  }
  if (!["para", "sentence", "smart"].includes(prefs.mode))
    prefs.mode = defaults.mode;
  return { local: !!data[key], prefs };
}
export function styleFor(o: Options, dark = false) {
  const color = o.autoColor ? (dark ? "#8ee0c7" : "#116d60") : o.color;
  return {
    fontFamily: fonts[o.font],
    fontSize: o.size ? o.size + "px" : "inherit",
    fontWeight: o.bold ? "650" : "400",
    fontStyle: "normal",
    lineHeight: String(o.line),
    color,
    opacity: String(o.alpha / 100),
    letterSpacing: "normal",
    textDecoration: o.underline ? "underline" : "none",
    background: o.box
      ? "color-mix(in srgb, " + color + " 8%, transparent)"
      : "transparent",
    borderLeft: o.border ? "3px solid " + color : "none",
    padding: o.box ? "5px 10px" : o.border ? "0 0 0 10px" : "0",
    borderRadius: o.box ? "5px" : "0",
  };
}
export async function inject(tabId: number) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
    injectImmediately: true,
  });
}
