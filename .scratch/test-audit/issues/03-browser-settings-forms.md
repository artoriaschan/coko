# 03: Browser Mode 设置表单 24 例改绿

**Status:** ready-for-agent

**Category:** bug

**What:** 设置页的供应商与模型表单有 22 例每次都等满 20 秒才失败；`sections`、`plugins-section` 各有 1 例稳定失败。改完后这 24 例全部通过，不再有用例等满超时，Browser Mode 的文件耗时约减少 7 分钟。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1、4 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv)。

**Blocked by:** None (can start immediately)

- `fetch-models` 9 例（单个文件 187 秒）、`model-catalog` 5 例、`thinking-levels` 4 例、`delete-provider` 4 例：每例都在 20 秒处超时，大概率同源。先找出共同等待的那一步，可能是表单入口、按钮文案或打开方式变了。
- `sections`：M5 注册表断言的右栏 tab 列表与实际不符。
- `plugins-section`：安装流程，失败信息见失败表。

逐例判断方式同 01。界面行为确实变了的，期望以现行规格与 [界面约定](../../../docs/tech-stack/ui.md) 为准。

- [ ] 这 6 个文件单独运行全部通过，没有用例耗时接近 20 秒
- [ ] Comments 写明 22 例超时的共同原因

## Comments
