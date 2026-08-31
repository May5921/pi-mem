// pi-mem core：框架无关的记忆引擎（纯 Node + markdown，零依赖）
// 三大不变量：可追溯性(source) / 价值信号(injected/adopted) / 更新不变式(自动 replace)
// 隐私边界 + 写锁。任何宿主（pi 扩展 / MCP / CLI）只需实现自己的适配层。
//
// 用法：
//   const mem = createMemory({ dir });   // dir 默认 ~/.pi/agent/memory
//   mem.inject(prompt) → { text|null, keys }
//   mem.confirm(prompt); mem.capture(prompt); mem.write({...}); mem.search(q) ...

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createHash } from "node:crypto";

export const DEFAULT_MEMORY_DIR = path.join(
  os.homedir(),
  ".pi",
  "agent",
  "memory",
);

export const TYPE_MAP: Record<string, string> = {
  user: "身份",
  feedback: "反馈",
  project: "项目",
  reference: "参考",
  experience: "踩坑",
};
export const VALID_TYPES = [
  "user",
  "feedback",
  "project",
  "reference",
  "experience",
] as const;
export const VIA_VALUES = ["auto", "model", "owner", "legacy"] as const;

export interface MemEntry {
  key: string;
  line: string;
  type: string;
  file?: string;
  created: string;
  lastUsed: string;
  injected: number;
  adopted: number;
  keep: boolean;
  status: "active" | "dormant";
  source: { via: (typeof VIA_VALUES)[number]; ts: string };
}
export interface WriteParams {
  type: string;
  summary: string;
  content?: string;
  via?: "model" | "owner";
  replaceKey?: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
function daysSince(dateStr: string): number {
  const d = Date.parse(dateStr);
  if (isNaN(d)) return 0;
  return Math.floor((Date.now() - d) / 86400000);
}

export class Memory {
  private dir: string;
  private indexFile: string;
  private metaFile: string;
  private loreDir: string;
  private recoveryDir: string;
  private lockFile: string;
  private metaCache: {
    entries: Record<string, MemEntry>;
    updated: string;
  } | null = null;
  private lastInjected: { key: string; injectedAt: number; prompt: string }[] =
    [];
  private processedPromptHashes = new Set<string>();

  constructor(opts?: { dir?: string }) {
    this.dir = opts?.dir ?? DEFAULT_MEMORY_DIR;
    this.indexFile = path.join(this.dir, "MEMORY.md");
    this.metaFile = path.join(this.dir, ".meta.json");
    this.loreDir = path.join(this.dir, "Lore");
    this.recoveryDir = path.join(this.dir, "recovery");
    this.lockFile = path.join(this.dir, ".write.lock");
  }

  // ---------- 文件与锁 ----------
  private safeJsonRead<T>(file: string, fallback: T): T {
    try {
      return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
    } catch {
      return fallback;
    }
  }
  private safeWrite(file: string, content: string) {
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, content, "utf-8");
    fs.renameSync(tmp, file);
  }
  private withLock<T>(fn: () => T): T {
    let fd: number | undefined;
    try {
      fd = fs.openSync(this.lockFile, "wx");
    } catch {
      return fn();
    }
    try {
      return fn();
    } finally {
      if (fd !== undefined) {
        fs.closeSync(fd);
        try {
          fs.unlinkSync(this.lockFile);
        } catch {}
      }
    }
  }
  private readIndexLines(): string[] {
    try {
      let inComment = false;
      return fs
        .readFileSync(this.indexFile, "utf-8")
        .split(/\r?\n/)
        .filter((l) => {
          const t = l.trim();
          if (inComment) {
            if (t.startsWith("-->")) inComment = false;
            return false;
          }
          if (t.startsWith("<!--")) {
            if (!t.includes("-->")) inComment = true;
            return false;
          }
          return t && !t.startsWith("#");
        });
    } catch {
      return [];
    }
  }
  private loadMeta() {
    if (this.metaCache) return this.metaCache;
    this.metaCache = this.safeJsonRead(this.metaFile, {
      entries: {},
      updated: today(),
    });
    return this.metaCache;
  }
  private saveMeta() {
    if (this.metaCache)
      this.safeWrite(this.metaFile, JSON.stringify(this.metaCache, null, 1));
  }

  // ---------- 元数据对齐（含 v1.0→v1.1 迁移） ----------
  ensureMeta() {
    const meta = this.loadMeta();
    let changed = false;
    for (const line of this.readIndexLines()) {
      const key = this.entryKey(line);
      const t = this.parseType(line);
      const e = meta.entries[key];
      if (e) {
        if ("useCount" in e && typeof (e as any).useCount === "number") {
          e.injected = (e as any).useCount;
          (e as any).useCount = undefined;
          changed = true;
        }
        if (typeof e.injected !== "number" || isNaN(e.injected)) {
          e.injected = 0;
          changed = true;
        }
        if (typeof e.adopted !== "number" || isNaN(e.adopted)) {
          e.adopted = 0;
          changed = true;
        }
        if (!e.source) {
          e.source = { via: "legacy", ts: e.created };
          changed = true;
        }
        if (e.type !== t) {
          e.type = t;
          changed = true;
        }
        if (t === "user" && !e.keep) {
          e.keep = true;
          changed = true;
        }
      } else {
        meta.entries[key] = {
          key,
          line,
          type: t,
          file: this.parseFile(line),
          created: today(),
          lastUsed: today(),
          injected: 0,
          adopted: 0,
          keep: t === "user",
          status: "active",
          source: { via: "legacy", ts: today() },
        };
        changed = true;
      }
    }
    const keys = new Set(this.readIndexLines().map((l) => this.entryKey(l)));
    for (const k of Object.keys(meta.entries)) {
      if (!keys.has(k)) {
        delete meta.entries[k];
        changed = true;
      }
    }
    meta.updated = today();
    if (changed) this.saveMeta();
    return meta;
  }
  private entryKey(line: string): string {
    return createHash("sha1").update(line.trim()).digest("hex").slice(0, 10);
  }
  private parseType(line: string): string {
    const m = line.match(/^-?\s*\[([^\]]+)\]/);
    if (!m) return "reference";
    const t = m[1].trim().split(/\s+/)[0];
    const rev: Record<string, string> = {
      身份: "user",
      反馈: "feedback",
      项目: "project",
      参考: "reference",
      踩坑: "experience",
    };
    return rev[t] ?? (VALID_TYPES.includes(t as never) ? t : "reference");
  }
  private parseFile(line: string): string | undefined {
    const m = line.match(/→\s*(\S+)/);
    return m ? m[1] : undefined;
  }

  // ---------- 检索：中文 2+3-gram BM25 + ASCII ----------
  private gramsN(text: string, n: number): string[] {
    const zh = text.replace(/[^\u4e00-\u9fa5]/g, "");
    const grams: string[] = [];
    for (let i = 0; i + n <= zh.length; i++) grams.push(zh.slice(i, i + n));
    return grams;
  }
  private zhBigrams(text: string): string[] {
    return this.gramsN(text, 2);
  }
  private zhTrigrams(text: string): string[] {
    return this.gramsN(text, 3);
  }
  private asciiTokens(text: string): string[] {
    return text.match(/[A-Za-z0-9_\-.]{3,}/g) ?? [];
  }
  private toText(content: string | unknown[]): string {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content
        .map((c: any) =>
          c && typeof c === "object" && "text" in c ? String(c.text) : "",
        )
        .join(" ");
    }
    return String(content ?? "");
  }
  private score(
    doc: string,
    q2: string[],
    q3: string[],
    qTokens: string[],
    N: number,
    df2: Map<string, number>,
    df3: Map<string, number>,
    avgLen: number,
  ): number {
    const k1 = 1.5,
      b = 0.75;
    const tf2 = new Map<string, number>();
    for (const g of this.zhBigrams(doc)) tf2.set(g, (tf2.get(g) ?? 0) + 1);
    const tf3 = new Map<string, number>();
    for (const g of this.zhTrigrams(doc)) tf3.set(g, (tf3.get(g) ?? 0) + 1);
    const len = doc.length || 1;
    let s = 0;
    for (const g of new Set(q2)) {
      const tf = tf2.get(g) ?? 0;
      if (!tf) continue;
      const d = df2.get(g) ?? 0;
      const idf = Math.log(1 + (N - d + 0.5) / (d + 0.5));
      s += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (len / avgLen))));
    }
    for (const g of new Set(q3)) {
      const tf = tf3.get(g) ?? 0;
      if (!tf) continue;
      const d = df3.get(g) ?? 0;
      const idf = Math.log(1 + (N - d + 0.5) / (d + 0.5));
      s +=
        1.5 *
        idf *
        ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (len / avgLen))));
    }
    const lower = doc.toLowerCase();
    for (const t of new Set(qTokens)) {
      if (lower.includes(t.toLowerCase())) s += 2.0;
    }
    return s;
  }
  private corpusStats(docs: string[]): {
    N: number;
    avgLen: number;
    df2: Map<string, number>;
    df3: Map<string, number>;
  } {
    const df2 = new Map<string, number>();
    const df3 = new Map<string, number>();
    let total = 0;
    for (const d of docs) {
      total += d.length;
      for (const g of new Set(this.zhBigrams(d)))
        df2.set(g, (df2.get(g) ?? 0) + 1);
      for (const g of new Set(this.zhTrigrams(d)))
        df3.set(g, (df3.get(g) ?? 0) + 1);
    }
    return { N: docs.length, avgLen: total / (docs.length || 1), df2, df3 };
  }
  private rankByText(
    query: string,
    docs: { text: string; key: string; extra?: string }[],
    limit: number,
  ): { text: string; key: string; extra?: string }[] {
    const q2 = this.zhBigrams(query);
    const q3 = this.zhTrigrams(query);
    const qTokens = this.asciiTokens(query);
    if (!q2.length && !qTokens.length) return [];
    const { N, avgLen, df2, df3 } = this.corpusStats(docs.map((d) => d.text));
    return docs
      .map((d) => ({
        d,
        s: this.score(d.text, q2, q3, qTokens, N, df2, df3, avgLen),
      }))
      .filter((x) => x.s > 0.5)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((x) => x.d);
  }

  // ---------- 注入（情境探测） ----------
  inject(prompt: string): { text: string | null; keys: string[] } {
    const docs = this.readIndexLines().map((l) => ({
      text: l,
      key: this.entryKey(l),
    }));
    const hits = this.rankByText(prompt, docs, 3);
    if (!hits.length) return { text: null, keys: [] };
    const meta = this.ensureMeta();
    const now = today();
    const lines: string[] = [];
    const keys: string[] = [];
    for (const h of hits) {
      const e = meta.entries[h.key];
      if (e) {
        e.injected += 1;
        e.lastUsed = now;
        const viaTag =
          e.source?.via === "legacy" ? "[旧]" : `[${e.source?.via ?? "?"}]`;
        const raw = h.text.trim().replace(/^-\s*/, "");
        lines.push(`- ${raw} ${viaTag} 记于 ${e.created}`);
      } else {
        lines.push(`- ${h.text.trim()}`);
      }
      keys.push(h.key);
    }
    this.saveMeta();
    this.lastInjected = hits.map((h) => ({
      key: h.key,
      injectedAt: Date.now(),
      prompt,
    }));
    return {
      text: [
        "【记忆提示 · pi-mem 自动注入】⚠️ 内容可能过时，仅供参考，以当前会话实际信息为准：",
        ...lines,
        "来源/细节用 memory_read <路径> 或 memory_search <关键词> 查。",
      ].join("\n"),
      keys,
    };
  }

  // ---------- 捕获：强信号规则（带隐私过滤） ----------
  capture(prompt: string): string | null {
    if (!this.CAPTURE_RE.test(prompt)) return null;
    const m = prompt.match(/(?:记住|记一下|以后(?:都|再|别)?)\s*[:：]?\s*(.+)/);
    if (!m || m[1].length < 4) return null;
    const content = m[1].trim().replace(/[。！？!?]+$/, "");
    if (this.SENSITIVE_RE.test(content)) return null;
    const hash = createHash("sha1")
      .update(prompt.trim())
      .digest("hex")
      .slice(0, 12);
    if (this.processedPromptHashes.has(hash)) return null;
    this.processedPromptHashes.add(hash);
    if (this.readIndexLines().some((l) => l.includes(content.slice(0, 12))))
      return null;
    return content;
  }
  append(content: string, via: (typeof VIA_VALUES)[number] = "auto"): string {
    const type = "feedback";
    const file = path.join(this.loreDir, `${TYPE_MAP[type]}.md`);
    const line = `- [${TYPE_MAP[type]}] ${content} → Lore/${TYPE_MAP[type]}.md`;
    this.withLock(() => {
      const idx = this.readIndexLines();
      idx.push(line);
      this.safeWrite(this.indexFile, idx.join("\n") + "\n");
      let lore = "";
      try {
        lore = fs.readFileSync(file, "utf-8");
      } catch {}
      lore += `\n- ${content}（${today()} via:${via}）`;
      this.safeWrite(file, lore);
    });
    this.ensureMeta();
    return line;
  }
  private CAPTURE_RE =
    /(记住|记一下|以后(都|别|再)?|always|never|别忘了|写进(记忆|笔记))/i;
  private CONFIRM_RE =
    /(对的|找到了|就是这个|可以|知道了|没错|正是|对上了|ok|记起来)/i;
  private SENSITIVE_RE =
    /(sk-[A-Za-z0-9]{8,}|https?:\/\/\S+|www\.\S+|password|口令|密码|密钥|token|api\s*[-_]?key|账号[:：]?\s*\S{2,}|临时[:：]?\s*\S{2,})/i;

  // ---------- 使用确认记账 ----------
  confirm(prompt: string): void {
    if (!this.lastInjected.length) return;
    if (!this.CONFIRM_RE.test(prompt)) return;
    const meta = this.ensureMeta();
    const now = today();
    for (const inj of this.lastInjected) {
      const e = meta.entries[inj.key];
      if (!e) continue;
      if (e.lastUsed !== now) {
        e.adopted += 1;
        e.lastUsed = now;
      }
    }
    this.saveMeta();
    this.lastInjected = [];
  }

  // ---------- 老化 ----------
  prune(): string {
    const meta = this.ensureMeta();
    const now = today();
    const dormant: MemEntry[] = [];
    const stale: MemEntry[] = [];
    for (const e of Object.values(meta.entries)) {
      if (e.keep) continue;
      const idle = daysSince(e.lastUsed);
      if (e.status === "active") {
        const window = e.adopted > 0 ? 120 : 90;
        if (idle > window) {
          e.status = "dormant";
          dormant.push(e);
        }
      } else if (e.status === "dormant" && idle > 180) {
        stale.push(e);
      }
    }
    meta.updated = now;
    this.saveMeta();
    const report: string[] = [];
    if (dormant.length)
      report.push(
        `[pi-mem] 新休眠 ${dormant.length} 条（长期零活动）：` +
          dormant.map((d) => d.line.slice(0, 50)).join(" | "),
      );
    if (stale.length)
      report.push(
        `[pi-mem] 待归档 ${stale.length} 条（休眠超 180 天），可用 memory_prune 查看：` +
          stale.map((d) => d.line.slice(0, 50)).join(" | "),
      );
    return report.join("\n") || "[pi-mem] 老化扫描完成：无变化。";
  }

  // ---------- 目录扫描 ----------
  private listLoreDocs(): { file: string; text: string }[] {
    const out: { file: string; text: string }[] = [];
    if (!fs.existsSync(this.loreDir)) return out;
    const walk = (dir: string) => {
      for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, name.name);
        if (name.isDirectory()) walk(p);
        else if (name.name.endsWith(".md")) {
          try {
            out.push({
              file: path.relative(this.dir, p).replace(/\\/g, "/"),
              text: fs.readFileSync(p, "utf-8"),
            });
          } catch {}
        }
      }
    };
    walk(this.loreDir);
    return out;
  }
  private chunkByHeadings(text: string): { text: string }[] {
    const lines = text.split(/\r?\n/);
    const chunks: { text: string }[] = [];
    let cur: string[] = [];
    const MAX = 800;
    for (let i = 0; i < lines.length; i++) {
      const isHeading = /^#{1,3}\s/.test(lines[i]);
      if ((isHeading || cur.join("\n").length >= MAX) && cur.length > 0) {
        chunks.push({ text: cur.join("\n") });
        cur = [];
      }
      cur.push(lines[i]);
    }
    if (cur.length) chunks.push({ text: cur.join("\n") });
    return chunks;
  }
  private archiveOld(fileRel: string, oldLine: string) {
    try {
      const file = path.join(this.dir, fileRel);
      if (!fs.existsSync(file)) return;
      let lore = fs.readFileSync(file, "utf-8");
      lore += `\n<!-- 历史 ${today()}：replace 前旧版 -->\n- 旧条: ${oldLine.trim()}`;
      this.safeWrite(file, lore);
    } catch {}
  }

  // ---------- 对外工具操作 ----------
  write(params: WriteParams): {
    ok: boolean;
    text: string;
    line?: string;
    replaced?: boolean;
    replacedKey?: string;
  } {
    const type = params.type as string;
    const summary = (params.summary as string).trim();
    const via = params.via ?? "model";
    if (!summary) return { ok: false, text: "summary 不能为空" };
    const content = params.content ?? summary;
    const newLine = `- [${TYPE_MAP[type]}] ${summary} → Lore/${TYPE_MAP[type]}.md`;
    const meta = this.ensureMeta();
    const fileRel = `Lore/${TYPE_MAP[type]}.md`;

    let replacedKey: string | undefined;
    let replacedLine: string | undefined;
    const idx = this.readIndexLines();

    if (params.replaceKey) {
      const old = idx.find((l) => this.entryKey(l) === params.replaceKey);
      if (old) {
        replacedKey = params.replaceKey;
        replacedLine = old.trim();
        this.archiveOld(fileRel, old);
      } else {
        return { ok: false, text: `replaceKey 未找到：${params.replaceKey}` };
      }
    }
    if (!replacedKey) {
      const conflict = idx.find(
        (l) => l !== newLine && l.includes(summary.slice(0, 12)),
      );
      if (conflict) {
        replacedKey = this.entryKey(conflict);
        replacedLine = conflict.trim();
        this.archiveOld(fileRel, conflict);
      }
    }

    let newIdx: string[];
    if (replacedKey) {
      newIdx = idx.filter((l) => this.entryKey(l) !== replacedKey);
    } else {
      const key = this.entryKey(newLine);
      if (idx.some((l) => this.entryKey(l) === key)) {
        return { ok: true, text: "完全相同的条目已存在。", replaced: false };
      }
      newIdx = [...idx];
    }
    newIdx.push(newLine);
    this.withLock(() =>
      this.safeWrite(this.indexFile, newIdx.join("\n") + "\n"),
    );

    const file = path.join(this.loreDir, `${TYPE_MAP[type]}.md`);
    let lore = "";
    try {
      lore = fs.readFileSync(file, "utf-8");
    } catch {}
    lore += `\n- ${content.trim()}（${today()} via:${via}${replacedKey ? " · replace 旧版)" : ")"}`;
    this.safeWrite(file, lore);

    if (replacedKey) {
      delete meta.entries[replacedKey];
      this.saveMeta();
    }
    this.ensureMeta();
    return {
      ok: true,
      text: replacedKey
        ? `已替换旧条目 ${replacedKey}（旧版已归档至 ${fileRel} 历史节）：\n旧: ${replacedLine}\n新: ${newLine}`
        : `已写入：${newLine}`,
      line: newLine,
      replaced: !!replacedKey,
      replacedKey,
    };
  }

  search(
    query: string,
    limit = 5,
  ): { ok: boolean; text: string; hits: number } {
    const q = (query ?? "").trim();
    const n = Math.min(Math.max(limit, 1), 10);
    if (!q) return { ok: false, text: "query 不能为空", hits: 0 };
    const indexDocs = this.readIndexLines().map((l) => ({
      text: l,
      key: this.entryKey(l),
      extra: "MEMORY.md",
    }));
    const loreChunks: { text: string; key: string; extra: string }[] = [];
    for (const d of this.listLoreDocs())
      for (const c of this.chunkByHeadings(d.text))
        loreChunks.push({ text: c.text, key: d.file, extra: d.file });
    const hits = this.rankByText(q, [...indexDocs, ...loreChunks], n);
    if (!hits.length) return { ok: true, text: "无命中。", hits: 0 };
    const out = hits
      .map(
        (h) =>
          `- [${h.extra ?? "MEMORY.md"}] ${h.text.trim().replace(/^-\s*/, "").slice(0, 160).replace(/\n/g, " ")}`,
      )
      .join("\n");
    return {
      ok: true,
      text: `命中 ${hits.length} 条：\n${out}`,
      hits: hits.length,
    };
  }

  read(params: { path?: string; key?: string }): {
    ok: boolean;
    text: string;
    file?: string;
  } {
    const p = params.path ?? "";
    const k = params.key ?? "";
    if (k) {
      const meta = this.ensureMeta();
      const e = meta.entries[k];
      if (e?.file) {
        const full = path.join(this.dir, e.file);
        try {
          return {
            ok: true,
            text: fs.readFileSync(full, "utf-8"),
            file: e.file,
          };
        } catch {
          return { ok: false, text: `文件不存在：${e.file}` };
        }
      }
      return {
        ok: true,
        text: `索引行原文：\n${e?.line ?? "未找到"}\n（via:${e?.source?.via ?? "?"} · 记于 ${e?.created ?? "?"}）`,
      };
    }
    if (!p) return { ok: false, text: "需提供 path 或 key" };
    const full = path.join(this.dir, p);
    if (!fs.existsSync(full)) return { ok: false, text: `文件不存在：${p}` };
    return { ok: true, text: fs.readFileSync(full, "utf-8"), file: p };
  }

  status(): { ok: boolean; text: string } {
    const meta = this.ensureMeta();
    const entries = Object.values(meta.entries);
    const active = entries.filter((e) => e.status === "active").length;
    const dormant = entries.filter((e) => e.status === "dormant").length;
    const keep = entries.filter((e) => e.keep).length;
    const byVia = new Map<string, number>();
    for (const e of entries) {
      const v = e.source?.via ?? "?";
      byVia.set(v, (byVia.get(v) ?? 0) + 1);
    }
    const lines = [
      `索引行数: ${this.readIndexLines().length}（上限建议 100 行）`,
      `记忆条目: ${entries.length}（active ${active} / dormant ${dormant} / keep ${keep}）`,
      `injected 总数: ${entries.reduce((a, e) => a + e.injected, 0)} / adopted 总数: ${entries.reduce((a, e) => a + e.adopted, 0)}`,
      `来源分布: ${[...byVia.entries()].map(([v, n]) => `${v}:${n}`).join(" / ")}`,
    ];
    const stale = entries.filter(
      (e) => e.status === "dormant" && daysSince(e.lastUsed) > 180,
    );
    if (stale.length) {
      lines.push(
        `待归档 ${stale.length} 条：` +
          stale.map((s) => s.line.slice(0, 40)).join(" | "),
      );
    }
    return { ok: true, text: lines.join("\n") };
  }

  forget(key: string): { ok: boolean; text: string } {
    const meta = this.ensureMeta();
    const e = meta.entries[key];
    if (!e) return { ok: false, text: `未找到 key: ${key}` };
    delete meta.entries[key];
    this.saveMeta();
    const idx = this.readIndexLines().filter((l) => this.entryKey(l) !== key);
    try {
      fs.mkdirSync(this.recoveryDir, { recursive: true });
      this.safeWrite(
        path.join(this.recoveryDir, `${key}.md`),
        `${e.line}\n${e.file ?? ""}\n<!-- via:${e.source?.via ?? "?"} created:${e.created} -->`,
      );
    } catch (err) {
      return { ok: false, text: `备份失败，已中止删除：${String(err)}` };
    }
    this.withLock(() => this.safeWrite(this.indexFile, idx.join("\n") + "\n"));
    return { ok: true, text: `已删除（备份于 recovery/${key}.md）：${e.line}` };
  }
}

export function createMemory(opts?: { dir?: string }): Memory {
  return new Memory(opts);
}
