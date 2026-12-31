const fs = require("fs"),
  path = require("path"),
  { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const profile = "web-test-profile";
  fs.mkdirSync(profile + "/Default", { recursive: true });
  const fn = profile + "/Default/Preferences";
  let pref = fs.existsSync(fn) ? JSON.parse(fs.readFileSync(fn)) : {};
  Object.assign(pref, {
    translate_allowlists: { en: "zh-CN" },
    translate_blocked_languages: ["zh-CN"],
    translate: { enabled: true },
    intl: { selected_languages: "zh-CN,zh", accept_languages: "zh-CN,zh" },
  });
  fs.writeFileSync(fn, JSON.stringify(pref));
  const c = await chromium.launchPersistentContext(profile, {
    channel: "chrome",
    headless: true,
    locale: "zh-CN",
    ignoreDefaultArgs: [
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-extensions",
    ],
    args: [
      "--enable-unsafe-extension-debugging",
      "--enable-features=Translate",
      "--lang=zh-CN",
    ],
    viewport: { width: 900, height: 1040 },
  });
  try {
    const p = c.pages()[0];
    const b = await c.browser().newBrowserCDPSession();
    const { id } = await b.send("Extensions.loadUnpacked", {
      path: path.resolve(process.env.EXT || "dist"),
    });
    const worker =
      c.serviceWorkers()[0] ||
      (await c.waitForEvent("serviceworker", { timeout: 5000 }));
    await worker.evaluate(() => chrome.storage.local.clear());
    p.on("pageerror", (e) => console.log(e));
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text().slice(0, 120));
    });
    await p.route("https://example.org/", (r) =>
      r.fulfill({
        path: "example.html",
        contentType: "text/html; charset=utf-8",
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
    const set = async (options) => {
      await worker.evaluate(
        (options) => chrome.storage.local.set({ options }),
        options,
      );
      await p.waitForTimeout(500);
    };
    const count = (s) => p.locator(s).count();
    await p.waitForSelector("html.translated-ltr", { timeout: 27000 });
    await p.waitForTimeout(1000);
    console.log("automatic", await send("status"));
    await p.screenshot({ path: "web-para.png", fullPage: true });
    assert.equal(await count("#story jy-original"), 1);
    assert.equal(await count("table font"), 0);
    assert.equal(await count("table jy-original"), 0);
    assert.equal(await count("jy-output"), 0);
    assert.equal(await count("#links jy-original .en a"), 1);
    assert.equal(await count("#links jy-original .zh a"), 1);
    assert.equal(await count("#story .pair"), 1);
    assert.equal(await p.locator("#story > font").first().isVisible(), false);
    const zh = await p.locator("#story > font").allTextContents();
    for (const mode of ["sentence", "para", "smart", "sentence"]) {
      await set({ mode });
      console.log(
        mode,
        await send("status"),
        "story",
        await count("#story .pair"),
        "lines",
        await count("#lines .pair"),
      );
      assert.equal(await count("#story jy-original"), 1);
      if (mode === "sentence") assert.equal(await count("#story .pair"), 2);
      if (mode === "para") assert.equal(await count("#story .pair"), 1);
      assert.equal(
        (await p.locator("#story .zh").allTextContents())
          .join("")
          .replaceAll(" ", ""),
        zh.join("").replaceAll(" ", ""),
      );
      await p.screenshot({ path: "web-" + mode + ".png", fullPage: true });
    }
    await set({
      mode: "sentence",
      size: 21,
      color: "#0055aa",
      autoColor: false,
      top: true,
    });
    assert.equal(
      await p
        .locator("#story .zh")
        .first()
        .evaluate((e) => getComputedStyle(e).fontSize),
      "21px",
    );
    assert.equal(
      await p
        .locator("#story .zh")
        .first()
        .evaluate((el) => getComputedStyle(el).order),
      "-1",
    );
    const nativeFont = p.locator("#story > font").first();
    const nativeStyle = () =>
      nativeFont.evaluate((el) => {
        const css = getComputedStyle(el);
        return [
          css.color,
          css.fontFamily,
          css.fontSize,
          css.lineHeight,
          css.backgroundColor,
        ];
      });
    const originalStyle = await nativeStyle();
    await p.evaluate(() => {
      window.googleNode = document.querySelector("#story > font");
    });
    const dual = () => p.locator("jy-reader dialog[open]").isVisible();
    const press4 = () => p.keyboard.press("Alt+4");
    for (let i = 0; i < 2; i++) {
      await press4();
      assert(await dual());
      await press4();
      assert(!(await dual()));
    }
    assert(await send("dual"));
    assert(await dual());
    await press4();
    assert(!(await dual()));
    await press4();
    await p.keyboard.press("Escape");
    assert(!(await dual()));
    await press4();
    await p
      .locator("jy-reader button")
      .getByText("仅看中文")
      .click({ timeout: 2500 });
    assert(!(await dual()));
    const verifyNative = async () => {
      assert(await nativeFont.isVisible());
      assert(!(await p.locator("#story jy-original").isVisible()));
      assert(await p.locator("#link").isVisible());
      assert.equal(
        await p
          .locator("#lines br")
          .evaluateAll(
            (a) =>
              a.filter((e) => getComputedStyle(e).display !== "none").length,
          ),
        2,
      );
      assert(
        await p.evaluate(
          () => window.googleNode === document.querySelector("#story > font"),
        ),
      );
      assert.deepEqual(await nativeStyle(), originalStyle);
    };
    await verifyNative();
    await set({
      mode: "smart",
      theme: "night",
      size: 28,
      color: "#dd0022",
      autoColor: false,
      box: true,
    });
    await verifyNative();
    await p.evaluate(() => {
      window.altLog = [];
      for (const k of ["keydown", "keyup"])
        document.addEventListener(k, (e) => {
          if (e.key === "Alt") window.altLog.push(e.defaultPrevented);
        });
    });
    for (const view of ["chinese", "both"]) {
      await send(view);
      for (let i = 0; i < 3; i++) {
        await p.keyboard.down("Alt");
        await p.waitForTimeout(370);
        assert(!(await p.locator("#story .en").first().isVisible()));
        assert(!(await p.locator("#story .zh").first().isVisible()));
        assert(await nativeFont.isVisible());
        assert(/pale light/.test(await nativeFont.textContent()));
        await p.keyboard.up("Alt");
        await p.waitForTimeout(100);
        assert(await p.evaluate(() => document.hasFocus()));
        if (view === "chinese") await verifyNative();
        else assert(await p.locator("#story .zh").first().isVisible());
      }
    }
    assert.deepEqual(
      await p.evaluate(() => window.altLog),
      Array(12).fill(true),
    );
    await p.keyboard.down("Alt");
    await p.waitForTimeout(350);
    await p.keyboard.press("4");
    await p.keyboard.up("Alt");
    assert(await dual());
    await press4();
    assert(!(await dual()));
    assert(await p.locator("#story .zh").first().isVisible());
    console.log("ALT TOGGLE, REPEATED ALT AND NATIVE GOOGLE VIEW PASSED");
    await set({ mode: "sentence" });
    await p.evaluate(() => {
      window.initialRow = document.querySelector("#story jy-original");
    });
    await set({
      mode: "sentence",
      enFont: "Georgia",
      enSize: 20,
      size: 17,
      color: "#ba4823",
      autoColor: false,
      highlight: true,
      focus: true,
    });
    assert(
      await p.evaluate(
        () =>
          window.initialRow === document.querySelector("#story jy-original"),
      ),
    );
    const firstPair = p.locator("#story .pair").first();
    assert.equal(
      await firstPair
        .locator(".en")
        .evaluate((e) => getComputedStyle(e).fontSize),
      "20px",
    );
    assert.equal(
      await firstPair
        .locator(".zh")
        .evaluate((e) => getComputedStyle(e).fontSize),
      "17px",
    );
    await firstPair.locator(".en").click({ timeout: 2000 });
    assert.equal(await count("#story .pinned"), 1);
    await p.keyboard.press("Escape");
    assert.equal(await count("#story .pinned"), 0);
    for (const view of ["original", "chinese", "both"]) {
      await send(view);
      assert.equal(await firstPair.locator(".en").isVisible(), view === "both");
      assert.equal(await firstPair.locator(".zh").isVisible(), view === "both");
      if (view === "original") {
        assert(/pale light/.test(await p.locator("#story").textContent()));
        assert.equal(await p.locator("#cta svg").count(), 1);
        assert.equal(
          (await p.locator("#cta").textContent()).trim(),
          "CHECK ACCESS",
        );
      }
    }
    for (const [key, view] of [
      ["Alt+1", "original"],
      ["Alt+2", "both"],
      ["Alt+3", "chinese"],
      ["Alt+2", "both"],
    ]) {
      await p.keyboard.press(key);
      await p.waitForTimeout(250);
      assert.equal((await send("status")).view, view, key + " should switch");
    }
    await p.keyboard.down("Alt");
    await p.waitForTimeout(410);
    assert(!(await firstPair.locator(".zh").isVisible()));
    await p.keyboard.up("Alt");
    assert(await firstPair.locator(".zh").isVisible());
    await p.keyboard.down("Alt");
    await p.waitForTimeout(350);
    await p.evaluate(() => window.dispatchEvent(new Event("blur")));
    assert(await firstPair.locator(".zh").isVisible());
    await p.keyboard.up("Alt");
    await p.keyboard.press("Alt");
    await p.waitForTimeout(330);
    assert(await firstPair.locator(".zh").isVisible());
    await p.evaluate(() => {
      const input = document.createElement("input");
      input.id = "typing";
      document.body.append(input);
      input.focus();
    });
    await p.keyboard.down("Alt");
    await p.waitForTimeout(330);
    assert(await firstPair.locator(".zh").isVisible());
    await p.keyboard.up("Alt");
    await p.locator("#typing").evaluate((el) => el.remove());
    await set({ mode: "visual", strategy: "strict", source: "en" });
    assert.equal(
      await p.locator("jy-toolbar select").first().inputValue(),
      "para",
    );
    assert.deepEqual(
      await p
        .locator("jy-toolbar select")
        .first()
        .locator("option")
        .allTextContents(),
      ["逐段", "逐句", "智能"],
    );
    await set({
      enFont: "Georgia",
      enSize: 20,
      size: 17,
      color: "#ba4823",
      autoColor: false,
      focus: true,
    });
    const handle = p.locator("jy-toolbar .handle");
    await handle.hover({ timeout: 3000 });
    await p.waitForTimeout(320);
    const panel = p.locator("jy-toolbar .panel");
    const rect = await panel.boundingBox();
    assert(rect && rect.x >= 0 && rect.y >= 0 && rect.y + rect.height <= 1040);
    await p.screenshot({ path: "reading4.png", fullPage: true });
    await p
      .locator('jy-toolbar [data-view="original"]')
      .click({ timeout: 2000 });
    assert(!(await firstPair.locator(".zh").isVisible()));
    await p.locator('jy-toolbar [data-view="both"]').click({ timeout: 2000 });
    await p
      .locator('jy-toolbar [data-view="chinese"]')
      .click({ timeout: 2000 });
    await verifyNative();
    assert(!(await p.locator("jy-toolbar select").nth(1).isVisible()));
    await p.locator('jy-toolbar [data-view="both"]').click({ timeout: 2000 });
    await p.locator("jy-toolbar select").nth(1).selectOption("warm");
    await p.waitForTimeout(400);
    assert.equal(
      await firstPair.evaluate((e) => getComputedStyle(e).backgroundColor),
      "rgb(252, 243, 220)",
    );
    const pos = await handle.boundingBox();
    await p.mouse.move(pos.x + 18, pos.y + 20);
    await p.mouse.down();
    await p.mouse.move(18, 400, { steps: 10 });
    await p.mouse.up();
    await p.waitForTimeout(300);
    assert((await handle.boundingBox()).x < 40);
    await p.mouse.move(340, 855);
    await p.waitForTimeout(410);
    assert(!(await panel.isVisible()));
    console.log("STYLE REUSE, VIEW SWITCH, HIGHLIGHT AND TOOLBAR PASSED");
    console.log("AUTOMATIC NATIVE FLOW PASSED");
    // Open the panel only after the no-click flow has passed.
    await set({ mode: "sentence" });
    const cdp = await c.newCDPSession(p);
    const tab = (
      await b.send("Target.getTargets", { filter: [{ type: "tab" }] })
    ).targetInfos.find((t) => t.url.includes("example.org"));
    await b.send("Extensions.triggerAction", { id, targetId: tab.targetId });
    await p.waitForTimeout(650);
    const t = (await cdp.send("Target.getTargets")).targetInfos.find((t) =>
      t.url.endsWith("panel.html"),
    );
    const { sessionId } = await cdp.send("Target.attachToTarget", {
      targetId: t.targetId,
    });
    let i = 0;
    function rpc(method, params = {}) {
      return new Promise(async (resolve) => {
        const id = ++i;
        function listener(e) {
          const m = JSON.parse(e.message);
          if (m.id === id) {
            cdp.off("Target.receivedMessageFromTarget", listener);
            resolve(m.result || m.error);
          }
        }
        cdp.on("Target.receivedMessageFromTarget", listener);
        await cdp.send("Target.sendMessageToTarget", {
          sessionId,
          message: JSON.stringify({ id, method, params }),
        });
      });
    }
    const js = async (expression) =>
      (
        await rpc("Runtime.evaluate", {
          expression,
          userGesture: true,
          returnByValue: true,
        })
      ).result.value;
    const shot = async (name) =>
      require("fs").writeFileSync(
        name + ".png",
        Buffer.from((await rpc("Page.captureScreenshot")).data, "base64"),
      );

    await shot("native-panel");
    assert.deepEqual(
      await js(
        'Array.from(document.querySelectorAll("[data-m]"),x=>x.dataset.m)',
      ),
      ["para", "sentence", "smart"],
    );
    assert(
      await js(
        '!document.querySelector("#go,#auto,#retry,[data-k=source],[data-k=strategy]")',
      ),
    );
    await js('document.querySelector("[data-m=para]").click()');
    await p.waitForTimeout(600);
    assert.equal(await count("#story .pair"), 1);
    await js('document.querySelector("[data-m=sentence]").click()');
    await p.waitForTimeout(600);
    assert.equal(await count("#story .pair"), 2);
    await js('document.querySelector("[data-t=original]").click()');
    await js(
      'const enSize=document.querySelector("[data-k=enSize]");enSize.value="22";enSize.dispatchEvent(new Event("input"))',
    );
    await p.waitForTimeout(450);
    assert.equal(
      await p
        .locator("#story .en")
        .first()
        .evaluate((e) => getComputedStyle(e).fontSize),
      "22px",
    );
    await js(
      'document.querySelector("#storeStyle").click();document.querySelector("#themeName").value="独立主题";document.querySelector("#confirmStyle").click()',
    );
    await p.waitForTimeout(250);
    assert(
      (await js('document.querySelector("#theme").value')).includes("style-"),
    );
    await js(
      'const theme=document.querySelector("#theme");theme.value="night";theme.dispatchEvent(new Event("change"))',
    );
    await p.waitForTimeout(420);
    assert.equal(
      await p
        .locator("#story .pair")
        .first()
        .evaluate((e) => getComputedStyle(e).backgroundColor),
      "rgb(29, 42, 50)",
    );
    await js(
      'theme.value=Array.from(theme.options).find(x=>x.value.startsWith("style-")).value;theme.dispatchEvent(new Event("change"))',
    );
    await p.waitForTimeout(480);
    assert.equal(
      await p
        .locator("#story .en")
        .first()
        .evaluate((e) => getComputedStyle(e).fontSize),
      "22px",
    );
    await js('document.querySelector("[data-view=original]").click()');
    await p.waitForTimeout(260);
    assert(!(await p.locator("#story .zh").first().isVisible()));
    await js('document.querySelector("[data-view=both]").click()');
    await p.waitForTimeout(260);
    assert(await p.locator("#story .zh").first().isVisible());
    console.log("PRESET AND CUSTOM THEME PASSED");
    console.log("PANEL SWITCH PASSED");
    const original = fs.readFileSync("example.html", "utf8");
    await p.evaluate((original) => {
      const doc = new DOMParser().parseFromString(original, "text/html");
      document.body.replaceChildren(...doc.body.childNodes);
      document.documentElement.classList.remove("translated-ltr");
      document.documentElement.lang = "en";
    }, original);
    await p.waitForTimeout(650);
    assert.equal(await count("jy-original"), 0);
    assert((await send("status")).armed);
    assert(!(await send("status")).native);
    console.log("RESTORE EVENT SIMULATION PASSED");
  } finally {
    await c.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
