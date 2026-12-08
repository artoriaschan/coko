---
kind: reference
description: "当前的内置浏览器：右栏浏览器页的工具栏、地址栏规则、加载中与加载失败、tab 标题，网页容器的持久分区与登录态、设置里的清除浏览数据，地址限制（只允许 http(s)、拒绝 Sidecar 端口）及其在主进程的实施。修改浏览器页、网页容器的收紧或地址规则前查阅。"
lifecycle: active
---

# 内置浏览器

本文说明右栏浏览器页当前的用户侧行为与地址限制。浏览器页是一个真实的网页容器（Electron `<webview>`），用户可以输入网址浏览、登录；每个 Session 有一个网页。Agent 目前不能读取或操作它，也没有浏览器脚本工具。

## 结构入口

| 位置 | 职责 |
| --- | --- |
| `apps/desktop/src/shared/browser-address.ts` | 地址规则：内置浏览器分区名、地址栏输入的补全与校验（`parseAddress`）、网页容器不能去的地址（`isBlockedUrl`）；main 与 renderer 共用 |
| `apps/desktop/src/main/browser-guest.ts` | 主进程收紧：附着校验与配置覆盖、网页容器的导航拦截、分区请求拦截、拦截通知；清除浏览数据 |
| `apps/desktop/src/main/window.ts` | 主窗口开启 `<webview>`，并对主窗口附着容器做校验；主窗口自身只停留在 `coko-app://app` |
| `apps/desktop/src/renderer/features/right-panel/browser-tab.tsx` | 浏览器页：工具栏、地址栏、加载与失败状态、提示、tab 标题 |
| `apps/desktop/src/renderer/features/settings/browser-section.tsx` | 设置的浏览器分区：清除浏览数据与确认 |
| `packages/i18n/src/dictionaries/domains/browser.ts` | 浏览器页与设置浏览器分区的文案（中英文） |

## 浏览器页

工具栏依次是后退、前进、刷新、地址栏和「在系统浏览器中打开」，几何见 [设计系统规格](../tech-stack/ui-design-system.md)。不提供 DevTools、书签、历史记录、页内查找、缩放、地址栏搜索与补全。

- **地址栏。** 回车提交。没有协议时补 `https://`（`localhost:5173` 这类“主机:端口”也按没有协议处理）；含空白或补完仍不是合法的 http(s) 网址时不导航，地址栏下提示“请输入以 http 或 https 开头的网址。”。其他协议不导航，提示“内置浏览器不能打开这个地址。”。继续输入清除提示，Escape 放弃未提交的输入并恢复当前网址。
- **按钮。** 后退、前进的可用状态跟随网页历史；还没有网页时只有地址栏可用。加载中刷新变为停止，地址栏左侧显示加载指示。「在系统浏览器中打开」把当前网址交给系统默认浏览器。
- **加载失败。** 主框架加载失败（含证书错误）时，网页区域显示“无法加载这个网页”、Chromium 给出的错误名（例如 `ERR_NAME_NOT_RESOLVED`）和「重试」；重试重新加载失败的网址。停止加载或被新导航取代不算失败。
- **tab 标题。** 右栏 tab 显示网页标题；页面没有标题（Chromium 以网址代替）时显示主机名；没有网页时显示“浏览器”。
- **每个 Session 一个网页。** 切换 Session 换一个网页容器。浏览器页不在前台（切到别的 tab 或关闭）时网页卸载，再打开是空白页；网页列表的保持与恢复尚未提供。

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

页面请求开新窗口目前一律拒绝。站点权限请求、下载、HTTP 认证和 JS 对话框尚未按内置浏览器规则收紧，沿用 Electron 对该分区的默认处理。

## 验证

- `apps/desktop/src/shared/browser-address.test.ts`：地址栏补全与校验、各协议与 Sidecar 端口的本机写法。
- `apps/desktop/src/renderer/features/right-panel/browser-tab.browser.test.tsx`：Browser Mode，网页容器用替身（`testing/fake-web-page.tsx`）；工具栏状态、提示、加载中与加载失败、中英文、明暗主题与 390px 宽度、键盘。
- `apps/desktop/src/renderer/features/settings/browser-section.browser.test.tsx`：Browser Mode，设置浏览器分区的文案、确认与取消、失败提示、中英文、明暗主题、390px 宽度与键盘。
- `apps/desktop/e2e/builtin-browser.e2e.test.ts`：真实 Electron 与本机静态页服务；地址栏浏览、tab 标题、按钮状态、地址拦截（地址栏与页面跳转）、容器配置与附着拒绝、cookie 跨重启、清除浏览数据后 cookie 与站点存储不再存在且网页重新加载。

## 延伸阅读

- [桌面工作台](workbench.md)：右栏 tab 容器、开始页与布局持久化。
- [整体架构](../tech-stack/architecture.md)：主窗口与 Sidecar 的访问认证。
