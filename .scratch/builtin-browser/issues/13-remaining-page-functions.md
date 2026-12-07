# 13: 其余页面函数

**What to build:** 补齐脚本里除原始 CDP 之外的页面函数：在页面里执行一段 JS、等待条件成立、读取可访问性节点列表、按坐标点击、向焦点输入、按键、滚动、截图、读取 console 输出。截图作为图片返回给模型，模型不支持图片时只有截图报错。Agent 的脚本运行期间页面弹出的对话框，内容出现在触发它的那次函数的回执里。

**规格场景:** [spec](../spec.md) 的 BR-19 的回执部分、BR-29 的 `page.evaluate`、`waitFor`、`snapshot`、`clickAt`、`typeText`、`pressKey`、`scroll`、`screenshot`、`console`、BR-32、BR-35 的 `page.typeText` 部分、BR-36、BR-38 的图片部分；AC-16 的截图部分、AC-17、AC-27 的 `page.typeText` 部分、AC-36 的“confirm 内容出现在脚本回执里”、AC-39 的 `evaluate` 与 `console` 部分、AC-44。

**设计依据:** 03 号票的设计提案中页面内 JS 的执行上限数值；[TS 版复用](../research/browser-use-pi-reuse.md)第 8 节可移植的页面函数；[pi-codemode 研究](../research/pi-codemode.md)里参数经 JSON 往返与图片输出的说明。

**文档影响:** 内置浏览器子系统文档补全函数说明，写明与 browser-use 写法的两处差异：`page.evaluate` 与 `page.waitFor` 只接受代码字符串，截图经图片输出返回。

**Blocked by:** 12 Agent 读页面状态并按 id 点击、输入

**Status:** ready-for-agent

- [ ] `page.evaluate(code, arg?)` 在页面里执行代码字符串并返回可序列化的结果；传入函数对象时抛错并说明只接受字符串；永不返回的同步循环在上限时间后抛错，脚本其余部分照常执行，网页仍可操作（AC-44、AC-39 的对应部分）。
- [ ] `page.waitFor(code, {timeoutMs}?)` 在条件成立时返回，超时抛错。
- [ ] `page.snapshot()` 返回可访问性节点的结构化列表。
- [ ] `page.clickAt`、`page.typeText`、`page.pressKey`、`page.scroll` 作用于真实页面；`page.typeText` 在焦点位于密码框时不执行并返回提示（AC-27 的对应部分）。
- [ ] `page.screenshot()` 的图片作为工具结果里的图片返回；一次调用超过 4 张时只返回 4 张并在结果里说明（AC-16 的截图部分）。
- [ ] 当前模型不支持图片输入时 `page.screenshot()` 抛错并说明原因，同一脚本里的其他函数正常（AC-17）。
- [ ] `page.console()` 返回该网页自上次读取以来的 console 输出，含级别；没有新输出时返回空（AC-39 的对应部分）。
- [ ] 脚本运行期间页面出现的 JS 对话框被自动接受，内容出现在触发它的那次函数的回执里（AC-36 的对应部分）。
- [ ] 网页不在前台时截图与读取的表现符合 01 号票的结论；不成立的部分按规格的回退方向处理并记入子系统文档。
- [ ] 测试：真实 Sidecar 覆盖 AC-16 的截图部分与 AC-17；Electron E2E 用本机静态页覆盖 AC-39 的对应部分、AC-44 与对话框回执；执行端的单元测试覆盖 `page.typeText` 的密码框限制。
- [ ] 为模型可见的函数回执建立独立维护的输出快照。实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
