// pi-mem MCP server：让任何 MCP 客户端（Claude Code / Cursor / Codex / OpenCode ...）接入记忆引擎
// 协议：MCP over stdio（JSON-RPC 2.0，行分隔），零依赖手写实现（MCP 规范是公开协议，无需 SDK）
// 存储目录：环境变量 PI_MEM_DIR（默认 ~/.pi/agent/memory）
//
// 运行：node server.mjs   （或通过任意 MCP 客户端配置 stdio 拉起）
// 工具：memory_write / memory_search / memory_read / memory_status / memory_forget / memory_prune

import { createMemory } from "../core.ts";

const dir = process.env.PI_MEM_DIR ?? undefined;
const mem = createMemory({ dir });
mem.ensureMeta();

// ---------- 工具清单（MCP tools/list 输出） ----------
const TOOLS = [
  {
    name: "memory_write",
    description:
      "写一条长期记忆。自动检测同主题冲突：已存在相似条目 → replace 旧行（旧内容进历史节）；否则追加。type：user(身份偏好,永留)/feedback(纠正与方法)/project(进行中工作)/reference(外部位置)/experience(踩坑)。via：model=模型主动写，owner=主人直接给的关键信息。",
    inputSchema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          enum: ["user", "feedback", "project", "reference", "experience"],
        },
        summary: { type: "string", description: "一行摘要(≤60字)" },
        content: { type: "string", description: "细节正文（可选）" },
        via: { type: "string", enum: ["model", "owner"] },
        replaceKey: {
          type: "string",
          description: "强制替换指定 hash key（可选）",
        },
      },
      required: ["type", "summary"],
    },
  },
  {
    name: "memory_search",
    description:
      "本地 BM25 搜索全部记忆（索引 + Lore 细节），中文语义友好，零网络。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "搜索词（中英混合均可）" },
        limit: { type: "number", description: "返回条数，默认 5" },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_read",
    description:
      "读取记忆文件全文（路径为 memory/ 下相对路径），或按索引行 hash key 读取。",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "memory/ 下相对文件路径" },
        key: { type: "string", description: "索引行 hash key" },
      },
    },
  },
  {
    name: "memory_status",
    description:
      "报告记忆系统状态：索引行数、injected/adopted 计数、来源分布、活跃/休眠/待归档。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "memory_forget",
    description:
      "删除一条记忆（按 hash key）。删除前自动备份到 memory/recovery/，可回滚。",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string" } },
      required: ["key"],
    },
  },
  {
    name: "memory_prune",
    description: "运行老化扫描并报告休眠/待归档条目。只报告不自动删除。",
    inputSchema: { type: "object", properties: {} },
  },
];

// ---------- JSON-RPC dispatch ----------
function handle(
  method: string,
  params: any,
): { result?: unknown; error?: { code: number; message: string } } {
  switch (method) {
    case "initialize":
      return {
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "pi-mem", version: "1.1.0" },
        },
      };
    case "ping":
      return { result: {} };
    case "tools/list":
      return { result: { tools: TOOLS } };
    case "tools/call": {
      const name = params?.name as string;
      const args = (params?.parameters ?? params?.arguments ?? {}) as Record<
        string,
        unknown
      >;
      const r = callTool(name, args);
      return {
        result: {
          content: [{ type: "text", text: r.text }],
          isError: !r.ok,
        },
      };
    }
    case "notifications/initialized":
    case "notifications/cancelled":
      return {}; // 通知无需响应
    default:
      return {
        error: { code: -32601, message: `Method not found: ${method}` },
      };
  }
}

function callTool(
  name: string,
  a: Record<string, unknown>,
): { ok: boolean; text: string } {
  switch (name) {
    case "memory_write":
      return mem.write({
        type: String(a.type ?? ""),
        summary: String(a.summary ?? ""),
        content: typeof a.content === "string" ? a.content : undefined,
        via: a.via === "owner" ? "owner" : "model",
        replaceKey: typeof a.replaceKey === "string" ? a.replaceKey : undefined,
      });
    case "memory_search":
      return mem.search(
        String(a.query ?? ""),
        typeof a.limit === "number" ? a.limit : 5,
      );
    case "memory_read":
      return mem.read({
        path: typeof a.path === "string" ? a.path : undefined,
        key: typeof a.key === "string" ? a.key : undefined,
      });
    case "memory_status":
      return mem.status();
    case "memory_forget":
      return mem.forget(String(a.key ?? ""));
    case "memory_prune":
      return { ok: true, text: mem.prune() };
    default:
      return { ok: false, text: `Unknown tool: ${name}` };
  }
}

// ---------- stdio transport ----------
import * as readline from "node:readline";

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});
// 协议日志走 stderr，stdout 保持纯净
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg: any;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    console.error(`[pi-mem] 无法解析的消息: ${trimmed.slice(0, 120)}`);
    return;
  }
  const id = msg.id;
  const method = msg.method as string;
  try {
    const { result, error } = handle(method, msg.params);
    const resp: any = { jsonrpc: "2.0" };
    if (id !== undefined) {
      resp.id = id;
      if (error) resp.error = error;
      else resp.result = result;
    }
    if (resp.result !== undefined || resp.error !== undefined) {
      process.stdout.write(JSON.stringify(resp) + "\n");
    }
  } catch (e) {
    console.error(`[pi-mem] 处理异常: ${String(e)}`);
    if (id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32603, message: String(e) },
        }) + "\n",
      );
    }
  }
});
rl.on("close", () => process.exit(0));
