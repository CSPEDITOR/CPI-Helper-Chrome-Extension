const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function createExplorerHarness(cached = null) {
  // Expose the real closure helpers inside the VM without adding test globals to
  // the extension's shared content-script scope or starting the plugin's UI.
  const source = fs.readFileSync(path.join(__dirname, "../plugins/cpiExplorer.js"), "utf8");
  assert.equal(source.split("return { open };").length, 2);
  const instrumented = source
    .replace("return { open };", `return {
      collectValues,
      loadCachedIndex,
      resolveBaseUrl(pluginHelper) {
        helper = pluginHelper;
        resolveTenant();
        return baseUrl;
      }
    };`)
    .replace("pluginList.push(plugin);", "pluginList.push(createExplorer());");
  const operations = [];
  const request = (result) => {
    const pending = { result };
    queueMicrotask(() => pending.onsuccess());
    return pending;
  };
  const db = {
    transaction: () => ({ objectStore: () => ({
      get: (tenant) => {
        operations.push(["get", tenant]);
        return request(cached);
      },
      delete: (tenant) => {
        operations.push(["delete", tenant]);
        return request(undefined);
      },
    }) }),
    close() {},
  };
  const context = {
    pluginList: [],
    window: { location: { host: "tenant.example" } },
    localStorage: { getItem: () => "1" },
    indexedDB: { open: () => request(db) },
  };
  vm.runInNewContext(instrumented, context, { filename: "plugins/cpiExplorer.js" });
  return { ...context.pluginList[0], operations };
}

test("Explorer keeps the tenant's Cloud Foundry and Neo API roots", () => {
  const explorer = createExplorerHarness();
  assert.equal(explorer.resolveBaseUrl({ tenant: "tenant.example", urlExtension: "" }), "https://tenant.example/api/1.0/");
  assert.equal(explorer.resolveBaseUrl({ tenant: "tenant.example", urlExtension: "itspaces/" }), "https://tenant.example/itspaces/api/1.0/");
});

test("Explorer excludes complete sensitive subtrees before flattening", () => {
  const explorer = createExplorerHarness();
  const values = [];
  explorer.collectValues({
    password: { value: "SYNTHETIC_PASSWORD" },
    secret: { nested: "SYNTHETIC_SECRET" },
    token: ["SYNTHETIC_TOKEN", { nested: "SYNTHETIC_NESTED_TOKEN" }],
    endpoint: { host: "https://example.test" },
  }, "", values, 0);
  assert.deepEqual(values.map(({ path, value }) => ({ path, value })), [{ path: "endpoint.host", value: "https://example.test" }]);
});

test("Explorer still excludes secret values in named properties and parameters", () => {
  const explorer = createExplorerHarness();
  const values = [];
  explorer.collectValues([
    { name: "password", value: "SYNTHETIC_PASSWORD", defaultValue: "SYNTHETIC_DEFAULT_PASSWORD" },
    { key: "apiToken", value: "SYNTHETIC_TOKEN", additionalMetadata: { Configured: "true" } },
    { key: "endpoint", value: "https://example.test", additionalMetadata: { Configured: "true" } },
  ], "properties", values, 0);
  assert.ok(values.some((entry) => entry.value === "https://example.test"));
  assert.ok(values.some((entry) => entry.value === "password"));
  assert.ok(values.every((entry) => !entry.value.startsWith("SYNTHETIC_")));
});

test("Explorer deletes saved indexes created before nested secrets were excluded", async () => {
  const explorer = createExplorerHarness({ schema: 2, expiresAt: Date.now() + 60_000, index: [{ values: [] }] });
  explorer.resolveBaseUrl({ tenant: "tenant.example" });
  assert.equal(await explorer.loadCachedIndex(), null);
  assert.deepEqual(explorer.operations, [["get", "tenant.example"], ["delete", "tenant.example"]]);
});
