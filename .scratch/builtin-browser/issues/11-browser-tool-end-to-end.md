# 11: Agent 用脚本打开网页并读取基本信息

**What to build:** 浏览器脚本工具的全链路第一次贯通。模型调用 `browser` 工具并给出一段 JavaScript；脚本在隔离的虚拟机里运行，能新开网页、列出本 Session 的网页、导航、读取标题与网址，网页出现在右栏里。脚本碰不到本机的文件、网络和进程，每次调用都是全新的作用域。超时、用户中断、脚本报错和输出过长各有明确的结果。工具只在桌面应用的根 Session 里提供。本票不含页面感知与其余页面函数，也不含站点许可。

**站点许可之前的过渡行为:** 本票到 14 号票完成之间，`browser` 按未归类的宿主工具处理：每次调用都询问，只有 full-access 放行。这比最终行为更保守，14 号票换成站点许可。

**规格场景:** [spec](../spec.md) 的 BR-01、BR-02、BR-09（Agent 侧）、BR-10 的窗口关闭部分、BR-27、BR-28、BR-29 的 `tabs.*`、`page.goto`、`page.info` 与输出函数、BR-30、BR-31、BR-37（不含审批暂停计时）、BR-38 的文本部分、BR-39、BR-40、BR-49；AC-04、AC-12、AC-13、AC-14 的前两种情况、AC-15、AC-16 的文本部分、AC-18、AC-19、AC-23、AC-29 的 `page.goto` 部分、AC-41、AC-42。

**设计依据:** 03 号票的设计提案与 ADR；01 号票关于 pi-codemode 的证据；[pi-codemode 研究](../research/pi-codemode.md)；[脚本执行环境比对](../research/script-runtimes.md)。

**文档影响:** 内置浏览器子系统文档新增 Agent 侧：工具、脚本环境、限额、结果格式；[技术栈](../../../docs/TECH_STACK.md)记录新依赖 pi-codemode 及其打包资源；[架构](../../../docs/tech-stack/architecture.md)记录控制通道上的浏览器请求；[能力分工](../../../docs/tech-stack/agent-runtime.md)更新浏览器一行；协议包的说明补充新消息。

**Blocked by:** 01 验证：调试通道、后台网页、pi-codemode、执行中途审批；03 设计提案与 ADR；08 网页归属 Session、保持挂载与跨重启恢复

**Status:** ready-for-agent

- [x] `browser` 工具的参数为 `code` 与可选的 `timeout_ms`；只在有主进程控制通道的根 Session 注册，Headless Run、Subagent 的 Run、没有主进程的 Sidecar 里不出现（AC-04）。
- [x] 脚本在 pi-codemode 的虚拟机里作为 async 函数体执行；`require`、`fetch`、`process` 不存在（AC-12）；两次调用之间变量不保留（AC-13）。
- [x] `tabs.open(url)` 新开网页并出现在本 Session 的右栏；`tabs.list()` 只列出本 Session 的网页并标出右栏选中的那个；`tabs.get(id)` 切换 `page` 指向的网页，用其他 Session 的网页 id 时抛错（AC-41）。
- [x] `page.goto(url)` 导航，`page.info()` 返回标题与网址；`page` 默认指向的规则与没有网页时的报错符合 BR-30（AC-42）。
- [x] `page.goto` 与 `tabs.open` 受地址限制约束（AC-29 的对应部分）。
- [x] 同一 Session 的浏览器函数串行执行，含同一 Run 里并行发起的多次调用（AC-19）。
- [x] 默认 60 秒，`timeout_ms` 最长 120 秒；纯计算的死循环与等待一个不返回的浏览器请求都以超时结束并保留已有输出（AC-14 的前两种情况）；用户中断 Run 时脚本立即终止，不再发出新的浏览器请求（AC-15）。
- [x] 脚本抛错时结果含错误信息与脚本行号（AC-12）；文本输出超过上限时截断并给出全文路径（AC-16 的文本部分）。
- [x] 工具结果里脚本输出整体位于固定的标记块内，块前有不可信声明；系统提示含对应的一句（AC-18）。
- [x] 应用窗口关闭时浏览器函数报错并说明原因。
- [x] 调用按 side-effect 记录；调用进行中 Sidecar 退出，重启后进入 Outcome Confirmation（AC-23）。
- [x] 站点许可之前，调用按未归类的宿主工具询问；该过渡行为有用例覆盖，并在 14 号票里替换。
- [x] QuickJS 的 wasm 与工作线程入口随 Sidecar 分发；对当前构建产物执行 smoke test，确认打包后的 Sidecar 能执行脚本。
- [x] 测试：以真实 Sidecar 为主，集成测试的 harness 扮演主进程应答并记录浏览器请求，模型用 faux 脚本；主进程执行端的对应部分有单元测试；一条 Electron E2E 确认真实应用里脚本新开的网页出现在右栏。为模型可见的工具结果建立独立维护的输出快照或会话回放。
- [x] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：协议 `control-browser.ts` 新增 `browser.call` / `browser.call.result` / `browser.call.cancel` / `browser.pages`、函数名与错误码枚举、共用的 `browserSite`。运行时：`ToolExecutionContext.runNested`（经 pi `runToolCall` 走本 Run 组合好的 `beforeToolCall` / `afterToolCall`，id `<外层>.<n>`，不经调度器，`onJudging` 包住判定阶段）与 `judge`（gate 的 `evaluate`，不跑 Hook、不询问）；`ContributedTool.nestedOnly`（在注册表里、`providedTools` 不提供给模型）。`packages/agent/src/tools/browser/`：`browser`（`code`、`timeout_ms` 1000–120000，`timeoutMs: 0` 自管时限，判定阶段暂停计时）与 `browser_function`（判定对象为站点，只能在进行中的外层调用里执行）；每次调用新建 `CodemodeSandbox`（工作线程、32 MiB、`timeoutMs: Infinity`），全局 `tabs.list/open/get`、`page.goto/info`；`page` 指针按 Session 存在贡献里（BR-30）；结果组装（不可信声明 + `<browser_output>` 块、`[return]` / `[error]` 带 `codemode.js:行:列`、超时与中断说明、2000 行 / 50 KB 截断后经 `untruncatedText` 落盘）。Sidecar：`adapters/browser-ipc.ts` 的 `serveBrowserPort`（网页镜像、请求、剩余时限 + 2 秒、中止时发 cancel），`application/context/browser.ts`（IPC 模式且非无界面、无 `parentSessionId` 时注册，系统提示一句，打包产物里定位 wasm 与 worker）。main：`browser/executor.ts`（每 Session 串行队列、地址规则、窗口关闭、`page-not-found`、`tabs.open` 先建空白网页再加载、加载至多 30 秒或剩余时限）；`surface.ts` 接控制通道、等容器认领（10 秒）、`browser.pages` 推送（列表变化、选中变化、Sidecar 每次就绪）；新 IPC `coko:select-browser-page`，渲染层在右栏布局变化时上报选中的网页 tab。打包：`build.ts` 为 Sidecar 加入口 `codemode-worker.mjs`（`packages/agent/src/tools/browser/codemode-worker.ts`）并复制 `quickjs.wasm`。依赖：`packages/agent` 加 `@earendil-works/pi-codemode@1.4.0`（lockfile 解析到 1.4.0 与 quickjs-wasi 3.6.2，与 01 号证据相同）。
  - 过渡期权限：`browser` 不带权限类（未归类宿主工具：每次询问，只有 full-access 与允许规则 `browser` 放行，建议规则是整个工具）；`browser_function` 暂用 `session-state`（所有模式放行，Hook 照常），用例「站点许可之前的过渡」覆盖，14 号票替换为权限类 `browser` 与站点判定。
  - 实测结论（写进子系统文档）：pi-codemode 的 `CodemodeSandbox` 在工作线程里跑，没有中断预算（`DEFAULT_INTERRUPT_BUDGET` 只属于 `InlineCodemodeSandbox`），纯计算死循环由自管时限中止工作线程结束；中止信号下结果为 `aborted` 并保留已有输出，工具按自己的计时器区分超时与 Run 中断。
  - `tests/integration/sidecar-browser-tool.test.ts`（真实 Sidecar + 真实 pi-codemode，`tests/integration/browser-main.ts` 扮演 main）：11 例通过，覆盖 AC-04（根 Session 有、子代理 Run / standalone / 无界面运行的请求里都没有，`browser_function` 不提供给模型）、AC-12、13、14 前两种（含 cancel）、15、16 文本部分、18、19、23、41、42 与过渡期询问。变异检查：去掉 `parentSessionId` 条件或 `browser_function` 的过渡权限类时对应 2 例失败；`browser` 改为 read 时 AC-19 失败；均已还原。输出快照（手写、独立维护）：`tests/fixtures/browser-tool/` 的工具说明、成功结果、脚本报错、超时 4 份。
  - `apps/desktop/src/main/browser/executor.test.ts`：5 例通过（三个函数、AC-29 五种被拒两种通过、跨 Session、窗口关闭、同 Session 串行）。
  - Electron E2E `apps/desktop/e2e/builtin-browser-agent.e2e.test.ts`（`COKO_E2E_BACKGROUND=1`，使用 `pnpm run package` 构建的 `dist/sidecar` 即打包产物的 wasm 与 worker）：脚本的 `page` 指向用户在右栏选中的网页；`tabs.open` 的网页出现在右栏、服务端收到一次请求、主进程列表有它。前台 0 次、Dock 0 次。与 `builtin-browser`、`builtin-browser-sessions` 同跑 3 次全过（见下条修复）。
  - 打包产物 smoke：`out/` 的 `Coko.app/Contents/Resources/sidecar/` 含 `quickjs.wasm`（637,405 字节）与 `codemode-worker.mjs`；以打包应用自己的二进制（`ELECTRON_RUN_AS_NODE=1`）加载这两个文件执行一段调用宿主函数的脚本，输出与宿主调用正常（一次性脚本，未入库）。
  - 既有断言的必要修改：根 Session 的系统提示多一段 `browser`，`sidecar-context-seam`、`environment`、`instructions`、`m4/m5/m6-seams`、`skills` 的 sections 与系统用量期望加上它；`scheduler.test.ts` 的执行上下文多了 `runNested`。草稿的上下文用量同样计入 browser（与第一个请求一致）。
  - 顺带修复的既有测试竞态：`builtin-browser-sessions` AC-33 的伪造容器在 `did-attach` 时调 `getWebContentsId()`，偶发抛 “must be attached … dom-ready” 使 `page.evaluate` 永不返回、用例 120 秒超时（保留的日志里见到该未捕获错误与 10 秒后的 `webview unclaimed`）；改为 `dom-ready`。改前与其他 E2E 文件并行时 6 次失败 3 次（基线 2 次通过，无法排除负载差异），改后 3 次全过。
  - `pnpm exec tsc -b`、`pnpm run lint`、`pnpm run check:docs` 通过；改动文件经 oxfmt。`pnpm exec vitest run --project integration` 全量：改期望前 152/160 文件通过，8 个失败均为上述系统提示断言，改后这 8 个文件与本票文件一起重跑通过。`pnpm run test:unit`：除 `scripts/desktop-dev-start.test.ts`（mock 缺 `buildNative`，19 号票后 `forge.config.ts` 的既有失败，本票未改相关文件）外全过。Browser Mode：`features/right-panel`、`features/browser` 9 文件 72 例通过。
  - 文档影响：`docs/subsystems/builtin-browser.md` 新增「Agent 的浏览器脚本工具」（注册、脚本环境与函数表、`page` 指针、嵌套调用与控制通道、时限、结果格式、过渡期权限、恢复、分发）、结构入口、IPC 一览与验证清单；`docs/subsystems/permissions.md` 新增「嵌套调用」；`docs/TECH_STACK.md` 记录 pi-codemode 与打包资源；`docs/tech-stack/architecture.md` 记录控制通道上的浏览器消息；`docs/tech-stack/agent-runtime.md` 更新浏览器一行；`packages/protocol/README.md` 补新消息与错误码；`GLOSSARY.md` 新增 Nested Call、Built-in Browser、Web Page、Site；`docs/README.md` 摘要。
  - 与设计的差异：(a) `browser` 直接提供，未声明 `onDemandGroup`（17 号票的验收项是“改为按需”）。(b) 协议只有本票用到的函数与错误码；没有 `expectedSite` 与站点复核、`images` / `dialogs` / `navigatedTo`、`browser.activity`、`browser.surface`（站点复核归 14，其余归 09/13/18；窗口关闭由 main 在执行时判断）。(c) `browser_function` 的 `args` 不截到 2 KB：执行直接使用它，截断会改变参数，留给 13/14 号票在出现长参数时另给展示字段。(d) `judge` 是异步的（gate 的判定需要解析 Workspace 真实路径）。(e) `tabs.open` / `page.goto` 的结果另带 `error`（Chromium 错误名）而不是抛 `navigation-failed`，网页已建好时脚本仍拿到 id。(f) 选中项与 page 指针都是内存态，未写入 `pages.json`；`agentUsed` 与首次使用展开右栏归 18 号票。
  - 未验证：真实模型；可见窗口；窗口关闭后再打开时浏览器函数的行为（单元测试只覆盖窗口关闭时报错）；Sidecar 重启后的镜像重推（代码在 `reconcile()`，无专门用例）；`desktop-release` 与 package-smoke E2E 未运行；Windows。

Closed: true
