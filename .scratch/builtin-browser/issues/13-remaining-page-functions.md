# 13: 其余页面函数

**What to build:** 补齐脚本里除原始 CDP 之外的页面函数：在页面里执行一段 JS、等待条件成立、读取可访问性节点列表、按坐标点击、向焦点输入、按键、滚动、截图、读取 console 输出。截图作为图片返回给模型，模型不支持图片时只有截图报错。Agent 的脚本运行期间页面弹出的对话框，内容出现在触发它的那次函数的回执里。

**规格场景:** [spec](../spec.md) 的 BR-19 的回执部分、BR-29 的 `page.evaluate`、`waitFor`、`snapshot`、`clickAt`、`typeText`、`pressKey`、`scroll`、`screenshot`、`console`、BR-32、BR-35 的 `page.typeText` 部分、BR-36、BR-38 的图片部分；AC-16 的截图部分、AC-17、AC-27 的 `page.typeText` 部分、AC-36 的“confirm 内容出现在脚本回执里”、AC-39 的 `evaluate` 与 `console` 部分、AC-44。

**设计依据:** 03 号票的设计提案中页面内 JS 的执行上限数值；[TS 版复用](../research/browser-use-pi-reuse.md)第 8 节可移植的页面函数；[pi-codemode 研究](../research/pi-codemode.md)里参数经 JSON 往返与图片输出的说明。

**文档影响:** 内置浏览器子系统文档补全函数说明，写明与 browser-use 写法的两处差异：`page.evaluate` 与 `page.waitFor` 只接受代码字符串，截图经图片输出返回。

**Blocked by:** 12 Agent 读页面状态并按 id 点击、输入

**Status:** ready-for-agent

- [x] `page.evaluate(code, arg?)` 在页面里执行代码字符串并返回可序列化的结果；传入函数对象时抛错并说明只接受字符串；永不返回的同步循环在上限时间后抛错，脚本其余部分照常执行，网页仍可操作（AC-44、AC-39 的对应部分）。
- [x] `page.waitFor(code, {timeoutMs}?)` 在条件成立时返回，超时抛错。
- [x] `page.snapshot()` 返回可访问性节点的结构化列表。
- [x] `page.clickAt`、`page.typeText`、`page.pressKey`、`page.scroll` 作用于真实页面；`page.typeText` 在焦点位于密码框时不执行并返回提示（AC-27 的对应部分）。
- [x] `page.screenshot()` 的图片作为工具结果里的图片返回；一次调用超过 4 张时只返回 4 张并在结果里说明（AC-16 的截图部分）。
- [x] 当前模型不支持图片输入时 `page.screenshot()` 抛错并说明原因，同一脚本里的其他函数正常（AC-17）。
- [x] `page.console()` 返回该网页自上次读取以来的 console 输出，含级别；没有新输出时返回空（AC-39 的对应部分）。
- [x] 脚本运行期间页面出现的 JS 对话框被自动接受，内容出现在触发它的那次函数的回执里（AC-36 的对应部分）。
- [x] 网页不在前台时截图与读取的表现符合 01 号票的结论；不成立的部分按规格的回退方向处理并记入子系统文档。
- [x] 测试：真实 Sidecar 覆盖 AC-16 的截图部分与 AC-17；Electron E2E 用本机静态页覆盖 AC-39 的对应部分、AC-44 与对话框回执；执行端的单元测试覆盖 `page.typeText` 的密码框限制。
- [x] 为模型可见的函数回执建立独立维护的输出快照。实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：协议 `BrowserFunction` 加 `page.evaluate` / `waitFor` / `snapshot` / `clickAt` / `typeText` / `pressKey` / `scroll` / `screenshot` / `console` 九项，错误码加 `timeout`；`browser.call.result` 成功时另带 `images?: BrowserImage[]`（`{ data, mimeType, width, height }`）与 `dialogs?: BrowserDialog[]`（`{ type, message, defaultPrompt? }`），与设计第 2 节同名同结构。main：`executor.ts` 分派九个函数并实施各自上限（evaluate 单次 5 秒、结果 ≤ 1 MB；waitFor 缺省 10 秒、每 100 ms、不超过剩余时限；截图 5 秒）；一次请求第一次取得网页容器时丢弃积下的对话框，结束时取出期间的随结果交回（`takePageDialogs`）；`PageHost` 加 `takeDialogs` / `takeConsole` / `capture`。`perception/ax.ts` 加 `clickAt` / `typeText` / `pressKey` / `scroll`，与 `bu.*` 共用抽出的 `observe`（动作后的观察与回执）；`typeText` 先读焦点（穿过 shadow root 与同源 iframe），密码框以 `PerceptionError('password-field', PASSWORD_FIELD_TEXT)` 拒绝。`browser-guest.ts` 加 console 缓冲（`console-message`，1000 条 / 256 KB / 单条 4 KB）与 `takePageConsole`；`surface.ts` 的截图用 `capturePage` 缩到长边 ≤ 1568、JPEG 80。Sidecar：`BrowserPort.call` 返回 `BrowserCallAnswer { value, images?, dialogs? }`；`browserGlobals` 加九项；`page.evaluate` / `page.waitFor` 的 `code` 不是字符串时直接抛错不发请求；截图与对话框行在宿主一侧收集，`formatBrowserResult` 把对话框行排在脚本输出之后、返回值之前，截图排在 `image()` 之前，合计至多 4 张；`ContextScope.model.images` 取自模型注册表的 `input`，不含 image 时 `page.screenshot()` 抛 BR-36 的句子；`details` 加 `images`、`dropped`；工具说明加九个函数与对话框一句。
  - 实测结论（写进子系统文档）：`Runtime.evaluate` 带 `timeout` 时 V8 在 5 秒后中止同步死循环，Electron 的 `sendCommand` 以 “Internal error” 拒绝而不是返回 `exceptionDetails`，执行端按耗时判为 `timeout`；之后页面照常求值。未打包运行时 Electron 往网页 console 写一条安全警告。右栏未打开、网页未选中时截图照常返回（1568×980）。
  - `apps/desktop/src/main/browser/executor.test.ts`：16 例通过（新增 9 例：`page.typeText` 密码框不发输入事件、四种坐标与按键动作的输入事件与回执快照、evaluate 取值 / 函数调用 / 页面异常 / 终止、evaluate 的 Internal error 判超时、waitFor 成立与超时、snapshot、截图与 5 秒上限、console 读后清空与对话框只交回执行期间的、非法参数不碰网页）。变异检查：去掉 typeText 的密码框判断、去掉执行前丢弃旧对话框、去掉 Internal error 的超时判断时对应 3 例失败，已还原。`apps/desktop/src/main/browser/` 合计 3 文件 31 例通过。
  - `tests/integration/sidecar-browser-tool.test.ts`（真实 Sidecar + 真实 pi-codemode，faux 模型）：15 例通过（新增 3 例：AC-16 截图部分——6 次截图模型收到 4 张、下一次请求上下文里 4 张、说明行与 `dropped`；AC-17——模型不接受图片时截图抛错不发请求、同脚本 `bu.state` 正常；其余函数参数原样到达 main、函数对象被拒不发请求、对话框写进结果）。变异检查：去掉模型图片判断、对话框行、`dropped` 标记时 3 例失败，已还原。涉及 browser 与上下文的另 10 个集成文件、`apps/server/src/application/context`、`packages/agent/src/tools`、`apps/desktop/src/main` 合计 53 文件 406 例通过。
  - Electron E2E（`COKO_E2E_BACKGROUND=1`，globalSetup 的 `pnpm run package` 产物）`builtin-browser-agent.e2e.test.ts` 新用例，本机静态页：`page.evaluate` 读标题、`page.console` 读到页面的两行（info、warning）再读为空（AC-39 的对应部分）；函数对象被拒；`(() => { while (true) {} })()` 约 5 秒后抛错，随后 `page.evaluate('(n) => n + 1', 41)` 得 42（AC-44）；`page.clickAt` 点按钮弹出 confirm，被接受、页面得到 true、结果里有 `[dialog] page.clickAt: confirm "Delete the draft?" (accepted)`（AC-36 的对应部分）；点击文本框后 `page.typeText` 输入、`pressKey('Tab')` 到密码框后 `page.typeText` 被拒且值为空；滚动、`waitFor`、`snapshot`；右栏未打开时对未选中的网页截图，JPEG 的 SOF 尺寸与回执一致。与 `builtin-browser`、`builtin-browser-sessions` 同跑 3 文件 10 例通过，前台 0 次、Dock 0 次。
  - 输出快照（手写、独立维护）：新增 `tests/fixtures/browser-tool/page-receipts.txt`（坐标与按键回执）、`screenshots.txt`、`evaluate-and-dialog.txt`；`tool-description.txt` 更新。
  - `pnpm exec tsc -b`、`pnpm run lint`、`pnpm run check:docs` 通过；改动文件经 oxfmt（`pnpm run format:check` 余下 6 个文件为基线既有：`docs/ui/*.html` 与 `process-timeline.css`，本票未改）。
  - 文档影响：`docs/subsystems/builtin-browser.md` 函数表加九行，新增「其余页面函数」小节（与 browser-use 写法的两处差异：`page.evaluate` / `page.waitFor` 只接受代码字符串、截图经图片输出返回；evaluate 的求值方式与两种超时、截图的尺寸格式与上限及模型不接受图片、网页不在前台时的表现与未实现的回退、坐标按键与密码框、console 缓冲、对话框回执），跨进程 iframe 限制补 snapshot / evaluate / 截图 / clickAt，嵌套调用段补 `images` / `dialogs`，结果段补图片块与 `details`，结构入口与验证清单；`packages/protocol/README.md` 函数名、成功回答的新字段与 `timeout`；`docs/README.md` 摘要；`docs/tech-stack/agent-runtime.md` 浏览器一行。
  - 与设计的差异：(a) 截图用 Electron `capturePage` 加 `nativeImage` 缩放与 JPEG 编码，不是 `Page.captureScreenshot`（01 号证据两者在隐藏布局下表现相同；缩放后只留 1x 位图，尺寸与 JPEG 一致）。(b) 丢弃说明沿用 11 号票的 `[<n> images dropped: at most 4 per call]`（截图与 `image()` 合计 4 张，截图在前），不是设计示例里的 “screenshots”。(c) 对话框写成标记块内的 `[dialog] <函数>: …` 行，排在脚本输出之后、返回值之前，而不是插进各函数的返回值（返回值多为结构化数据）；工具卡（18 号票）可读结果文本，`details` 没有逐函数的对话框。(d) `page.evaluate` 的页面异常用 `invalid-argument`，结果超 1 MB 同样；新增错误码只有设计已列的 `timeout`。(e) `page.evaluate` 用 REPL 方式求值并在结果是函数时以 arg 再调用一次（函数表达式会被求值两次，有副作用的逗号表达式等边角情形不处理）。(f) `details.calls` 仍不含 `site` 与 `navigatedTo`；读取类函数完成时的站点再复核（设计第 3 节第 6 步）本票没有加。(g) `page.snapshot` 没有大小上限（节点数组随页面增长，受文本输出截断约束）。(h) 截图前临时恢复显示未实现，理由见设计“截图前临时恢复显示的协议”。
  - 合并集成分支（含 14、15、16 号票）：执行端的 `current()` / `perceive` 先取容器（`hostOf`，丢弃旧对话框）再做 14 号票的站点复核 `sameSite`；`page.cdp` 也经 `hostOf`，期间弹出的对话框同样随结果交回；Sidecar 的嵌套调用沿用 14 号票的站点重判循环，循环内取出完整回答（`BrowserCallAnswer`）收集截图与对话框行，交给脚本的仍是 `value`。合并后 `tsc -b`、`lint`、`check:docs` 通过；`apps/desktop/src/main/browser`、`packages/agent/src/tools`、`packages/agent/src/policy`、`apps/server/src/application/context` 与 browser 相关 6 个集成文件合计 39 文件 526 例通过；E2E `builtin-browser-agent`、`builtin-browser-cdp`、`builtin-browser` 3 文件 10 例通过，前台 0 次、Dock 0 次。
  - 给后续票的接口：执行端的 `within()`（上限到时以 `timeout` 失败）可供其他函数复用；18 号票的工具卡缩略图读工具结果里的图片块（`content` 中 `type: 'image'`，至多 4 张）与 `details.images` / `details.dropped`；17 号票的内置 Skill 可引用工具说明里的函数清单与子系统文档的「其余页面函数」。
  - 未验证：真实模型；可见窗口、真实指针与原生对话框是否闪现；窗口最小化、被遮挡或在其他桌面空间时的截图；跨站 iframe 里焦点的密码框判断（已知限制）；`page.pressKey` 的 macOS 编辑命令（如 Meta+A 全选不附 `commands`）；`desktop-release` 与 package-smoke E2E 未运行；Windows。

Closed: true
