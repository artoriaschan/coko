# 10: E2E 不再使用系统剪贴板、固定截图路径和系统代理

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 运行 E2E 时，用户粘贴可能拿到测试数据，剪贴板里的图片或文件会丢；5 个文件把截图写到固定的 `/tmp/...png`；`update` 的打包启动不带 `--no-proxy-server`。改完后 E2E 不碰用户的剪贴板，各用例的文件路径互不冲突，所有启动都不走系统代理。这也是 11 并行的前提。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 2、3 节，以及测试约定中原子分配资源的要求。

**Blocked by:** None (can start immediately)

- **剪贴板**：`message-footers`、`rewind`、`search-details`、`terminal-details` 四个文件。后台模式下替换剪贴板，做法与现在对 `dialog`、`shell` 的替换一致，复制相关的断言改为读替身。
- **截图路径**：`session-archive`、`titles`、`artifacts`、`images`、`conversation-workbench-closeout`，改为写到各用例自己的临时目录。
- **代理**：`update.e2e` 的打包启动补上 `--no-proxy-server`，与 harness 和 `package-smoke` 一致。

- [x] 先在剪贴板放一张图片，跑完这 4 个文件后，剪贴板内容不变
- [x] E2E 代码里不再有写到固定 `/tmp` 路径的地方
- [x] 改动涉及的文件单独运行通过

## Comments

### 2026-12-03 实施（分支 `test-audit/10-e2e-isolate-shared-resources`）

**剪贴板。** 4 个文件的复制都走 renderer 的 `navigator.clipboard.writeText`（`message-actions.tsx`、`tool-detail-copy.ts`、`terminal-details.tsx`），所以替换点放在 renderer：`harness.ts` 新增 `stubClipboard(page)`，用 `page.evaluate` 把当前文档的 `navigator.clipboard.writeText` 换成写入页面变量的替身，返回读取函数；4 个文件的断言改为 `expect.poll(copied)`，删掉读写 main `clipboard` 的保存/恢复。`readText` 不替换，`terminal-details` 里 `navigator.clipboard.readText()` 得到 `NotAllowedError` 的断言照旧（只读，不改系统剪贴板）。代价：E2E 不再经过 main 的 `clipboard-sanitized-write` 权限放行这一步，该规则由 `src/main/permissions.test.ts` 覆盖。替身只对当前文档有效，4 个文件的复制都发生在 reload 之前。`message-footers` 用例名里的 "through the host clipboard" 随之去掉。`references-drafts` 里的 `clipboardData` 是构造的粘贴事件，不碰系统剪贴板，不在范围内。

**剪贴板验收（实测）。** 用 osascript 把一张 4×4 PNG 放进系统剪贴板（`clipboard info` 首项 `«class PNGf», 73`，PNG 数据 sha1 前缀 `8e17d5eabaae36f6`），放置与比对都在 E2E 锁内：
- 红：改动前的 `search-details`（临时复制成单独文件运行）跑完后，`clipboard info` 为空，PNG 读不出（图片丢失）。
- 绿：改动后与本票其余文件同一次运行（见下），跑完 `clipboard info` 与 PNG 哈希都与运行前一致。
运行结束后已用 pbcopy 放回运行前用户剪贴板里的 19 字节文本。

**截图路径。** `session-archive`、`titles`、`artifacts`、`images`、`conversation-workbench-closeout` 的 `page.screenshot` 改为写到各用例已有的 `mkdtemp` 目录（`join(root, ...)`），随用例清理删除。`desktop-shell.e2e.test.ts` 里的 `/tmp/coko-workspace` 只是目录选择替身的返回值与期望值，不写文件，按测试约定的字面量例外保留。

**代理。** `update.e2e.test.ts` 的 `launchPackaged` 补上 `NO_SYSTEM_PROXY`（从 harness 导入，与 `package-smoke` 相同）。`docs/tech-stack/testing.md` 运行与编排一段同步：带开关的范围加上自动更新 E2E，并写明 E2E 用 `stubClipboard` 不读写系统剪贴板。

**运行。** 一次运行 `vitest run --project desktop-e2e`，过滤 10 个改动文件（另匹配到 `message-footers-protocol`，共 11 个文件），含 globalSetup 打包，用时 3:11。起步 load 16.53（未达空闲，同时有其他子代理），结束 27.70。结果：10 个文件通过，`conversation-workbench-closeout` 6 例中 2 例失败：`image-only first send`（`expected '2K · 20.33%' to contain '2,080'`）与 `CW-43/44`（`sidebar: 279.9921875` vs `280`），两处失败信息与审计实测表（evidence/2026-12-03-e2e-tests.tsv 第 26、29 行）一致，失败点都在截图之前，属票 08。因此这两例里改过的 4 处截图调用（:83、:242、:255、:264）没有执行到；同文件 `CW-66/88`（:298）与其余 4 个文件的截图调用已执行。`CW-23/42/43` 本次通过（审计表中为失败）。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。
