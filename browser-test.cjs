const assert = require("node:assert/strict");
const fs = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");

// Load the browser routing module without spawning esbuild or a browser so the
// strict Edge/Chrome split can run as part of the fast regression entry.
const source = fs.readFileSync("src/browser.ts", "utf8");
let code = stripTypeScriptTypes(source, { mode: "transform" }).replace(
  /\bexport\s+(?=(?:const|function|let|var|class)\b)/g,
  "",
);
code +=
  "\nmodule.exports = { EDGE_MARK, browserKind, isEdge, browserName, translationName, translationState, translated, edgeChunk, observeTranslation };\n";
const mod = { exports: {} };
new Function("module", code)(mod);
const {
  EDGE_MARK,
  browserKind,
  isEdge,
  browserName,
  translationName,
  translationState,
  translated,
  edgeChunk,
  observeTranslation,
} = mod.exports;

globalThis.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };

class FakeElement {
  constructor(tag, attrs = {}) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.parentElement = null;
    for (const [name, value] of Object.entries(attrs))
      this.setAttribute(name, value);
  }
  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }
  hasAttribute(name) {
    return this.attrs.has(name);
  }
  setAttribute(name, value) {
    this.attrs.set(String(name).toLowerCase(), String(value));
  }
  removeAttribute(name) {
    this.attrs.delete(String(name).toLowerCase());
  }
  appendChild(child) {
    child.parentNode = this;
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const at = this.children.indexOf(child);
    if (at >= 0) this.children.splice(at, 1);
    child.parentNode = null;
    child.parentElement = null;
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  matches(selector) {
    return selector
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .some((part) => {
        let rest = part;
        const tag = rest.match(/^[a-z][\w-]*/i);
        if (tag) {
          if (this.tagName !== tag[0].toUpperCase()) return false;
          rest = rest.slice(tag[0].length);
        }
        for (const token of rest.match(/[.#][\w-]+|\[[^\]]+\]/g) || []) {
          if (token.startsWith(".")) {
            if (
              !(this.getAttribute("class") || "")
                .split(/\s+/)
                .includes(token.slice(1))
            )
              return false;
          } else if (token.startsWith("#")) {
            if (this.getAttribute("id") !== token.slice(1)) return false;
          } else {
            const body = token.slice(1, -1).trim();
            const eq = body.indexOf("=");
            if (eq < 0) {
              if (!this.hasAttribute(body)) return false;
            } else {
              const name = body.slice(0, eq).trim();
              let value = body.slice(eq + 1).trim();
              if (
                (value.startsWith('"') && value.endsWith('"')) ||
                (value.startsWith("'") && value.endsWith("'"))
              )
                value = value.slice(1, -1);
              if (this.getAttribute(name) !== value) return false;
            }
          }
        }
        return true;
      });
  }
  closest(selector) {
    for (let n = this; n; n = n.parentElement)
      if (n.nodeType === 1 && n.matches(selector)) return n;
    return null;
  }
  querySelector(selector) {
    for (const child of this.children) {
      if (child.nodeType !== 1) continue;
      if (child.matches(selector)) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
}

let observers = [];
class FakeMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.options = null;
    this.disconnected = false;
    observers.push(this);
  }
  observe(target, options) {
    this.target = target;
    this.options = options;
  }
  disconnect() {
    this.disconnected = true;
  }
  fire() {
    if (!this.disconnected) this.callback([]);
  }
}

function setup({
  edge = true,
  root = new FakeElement("html"),
  ua,
  brands,
} = {}) {
  const nav = {
    userAgent:
      ua ??
      (edge
        ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0"
        : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36"),
    userAgentData:
      brands === null
        ? undefined
        : {
            brands:
              brands ??
              (edge
                ? [{ brand: "Microsoft Edge" }, { brand: "Chromium" }]
                : [{ brand: "Google Chrome" }, { brand: "Chromium" }]),
          },
  };
  Object.defineProperty(globalThis, "navigator", {
    value: nav,
    configurable: true,
    writable: true,
  });
  globalThis.document = {
    documentElement: root,
    querySelector(selector) {
      return root.matches(selector) ? root : root.querySelector(selector);
    },
  };
  globalThis.MutationObserver = FakeMutationObserver;
  observers = [];
  return root;
}

function marker(tag = "span", value = "1") {
  return new FakeElement(tag, { [EDGE_MARK]: value });
}

assert.equal(setup({ edge: true }) && browserKind(), "edge");
assert.equal(setup({ edge: false }) && browserKind(), "chrome");
assert.equal(isEdge(), false);
assert.equal(browserName(), "Chrome");
assert.equal(translationName(), "Google 译文");
assert.equal(setup({ edge: true }) && isEdge(), true);
assert.equal(browserName(), "Edge");
assert.equal(translationName(), "Edge 译文");

// Edge detection covers UA-only contexts, Android/iOS UA tokens, and the
// reduced-UA userAgentData brand list; plain Chromium stays on Chrome.
{
  const chromeUa =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
  setup({ ua: chromeUa + " Edg/159.0.0.0", brands: null });
  assert.equal(browserKind(), "edge");
  setup({
    ua: chromeUa + " Edg/159.0.0.0",
    brands: [{ brand: "Chromium" }, { brand: "Not A.Brand" }],
  });
  assert.equal(browserKind(), "edge");
  setup({
    ua: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile Safari/537.36 EdgA/159.0.0.0",
    brands: null,
  });
  assert.equal(browserKind(), "edge");
  setup({
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1 EdgiOS/159.0.0.0",
    brands: null,
  });
  assert.equal(browserKind(), "edge");
  setup({
    ua: chromeUa,
    brands: [{ brand: "Microsoft Edge" }, { brand: "Chromium" }],
  });
  assert.equal(browserKind(), "edge");
  setup({
    ua: chromeUa,
    brands: [{ brand: "Chromium" }, { brand: "Not A.Brand" }],
  });
  assert.equal(browserKind(), "chrome");
  setup({ ua: chromeUa, brands: [] });
  assert.equal(browserKind(), "chrome");
}

// Chrome keeps its original translated class detection.
{
  const root = setup({ edge: false });
  assert.equal(translationState(), "none");
  root.setAttribute("class", "translated-ltr");
  assert.equal(translationState(), "chrome");
  assert.equal(translated(), true);
  root.setAttribute("class", "translated-rtl");
  assert.equal(translationState(), "chrome");
  root.setAttribute("class", "");
  assert.equal(translationState(), "none");
  // Chrome must not switch to Edge routing when Edge markers are present.
  root.appendChild(marker());
  assert.equal(translationState(), "none");
  assert.equal(translated(), false);
}

// Edge only accepts its native _msttexthash marker. Chrome classes and font
// nodes are false triggers and must leave the extension armed.
{
  const root = setup({ edge: true });
  assert.equal(translationState(), "none");
  root.setAttribute("class", "translated-ltr");
  assert.equal(translationState(), "none");
  assert.equal(translated(), false);
  root.setAttribute("class", "translated-rtl");
  assert.equal(translationState(), "none");
  root.setAttribute("class", "translated-ltr translated-rtl");
  assert.equal(translationState(), "none");
  root.setAttribute("class", "");
  const probe = new FakeElement("p", { id: "probe" });
  probe.appendChild(new FakeElement("font", { dir: "auto" }));
  root.appendChild(probe);
  assert.equal(translationState(), "none");
  assert.equal(translated(), false);
  const chunk = marker();
  chunk.appendChild(new FakeElement("font"));
  probe.appendChild(chunk);
  assert.equal(translationState(), "edge");
  assert.equal(translated(), true);
  chunk.removeAttribute(EDGE_MARK);
  assert.equal(translationState(), "none");
  assert.equal(translated(), false);
}

// Other Edge translation bookkeeping attributes are not translation markers
// on their own.
{
  const root = setup({ edge: true });
  const probe = new FakeElement("p", {
    _msthash: "1",
    _mstmutation: "1",
    _istranslated: "1",
    _msthidden: "1",
  });
  root.appendChild(probe);
  assert.equal(translationState(), "none");
  assert.equal(translated(), false);
}

// Edge observer must notice markers added, removed, and replaced by a new node.
{
  const root = setup({ edge: true });
  const changes = [];
  const handle = observeTranslation((state) => changes.push(state));
  const observer = observers.at(-1);
  assert.equal(observer.target, root);
  assert.equal(observer.options.subtree, true);
  assert.equal(observer.options.attributes, true);
  assert.equal(observer.options.childList, true);
  assert.deepEqual(observer.options.attributeFilter, [EDGE_MARK]);

  const first = marker();
  root.appendChild(first);
  observer.fire();
  assert.deepEqual(changes, ["edge"]);
  observer.fire();
  assert.deepEqual(changes, ["edge"], "duplicate state must not notify");

  first.removeAttribute(EDGE_MARK);
  observer.fire();
  assert.deepEqual(changes, ["edge", "none"]);

  const replacement = marker();
  root.appendChild(replacement);
  first.remove();
  observer.fire();
  assert.deepEqual(changes, ["edge", "none", "edge"]);

  const plain = new FakeElement("p");
  root.removeChild(replacement);
  root.appendChild(plain);
  observer.fire();
  assert.deepEqual(changes, ["edge", "none", "edge", "none"]);
  handle.disconnect();
  assert.equal(observer.disconnected, true);
}

// Edge state survives while any chunk remains marked. Removing the last
// marker clears it, and translating again (a fresh marker) reactivates it.
// Class changes and marker value updates do not produce duplicate transitions.
{
  const root = setup({ edge: true });
  const changes = [];
  const handle = observeTranslation((state) => changes.push(state));
  const observer = observers.at(-1);
  const a = marker("span", "a");
  const b = marker("span", "b");
  root.appendChild(a);
  observer.fire();
  assert.deepEqual(changes, ["edge"]);
  root.appendChild(b);
  observer.fire();
  assert.deepEqual(changes, ["edge"]);
  root.setAttribute("class", "translated-ltr translated-rtl");
  observer.fire();
  assert.deepEqual(changes, ["edge"], "Chrome classes must not switch Edge state");
  a.setAttribute(EDGE_MARK, "a2");
  observer.fire();
  assert.deepEqual(changes, ["edge"]);
  a.removeAttribute(EDGE_MARK);
  observer.fire();
  assert.deepEqual(changes, ["edge"], "remaining marked chunk keeps translation");
  b.removeAttribute(EDGE_MARK);
  observer.fire();
  assert.deepEqual(changes, ["edge", "none"]);
  root.setAttribute("class", "");
  observer.fire();
  assert.deepEqual(changes, ["edge", "none"]);
  const again = marker("p", "c");
  root.appendChild(again);
  observer.fire();
  assert.deepEqual(changes, ["edge", "none", "edge"]);
  assert.equal(translationState(), "edge");
  handle.disconnect();
}

// The observer is also notified when a page starts already translated.
{
  const root = setup({ edge: true });
  root.appendChild(marker());
  const changes = [];
  observeTranslation((state) => changes.push(state));
  assert.equal(translationState(), "edge");
  root.children[0].removeAttribute(EDGE_MARK);
  observers.at(-1).fire();
  assert.deepEqual(changes, ["none"]);
}

// Chrome observer keeps its original class-only subscription.
{
  const root = setup({ edge: false });
  const changes = [];
  observeTranslation((state) => changes.push(state));
  const observer = observers.at(-1);
  assert.equal(observer.options.attributes, true);
  assert.deepEqual(observer.options.attributeFilter, ["class"]);
  root.setAttribute("class", "translated-ltr");
  observer.fire();
  assert.deepEqual(changes, ["chrome"]);
  root.setAttribute("class", "translated-rtl");
  observer.fire();
  assert.deepEqual(changes, ["chrome"]);
  root.setAttribute("class", "");
  observer.fire();
  assert.deepEqual(changes, ["chrome", "none"]);
}

// Edge chunks are resolved only from native markers inside the current root.
{
  const root = new FakeElement("div");
  const chunk = marker("em");
  const text = { nodeType: 3, parentNode: chunk, parentElement: chunk };
  chunk.appendChild(text);
  root.appendChild(chunk);
  assert.equal(edgeChunk(text, root), chunk);
  assert.equal(edgeChunk(chunk, root), chunk);

  const inner = marker("span", "2");
  const innerText = { nodeType: 3, parentNode: inner, parentElement: inner };
  inner.appendChild(innerText);
  chunk.appendChild(inner);
  assert.equal(edgeChunk(innerText, root), inner);

  const plain = new FakeElement("p");
  const plainText = { nodeType: 3, parentNode: plain, parentElement: plain };
  plain.appendChild(plainText);
  root.appendChild(plain);
  assert.equal(edgeChunk(plainText, root), undefined);

  const outside = marker();
  const outsideText = {
    nodeType: 3,
    parentNode: outside,
    parentElement: outside,
  };
  outside.appendChild(outsideText);
  assert.equal(edgeChunk(outsideText, root), undefined);
}

console.log("BROWSER ROUTING AND EDGE FALSE-TRIGGER TESTS PASSED");
