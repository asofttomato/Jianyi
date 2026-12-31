const fs = require("fs"),
  path = require("path"),
  { spawnSync } = require("node:child_process"),
  { chromium } = require("playwright"),
  assert = require("node:assert/strict");

// Independent Edge test profile. Never points at the user's Edge profile.
const profile = "edge-test-profile";
const evidenceFile = "edge-dom-evidence.json";
const targetLang = process.env.EDGE_TARGET_LANG || "zh-Hans";
const EDGE_MARK = "_msttexthash";
const TRANSLATE_MENU = [
  "^翻译为中文",
  "^翻译成中文",
  "^翻译为简体中文",
  "^Translate to Chinese",
  "翻译",
  "Translate",
];
const REVERT_MENU = [
  "^显示原文",
  "^还原原文",
  "^显示原始",
  "^Show original",
  "^Original",
  "停止翻译",
  "Stop translating",
];
const PAGE_ACTION_MENU = [
  "已翻译页面",
  "显示选项",
  "Translated",
  "Show options",
];

// Drive Edge's own context menu and page-action flyout instead of calling any
// browser translate hook. Playwright can dispatch the right click, but native
// menu items and toolbar flyouts belong to the browser UI, so Windows UI
// Automation selects the visible Edge entries.
const MENU_SCRIPT = String.raw`
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$edgePid = 0
if (-not $env:JY_EDGE_PID -or -not [int]::TryParse($env:JY_EDGE_PID, [ref]$edgePid) -or $edgePid -le 0) {
  Write-Output "EDGE_PID_MISSING"
  exit 4
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
# Windows PowerShell 5.1 returns a JSON array as one pipeline object; wrapping
# it in @() would nest the array and make every -match compare against
# "System.Object[]". Assign it directly so the foreach sees each pattern.
$patterns = $env:JY_MENU_PATTERNS | ConvertFrom-Json
$timeout = [int]$env:JY_MENU_TIMEOUT_MS
$root = [System.Windows.Automation.AutomationElement]::RootElement
$menuCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)
$pidCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $edgePid)
$excluded = '(?i)设置|选项|偏好|从不|不再|始终|关闭|停用|settings|options|preferences|never|always|disable|turn off'
$deadline = [DateTime]::UtcNow.AddMilliseconds($timeout)
$found = $null
$name = $null
while (-not $found -and [DateTime]::UtcNow -lt $deadline) {
  try {
    # Only top-level windows owned by the Edge browser process launched for
    # this test are searched; never match menu items from the whole desktop.
    $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $pidCondition)
    for ($w = 0; $w -lt $windows.Count -and -not $found; $w++) {
      $window = $windows.Item($w)
      try {
        $items = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $menuCondition)
      } catch {
        continue
      }
      foreach ($pattern in $patterns) {
        if ($found) { break }
        for ($i = 0; $i -lt $items.Count; $i++) {
          $item = $items.Item($i)
          try {
            $candidate = $item.Current.Name
            if ($candidate -and $candidate -notmatch $excluded -and $candidate -match $pattern -and $item.Current.IsEnabled -and (-not $item.Current.IsOffscreen)) {
              $found = $item
              $name = $candidate
              break
            }
          } catch {}
        }
      }
    }
  } catch {}
  if (-not $found) { Start-Sleep -Milliseconds 150 }
}
if (-not $found) { Write-Output "MENU_NOT_FOUND"; exit 2 }
$invoked = $false
try {
  $invoke = $found.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $invoke.Invoke()
  $invoked = $true
} catch {}
if (-not $invoked) {
  try {
    $legacy = $found.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern)
    $legacy.DoDefaultAction()
    $invoked = $true
  } catch {}
}
if (-not $invoked) { Write-Output "MENU_INVOKE_FAILED"; exit 3 }
Write-Output ("OK:" + [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($name)))
`;

async function rightClickMenu(page, selector, patterns, pid, timeout = 10000) {
  if (process.platform !== "win32")
    throw new Error("Edge context menu automation requires Windows");
  if (!Number.isInteger(pid) || pid <= 0)
    throw new Error("Edge browser process id is required for menu scoping");
  await page
    .locator(selector)
    .first()
    .click({ button: "right", timeout: 5000 });
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      Buffer.from(MENU_SCRIPT, "utf16le").toString("base64"),
    ],
    {
      encoding: "utf8",
      timeout: timeout + 8000,
      env: {
        ...process.env,
        JY_EDGE_PID: String(pid),
        JY_MENU_PATTERNS: JSON.stringify(patterns),
        JY_MENU_TIMEOUT_MS: String(timeout),
      },
    },
  );
  if (result.error) throw result.error;
  const out = (result.stdout || "").trim();
  if (result.status !== 0 || !out.startsWith("OK:"))
    throw new Error(
      "Edge context menu action failed: " +
        "(pid " +
        pid +
        ") " +
        (out || result.stderr || String(result.status)),
    );
  return Buffer.from(out.slice(3), "base64").toString("utf8");
}

// Edge 159 no longer offers "show original" in the page context menu after a
// translation; the restore action lives in the address-bar translation flyout.
// Click the browser-owned PageActionView button, then invoke the visible
// restore button by its localized name.
const RESTORE_SCRIPT = String.raw`
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class JyRestoreMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$A = [System.Windows.Automation.AutomationElement]
$edgePid = 0
if (-not $env:JY_EDGE_PID -or -not [int]::TryParse($env:JY_EDGE_PID, [ref]$edgePid) -or $edgePid -le 0) { Write-Output "EDGE_PID_MISSING"; exit 4 }
$patterns = $env:JY_MENU_PATTERNS | ConvertFrom-Json
$pagePatterns = $env:JY_PAGE_PATTERNS | ConvertFrom-Json
$root = $A::RootElement
$pidCond = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, [int]$edgePid)
$pageClassCond = New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, "PageActionView")
$pageCond = New-Object System.Windows.Automation.AndCondition($pidCond, $pageClassCond)
$pages = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $pageCond)
$pageButton = $null
for ($i = 0; $i -lt $pages.Count; $i++) {
  $b = $pages.Item($i)
  try {
    $name = $b.Current.Name
    if (-not $b.Current.IsEnabled -or $b.Current.IsOffscreen) { continue }
    foreach ($pattern in $pagePatterns) {
      if ($name -match $pattern) { $pageButton = $b; break }
    }
    if ($pageButton) { break }
  } catch {}
}
if (-not $pageButton) { Write-Output "PAGE_ACTION_NOT_FOUND"; exit 2 }
# Bring the owning Edge window forward, then click the page-action button.
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$parent = $pageButton
for ($i = 0; $i -lt 8; $i++) {
  $p = $walker.GetParent($parent)
  if (-not $p -or $p -eq $root) { break }
  $parent = $p
}
try {
  $hwnd = [IntPtr]$parent.Current.NativeWindowHandle
  if ($hwnd -ne [IntPtr]::Zero) {
    [JyRestoreMouse]::ShowWindow($hwnd, 9) | Out-Null
    [JyRestoreMouse]::SetForegroundWindow($hwnd) | Out-Null
    Start-Sleep -Milliseconds 250
  }
} catch {}
$rect = $pageButton.Current.BoundingRectangle
$cx = [int]($rect.X + $rect.Width / 2)
$cy = [int]($rect.Y + $rect.Height / 2)
[JyRestoreMouse]::SetCursorPos($cx, $cy) | Out-Null
Start-Sleep -Milliseconds 120
[JyRestoreMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 60
[JyRestoreMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
# Wait for the flyout button that restores the original language.
$buttonCond = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$buttonCond = New-Object System.Windows.Automation.AndCondition($pidCond, $buttonCond)
$deadline = [DateTime]::UtcNow.AddMilliseconds([int]$env:JY_MENU_TIMEOUT_MS)
$found = $null
$name = $null
while (-not $found -and [DateTime]::UtcNow -lt $deadline) {
  try {
    $buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCond)
    for ($i = 0; $i -lt $buttons.Count -and -not $found; $i++) {
      $item = $buttons.Item($i)
      try {
        $candidate = $item.Current.Name
        if (-not $candidate -or -not $item.Current.IsEnabled -or $item.Current.IsOffscreen) { continue }
        foreach ($pattern in $patterns) {
          if ($candidate -match $pattern) { $found = $item; $name = $candidate; break }
        }
      } catch {}
    }
  } catch {}
  if (-not $found) { Start-Sleep -Milliseconds 150 }
}
if (-not $found) { Write-Output "RESTORE_ITEM_NOT_FOUND"; exit 5 }
$invoked = $false
try { $found.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $invoked = $true } catch {}
if (-not $invoked) {
  try {
    $r = $found.Current.BoundingRectangle
    $ix = [int]($r.X + $r.Width / 2)
    $iy = [int]($r.Y + $r.Height / 2)
    [JyRestoreMouse]::SetCursorPos($ix, $iy) | Out-Null
    Start-Sleep -Milliseconds 120
    [JyRestoreMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 60
    [JyRestoreMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    $invoked = $true
  } catch {}
}
if (-not $invoked) { Write-Output "RESTORE_ITEM_CLICK_FAILED"; exit 3 }
Write-Output ("OK:" + [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($name)))
`;

async function pageActionMenu(page, patterns, pid, timeout = 10000) {
  if (process.platform !== "win32")
    throw new Error("Edge page-action automation requires Windows");
  if (!Number.isInteger(pid) || pid <= 0)
    throw new Error(
      "Edge browser process id is required for page-action scoping",
    );
  await page.bringToFront();
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      Buffer.from(RESTORE_SCRIPT, "utf16le").toString("base64"),
    ],
    {
      encoding: "utf8",
      timeout: timeout + 20000,
      env: {
        ...process.env,
        JY_EDGE_PID: String(pid),
        JY_MENU_PATTERNS: JSON.stringify(patterns),
        JY_PAGE_PATTERNS: JSON.stringify(PAGE_ACTION_MENU),
        JY_MENU_TIMEOUT_MS: String(timeout),
      },
    },
  );
  if (result.error) throw result.error;
  const out = (result.stdout || "").trim();
  if (result.status !== 0 || !out.startsWith("OK:"))
    throw new Error(
      "Edge translation page-action failed: " +
        "(pid " +
        pid +
        ") " +
        (out || result.stderr || String(result.status)),
    );
  return Buffer.from(out.slice(3), "base64").toString("utf8");
}

(async () => {
  fs.mkdirSync(profile + "/Default", { recursive: true });
  const prefsFile = profile + "/Default/Preferences";
  let pref = {};
  try {
    if (fs.existsSync(prefsFile))
      pref = JSON.parse(fs.readFileSync(prefsFile, "utf8"));
  } catch {}
  Object.assign(pref, {
    // Keep auto-translate off so the test exercises Edge's real right-click
    // translation path instead of a pre-approved language list.
    translate_allowlists: {},
    translate_blocked_languages: [targetLang],
    translate_recent_target: targetLang,
    translate: { ...(pref.translate || {}), enabled: true },
    intl: {
      selected_languages: "zh-CN,zh,zh-Hans",
      accept_languages: "zh-CN,zh,zh-Hans",
    },
  });
  fs.writeFileSync(prefsFile, JSON.stringify(pref));

  const googleRequests = [];
  const c = await chromium.launchPersistentContext(profile, {
    channel: "msedge",
    headless: false,
    locale: "zh-CN",
    ignoreDefaultArgs: [
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-extensions",
    ],
    args: ["--enable-unsafe-extension-debugging", "--lang=zh-CN"],
    viewport: { width: 900, height: 1040 },
  });
  c.on("request", (request) => {
    const url = request.url();
    if (
      /(?:translate\.googleapis\.com|translate\.google\.com|clients\d*\.google\.com\/translate)/.test(
        url,
      )
    )
      googleRequests.push(url);
  });
  try {
    const p = c.pages()[0] || (await c.waitForEvent("page"));
    const browserInfo = await c.browser().version();
    const browserSession = await c.browser().newBrowserCDPSession();
    const { processInfo } = await browserSession.send(
      "SystemInfo.getProcessInfo",
    );
    const browserPid = processInfo.find((proc) => proc.type === "browser")?.id;
    assert(
      Number.isInteger(browserPid) && browserPid > 0,
      "could not resolve the Edge browser process id",
    );
    console.log("EDGE_PID", browserPid);
    await browserSession.send("Extensions.loadUnpacked", {
      path: path.resolve(process.env.EXT || "dist"),
    });
    const worker =
      c.serviceWorkers()[0] ||
      (await c.waitForEvent("serviceworker", { timeout: 8000 }));
    await worker.evaluate(() => chrome.storage.local.clear());
    p.on("pageerror", (e) => console.log("pageerror", e.message));
    p.on("console", (m) => {
      if (m.type() === "error") console.log("console", m.text().slice(0, 200));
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
    const waitUntil = async (fn, timeout = 6000) => {
      const start = Date.now();
      for (;;) {
        const value = await fn();
        if (value) return value;
        if (Date.now() - start > timeout) assert.fail("condition timed out");
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    // Edge original view restores text in place: the live page keeps its real
    // structure, so buttons/icons/links must look exactly pre-translation.
    const assertOriginalLive = async () => {
      await p.waitForFunction(
        () =>
          /pale light/.test(
            document.querySelector("#story")?.textContent || "",
          ),
        null,
        { timeout: 8000 },
      );
      assert(await p.locator("#story jy-original").isHidden());
      assert.equal(await p.locator("#cta svg").count(), 1);
      assert.equal(await p.locator("#cta").getAttribute("href"), "/access");
      assert.equal(
        (await p.locator("#cta").textContent()).trim(),
        "CHECK ACCESS",
      );
      assert(
        (await p.locator("#links").textContent()).includes("old coastal path"),
      );
      const cta = await p.locator("#cta").evaluate((el) => {
        const css = getComputedStyle(el),
          rect = el.getBoundingClientRect();
        return {
          display: css.display,
          color: css.color,
          background: css.backgroundColor,
          radius: css.borderRadius,
          decoration: css.textDecorationLine,
          width: rect.width,
          height: rect.height,
        };
      });
      assert.equal(cta.display, "inline-flex");
      assert.equal(cta.color, "rgb(255, 255, 255)");
      assert.equal(cta.background, "rgb(178, 31, 45)");
      assert.equal(cta.radius, "999px");
      assert.equal(cta.decoration, "none");
      assert(cta.width > 100 && cta.height >= 30);
      // Edge must not re-translate the restored text while original is shown.
      await p.waitForTimeout(700);
      assert(
        /pale light/.test(await p.locator("#story").textContent()),
        "Edge re-translated the restored original text",
      );
      assert((await send("status")).native);
    };

    const domEvidence = (label) =>
      p.evaluate(
        ({ label, EDGE_MARK }) => {
          const text = (s) =>
            (s || "").replace(/\s+/g, " ").trim().slice(0, 120);
          const interesting = (el) => {
            const out = {};
            for (const a of Array.from(el.attributes)) {
              const name = a.name.toLowerCase();
              if (
                name.startsWith("_mst") ||
                name === "_istranslated" ||
                ["id", "class", "lang", "dir", "translate"].includes(name)
              )
                out[a.name] = a.value;
            }
            return out;
          };
          const shape = (el, depth = 0) => {
            if (!el || depth > 4) return null;
            const children = [];
            for (const n of el.childNodes) {
              if (n.nodeType === Node.TEXT_NODE) {
                const value = text(n.nodeValue);
                if (value) children.push("#text: " + value);
              } else if (n.nodeType === Node.ELEMENT_NODE) {
                const tag = n.tagName.toLowerCase();
                if (tag === "script" || tag === "style") continue;
                if (tag === "jy-original") {
                  children.push("<jy-original>");
                  continue;
                }
                const inner = shape(n, depth + 1);
                children.push({
                  tag,
                  attrs: interesting(n),
                  ...(inner ? { children: inner } : {}),
                });
              }
            }
            return children;
          };
          const story = document.querySelector("#story");
          const links = document.querySelector("#links");
          return {
            label,
            html: interesting(document.documentElement),
            bodyLanguage: document.documentElement.lang,
            markers: {
              translatedLtr:
                document.documentElement.classList.contains("translated-ltr"),
              translatedRtl:
                document.documentElement.classList.contains("translated-rtl"),
              mstTextHash: document.querySelectorAll("[" + EDGE_MARK + "]")
                .length,
              mstHash: document.querySelectorAll("[_msthash]").length,
              mstMutation: document.querySelectorAll("[_mstmutation]").length,
              isTranslated: document.querySelectorAll("[_istranslated]").length,
              mstHidden: document.querySelectorAll("[_msthidden]").length,
              mstVisible: document.querySelectorAll("[_mstvisible]").length,
              font: document.querySelectorAll("font").length,
              fontDirAuto: document.querySelectorAll('font[dir="auto"]').length,
              jyHosts: document.querySelectorAll("jy-original").length,
              jyPairs: Array.from(
                document.querySelectorAll("jy-original"),
              ).reduce(
                (total, host) =>
                  total +
                  (host.shadowRoot?.querySelectorAll(".pair").length || 0),
                0,
              ),
            },
            story: story
              ? { attrs: interesting(story), shape: shape(story) }
              : null,
            links: links
              ? { attrs: interesting(links), shape: shape(links) }
              : null,
            chunks: Array.from(document.querySelectorAll("[" + EDGE_MARK + "]"))
              .slice(0, 8)
              .map((el) => ({
                tag: el.tagName.toLowerCase(),
                id: el.id || undefined,
                attrs: interesting(el),
              })),
          };
        },
        { label, EDGE_MARK },
      );
    const trace = [];
    const record = async (label) => {
      const evidence = await domEvidence(label);
      trace.push(evidence);
      console.log(
        "EDGE_DOM",
        label,
        JSON.stringify(evidence.markers),
        JSON.stringify(evidence.html),
      );
      return evidence;
    };
    const menuTrace = [];

    await p.waitForTimeout(300);
    const initial = await send("status");
    assert(initial.armed, "extension should be armed before translation");
    assert.equal(initial.browser, "edge");
    assert.equal(initial.native, false);
    assert.equal(initial.chromeTranslated, false);
    const before = await record("before-translation");
    assert.equal(before.markers.mstTextHash, 0);
    assert.equal(before.markers.translatedLtr, false);
    assert.equal(await count("jy-original"), 0);

    // Ordinary DOM updates and Chrome-only markers/font nodes must not arm the
    // bilingual layout on Edge.
    await p.evaluate(() => {
      const pre = document.querySelector("#poem");
      if (pre) pre.append("\nA quiet ordinary update.");
    });
    await p.waitForTimeout(400);
    assert.equal((await send("status")).native, false);
    assert.equal(await count("jy-original"), 0);
    assert.equal((await record("ordinary-update")).markers.mstTextHash, 0);

    for (const cls of ["translated-ltr", "translated-rtl"]) {
      await p.evaluate((cls) => {
        document.documentElement.classList.add(cls);
      }, cls);
      await p.waitForTimeout(350);
      const falseStatus = await send("status");
      assert.equal(falseStatus.native, false, cls + " must not start layout");
      assert.equal(
        falseStatus.chromeTranslated,
        false,
        cls + " must not count as Edge translation",
      );
      assert.equal(falseStatus.armed, true);
      assert.equal(await count("jy-original"), 0);
      await p.evaluate((cls) => {
        document.documentElement.classList.remove(cls);
      }, cls);
    }
    await p.evaluate(() => {
      const probe = document.createElement("p");
      probe.id = "font-probe";
      probe.innerHTML = '<font dir="auto">A plain font node.</font>';
      document.body.append(probe);
    });
    await p.waitForTimeout(400);
    const fontStatus = await send("status");
    assert.equal(fontStatus.native, false, "font nodes must not start layout");
    assert.equal(fontStatus.chromeTranslated, false);
    assert.equal(await count("jy-original"), 0);
    assert.equal(
      (await record("chrome-false-triggers")).markers.mstTextHash,
      0,
    );
    await p.evaluate(() => document.querySelector("#font-probe")?.remove());
    await p.waitForTimeout(300);

    menuTrace.push({
      action: "translate",
      item: await rightClickMenu(p, "#story", TRANSLATE_MENU, browserPid),
    });
    console.log("EDGE_MENU", JSON.stringify(menuTrace.at(-1)));
    await p.waitForFunction(
      (mark) => !!document.querySelector("[" + mark + "]"),
      EDGE_MARK,
      { timeout: 45000 },
    );
    await p.waitForFunction(
      (mark) => {
        const story = document.querySelector("#story");
        return (
          !!document.querySelector("[" + mark + "]") &&
          !!story &&
          /\p{Script=Han}/u.test(story.textContent || "")
        );
      },
      EDGE_MARK,
      { timeout: 30000 },
    );
    const after = await record("after-translation");
    assert(after.markers.mstTextHash > 0, "Edge should mark translated chunks");
    assert.equal(after.markers.translatedLtr, false);
    await p.waitForSelector("#story jy-original", { timeout: 15000 });
    const storyPairs = p.locator("#story jy-original .pair");
    await waitUntil(async () => (await storyPairs.count()) === 1, 15000);
    await record("after-layout");
    const activeStatus = await waitUntil(async () => {
      const s = await send("status");
      return s.native && s.chromeTranslated && s.done > 0 ? s : null;
    }, 15000);
    assert.equal(activeStatus.browser, "edge");
    assert.equal(activeStatus.native, true);
    assert.equal(activeStatus.chromeTranslated, true);
    assert(activeStatus.done <= activeStatus.total);

    assert.equal(await count("#story jy-original"), 1);
    assert.equal(await count("#story > jy-original"), 1);
    assert.equal(await count("#story .pair"), 1);
    assert.equal(await count("#lines jy-original"), 1);
    assert.equal(await count("#links jy-original"), 1);
    assert.equal(await count("table jy-original"), 0);
    assert.equal(await count("jy-output"), 0);
    assert.deepEqual(
      (await p.locator("#story .en").allTextContents()).map((s) =>
        s.replace(/\s+/g, " ").trim(),
      ),
      [
        "A pale light appeared on the horizon. The fishing boats were already on their way home.",
      ],
    );
    const zh = await p.locator("#story .zh").allTextContents();
    assert(zh.length === 1 && /\p{Script=Han}/u.test(zh[0]));
    const nativeStory = await p.evaluate(() => {
      const clone = document.querySelector("#story").cloneNode(true);
      clone.querySelectorAll("jy-original").forEach((el) => el.remove());
      return clone.textContent.replace(/\s+/g, "").trim();
    });
    assert.equal(zh.join("").replace(/\s+/g, "").trim(), nativeStory);
    assert.equal(await count("#links jy-original .en a"), 1);
    assert.equal(
      await p.locator("#links jy-original .en a").textContent(),
      "old coastal path",
    );

    // Extension must not replace or rewrite the translated nodes Edge owns.
    await p.evaluate(() => {
      const story = document.querySelector("#story");
      const walker = document.createTreeWalker(story, NodeFilter.SHOW_TEXT);
      let node = null;
      while (walker.nextNode()) {
        const n = walker.currentNode;
        if (n.parentElement?.closest("jy-original")) continue;
        if (/\p{Script=Han}/u.test(n.nodeValue || "")) {
          node = n;
          break;
        }
      }
      window.edgeOwnedText = node;
      window.edgeOwnedValue = node?.nodeValue;
    });
    assert(await p.evaluate(() => !!window.edgeOwnedText));
    const owned = () =>
      p.evaluate(
        () =>
          !!window.edgeOwnedText?.isConnected &&
          window.edgeOwnedText.nodeValue === window.edgeOwnedValue,
      );
    assert(await owned());

    const firstPair = p.locator("#story .pair").first();
    for (const view of ["original", "chinese", "both"]) {
      await send(view);
      if (view === "original") await assertOriginalLive();
      else assert(await owned());
      assert.equal(await firstPair.locator(".en").isVisible(), view === "both");
      assert.equal(await firstPair.locator(".zh").isVisible(), view === "both");
      assert.equal(
        (await send("status")).chromeTranslated,
        true,
        "Edge translation should still be detected in " + view,
      );
      const viewStatus = await send("status");
      assert.equal(viewStatus.native, true);
      assert.equal(viewStatus.browser, "edge");
      if (view === "both")
        assert(await p.locator("#story jy-original").isVisible());
      else assert(await p.locator("#story jy-original").isHidden());
      if (view !== "original")
        assert.equal(
          await p.locator("#cta[translate=no]").count(),
          0,
          "temporary translation protection should be released",
        );
    }

    for (const mode of ["para", "smart", "sentence"]) {
      await set({ mode });
      assert.equal(await count("#story jy-original"), 1);
      assert.equal(await count("#story .pair"), mode === "para" ? 1 : 2);
      assert(await owned());
    }

    // Real Alt+1/2/3 key presses must switch views even without browser-level
    // command bindings (handled in-page by the content script).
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
    await p.waitForTimeout(370);
    await assertOriginalLive();
    assert(!(await firstPair.locator(".en").isVisible()));
    assert(!(await firstPair.locator(".zh").isVisible()));
    await p.keyboard.up("Alt");
    await p.waitForFunction(
      () =>
        /\p{Script=Han}/u.test(
          document.querySelector("#story")?.textContent || "",
        ),
      null,
      { timeout: 8000 },
    );
    assert(await firstPair.locator(".zh").isVisible());
    assert.equal(await p.locator("#cta[translate=no]").count(), 0);

    // Dynamic content added while translated should be picked up by Edge and
    // paired without duplicating existing hosts.
    await p.evaluate(() => {
      const p = document.createElement("p");
      p.id = "added";
      p.textContent = "The harbor bell rang twice.";
      document.body.append(p);
    });
    await p.waitForSelector("#added jy-original", { timeout: 20000 });
    assert.equal(
      await p.locator("#added .en").textContent(),
      "The harbor bell rang twice.",
    );
    assert(/\p{Script=Han}/u.test(await p.locator("#added .zh").textContent()));
    assert.equal(await count("#story jy-original"), 1);
    assert(await owned());
    const addedStatus = await waitUntil(async () => {
      const s = await send("status");
      return s.native && s.chromeTranslated && s.done > activeStatus.done
        ? s
        : null;
    }, 15000);
    assert.equal(addedStatus.browser, "edge");

    // Restore the original page through Edge's own translation flyout.
    menuTrace.push({
      action: "restore",
      item: await pageActionMenu(p, REVERT_MENU, browserPid),
    });
    console.log("EDGE_MENU", JSON.stringify(menuTrace.at(-1)));
    await p.waitForFunction(
      (mark) => !document.querySelector("[" + mark + "]"),
      EDGE_MARK,
      {
        timeout: 15000,
      },
    );
    await waitUntil(async () => {
      const s = await send("status");
      return s.armed && !s.native && !s.chromeTranslated;
    }, 8000);
    await p.waitForTimeout(400);
    const restored = await record("restored");
    assert.equal(restored.markers.mstTextHash, 0);
    assert.equal(await count("jy-original"), 0);
    assert.equal(await p.locator("#cta").getAttribute("translate"), null);
    assert.equal(await p.locator("#story").getAttribute("translate"), null);
    const restoredStatus = await send("status");
    assert.equal(restoredStatus.native, false);
    assert.equal(restoredStatus.chromeTranslated, false);
    assert.equal(restoredStatus.browser, "edge");
    assert.equal(
      await p
        .locator("#story")
        .evaluate((el) => el.textContent.replace(/\s+/g, " ").trim()),
      "A pale light appeared on the horizon. The fishing boats were already on their way home.",
    );

    // Translate again through Edge's right-click menu in the same page.
    menuTrace.push({
      action: "retranslate",
      item: await rightClickMenu(p, "#story", TRANSLATE_MENU, browserPid),
    });
    console.log("EDGE_MENU", JSON.stringify(menuTrace.at(-1)));
    await p.waitForFunction(
      (mark) => !!document.querySelector("[" + mark + "]"),
      EDGE_MARK,
      { timeout: 45000 },
    );
    await p.waitForSelector("#story jy-original", { timeout: 15000 });
    await waitUntil(async () => (await storyPairs.count()) === 2, 15000);
    const again = await record("retranslated");
    assert(again.markers.mstTextHash > 0);
    assert.equal(await count("#story jy-original"), 1);
    assert.equal(await count("#story .pair"), 2);
    const retranslatedStatus = await waitUntil(async () => {
      const s = await send("status");
      return s.native && s.chromeTranslated && s.done > 0 ? s : null;
    }, 15000);
    assert.equal(retranslatedStatus.browser, "edge");
    assert.deepEqual(
      googleRequests,
      [],
      "Edge path must not call Google Translate",
    );

    fs.writeFileSync(
      evidenceFile,
      JSON.stringify(
        {
          edge: browserInfo,
          browserPid,
          menuScope: "top-level windows owned by browserPid",
          menu: menuTrace,
          googleRequests,
          trace,
        },
        null,
        2,
      ),
    );
    console.log("EDGE NATIVE TRANSLATION TEST PASSED", browserInfo);
  } finally {
    await c.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
