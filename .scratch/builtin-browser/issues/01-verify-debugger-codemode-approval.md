# 01: 验证：调试通道、后台网页、pi-codemode、执行中途审批

**What to build:** 用最小的一次性原型实测规格里四项只读代码得出的结论，每项留下可复查的证据。本票不交付用户可见功能，原型代码不进入产品。任何一项不成立时，在本票写明现象和修订建议并停下，由用户决定怎样修订规格和受影响的票。

**规格场景:** [spec](../spec.md) 的“实施顺序与验证票”第 1、2、4、5 项，以及 Further Notes 里对应的回退方向。

**设计依据:** [设计树与采纳记录](../grilling.md)；[TS 版复用](../research/browser-use-pi-reuse.md)第 4 节列出的 CDP 命令；[pi-codemode](../research/pi-codemode.md)的打包要求与未核实项；[Coko 现有的接入点](../research/coko-integration-points.md)第 5、7 节。

**文档影响:** 无正式文档改动。证据按[证据模板](../../../docs/templates/evidence.md)保存在本功能目录的 evidence 下。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] 页面感知模块用到的每一条页面级 CDP 命令，在 Electron 41 里 `<webview>` 的进程内调试会话上逐条实测，记录可用与不可用的清单；不可用的给出等价做法。
- [x] 调试会话附着期间用户仍能正常操作该网页；按需附着、空闲分离可行。顺带记录打开开发者工具与调试会话是否互斥。
- [x] 网页保持挂载但不在前台（所在 tab 未选中、右栏收起、窗口处于后台模式）时，读取可访问性树、执行页面内 JS、截图三者的结果是否正常；不正常的记录现象。
- [x] `@earendil-works/pi-codemode` 能从仓库使用的包源安装到与现有 pi 包相同的版本；在以 Electron 内置 Node 运行的 Sidecar 里能执行一段调用宿主函数的脚本，并返回文本与图片输出。
- [x] 同一段脚本在打包后的 Sidecar 里同样能执行，记录 wasm 文件与工作线程入口作为额外资源的放置方式。
- [x] 脚本里的嵌套函数调用能否经 pi 的嵌套工具调用入口进入现有的权限判定与审批：判定为询问时脚本暂停、出现 Approval Request，允许后继续、拒绝后那一步抛错。记录外层调用占用执行槽与超时计时的实际表现。不可行时写明原因，确认“给工具执行上下文增加审批入口”的回退方向。
- [x] 每一项的证据写明对象版本、精确命令或操作、环境、结果和限制；区分已验证与未验证。
- [x] 四项结论汇总到本票 Comments，并标出需要修订规格的地方。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-07：验收项已执行，证据见 [01 验证记录](../evidence/01-verify-debugger-codemode-approval.md)，原型在 [evidence/01/](../evidence/01/)。四项结论：
  - **第 1 项（CDP 命令）成立。** 清单里的页面级命令在 `<webview>` 的 `webContents.debugger` 上全部可用；附着期间用户操作正常，按需附着、空闲分离可行（附着加一次求值 < 1 ms，旧 objectId 随分离失效），开发者工具与调试会话不互斥。两个前提：窗口不在前台时 `Input.insertText` 要先用 CDP 鼠标点击输入框才生效（JS focus、`DOM.focus`、焦点模拟都无效）；页面级会话能经 `Target.attachToTarget` 附着到应用主窗口页面并执行 JS。
  - **第 2 项（后台网页）部分成立。** 读取可访问性树与执行页面 JS 在所有摆法下正常；截图只在网页保持非零尺寸、在视口内的布局时正常（被盖住、opacity 0、容器 1px 都可以）。`display: none`、`visibility: hidden`、容器宽 0（右栏收起）、移出视口时 `Page.captureScreenshot` 与 `capturePage` 一直不返回；规格回退方向里的“请求重绘后重试”实测无效。截图前临时恢复显示可行（约 130 ms）。
  - **第 4 项（pi-codemode）成立。** 仓库包源能装 1.4.0；在 Electron 内置 Node 下执行调用宿主函数的脚本并返回文本与图片；按 Sidecar 的 tsdown 配置打包、并在打包产物的 Coko 二进制下同样可行。放置方式：`codemode-worker` 作为 Sidecar 的额外入口，`quickjs.wasm` 复制进 `dist/sidecar`，创建沙箱时显式传入。依赖已撤回，由实现票加入。
  - **第 5 项（执行中途审批）成立。** 嵌套调用经 `runToolCall` 走运行时的 hook 链：询问时脚本暂停并出现 Approval Request，允许后继续，拒绝后那一步在脚本里抛错，暂停与无反馈拒绝的语义与直接调用一致；外层调用在审批等待期间占着执行槽；统一超时会把等待计入并取消审批，外层关闭统一超时、自管时限并在审批期间暂停计时可行。前提是运行时在工具执行上下文里提供“以本 Run 的 hook 链执行嵌套调用”的入口（目前工具拿不到），不需要新增审批类型。
- 2026-12-07：第 2 项部分成立，按本票要求停下，未关闭，等用户裁决规格修订。修订建议：
  1. Further Notes 的回退方向“截图失败时请求重绘后重试”改为布局约束：渲染层隐藏不在前台的网页（未选中的 tab、右栏收起、其他 Session）时保持网页容器非零尺寸并留在视口内（叠放在前台网页之下或 opacity 0），不用 `display: none`、`visibility: hidden`、零尺寸或移出视口；或在截图前临时恢复显示。BR-10 不必降级。浏览器函数对截图须自设超时。影响 03（设计）、04（右栏多实例 tab）、08（保持挂载与恢复）、13（截图等其余页面函数）。从未加载、尺寸为 0 的网页按 BR-11 先加载再操作。
  2. 原始 CDP 拒绝名单（16 号票）须覆盖 `Target` 域的附着与发现命令（至少 `attachToTarget`、`getTargets`、`attachToBrowserTarget`）及 `Browser` 域，否则脚本能附着到应用主窗口页面。规格可把“拒绝 Target 与 Browser 域”写成确定条目，而不是全部留给设计阶段。
  3. 实施决定“权限”一节写明：嵌套调用的入口由运行时经工具执行上下文提供，调用 pi 的 `runToolCall` 走本 Run 的完整 hook 链；嵌套函数在注册表中登记但不提供给模型；审批卡与外层工具卡的对应关系由设计确定。12 号票的 `bu.type` 按“点击 → 插入 → 读回校验”实现。
  4. 可选：跨进程 iframe 经页面级会话的 `Target.setAutoAttach(flatten)` 读得到，v1 已知限制可在设计阶段重新评估。
