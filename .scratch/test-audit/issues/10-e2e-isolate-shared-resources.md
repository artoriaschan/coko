# 10: E2E 不再使用系统剪贴板、固定截图路径和系统代理

**Status:** ready-for-agent

**Category:** bug

**What:** 运行 E2E 时，用户粘贴可能拿到测试数据，剪贴板里的图片或文件会丢；5 个文件把截图写到固定的 `/tmp/...png`；`update` 的打包启动不带 `--no-proxy-server`。改完后 E2E 不碰用户的剪贴板，各用例的文件路径互不冲突，所有启动都不走系统代理。这也是 11 并行的前提。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 2、3 节，以及测试约定中原子分配资源的要求。

**Blocked by:** None (can start immediately)

- **剪贴板**：`message-footers`、`rewind`、`search-details`、`terminal-details` 四个文件。后台模式下替换剪贴板，做法与现在对 `dialog`、`shell` 的替换一致，复制相关的断言改为读替身。
- **截图路径**：`session-archive`、`titles`、`artifacts`、`images`、`conversation-workbench-closeout`，改为写到各用例自己的临时目录。
- **代理**：`update.e2e` 的打包启动补上 `--no-proxy-server`，与 harness 和 `package-smoke` 一致。

- [ ] 先在剪贴板放一张图片，跑完这 4 个文件后，剪贴板内容不变
- [ ] E2E 代码里不再有写到固定 `/tmp` 路径的地方
- [ ] 改动涉及的文件单独运行通过

## Comments
