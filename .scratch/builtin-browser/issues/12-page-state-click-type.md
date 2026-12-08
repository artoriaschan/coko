# 12: Agent 读页面状态并按 id 点击、输入

**What to build:** Agent 能看懂页面并操作它。`bu.state()` 返回当前网页的紧凑状态文本：标题、网址、正文片段和可交互控件，每个控件一行并带 id。`bu.click(id)` 和 `bu.type(id, text)` 按 id 操作，执行前校验目标是否真的可以操作，执行后回执说明页面发生了什么。高层输入函数不往密码框里输入。页面感知搬自 browser-use 官方 TypeScript 版，保留许可声明。

**规格场景:** [spec](../spec.md) 的 BR-29 的 `bu.*`、BR-33、BR-34、BR-35（`bu.type` 部分）；AC-24 至 AC-27；AC-30 的页面操作部分。

**设计依据:** 03 号票的设计提案中调试会话的生命周期与适配层；01 号票关于 CDP 命令可用性的证据；[TS 版复用](../research/browser-use-pi-reuse.md)第 4、8 节；[browser-use 研究](../research/browser-use.md)第 3 节的状态文本格式。

**文档影响:** 内置浏览器子系统文档说明状态文本的格式、id 的含义、回执与可操作性校验；[技术栈](../../../docs/TECH_STACK.md)记录页面感知模块的来源仓库、提交与许可证；第三方声明按现有做法补充。

**Blocked by:** 11 Agent 用脚本打开网页并读取基本信息

**Status:** ready-for-agent

- [x] 页面感知模块以“调试会话”接口为入参，主进程把它接到网页容器的进程内调试会话上；不开远程调试端口。搬来的源码保留 MIT 许可声明。
- [x] `bu.state(max?)` 返回状态文本：每个控件一行，含 id、角色、名称、值与状态；上次以来新出现的控件有标记；超过长度上限时保留首尾（AC-24）。
- [x] `bu.click(id)` 与 `bu.type(id, text, {enter}?)` 在目标已脱离页面、禁用、不可见、无法滚入视口或被遮挡时不执行，回执说明原因，遮挡时写出遮挡者（AC-25）。
- [x] 动作之后的回执区分跳转（给出新网址，不带新页面的内容）、页面有变化、没有变化（AC-26）。
- [x] 目标是密码框时 `bu.type` 不执行，返回界面文案表里给模型的提示（AC-27 的对应部分）。
- [x] id 失效（页面已跳转或元素已不存在）时给出明确的错误并提示重新读取状态。
- [x] 调试会话按需附着、空闲后分离；附着期间用户仍能正常操作网页；网页重载或崩溃后下一次调用能重新附着。
- [x] 同进程的 iframe 并入状态文本；跨进程 iframe 按 03 号票的结论处理，未支持时在子系统文档里列为已知限制。
- [x] 测试：主进程执行端对假调试会话的单元测试覆盖 AC-24 至 AC-27；Electron E2E 用本机静态页的表单覆盖 AC-30 的页面操作部分，以服务端收到的表单内容为判据。
- [x] 为模型可见的状态文本与回执建立独立维护的输出快照。实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：`apps/desktop/src/main/browser/perception/ax.ts` 改写自 browser-use-pi 提交 `6a838a9` 的 `src/ax.ts`（MIT，文件头保留版权行，THIRD_PARTY_NOTICES.md 追加许可全文）；页面里执行的函数改为表达式字符串（主进程不带 DOM 类型，打包不改写），去掉 REPL 打印与提示、上传说明与隐藏文件输入框、对话框处理（09 号票的 `handleDialogs` 已负责）；不可操作返回 `[skipped] <op> [id] 角色 "名称": <原因>` 回执；密码框（含点击后焦点落到的覆盖输入框）在任何输入事件之前以 `password-field` 失败；`DOM.resolveNode` 解析不到时抛 “Element [n] is no longer on the page. Call bu.state() again.”（`invalid-argument`）；截断提示改为 `bu.state(50000)`。`perception/page.ts` 是 Page 接口的适配层；`debug-session.ts` 是调试会话接口（`send`、`onEvent`）及 Electron 实现：每个容器一个对象，`debugger.isAttached()` 为假时先 `handleDialogs` 重新附着（日志 `debugger reattach`）。`handleDialogs` 改为可重入（已附着不再 attach，事件监听每个容器只登记一次，另记 `debugger detached`）。执行端 `bu.state`（`max` 1–50000，缺省 20000）、`bu.click`、`bu.type` 的参数校验与分派，每个调试会话一个页面感知实例；`PageHost` 加 `debug`。协议 `BrowserFunction` 加三项、错误码加 `password-field`。Sidecar `browserGlobals` 加 `bu.*`（判定对象为 page 指向的网页当前的站点，成功后指针指向它），工具说明加三行函数与一句 id 的有效范围。
  - `apps/desktop/src/main/browser/perception/ax.test.ts`（假调试会话 `testing/fake-debug-session.ts`）9 例通过：AC-24（状态文本对照快照、`*` 新控件标记、超长保留首尾的算例、同进程子框架并入）、AC-25（四种不可操作与遮挡者，均无输入事件）、AC-26（跳转 / 有变化 / 无变化）、输入的事件顺序与读回、AC-27（密码框无输入事件、错误码与文案）、失效 id。变异检查：去掉密码框拒绝、可操作性回执的判断或跳转判断时 AC-25、26、27 三例失败，已还原。输出快照（手写、独立维护）：`tests/fixtures/browser-tool/state.txt`、`receipts.txt`；`tool-description.txt` 更新为含 `bu.*` 的说明。
  - `apps/desktop/src/main/browser/executor.test.ts`：7 例通过（新增 `bu.*` 分派、密码框错误码、六种非法参数不碰网页）。
  - `tests/integration/sidecar-browser-tool.test.ts`：12 例通过（新增 `bu.*` 作用于 page 指向的网页、参数原样到达主进程；工具说明快照）。涉及 browser 的另 8 个集成文件与 `sidecar-environment`、`sidecar-memory` 重跑通过。
  - Electron E2E（`COKO_E2E_BACKGROUND=1`，globalSetup 的 `pnpm run package` 产物）：`builtin-browser-agent.e2e.test.ts` 新用例——本机静态表单页，脚本 `tabs.open` → `bu.state` → 密码框 `bu.type` 被拒 → 名字 `bu.type` → `bu.click` 提交；服务端收到 `name=Ada+Lovelace&secret=`，点击回执为 `navigated to <origin>/submit` 且结果里没有新页面的内容；之后在主进程 `debugger.detach()`，下一次 `bu.state` 正常；再 `forcefullyCrashRenderer()`，`page.goto` 后 `bu.state` 正常；桌面日志 `debugger detached` 与 `debugger reattach` 各 1 次（实测：渲染进程崩溃不使会话分离，重建后原会话可用）。单跑连续 2 次通过；与 `builtin-browser`、`builtin-browser-sessions`、`third-party-notices` 同跑 4 文件 10 例通过，前台 0 次、Dock 0 次。
  - `pnpm exec tsc -b`、`oxlint`、`pnpm run check:docs`、改动文件的 `oxfmt --check` 通过。`apps/desktop/src/main` 与 `packages/agent/src/tools` 单测 35 文件 292 例通过。
  - 既有文件的必要修改：协议联合类型变大后 `apps/desktop/tests/fixtures/placeholder-sidecar.ts` 故意不合 schema 的 `ready` 报类型错误（基线协议下不报），改为按 `Record<string, unknown>` 发送。
  - 文档影响：`docs/subsystems/builtin-browser.md`（结构入口两行、函数表三行、状态文本、动作与回执、调试会话、跨进程 iframe 已知限制、验证清单）；`docs/TECH_STACK.md` 记录页面感知的来源仓库、提交与许可；`THIRD_PARTY_NOTICES.md` 追加 browser-use-pi；`packages/protocol/README.md` 函数名与错误码；`docs/README.md` 摘要；`docs/tech-stack/agent-runtime.md` 浏览器一行。
  - 与设计的差异：(a) 不可操作的回执前缀为 `[skipped]`（设计只说“回执文本”）。(b) 失效 id 用错误码 `invalid-argument`，没有新增错误码。(c) 调试会话接口的事件订阅是 `onEvent(listener)` 一个入口，不是按事件名的 `on`。(d) 主进程收到 `browser.call.cancel` 后，页面感知内部已开始的一次 `bu.*` 不中途停止（后续函数照常不再执行）；需要时把 signal 传进 `PagePerception`。(e) 对话框不写进 `bu.*` 回执（`takePageDialogs` 留给 13 号票的 `dialogs`）。(f) 规格“按需附着、空闲后分离”已按 2026-12-08 的确认改为认领后常驻附着，验收项按此完成。
  - 未验证：真实模型；可见窗口与真实指针；附着期间用户手动输入（引用 01 号证据，未新写用例）；跨进程 iframe（已知限制，未实现）；工具卡显示站点、操作与截图（13、18 号票）；Windows。

Closed: true
