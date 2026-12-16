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
const sections = ['Facts and preferences', 'Rules', 'Lessons', 'Candidates', 'Archived'] as const;
const section = (e: Entry) => e.state === 'archived' ? 'Archived' : e.state === 'trial' ? 'Candidates' : e.kind === 'rule' ? 'Rules' : e.kind === 'lesson' ? 'Lessons' : 'Facts and preferences';

function parse(input: string): Entry[] {
  if (!input.trim()) return [];
  const s = input.replace(/\r\n/g, '\n').trim();
  if (!s.startsWith('# Pi Grow') || s.split('\n')[0] !== '# Pi Grow') throw Error('无法识别 MEMORY.md，已停止写入');
  const lines = s.split('\n').slice(1);
  const ids = new Set<string>(), rows: Entry[] = [];
  let group: string | undefined;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++];
    if (!line.trim()) continue;
    const heading = line.match(/^## (.+)$/);
    if (heading && sections.includes(heading[1] as typeof sections[number])) {
      group = heading[1];
      continue;
    }
    const id = line.match(group ? /^### ([a-f0-9]{10})$/ : /^## ([a-f0-9]{10})$/)?.[1];
    if (!id || ids.has(id)) throw Error('记录结构错误或重复 ID');
    const m = JSON.parse(lines[i++]?.match(/^<!-- (.*) -->$/)?.[1] || '');
    if (!Array.isArray(m.ok) || !Array.isArray(m.bad) || !['active','trial','archived'].includes(m.state) || !['rule','lesson','memory'].includes(m.kind) || typeof m.date !== 'string')
      throw Error('记录结构错误');
    while (i < lines.length && !lines[i].trim()) i++;
    const body: string[] = [];
    if (group) {
      const text = lines[i++]?.match(/^- (.+)$/)?.[1];
      if (!text) throw Error('缺少记忆正文');
      body.push(text);
    } else {
      // v0.1/v0.2 legacy format: all records are level-two headings.
      while (i < lines.length && !/^## /.test(lines[i])) body.push(lines[i++]);
    }
    const e: Entry = {id,state:m.state,kind:m.kind,ok:m.ok,bad:m.bad,date:m.date,text:clean(body.join(' '))};
    if (group && section(e) !== group) throw Error('记录分类与元数据不一致');
    ids.add(id);
    rows.push(e);
  }
  return rows;
}
export const read = (d: string) => parse(raw(d));
function encode(rows: Entry[]) {
  return '# Pi Grow\n\n' + sections.map(group => {
    const entries = rows.filter(e => section(e) === group);
    return '## ' + group + '\n\n' + entries.map(({id,text,...m}) =>
      '### ' + id + '\n<!-- ' + JSON.stringify(m) + ' -->\n\n- ' + text + '\n\n'
    ).join('');
  }).join('');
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
  const stop = new Set(['a','an','the','to','of','is','it','in','on','for','and','or','with','this','that','please','help','me','can','you','i','we','use','using']);
  const out = new Set((t.match(/[a-z0-9_./-]+/g) || []).filter(w=>w.length>=2 && !stop.has(w)));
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
// One ranking function for recall and explicit search; query evidence beats
// stored popularity. Exact matches and rare terms outrank generic overlaps.
function ranked<T extends Entry>(rows: T[], q: string, auto: boolean) {
  const query = terms(q.slice(0,3000));
  const active = rows.filter(e=>e.state==='active').map(e=>({e,words:terms(e.text)}));
  const df = new Map<string,number>();
  for (const {words} of active) for (const w of query) if(words.has(w)) df.set(w,(df.get(w)??0)+1);
  return active.map(({e,words})=>{
    const matched = [...query].filter(w=>words.has(w));
    const exact = e.id===q.trim();
    const strong = matched.some(w=>w.startsWith('@') || /^[a-z0-9]/.test(w)) || matched.length>=2 || (query.size<=2 && matched.length>0);
    const score = matched.reduce((sum,w)=>sum+(w.startsWith('@')?4:1)*(1+Math.log((active.length+1)/((df.get(w)??0)+1))),0);
    return {e,score,exact,strong};
  }).filter(x=>auto ? (x.strong || x.e.kind==='rule') : (x.exact || x.score>0))
    .sort((a,b)=>Number(b.exact)-Number(a.exact)||b.score-a.score);
}
export function recall(rows: Entry[], q: string, limit = 640) {
  const out: string[] = [], seen = new Set<string>();
  for (const {e} of ranked(rows,q,true)) {
    const normalized = e.text.normalize('NFKC').toLowerCase();
    if (seen.has(normalized)) continue;
    const line = '['+e.id+' '+e.kind+'] '+e.text;
    if (line.length+1>limit || out.length>=4) continue;
    out.push(line); seen.add(normalized); limit-=line.length+1;
  }
  return out.join('\n');
}
export function search<T extends Entry>(rows: T[],query:string,limit=5) {
  if (!query.trim()) throw Error('Query required');
  const n = Number.isFinite(limit)?Math.max(1,Math.min(10,Math.floor(limit))):5;
  return ranked(rows,query,false).slice(0,n).map(x=>x.e);
}
export function searchScoped(project: Entry[], global: Entry[], query: string, limit = 5) {
  return search([...project.map(e=>({...e,scope:'project' as const})),...global.map(e=>({...e,scope:'global' as const}))],query,limit);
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
