import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { dirs, read } from '../memory.ts';
test('Pi CLI: clean install, cross-process recall, optional reflection, trust', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-grow-cli-'));
  const agent = join(dir, 'agent'),
    cwd = join(dir, 'repo'),
    pkg = join(dir, 'pi-grow');
  for (const d of [agent, cwd, pkg]) mkdirSync(d);
  for (const f of ['index.ts', 'memory.ts', 'grow.ts', 'package.json']) cpSync(resolve(f), join(pkg, f));
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const data of req) body += data;
    const b = JSON.parse(body);
    calls.push(b);
    const text = body.includes('仅分析以下') ? '部署前核对产物目录' : '已处理';
    const base = {
      id: 'chatcmpl-local',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'stub',
    };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const [delta, finish_reason] of [
      [{ role: 'assistant', content: text }, null],
      [{}, 'stop'],
    ])
      res.write(
        'data: ' +
          JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason }] }) +
          '\n\n',
      );
    res.end('data: [DONE]\n\n');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.PI_CODING_AGENT_DIR = agent;
  const env = {
    HOME: dir,
    PATH: process.env.PATH,
    PI_CODING_AGENT_DIR: agent,
    PI_OFFLINE: '1',
    STUB_KEY: 'local-only',
  };
  writeFileSync(
    join(agent, 'models.json'),
    JSON.stringify({
      providers: {
        growtest: {
          baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
          api: 'openai-completions',
          apiKey: 'STUB_KEY',
          models: [{ id: 'stub', contextWindow: 32000, maxTokens: 1024 }],
        },
      },
    }),
  );
  const cli = async (...args) => {
    const task = promisify(execFile)(resolve('node_modules/.bin/pi'), args, {
      cwd,
      env,
      timeout: 20000,
    });
    task.child.stdin.end();
    const r = await task;
    if (r.stderr) console.log(r.stderr.slice(-500));
  };
  await cli('install', pkg);
  const ask = (s, trust = true) =>
    cli(
      trust ? '--approve' : '--no-approve',
      '--provider',
      'growtest',
      '--model',
      'stub',
      '--no-session',
      '--no-tools',
      '-p',
      s,
    );
  const [d] = dirs(cwd);
  await ask('记住：底部导航使用原生 M3 指示器');
  assert.equal(read(d).length, 1);
  await ask('调整底栏');
  assert.match(JSON.stringify(calls.at(-1)), /原生 M3/);
  await ask('调整底栏', false);
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /原生 M3/);
  assert.equal(calls.length, 3);
  writeFileSync(join(d, 'settings.md'), 'current');
  await ask('不对，部署前请检查目录');
  assert.equal(calls.length, 5);
  assert.ok(read(d).some((e) => e.state === 'trial' && e.text === '部署前核对产物目录'));
});
