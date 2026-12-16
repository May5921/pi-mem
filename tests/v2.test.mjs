import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createMemory } from "../core.ts";

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"pi-mem-v2-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return {dir,mem:createMemory({dir})};
}
test("fresh install, persistence, exact duplicate",t=>{
  const {dir,mem}=fixture(t);
  const a=mem.write({type:"user",summary:"Prefer dark mode",content:"Only at night"});
  assert.equal(a.ok,true);
  const other=createMemory({dir});
  assert.equal(other.read({key:a.key}).ok,true);
  assert.equal(other.write({type:"user",summary:"Prefer dark mode",content:"Only at night"}).key,a.key);
  assert.equal(fs.readdirSync(path.join(dir,"records-v2")).filter(x=>x.endsWith(".md")).length,1);
});
test("similar summaries are not overwritten; correction keeps key",t=>{
  const {mem}=fixture(t);
  const a=mem.write({type:"project",summary:"Project Alpha uses Python"});
  const b=mem.write({type:"project",summary:"Project Alpha uses Rust for CLI"});
  assert.notEqual(a.key,b.key);
  assert.equal(mem.write({type:"project",summary:"Project Alpha uses Python",content:"changed"}).ok,false);
  const c=mem.write({type:"project",summary:"Project Alpha uses Go",replaceKey:a.key});
  assert.equal(c.key,a.key);
  assert.equal(mem.search("Python").hits,0);
  assert.equal(mem.read({key:b.key}).ok,true);
});
test("forget removes summary and detail from every active retrieval path",t=>{
  const {dir,mem}=fixture(t);
  const a=mem.write({type:"reference",summary:"Rare zebra",content:"Secret-free quokka detail"});
  assert.equal(mem.search("quokka").hits,1);
  assert.equal(mem.forget(a.key).ok,true);
  assert.equal(createMemory({dir}).search("quokka").hits,0);
  assert.equal(mem.search("zebra").hits,0);
  assert.equal(mem.read({key:a.key}).ok,false);
  assert.equal(mem.inject("rare zebra").text,null);
  assert.equal(fs.existsSync(path.join(dir,"records-v2",a.key+".md")),false);
});
test("lock contention fails closed and subsequent writes see fresh data",t=>{
  const {dir,mem}=fixture(t);
  mem.ensureMeta();
  const lock=path.join(dir,".v2-write.lock");
  fs.writeFileSync(lock,"");
  assert.equal(mem.write({type:"user",summary:"Blocked"}).ok,false);
  assert.equal(mem.search("Blocked").hits,0);
  fs.unlinkSync(lock);
  assert.equal(createMemory({dir}).write({type:"user",summary:"Fresh entry"}).ok,true);
  assert.equal(mem.search("Fresh").hits,1);
});
test("invalid input, credential patterns and unsafe paths rejected",t=>{
  const {dir,mem}=fixture(t);
  assert.equal(mem.write({type:"bad",summary:"oops"}).ok,false);
  assert.equal(mem.write({type:"user",summary:"api_key: abc123456789"}).ok,false);
  assert.equal(mem.write({type:"reference",summary:"Official site",content:"https://example.com"}).ok,true);
  assert.equal(mem.read({path:"../../etc/passwd"}).ok,false);
  assert.equal(mem.read({path:path.join(dir,".meta.json")}).ok,false);
  assert.equal(mem.forget("../x").ok,false);
});
test("Chinese retrieval, conservative injection and no substring matching",t=>{
  const {mem}=fixture(t);
  mem.write({type:"user",summary:"前端使用黑白灰配色"});
  mem.write({type:"project",summary:"Rust CLI"});
  assert.equal(mem.search("黑白灰").hits,1);
  assert.equal(mem.inject("黑白灰配色").keys.length,1);
  assert.equal(mem.inject("你好").text,null);
  assert.equal(mem.search("trust").hits,0);
});
test("migration imports old summaries once without resurrecting shared Lore",t=>{
  const {dir,mem}=fixture(t);
  fs.writeFileSync(path.join(dir,"MEMORY.md"),"- [项目] old project summary → Lore/项目.md\n");
  fs.mkdirSync(path.join(dir,"Lore"));
  fs.writeFileSync(path.join(dir,"Lore","项目.md"),"forgotten legacy detail");
  assert.equal(mem.search("old project").hits,1);
  const key=Object.keys(mem.ensureMeta().entries)[0];
  assert.equal(mem.search("forgotten legacy detail").hits,0);
  assert.equal(mem.forget(key).ok,true);
  assert.equal(createMemory({dir}).search("old project").hits,0);
  assert.match(fs.readFileSync(path.join(dir,"MEMORY.md"),"utf8"),/old project/);
});
test("MCP initialize, write, search and forget over stdio",t=>{
  const {dir}=fixture(t);
  const server=fileURLToPath(new URL("../mcp/server.ts",import.meta.url));
  const rpc=(messages)=> {
    const child=spawnSync(process.execPath,["--experimental-strip-types",server],{env:{...process.env,PI_MEM_DIR:dir},input:messages.map((m,i)=>JSON.stringify({jsonrpc:"2.0",id:i+1,...m})).join("\n")+"\n",encoding:"utf8",timeout:10000});
    assert.equal(child.status,0,child.stderr);
    return child.stdout.trim().split("\n").map(x=>JSON.parse(x));
  };
  const [init,write,search]=rpc([{method:"initialize",params:{protocolVersion:"2025-06-18"}},{method:"tools/call",params:{name:"memory_write",arguments:{type:"project",summary:"MCP test"}}},{method:"tools/call",params:{name:"memory_search",arguments:{query:"MCP"}}}]);
  assert.equal(init.result.protocolVersion,"2025-06-18");
  assert.equal(write.result.isError,false);
  assert.match(search.result.content[0].text,/MCP test/);
  const key=Object.keys(createMemory({dir}).ensureMeta().entries)[0];
  const [del]=rpc([{method:"tools/call",params:{name:"memory_forget",arguments:{key}}}]);
  assert.equal(del.result.isError,false);
  assert.equal(createMemory({dir}).search("MCP").hits,0);
});
