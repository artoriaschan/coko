# 集成分支代码审查（308138a1...HEAD，2026-12-09）

## 用户裁定（2026-12-09）

1. iframe 站点：**按规格 BR-41 收紧**。只有与顶层网页主机名相同的 iframe 并入 `bu.state` 状态文本，其他 iframe 只显示一行 `[iframe <主机名>]`；原始 CDP 拒绝把命令发往主机名不同的 iframe（建隔离环境、在其执行上下文中求值、穿透读取 DOM 等）。设计 design.md 中“同进程即同站点”的说法随之更正。
2. 修复范围：**修安全与低成本项**。修 Standards 的 3 条硬违规、Spec 全部问题、`integration-followups.md` 的待审查项，以及低成本坏味（跨包重复、`browser:` 前缀与组合键 helper、pageId 正则统一、超时重复、effect 镜像、GLOSSARY 实现细节、测试注入时钟、仅供嵌套调用过滤与注册条件的重复）。存储边界（pages.json）与嵌套调用绕开调度器只在 ADR 0030 / 相关规范里补写理由与豁免，不迁移存储、不拆分 `browser-guest.ts`。

## Standards

## 内置浏览器分支审查（308138a1...HEAD）

### 硬违规（违反文档化规范）

1. **源码和测试依赖 `.scratch/` 才能读懂**，违反 `docs/DOCUMENTATION_SYSTEM.md:55`（`.scratch/` 外不得"要求读取其中的具体文件才能理解正文"）。
   - 42 个文件里有 95 处 `BR-xx`，这些编号只定义在 `.scratch/builtin-browser/spec.md`。
   - 另有"设计的限额表""设计 D3""01 号证据""测试接缝 2"等指代，只能去 `.scratch` 里查。
   - 例：`apps/desktop/src/main/browser/executor.ts:16,21,34`、`surface.ts:17,164,216`、`debug-session.ts:5`、`browser-surface.tsx:6`（这里直接写了 `.scratch 设计第 1 节`）。
   - `check:docs` 只扫文档，查不到源码注释。

2. **日志关联字段名不统一**，违反 `observability.md#进程分工与关联`（统一用 `toolCallId`）。浏览器相关日志写成 `callId`：`executor.ts:346,383,404`、`browser-ipc.ts:51,56`、`context/browser.ts:49`（经 `browser.ts:289` 传入）。其余服务的日志都用 `toolCallId`（如 `session-runs.ts:390`）。

3. **日志写入网页内容**：`browser-guest.ts:66` 记录对话框原文的前 200 字。这违反 `observability.md#文件、轮转与脱敏` 对自由文本的脱敏要求，也和 `browser.ts:84` 声明的"不含页面内容"自相矛盾。

### 判断题（规范层面，有依据可争论）

4. **存储边界**：网页列表和 `agentUsed` 属于 Session 状态，却由 main 写进 `pages.json`（`pages.ts:8`），偏离 ADR 0003 与 `architecture.md#服务装配与存储边界`。ADR 0030 没有写明与 0003 的冲突和重开理由（`docs/agents/domain.md` 要求写明）。由此还需要额外的 `sessions-exist` 跨进程对账。

5. **嵌套调用绕开统一接入链**：嵌套调用不经调度器，也不写 tool_exec 和输出（`runtime.ts:168-177`）；`browser` 工具用 `timeoutMs: 0` 自管时限（`browser.ts:218`）。`agent-runtime.md#工具扩展与覆盖` 要求持久化提交和超时走同一条链，这两处需要在规范里有明确的豁免记录。

6. **用 effect 把派生值镜像进 store**：`browser-tab.tsx:204-213` 用 effect 把 `label` 写进 `browserTitleStore`，违反 `ui.md#UI 状态与验收`（派生值直接计算，不用 effect 镜像）。

7. **GLOSSARY 写了实现细节**：`GLOSSARY.md:230`（"不占执行槽"）和 `:246`（权限类与规则语法）违反 `domain.md`（GLOSSARY 只保存定义）。

8. **测试用真实时间等待**：`tests/integration/sidecar-browser-approvals.test.ts:105` 用固定 `sleep 2s` 验证计时器暂停，违反 `testing.md#测试隔离与确定性`（测时间行为要注入时钟）。

### 代码坏味（Fowler 基线）

- **Duplicated Code，跨包且无同步测试**
  - `browser.ts:151` 的 `siteOf` 与 `control-browser.ts:27` 的 `browserSite` 逻辑相同。`expectedSite` 的比较依赖两者一致，一旦分歧就会触发 3 次无效的重新判定。
  - `browser.ts:12-28` 与 `control-browser.ts:39-56` 各写了一份 16 个函数名。
  - 对话框和图片类型定义了三份：`browser.ts:31-35`、`control-browser.ts:113-120`、`browser-guest.ts:48-52`。
  - 窗口关闭的提示文案写了两份：`browser-ipc.ts:33`、`executor.ts:36`。

- **Duplicated Code，同包内**
  - `executor.ts:353-367` 手写的超时竞速与同文件 `:71` 的 `within` 重复，而且错误码不一致（一个是 internal，一个是 timeout）。
  - `sameSite(hostOf(existing))` 出现三次（`:220,233,350`），而 `current` 已经封装了它。
  - `evaluateCode`（`executor.ts:85`）与 `perception/page.ts:19` 是两套 evaluate 实现。
  - `withoutQuery` 两份：`surface.ts:16`、`browser-guest.ts:9`。
  - `sidecarPort` 表达式两份：`index.ts:481,567`。
  - `browser.ts:360-407` 中"取页面并设指针"的写法重复了 4 次，而 `onPage`（`:332`）已经能覆盖。

- **Primitive Obsession**
  - `'browser:'` 前缀的拼接和解析散布在 5 个文件约 10 处（`browser-pages.ts:65,90,133`、`layout-store.ts:156-158`、`right-panel.tsx:56`），而 `browserPageIdOf` 已经存在。
  - (sessionId, pageId) 组合键有三种分隔符（`surface.ts:54`、`browser-pages.ts:46`、`browser-tab.tsx:27`）。
  - pageId 的正则写法不一致（`pages.ts:12` 没有长度上限，`surface.ts:82` 和 `control-browser.ts:91` 限 16 位）。
  - `browser.ts:185` 靠 `lastIndexOf('.')` 反解 `runtime.ts:177` 生成的 id 格式，属于隐式耦合。

- **Shotgun Surgery**
  - "仅供嵌套调用"的过滤写在两处：`context/index.ts:362`、`session-runs.ts:370`。
  - 根 Session 的注册条件写在两处：`skills.ts:58,71`、`context/browser.ts:35`。

- **Mysterious Name**：渲染层的 `WebPage`（`browser-pages.ts:10`）实际指网页容器，与术语表里的 Web Page（网页实体）冲突。

- **Divergent Change**
  - `browser-guest.ts` 一个文件承担附着收紧、导航拦截、对话框、console、权限、清除数据和请求拦截七类职责。
  - `index.ts` 里内联了钥匙串加载和 Chrome 导入的 IPC 处理（`:292-328`）。

- **Duplicated Code（契约层面）**：`browser-tool-details.tsx:15-21` 在渲染层重新声明了工具卡 details 的结构，持久化结果没有对应的 schema。

`integration-followups.md` 里已记录的项都没有重复列出。

## Spec

这次审查只读，没有改任何文件。下面六条按严重度排序，都没有在运行中复现：第 2、3 条关于 Chromium 行为的判断需要在 Electron 里实测，其余几条是读代码推出来的。

**(c) 实现了但有误**

1. **高：`page.waitFor` 在轮询期间不再判定站点，脚本可以在未许可的站点上执行。**
   - 依据：BR-42 写「判定发生在每一次浏览器函数执行之前，对象是该函数目标网页当时所在的站点」，BR-43 写「网页跳到未被允许的站点后，下一次以它为目标的函数才触发判定」。
   - 代码：`apps/desktop/src/main/browser/executor.ts:263` 只在开始时做一次站点核对，`:265-275` 随后每 100 ms 执行一次脚本，最长到剩余时限。
   - 后果：先让网页跳到站点 B，再用 waitFor 的条件代码就能在 B 上点击、提交，没有任何询问；返回值还会泄露 1 bit。
   - 这比待审查项里的「读取类函数完成后再比较」更严重：那条说的是读到旧数据，这里是在未许可站点上执行代码。

2. **高：`Page.captureSnapshot` 不在拒绝名单里，可以读其他站点 iframe 的内容。**
   - 依据：BR-48 要求拒绝「能绕过站点判定」的命令；用户故事 33 是「允许了一个站点的 Agent 读不到其他站点的 cookie」。
   - 代码：`apps/desktop/src/main/browser/cdp-policy.ts:76-113` 没有列出这个命令。
   - 原理：Chromium 生成 MHTML 时会序列化所有框架，包括跨进程 iframe（需实测确认）。在已许可的站点 A 上插入一个指向 B 的 iframe，再调这个命令，就能拿到带 B 登录态的页面内容。16 号票的 E2E 已经证实 `Network.getCookies` 会把各框架的 cookie 一起带上，这是同一类问题。
   - 加重因素：没有站点的网页（空白页）不做任何判定（`packages/agent/src/policy/decide.ts:270`），所以这条路可以完全不经审批。

3. **中：同一进程里其他主机名的 iframe 可以被读取。**
   - 依据：BR-41 写「子域名各算一个站点」。
   - 代码：`cdp-policy.ts:41-73` 放行了 `Page.createIsolatedWorld({frameId})` 加 `Runtime.evaluate({contextId})`、`DOM.getDocument({pierce})`、`Runtime.queryObjects`，可以读子域名 iframe 的 `document.cookie`、存储和 DOM。
   - `bu.state()` 本身也会合并这类 iframe 的内容（`docs/subsystems/builtin-browser.md:152`）。设计第 7 节把「同进程」当成「同站点」，和规格对站点的定义（完整主机名）不一致。

4. **低：Sidecar 端口的拦截有缺口。**
   - 依据：BR-15 写「指向 Sidecar 监听端口的本机地址一律拒绝」。
   - 缺口一：`apps/desktop/src/shared/browser-address.ts:44-49` 只匹配字面写法的本机地址，解析到 127.0.0.1 的域名（如 `127.0.0.1.nip.io`）能通过。
   - 缺口二：`apps/desktop/src/main/index.ts:567` 在 Sidecar 还没就绪时返回 `undefined`，这段时间里拦截不生效。
   - 实际风险较低，因为 Sidecar 自己还校验 Host 头和 cookie（`apps/server/src/http/auth.ts:66`）。

5. **低：`Browser` 规则的主机名按大小写比较。**
   - 代码：`decide.ts:238`、`:257`。
   - 后果：用户手写的 `Browser(A.test)` 拒绝规则永远匹配不上（实际站点一律是小写），而且不报错，等于静默失效。

**(a) 部分实现**

6. **中：密码框限制有两处漏洞。**
   - 依据：BR-35 写「高层输入函数（`bu.type`、`page.typeText`）在目标是密码框时拒绝执行」。
   - 漏洞一：焦点在跨站 iframe 里的密码框时，`page.typeText` 照常输入。代码注释自己承认了这一点（`apps/desktop/src/main/browser/perception/ax.ts:71-79`、`:608-611`），但规格没有给这个例外。
   - 漏洞二：`bu.type` 的目标是一个外层容器、点击后焦点落进它内部的密码框时，`MOVED_JS` 因为容器包含该输入框而返回空串，于是照常输入（`ax.ts:141`、`:575-577`）。

**(b) 范围蔓延**

- 每个网页的主世界里都注入了 `__cokoPrompt` 绑定并替换了 `window.prompt`（`apps/desktop/src/main/browser-guest.ts:99-126`）。这是为满足 BR-19 的不得已做法，但任何网页都能调用这个绑定，往 Agent 的回执里伪造对话框内容。规格没有提到这一点。

**核对过、未发现问题的部分**
- `Network.getCookies` 已改写为只取当前网址（`executor.ts:352`），16 号票自报的修正属实。
- 「允许一次」按外层调用的 id 区分作用域，不会带到下一次调用。
- `tabs.list` 的遮蔽、跨站跳转后的复核、`Page.navigate` 的地址检查和站点判定都正常。
- cookie 导入只写入内置浏览器分区，日志不记值。
- 网页容器在附着时强制覆盖了 Node 集成、上下文隔离、沙箱和分区。
