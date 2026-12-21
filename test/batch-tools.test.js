import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadToolRegistry } from "../src/tool-registry.js";

async function client(profile, respond) {
  const logger = { child() { return this; }, info() {}, error() {} };
  const mooSession = {
    async ensureConnectedAndLoggedIn() {},
    async runCommandUntil(command, complete) {
      const [name, json] = command.split(/ (.*)/s);
      const { id, ...request } = JSON.parse(json);
      const reply = respond(name, request);
      const frame = name === "@mcp"
        ? "MOO-MCP " + JSON.stringify({ id, ok: true, result: reply })
        : "MOO-BATCH " + JSON.stringify({ id, ...reply });
      const noise = 'unrelated output\nMOO-BATCH {invalid}\nMOO-BATCH {"id":"old"}\n';
      assert.equal(complete(noise + frame).done, false);
      const buffer = noise + frame + "\r\n";
      assert.deepEqual(complete(buffer + "later\n"), { done: true, consumedChars: buffer.length });
    }
  };
  const configPath = fileURLToPath(new URL("../config/" + profile + ".tools.json", import.meta.url));
  const registry = await loadToolRegistry({ configPath, context: { config: {}, mooSession, logger } });
  return (name, args) => registry.callTool({ params: { name, arguments: args } });
}

for (const profile of ["sindome", "sindome-compat", "toaststunt-llm-lab", "combined"]) {
  test(profile + " dispatches each batch once and preserves partial results", async () => {
    const calls = [];
    const call = await client(profile, (command, request) => {
      calls.push(command);
      const params = request.params ?? request;
      const verbs = Boolean(params.targets);
      if (profile === "sindome" || profile === "sindome-compat") {
        assert.equal(command, verbs ? "@verb-data-batch" : "@object-data-batch");
      } else {
        assert.equal(command, "@mcp");
        assert.equal(request.op, verbs ? "verb_data_batch" : "object_data_batch");
      }
      const [target, bad] = params.targets ?? params.objects;
      return { requested: 2, offset: 0, successful: 1, failed: 1, truncated: false, next_offset: -1,
        results: [{ index: 0, target, data: { name: "café" } }, { index: 1, target: bad, error: "E_INVARG" }] };
    });
    const v = await call("verb_data_batch", { targets: ["#1::send_", "missing"], start_line: 1 });
    const o = await call("object_data_batch", { objects: ["$thing", "missing"], properties: ["name"] });
    for (const result of [v, o]) {
      assert.equal(result.isError, false, result.content[0].text);
      const data = JSON.parse(result.content[0].text);
      assert.equal(data.results[0].data.name, "café");
      assert.equal(data.results[1].error, "E_INVARG");
    }
    for (const args of [{ objects: [] }, { objects: ["#1\nlook"] }, { objects: Array(21).fill("#1") },
        { objects: ["#1"], max_bytes: 50000 }, { objects: ["#1"], properties: [2] }]) {
      assert.equal((await call("object_data_batch", args)).isError, true);
    }
    assert.equal(calls.length, 2);
  });
}

test("rejects mismatched page data and propagates native errors", async () => {
  const call = await client("sindome", (_, request) => request.include_vms
    ? { error: "E_PERM" }
    : { requested: 1, offset: 0, successful: 1, failed: 0, truncated: false,
        next_offset: -1, results: [{ index: 0, target: "#2:test", data: {} }] });
  for (const include_vms of [false, true]) {
    const result = await call("verb_data_batch", { targets: ["#1:test"], include_vms });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, include_vms ? /E_PERM/ : /Invalid batch/);
  }
});

const differences = {
  first: "#12", second: "#5", compared: 3, different: 1, unknown: 1, total: 2,
  offset: 0, truncated: true, next_offset: 1,
  results: [{ name: "size", changes: ["clear"], first: { clear: false, value: 1 },
    second: { clear: true, value: 1 } }]
};
for (const profile of ["sindome", "sindome-compat", "toaststunt-llm-lab", "combined"]) {
  test(profile + " routes comparisons, handles partial and empty pages, and validates before sending", async () => {
    const sent = [];
    const call = await client(profile, (command, request) => {
      if (profile.startsWith("sindome")) {
        assert.equal(command, "@prop-diff-json");
      } else {
        assert.equal(command, "@mcp");
        assert.equal(request.op, "compare_objects");
      }
      const params = request.params ?? request;
      sent.push(params);
      if (params.offset) return { ...differences, offset: 1, truncated: false, next_offset: -1,
        results: [{ name: "weight", changes: ["unknown"], first: { error: "E_PERM" }, second: {} }] };
      if (params.ignore_same_value) return { ...differences, total: 0, different: 0, unknown: 0,
        truncated: false, next_offset: -1, results: [] };
      return differences;
    });
    const args = { objects: ["#12"], properties: ["size", "weight", "name"], include_metadata: true };
    for (const options of [args, { ...args, offset: 1 }, { objects: ["#12", "$thing"], ignore_same_value: true }]) {
      const result = await call("compare_objects", options);
      assert.equal(result.isError, false, result.content[0].text);
      assert.deepEqual(sent.at(-1), options);
      const page = JSON.parse(result.content[0].text);
      assert.equal(page.next_offset, options === args ? 1 : -1);
      assert.equal(page.results.length, options.ignore_same_value ? 0 : 1);
    }
    for (const bad of [{ objects: [] }, { objects: ["#1", "#2", "#3"] }, { objects: ["foo"] },
        { objects: ["#1\nlook"] }, { properties: [] }, { properties: Array(65).fill("x") },
        { offset: -1 }, { max_bytes: 512 }, { include_metadata: 1 }, { unknown: true },
        { differences_only: false, ignore_same_value: true }]) {
      assert.equal((await call("compare_objects", { ...args, ...bad })).isError, true);
    }
    assert.equal(sent.length, 3);
  });
}

test("compare_objects checks pagination, errors and oversized results", async () => {
  const args = { objects: ["#12"] };
  for (const bad of [{ next_offset: 0 }, { total: 3 }, { compared: -1 }, { results: [] },
      { results: [{ name: "x", changes: ["clear"] }] }, { first: null }]) {
    const call = await client("combined", () => ({ ...differences, ...bad }));
    const result = await call("compare_objects", args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Invalid object comparison/);
  }
  const call = await client("sindome", (_, request) => request.max_bytes
    ? { ...differences, results: [{ name: "size", changes: ["clear"], error: "item_too_large" }] }
    : { error: "E_PERM" });
  assert.equal((await call("compare_objects", { ...args, max_bytes: 1024 })).isError, false);
  assert.equal((await call("compare_objects", args)).isError, true);
});
