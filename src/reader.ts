import { paper, sourceStyle } from "./appearance";
import { styleFor, type Options } from "./shared";
export function reader(
  rows: string[][],
  prefs: Options,
  onChinese: () => void,
  onClose: (host: HTMLElement) => void,
) {
  const host = document.createElement("jy-reader");
  host.style.cssText = "all:initial!important;display:block!important";
  host.setAttribute("translate", "no");
  document.documentElement.append(host);
  const sh = host.attachShadow({ mode: "open" });
  const dialog = document.createElement("dialog"),
    bar = document.createElement("header"),
    article = document.createElement("article");
  const css = document.createElement("style");
  css.textContent = `
    dialog{box-sizing:border-box;width:min(1080px,95vw);height:90vh;max-height:94vh;border:none;border-radius:16px;padding:0;overflow:hidden;background:#fcfcfa;color:#23332e;box-shadow:0 15px 70px #1114;font:16px/1.7 system-ui,sans-serif}
    dialog[open]{display:flex;flex-direction:column}dialog::backdrop{background:#17252199}
    header{padding:12px 20px;display:flex;align-items:center;flex-wrap:wrap;gap:6px;border-bottom:1px solid #899e973d}
    b{font-size:15px;margin-right:auto}
    button{border:0;cursor:pointer;background:#e0efea;color:#146858;font:14px system-ui;padding:7px 12px;border-radius:8px}
    article{overflow:auto;overscroll-behavior:contain;flex:1;padding:10px clamp(16px,4vw,54px) 60px}
    section{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px;padding:15px 0;overflow-wrap:anywhere}
    section+section{border-top:1px solid #899e9733}
    section:hover{background:#8dc4b212}
    @media(max-width:620px){section{grid-template-columns:100%;gap:6px}header{padding:10px}b{display:none}}
    @media(prefers-color-scheme:dark){dialog{background:#192a26;color:#ebf3ee}}
  `;
  const title = document.createElement("b");
  title.textContent = "间译  /  双栏阅读";
  bar.append(title);
  const add = (text: string, fn: () => void) => {
    const btn = document.createElement("button");
    btn.textContent = text;
    btn.onclick = fn;
    bar.append(btn);
    return btn;
  };
  add("仅看中文", onChinese);
  const copy = add("复制全文", async () => {
    try {
      await navigator.clipboard.writeText(
        rows.map(([en, zh]) => en + "\n" + zh).join("\n\n"),
      );
      copy.textContent = "已复制";
    } catch {
      copy.textContent = "请手动复制";
    }
    setTimeout(() => (copy.textContent = "复制全文"), 1800);
  });
  add("关闭 · Alt+4", () => dialog.close());
  const style = styleFor(
    prefs,
    matchMedia("(prefers-color-scheme: dark)").matches,
  );
  for (const [en, zh] of rows) {
    const row = document.createElement("section"),
      a = document.createElement("div"),
      b = document.createElement("div");
    a.dir = "auto";
    a.textContent = en;
    b.lang = "zh-Hans";
    b.textContent = zh;
    Object.assign(a.style, sourceStyle(prefs));
    Object.assign(b.style, style);
    if (paper(prefs) !== "transparent") {
      row.style.background = paper(prefs);
      row.style.padding = "16px";
      row.style.borderRadius = "8px";
    }
    row.append(a, b);
    article.append(row);
  }

  dialog.append(bar, article);
  sh.append(css, dialog);
  dialog.onclose = () => {
    host.remove();
    onClose(host);
  };
  dialog.showModal();
  return host;
}
