import { taggedCommand } from "./tagged-command.js";

const label = maxLength => ({ type: "string", minLength: 1, maxLength, pattern: "^[A-Za-z][A-Za-z0-9_-]*$" });
const text = maxLength => ({ type: "string", minLength: 1, maxLength });
const id = label(40);
const fixture_id = { ...label(48), description: "Use the returned fixture-N ID. Active names are also accepted." };
const ttl_minutes = { type: "integer", minimum: 1, maximum: 1440 };
const reference = { type: "string", maxLength: 256, pattern: "^(?:#[0-9]{1,10}|[$][A-Za-z_][A-Za-z_0-9]*)$" };
const items = (properties, required) => ({
  type: "array", minItems: 1, maxItems: 50,
  items: { type: "object", properties, required, additionalProperties: false }
});
const objects = items({
  id, parent: reference, name: text(120), aliases: { type: "array", items: text(120) },
  location: { ...id, description: "Local member ID, including a later member in this request." },
  properties: { type: "object", description: 'Existing writable properties on the new object. Use {"ref":"member"} or {"object":"$thing"} for references. No nulls.' }
}, ["id", "parent"]);

const definitions = [
  ["create_fixture", "create", "Create a disposable test group, optionally with objects. Expires after 60 minutes by default.",
    { name: label(48), description: { type: "string", maxLength: 240 }, ttl_minutes, objects }, ["name"]],
  ["add_fixture_objects", "add", "Create and initialize members of an unexpired test group.",
    { fixture_id, objects }, ["fixture_id", "objects"]],
  ["register_fixture_objects", "register", "Adopt owned disposable objects. Cleanup and expiry can recycle them. Never register permanent objects.",
    { fixture_id, objects: items({ id, object: { type: "string", pattern: "^#(?:0|[1-9][0-9]{0,9})$" } }, ["id", "object"]) }, ["fixture_id", "objects"]],
  ["inspect_fixture", "inspect", "Inspect live member identity, location, cleanup blockers and selected properties.",
    { fixture_id, include_properties: { type: "array", maxItems: 12, items: text(80) } }, ["fixture_id"]],
  ["list_fixtures", "list", "List active test groups and optionally recent cleanup history.",
    { history: { type: "boolean" } }, []],
  ["extend_fixture", "extend", "Extend a fixture's expiry by a number of minutes, capped at 24 hours from now.",
    { fixture_id, ttl_minutes }, ["fixture_id", "ttl_minutes"]],
  ["untrack_fixture_object", "untrack", "Release one member without recycling it. You assume cleanup responsibility.",
    { fixture_id, member: id }, ["fixture_id", "member"]],
  ["cleanup_fixture", "cleanup", "Recycle eligible members unless preview=true. Review blocked and remaining even on success.",
    { fixture_id, preview: { type: "boolean", default: false } }, ["fixture_id"]]
];

const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const isRef = v => typeof v === "string" && /^#[0-9]+$/.test(v);

function validateValue(value, depth = 0) {
  if (value === null || depth > 12) throw new Error("Fixture values cannot contain null or exceed 12 levels.");
  if (typeof value === "string" && /[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(value)) {
    throw new Error("Use single-line fixture values without control characters.");
  }
  if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
    throw new Error("Invalid fixture number.");
  }
  if (typeof value !== "object") return;
  if (record(value) && Object.keys(value).length === 1) {
    for (const [key, schema] of [["ref", id], ["object", reference]]) {
      if (Object.hasOwn(value, key) && (typeof value[key] !== "string" ||
          !new RegExp(schema.pattern).test(value[key]) || value[key].length > schema.maxLength)) {
        throw new Error("Invalid fixture reference.");
      }
    }
  }
  for (const [key, item] of Object.entries(value)) {
    validateValue(key);
    validateValue(item, depth + 1);
  }
}

function validateArgs(args) {
  const seen = new Set();
  for (const spec of args.objects ?? []) {
    const key = spec.id.toLowerCase();
    if (seen.has(key) || spec.location?.toLowerCase() === key) throw new Error("Duplicate member or self location.");
    seen.add(key);
    for (const [name, value] of Object.entries(spec.properties ?? {})) {
      validateValue(name);
      validateValue(value);
    }
    if (spec.name) validateValue(spec.name);
    for (const alias of spec.aliases ?? []) validateValue(alias);
  }
  for (const name of args.include_properties ?? []) validateValue(name);
  if (args.description) validateValue(args.description);
  if (/^fixture-[0-9]+$/i.test(args.name)) throw new Error("Reserved fixture name.");
}

function checkResult(op, args, data) {
  const invalid = () => { throw new Error("Invalid fixture response."); };
  if (!record(data)) invalid();
  if (typeof data.error === "string" && data.error) return;
  if (Object.hasOwn(data, "error")) invalid();
  if (op === "list") {
    if (!Array.isArray(data.fixtures) || !Array.isArray(data.history)) invalid();
    return;
  }
  if (typeof data.fixture_id !== "string" || !/^fixture-[0-9]+$/.test(data.fixture_id) ||
      (/^fixture-[0-9]+$/i.test(args.fixture_id) && data.fixture_id !== args.fixture_id.toLowerCase())) invalid();
  if (args.objects && (!record(data.objects) || args.objects.some(s =>
    !Object.hasOwn(data.objects, s.id) || !isRef(data.objects[s.id]) || (s.object && data.objects[s.id] !== s.object)))) invalid();
  if ((op === "inspect" || (op === "create" && !args.objects)) && !record(data.members)) invalid();
  if (["create", "extend", "inspect"].includes(op) && !Number.isInteger(data.expires_at)) invalid();
  if (op === "untrack" && (data.untracked !== args.member || !isRef(data.object))) invalid();
  if (op === "cleanup") {
    if (data.preview !== (args.preview ?? false) || !record(data.results) || !Array.isArray(data.blocked) ||
        data.remaining !== data.blocked.length || new Set(data.blocked).size !== data.remaining) invalid();
    const blocked = new Set(data.blocked);
    const success = data.preview ? "would_recycle" : "recycled";
    for (const member of blocked) {
      if (typeof member !== "string" || !Object.hasOwn(data.results, member)) invalid();
    }
    for (const [member, status] of Object.entries(data.results)) {
      if (typeof status !== "string" || !status || (status === "would_recycle" && !data.preview) ||
          (status === "recycled" && data.preview) ||
          blocked.has(member) === (status === success || status === "already_recycled")) invalid();
    }
  }
}

export function createFixtureTools({ config, mooSession, request }) {
  const operations = new Map(definitions.map(([name, op]) => [name, op]));
  const tools = definitions.map(([name, , description, properties, required]) => ({
    name, description, annotations: { readOnlyHint: ["inspect_fixture", "list_fixtures"].includes(name) },
    inputSchema: { type: "object", properties, required, additionalProperties: false }
  }));

  async function call(name, args = {}) {
    validateArgs(args);
    const op = operations.get(name);
    await mooSession.ensureConnectedAndLoggedIn();
    let data;
    try {
      if (request) {
        const reply = await request(mooSession.runCommandUntil.bind(mooSession), name, args);
        data = reply.ok ? reply.result : { error: reply.error?.code || "feature_error", message: reply.error?.message };
      } else {
        data = await taggedCommand(mooSession.runCommandUntil.bind(mooSession), config.searchTimeoutMs,
          "@fixture-json", "MOO-FIXTURE ", { ...args, operation: op });
      }
      checkResult(op, args, data);
    } catch (error) {
      if (error instanceof RangeError && error.message.includes("8192")) throw error;
      throw new Error("Fixture outcome unknown. List or inspect fixtures before retrying.");
    }
    return { isError: Boolean(data.error), content: [{ type: "text", text: JSON.stringify(data) }] };
  }

  return { tools, handles: name => operations.has(name), call };
}
