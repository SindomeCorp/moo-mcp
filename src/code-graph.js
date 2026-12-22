import { readFile } from "node:fs/promises";

const operations = new Map([
  ["code_graph_status", ["status", "Check the graph checkpoint time, parse errors and snapshot coverage."]],
  ["find_verb_callers", ["callers", "Find candidate callers of a verb. Unresolved matches are leads only."]],
  ["find_verb_dependencies", ["dependencies", "Find outgoing calls, property accesses and object references in one verb."]],
  ["find_property_usage", ["property-usage", "Find property reads, writes and literal clear_property calls by definition, including inherited uses. Enable include_unresolved to trace unknown receivers."]],
  ["find_verb_overrides", ["overrides", "Find descendant verb definitions matching a selector. Check permissions and dispatch on the live receiver."]],
  ["find_object_references", ["refs", "Find explicit references to an object or uses of one core symbol."]]
]);

function describe(name, [operation, purpose]) {
  const status = operation === "status";
  const properties = status ? {} : {
    target: { type: "string", minLength: 1, maxLength: 256, description: operation === "refs"
      ? "#object includes resolved aliases. $symbol searches that spelling only."
      : operation === "property-usage" ? "$symbol.property or #object.property. Inherited properties search the whole defining property."
      : "$symbol:verb, #object:verb, #object::waif_verb or a zero-based #object:index graph ID." },
    limit: { type: "integer", minimum: 1, maximum: 100, description: "Page size, default 25." },
    offset: { type: "integer", minimum: 0, maximum: 10000000 },
    exported_at: { type: "string", maxLength: 64, description: "Pass snapshot.exported_at with next_offset to detect refreshes." },
    include_source: { type: "boolean", description: "Include up to 500 characters of each matching line." }
  };
  if (operation === "callers") {
    properties.include_unresolved = { type: "boolean", description: "Also search matching selectors with unknown receivers." };
  }
  if (operation === "property-usage") {
    properties.access = { type: "string", enum: ["read", "write", "clear"], description: "Omit for all access kinds." };
    properties.include_unresolved = { type: "boolean", description: "Include matching property names on unresolved receivers as leads." };
  }
  return {
    name, description: purpose + " Read-only checkpoint data. Verify current MOO source before editing. Lines and slots are one-based.",
    inputSchema: { type: "object", properties, required: status ? [] : ["target"], additionalProperties: false },
    annotations: { readOnlyHint: true }
  };
}

export async function graphConfig(env) {
  const endpoint = env.MOO_CODE_GRAPH_URL?.trim();
  const key = env.MOO_CODE_GRAPH_API_KEY;
  const file = env.MOO_CODE_GRAPH_API_KEY_FILE;
  if (!endpoint && !key && !file) return;
  if (!endpoint || Boolean(key) === Boolean(file)) {
    throw new Error("Set MOO_CODE_GRAPH_URL and exactly one of MOO_CODE_GRAPH_API_KEY or MOO_CODE_GRAPH_API_KEY_FILE.");
  }
  let url;
  try { url = new URL(endpoint); }
  catch { throw new Error("Invalid MOO_CODE_GRAPH_URL."); }
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && local))) {
    throw new Error("MOO_CODE_GRAPH_URL requires HTTPS or loopback HTTP, without credentials, query or fragment.");
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  const apiKey = file ? (await readFile(file, "utf8")).trim() : key;
  if (!/^[A-Za-z0-9_-]{43}$/.test(apiKey)) throw new Error("Expected a key from moo-code-graph keygen.");
  return { url, apiKey };
}

// Never put a URL, path, key or arbitrary query in the MCP tool arguments.
export function graphTools({ url, apiKey }, request = fetch) {
  return {
    tools: Array.from(operations, ([name, spec]) => describe(name, spec)),
    async callTool({ params }, extra) {
      const [operation] = operations.get(params.name);
      const status = operation === "status";
      const timeout = AbortSignal.timeout(15000);
      const signal = extra?.signal ? AbortSignal.any([timeout, extra.signal]) : timeout;
      let response, value;
      try {
        response = await request(new URL("v1/" + operation, url), {
          method: status ? "GET" : "POST",
          headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
          body: status ? undefined : JSON.stringify(params.arguments ?? {}),
          redirect: "error", signal
        });
        if (response.ok || [400, 404, 409].includes(response.status)) value = await response.json();
      } catch {
        throw new Error(signal.aborted ? "Graph request cancelled or timed out." : "Unable to read the graph API response.");
      }
      if (response.status === 401 || response.status === 403) throw new Error("Graph API authentication failed.");
      if (!response.ok) {
        const message = typeof value?.error === "string" && !value.error.includes(apiKey)
          ? value.error.slice(0, 400) : "Graph request failed.";
        throw new Error(`Graph API HTTP ${response.status}. ${message}`);
      }
      if (!value?.snapshot?.exported_at || (!status && !Array.isArray(value.results))) {
        throw new Error("Unexpected graph API response.");
      }
      return { isError: false, content: [{ type: "text", text: JSON.stringify(value) }] };
    }
  };
}
