// pi-mem：pi 适配层（薄壳）——引擎在 ./core.ts（框架无关）
// 职责：把 pi 的钩子/工具/命令映射到 Memory 引擎。

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createMemory, VALID_TYPES } from "./core";

const mem = createMemory();

function toText(content: string | unknown[]): string {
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

export default function (pi: ExtensionAPI) {
  mem.ensureMeta();

  // ---- 读：情境注入 + 捕获 + 确认（每用户提问一次） ----
  pi.on("before_agent_start", async (event) => {
    const prompt = toText(event.prompt as string | unknown[]);
    if (!prompt || prompt.length < 2) return;
    mem.confirm(prompt);
    const captured = mem.capture(prompt);
    if (captured) mem.append(captured, "auto");
    const inj = mem.inject(prompt);
    if (!inj.text) return;
    return {
      message: { customType: "pi-mem", content: inj.text, display: true },
    };
  });

  // ---- 忘：老化扫描（会话真正结束后，一天最多一次） ----
  pi.on("agent_settled", async (_event, ctx) => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const stampFile = path.join(
      process.env.HOME || process.env.USERPROFILE || "",
      ".pi",
      "agent",
      "memory",
      ".last-scan",
    );
    try {
      const last = fs.readFileSync(stampFile, "utf-8").trim();
      if (last === new Date().toISOString().slice(0, 10)) return;
    } catch {}
    fs.writeFileSync(stampFile, new Date().toISOString().slice(0, 10));
    const report = mem.prune();
    if (!report.includes("无变化")) ctx.ui.notify(report, "info");
  });

  // ---- 工具：memory_write ----
  pi.registerTool({
    name: "memory_write",
    label: "记忆写入",
    description:
      "写一条长期记忆。自动检测同主题冲突：已存在相似条目 → replace 旧行（旧内容进 Lore 历史节）；否则追加。via 标记来源：model=模型主动写，owner=主人直接给的关键信息。type：user(身份偏好，永留)/feedback(纠正与方法)/project(进行中工作)/reference(外部位置)/experience(踩坑)。",
    parameters: Type.Object({
      type: Type.Union(VALID_TYPES.map((t) => Type.Literal(t))),
      summary: Type.String({
        description: "一行摘要（≤60 字，进 MEMORY.md 索引）",
      }),
      content: Type.Optional(
        Type.String({ description: "细节正文（追加到 Lore 文件）" }),
      ),
      via: Type.Optional(
        Type.Union([Type.Literal("model"), Type.Literal("owner")]),
      ),
      replaceKey: Type.Optional(
        Type.String({ description: "强制替换指定 hash key 的旧条目（可选）" }),
      ),
    }),
    async execute(_id, params) {
      const r = mem.write({
        type: params.type as string,
        summary: params.summary as string,
        content: params.content as string | undefined,
        via: params.via as "model" | "owner" | undefined,
        replaceKey: params.replaceKey as string | undefined,
      });
      return {
        content: [{ type: "text" as const, text: r.text }],
        details: { ok: r.ok, replaced: r.replaced, replacedKey: r.replacedKey },
      };
    },
  });

  // ---- 工具：memory_search ----
  pi.registerTool({
    name: "memory_search",
    label: "记忆搜索",
    description:
      "本地 BM25 搜索全部记忆（索引行 + Lore 细节），中文语义友好，零网络。返回命中条目与所在文件。",
    parameters: Type.Object({
      query: Type.String({ description: "搜索词（中文/英文/混合均可）" }),
      limit: Type.Optional(Type.Number({ description: "返回条数，默认 5" })),
    }),
    async execute(_id, params) {
      const r = mem.search(
        params.query as string,
        (params.limit as number | undefined) ?? 5,
      );
      return {
        content: [{ type: "text" as const, text: r.text }],
        details: { ok: r.ok, hits: r.hits },
      };
    },
  });

  // ---- 工具：memory_read ----
  pi.registerTool({
    name: "memory_read",
    label: "记忆读取",
    description:
      "读取指定记忆文件全文（路径为 memory/ 下相对路径，如 Lore/project/kaoyan.md），或按索引行 hash key 读取。",
    parameters: Type.Object({
      path: Type.Optional(
        Type.String({ description: "memory/ 下相对文件路径" }),
      ),
      key: Type.Optional(
        Type.String({ description: "索引行 hash key（memory_status 可见）" }),
      ),
    }),
    async execute(_id, params) {
      const r = mem.read({
        path: params.path as string | undefined,
        key: params.key as string | undefined,
      });
      return {
        content: [{ type: "text" as const, text: r.text }],
        details: { ok: r.ok, file: r.file },
      };
    },
  });

  // ---- 工具：memory_status ----
  pi.registerTool({
    name: "memory_status",
    label: "记忆状态",
    description:
      "报告记忆系统状态：索引行数、injected/adopted 计数、来源分布、活跃/休眠/待归档。",
    parameters: Type.Object({}),
    async execute() {
      const r = mem.status();
      return {
        content: [{ type: "text" as const, text: r.text }],
        details: { ok: true },
      };
    },
  });

  // ---- 工具：memory_forget ----
  pi.registerTool({
    name: "memory_forget",
    label: "记忆删除",
    description:
      "删除一条记忆：按索引行 hash key。删除前自动备份到 memory/recovery/，可回滚。",
    parameters: Type.Object({
      key: Type.String({
        description: "索引行 hash key（memory_status 或 memory_search 返回）",
      }),
    }),
    async execute(_id, params) {
      const r = mem.forget((params.key as string) ?? "");
      return {
        content: [{ type: "text" as const, text: r.text }],
        details: { ok: r.ok },
      };
    },
  });

  // ---- 工具：memory_prune ----
  pi.registerTool({
    name: "memory_prune",
    label: "记忆整理",
    description:
      "运行老化扫描并报告休眠/待归档条目。只报告不自动删除；如需删除用 memory_forget。",
    parameters: Type.Object({}),
    async execute() {
      return {
        content: [{ type: "text" as const, text: mem.prune() }],
        details: { ok: true },
      };
    },
  });

  // ---- 命令：/mem ----
  pi.registerCommand("mem", {
    description:
      "记忆管理：/mem status | /mem search <词> | /mem prune | /mem forget <key>",
    handler: async (args: string, ctx) => {
      const [cmd, ...rest] = (args ?? "").trim().split(/\s+/);
      if (cmd === "status") return ctx.ui.notify(mem.status().text, "info");
      if (cmd === "prune") return ctx.ui.notify(mem.prune(), "info");
      if (cmd === "search") {
        const q = rest.join(" ");
        if (!q) return ctx.ui.notify("/mem search <关键词>", "info");
        return ctx.ui.notify(mem.search(q, 5).text, "info");
      }
      if (cmd === "forget") {
        const key = rest[0];
        if (!key) return ctx.ui.notify("/mem forget <key>", "info");
        return ctx.ui.notify(mem.forget(key).text, "info");
      }
      return ctx.ui.notify(
        "/mem status | /mem search <词> | /mem prune | /mem forget <key>",
        "info",
      );
    },
  });
}
