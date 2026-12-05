// Local tab/clipboard integration test; no tenant or login needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

test("successful trace runs copy full context and each tab's source values", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent('<div id="cpihelperglobal"><div class="cpiHelper"><div id="host"></div></div></div>');
    for (const path of ["css/ui.css", "css/contentScript.css"]) await page.addStyleTag({ path });
    for (const path of ["common/tools.js", "scripts/ui.js", "scripts/ai-error-context.js", "scripts/inline-trace.js"]) await page.addScriptTag({ path });
    await page.evaluate(async () => {
      window.copies = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => window.copies.push(text) } });
      window.showToast = () => {};
      window.log = { warn: console.warn };
      window.cpiData = { urlExtension: "", runtimePathExtension: "", integrationFlowId: "SuccessfulFlow" };
      window.activeInlineItem = "selected-message";
      window.inlineTraceElements = [1, 3].map((ChildCount) => ({
        RunId: "run" + ChildCount, ChildCount, StepId: "step", ModelStepId: "step", BranchId: "branch" + ChildCount,
        StepStart: "/Date(1000)/", StepStop: "/Date(2000)/", Error: null,
      }));
      window.findCallStep = (element) => element;
      window.findCallSubSteps = (element) => [{ ...element, ChildCount: element.ChildCount + 1 }];
      window.findNextRunStep = (element) => [{ ...element, ChildCount: element.ChildCount + 1, StepName: "Next" }];
      // These tests exercise the copy controls, not the existing Ace viewers.
      window.formatTrace = (body) => Object.assign(document.createElement("pre"), { textContent: body });
      window.cpihPrettifyPayload = (text) => ({ text });
      window.cpihDetectPayloadType = () => "text";
      window.ResizeObserver = class { observe() {} disconnect() {} };
      window.makeCallPromise = async (method, url) => {
        if (url.includes("MessageProcessingLogs(")) return JSON.stringify({ d: { LogLevel: "TRACE", Status: "COMPLETED", LogEnd: `/Date(${Date.now()})/` } });
        const child = Number(url.match(/ChildCount=(\d+)/)?.[1]);
        if (url.includes("/TraceMessages?")) return JSON.stringify({ d: { results: [{ TraceId: child }] } });
        if (url.includes("$expand")) return JSON.stringify({ d: {
          ...inlineTraceElements.find((step) => step.ChildCount === child),
          RunStepProperties: { results: [{ Name: "HTTPStatusCode", Value: "200" }, { Name: "ResponseBody", Value: "response body" }] },
        } });
        const traceId = Number(url.match(/TraceMessages\((\d+)\)/)?.[1]);
        if (url.includes("/$value")) return "original body " + traceId;
        if (url.includes("/ExchangeProperties?")) return JSON.stringify({ d: { results: [{ Name: "prop", Value: "<&>\nvalue " + traceId }] } });
        if (url.includes("/Properties?")) return JSON.stringify({ d: { results: [{ Name: "Authorization", Value: "Bearer original-" + traceId }] } });
        throw new Error("Unexpected request " + url);
      };
      window.showBigPopup = async (content) => document.querySelector("#host").replaceChildren(await content());
      await openInlineTraceStep.call({ id: "BPMNShape_step" }, { target: document.querySelector("#host") });
    });

    const copy = async (button) => {
      const count = await page.evaluate(() => copies.length);
      await button.click();
      await page.waitForFunction((count) => copies.length > count, count);
      return JSON.parse(await page.evaluate(() => copies.at(-1)));
    };
    const panel = () => page.locator(".cpiHelper_tabs_panel").filter({ visible: true }).last();
    const selectTab = async (name) => {
      await page.locator("label.cpiHelper_tabs_label").filter({ hasText: new RegExp("^" + name + "(?:$| experimental)") }).filter({ visible: true }).click();
      await panel().locator(".cpiHelper_copyTabBtn").first().waitFor();
      return panel().locator(".cpiHelper_copyTabBtn").first();
    };

    let context = await copy(page.locator(".cpiHelper_copyContextBtn").filter({ visible: true }));
    assert.equal(context.messageGuid, "selected-message");
    assert.equal(context.messageMetadata.Status, "COMPLETED");
    assert.equal(context.step.RunId, "run3");
    assert.equal(context.headers[0].Value, "Bearer original-3");
    assert.equal(context.payload, "original body 3");
    assert.equal(context.logProperties[0].Value, "200");
    assert.equal(context.diagnostics, undefined);

    assert.deepEqual(await copy(await selectTab("Properties")), [{ Name: "prop", Value: "<&>\nvalue 3" }]);
    assert.deepEqual(await copy(await selectTab("Headers")), [{ Name: "Authorization", Value: "Bearer original-3" }]);
    assert.equal((await copy(await selectTab("Log")))[0].Value, "200");
    assert.equal((await copy(await selectTab("Info"))).find((item) => item.Name === "Duration in milliseconds").Value, 1000);
    assert.equal((await copy(await selectTab("Response"))).body, "response body");
    const changes = await copy(await selectTab("Changes"));
    assert.equal(changes.before.body, "original body 3");
    assert.equal(changes.after.body, "original body 4");
    context = await copy(page.locator(".cpiHelper_copyContextBtn").filter({ visible: true }));
    assert.equal(context.response.body, "response body");
    assert.equal(context.changes.after.body, "original body 4");

    await page.locator("label.cpiHelper_tabs_label").filter({ hasText: /^branch1$/ }).click();
    context = await copy(page.locator(".cpiHelper_copyContextBtn").filter({ visible: true }));
    assert.equal(context.step.RunId, "run1");
    assert.equal(context.payload, "original body 1");
    assert.equal(context.response, undefined, "A different run's loaded response must not leak into the context");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
