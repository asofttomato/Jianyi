export type Browser = "chrome" | "edge";
export type TranslationState = Browser | "none";

// Edge's built-in translation script marks every translated chunk element with
// this attribute. HTML attribute names are lowercased in the DOM, and
// MutationObserver attribute filters are case-sensitive. The original text is
// restored by Edge when the marker is removed.
export const EDGE_MARK = "_msttexthash";

export function browserKind(): Browser {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const ua = nav?.userAgent || "";
  // Desktop uses Edg/, Android EdgA/ and iOS EdgiOS/ (case differs).
  if (/\bEdg(?:A|iOS)?\//i.test(ua)) return "edge";
  const brands = (
    nav as
      | (Navigator & {
          userAgentData?: { brands?: { brand?: string }[] };
        })
      | undefined
  )?.userAgentData?.brands;
  return brands?.some((b) => /Microsoft Edge/i.test(b.brand || ""))
    ? "edge"
    : "chrome";
}

export function isEdge() {
  return browserKind() === "edge";
}

export function browserName(kind: Browser = browserKind()) {
  return kind === "edge" ? "Edge" : "Chrome";
}

export function translationName(kind: Browser = browserKind()) {
  return kind === "edge" ? "Edge 译文" : "Google 译文";
}

export function translationState(): TranslationState {
  if (typeof document === "undefined") return "none";
  const root = document.documentElement;
  if (!root) return "none";
  if (browserKind() === "edge")
    return document.querySelector("[" + EDGE_MARK + "]") ? "edge" : "none";
  return root.matches(".translated-ltr,.translated-rtl") ? "chrome" : "none";
}

export function translated() {
  return translationState() !== "none";
}

// Edge owns the translated text nodes inside its marked chunk elements. Chrome
// wraps its translated text in <font> elements instead.
export function edgeChunk(node: Node, root: HTMLElement) {
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  const chunk = el?.closest<HTMLElement>("[" + EDGE_MARK + "]");
  return chunk && root.contains(chunk) ? chunk : undefined;
}

// Watch browser-native translation being turned on or reverted. Chrome exposes
// the state on <html class>; Edge exposes it only through per-chunk markers.
export function observeTranslation(
  onChange: (state: TranslationState) => void,
) {
  let last = translationState();
  const check = () => {
    const next = translationState();
    if (next === last) return;
    last = next;
    onChange(next);
  };
  const observer = new MutationObserver(check);
  if (browserKind() === "edge") {
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [EDGE_MARK],
      childList: true,
      subtree: true,
    });
  } else {
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }
  return { disconnect: () => observer.disconnect(), check };
}
