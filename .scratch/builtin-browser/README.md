---
kind: index
description: "Coko 内置浏览器与 browser-use 的规格、实施票、问答记录与调研入口：集成形态的结论、已确认的规格、20 张实施票及其阻塞关系、九份参考实现调研、验证证据与设计提案（draft，待用户裁决）。"
lifecycle: active
---

# 内置浏览器与 browser-use

2026-12-07：用户调用 `grill-me` 讨论“让 agent 操作内置浏览器”，逐条确认了决定并确认了完整共识；随后调用 `to-spec` 汇总为规格，并确认了测试接缝与汇总时补充的选择；再按 `to-tickets` 拆为 20 张实施票，确认了拆分与阻塞关系。调研全部是只读源码或逆向产物；01、02 号验证票的实测与 20 号联合验收见 `evidence/`。各票的实施状态以票内 Comments 与 `Closed:` 为准。

结论一句话：作为宿主工具集成，不是插件也不是 MCP。给模型一个浏览器专用的脚本工具加一份内置 skill；网页放在右栏的 `<webview>` 里；页面感知搬 browser-use 官方 TypeScript 版的源码；脚本跑在 pi-codemode 里；浏览器函数回主进程执行。

- [内置浏览器规格](spec.md)：主入口；需求 BR-01—BR-56、界面文案、用户故事、实现决定、测试接缝与验收场景 AC-01—AC-44。状态 `approved`，Status: ready-for-agent。
- [设计树与采纳记录](grilling.md)：已确认的决定、改过的决定及原因、否决的方案、要修订的现有约定、留给设计阶段的问题。
- [实施设计](design.md)：网页列表与容器、控制通道消息、站点判定数据流、脚本执行与结果格式、执行中途审批、主进程执行端与 CDP 拒绝名单、按需目录与内置 Skill、验收场景到测试接缝的映射；状态 draft，D1–D5 待用户裁决。长期决定见 [ADR 0030](../../docs/adr/0030-builtin-browser-host-tool.md)（提议中）。

## 实施票

20 张票，均为 ready-for-agent、未实施。可以立即开始的有 01、02、04、05、06。

| 票 | Blocked by |
| --- | --- |
| [01 验证：调试通道、后台网页、pi-codemode、执行中途审批](issues/01-verify-debugger-codemode-approval.md) | — |
| [02 验证：Chrome cookie 解密与钥匙串授权](issues/02-verify-chrome-cookie-import.md)（需要用户在场） | — |
| [03 设计提案与 ADR](issues/03-design-and-adr.md) | 01 |
| [04 右栏 tab 支持同一种页面的多个实例](issues/04-right-panel-multi-instance-tabs.md)（前置重构） | — |
| [05 按需加载支持 Host Tool 声明](issues/05-on-demand-host-tools.md)（前置重构） | — |
| [06 在右栏浏览一个网页](issues/06-browse-one-page.md) | — |
| [07 多个网页 tab 与新窗口](issues/07-multiple-page-tabs.md) | 04、06 |
| [08 网页归属 Session、保持挂载与跨重启恢复](issues/08-session-pages-keep-mounted-restore.md) | 03、07 |
| [09 网页的受限行为](issues/09-restricted-page-behaviors.md) | 06 |
| [10 设置「浏览器」分区与清除浏览数据](issues/10-browser-settings-clear-data.md) | 06 |
| [11 Agent 用脚本打开网页并读取基本信息](issues/11-browser-tool-end-to-end.md) | 01、03、08 |
| [12 Agent 读页面状态并按 id 点击、输入](issues/12-page-state-click-type.md) | 11 |
| [13 其余页面函数](issues/13-remaining-page-functions.md) | 12 |
| [14 站点许可：首次访问询问，允许后继续](issues/14-site-permission-ask-and-resume.md) | 11 |
| [15 站点规则与各权限模式](issues/15-site-rules-and-modes.md) | 14 |
| [16 原始 CDP 与拒绝名单](issues/16-raw-cdp-and-denylist.md) | 12、14 |
| [17 `/browser`：内置 Skill 与按需加载](issues/17-builtin-skill-and-on-demand.md) | 05、13、16 |
| [18 Agent 操作时的界面](issues/18-agent-activity-ui.md) | 12 |
| [19 从 Chrome 导入登录状态](issues/19-import-chrome-sign-ins.md) | 02、10 |
| [20 联合验收与文档同步](issues/20-integrated-acceptance-and-docs.md) | 02 至 19 |

拆票时相对规格字面的三处调整，用户已确认：验证拆成 01 与 02 两张；补了 03 设计提案与 ADR；11 到 14 之间 `browser` 工具按未归类的宿主工具询问作为过渡。规格的“实施顺序与验证票”已同步。

## 调研

- [Coko 现有的接入点](research/coko-integration-points.md)：进程与通信、工具注册、插件与 Skill 的边界、权限判定、按需加载、子进程与沙箱、右栏布局、既有裁决。
- [browser-use 主分支架构](research/browser-use.md)：1.0 换引擎后的形态、页面感知、helper、对外集成面、安全机制。
- [browser-use TypeScript 版的可复用性](research/browser-use-pi-reuse.md)：公开导出与 `execute` 入口、CDP 传输、用到的 CDP 方法、搬源码要做的事。
- [browser-use Python 库的集成面](research/browser-use-python-integration.md)：未采用路线的依据，含 CDP 代理必须模拟的方法表。
- [脚本执行环境比对](research/script-runtimes.md)：browser-use TS 版与程小帮在隔离、状态、超时、输出、审批上的差异。
- [pi-codemode](research/pi-codemode.md)：采用的脚本执行环境，API、隔离、限额、打包要求与未核实项。
- [DeepSeek Harness](research/deepseek-harness.md)：面板 UI 与 webview 安全收紧可参考；它的面板与 agent 互不相连。
- [程小帮 2.1.5](research/chengxiaobang.md)：脚本工具、随包 skill 与后端桥接的三层叠加，站点黑名单与分级审批，Chrome 数据导入。
- [ZCode v4.0.0](research/zcode.md)：与程小帮同构的三层叠加，自研执行端，几次改向及理由。

## 状态与下一步

规格已确认，票已发布，尚未实施。下一步由用户调用 `implement` 逐票实施，或在 Git 与 worktree 条件具备时调用 `implement-spec`；先做 01 号验证票，任何一项不成立时先修订规格和受影响的票。
