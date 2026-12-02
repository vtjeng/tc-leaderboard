import { test } from "node:test";
import assert from "node:assert/strict";
import { tick } from "./core.mjs";
const now=1800000000000;
test("changed source dispatches once; restart waits for correlated run",async()=>{
 const s={}; let dispatches=0;
 const api=async(p,t,o)=> {if(o){dispatches++;return null;}return {workflow_runs:[]};};
 await tick(s,async()=>{}, "token",api,async()=>"v1",now);
 assert.equal(dispatches,1); assert.equal(s.processed,undefined);
 await tick(s,async()=>{}, "token",api,async()=>"v2",now+300000);
 assert.equal(dispatches,1);
});
test("success acknowledges dispatched version and catches changes during run",async()=>{
 const s={pending:{id:"a",version:"v1",created:now}};
 const api=async(p,t,o)=>o?null:{workflow_runs:[{display_title:"Source watch a",status:"completed",conclusion:"success"}]};
 await tick(s,async()=>{},"token",api,async()=>"v2",now);
 assert.equal(s.processed,"v1");assert.equal(s.pending.version,"v2");
});
test("failure backs off and never acknowledges source",async()=>{
 const s={pending:{id:"a",version:"v1",created:now}};
 const api=async()=>({workflow_runs:[{display_title:"Source watch a",status:"completed",conclusion:"failure"}]});
 assert.equal(await tick(s,async()=>{},"token",api,async()=>{throw Error("should not read");},now),"backoff");
 assert.equal(s.processed,undefined);assert.equal(s.pending,null);
});
test("unchanged data does not dispatch",async()=>{
 assert.equal(await tick({processed:"v1"},async()=>{},"token",async()=>{throw Error("dispatch");},async()=>"v1",now),"unchanged");
});
test("ambiguous failed dispatch retains correlation for restart",async()=>{
 const s={};await assert.rejects(tick(s,async()=>{},"token",async()=>{throw Error("timeout");},async()=>"v1",now));
 assert.ok(s.pending.id);assert.equal(s.processed,undefined);
});
test("missing credential never dispatches",async()=>{
 await assert.rejects(tick({},async()=>{},"",async()=>{},async()=>"v1",now),/Missing/);
});

test("source reads authenticate all watched paths", async () => {
 const original = globalThis.fetch;
 const calls = [];
 globalThis.fetch = async (url, options) => {
   calls.push({url, authorization: options.headers.Authorization});
   return Response.json([{sha: "source-commit"}]);
 };
 try {
   const { fingerprint } = await import("./core.mjs");
   assert.equal(await fingerprint("test-token"), "source-commit:source-commit:source-commit");
   assert.equal(calls.length, 3);
   assert.ok(calls.every(c => c.authorization === "Bearer test-token"));
 } finally { globalThis.fetch = original; }
});
