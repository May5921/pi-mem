import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { locations, snapshot, save } from '../index.ts';

test('Pi CLI: install, baseline, native context recall, trust and no extra request',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'pi-grow-cli-'));
  const agent=join(dir,'agent'),cwd=join(dir,'repo'),pkg=join(dir,'pi-grow');
  for(const d of [agent,cwd,pkg]) mkdirSync(d);
  for(const f of ['index.ts','package.json']) cpSync(resolve(f),join(pkg,f));
  const calls=[];
  let probeSent=false;
  const server=createServer(async(req,res)=>{
    let body='';for await(const data of req) body+=data;
    const request=JSON.parse(body);
    calls.push(request);
    const base={id:'chatcmpl-local',object:'chat.completion.chunk',created:1,model:'stub'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const probe=body.includes('GROW_SAVE_PROBE')&&!probeSent;
    if(probe) probeSent=true;
    const deltas=probe?[
      [{role:'assistant',tool_calls:[{index:0,id:'call_grow_probe',type:'function',function:{name:'grow_save',arguments:JSON.stringify({revision:snapshot(locations(cwd).project).revision,markdown:'# Memory\n- 底部导航使用原生 M3 指示器\n- Verified CLI tool write'})}}]},null],
      [{},'tool_calls']
    ]:[[{role:'assistant',content:'已处理'},null],[{},'stop']];
    for(const [delta,finish_reason] of deltas)
      res.write('data: '+JSON.stringify({...base,choices:[{index:0,delta,finish_reason}]})+'\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>{server.close();rmSync(dir,{recursive:true,force:true});});
  process.env.PI_CODING_AGENT_DIR=agent;
  const env={HOME:dir,PATH:process.env.PATH,PI_CODING_AGENT_DIR:agent,PI_OFFLINE:'1',STUB_KEY:'local-only'};
  writeFileSync(join(agent,'models.json'),JSON.stringify({providers:{growtest:{baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',api:'openai-completions',apiKey:'STUB_KEY',models:[{id:'stub',contextWindow:32000,maxTokens:1024}]}}}));
  const cli=async(...args)=>{
    const task=promisify(execFile)(resolve('node_modules/.bin/pi'),args,{cwd,env,timeout:20000});
    task.child.stdin.end();
    const r=await task;if(r.stderr) console.log(r.stderr.slice(-500));
  };
  await cli('install',pkg);
  const ask=(s,trust=true)=>cli(trust?'--approve':'--no-approve','--provider','growtest','--model','stub','--no-session','--no-tools','-p',s);
  const file=locations(cwd).project;
  await ask('调整底栏');
  assert.doesNotMatch(JSON.stringify(calls.at(-1)),/原生 M3/);
  save(file,snapshot(file).revision,'# Memory\n- 底部导航使用原生 M3 指示器');
  await ask('调整底栏');
  assert.match(JSON.stringify(calls.at(-1)),/原生 M3/);
  await ask('调整底栏',false);
  assert.doesNotMatch(JSON.stringify(calls.at(-1)),/原生 M3/);
  assert.equal(calls.length,3);
  await cli('--approve','--provider','growtest','--model','stub','--no-session','-p','GROW_SAVE_PROBE');
  assert.ok(probeSent);
  assert.match(snapshot(file).text,/Verified CLI tool write/);
  assert.equal(calls.length,5);
  assert.ok(calls[3].tools.some(t=>t.function?.name==='grow_save'));
  assert.ok(calls[4].messages.some(m=>m.role==='tool'));
  await ask('新会话检查记忆');
  assert.match(JSON.stringify(calls.at(-1)),/Verified CLI tool write/);
  const session=join(dir,'persistent.jsonl');
  const persistent=(prompt)=>cli('--approve','--provider','growtest','--model','stub','--session',session,'--no-tools','-p',prompt);
  await persistent('first turn');
  const old=snapshot(file);
  save(file,old.revision,'# Memory\n- Updated unique grow memory');
  await persistent('second turn');
  const latest=JSON.stringify(calls.at(-1).messages);
  assert.match(latest,/Updated unique grow memory/);
  assert.doesNotMatch(latest,/Verified CLI tool write/);
  assert.match(latest,/first turn/);

});
