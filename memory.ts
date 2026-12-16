import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  realpathSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';

export type Entry = {
  id: string;
  state: 'trial' | 'active' | 'archived';
  kind: 'rule' | 'lesson' | 'memory';
  ok: string[];
  bad: string[];
  date: string;
  text: string;
};
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export function dirs(cwd: string) {
  let root = realpathSync(cwd);
  for (let p = root; ; p = dirname(p)) {
    if (existsSync(join(p, '.git'))) {
      root = p;
      break;
    }
    if (p === dirname(p)) break;
  }
  const home = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'), 'grow');
  return [join(home, 'projects', hash(root).slice(0, 24)), join(home, 'global')];
}
export function clean(s: string) {
  if (
    /(sk-[\w-]{10,}|gh[pousr]_\w{10,}|github_pat_|AKIA[A-Z0-9]{16}|bearer\s+\S+|-----BEGIN .*PRIVATE KEY|(?:api[_-]?key|token|password|secret|密码|密钥)\s*[:=：]\s*\S+)/i.test(
      s,
    )
  )
    throw Error('可能包含凭据，已跳过');
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t || t.length > 600 || t.includes('<!--')) throw Error('内容为空、过长或含保留标记');
  return t;
}
const file = (d: string) => join(d, 'MEMORY.md');
function raw(d: string) {
  return existsSync(file(d)) ? readFileSync(file(d), 'utf8') : '';
}
function parse(s: string): Entry[] {
  if (!s) return [];
  const [head, ...parts] = s.trim().split(/^## /m);
  if (head.trim() !== '# Pi Grow') throw Error('无法识别 MEMORY.md，已停止写入');
  const ids = new Set<string>();
  return parts.map((p) => {
    const [id, meta, ...body] = p.trim().split('\n');
    const m = JSON.parse(meta.match(/^<!-- (.*) -->$/)?.[1] || '');
    if (
      !/^[a-f0-9]{10}$/.test(id) ||
      !Array.isArray(m.ok) ||
      !Array.isArray(m.bad) ||
      !['active', 'trial', 'archived'].includes(m.state) ||
      !['rule', 'lesson', 'memory'].includes(m.kind)
    )
      throw Error('记录结构错误');
    if (ids.has(id)) throw Error('重复 ID');
    ids.add(id);
    return { ...m, id, text: clean(body.join(' ')) };
  });
}
export const read = (d: string) => parse(raw(d));
function encode(rows: Entry[]) {
  return (
    '# Pi Grow\n\n' +
    rows
      .map(
        ({ id, text, ...m }) =>
          '## ' + id + '\n<!-- ' + JSON.stringify(m) + ' -->\n\n' + text + '\n\n',
      )
      .join('')
  );
}
function atomic(path: string, s: string) {
  const tmp = path + '.' + randomUUID();
  try {
    writeFileSync(tmp, s, { mode: 0o600, flag: 'wx' });
    renameSync(tmp, path);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}
export function change(d: string, fn: ((a: Entry[]) => void) | 'undo', purge = false) {
  mkdirSync(d, { recursive: true, mode: 0o700 });
  const lock = join(d, '.lock'),
    back = join(d, 'previous.md');
  // Writers never steal a stale lock. Retry brief overlaps across Pi processes.
  for (let i = 0; ; i++) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i >= 25) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try {
    const before = raw(d);
    if (fn === 'undo') {
      if (!existsSync(back)) throw Error('没有可撤销的更新');
      const [h, ...lines] = readFileSync(back, 'utf8').split('\n');
      if (h !== '<!-- ' + hash(before) + ' -->') throw Error('文件已被改动，拒绝覆盖');
      atomic(file(d), lines.join('\n'));
      unlinkSync(back);
      return;
    }
    const a = parse(before);
    fn(a);
    const next = encode(a);
    if (next === before && !purge) return;
    parse(next);
    if (raw(d) !== before) throw Error('文件已被修改，请重试');
    if (purge) {
      if (existsSync(back)) unlinkSync(back);
    } else atomic(back, '<!-- ' + hash(next) + ' -->\n' + before);
    atomic(file(d), next);
  } finally {
    unlinkSync(lock);
  }
}
export function add(a: Entry[], s: string, kind: Entry['kind'] = 'lesson') {
  const text = clean(s);
  if (kind === 'memory' && a.some(x => x.kind === 'lesson' && x.text.normalize('NFKC').toLowerCase() === text.normalize('NFKC').toLowerCase())) throw Error('This text is a lesson; use the evidence review process');
  const old = a.find((x) => x.kind === kind && x.text.normalize('NFKC').toLowerCase() === text.normalize('NFKC').toLowerCase());
  if (old) {
    if (old.state === 'archived') throw Error('已归档，请先 restore ' + old.id);
    if (kind === 'rule') {
      old.state = 'active';
      old.kind = kind;
    }
    return old;
  }
  const e: Entry = {
    id: randomUUID().replaceAll('-', '').slice(0, 10),
    text,
    kind,
    state: kind === 'lesson' ? 'trial' : 'active',
    date: new Date().toISOString().slice(0, 10),
    ok: [],
    bad: [],
  };
  a.push(e);
  return e;
}
export function rate(e: Entry, positive: boolean, proof: string) {
  if (e.kind !== 'lesson') throw Error('Only lessons accept evidence');
  const key = hash(clean(proof)).slice(0, 16);
  if ([...e.ok, ...e.bad].includes(key)) return;
  if (e.state === 'archived') throw Error('请先 restore');
  (positive ? e.ok : e.bad).push(key);
  if (e.bad.length >= 2) e.state = 'archived';
  else if (e.ok.length >= 2) e.state = 'active';
}
function terms(q: string) {
  const t = q.toLowerCase().normalize('NFKC');
  const out = new Set(t.match(/[a-z0-9_./-]+/g) || []);
  for (const m of t.match(/[\p{Script=Han}]+/gu) || []) {
    for (let i = 0; i < m.length - 1; i++) out.add(m.slice(i, i + 2));
  }
  for (const [k, re] of Object.entries({
    navbar: /底栏|底部导航|底部栏|navigation bar|navbar/,
    build: /构建|编译|build|compile/,
    deploy: /部署|上线|deploy/,
    oom: /内存不足|内存耗尽|out of memory|oom/,
  }))
    if (re.test(t)) out.add('@' + k);
  return out;
}
export function recall(rows: Entry[], q: string, limit = 640) {
  const query = terms(q.slice(0, 3000));
  const ranked = rows
    .filter((e) => e.state === 'active')
    .map((e) => {
      const words = terms(e.text);
      let score = 0;
      for (const w of query) if (words.has(w)) score += w.startsWith('@') ? 4 : 1;
      return { e, score };
    })
    .filter((x) => x.score > 0 || x.e.kind === 'rule')
    .sort(
      (a, b) =>
        b.score - a.score || b.e.ok.length - b.e.bad.length - (a.e.ok.length - a.e.bad.length),
    );
  const out: string[] = [];
  for (const { e } of ranked) {
    const line = '[' + e.id + ' ' + e.state + '] ' + e.text;
    if (line.length + 1 > limit || out.length >= 4) continue;
    out.push(line);
    limit -= line.length + 1;
  }
  return out.join('\n');
}

/** Search only active data; trial lessons are accessible through /grow review. */
export function search(rows: Entry[], query: string, limit = 5) {
  if (!query.trim()) throw Error('Query required');
  const q = terms(query.slice(0, 3000));
  const n = Number.isFinite(limit) ? Math.max(1, Math.min(10, Math.floor(limit))) : 5;
  return rows.filter(e => e.state === 'active')
    .map(e => { const words = terms(e.text); return { e, score: [...q].reduce((sum,w) => sum + (words.has(w) ? (w.startsWith('@') ? 4 : 1) : 0), 0) }; })
    .filter(x => x.score > 0 || x.e.id === query.trim())
    .sort((a,b) => Number(b.e.id === query.trim()) - Number(a.e.id === query.trim()) || b.score - a.score)
    .slice(0,n).map(x => x.e);
}

/** Stable-ID correction; no similarity-based deletion or implicit rule escalation. */
export function replaceMemory(rows: Entry[], id: string, value: string) {
  const e = rows.find(x => x.id === id && x.kind === 'memory' && x.state === 'active');
  if (!e) throw Error('Active ordinary memory not found');
  const text = clean(value);
  if (rows.some(x => x.id !== id && (x.kind === 'memory' || x.kind === 'lesson') && x.text.normalize('NFKC').toLowerCase() === text.normalize('NFKC').toLowerCase()))
    throw Error('Duplicate memory; review existing record first');
  e.text = text;
  e.date = new Date().toISOString().slice(0,10);
  return e;
}
