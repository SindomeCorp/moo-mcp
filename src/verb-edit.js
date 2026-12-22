import { createHash } from "node:crypto";

const string = { type: "string" };
const common = {
  target: { ...string, description: "One local verb, e.g. #123:look or $thing:look. Use its full name." },
  create_args: { type: "array", items: string, minItems: 3, maxItems: 3,
    description: "Create only. Supply [direct object, preposition, indirect object] in both calls." },
  body: { type: "array", items: string, minItems: 1, description: "Complete replacement source lines without generated VMS annotations." }
};
function tool(name, description, properties, required, readOnlyHint) {
  return { name, description, annotations: { readOnlyHint },
    inputSchema: { type: "object", additionalProperties: false, properties, required } };
}
const tools = [
  tool("prepare_verb_edit", "Capture live source, metadata and revision. Include body for a read-only diff. Use create_args to check local absence.",
    common, ["target"], true),
  tool("save_verb_edit", "Write via native @program, optionally creating with @verb. Requires prepare_verb_edit revision. Inspect verification and warnings before further edits. Never retry an uncertain write.",
    { ...common, revision: { ...string, pattern: "^sha256:[a-f0-9]{64}$" },
      note: { ...string, description: "One line. Saved by Sindome VMS. Stock Lab returns it in the receipt only." } },
    ["target", "body", "revision", "note"], false)
];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = message => { throw new Error(message); };
const annotation = /^\s*"(?:VMS (?:NOTE|VERSION)|Last modified by|@program)/i;
const safeLine = line => typeof line === "string" && !/[\x00-\x1f\x7f-\x9f\u2028\u2029\ufffd]/u.test(line);
const objectId = /^#\d+$/;
const prepositions = new Set("any none with using at to in inside into on onto upon from over through under underneath beneath behind beside for about is as off".split(" "));
const objArg = /^(this|any|none)$/;
function validate({ target, body, create_args: args, note }) {
  const match = /^(#\d+|\$[a-z_]\w*):(:?[a-z_@][\w!?#-]*)$/i.exec(target);
  if (!match) fail("Use a numbered object or $reference and one verb name.");
  if (args && (!objArg.test(args[0]) || !prepositions.has(args[1]) || !objArg.test(args[2]))) {
    fail("Use this, any or none and one preposition word.");
  }
  if (body && body.some(line => !safeLine(line) || !line.trim() || annotation.test(line))) {
    fail("Provide nonempty source using single lines without VMS annotations or control characters.");
  }
  if (note !== undefined && (!safeLine(note) || !note || note !== note.trim() || /^[@.#?]|["\\]/.test(note))) {
    fail("Use a plain single-line note without surrounding whitespace, editor commands, double quotes or backslashes.");
  }
  return { object: match[1], name: match[2] };
}

// A single replacement range keeps diff memory linear even for large verbs.
function diff(old, body) {
  if (!body) return undefined;
  let start = 0, end = 0;
  while (start < old.length && old[start] === body[start]) start++;
  while (end < Math.min(old.length, body.length) - start && old.at(-1-end) === body.at(-1-end)) end++;
  return { start_line: start + 1, removed: old.slice(start, old.length-end), added: body.slice(start, body.length-end) };
}

function splitSource(lines, lab) {
  const first = lines.findIndex(line => annotation.test(line));
  if (!lines.length || (lab && first === -1)) return { body: lines, footer: [] };
  const footer = lines.slice(first);
  const version = /^"VMS VERSION (\d+(?:\.\d{1,2})?)";$/.exec(footer.at(-2));
  if (lab || first === -1 || footer.length < 3 || !version ||
      !/^"Last modified by .+ on .+";$/.test(footer.at(-1)) ||
      !footer.slice(0,-2).every(line => /^"VMS NOTE .+";$/.test(line))) {
    fail("Missing, conflicting or unexpected VMS annotations. Inspect the full live source.");
  }
  return { body: lines.slice(0, first), footer, version: Number(version[1]) };
}

function verify(before, after, body, note, lab, username) {
  if (!same(before.metadata, after.metadata) || !same(body, after.body)) return false;
  if (lab) return true;
  const count = lines => lines.filter(line => !line.startsWith('"')).length;
  const size = count(before.body);
  const adjustment = size ? Math.floor(Math.abs(count(body)-size) / size * 100 + 1e-6) : 0;
  const expected = before.footer.length ? Math.round(before.version * 100) + 1 + adjustment : 100;
  const prefix = '"VMS NOTE ' + note + ' ';
  const author = /^(#\d+) \d+\/\d+\/\d+ +\d+:\d+";$/.exec(after.footer[0]?.slice(prefix.length));
  return Boolean(author && after.footer[0].startsWith(prefix) &&
    same(before.footer.slice(0,-2), after.footer.slice(1,-2)) &&
    Math.round(after.version * 100) === expected &&
    after.footer.at(-1).toLowerCase().startsWith(('"Last modified by ' + username + ' (' + author[1] + ') on ').toLowerCase()));
}

// Completion must match a whole server line, including the newline. Never
// interpret a partial prompt or an idle timeout as permission to send input.
async function until(exchange, command, matches) {
  const output = await exchange(command, buffer => {
    const lines = buffer.split("\n").slice(0,-1);
    let consumedChars = 0;
    for (const line of lines) {
      consumedChars += line.length + 1;
      if (matches(line.trimEnd())) return { done: true, consumedChars };
    }
    return { done: false };
  });
  return output.split(/\r?\n/);
}

const warning = /^(?:Warning:|Verb programmed, but |\[VMS2\] Auto Check-(?:In|Out) Failed)/i;

async function nativeRead(exchange, command, field, diagnostics) {
  let data;
  const output = await until(exchange, command, line => {
    if (!line.startsWith("{")) return false;
    try { data = JSON.parse(line); } catch { return false; }
    return data && (data.error || data[field] !== undefined);
  });
  diagnostics?.push(...output.filter(line => warning.test(line)));
  if (data.error) fail(data.message || "Native inspection failed.");
  return data;
}

function matchesName(names, name) {
  return names.some(alias => {
    const full = alias.replaceAll("*", "").toLowerCase();
    const star = alias.indexOf("*");
    // A terminal star also accepts spellings longer than the stored prefix.
    if (alias.endsWith("*") && name.startsWith(full)) return true;
    return full === name || (star >= 0 && name.length >= star && full.startsWith(name));
  });
}

async function inspect(exchange, request, { object, name }, createArgs, profile, diagnostics) {
  async function labRead(op, params) {
    const packet = await request(exchange, op, params);
    if (!packet.ok) fail(packet.error?.message || "Lab inspection failed.");
    return packet.result;
  }
  const list = request ? await labRead("verbs-json", { object }) :
    await nativeRead(exchange, "@verbs-json " + object, "verbs", diagnostics);
  const id = request ? list.object.object : list.object;
  const label = request ? list.object.name : list.name;
  if (typeof id !== "string" || !objectId.test(id) || (object.startsWith("#") && object !== id) || !safeLine(label) || !list.verbs || typeof list.verbs !== "object") {
    fail("Object could not be verified.");
  }
  const rows = request ? list.verbs : Object.entries(list.verbs).map(([slot, row]) => ({
    verb_index: Number(slot), names: row.name.split(" "), args: row.args, owner: row.owner, perms: row.permissions
  }));
  if (rows.some(row => !Number.isInteger(row.verb_index) || row.verb_index < 1 ||
      !Array.isArray(row.names) || !row.names.length || !row.names.every(safeLine) ||
      !Array.isArray(row.args) || row.args.length !== 3 || !row.args.every(safeLine) ||
      !objectId.test(row.owner) || !safeLine(row.perms))) fail("Invalid local inventory.");
  const found = rows.filter(row => matchesName(row.names, name.toLowerCase()));
  const target = id + ":" + name;
  let metadata = null, lines = [];
  if (createArgs) {
    if (found.length) fail("Local verb already exists. Prepare an edit without create_args.");
  } else {
    if (found.length !== 1) fail("Expected one local verb. Check aliases, overloads and definer.");
    const row = found[0];
    const data = request ? await labRead("verb-data", { object: id, verb: row.verb_index, mode: "local" }) :
      await nativeRead(exchange, "@verb-data " + target, "source", diagnostics);
    lines = data.source.code_lines;
    if (data.defined_on.object !== id || data.query_object.object !== id ||
        data.verb_index !== row.verb_index ||
        !same(data.names, row.names) || !same(data.args, row.args) || data.perms !== row.perms ||
        (request ? data.owner : data.owner.object) !== row.owner || !objectId.test(row.owner) ||
        !Array.isArray(lines) || data.source.line_count !== lines.length || !lines.every(safeLine)) {
      fail("Source or metadata inconsistent with the local inventory. Inspect again.");
    }
    const { verb_index, args, names, owner, perms } = row;
    metadata = { verb_index, args, names, owner, perms };
  }
  const objectOwner = request ? list.object.owner : list.owner;
  if (!objectId.test(objectOwner)) fail("Missing object owner.");
  const snapshot = { target, label, object_owner: objectOwner, metadata, create_args: createArgs, ...splitSource(lines, !!request) };
  const revision = "sha256:" + createHash("sha256").update(JSON.stringify([profile, snapshot])).digest("hex");
  return { ...snapshot, revision };
}

const notePrompt = "[Type a brief, single line note about what you did or `@abort' to abort the command.]";
const nativePrompt = "[Type lines of input; use `.' (single period) on a separate line to end or `@abort' to abort the command.]";
const labPrompt = /^\[Type lines of input; `\?' for help; end with `\.'(?:,| or) `@abort'(?: or `@edit')?\.\]$/;
const finished = line => ["Verb programmed.", "Verb not programmed.",
  "Verb programmed, but post-save processing did not complete.", ">> Command Aborted <<"].includes(line);

async function createStub(exchange, before, lab, state) {
  state.status = "unknown";
  const [object, ...parts] = before.target.split(":");
  const suffix = ") added to " + before.label + " (" + object + ").";
  const prefix = "Verb '" + parts.join(":") + "' (";
  const denied = /^(?:Permission denied\.?|Verb addition not permitted.*|You need to be a programmer to do this\.|".*" is not a valid preposition.*)$/;
  const added = line => lab ? /^Verb added \(\d+\)\.$/.test(line) :
    line.startsWith(prefix) && line.endsWith(suffix);
  const output = await until(exchange, "@verb " + before.target + " " + before.create_args.join(" "),
    line => added(line) || denied.test(line));
  const last = output.at(-1);
  if (denied.test(last)) {
    state.status = "rejected";
    fail(last);
  }
  state.created = true;
  if (output.some(line => /^Warning:.*already defined/.test(line))) fail("Concurrent creation. Inspect the new slot.");
  return Number(lab ? last.match(/\d+/)[0] : last.slice(prefix.length,-suffix.length));
}

async function program(exchange, before, body, note, lab, state) {
  const { target, metadata, label, footer } = before;
  const object = target.split(":")[0];
  const header = "Now programming " + label + (lab ? "" : " (" + object + ")") +
    ":" + metadata.names.join(" ") + "(" + metadata.verb_index + ").";
  const opening = await until(exchange, "@program " + target, line => line.startsWith("[Type ") || finished(line));
  if (opening.at(-2) !== header || !(lab ? labPrompt.test(opening.at(-1)) : opening.at(-1) === nativePrompt)) {
    fail("Unexpected @program target or input prompt. No source sent.");
  }
  // Both native readers remove one leading period. Protect escapes, editor
  // commands and out-of-band lines. The terminator gets its own line.
  const upload = [...body, ...footer].map(line => "." + line).join("\n");
  state.status = "unknown";
  let output = await until(exchange, upload + "\n.", line => finished(line) || line.startsWith("[Type "));
  if (!lab && output.at(-1) === notePrompt) {
    state.note_sent = true;
    output = output.concat(await until(exchange, note, finished));
  }
  if (!finished(output.at(-1))) fail("Unexpected editor response. Inspect live source before continuing.");
  state.diagnostics = [...opening, ...output].filter(line => warning.test(line) || /^(?:Line \d+|Permission denied|\d+ error|Verb |>> Command)/i.test(line));
  return output.at(-1);
}

export function createVerbEditor({ config, mooSession, request }) {
  const lab = Boolean(request);
  const profile = [lab ? "lab" : "sindome", config.host, config.port, config.username];
  async function call(toolName, args) {
    const save = toolName === "save_verb_edit";
    const { body, revision, note, create_args: createArgs } = args;
    const ref = validate(args);
    const state = { status: "rejected", created: false, vms: !lab };
    try {
      await mooSession.runDialog(async exchange => {
        const read = create => inspect(exchange, request, ref, create, profile, state.diagnostics);
        let before;
        try {
          before = await read(createArgs);
        } catch (error) {
          // No interactive command was issued. Keep the shared login usable
          // after ordinary lookup failures such as an ambiguous name.
          state.error = error.message;
          return;
        }
        state.before = before;
        state.diff = diff(before.body, body);
        if (!save) {
          state.status = body ? "preview" : "ready";
          return;
        }
        if (before.revision !== revision) {
          state.status = "conflict";
          state.error = "Revision changed. Reconcile against the live source.";
          return;
        }
        if (same(body, before.body)) {
          state.status = "unchanged";
          return;
        }
        state.note = note;
        let current = before;
        if (createArgs) {
          const slot = await createStub(exchange, before, lab, state);
          current = await read();
          state.stub = current;
          const meta = current.metadata;
          if (current.target !== before.target || current.object_owner !== before.object_owner || current.label !== before.label ||
              meta.verb_index !== slot || current.body.length || current.footer.length ||
              !same(meta.names, [ref.name]) || !meta.args.every((arg, i) => arg.split("/").includes(createArgs[i]))) {
            fail("New stub did not match the requested definition. Inspect before continuing.");
          }
          state.status = "created_stub";
        }
        const result = await program(exchange, current, body, note, lab, state);
        const success = result.startsWith("Verb programmed");
        if (success) state.status = "saved_unverified";
        const after = await read();
        state.after = after;
        if (!success) {
          if (after.revision === current.revision) state.status = state.created ? "created_stub" : "rejected";
          state.error = result;
          return;
        }
        if (after.target !== current.target || after.object_owner !== current.object_owner || after.label !== current.label ||
            !(lab || state.note_sent) ||
            !verify(current, after, body, note, lab, config.username)) {
          state.error = "Readback differs from expected source, metadata or VMS history. Reconcile before continuing.";
          return;
        }
        state.status = result === "Verb programmed." && !state.diagnostics.some(x => warning.test(x))
          ? "saved" : "saved_warning";
      });
    } catch (error) {
      state.error = error.message;
    }
    return { isError: !["ready", "preview", "saved", "unchanged"].includes(state.status),
      content: [{ type: "text", text: JSON.stringify(state) }] };
  }
  return { tools, handles: name => tools.some(tool => tool.name === name), call };
}
