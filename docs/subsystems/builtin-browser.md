---
kind: reference
description: "当前的内置浏览器：右栏浏览器页的工具栏、地址栏规则、加载中与加载失败、多个网页 tab 与标题、页面请求的新窗口，网页容器的持久分区与登录态、设置里的清除浏览数据，地址限制（只允许 http(s)、拒绝 Sidecar 端口）及其在主进程的实施。修改浏览器页、网页容器的收紧或地址规则前查阅。"
lifecycle: active
---

# 内置浏览器

本文说明右栏浏览器页当前的用户侧行为与地址限制。浏览器页是一个真实的网页容器（Electron `<webview>`），用户可以输入网址浏览、登录；一个 Session 可以同时打开多个网页，每个网页是右栏的一个 tab。Agent 目前不能读取或操作它，也没有浏览器脚本工具。

## 结构入口

| 位置 | 职责 |
| --- | --- |
| `apps/desktop/src/shared/browser-address.ts` | 地址规则：内置浏览器分区名、地址栏输入的补全与校验（`parseAddress`）、网页容器不能去的地址（`isBlockedUrl`）；main 与 renderer 共用 |
| `apps/desktop/src/main/browser-guest.ts` | 主进程收紧：附着校验与配置覆盖、网页容器的导航拦截、分区请求拦截、拦截通知；清除浏览数据 |
| `apps/desktop/src/main/window.ts` | 主窗口开启 `<webview>`，并对主窗口附着容器做校验；主窗口自身只停留在 `coko-app://app` |
| `apps/desktop/src/renderer/features/right-panel/browser-tab.tsx` | 浏览器页（一个网页 tab）：工具栏、地址栏、加载与失败状态、提示、tab 标题、把页面请求的新窗口开成新 tab |
| `apps/desktop/src/renderer/features/settings/browser-section.tsx` | 设置的浏览器分区：清除浏览数据与确认 |
| `packages/i18n/src/dictionaries/domains/browser.ts` | 浏览器页与设置浏览器分区的文案（中英文） |

## 浏览器页

工具栏依次是后退、前进、刷新、地址栏和「在系统浏览器中打开」，几何见 [设计系统规格](../tech-stack/ui-design-system.md)。不提供 DevTools、书签、历史记录、页内查找、缩放、地址栏搜索与补全。

- **地址栏。** 回车提交。没有协议时补 `https://`（`localhost:5173` 这类“主机:端口”也按没有协议处理）；含空白或补完仍不是合法的 http(s) 网址时不导航，地址栏下提示“请输入以 http 或 https 开头的网址。”。其他协议不导航，提示“内置浏览器不能打开这个地址。”。继续输入清除提示，Escape 放弃未提交的输入并恢复当前网址。
- **按钮。** 后退、前进的可用状态跟随网页历史；还没有网页时只有地址栏可用。加载中刷新变为停止，地址栏左侧显示加载指示。「在系统浏览器中打开」把当前网址交给系统默认浏览器。
- **加载失败。** 主框架加载失败（含证书错误）时，网页区域显示“无法加载这个网页”、Chromium 给出的错误名（例如 `ERR_NAME_NOT_RESOLVED`）和「重试」；重试重新加载失败的网址。停止加载或被新导航取代不算失败。
- **tab 标题。** 每个网页 tab 显示自己网页的标题，随页面标题变化；页面没有标题（Chromium 以网址代替）时显示主机名；还没有网页时显示“浏览器”。溢出时的截断与全文 Tooltip 同其他右栏 tab。

## 多个网页

浏览器页是右栏的多实例页面（[工作台](workbench.md)的 tab 标识为 `browser:<实例>`），一个 Session 可以同时有多个网页 tab，各自独立导航。从开始页的浏览器入口（含「新标签页」打开的开始页）每次新开一个空白网页 tab 并选中，焦点在地址栏。排序、关闭、右键菜单（关闭其他、关闭右侧）和键盘操作与其他右栏 tab 一致；关闭网页 tab 即销毁它的网页。

当前 Session 的网页 tab 一直挂载在右栏正文里：未选中的网页铺在正文下层，不可见、不可交互（`inert`、`aria-hidden`），保持正文的尺寸，不用 `display: none`。切换 tab、排序、全屏、调整宽度与展开收起都只改样式，不移动网页容器在 DOM 中的位置（移动会让 `<webview>` 重新加载），所以网页不重新加载，滚动位置与表单内容保留。右栏收起时整栏按工作台的规则隐藏，网页仍保持加载。

尚未提供：切换 Session 时网页卸载，切回后是空白的网页 tab；网页列表与网址不持久化，应用重启后网页 tab 按右栏布局恢复为空白页。

## 新窗口

页面请求开新窗口（`window.open`、`target="_blank"` 的链接等）时不创建窗口。目标是 http(s) 且不指向 Sidecar 端口时，在同一 Session 的 tab 末尾新开一个网页 tab 加载目标，选中项不变；否则不打开，打开它的网页提示“内置浏览器不能打开这个地址。”。网页容器带 `allowpopups` 属性，否则 Chromium 在网页进程内直接让新窗口请求失败、到不了主进程；主进程的 `setWindowOpenHandler` 对所有请求返回拒绝，放行的目标经 IPC `coko:browser-open-window`（参数为发起容器的 webContents id 与网址）交给浏览器页新开 tab。

## 登录态与数据

网页容器固定使用持久分区 `persist:coko-browser`，cookie、站点存储和缓存保存在应用数据目录的 `Partitions/coko-browser` 下，所有 Session 与 Workspace 共用，与系统浏览器无关，应用重启后保留。登录由用户在网页里手动完成。

**清除浏览数据。** 设置 → 浏览器 →「清除浏览数据」，确认后由主进程（`clearBrowsingData`，IPC `coko:clear-browsing-data`，只接受主窗口主框架）清除该分区的全部浏览数据：cookie、站点存储（localStorage、IndexedDB、Cache Storage、Service Worker 等，即 `clearStorageData()` 的默认范围）与 HTTP 缓存，所有站点因此退出登录；随后重新加载该分区的全部网页容器（所有 Session 里已加载的网页）。不动网页列表、右栏布局和应用的其他数据（设置、会话、Secret 等不在这个分区）。结果以应用级提示给出；任一步失败时提示“未能清除浏览数据，部分数据可能仍在，请重试。”，网页同样重新加载，再次清除即可。取消确认不做任何事。

## 地址限制

网页容器只能访问 `http:` 与 `https:`；指向 Sidecar 当前监听端口的本机地址一律拒绝，本机其他端口可以访问。本机写法包括 `localhost` 与 `*.localhost`（含末尾的点）、`127.0.0.0/8`、`0.0.0.0`、`[::1]`、`[::]`、IPv4 映射的 IPv6 地址，以及 URL 解析规范化后的十进制、十六进制 IPv4。地址栏输入和页面自身的跳转都受限制，被拦下时网页留在原处，地址栏下显示“内置浏览器不能打开这个地址。”。

主进程分三层实施，不依赖 renderer 的校验：

1. **附着。** 主窗口附着 `<webview>` 时，只放行使用内置浏览器分区的容器（即浏览器页创建的容器），其余拒绝并记日志 `webview attach rejected`；放行时强制覆盖配置：去掉预加载脚本，关闭 Node 集成（含子框架与 Worker），开启上下文隔离、沙箱与 webSecurity，禁止不安全内容与嵌套 `<webview>`。
2. **页面导航。** 网页容器的 `will-navigate`（页面发起的主框架跳转）按地址规则拦截。`file:` 由 Chromium 在网页进程内直接拒绝、不产生导航事件；浏览器页按 Chromium 的控制台错误 `Not allowed to load local resource:` 识别并提示，页面引用 `file:` 子资源时同样会出现这条提示。
3. **请求。** 分区内全部 http(s) 与 WebSocket 请求中指向 Sidecar 端口的被取消，覆盖地址栏导航、重定向、子框架与脚本请求。

被拦下的主框架导航由主进程经 IPC `coko:browser-blocked`（参数为容器的 webContents id）通知浏览器页显示提示。Sidecar 重启换端口期间按新的就绪端口判断；重启前的端口已无人监听。

## 被拒绝或自动处理的网页行为

内置浏览器不提供以下能力。限制作用于内置浏览器分区里的全部网页容器，包括同一 Session 的其他网页。

| 行为 | 表现 | 实施 |
| --- | --- | --- |
| 站点权限请求（摄像头、麦克风、定位、通知、全屏等） | 一律拒绝，不出现授权框；`navigator.permissions.query` 也报告拒绝 | 分区的权限请求与权限检查处理器都返回拒绝，日志 `page permission denied` |
| HTTP 认证 | 不弹认证框，请求以未认证结束，页面显示服务器返回的内容（通常是 401 页面） | 网页容器的 `login` 事件不应答（Electron 默认取消），日志 `page http auth refused` |
| 下载（链接、`download` 属性、服务器的附件响应） | 不产生文件；网页区域顶部提示“内置浏览器不支持下载，可以在系统浏览器中打开这个网页。”，提示可以关闭，不遮挡工具栏 | 分区的 `will-download` 取消下载，日志 `page download blocked`，经 IPC `coko:browser-blocked`（种类 `download`）通知浏览器页 |
| JS 对话框（alert、confirm、prompt） | 不出现原生对话框，全部自动接受：confirm 返回 true，prompt 返回默认值（没有默认值时为空串），页面脚本继续执行 | 见下 |
| 离开页面时的确认（beforeunload） | 不拦住导航 | 网页容器的 `will-prevent-unload` 一律放行 |

JS 对话框经网页容器的调试会话接管：附着时主进程为容器开启 `disableDialogs`，Electron 自己不再弹原生消息框；容器创建后主进程附着 `webContents.debugger`，对 `Page.javascriptDialogOpening` 一律以 `accept` 应答，prompt 的应答文字取默认值。Electron 在网页的主世界里让 `prompt()` 直接抛错，所以调试会话还在每个新文档里注入一个替身，取默认值返回，并经调试会话的绑定报告内容（`runImmediately`，容器的首个网页同样生效）。调试会话在容器创建时即附着，首个网页加载期间弹出的对话框也由它接受。

对话框的类型与内容记在主进程里，按网页容器保留最近 50 条，供 Agent 的函数回执取用（`takePageDialogs`），同时写入日志 `page dialog accepted`（内容截到 200 字）。已知局限：网页容器的调试会话由主进程独占；接管失败（日志 `page dialog handling unavailable`）时对话框按 `disableDialogs` 立即返回，confirm 为 false，prompt 抛错。

## 验证

- `apps/desktop/src/shared/browser-address.test.ts`：地址栏补全与校验、各协议与 Sidecar 端口的本机写法。
- `apps/desktop/src/renderer/features/right-panel/browser-tab.browser.test.tsx`：Browser Mode，网页容器用替身（`testing/fake-web-page.tsx`）；工具栏状态、提示、加载中与加载失败、中英文、明暗主题与 390px 宽度、键盘。
- `apps/desktop/src/renderer/features/right-panel/browser-tabs.browser.test.tsx`：真实 App 的 Browser Mode，网页容器用替身；多个网页 tab 的打开与地址栏焦点、各自导航与标题、选中、排序、全屏与展开收起不重新挂载、关闭即销毁、新窗口成为新 tab。
- `apps/desktop/src/renderer/features/settings/browser-section.browser.test.tsx`：Browser Mode，设置浏览器分区的文案、确认与取消、失败提示、中英文、明暗主题、390px 宽度与键盘。
- `apps/desktop/e2e/builtin-browser.e2e.test.ts`：真实 Electron 与本机静态页服务；地址栏浏览、tab 标题、按钮状态、地址拦截（地址栏与页面跳转）、容器配置与附着拒绝、cookie 跨重启；权限请求、HTTP 认证、下载、JS 对话框与离开确认的处理；清除浏览数据后 cookie 与站点存储不再存在且网页重新加载；多个网页 tab、新窗口成为新 tab 与被拦截的新窗口目标、切换与排序及右栏布局变化不重新加载（以服务端请求数与容器 id 为判据）、关闭即销毁。

## 延伸阅读

- [桌面工作台](workbench.md)：右栏 tab 容器、开始页与布局持久化。
- [整体架构](../tech-stack/architecture.md)：主窗口与 Sidecar 的访问认证。
