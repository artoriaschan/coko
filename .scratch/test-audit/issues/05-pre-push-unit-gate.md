# 05: 推送前自动运行单元层测试

**Status:** ready-for-agent

**Category:** enhancement

**What:** 仓库没有 CI，红掉的测试没有任何东西能发现。改完后，`git push` 前自动运行单元层（node 环境的各项目，约 243 个文件，空闲时 2 分钟左右），有失败就阻止推送；测试约定里关于 CI 的说法与现状一致。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节与"流程"。

**Blocked by:** 01（单元层先要是绿的）

- 用现有的 husky 加一个 pre-push 钩子，范围是单元层的项目，不包括集成、Browser Mode、评测和 E2E。项目清单从 Vitest 配置里取，不要写死文件列表。
- [测试约定](../../../docs/tech-stack/testing.md) 里"全量覆盖率及平台矩阵交由 CI"一句，改成实际的门禁：推送前跑哪一层，其余层什么时候跑、由谁跑。改正式文档时按 [生命周期流程](../../../docs/DOCUMENT_LIFECYCLE.md) 同步引用。
- 需要临时跳过时，沿用 git 自带的 `--no-verify`，不另外加开关。

- [ ] 单元层全绿时 `git push` 正常进行；故意写坏一个单元测试后推送被阻止，并显示失败用例
- [ ] 记录钩子在空闲机器上的耗时
- [ ] 测试约定的表述已更新，`pnpm run check:docs` 通过

## Comments
