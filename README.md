# pi-grow · unified architecture (alpha)

给 Pi 的统一记忆与成长扩展：普通记忆、项目规则、候选经验共用一个 Markdown 存储。只依赖 Pi 自身和 Node 标准库。用 Pi 1.10.0、Node 24 验证。

## 安装

在已安装 Pi 的机器上运行以下命令。请保留 `--branch refactor/unified-grow`，默认分支仍是旧版 Pi-Mem。已下载源码包的用户可解压为 `pi-grow` 并跳过第一行。

```sh
git clone --single-branch --branch pi-grow https://github.com/May5921/pi-mem.git pi-grow
pi install "$PWD/pi-grow"
```

保留该目录，重启 Pi。在可信的项目里执行 `/grow` 看状态和数据目录。无需 npm install 或模型密钥即可加载扩展。卸载用 `pi remove "$PWD/pi-grow"`，记忆保留。请勿在不熟悉的代码库里为本扩展强制开启信任。

## 一分钟验收

1. 在 Shell 项目执行 `/grow remember 底部导航使用原生 Material 3 指示器`。也可以用“记住：底部导航使用原生 Material 3 指示器”开头的单行消息，正常完成回答后保存。
2. 新会话问“帮我调整底栏”。历史参考作为隐藏消息发送给主模型。用 `/grow memory` 核对规则。
3. 执行 `/grow learn 构建前先检查依赖版本`。用 `/grow review` 查看候选。用 `/grow approve ID` 确认，或暂时不采纳。ID 替换为命令返回的十位编号。
4. 记录验证结果，例如 `/grow good ID CI-run-141` 和 `/grow good ID CI-run-165`。两条不同正面记录可激活候选。使用 `/grow bad ID 失败记录编号`，两条不同负面记录将其归档。这里只核对证据文字的哈希是否重复，无法验证 CI 真实性或因果关系。
5. 已激活且有两条正面、无负面记录的经验，可用 `/grow skill ID` 导出 drafts/grow-ID/SKILL.md。人工完善并审阅后再复制到 Pi 的技能目录。不会覆盖已有草稿或自动执行。

## 自动学习

默认复盘模型 off。仅在可信项目中工作。默认由主模型调用 grow_learn 提炼有证据的可复用经验，不再按关键词保存纠正原话。显式记住的规则立即启用。读取记忆、工具成功或用户沉默均不会增加评分。只有已激活的记录才会参与召回。规则可常驻，经验须命中关键词。召回和搜索共用词法排序（中英文、有限别名、稀有词权重）；忽略常见英文噪声词，自动召回对弱匹配更保守。最多 4 条，正文合计最多 640 个 JS 字符单位，非 Token 保证。项目与全局共用预算。相同文本去重，冲突规则需手动归档。

- `/grow settings` 查看项目复盘配置。
- `/grow settings current` 使用当前 Pi 模型。也可用 `/grow settings provider/model` 指定在 Pi 配置好的复盘模型，以实际模型标识为准。
- `/grow settings off` 关闭额外请求。普通任务不触发。纠正或同一工具先失败后成功可触发一次复盘。后者只是候选信号。任务收尾时等待模型，配置了 20 秒取消信号，可能增加延迟和费用。模型可能返回 SKIP。
- 开启后会把用户输入前 560 字符、最终回复后 560 字符发给选定模型。未提供工具原始日志。凭据过滤只覆盖常见格式。记忆保存在本地明文文件，召回的内容随对话发送给主模型。不要保存敏感内容。

## 管理

- `/grow archive ID` 停用，`/grow restore ID` 清空评价并恢复为候选。
- `/grow undo` 撤销当前范围最近一次记忆更新。若手动修改过文件会拒绝覆盖。设置和草稿不在撤销范围。
- `/grow forget ID` 清除记录和该范围撤销快照，不可撤销。已导出的草稿、历史会话、模型已接收内容不随之清除。
- `/grow global remember ...` 显式写全局规则。其他记忆命令也能加 global 前缀。自动学习只写项目。
- `/grow pause` 暂停当前扩展实例的自动学习与召回，`/grow resume` 恢复。不会删除已有对话上下文。
- 默认位置 ~/.pi/agent/grow，支持 PI_CODING_AGENT_DIR。以最近 Git 根目录真实路径的哈希隔离，无 Git 时用工作目录。移动项目或不同 worktree 会得到另一份记忆。每个作用域只有一个 MEMORY.md 作为真实记忆源，按事实与偏好、规则、经验、候选、归档分区，三级标题为稳定 ID，HTML 注释记录状态与证据哈希。旧版格式自动读取，首次有效写入转为新格式；previous.md 仅用于一次撤销。可以编辑正文，请保留结构。写入使用排他锁和同目录原子替换。进程崩溃若残留 .lock，确认没有写入进程再手动清理。多进程长时间抢锁会拒绝写入。

## 开发与测试

在 pi-grow 目录使用 Node 24 运行 `npm ci --ignore-scripts`、`npm run check`、`npm test`、`node test/bench.mjs`。CLI 测试使用独立临时目录及本地 HTTP 模型替身，不需要提供 API key。基准测试不包括模型延迟。详见 TESTS.txt。

本版不自动改写现有 Skill 或 AGENTS.md，不做语义合并、历史任务重放、基于运行结果的自动因果评分或按时间自动遗忘。归档停用一条记录不会回滚业务代码。

## 统一记忆（v0.2 alpha）

- /grow save <事实>：普通事实或偏好，相关任务才召回。
- /grow search <关键词>：搜索当前范围内已启用的记忆。
- /grow edit <ID> <新事实>：按稳定 ID 修改普通记忆；不会根据关键词猜测冲突。
- /grow global save <事实>：用户明确保存全局事实。
- 原有 /grow remember、learn、review、good、bad、skill、undo、forget 继续可用。
- Pi 模型工具：memory_write、memory_search、memory_read、memory_forget、grow_learn。普通记忆可由模型按需写入；模型只能提出候选经验，不能调用审批或评分。模型删除需本轮明确提出遗忘且包含 ID；也可直接用 /grow forget ID。
- 模型写入仅限可信项目的项目范围；暂停状态禁止模型工具。全局写入由用户命令明确指定。
- 既有 Grow MEMORY.md 可直接读取，写入时自动分区，保留 ID、状态和证据。旧 Pi-Mem 的 MEMORY.md、Lore 与 records-v2 不会自动导入，避免跨项目混入或复活删除记录。请审阅后使用 /grow save 或 /grow global save 导入需要的事实；不删除原文件。
- 当前统一版只提供 Pi 扩展；旧独立 MCP server 尚未接入这套存储。不要同时安装旧 Pi-Mem 与本扩展。
- 现有词法检索与有限别名不等同于语义搜索；事实与经验的分类依赖模型判断，并非自动验证事实真伪。
- 旧 TESTS.txt 是 0.1.0 的历史测试结果，不代表本版已经通过。以本分支 CI 为准。

## 架构与质量边界

- index.ts：Pi 事件、工具与用户命令。
- memory.ts：单一 Markdown 存储、锁、去重、更新与共享检索排序。
- grow.ts：可选复盘模型及触发信号。默认不额外调用模型；主模型已提出经验时跳过重复复盘。

新增测试覆盖旧格式无损升级、默认不记录原话、召回噪声与预算、跨作用域排序、重复反思防止。无记忆对照仅验证相关信息是否进入上下文，不代表真实模型的任务质量已经提高。证据审批仍由用户控制；实际任务验证及长周期质量评估尚待完成。
