import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import grow,{locations,snapshot,save,LIMIT} from '../index.ts';
const root=mkdtempSync(join(tmpdir(),'grow-lite-'));
process.env.PI_CODING_AGENT_DIR=root;
test.after(()=>rmSync(root,{recursive:true,force:true}));
function setup(){
  const cwd=mkdtempSync(join(root,'project-')),hooks={},tools={};
  const ctx={cwd,isProjectTrusted:()=>true,hasUI:true,ui:{notify(){}}};
  grow({on:(n,f)=>hooks[n]=f,registerTool:t=>tools[t.name]=t,registerCommand:(n,c)=>hooks[n]=c.handler});
  const start=prompt=>hooks.before_agent_start({messageType:'user',prompt,systemPrompt:'BASE'},ctx);
  const update=(p)=>tools.grow_save.execute('test',p,undefined,undefined,ctx);
  return {cwd,ctx,hooks,tools,start,update,files:locations(cwd)};
}
test('one memory per scope and git-root isolation',()=>{
  const a=setup(),b=setup();
  mkdirSync(join(a.cwd,'.git'));mkdirSync(join(a.cwd,'sub'));
  assert.deepEqual(locations(a.cwd),locations(join(a.cwd,'sub')));
  assert.notEqual(a.files.project,b.files.project);
  assert.equal(a.files.global,b.files.global);
  assert.deepEqual(Object.keys(a.tools),['grow_save']);
});
test('complete Markdown, compact injection, baseline without memory',async()=>{
  const a=setup(),b=setup();
  const first=a.start('Build CLI');
  assert.equal(JSON.parse(first.message.content).memories[0].text,'# Memory\n');
  const r=await a.update({revision:snapshot(a.files.project).revision,markdown:'# Memory\n- Build CLI with Rust'});
  assert.equal(r.details.ok,true);
  const enriched=a.start('Build CLI');
  assert.match(enriched.systemPrompt,/verified|verification/);
  assert.match(enriched.message.content,/Build CLI with Rust/);
  assert.doesNotMatch(b.start('Build CLI').message.content,/Build CLI with Rust/);
  assert.equal(readFileSync(a.files.project,'utf8'),'# Memory\n- Build CLI with Rust\n');
});
test('conflicting writes rejected without loss, revision can be retried',()=>{
  const a=setup(),r=snapshot(a.files.project).revision;
  const saved=save(a.files.project,r,'# Memory\n- A');
  assert.throws(()=>save(a.files.project,r,'# Memory\n- B'),/Memory changed/);
  assert.match(snapshot(a.files.project).text,/- A/);
  save(a.files.project,saved.revision,'# Memory\n- A\n- B');
  assert.match(snapshot(a.files.project).text,/- B/);
});
test('lock contention, capacity, secrets and malformed documents',()=>{
  const a=setup(),r=snapshot(a.files.project).revision;
  for(const text of ['# Memory\n'+ 'a'.repeat(LIMIT),'# Memory\napi_key=secret123','not markdown']){
    assert.throws(()=>save(a.files.project,r,text));
    assert.equal(existsSync(a.files.project),false);
  }
  mkdirSync(dirname(a.files.project),{recursive:true});
  writeFileSync(join(dirname(a.files.project),'.lock'),'other',{flag:'wx'});
  assert.throws(()=>save(a.files.project,r,'# Memory\n- A'),/Memory busy/);
  assert.equal(existsSync(a.files.project),false);
});
test('trust, pause and global consent',async()=>{
  const a=setup();
  const p={scope:'global',revision:snapshot(a.files.global).revision,markdown:'# Memory\n- Shared preference'};
  a.start('ordinary task');
  assert.equal((await a.update(p)).details.ok,false);
  a.start('全局记住：Shared preference');
  assert.equal((await a.update(p)).details.ok,true);
  assert.match(setup().start('new session').message.content,/Shared preference/);
  a.ctx.isProjectTrusted=()=>false;
  assert.equal(a.start('x'),undefined);
  assert.equal((await a.update({revision:snapshot(a.files.project).revision,markdown:'# Memory\n- A'})).details.ok,false);
  a.ctx.isProjectTrusted=()=>true;
  await a.hooks.grow('pause',a.ctx);
  assert.equal(a.start('x'),undefined);
  await a.hooks.grow('resume',a.ctx);
  assert.ok(a.start('x'));
  a.hooks.agent_settled();
  assert.equal((await a.update({...p,revision:snapshot(a.files.global).revision})).details.ok,false);
});
test('forgetting removes old text from future context without hidden backups',async()=>{
  const a=setup();
  const r=save(a.files.project,snapshot(a.files.project).revision,'# Memory\n- Obsolete value');
  save(a.files.project,r.revision,'# Memory\n- Current value');
  assert.doesNotMatch(a.start('test').message.content,/Obsolete value/);
  assert.equal(existsSync(join(dirname(a.files.project),'previous.md')),false);
});
test('no automatic writes, no secondary model, legacy data untouched',()=>{
  const a=setup();
  const old=join(root,'grow','global','MEMORY.md');
  mkdirSync(dirname(old),{recursive:true});writeFileSync(old,'old records');
  a.ctx.modelRegistry={complete(){throw Error('unexpected model call')}};
  a.start('不对，刚刚只是临时操作');a.hooks.agent_settled();
  assert.equal(existsSync(a.files.project),false);
  assert.equal(readFileSync(old,'utf8'),'old records');
  assert.equal(a.hooks.tool_result,undefined);
});
test('oversized or corrupted manually edited memory is not injected',()=>{
  const a=setup();mkdirSync(dirname(a.files.project),{recursive:true});
  writeFileSync(a.files.project,'# Memory\n'+ 'x'.repeat(LIMIT));
  const payload=JSON.parse(a.start('test').message.content);
  assert.equal(payload.memories[0].unavailable,true);
  assert.equal(payload.memories[0].text,undefined);
});
