# 11: Agent 用脚本打开网页并读取基本信息

**What to build:** 浏览器脚本工具的全链路第一次贯通。模型调用 `browser` 工具并给出一段 JavaScript；脚本在隔离的虚拟机里运行，能新开网页、列出本 Session 的网页、导航、读取标题与网址，网页出现在右栏里。脚本碰不到本机的文件、网络和进程，每次调用都是全新的作用域。超时、用户中断、脚本报错和输出过长各有明确的结果。工具只在桌面应用的根 Session 里提供。本票不含页面感知与其余页面函数，也不含站点许可。

**站点许可之前的过渡行为:** 本票到 14 号票完成之间，`browser` 按未归类的宿主工具处理：每次调用都询问，只有 full-access 放行。这比最终行为更保守，14 号票换成站点许可。

**规格场景:** [spec](../spec.md) 的 BR-01、BR-02、BR-09（Agent 侧）、BR-10 的窗口关闭部分、BR-27、BR-28、BR-29 的 `tabs.*`、`page.goto`、`page.info` 与输出函数、BR-30、BR-31、BR-37（不含审批暂停计时）、BR-38 的文本部分、BR-39、BR-40、BR-49；AC-04、AC-12、AC-13、AC-14 的前两种情况、AC-15、AC-16 的文本部分、AC-18、AC-19、AC-23、AC-29 的 `page.goto` 部分、AC-41、AC-42。

**设计依据:** 03 号票的设计提案与 ADR；01 号票关于 pi-codemode 的证据；[pi-codemode 研究](../research/pi-codemode.md)；[脚本执行环境比对](../research/script-runtimes.md)。

**文档影响:** 内置浏览器子系统文档新增 Agent 侧：工具、脚本环境、限额、结果格式；[技术栈](../../../docs/TECH_STACK.md)记录新依赖 pi-codemode 及其打包资源；[架构](../../../docs/tech-stack/architecture.md)记录控制通道上的浏览器请求；[能力分工](../../../docs/tech-stack/agent-runtime.md)更新浏览器一行；协议包的说明补充新消息。

**Blocked by:** 01 验证：调试通道、后台网页、pi-codemode、执行中途审批；03 设计提案与 ADR；08 网页归属 Session、保持挂载与跨重启恢复

**Status:** ready-for-agent

- [ ] `browser` 工具的参数为 `code` 与可选的 `timeout_ms`；只在有主进程控制通道的根 Session 注册，Headless Run、Subagent 的 Run、没有主进程的 Sidecar 里不出现（AC-04）。
- [ ] 脚本在 pi-codemode 的虚拟机里作为 async 函数体执行；`require`、`fetch`、`process` 不存在（AC-12）；两次调用之间变量不保留（AC-13）。
- [ ] `tabs.open(url)` 新开网页并出现在本 Session 的右栏；`tabs.list()` 只列出本 Session 的网页并标出右栏选中的那个；`tabs.get(id)` 切换 `page` 指向的网页，用其他 Session 的网页 id 时抛错（AC-41）。
- [ ] `page.goto(url)` 导航，`page.info()` 返回标题与网址；`page` 默认指向的规则与没有网页时的报错符合 BR-30（AC-42）。
- [ ] `page.goto` 与 `tabs.open` 受地址限制约束（AC-29 的对应部分）。
- [ ] 同一 Session 的浏览器函数串行执行，含同一 Run 里并行发起的多次调用（AC-19）。
- [ ] 默认 60 秒，`timeout_ms` 最长 120 秒；纯计算的死循环与等待一个不返回的浏览器请求都以超时结束并保留已有输出（AC-14 的前两种情况）；用户中断 Run 时脚本立即终止，不再发出新的浏览器请求（AC-15）。
- [ ] 脚本抛错时结果含错误信息与脚本行号（AC-12）；文本输出超过上限时截断并给出全文路径（AC-16 的文本部分）。
- [ ] 工具结果里脚本输出整体位于固定的标记块内，块前有不可信声明；系统提示含对应的一句（AC-18）。
- [ ] 应用窗口关闭时浏览器函数报错并说明原因。
- [ ] 调用按 side-effect 记录；调用进行中 Sidecar 退出，重启后进入 Outcome Confirmation（AC-23）。
- [ ] 站点许可之前，调用按未归类的宿主工具询问；该过渡行为有用例覆盖，并在 14 号票里替换。
- [ ] QuickJS 的 wasm 与工作线程入口随 Sidecar 分发；对当前构建产物执行 smoke test，确认打包后的 Sidecar 能执行脚本。
- [ ] 测试：以真实 Sidecar 为主，集成测试的 harness 扮演主进程应答并记录浏览器请求，模型用 faux 脚本；主进程执行端的对应部分有单元测试；一条 Electron E2E 确认真实应用里脚本新开的网页出现在右栏。为模型可见的工具结果建立独立维护的输出快照或会话回放。
- [ ] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
