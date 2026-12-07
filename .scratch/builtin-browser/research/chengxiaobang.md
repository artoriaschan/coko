---
kind: reference
description: "程小帮 2.1.5 解包产物中内置浏览器的实现：node_repl 脚本工具、随包 browser-control 插件与后端桥接的三层叠加，webview 容器、进程内调试通道、站点黑名单与分级审批、Chrome 数据导入。"
lifecycle: active
---

# 程小帮 2.1.5 的内置浏览器实现

核查日期：2026-12-07。研究材料，未批准为 Coko 设计，未实施。只读检查本机 chengxiaobang 仓库（`9ce804ed`）中 `decompiled/v2.1.5/` 的静态逆向产物，对应 2026-12-01 的 macOS arm64 发行包。文件后缀是 `.ts`，内容是编译后的 JavaScript。没有运行程小帮。证据路径相对 `decompiled/v2.1.5/`。

三处没有提取出来，看不到：browser-control 的 `SKILL.md` 和 `browser.mjs`（只在 `metadata/resources-inventory.tsv:62-67` 登记了文件）、渲染层 JS、`readPageInPage` 与 `BrowserTaskFeedback` 的源码。所以“有没有斜杠命令或按钮”不能完全排除。

## 一句话结论

没有给模型单独注册浏览器工具，而是三层叠加：一个常驻的 JS 编排工具，一个随包 skill 加 Shell 命令行，最底下是后端 WebSocket 桥接。页面用渲染层的 `<webview>` 承载。站点控制只有服务端下发的黑名单，没有按站点许可。

## 1. 集成形态

- 后端内置工具 `node_repl` 每轮都注册，里面带 `browser.*` SDK（`backend/modules/src/tools/registry.ts:31`、`backend/modules/src/tools/javascript/node-repl-tool.ts:7`）。
- 随包插件 browser-control：一个 skill 加 `cxb browser <op>` 命令行，经 Shell 调用，39 个子命令，`requires:"desktop"`（`shared/src/builtin-commands.ts:25-39`）。桥接连上时才自动激活（`backend/modules/src/main.ts:537-540`）。
- 两条路都汇到后端的 BrowserBridgeService，再分发给执行器：用户自己 Chrome / Edge 里的扩展，或 Electron 主进程的内置浏览器（`backend/modules/src/api/routes/browser.ts:15-56,72-89`）。
- skill 负责使用说明和命令行，真正的执行在后端桥接。

## 2. 用户显式调用

没找到浏览器专用的斜杠命令、@ 或会话级开关。能确认的入口：

- 设置里的全局开关“内置浏览器控制”和“完整 CDP”（`backend/modules/src/api/routes/browser.ts:8-11`）。
- 用户在内置浏览器里给网页元素做注释，注释作为附件进消息，带 `url` 和 `elementLabel`（`shared/src/message.ts:31-33`）。
- 渲染层在消息前拼一段约 14K 字符的浏览器环境块，内容看不到（`shared/src/slash-command.ts:50`）。

模型靠系统提示（先 WebSearch，需要真实页面时才开浏览器，`backend/modules/src/agent/system-prompt.ts:163`）、WebFetch 遇到登录页时的提示（`backend/modules/src/tools/web-fetch.ts:22`）、`node_repl` 的工具描述知道该用浏览器。

## 3. 给模型的工具形态

两种都有，都不是离散工具。

- 写脚本：`node_repl` 里有类 Playwright 的 API，`tab.read/snapshot/screenshot/goto/clickAt/drag/fillForm/viewport…`，以及 `getByRole/getByText/locator().click/fill/isVisible…`。脚本里不能做页面求值、原始 CDP 和上传（`backend/modules/src/tools/javascript/sdk-prelude.ts:11`、`browser-sdk.ts:152-262`、`browser-script-tool.ts:4`）。
- 命令行：`cxb browser read|click|fill|js|cdp|upload…`。
- 每个页面操作都必须显式带 `--tab`（`browser-script-tool.ts:54-56`）。

页面状态三种表示：`read` 在隔离 world 注入脚本采集正文、链接和可交互元素，元素用 `e#` 引用并附中心坐标（`desktop-main/modules/src/main/builtin-browser/injected-bridge.ts:62-70`、`format.ts:4-15,98-180`）；`snapshot` 用 `Accessibility.getFullAXTree`，覆盖跨域 iframe，引用形如 `s1e3`（`cdp-snapshot.ts:308,321-330,374`）；截图可标注元素。

按 `format.ts` 的拼装代码复原的示例（不是运行时截获）：

```
tab_id=b1 title "示例" URL=https://example.com/
snapshot #2, viewport 1280x720 (CSS px, dpr=2), scroll 0/2400px. …
--- Page text ---
…
--- Interactive elements (ref works with click / fill / press) ---
[e3] @(640,88) 320x36 <input> type=text placeholder="搜索"
[e4] @(820,88) 64x36 <button> 搜索
```

## 4. 按需加载

浏览器能力不走 ToolSearch。`node_repl` 常驻，描述里明写 “no ToolSearch required”（`node-repl-tool.ts:12`）。按需加载的只有 skill 本身。

## 5. 页面容器与进程划分

- 容器：渲染层右侧面板里的 `<webview>`，partition 是 `persist:chengxiaobang-browser`，主进程只认领它的 guest webContents（`desktop-main/modules/src/main/builtin-browser/view-manager.ts:9,79-85,173-229`）。
- 协议：Bun 后端在 `127.0.0.1:17321` 起 WebSocket 服务端，Electron 主进程和 Chrome 扩展一样作为客户端连上来，hello 里带 token（`backend/modules/src/browser/browser-bridge.ts:867-898`、`builtin-browser/bridge-client.ts:159-175`）。
- 消息粒度：一个高层动作一次往返（`shared/src/browser.ts:95-145`）。原始 CDP 只有 `BrowserCdp` 这个工具，一次透传一个方法。
- 后台：后台桌面任务默认路由到内置浏览器（`browser-bridge.ts:262-264`）；截图用 `fromSurface`，失败时只请求重绘（`executor.ts:913-929`）；被卸载的标签页会原地重挂，页面重新加载（`executor.ts:1879-1882`）；前提是应用窗口开着（`executor.ts:367-370`）。

## 6. CDP 用法

- 用 `webContents.debugger`，不开远程调试端口。按需 attach，空闲 1.5 秒自动 detach，连续命令放宽到 5 秒（`builtin-browser/cdp-session.ts:5-6,485`）。
- 跨域 iframe 用 `Target.setAutoAttach` 的 flatten 模式接管（`cdp-session.ts:799`）。没有用到浏览器级的 `Target.createTarget`。
- 输入：鼠标走 `Input.dispatchMouseEvent`（`cdp-input.ts:41`）；主框架的键盘走 `webContents.sendInputEvent`（`:203-210`）；跨域 iframe 里的键盘走 `Input.insertText/dispatchKeyEvent`（`:228-235`）；调试器不可用时退回页面内注入的合成事件（`executor.ts:11,1181-1200`）。

## 7. 站点策略与权限

- 黑名单：服务端下发，规则是主机名加路径前缀加联系人，子域名同样命中，每 10 分钟刷新（`shared/src/browser-site-policy.ts:22-29,83-97`）。
- 没有白名单、按域名审批、敏感站点类别。协议只放行 http(s) 和本地的 html / htm / svg 文件（`desktop-main/modules/src/main/navigation.ts:29-37`）。
- 审批按工具或子命令分级：`node_repl` 每次调用按中风险审批，手动审批模式下需要人工确认，智能审批模式下放行（`backend/modules/src/tools/approval-policy.ts:80-81`）；Shell 子命令中观察类免审批、交互类要审批（`:1125-1170`）；`cdp` 按方法分级，读 Cookie 类要问用户，未开“完整 CDP”时直接拒绝（`backend/modules/src/browser/cdp-policy.ts:4-62`）。
- 没有密码框或支付的硬性禁止。

## 8. 登录态与数据

- 一个全局持久的 partition，所有会话共用（`desktop-main/modules/src/main/main.ts:209-217`）。
- 导入只支持 Chrome，取最近使用的那个 profile（`browser-data/chrome-profile.ts:55-94`）。Cookie 解密：macOS 从钥匙串取 “Chrome Safe Storage”，经 PBKDF2 派生后做 AES-128-CBC；只认 v10 格式，v20 和分区 Cookie 跳过，最多 10 万行（`browser-data/chrome-cookies.ts:35,60,84,107,150,330`）。另导入 localStorage 和历史记录。
- 用户在界面上主动触发；清除分“全部”和“仅缓存”两档（`desktop-main/modules/src/main/browser-ipc.ts:79-117,297-323`）。

## 9. 网页特殊行为

- 下载自动存到下载目录（`builtin-browser/downloads.ts:142-170`）。
- JS 对话框开着时挡住后续命令并返回 `DIALOG_OPEN`，由 `dialog` 工具接受或关闭（`executor.ts:1459-1493,1838-1850`）。
- 弹窗：agent 操作期间改成在当前页跳转，其余情况开新标签页（`view-manager.ts:453-487`）。
- 上传走 `DOM.setFileInputFiles` 或拦截文件选择框（`builtin-browser/cdp-files.ts:8,38`）。

## 10. 多标签页与归属

- 标签页按会话归属，子 agent 的标签页挂在父会话的面板上（`shared/src/browser.ts:112-117`）。操作别的会话的标签页会报错（`executor.ts:212-235`）。
- 每个标签页的命令排队串行（`executor.ts:179,285-311`）。agent 操作时在页面里注入活动浮层（`executor.ts:384-397`）。没找到锁定或接管机制。

## 11. 提示注入与敏感信息

浏览器输出里没有不可信内容的标记。网络日志会把查询串里的 token / sid 等参数脱敏（`backend/modules/src/browser/network-redaction.ts:4-11`）。

## 12. 动作后的回执

- click、click_at 和带 Enter 的按键之后有 400 毫秒的观察窗口，看是否发生导航或下载，最多再等 8 秒加载完成（`executor.ts:117-126`、`post-action.ts:4-6,101-118`）。
- 某次写操作可能已发出时，后续对同一目标的写入会被挡住，直到先重新观察（`backend/modules/src/tools/javascript/script-session.ts:75-94`）。

## 对 Coko 有什么意义

- 印证了：CDP 走 `webContents.debugger` 不开端口；一个高层动作一次往返；网页按会话归属并排队串行；登录态全局一份；Chrome cookie 的解密方式。
- 供设计阶段采用：调试器按需附着、空闲即分离；跨进程 iframe 在页面级调试会话里接管；动作后留观察窗口；写操作结果不确定时先重新读页面。
- Coko 与它不同的选择见 [问答记录](../grilling.md)。

## 验证范围

静态逆向产物的只读检查。运行时行为没有验证，Windows 行为只有跨平台后端分支作为证据。
