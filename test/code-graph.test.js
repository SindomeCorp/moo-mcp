import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { graphConfig, graphTools } from "../src/code-graph.js";
import { loadToolRegistry } from "../src/tool-registry.js";

const key = "a".repeat(43);
const env = { MOO_CODE_GRAPH_URL: "https://graph.example.org/prefix", MOO_CODE_GRAPH_API_KEY: key };
const call = (name, args = {}) => ({ params: { name, arguments: args } });

test("graph tools are optional, validate configuration and keep secrets out of tool schemas", async t => {
  assert.equal(await graphConfig({}), undefined);
  for (const url of ["", "http://graph.example.org", "https://name:password@graph.example.org",
    "https://graph.example.org/?key=x", "file:///tmp/db", "invalid"]) {
    await assert.rejects(graphConfig({ ...env, MOO_CODE_GRAPH_URL: url }), /MOO_CODE_GRAPH_URL/);
  }
  await assert.rejects(graphConfig({ MOO_CODE_GRAPH_URL: env.MOO_CODE_GRAPH_URL }), /exactly one/);
  await assert.rejects(graphConfig({ ...env, MOO_CODE_GRAPH_API_KEY_FILE: "unused" }), /exactly one/);
  await assert.rejects(graphConfig({ ...env, MOO_CODE_GRAPH_API_KEY: "short" }), /keygen/);
  const root = await mkdtemp(join(tmpdir(), "graph-client-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const file = join(root, "key");
  await writeFile(file, key + "\n", { mode: 0o600 });
  const config = await graphConfig({ MOO_CODE_GRAPH_URL: env.MOO_CODE_GRAPH_URL, MOO_CODE_GRAPH_API_KEY_FILE: file });
  const client = graphTools(config, async (url, options) => {
    assert.equal(url.href, "https://graph.example.org/prefix/v1/dependencies");
    assert.equal(options.headers.Authorization, "Bearer " + key);
    assert.equal(options.redirect, "error");
    assert.ok(options.signal);
    assert.deepEqual(JSON.parse(options.body), { target: "$ou:notify" });
    return Response.json({ snapshot: { exported_at: "now" }, results: [] });
  });
  assert.ok(!JSON.stringify(client.tools).includes(key));
  assert.equal((await client.callTool(call("find_verb_dependencies", { target: "$ou:notify" }))).isError, false);
});

test("the registry calls only fixed graph routes, with authentication and no MOO commands", async t => {
  const requests = [];
  const api = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    requests.push({ path: req.url, method: req.method, auth: req.headers.authorization, text });
    if (req.url === "/v1/dependencies") {
      res.writeHead(307, { location: "/other" }).end();
    } else if (req.url === "/v1/refs") {
      res.writeHead(401).end(key);
    } else {
      res.end(JSON.stringify({ snapshot: { exported_at: "now" }, results: [] }));
    }
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => api.close());
  const graph = await graphConfig({ ...env, MOO_CODE_GRAPH_URL: "http://127.0.0.1:" + api.address().port });
  const registry = await loadToolRegistry({ graph, context: { config: {}, mooSession: {}, logger: {} } });
  assert.equal(registry.tools.length, 10);
  assert.equal((await registry.callTool(call("code_graph_status"))).isError, false);
  const args = { target: "#30:1", include_source: true, include_unresolved: true, limit: 4 };
  assert.equal((await registry.callTool(call("find_verb_callers", args))).isError, false);
  const property = { target: "$sample.flag", access: "clear", include_unresolved: true };
  assert.equal((await registry.callTool(call("find_property_usage", property))).isError, false);
  assert.equal((await registry.callTool(call("find_verb_overrides", { target: "#30:notify" }))).isError, false);
  assert.equal((await registry.callTool(call("find_property_usage", { ...property, access: "delete" }))).isError, true);
  assert.equal((await registry.callTool(call("find_verb_overrides", args))).isError, true);
  for (const invalid of [{ url: "http://other" }, { limit: 0 }, { limit: 101 }, { offset: -1 }]) {
    assert.equal((await registry.callTool(call("find_verb_callers", { ...args, ...invalid }))).isError, true);
  }
  const impact = { ...property, depth: 2, max_verbs: 50, include_overrides: false, context_lines: 3 };
  const path = { from: "$sample:start", to: "#30::notify", depth: 8, max_verbs: 500 };
  assert.equal((await registry.callTool(call("find_impact", impact))).isError, false);
  assert.equal((await registry.callTool(call("find_verb_path", path))).isError, false);
  for (const invalid of [{ depth: 9 }, { depth: 0 }, { context_lines: 6 }, { max_verbs: 501 }, { include_overrides: 1 }]) {
    assert.equal((await registry.callTool(call("find_impact", { ...impact, ...invalid }))).isError, true);
  }
  for (const invalid of [{ from: "x" }, { ...path, target: "x" }, { ...path, access: "write" }, { ...path, include_unresolved: true }]) {
    assert.equal((await registry.callTool(call("find_verb_path", invalid))).isError, true);
  }
  assert.deepEqual(JSON.parse(requests[4].text), impact);
  assert.deepEqual(JSON.parse(requests[5].text), path);
  for (const tool of ["find_verb_dependencies", "find_object_references"]) {
    const result = await registry.callTool(call(tool, { target: "#30" }));
    assert.equal(result.isError, true);
    assert.ok(!JSON.stringify(result).includes(key));
  }
  assert.deepEqual(requests.map(r => [r.method, r.path]), [
    ["GET", "/v1/status"], ["POST", "/v1/callers"], ["POST", "/v1/property-usage"],
    ["POST", "/v1/overrides"], ["POST", "/v1/impact"], ["POST", "/v1/path"], ["POST", "/v1/dependencies"], ["POST", "/v1/refs"]
  ]);
  assert.ok(requests.every(r => r.auth === "Bearer " + key));
  assert.deepEqual(JSON.parse(requests[1].text), args);
  assert.deepEqual(JSON.parse(requests[2].text), property);
  assert.deepEqual(JSON.parse(requests[3].text), { target: "#30:notify" });
});

test("upstream failures do not echo credentials or transport details", async () => {
  const config = await graphConfig(env);
  for (const request of [
    async () => { throw new Error(key); },
    async () => Response.json({ error: key }, { status: 409 }),
    async () => Response.json({ error: key }, { status: 500 }),
    async () => Response.json({ error: key })
  ]) {
    await assert.rejects(graphTools(config, request).callTool(call("code_graph_status")),
      error => !error.message.includes(key));
  }
});

test("legacy API detection preserves old routes and distinguishes missing targets", async () => {
  const config = await graphConfig(env);
  const legacy = graphTools(config, async (url, options) => {
    if (url.pathname.endsWith("/impact")) return Response.json({ error: "Unknown graph route." }, { status: 404 });
    if (options.body?.includes("context_lines")) return Response.json({ error: "Unexpected query option." }, { status: 400 });
    if (url.pathname.endsWith("/path")) return Response.json({ error: "Verb not found." }, { status: 404 });
    return Response.json({ snapshot: { exported_at: "now" }, results: [] });
  });
  assert.match((await legacy.callTool(call("code_graph_status"))).content[0].text, /Legacy graph/);
  assert.equal((await legacy.callTool(call("find_verb_callers", { target: "#1:1" }))).isError, false);
  await assert.rejects(legacy.callTool(call("find_impact", { target: "#1:1" })), /Upgrade/);
  await assert.rejects(legacy.callTool(call("find_verb_callers", { target: "#1:1", context_lines: 1 })), /Upgrade/);
  await assert.rejects(legacy.callTool(call("find_verb_path", { from: "#1:1", to: "#1:2" })), /Verb not found/);
});
