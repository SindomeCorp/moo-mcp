import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadToolRegistry } from "../src/tool-registry.js";

async function client(profile, reply) {
  const portable = ["toaststunt-llm-lab", "combined"].includes(profile);
  const commands = [];
  const mooSession = {
    async ensureConnectedAndLoggedIn() {},
    async runCommandUntil(line, complete) {
      commands.push(line);
      assert.doesNotMatch(line, /[^\x20-\x7e]/);
      const prefix = portable ? "MOO-MCP " : "MOO-FIXTURE ";
      const [command, payload] = line.split(/ (.*)/s);
      assert.equal(command, portable ? "@mcp" : "@fixture-json");
      const { id, ...request } = JSON.parse(payload);
      assert.ok(id);
      const data = reply(request);
      if (!data) return;
      const packet = portable ? (data.ok === false ? data : {ok:true, result:data}) : data;
      const noise = prefix + 'broken\n' + prefix + '{"id":"wrong"}\n';
      const frame = noise + prefix + JSON.stringify({id,...packet});
      assert.equal(complete(frame).done, false);
      assert.deepEqual(complete(frame+"\r\nlater\n"), {done:true, consumedChars:frame.length+2});
    }
  };
  const logger = { child() { return this; }, info() {}, error() {} };
  const configPath = fileURLToPath(new URL("../config/"+profile+".tools.json",import.meta.url));
  const registry = await loadToolRegistry({configPath,context:{mooSession,logger,config:{}}});
  return {commands, async call(name,args) {
    const result = await registry.callTool({params:{name,arguments:args}});
    return [result.isError,JSON.parse(result.content[0].text)];
  }};
}

const key = {fixture_id:"fixture-3"};
const objects = [{id:"item",parent:"$thing",name:"café",properties:{key:[false,1,{ref:"room"},{object:"$thing"}]}}];
const report = {...key,remaining:1,blocked:["item"],results:{item:"foreign_contents"},preview:true};
const cases = [
  ["create_fixture","create",{name:"test"}, {...key,members:{},expires_at:12}],
  ["add_fixture_objects","add",{...key,objects},{...key,objects:{item:"#33"}}],
  ["register_fixture_objects","register",{...key,objects:[{id:"item",object:"#33"}]},{...key,objects:{item:"#33"}}],
  ["inspect_fixture","inspect",{...key,include_properties:["key"]},{...key,members:{},expires_at:12}],
  ["list_fixtures","list",{}, {fixtures:[],history:[]}],
  ["extend_fixture","extend",{...key,ttl_minutes:3},{...key,expires_at:44}],
  ["untrack_fixture_object","untrack",{...key,member:"item"},{...key,object:"#33",untracked:"item"}],
  ["cleanup_fixture","cleanup",{...key,preview:true},report],
  ["cleanup_fixture","cleanup",key,{...report,preview:false}]
];

for (const profile of ["sindome","sindome-compat","toaststunt-llm-lab","combined"]) {
  test(profile+" routes all fixture operations once and correlates replies", async () => {
    const queue = cases.slice();
    const {call,commands} = await client(profile, request => {
      const [op,operation,params,data] = queue.shift();
      assert.deepEqual(request,profile.startsWith("sindome") ? {operation,...params} : {op,params});
      return data;
    });
    for (const [name,,args,data] of cases) assert.deepEqual(await call(name,args),[false,data]);
    assert.equal(commands.length,cases.length);
  });

  test(profile+" rejects invalid arguments before sending", async () => {
    const {call,commands} = await client(profile,()=>null);
    const bad = [
      ["cleanup_fixture",{}],["cleanup_fixture",{...key,preview:1}],
      ["extend_fixture",{...key,ttl_minutes:0}],["extend_fixture",{...key,ttl_minutes:1441}],
      ["register_fixture_objects",{...key,objects:[{id:"item",object:"$thing"}]}],
      ["inspect_fixture",{...key,include_properties:Array(13).fill("name")}],
      ["list_fixtures",{operation:"cleanup"}],["create_fixture",{name:"fixture-4"}],
      ["add_fixture_objects",{...key,objects:[...objects,...objects]}],
      ...[null,["bad\nvalue"],{ref:1},{object:"bad"},"x".repeat(8192)].map(value =>
        ["create_fixture",{name:"trial",objects:[{id:"a",parent:"$thing",properties:{key:value}}]}])
    ];
    for (const [name,args] of bad) assert.equal((await call(name,args))[0],true,name);
    assert.deepEqual(commands,[]);
  });

  test(profile+" preserves rollback details and never retries uncertain writes", async () => {
    const error = {...key,error:"E_INVARG",message:"Bad property",rollback:report};
    const responses = [error,{},null,{...report,preview:false},{...report,fixture_id:"fixture-4"}];
    const {call,commands} = await client(profile,()=>responses.shift());
    assert.deepEqual(await call("add_fixture_objects",{...key,objects}),[true,error]);
    for(let i=0;i<4;i++) {
      const [failed,data] = await call("cleanup_fixture",{...key,preview:true});
      assert.ok(failed);
      assert.match(data.error,/unknown/i);
    }
    assert.equal(commands.length,5);
  });
}

test("portable permission failures retain the feature error",async()=>{
  const {call} = await client("combined",()=>({ok:false,error:{code:"E_PERM",message:"Disabled"}}));
  assert.deepEqual(await call("list_fixtures",{}),[true,{error:"E_PERM",message:"Disabled"}]);
});

test("inconsistent cleanup receipts never claim successful recycling", async () => {
  for (const reply of [
    { ...report, remaining: 0 }, { ...report, blocked: [], remaining: 0 },
    { ...report, blocked: ["other"] }, { ...report, results: { item: "would_recycle" } },
    { ...report, results: { item: "recycled" }, blocked: [], remaining: 0 }
  ]) {
    const { call, commands } = await client("sindome", () => reply);
    const [failed, data] = await call("cleanup_fixture", { ...key, preview: true });
    assert.equal(failed, true);
    assert.match(data.error, /unknown/);
    assert.equal(commands.length, 1);
  }
});
