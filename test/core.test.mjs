import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import grow from '../index.ts';
import { add, read, change, dirs, rate, recall, clean, searchScoped } from '../memory.ts';
const root = mkdtempSync(join(tmpdir(), 'grow-unit-'));
process.env.PI_CODING_AGENT_DIR = root;
test.after(() => rmSync(root, { recursive: true, force: true }));
function setup() {
  const cwd = mkdtempSync(join(root, 'proj-'));
  const h = {}, tools = {},
    notices = [];
  const ctx = { cwd, isProjectTrusted: () => true, ui: { notify: (s) => notices.push(s) } };
  grow({ on: (n, f) => (h[n] = f), registerCommand: (n, c) => (h[n] = c.handler), registerTool: t => (tools[t.name] = t) });
  const start = (prompt) => h.before_agent_start({ messageType: 'user', prompt }, ctx);
  const end = async (aborted = false, stopReason = 'stop') => {
    h.agent_end({
      messages: [{ role: 'assistant', stopReason, content: [{ type: 'text', text: '构建成功' }] }],
    });
    await h.agent_settled({ aborted }, ctx);
  };
  return {
    cwd,
    d: dirs(cwd)[0],
    h,
    ctx,
    tool: (name, params) => tools[name].execute('test', params, undefined, undefined, ctx),
    start,
    end,
    cmd: async (s) => {
      await h.grow(s, ctx);
      return notices.at(-1);
    },
  };
}
test('repo root shared by nested directories', () => {
  const { cwd } = setup();
  mkdirSync(join(cwd, '.git'));
  mkdirSync(join(cwd, 'src'));
  assert.deepEqual(dirs(cwd), dirs(join(cwd, 'src')));
});
test('Chinese and English aliases rank matching evidence above noise', () => {
  const rows = [];
  for (const s of [
    '登录页禁用绿色',
    '优先核对部署路径',
    '导航不要过深',
    '使用测试环境',
    '底部导航必须采用 M3',
  ])
    add(rows, s).state = 'active';
  for (const q of ['帮我改一下底部导航', '把底栏换成系统样式', 'Navigation Bar', 'Shell M3'])
    assert.match(recall(rows, q), /必须采用/);
  assert.equal(recall(rows, '无关任务'), '');
  assert.ok(recall(rows, '底栏', 10).length <= 10);
});
test('same memory deduplicates and repeated proof cannot promote', () => {
  const a = [];
  const e = add(a, 'Build');
  add(a, 'build');
  assert.equal(a.length, 1);
  rate(e, true, 'run1');
  rate(e, true, 'run1');
  assert.equal(e.state, 'trial');
  rate(e, true, 'run2');
  assert.equal(e.state, 'active');
  rate(e, false, 'run3');
  rate(e, false, 'run4');
  assert.equal(recall(a, 'build'), '');
});
test('undo rejects manual edits', () => {
  const { d } = setup();
  change(d, (a) => add(a, 'original'));
  writeFileSync(join(d, 'MEMORY.md'), 'manually edited');
  assert.throws(() => change(d, 'undo'));
  assert.throws(() => change(d, (a) => add(a, 'new')));
});
test('concurrent lock blocks lost updates', () => {
  const { d } = setup();
  change(d, (a) => {
    add(a, 'outer');
    assert.throws(() => change(d, (b) => add(b, 'inner')));
  });
  assert.equal(read(d)[0].text, 'outer');
});
test('credentials and reserved syntax blocked', () => {
  for (const s of ['api_key=1234', 'Bearer abc', '<!-- marker -->', '密码：1234'])
    assert.throws(() => clean(s));
});
test('untrusted, paused and custom triggers never write', async () => {
  const { d, h, ctx, cmd, start, end } = setup();
  ctx.isProjectTrusted = () => false;
  start('记住：foo');
  await end();
  ctx.isProjectTrusted = () => true;
  await cmd('pause');
  start('记住：bar');
  await end();
  await cmd('resume');
  h.before_agent_start({ messageType: 'custom' }, ctx);
  await end();
  assert.deepEqual(read(d), []);
});
test('aborts and failed final responses cannot teach', async () => {
  const { d, start, end } = setup();
  start('记住：abc');
  await end(true);
  start('记住：xyz');
  await end(false, 'error');
  assert.deepEqual(read(d), []);
});
test('candidate isolation, approval, undo and forget', async () => {
  const { cmd, d, start, end, tool } = setup();
  start('不对，底部导航要用 M3');
  await tool('grow_learn',{text:'底部导航使用 M3'});
  await end();
  const id = read(d)[0].id;
  assert.equal(start('底栏'), undefined);
  await cmd('approve ' + id);
  assert.match(start('底栏').message.content, /M3/);
  await cmd('undo');
  assert.equal(read(d)[0].state, 'trial');
  await cmd('forget ' + id);
  assert.deepEqual(read(d), []);
  assert.equal(existsSync(join(d, 'previous.md')), false);
});
test('explicit global rules shared, project rules isolated', async () => {
  const a = setup(),
    b = setup();
  await a.cmd('remember Shell private');
  assert.equal(b.start('Shell'), undefined);
  await a.cmd('global remember global style');
  assert.match(b.start('style').message.content, /global style/);
  await a.cmd('global forget ' + read(dirs(a.cwd)[1])[0].id);
});
test('four concurrent Pi writers retain every update', async () => {
  const { d } = setup();
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  await Promise.all(
    [0, 1, 2, 3].map((i) =>
      promisify(execFile)(process.execPath, [
        '--input-type=module',
        '-e',
        "import {add,change} from './memory.ts'; change(process.argv[1],rows=>add(rows,process.argv[2]))",
        d,
        'writer' + i,
      ]),
    ),
  );
  assert.equal(read(d).length, 4);
});
test('unified tools share commands, stable IDs and project scope', async () => {
  const a=setup(), b=setup();
  const result=await a.tool('memory_write',{summary:'Project uses Rust'});
  assert.equal(result.details.ok,true);
  const id=read(a.d)[0].id;
  assert.equal(read(a.d)[0].kind,'memory');
  assert.match(await a.cmd('search Rust'),new RegExp(id));
  assert.equal(JSON.parse((await b.tool('memory_search',{query:'Rust'})).content[0].text).length,0);
  assert.equal((await a.tool('memory_write',{summary:'Project uses Go',replaceKey:id})).details.ok,true);
  assert.equal(read(a.d)[0].id,id);
  assert.equal(JSON.parse((await a.tool('memory_search',{query:'Rust'})).content[0].text).length,0);
  assert.match(a.start('Project uses Go').message.content,/uses Go/);
  assert.equal((await a.tool('memory_forget',{key:id})).details.ok,false);
  a.start('forget memory '+id);
  assert.equal((await a.tool('memory_forget',{key:id})).details.ok,true);
  assert.equal(read(a.d).length,0);
  assert.equal(existsSync(join(a.d,'previous.md')),false);
});
test('ordinary memory cannot bypass lesson evidence and trust', async () => {
  const a=setup();
  assert.equal((await a.tool('grow_learn',{text:'Check build output'})).details.ok,true);
  const lesson=read(a.d)[0];
  assert.equal(lesson.state,'trial');
  assert.equal((await a.tool('memory_write',{summary:'Overwrite',replaceKey:lesson.id})).details.ok,false);
  assert.deepEqual(JSON.parse((await a.tool('memory_search',{query:lesson.id})).content[0].text),[]);
  a.ctx.isProjectTrusted=()=>false;
  assert.equal((await a.tool('memory_write',{summary:'Untrusted'})).details.ok,false);
  a.ctx.isProjectTrusted=()=>true;
  await a.cmd('pause');
  assert.equal((await a.tool('memory_write',{summary:'Paused'})).details.ok,false);
});

test('legacy grouped upgrade preserves keys and metadata; undo remains compatible',()=>{
  const {d}=setup();
  mkdirSync(d,{recursive:true});
  const old='# Pi Grow\n\n## 1234567890\n<!-- {"state":"active","kind":"rule","ok":[],"bad":[],"date":"2026-12-01"} -->\n\nOriginal preference\n';
  writeFileSync(join(d,'MEMORY.md'),old);
  assert.equal(read(d)[0].id,'1234567890');
  change(d,rows=>add(rows,'New durable fact','memory'));
  const raw=readFileSync(join(d,'MEMORY.md'),'utf8');
  assert.match(raw,/## Facts and preferences/);
  assert.match(raw,/## Rules/);
  assert.match(raw,/### 1234567890/);
  assert.equal(read(d).find(e=>e.id==='1234567890').date,'2026-12-01');
  change(d,'undo');
  assert.equal(readFileSync(join(d,'MEMORY.md'),'utf8'),old);
});
test('default no raw correction capture; main model proposes only when useful',async()=>{
  const a=setup();
  a.start('不对，这一次先取消操作');
  await a.end();
  assert.deepEqual(read(a.d),[]);
  a.start('不对，构建前先检查版本');
  await a.tool('grow_learn',{text:'构建前检查依赖版本'});
  await a.end();
  assert.equal(read(a.d).length,1);
  assert.equal(read(a.d)[0].state,'trial');
});
test('retrieval quality fixtures: relevant evidence, no-memory baseline, noise, scope and budget',()=>{
  const project=[],global=[];
  add(project,'Project uses Rust CLI','memory');
  add(project,'Project uses Python for analytics','memory');
  add(project,'底部导航使用原生 M3 指示器','rule');
  add(project,'Never publish unverified artifacts','lesson');
  add(global,'Deploy production using signed release artifacts','memory');
  add(global,'底部导航使用原生 M3 指示器','rule');
  const queries=[
    ['Rust CLI','Project uses Rust CLI'],
    ['Python analytics','Project uses Python for analytics'],
    ['Navigation Bar','底部导航使用原生 M3 指示器'],
    ['signed release artifacts','Deploy production using signed release artifacts'],
  ];
  for(const [q,wanted] of queries){
    const baseline=recall([],q);
    const actual=recall([...project,...global],q);
    assert.equal(baseline.includes(wanted),false);
    assert.ok(actual.includes(wanted),q);
    assert.ok(actual.length<=640);
    assert.equal(actual.includes('Never publish'),false);
  }
  assert.equal(searchScoped(project,global,'signed release artifacts',1)[0].scope,'global');
  assert.equal(recall([...project,...global],'请帮我').split('底部导航使用原生 M3 指示器').length-1,1);
  assert.equal(recall(project.filter(e=>e.kind!=='rule'),'please help me use it'),'');
});

test('minimal extension never invokes secondary model or registers removed interfaces',async()=>{
  const a=setup();
  let calls=0;
  a.ctx.modelRegistry={complete:async()=>{calls++;throw Error('unexpected secondary model call');}};
  assert.equal(a.h.tool_result,undefined);
  a.start('不对，这次先取消');
  await a.end();
  await a.end();
  assert.equal(calls,0);
  assert.deepEqual(read(a.d),[]);
  await a.cmd('learn 构建前检查产物');
  const id=read(a.d)[0].id;
  assert.match(await a.cmd('settings current'),/memory/);
  assert.match(await a.cmd('skill '+id),/memory/);
  assert.equal(read(a.d).length,1);
});
test('exact ID search replaces separate read tool',async()=>{
  const a=setup();
  await a.tool('memory_write',{summary:'Stable project fact'});
  const id=read(a.d)[0].id;
  const hits=JSON.parse((await a.tool('memory_search',{query:id})).content[0].text);
  assert.equal(hits[0].id,id);
  assert.equal(hits[0].text,'Stable project fact');
  await a.cmd('archive '+id);
  assert.deepEqual(JSON.parse((await a.tool('memory_search',{query:id})).content[0].text),[]);
});
