# Pi-Grow

给 Pi 的轻量长期记忆与经验成长扩展。使用当前模型、Markdown 和本地检索。不启动第二个模型、不需要向量数据库、不自动改写 Skill 或 AGENTS.md。

## 安装

已安装 Pi 的机器上执行：

```sh
git clone --single-branch --branch refactor/unified-grow https://github.com/May5921/pi-mem.git pi-grow
pi install "$PWD/pi-grow"
```

重启 Pi，在可信项目中使用 /grow 查看状态。不要同时安装旧 Pi-Mem。卸载扩展不会删除记忆。

## 使用

- 说“记住：底部导航使用原生 Material 3 指示器”，正常完成回复后保存规则。
- 新会话中询问相关任务，Grow 自动召回相关信息；模型也可主动搜索。
- 当前模型提炼可复用的经验后，调用 grow_learn 提交候选；不会因为一句纠正或工具成功就自动记录。
- /grow review 查看候选，/grow approve ID 明确采纳；或者用两条不同正面反馈 /grow good ID 证据 激活候选。两条不同负面反馈 /grow bad ID 证据 使经验归档。证据由用户提供，程序仅做重复检查，不验证真实性或因果关系。
- 需要 Skill 时使用 Pi 原有的技能编写能力，不再由 Grow 生成第二套草稿。

## 四个模型工具

| 工具 | 职责 |
| --- | --- |
| memory_search | 搜索已激活的记录，支持精确 ID，返回全文 |
| memory_write | 保存长期事实或偏好，按 ID 更新 |
| grow_learn | 提出候选经验，不自动升级 |
| memory_forget | 仅在明确请求且给出 ID 时删除项目普通记忆 |

模型只能写当前可信项目。全局记忆和经验审批由用户明确控制。

## 管理

- /grow memory 或 /grow search 关键词：查看记忆。
- /grow remember 规则、/grow save 事实、/grow edit ID 新事实：手动记录和纠正。
- /grow learn 经验、/grow review、/grow approve ID、/grow good 或 bad ID 证据：经验验证。
- /grow archive ID、/grow restore ID：停用与恢复。
- /grow forget ID：永久移除该记录及撤销快照，不删除聊天历史、既有技能草稿或其他副本。
- /grow undo：撤销最近一次普通修改；外部修改过文件时拒绝覆盖。
- /grow pause 或 resume：暂停或恢复模型工具与自动召回。
- /grow global 后接上述记忆管理命令：指定全局作用域。

## 存储与架构

默认目录 ~/.pi/agent/grow（支持 PI_CODING_AGENT_DIR）。

```text
grow/
  global/MEMORY.md
  projects/<Git 根目录哈希>/MEMORY.md
```

每个作用域一个 Markdown 记忆源，包含事实与偏好、规则、经验、候选和归档。稳定 ID 与状态、验证元数据保存在同一文件内。旧 Grow 格式直接读取，首次写入转换格式；旧 Pi-Mem 记录需审阅后手动导入。保留排他写锁、原子替换和一份 previous.md 撤销快照。路径改变或不同 worktree 会形成不同项目作用域。

仅两个核心源文件：index.ts（Pi 事件、工具、命令）和 memory.ts（存储、检索、经验状态）。没有独立复盘模型、工具结果监控、单独读取工具或 Skill 生成器。旧 settings.md 不再生效，旧草稿不自动删除。

自动召回最多四条、共 640 个 JS 字符单位（非 Token 保证）。检索为词法匹配，不等同语义搜索。记忆是本地明文，召回会发送给当前模型。凭据过滤不保证识别所有敏感信息。只在可信项目启用；历史信息不赋予执行权限。

## 开发与测试

Node 24：npm ci --ignore-scripts；npm run check；npm test。CLI 测试使用 Pi 与本地模型替身，无需 API key。历史 TESTS.txt 不代表当前版本测试结果；以 CI 为准。真实模型的长期任务表现仍需对照验证。
