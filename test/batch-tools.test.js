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
