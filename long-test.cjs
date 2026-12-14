const { chromium } = require("playwright"),
  path = require("path"),
  assert = require("node:assert/strict");
(async () => {
  const c = await chromium.launchPersistentContext("stress-profile", {
    channel: "chrome",
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
    viewport: { width: 960, height: 800 },
  });
  try {
    const browser = await c.browser().newBrowserCDPSession();
    await browser.send("Extensions.loadUnpacked", {
      path: path.resolve(process.env.EXT || "dist"),
    });
    const worker =
      c.serviceWorkers()[0] || (await c.waitForEvent("serviceworker"));
    const p = c.pages()[0];
    await worker.evaluate(() => chrome.storage.local.clear());
    await p.route("https://example.org/", (r) =>
      r.fulfill({
        contentType: "text/html; charset=utf-8",
        body:
          '<!doctype html><html lang="en"><meta charset="utf-8"><style>body{margin:auto;width:610px;font:18px/1.6 Georgia}p{margin:20px 0}</style><article>' +
          Array.from(
            { length: 260 },
            (_, i) =>
              '<p id="p' +
              i +
              '">Chapter ' +
              i +
              " starts at the bridge. The train has arrived.</p>",
          ).join("") +
          "</article></html>",
      }),
    );
    await p.goto("https://example.org/");
    const send = (action) =>
      worker.evaluate(async (action) => {
        const [t] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        return chrome.tabs.sendMessage(t.id, { action });
      }, action);
    await p.waitForTimeout(300);
    assert((await send("status")).armed);
    await p.evaluate(() => {
      document.documentElement.classList.add("translated-ltr");
      document.documentElement.lang = "zh-CN";
      document
        .querySelectorAll("p")
        .forEach(
          (p, i) =>
            (p.innerHTML =
              '<font dir="auto"><font>第 ' +
              i +
              " 章从桥边开始。火车到了。</font></font>"),
        );
    });
    await p.waitForFunction(
      () => document.querySelectorAll("jy-original").length === 260,
      null,
      { timeout: 10000 },
    );
    assert.equal(await p.locator("jy-original .pair").count(), 520);
    await p.evaluate(() => {
      const p = document.querySelector("#p138 jy-original");
      p.scrollIntoView({ block: "center" });
      window.old = p;
    });
    const y = () =>
      p.locator("#p138").evaluate((el) => el.getBoundingClientRect().top);
    const move = async (action) => {
      const before = await y();
      await action();
      await p.waitForTimeout(1000);
      const delta = Math.abs((await y()) - before);
      console.log("anchor change", delta);
      assert(delta < 4);
    };
    await move(() => send("original"));
    await move(() => send("chinese"));
    await move(() => send("both"));
    await move(() =>
      worker.evaluate(() =>
        chrome.storage.local.set({
          options: { enSize: 22, size: 22, pairGap: 14 },
        }),
      ),
    );
    assert(
      await p.evaluate(
        () => window.old === document.querySelector("#p138 jy-original"),
      ),
    );
    await move(() =>
      worker.evaluate(() =>
        chrome.storage.local.set({ options: { mode: "para" } }),
      ),
    );
    assert.equal(await p.locator("jy-original .pair").count(), 260);
    assert.equal(await p.locator("jy-original").count(), 260);
    await p.evaluate(() => {
      const p = document.createElement("p");
      p.id = "new";
      p.textContent = "A new text appears.";
      document.querySelector("article").append(p);
    });
    await p.waitForTimeout(200);
    await p.evaluate(
      () =>
        (document.querySelector("#new").innerHTML =
          '<font dir="auto">新内容出现了。</font>'),
    );
    await p.waitForSelector("#new jy-original", {
      state: "attached",
      timeout: 2500,
    });
    assert.equal(
      await p.locator("#new .en").textContent(),
      "A new text appears.",
    );
    console.log("LONG PAGE AND DYNAMIC TEST PASSED");
  } finally {
    await c.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
