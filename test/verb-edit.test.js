import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadToolRegistry } from "../src/tool-registry.js";

const history = ['"VMS NOTE Keep this";', '"VMS VERSION 2.14";', '"Last modified by First (#4) on Monday";'];
const original = ["return 1;", ...history];
const body = ["return 2;"];
const note = "Change return value";
const target = "#1:sample";
const create_args = ["this", "none", "this"];
const notePrompt = "[Type a brief, single line note about what you did or `@abort' to abort the command.]";
const prompt = "Now programming Example (#1):sample(1).\r\n[Type lines of input; use `.' (single period) on a separate line to end or `@abort' to abort the command.]";
const saved = [...body, '"VMS NOTE Change return value #2 01/01/26  9:45";', history[0],
  '"VMS VERSION 2.15";', '"Last modified by Test (#2) on Tuesday";'];
const metadata = { args: create_args, name: "sample", permissions: "rxd", owner: "#2" };

async function fixture(t, lab = false) {
  const commands = [];
  const replies = [];
  const session = {
    async runDialog(work) {
      return work(async (cmd, match) => {
        const output = replies.shift();
        if (output instanceof Error) throw output;
        const request = lab && cmd.startsWith("@mcp ") ? JSON.parse(cmd.slice(5)) : null;
        commands.push(request ? request.op : cmd);
        if (output === undefined) throw Error("Unexpected exchange " + cmd);
        const line = typeof output === "string" ? output : request ?
          "MOO-MCP " + JSON.stringify({ id: request.id, ok: true, result: output }) : JSON.stringify(output);
        const text = "broadcast\r\n" + line;
        assert.equal(match(text).done, false);
        assert.equal(match(text + "\r\nextra").consumedChars, text.length + 2);
        return text;
      });
    }
  };
  const configPath = fileURLToPath(new URL("../config/" + (lab ? "toaststunt-llm-lab" : "sindome") + ".tools.json", import.meta.url));
  const registry = await loadToolRegistry({ configPath, context: { config: { username: "Test" }, mooSession: session } });
  const call = async (name, args) => {
    const result = await registry.callTool({ params: { name, arguments: { target, ...args } } });
    return { ...JSON.parse(result.content[0].text), failed: result.isError };
  };
  const read = (lines = original, row = metadata) => {
    const obj = { name: "Example", object: "#1", owner: "#2" };
    const meta = { verb_index: 1, names: [row.name], args: row.args, owner: row.owner, perms: row.permissions };
    replies.push(lab ? { object: obj, verbs: lines ? [meta] : [] } :
      { ...obj, verbs: lines ? { 1: row } : {} });
    if (lines) replies.push({ ...meta, owner: lab ? row.owner : { object: row.owner }, defined_on: obj, query_object: obj,
      source: { code_lines: lines, line_count: lines.length } });
  };
  t.after(() => assert.deepEqual(replies, []));
  return { read, replies, commands, prepare: args => call("prepare_verb_edit", args),
    save: (revision, args) => call("save_verb_edit", { revision, note, body, ...args }) };
}

test("native direct save sends the full captured history, waits for the note and verifies fresh source", async t => {
  const f = await fixture(t);
  f.read();
  const ready = await f.prepare();
  assert.equal(ready.status, "ready");
  assert.deepEqual(ready.before.footer, history);
  f.read();
  f.replies.push(prompt, notePrompt, "0 errors.\nVerb programmed.");
  f.read(saved);
  const result = await f.save(ready.before.revision);
  assert.equal(result.status, "saved");
  assert.equal(result.failed, false);
  assert.deepEqual(result.diff, { start_line: 1, removed: ["return 1;"], added: body });
  const inspect = ["@verbs-json #1", "@verb-data #1:sample"];
  assert.deepEqual(f.commands, [...inspect, ...inspect, "@program #1:sample",
    [...body, ...history].map(x => "." + x).join("\n") + "\n.", note, ...inspect]);
  assert.notEqual(result.after.revision, ready.before.revision);
});

test("preview, no-op and stale saves never open the editor", async t => {
  const f = await fixture(t);
  f.read();
  const preview = await f.prepare({ body });
  assert.equal(preview.status, "preview");
  assert.deepEqual(preview.diff.added, body);
  f.read();
  assert.equal((await f.save(preview.before.revision, { body: ["return 1;"] })).status, "unchanged");
  f.read(saved);
  assert.equal((await f.save(preview.before.revision)).status, "conflict");
  f.read(original, { ...metadata, owner: "#5" });
  assert.equal((await f.save(preview.before.revision)).status, "conflict");
  assert.equal(f.commands.length, 8);
});

test("reject control input, fake annotations, missing arguments and mode changes before writing", async t => {
  const f = await fixture(t);
  for (const args of [{ target: "#1:a\nlook" }, { body: ["x\n."] }, { body: [' "VMS VERSION 7";'] },
    { note: "@abort" }, { note: "x\rlook" }, { create_args: ["this", "none", "this rxd"] }, { owner: "#5" },
    { revision: undefined }, { note: undefined }, { body: [] }]) {
    assert.equal((await f.save("sha256:" + "a".repeat(64), args)).failed, true);
  }
  assert.deepEqual(f.commands, []);
  f.read(null);
  const prep = await f.prepare({ create_args });
  f.read();
  f.replies.pop();
  assert.equal((await f.save(prep.before.revision, { create_args })).failed, true);
  assert.ok(!f.commands.some(x => x.startsWith("@verb ")));
});

test("refuse malformed history, inherited and ambiguous targets", async t => {
  const f = await fixture(t);
  for (const bad of [body, [...original, history.at(-1)], [history[1], ...original]]) {
    f.read(bad);
    assert.equal((await f.prepare()).failed, true);
  }
  f.read(null);
  assert.equal((await f.prepare()).failed, true);
  f.replies.push({ name: "Example", object: "#1", owner: "#2",
    verbs: { 1: metadata, 2: { ...metadata, name: "sam*ple" } } });
  assert.equal((await f.prepare()).failed, true);
});

test("a failed first compile returns a recoverable stub without deleting it", async t => {
  const f = await fixture(t);
  f.read(null);
  const prep = await f.prepare({ create_args });
  f.read(null);
  f.replies.push("Verb 'sample' (1) added to Example (#1).");
  f.read([]);
  f.replies.push(prompt, notePrompt, "Line 1: syntax error\n1 error(s).\nVerb not programmed.");
  f.read([]);
  const result = await f.save(prep.before.revision, { create_args });
  assert.equal(result.status, "created_stub");
  assert.equal(result.after.revision, result.stub.revision);
  assert.deepEqual(result.after.body, []);
  assert.ok(result.diagnostics.includes("Line 1: syntax error"));
  assert.ok(f.commands.includes("@verb #1:sample this none this"));
});

test("unexpected header never gets source and uncertain writes never replay", async t => {
  const f = await fixture(t);
  f.read();
  const prep = await f.prepare();
  f.read();
  f.replies.push(prompt.replace("sample", "other"));
  assert.equal((await f.save(prep.before.revision)).status, "rejected");
  assert.equal(f.commands.at(-1), "@program #1:sample");
  f.read();
  f.replies.push(prompt, new Error("disconnected"));
  assert.equal((await f.save(prep.before.revision)).status, "unknown");
  assert.ok(!f.commands.includes(note));
});

test("verify new note, prior history, version, editor and body, and surface export warnings", async t => {
  const f = await fixture(t);
  f.read();
  const prep = await f.prepare();
  for (const index of [0, 1, 2, 3, 4]) {
    f.read();
    f.replies.push(prompt, notePrompt, "Verb programmed.");
    const edited = saved.slice();
    edited[index] = edited[index].replace(/2;|Change|Keep|2\.15|Test/, "3");
    f.read(edited);
    assert.equal((await f.save(prep.before.revision)).status, "saved_unverified");
  }
  f.read();
  f.replies.push(prompt, notePrompt, "Warning: disk export failed.\nVerb programmed.");
  f.read(saved);
  assert.equal((await f.save(prep.before.revision)).status, "saved_warning");
});

test("stock Lab uses local @mcp reads and quotes editor escapes without sending a note command", async t => {
  const f = await fixture(t, true);
  f.read([]);
  const prep = await f.prepare();
  f.read([]);
  f.replies.push("Now programming Example:sample(1).\n[Type lines of input; `?' for help; end with `.', `@abort' or `@edit'.]",
    "Permission denied\nVerb not programmed.");
  f.read([]);
  const res = await f.save(prep.before.revision, { body: ["?", ".", "@abort", "@edit", "#$#"] });
  assert.equal(res.status, "rejected");
  assert.equal(res.vms, false);
  assert.deepEqual(f.commands.slice(-4), ["@program #1:sample", ".?\n..\n.@abort\n.@edit\n.#$#\n.", "verbs-json", "verb-data"]);
});

test("late VMS failure during readback never reports a clean save", async t => {
  const f = await fixture(t);
  f.read();
  const prep = await f.prepare();
  f.read();
  f.replies.push(prompt, notePrompt, "0 errors.\nVerb programmed.");
  f.read(saved);
  f.replies[5] = "[VMS2] Auto Check-In Failed\r\n" + JSON.stringify(f.replies[5]);
  const result = await f.save(prep.before.revision);
  assert.equal(result.status, "saved_warning");
  assert.ok(result.diagnostics.includes("[VMS2] Auto Check-In Failed"));
});

test("Lab quota rejection stops after @verb", async t => {
  const f = await fixture(t, true);
  f.read(null);
  const prep = await f.prepare({ create_args });
  f.read(null);
  f.replies.push("Verb addition not permitted because quota exceeded.");
  const result = await f.save(prep.before.revision, { create_args });
  assert.equal(result.status, "rejected");
  assert.match(result.error, /quota/);
  assert.deepEqual(f.commands, ["verbs-json", "verbs-json", "@verb #1:sample this none this"]);
});

test("warnings before the VMS note prompt survive the second editor exchange", async t => {
  const f = await fixture(t);
  f.read();
  const prep = await f.prepare();
  f.read();
  f.replies.push(prompt, "Warning: compiler advisory.\n" + notePrompt, "Verb programmed.");
  f.read(saved);
  const result = await f.save(prep.before.revision);
  assert.equal(result.status, "saved_warning");
  assert.ok(result.diagnostics.includes("Warning: compiler advisory."));
});

test("a trailing wildcard prevents creation under a matching spelling", async t => {
  for (const lab of [false, true]) {
    const f = await fixture(t, lab);
    f.read(original, { ...metadata, name: "sam*" });
    f.replies.pop();
    const prep = await f.prepare({ create_args });
    assert.equal(prep.status, "rejected");
    assert.match(prep.error, /already exists/);
  }
});
