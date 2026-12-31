import { toolbar } from "./toolbar";
import type { View } from "./appearance";
import { nativeSession } from "./native";
import { translated, browserKind, observeTranslation } from "./browser";
import { reader } from "./reader";
import {
  defaults,
  getPrefs,
  settingsKey,
  pauseKey,
  type Options,
  type Status,
} from "./shared";
import { ignored } from "./layout";

const env = globalThis as typeof globalThis & { jianyiInstalled?: boolean };
if (!env.jianyiInstalled) {
  env.jianyiInstalled = true;
  install();
}
function install() {
  const host = location.hostname,
    pause = pauseKey(host),
    site = settingsKey(host);
  let o = { ...defaults },
    web: ReturnType<typeof nativeSession> | undefined,
    dock: ReturnType<typeof toolbar> | undefined,
    reading: HTMLElement | undefined;
  const initial = (): Status => ({
    armed: false,
    done: 0,
    total: 0,
    phase: "准备就绪",
    notice: "",
    view: "both",
  });
  let st = initial(),
    generation = 0,
    preferenceTimer = 0;
  const active = () => !!web && !!st.armed && translated();
  function closeColumns() {
    reading?.shadowRoot?.querySelector("dialog")?.close();
    reading?.remove();
    reading = undefined;
  }
  function inColumns() {
    return (
      !!reading?.isConnected &&
      !!reading.shadowRoot?.querySelector("dialog[open]")
    );
  }
  function columns() {
    endPeek();
    const wasOpen = inColumns();
    closeColumns();
    if (wasOpen) return true;
    const rows = web?.rows();
    if (!rows?.length) return false;
    reading = reader(
      rows,
      o,
      () => changeView("chinese"),
      (closed) => {
        if (reading === closed) reading = undefined;
      },
    );
    return true;
  }
  async function changeOptions(data: Partial<Options>) {
    const saved = await getPrefs(host);
    await chrome.storage.local.set({
      [saved.local ? site : "options"]: { ...saved.prefs, ...data },
    });
  }
  function changeView(v: View) {
    if (!active()) return;
    closeColumns();
    st.view = v;
    endPeek();
    web?.display(v);
    refreshDock();
  }
  function refreshDock() {
    if (!active() || !st.done || !o.button) {
      dock?.close();
      dock = undefined;
      return;
    }
    dock ??= toolbar({
      view: changeView,
      change: changeOptions,
      columns,
      repair: () => web?.repair(),
      hide: () => changeOptions({ button: false }),
    });
    dock.update(o, st.view as View);
  }
  let altTimer = 0,
    peeking = false,
    altHeld = false;
  function endPeek() {
    clearTimeout(altTimer);
    if (peeking) {
      peeking = false;
      web?.display(st.view as View);
    }
  }
  function resetAlt() {
    altHeld = false;
    endPeek();
  }
  const alt = (e: KeyboardEvent) =>
    e.key === "Alt" || e.code === "AltLeft" || e.code === "AltRight";
  window.addEventListener(
    "keydown",
    (e) => {
      if (!alt(e)) endPeek();
      if (
        !active() ||
        !st.done ||
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.getModifierState("AltGraph")
      )
        return;
      const target = e.composedPath()[0];
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("input,textarea,select,[role=textbox]"))
      )
        return;
      // Handle the shortcut even when focus is inside the modal's shadow tree.
      if (e.altKey && e.code === "Digit4") {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) columns();
        return;
      }
      // Handle view shortcuts in-page as well, so they keep working even when
      // the browser-level command bindings are unassigned or stale (e.g. after
      // reloading an unpacked extension under a new id).
      if (
        e.altKey &&
        (e.code === "Digit1" || e.code === "Digit2" || e.code === "Digit3")
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat)
          changeView(
            e.code === "Digit1"
              ? "original"
              : e.code === "Digit2"
                ? "both"
                : "chinese",
          );
        return;
      }
      if (!alt(e)) return;
      // Suppress the browser's menu focus on both edges of a standalone Alt press.
      e.preventDefault();
      if (e.repeat) return;
      if (altHeld) resetAlt();
      altHeld = true;
      if (inColumns() || st.view === "original") return;
      altTimer = window.setTimeout(() => {
        if (altHeld && active() && !inColumns()) {
          peeking = true;
          web?.display("original");
        }
      }, 260);
    },
    true,
  );
  window.addEventListener(
    "keyup",
    (e) => {
      if (!alt(e)) return;
      if (altHeld) e.preventDefault();
      resetAlt();
    },
    true,
  );
  window.addEventListener("blur", resetAlt);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) resetAlt();
  });
  function stop() {
    generation++;
    resetAlt();
    closeColumns();
    dock?.close();
    dock = undefined;
    web?.close();
    web = undefined;
    st = initial();
  }
  async function prepareWeb() {
    if (translated() || !document.body) return;
    stop();
    const id = generation;
    try {
      const [saved, paused] = await Promise.all([
        getPrefs(host),
        chrome.storage.local.get(pause),
      ]);
      if (id !== generation || translated()) return;
      if (paused[pause]) {
        st.phase = "此网站已暂停自动对照";
        return;
      }
      o = saved.prefs;
      web = nativeSession(o, {
        restored: () => {
          stop();
          if (!translated()) void prepareWeb();
        },
        progress: (done, total, message, merged) => {
          Object.assign(st, {
            armed: true,
            done,
            total,
            phase: message,
            merged,
            notice: "",
          });
          refreshDock();
        },
      });
    } catch {
      if (id === generation) {
        stop();
        st.notice = "此页暂时无法自动对照，请刷新网页重试";
      }
    }
  }
  observeTranslation((state) => {
    if (state === "none" && !web) void prepareWeb();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[pause]) {
      stop();
      void prepareWeb();
      return;
    }
    if (!changes.options && !changes[site]) return;
    clearTimeout(preferenceTimer);
    preferenceTimer = window.setTimeout(async () => {
      const next = (await getPrefs(host)).prefs;
      if (!web) return;
      if (
        !translated() &&
        (ignored(next) !== ignored(o) || o.han !== next.han)
      ) {
        void prepareWeb();
        return;
      }
      o = next;
      web.update(o);
      refreshDock();
    }, 120);
  });
  chrome.runtime.onMessage.addListener(({ action }, _, reply) => {
    if (action === "copy") {
      reply((web?.rows() || []).map((pair) => pair.join("\n")).join("\n\n"));
      return;
    }
    if (action === "dual") {
      reply(columns());
      return;
    }
    if (["both", "original", "chinese"].includes(action)) changeView(action);
    if (action === "repair") web?.repair();
    if (action === "toggle" || action === "display")
      changeView(st.view === "both" ? "chinese" : "both");
    reply({
      ...st,
      native: active(),
      chromeTranslated: translated(),
      browser: browserKind(),
    });
  });
  if (document.body) void prepareWeb();
  else
    document.addEventListener("DOMContentLoaded", () => void prepareWeb(), {
      once: true,
    });
}
