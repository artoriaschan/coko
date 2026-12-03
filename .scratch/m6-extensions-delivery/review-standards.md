# M6 评审：Standards 轴（授权与恢复面）

范围：M6（`git diff 95825aa...b0a08fb`）中与授权、审批、预算和重启恢复有关的四块——插件、无界面运行、Agent Teams、MCP 认证——及覆盖它们的测试，不是整个 M6。每条发现都对照当前 HEAD `e781e397` 复核，位置为当前 HEAD 的行号；这四块自 `b0a08fb` 以来只改了约 200 行，M6 写下的代码基本原样保留。只读评审，没有运行测试；标为竞态的发现是读代码推断，没有复现。 提交号 95825aa 与 b0a08fb 来自仓库历史重写之前，当前历史中内容相同的提交是 ed1fe433 与 ff25f3bd（tree 一致）。
依据：[AGENTS.md](../../AGENTS.md)、docs/tech-stack/{[architecture](../../docs/tech-stack/architecture.md),[agent-runtime](../../docs/tech-stack/agent-runtime.md),[testing](../../docs/tech-stack/testing.md),[observability](../../docs/tech-stack/observability.md)}.md、ADR [0007](../../docs/adr/0007-secrets-from-registered-entries.md) / [0008](../../docs/adr/0008-project-files-only-tighten.md) / [0012](../../docs/adr/0012-host-process-registry.md) / [0013](../../docs/adr/0013-external-hooks-tighten-only.md) / [0014](../../docs/adr/0014-subagents-as-child-sessions.md) / [0017](../../docs/adr/0017-plugins-declarative-user-installed.md) / [0018](../../docs/adr/0018-agent-teams-in-root-session.md) / [0019](../../docs/adr/0019-headless-runs-deny-approvals.md)、[GLOSSARY.md](../../GLOSSARY.md)、docs/subsystems/{[teams](../../docs/subsystems/teams.md),[plugins](../../docs/subsystems/plugins.md)}.md。
严重度：**hard** = 违反成文规则或 ADR；**judgement** = 判断（Fowler 坏味道，或没有成文规则的风险）。成文规则认可的写法不报；lint、format、typecheck 已强制的不报。

共 17 条：hard 2，judgement 15（J1–J8 为授权与恢复面的风险，B1–B7 为坏味道）。

---

## 一、hard

### H1 无界面运行的审批日志用 `requestId` 记录 Approval Request 的 id —— **hard**
- 位置：`apps/server/src/headless/run.ts:142`。
- 依据：observability.md:20"`requestId` 只表示一次 HTTP 请求，审批事件用 `approvalId` 记录 Approval Request 的 id"。
- 问题：`log.info('approval denied without an approver', { sessionId, requestId: … })`。全仓其余审批日志都用 `approvalId`（`apps/server/src/application/session-permissions.ts:418,426,458,472`），这是唯一的例外；按 `approvalId` 检索一次审批的经过时，headless 的自动拒绝查不到。同一行也没有 `runId`。
- 修复：字段改为 `approvalId`，补 `runId: entry.runId`。

### H2 "不重连"与"并发认领"的测试用真实时间窗口，没有模拟时钟或可观察的交叠点 —— **hard**
- 位置：
  - `packages/agent/src/extensions/mcp/connection.test.ts:219,239,259`：`await pause(60)` 之后断言没有新的 `initialize`。
  - `tests/integration/sidecar-mcp-auth.test.ts:108-113`：10 秒实时循环，每 250 ms 断言一次连接次数没变。
  - `apps/server/src/application/teams.test.ts:57`：`setTimeout(resolve, 20)` 之后放行被停住的读取。
- 依据：testing.md:41"固定 sleep 不能代表准备或清理完成……测试时间行为时注入或模拟时钟"；testing.md:28"竞态测试用 barrier 或 deferred promise 确定交叠位置"。
- 问题：
  - 前两处证明"auth-required 之后不按退避重连"，靠的是等一段真实时间看它没发生。机器负载高时退避定时器被推迟到窗口之外，回归（恢复了自动重连）会漏检；集成用例还固定占用 10 秒。
  - 第三处是任务板 compare-and-set 的唯一并发守卫（ADR 0018:21）。头注释说"alice 的读取停住时 bob 的认领已经提交"，但有 `KeyedMutex` 时 bob 排在锁外，并没有进入读取；20 ms 没有建立任何交叠位置。按代码推断，去掉 sleep 结果相同：bob 的全部工作是微任务，先于定时器完成。测试能抓到去掉互斥的回归，但它声明的交叠与实际发生的不一致。
- 修复：
  - 单测用 `vi.useFakeTimers()`，把时钟推进到超过退避总和（`reconnectDelaysMs` 之和）后断言请求数，结束时恢复真实时钟。
  - 集成用例给 Sidecar 增加与 `COKO_TEST_LSP_IDLE_MS` 同类的测试钩子缩短退避（仅未 `--packaged`），窗口相应缩到几百毫秒；或把"不重连"只留在单测，集成用例只断言状态与诊断。
  - teams 用例在 `listEntries` 的代理上计数，放行前断言只发生过 1 次读取（即 bob 被串行挡在读取之外），用它代替 sleep；头注释改成实际的交叠。

---

## 二、judgement：授权与恢复面的风险

### J1 解散 teammate 与消息送达之间没有互斥，解散过程中到达的消息会让已解散成员开始新 Run —— judgement（竞态，未复现）
- 位置：`apps/server/src/application/subagents.ts:652-681`（`dismiss`）、`:543-564`（`deliverMessage`）、`:572-580`（`#flush`）；可达性判断在 `apps/server/src/application/teams.ts:187,199`。
- 依据：ADR 0018:20（teammate 沿用 ADR 0014 的取消规则）；agent-runtime.md:113"取消按 Goal、Run、子代理、Job 的归属传播"；teams.md:25"之后发给它的消息为 `agent-not-reachable`"。
- 问题：`dismiss` 直到 `:672` 才把 `live.status` 置为 `dismissed`，之前有两段 await：
  - `:670` `#recovery.dismissed(...)` 提交条目并回收 worktree（要跑 git）。这段时间另一个并行运行的 teammate 广播或点名发消息，`teams.ts:187` 仍判为可达，`deliverMessage` 看到状态不是 running，走 `#continue` 重新武装并 `startRun`。随后 `dismiss` 把状态覆盖为 `dismissed`：该 Run 结束时 `#finish`（`:474`）因状态不是 running 直接返回，没有 `agent_end`、用量不记。
  - `:664-665` 等待运行中的成员中止。Run 刚结束、`#finish` 尚未执行时到达的消息会入队（`:549-551`），`#finish` 末尾的 `#flush`（`:487`）先于 `dismiss` 的后续代码执行，同样把它重新启动；若 `#continue` 晚于 `:672`，成员以 running 结束并提交 `agent_end { completed }`，名册从 dismissed 回到 idle。
  - 有 isolation 的成员会在正被移除或已移除的 worktree 中运行。
- 修复：`dismiss` 进入时同步标记（例如 `live.dismissing = true`，或先置状态再做其余步骤），`deliverMessage` 与 `teams.ts` 的可达性判断对它返回 `agent-not-reachable`；解散与送达在同一个按根 Session 的 `KeyedMutex` 内串行。补一条用 deferred 停在 worktree 回收处、此时发消息的用例。

### J2 插件 MCP Server 的登记名不是单射，另一个插件可以占用同名并继承按名字保存的允许规则 —— judgement（可能的 Primitive Obsession）
- 位置：`packages/agent/src/extensions/plugins/types.ts:62`（`plugin-${plugin}-${server}`）；`packages/agent/src/extensions/plugins/manifest.ts:14`（插件名允许 `-`）；`packages/agent/src/extensions/mcp/config.ts:217-250`（冲突时后者不加载）。
- 依据：ADR 0017:23"资源以插件名作命名空间"；ADR 0008 的理由在 `config.ts:196` 的注释里写得很直接："项目项不能借名字继承用户为全局 Server 保存的规则"。
- 问题：插件 `a` 的 Server `b-c` 与插件 `a-b` 的 Server `c` 都登记为 `plugin-a-b-c`（`serverNameKey` 还把 `-` 与 `_` 视为相同）。快照按插件名排序，`a` 在前：用户为 `a-b` 的 Server 保存过 `mcp__plugin-a-b-c__*` 的允许规则后，再安装并批准 `a`，`a` 的 Server 顶替这个名字、继承规则，`a-b` 的 Server 因 `name-conflict` 不再加载。前提是用户批准了第二个插件；批准对话框显示的是命令，不会提示它将继承已有规则。没有覆盖这种冲突的用例。
- 修复：用插件名与 Server 名里都不能出现的分隔方式（例如限制两段各自的字符集后用 `--`，或对一段编码），使映射可逆；或在 `parsePluginMcpServers` 中把跨插件同名定为两者都不加载并给出诊断。补对手用例。

### J3 `PluginContributionsPort.onChange` 声明 `() => void`，卸载顺序却依赖监听器返回 Promise：MCP 被等待，LSP 不被等待 —— judgement（接口与依赖的契约不一致）
- 位置：`packages/agent/src/extensions/plugins/types.ts:45`；`apps/server/src/application/plugins.ts:370-381`（内部 `Listener` 可返回 Promise，`(listener as Listener)()`）；`apps/server/src/application/context/mcp.ts:150`（`as () => void` 强转）；`apps/server/src/application/lsp.ts:139`（`() => void this.#reconcile()`）。
- 依据：ADR 0017:20（会执行的只有 Hook 命令与 MCP / LSP 进程）；ADR 0012（进程退出后才删除登记行）；`plugins.ts:4,329` 的注释"卸载先通知并等待，再删除目录与记录"。plugins.md:84 只承诺等待 MCP，所以 LSP 不被等待与成文的当前行为一致，这里报的是接口。
- 问题：端口类型说监听器不返回值，两端各用一次强转把 Promise 传过去。类型上看不出"是否被等待"，结果两个订阅方已经不一致：卸载等 MCP 连接关闭后才删目录，对 LSP 只是触发，插件的语言服务器进程可能在目录删除之后仍在运行。LSP 不在本次范围，这里只指出根因在插件端口。
- 修复：端口改为 `onChange(listener: () => void | Promise<void>)` 并写明"提供方等待返回的 Promise"，去掉两处强转；LSP 的监听器返回 `this.#reconcile()`。

### J4 读取插件贡献快照与建立连接之间可以完成一次卸载或禁用，已移除插件的 MCP Server 仍被启动一次 —— judgement（竞态，未复现）
- 位置：`apps/server/src/application/context/mcp.ts:313-317`（`load` → `reconcile` → `#ensure` 使用同一份 `loaded`）、`:154-166`（`reconcileAll` 只处理已在池中的连接）；`apps/server/src/application/plugins.ts:330-343`。
- 依据：plugins.md:84、:88（卸载先把插件移出快照并等 MCP 关闭其进程；禁用、卸载之后 MCP 关闭不再提供的 Server）；ADR 0017:22 的同一理由（没有获准的声明不运行）。
- 问题：`runTools` 取得快照后、`#ensure` 之前，卸载走完"通知（此时池里还没有这个 Server，无事可做）→ 删目录 → 删记录"；`#ensure` 再按旧快照启动该 Server。命令依赖已删除的插件目录时会失败，但经 `npx` 等启动的命令照常运行，直到下一个 Run 开始时才被 `reconcile` 关闭。`#removing` 只挡住了之后的快照，挡不住已经取走的。
- 修复：`#ensure` 之后再取一次插件快照核对（或给快照带版本号，版本变了就重做 `load`）；或让 `PluginService` 的变更与 `McpManager` 的"取快照并连接"经同一把锁。

### J5 无界面入口绕过 application 直接读存储，另写一套错误映射，内部错误不记日志 —— judgement（规则字面只约束 HTTP 路由）
- 位置：`apps/server/src/headless/run.ts:78,83,100,103,298`（`app.store.*`、`requireSession(app.store, …)`）；`:98-107`（`missingCredential` 在入口复算"Session 将用的模型"）；`:68-71` 与 `:286-291`（自己的错误映射）。
- 依据：architecture.md:36、:88"HTTP 路由只校验与调用 application 的服务……不直接访问存储"；architecture.md:118 说 headless 是"与 Sidecar 相同的应用层，去掉 HTTP"，即它站在路由的位置上。M5 评审对新路由的同类写法定为 hard（H7）。
- 问题：
  - 入口读 Workspace、Provider 与条目，并复制了模型解析的表达式（`session.model ?? (session.modelCleared ? undefined : defaultModel())`）；这条规则改了，headless 的凭据预检会与实际运行不一致（可能的 Feature Envy）。
  - `:286-291` 对非 `AppError` 的失败输出 `internal / Internal error`，不经 `toAppError`（`apps/server/src/application/errors.ts:79`，会把存储错误映射为各自的代码），也不记日志。HTTP 入口对同类错误记 `request failed`（`apps/server/src/http/app.ts:228-234`）。headless 提交失败时，`headless.jsonl` 里没有原因。
  - `:249,294` 的 `abort(...).catch(() => undefined)` 同样不留痕迹；中止失败后进程会一直等 `run_end`，第二次信号被 `:246` 忽略。
- 修复：`SessionService` 提供 `resolvedModel(sessionId)`（或直接提供"缺少凭据"的预检）与按 Run 取最终文本和用量的方法，入口不再碰 `app.store`；错误统一经 `toAppError` 并在 `internal` / `storage-unavailable` 时 `log.error`；中止失败记 warn。

### J6 `TeamService.port()` 对"不是 teammate"的 Session 缺省给出 lead 身份 —— judgement（缺省方向偏宽）
- 位置：`apps/server/src/application/teams.ts:163-165`；目前唯一的守卫在调用方 `apps/server/src/application/context/teams.ts:29`。
- 依据：ADR 0018:21"认领后只有 owner（或 lead）能完成或释放它"、lead 可以指派任何成员。
- 问题：`teammateOf` 只读进程内的 `#live`（`subagents.ts:528-531`），查不到时 `port` 把调用者当作 lead。现在 `context/teams.ts:29` 对子 Session 先检查 `!teammate` 并返回空工具表，所以没有实际越权；但"是不是 lead"由否定式缺省决定，下一个调用方漏掉这步检查就会让子 Session 以 lead 身份改任务板、继续一次性子代理。
- 修复：`port(sessionId, rootId)` 自己判定：`sessionId === rootId` 才是 lead，是 teammate 才用其名字，其余抛错。

### J7 插件更新不是原子的：旧目录先移进暂存目录，失败或崩溃时随暂存目录一起删除 —— judgement
- 位置：`apps/server/src/application/plugins.ts:289-290`（两次 `rename`）、`:304-306`（`finally` 删除暂存目录）、`:385-390`（启动时清理 `.staging-*`）。
- 依据：agent-runtime.md:113（重启后由持久化事实重建）；ADR 0017:21（安装记录与目录对应）。
- 问题：两次 `rename` 之间进程退出，安装路径不存在、旧版本躺在 `.staging-*/previous`，下次启动 `cleanupStaging` 把它删掉；记录还在，状态变为 invalid。来源此时不可达（目录已删、网络不通）的话，已批准的版本无法找回。状态每次从目录现读，所以不会加载未批准的内容，方向是安全的，只是丢了可用版本。没有覆盖更新中断的用例。
- 修复：新目录先 `rename` 到 `<name>.next`，再与安装目录交换；或启动清理时发现"记录的目录缺失且暂存目录里有 `previous`"就先还原。

### J8 路径边界判断 `inside` 在插件代码中新增四份，与 `pathContains` 的自述约定相悖且判定不同 —— judgement（可能的 Duplicated Code）
- 位置：`apps/server/src/application/plugins.ts:46-49`、`packages/agent/src/extensions/plugins/copy.ts:14-17`、`packages/agent/src/extensions/plugins/contributions.ts:17-20`、`packages/agent/src/extensions/plugins/manifest.ts:104-107`；已有实现 `packages/agent/src/policy/rules.ts:8-15`。
- 依据：`rules.ts:8-11` 的注释"全部路径边界检查……只用这一个实现"（代码内的约定，不在 docs 中，所以不定为 hard）。
- 问题：四份副本用 `!rel.startsWith('..')`，会把名为 `..foo` 的合法子目录判为越界；`pathContains` 用 `rel !== '..' && !rel.startsWith('..' + sep)`。`plugins.ts` 的那份还多一个 `rel !== ''`（根本身不算在内）。这些函数守的是"符号链接不得逃出插件根""记录的安装目录须在 plugins 之下"，是 ADR 0017 的安全边界；副本目前偏保守，但四处各自演化，下一次修改容易只改到一处。
- 修复：三份 agent 内的副本改用 `pathContains`；`plugins.ts` 需要"严格在内"时写成 `path !== root && pathContains(root, path)`。

---

## 三、坏味道（baseline）

### B1 可能的 Duplicated Code：TeamService 的条目提交内联复制了共用的 `SessionEntryAccess`
- 位置：`apps/server/src/runtime/layers.ts:713-719` 与 `:385-392`。
- 问题：两处逐字相同（`appendEntries(sessionId, [toNewEntry(entry)])` 后 `hub.publishEntry`），`toNewEntry` 是入库前的脱敏。两份在不同的 Layer 作用域里，M6 没有把前一份传过来。脱敏口径以后改动时，`team_task` 条目可能落在后面。
- 修复：提取 `createEntryAccess(store, hub)`，两处共用。

### B2 可能的 Middle Man 与 Divergent Change：团队逻辑一半在 SubagentService，两个服务互相持有
- 位置：`apps/server/src/application/subagents.ts:162-172`（`useTeams`、`#teams` 与 `#teamService` 指向同一对象、内联 `import('./teams.ts')` 类型）、`:495-681`（名册、送达、排队、revive、解散，约 190 行）；`apps/server/src/application/context/teams.ts:15,20,26`（经 `subagents.teams()` 取 TeamService）。
- 问题：`TeamService` 依赖 `SubagentService`，后者又回头持有前者，只为把它转交给上下文贡献；`ContextContributionOptions` 没有 `teams` 字段。`subagents.ts` 现在因派发、权限作用域、团队消息、解散与恢复五类原因被修改，J1 的竞态就出在团队这部分与 `#finish` 的交界。
- 修复：`ContextContributionOptions` 增加 `teams`，去掉 `SubagentService.teams()`；把送达、排队、revive 与解散移到单独的模块（与已拆出的 `subagent-notifications.ts`、`subagent-recovery.ts` 并列）。

### B3 可能的 Repeated Switches 与 Duplicated Code：无人回答的拒绝在 gate 中合成标签再三处读回
- 位置：`packages/agent/src/policy/gate.ts:258`（合成 `{ outcome: 'denied', by: 'headless' }`）、`:330,363,402`（三个 `switch` 各判一次 `by === 'headless'` 并用 `options.unattended!`）；`packages/agent/src/policy/broker.ts:134-150`（`recordHookAllowed`、`recordReviewerAllowed`、`recordUnattendedDenied` 同形）。
- 问题：标签只由 gate 自己产生、只由 gate 自己消费，中间靠三处非空断言对上；以后新增第四种请求时要记得再写一遍。broker 的三个方法都是"生成 id、提交请求、提交决定"，只差决定的 payload。
- 修复：`ask` 在无人回答时直接返回带文本的结论（例如 `{ outcome: 'denied', text }`），三个分支统一读它；broker 提取 `record(request, decision)`。

### B4 可能的 Mysterious Name：同一个概念三个名字，"unattended"另有一个含义
- 位置：`apps/server/src/runtime/layers.ts:78,601`（`headless` → `unattendedApprovals`）、`apps/server/src/application/sessions.ts:85,138`、`apps/server/src/application/session-permissions.ts:95`、`packages/agent/src/policy/gate.ts:130`（`unattended`）；`packages/agent/src/policy/broker.ts:32,149`（policy 包里写死宿主入口名 `by: 'headless'`）；`packages/agent/src/goals/state.ts:369`（`UNATTENDED_TRIGGERS` 指定时任务、子代理、交接的 Run 没有用户权限）。
- 问题：`{ deniedText: string }` 这个内联结构原样穿过五层，每层换一个名字，没有具名类型。框架层的 `unattended` 指"没有人能回答审批"，`UNATTENDED_TRIGGERS` 指"Run 不带用户权限"，两者相互独立（GUI 中定时任务的审批照常等待）。GLOSSARY 只定义了 Headless Run。另外 `state.ts:365-368` 的 JSDoc 贴在了 `UNATTENDED_TRIGGERS` 上而不是 `runAuthority`，且仍写"前一条不是 job_notification"，实际用的是 `HOST_INPUT_KINDS`。
- 修复：导出一个具名类型（例如 `NoApprover`）并在各层用同一个字段名；`UNATTENDED_TRIGGERS` 改成说明其含义的名字（例如 `NO_USER_AUTHORITY_TRIGGERS`）；修正那段注释的位置与内容。

### B5 可能的 Speculative Generality：预算计算保留了没有生产调用方的"全部 Run 计入"形态
- 位置：`packages/agent/src/goals/budget.ts:81-83,116`。
- 问题：`GoalChildEntries` 接受裸条目数组（全部 Run 计入）或 `{ entries, runs }`（按触发 Run 归属）。唯一的生产调用方 `apps/server/src/application/goals.ts:171-172` 只传后者。前者是 M5 的旧口径，留着会让以后的调用方不经意绕过"按触发它的根 Run 归属"（ADR 0018:20）。
- 修复：删掉裸数组形态与 `isEntryList`，相应测试改传 `{ entries, runs }`。

### B6 可能的 Duplicated Code：无界面入口的每条退出路径手工排列关闭顺序
- 位置：`apps/server/src/headless/run.ts:236-237,261-262,270-271,279-283,287-290,310-314`；退出码字面量在 `:191,224,237,262,271,290,314`，而 `exitCodeOf` 在 `output.ts`。
- 问题：六处各自写"关订阅 → `dispose()` → 输出 → `exit`"。漏掉 `dispose()` 的路径不经有序关闭退出，登记的子进程与租约留给下次启动清理；`:296` 之后 `listEntries` 抛错时就是这样。
- 修复：`runHeadless` 主体放进 `try/finally`，`finally` 中关订阅并 `dispose`；退出码定义为一组具名常量，与 `exitCodeOf` 放在一起。

### B7 可能的 Primitive Obsession：任务 owner 以名字标识，空串充当"没有 Run"
- 位置：`packages/agent/src/agents/teams/board.ts:212`（`task.owner === actor.name`）与 `apps/server/src/application/subagents.ts:502-512`（名字只在未解散成员中唯一）；`apps/server/src/application/subagents.ts:631`（`parentRunId: start.runId ?? ''`）、`apps/server/src/application/teams.ts:128`（`activeRunId(rootId) ?? ''`）。
- 问题：成员解散后，新建的同名 teammate 自动成为旧成员名下任务的 owner，可以完成或释放它们。任务板不参与权限判定（ADR 0018:21），影响限于任务状态，可能也是想要的行为，但没有写明。空串作为"不属于 Run"的哨兵要求每个读取方记得判空。
- 修复：在 teams.md 写明同名继承是否有意；若不是，owner 记 `agentId`、显示时映射为名字。`runId` 用 `undefined` 表示没有。

---

## 四、已核对、没有发现问题

- **路由与分层。** `apps/server/src/http/routes/plugins.ts` 只校验并调用 `PluginService`；插件、团队与 MCP 的装配各在 `layers.ts` 的标记块内（architecture.md:88、:118）。
- **ADR 0017。** 贡献只在状态为 enabled 时提供，digest 每次从安装目录现读，目录被改即回到 needs-approval；复制拒绝逃出插件根的符号链接并有文件数与体积上限；插件 MCP Server 引用 `${…}` 时不加载；记录中的安装目录被改到 plugins 之外时，更新与卸载拒绝且不删除（有对手用例）；`COKO_TEST_PLUGINS` 在 `--packaged` 下不生效。
- **ADR 0012。** git 浅克隆登记为 `git`，stdio MCP Server 在启动成功后登记为 `mcp`（含进程组）；卸载等 MCP 连接关闭后才删目录，集成用例断言进程退出。
- **ADR 0019。** 工具、提权、计划三种审批请求都经同一个 `ask`；PermissionRequest Hook 先于自动拒绝；子 Session 同样拒绝（`session-permissions.ts:215`）；对手用例覆盖模型伪造"approved"文本与子代理的审批，断言读回库中的条目与文件系统。
- **ADR 0018。** 团队消息在 Goal 授权中不算用户输入（`HOST_NOTIFICATION_KINDS` 含 `team_message`）；`team_update` 在按类型穷尽的 `DETACHED_PROGRESS` 表中；子 Session 只能以 trigger `subagent` 开始 Run（`session-runs.ts:503`），重启后的定义、工具表与模式上限从 `subagent_origin` 恢复；任务板变更在按根 Session 的互斥内做 compare-and-set。
- **Secrets。** 消息正文与摘要、任务标题与描述在提交前替换登记的 Secret（`teams.ts:206-207,269,287-288`）；任务 Hook 的阻止文本经脱敏（`hooks.ts:606`）；MCP 的 401 用固定文案，日志只记 Server 名（`mcp.ts:281`）；插件、团队、headless 与 MCP 四个总闸用例在接收侧检查库、日志、WebSocket 帧、HTTP 响应体、stderr 与模型请求日志。
- **已记录的限制。** 排队的团队消息与挂起给 lead 的消息不跨重启保留：teams.md 的"重启"与"已知限制"已写明，按成文的当前行为不报。
- **测试隔离。** 范围内的测试用 `mkdtemp` 与端口 0，没有修改环境变量、cwd 或全局 mock；headless 子进程登记了等待退出的清理。

---

## 已不成立

- M6 时 stdio MCP Server（含插件的）缺省以 Workspace 目录为进程工作目录：现在缺省为按 Server 分配的 `data/mcp/<name>`（`context/mcp.ts:267-271`、`adapters/mcp.ts:61`）。
- M6 时插件安装记录保存绝对路径，移动 `COKO_HOME` 后记录失效：新记录为相对路径并用可移动的 digest（`plugins.ts:92-100,234`），旧绝对记录仍可读。
- M6 时会话删除后 `SubagentService` 的 `#live` 与排队消息不清理：现有 `forgetSessions`（`subagents.ts:150-159`）。
- M6 时 `subagents.ts` 以 `mode === 'plan'` 判断 isolation 是否可用：ADR 0028 之后改为 `worktreeIsolationRefusedText(mode, planning)`（`subagents.ts:335-337`）。

---

## 未覆盖

- 没有运行任何测试；J1、J4 是读代码推断的交错顺序，H2 中"去掉 sleep 结果相同"同样是推断。
- 只读了接口或只看了 M6 改动的：`packages/agent/src/policy/{decide,review,rules,sandbox}.ts`、`gate.ts:437` 之后（Reviewer 与执行前复核）、`apps/server/src/application/{goals,permissions}.ts`、`subagent-recovery.ts`、`subagent-notifications.ts`、`hooks.ts`（只看了 `taskEvent`）、`board.ts:1-94`、`headless/output.ts`、`providers.upsertFromConfig`（ADR 0019 的 Provider 路径）。
- 没有读的：MCP 的 `prompts.ts`、`resources.ts`、`pagination.ts`、`tool.ts`、`results.ts`；renderer 与全部界面代码；LSP（只在 J3 引用一行）。
- 测试文件：完整读了 `headless-approvals.test.ts`、`headless-harness.ts`、`sidecar-mcp-auth.test.ts`、`apps/server/src/application/teams.test.ts` 与 `connection.test.ts` 的认证段；其余只看了用例标题，并扫描了定时等待、固定端口与路径、全局状态改动。
- `connection.ts:45-50` 的注释说 403 insufficient_scope 也算认证错误，实现只判 401 与 `McpAuthRequiredError`；这取决于 pi-mcp 的行为，没有核对上游源码（有单测断言 403 进入 auth-required）。
