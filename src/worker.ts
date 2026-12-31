import { inject } from "./shared";
chrome.runtime.onInstalled.addListener(async () => {
  const ids = (await chrome.scripting.getRegisteredContentScripts())
    .filter((s) => s.id.startsWith("auto-"))
    .map((s) => s.id);
  if (ids.length) await chrome.scripting.unregisterContentScripts({ ids });
});
async function run(tab: chrome.tabs.Tab | undefined, action: string) {
  if (!tab?.id) return;
  try {
    // The content script is normally already present; re-injecting it on every
    // shortcut press parses the whole bundle again and adds visible latency.
    // Only inject when no receiver answers (page opened before install).
    try {
      await chrome.tabs.sendMessage(tab.id, { action });
    } catch {
      await inject(tab.id);
      await chrome.tabs.sendMessage(tab.id, { action });
    }
  } catch {
    await chrome.action
      .setBadgeBackgroundColor({ tabId: tab.id, color: "#955215" })
      .catch(() => {});
    await chrome.action
      .setBadgeText({ tabId: tab.id, text: "!" })
      .catch(() => {});
  }
}
chrome.commands.onCommand.addListener((name, tab) => {
  if (["toggle", "original", "both", "chinese", "columns"].includes(name))
    void run(tab, name === "columns" ? "dual" : name);
});
