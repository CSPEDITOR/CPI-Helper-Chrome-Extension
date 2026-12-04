// Local layout/control regression tests; no tenant or login needed.
// Run: node --test tests/payload-viewer.test.mjs (requires Playwright Chromium).
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const scripts = ["lib/ace/ace.min.js", "lib/ace/theme-textmate.js", "lib/ace/mode-text.js", "lib/ace/ace.js", "common/ui-kit.js", "common/formatter.js", "common/tools.js"];

test("Body wrap can be switched off and back on without clipping line starts", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="cpihelperglobal"><div class="cpiHelper ui modal visible"><div id="host"></div></div></div>');
    for (const path of ["css/ui.css", "css/contentScript.css"]) await page.addStyleTag({ path });
    for (const path of scripts) await page.addScriptTag({ path });
    await page.evaluate(() => {
      window.viewerSettings = {};
      window.chrome = { storage: { local: {
        get: async () => ({ cpiHelper_payloadViewer: window.viewerSettings }),
        set: async (value) => { window.viewerSettings = value.cpiHelper_payloadViewer; },
      } } };
      document.querySelector("#host").append(formatTrace(Array.from({ length: 105 }, (_, i) => `LIN+${i}+${"VALUE".repeat(80)}'`).join("\n"), "test"));
    });
    await page.waitForSelector(".ace_line");
    const wrap = page.locator('[data-action="wrap"]');
    await wrap.click();
    const disabledPressed = await wrap.getAttribute("aria-pressed");
    await page.evaluate(() => ace.edit(document.querySelector(".ace_editor")).session.setScrollLeft(7));
    await wrap.click();
    assert.equal(await page.evaluate(() => ace.edit(document.querySelector(".ace_editor")).session.getUseWrapMode()), true, "second click must restore wrapping");
    assert.equal(disabledPressed, "false");
    assert.equal(await wrap.getAttribute("aria-pressed"), "true");
    await page.waitForFunction(() => ace.edit(document.querySelector(".ace_editor")).session.getScrollLeft() === 0);
    const layout = await page.evaluate(() => ({
      first: document.querySelector(".ace_line").getBoundingClientRect().left,
      gutter: document.querySelector(".ace_gutter").getBoundingClientRect().right,
    }));
    assert.ok(layout.first >= layout.gutter, "first payload character must be outside the gutter");
    assert.equal(await page.evaluate(() => window.viewerSettings.wrap), true, "persist a boolean, not Ace's string option");

    for (const [stored, expected] of [[false, false], [true, true], ["off", false], ["free", true]]) {
      const normalized = await page.evaluate(async (wrap) => {
        window.viewerSettings = { wrap };
        return (await getPayloadViewerSettings()).wrap;
      }, stored);
      assert.equal(normalized, expected, `normalize saved wrap ${stored}`);
    }
  } finally {
    await browser.close();
  }
});
