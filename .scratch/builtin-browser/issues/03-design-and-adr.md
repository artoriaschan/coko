# 03: 设计提案与 ADR

**What to build:** 在 01 号票的实测结论之上，写出内置浏览器的设计提案和一份新 ADR，把规格留给设计阶段的问题逐个定下来，使 08 号票及 11 号票之后的实施票有明确的接口和数据流可依。设计提案保存为本功能目录下的 design.md；ADR 按编号规则新增。涉及产品语义、数据归属或重大承诺的取舍交给用户确认，其余由 Agent 在规格范围内决定。

**规格场景:** [spec](../spec.md) 的 Implementation Decisions 全节；[设计树与采纳记录](../grilling.md)的“留给设计阶段”与“否决的方案”。

**设计依据:** 01 号票的证据；[开发与文档流程](../../../docs/DEVELOPMENT_WORKFLOW.md)的架构设计步骤；[设计模板](../../../docs/templates/design.md)与[决策模板](../../../docs/templates/decision.md)；九份调研。

**文档影响:** 新增一份 ADR，记录“内置浏览器由宿主工具驱动”及否决的方案（插件或 MCP 形态、browser-use 的 Python 库、官方 TypeScript 包当依赖、WebContentsView、离散工具、浏览器子代理、远程调试端口）。ADR 的批准状态需要用户确认。

**Blocked by:** 01 验证：调试通道、后台网页、pi-codemode、执行中途审批

**Status:** ready-for-agent

- [x] 站点判定的数据流：Sidecar 判定时怎样得到网页当前的站点，判定与执行之间站点变化时怎样复核。
- [x] 网页列表：权威数据放在哪、怎样持久化；渲染层创建的网页容器与列表怎样同步；Agent 在不显示的 Session 里新开网页时容器由谁创建、怎样保持挂载。
- [x] 控制通道上的浏览器请求与应答：消息种类、字段、错误表示、超时与取消。
- [x] 执行中途审批：采用 01 号票验证过的做法；审批等待期间超时怎样暂停；外层调用与嵌套调用在执行槽、Hook、Execution Record 上各自的表现。
- [x] 原始 CDP 拒绝名单的具体条目与判定方式；地址限制在哪些入口实施。
- [x] 调试会话的生命周期：何时附着、何时分离、网页重载或崩溃后的处理。
- [x] 脚本工具的输出文本上限数值、页面内 JS 的单次执行上限数值。
- [x] 跨进程 iframe：评估在页面级调试会话里接管的做法，决定 v1 做还是保留为已知限制。
- [x] 主窗口放开 `<webview>` 后的收紧措施清单，以及怎样只允许浏览器页创建的容器附着。
- [x] 按需目录接纳宿主分组、Skill 内置来源、内置 Skill 声明随它加载的工具，三者各自的接口。
- [x] 规格每条验收场景到四处测试接缝的映射，以及需要新建的测试替身。
- [x] 设计提案标明所有权、调用方、数据流、失败保证和测试方法；ADR 写明选择、理由、真实的替代方案和后果。
- [x] `pnpm run check:docs` 通过；设计中与规格不一致的地方列出并交用户裁决。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：设计与 ADR 已写完，等用户裁决，未关闭。
  - 产出：[实施设计](../design.md)（status draft）；[ADR 0030 内置浏览器由宿主工具驱动](../../../docs/adr/0030-builtin-browser-host-tool.md)（status proposed），已登记到 ADR 索引；本目录 README 加入设计入口。基线 `873b062b`。
  - 验收项对应设计小节：站点判定数据流（§3，推送镜像 + `expectedSite` 复核，至多重试 3 次，读取类完成时再复核）；网页列表（§1，主进程权威、`COKO_HOME/data/browser/pages.json`、应用级 `BrowserSurface` 常驻挂载、`about:blank` 创建后经 `browser.claim` 认领、10 秒未认领即关闭）；控制通道消息（§2，8 种消息、13 个错误码、超时与取消）；执行中途审批（§5，`ToolExecutionContext.runNested` / `judge`、嵌套调用不经调度器、父调用作用域的“允许一次”、`approval_request` v3 的 `nested` 字段对应审批卡与工具卡）；CDP 拒绝名单与地址限制入口（§6）；调试会话生命周期（§6，改为认领后常驻附着）；数值（§4“数值”表：文本 2000 行或 50 KB，`page.evaluate` 单次 5 秒等）；跨进程 iframe（§7，推荐 v1 不纳入）；收紧清单（§6）；按需目录、内置来源、`coko-load-tools` 与 `tool_load` v2（§8）；AC-01 至 AC-44 到四处接缝的映射与五个测试替身（“验证与实施顺序”）。
  - `pnpm run check:docs`：0 个问题（525 个文件）。worktree 没有 node_modules，pnpm 运行前的依赖安装因内网包源不可达失败，以 `pnpm --config.verify-deps-before-run=false run check:docs` 运行同一脚本。
  - 待用户裁决（设计已按推荐写完）：D1 跨站 iframe v1 不纳入；D2 批准 ADR 0030；D3 调试会话常驻附着（规格写按需附着、空闲分离）；D4 CDP 拒绝名单增加“绕过站点判定或碰到本机文件”一类；D5 网页列表存 `COKO_HOME/data/browser/pages.json`。另请确认三处不改变产品语义的字面差异：判定阶段（含 Hook、Reviewer）整体暂停计时；Hook matcher `browser` 同时匹配嵌套调用（规则组名 `Browser`）；截图由宿主直接收进结果而不经 `image()`。
  - 对后续票的提示：11 号票同时交付 `runNested` 与 `judge`（过渡期也以嵌套调用执行函数），14 号票只换判定对象与单次允许作用域。
- 2026-12-08：用户确认 D1–D5 全部按推荐答案定案，三处字面差异一并确认。设计改为 approved，ADR 0030 改为 accepted（implementation partial），规格同步修订 BR-48 第三类、调试会话常驻附着与跨进程 iframe 的结论。本票据此关闭。

Closed: true
