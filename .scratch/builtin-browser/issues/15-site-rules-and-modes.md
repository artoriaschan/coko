# 15: 站点规则与各权限模式

**What to build:** 站点许可变得可以长期使用。用户在审批卡上选「本会话总是允许」或「总是允许」后，对应站点之后不再询问；可以把某个站点设为总是拒绝。各 Permission Mode 行为明确：full-access 全部放行，auto-review 由 Reviewer 代答，其余询问。站点按完整主机名精确匹配，子域名各算一个站点。网页被带到另一个站点后，Agent 在那里重新被询问。Agent 列出网页时，未被允许的站点只看得到主机名。

**规格场景:** [spec](../spec.md) 的 BR-34 的跨站回执、BR-41、BR-43、BR-45 的「本会话总是允许」与「总是允许」、BR-46、BR-47、BR-52；AC-07、AC-09、AC-10、AC-11、AC-22、AC-43。

**设计依据:** 03 号票的设计提案；[权限判定与审批](../../../docs/subsystems/permissions.md)的规则作用域、判定顺序与自动审查；[ADR 0008](../../../docs/adr/0008-project-files-only-tighten.md)。

**文档影响:** [权限判定与审批](../../../docs/subsystems/permissions.md)补充 `Browser(<主机名>)` 规则的写法、匹配方式、各模式的放行表、Reviewer 的输入；[分层配置](../../../docs/subsystems/configuration.md)说明项目设置里的 `Browser` 规则只能收紧；内置浏览器子系统文档说明跨站与列表遮蔽。

**Blocked by:** 14 站点许可：首次访问询问，允许后继续

**Status:** ready-for-agent

- [ ] 「本会话总是允许」写入该 Session 的 `Browser(<主机名>)` 允许规则，同一 Session 之后不询问，其他 Session 仍询问；「总是允许」写入全局规则，其他 Session 也不询问（AC-07）。建议规则的生成与现有审批卡一致。
- [ ] 主机名按完整主机名精确匹配，不含端口，不做通配：存在 `Browser(a.test)` 允许规则时，`a.test:8080` 不询问，`www.a.test` 与 `a.test.evil.test` 各询问一次（AC-43）。
- [ ] 拒绝规则在任何模式下优先：存在 `Browser(a.test)` 拒绝规则时 full-access 下访问 a.test 那一步抛错，没有 Approval Request。询问规则强制询问。项目设置里的 `Browser` 允许规则不生效并有诊断（AC-11）。
- [ ] full-access 不询问；auto-review 的 Reviewer 收到站点、触发的函数与脚本全文并代答；default、accept-edits、read-only 询问用户；Plan Mode 不特殊处理（AC-10）。
- [ ] 不拦截页面自身的跳转。网页跳到未被允许的站点 B 后，下一次以它为目标的函数出现站点为 B 的 Approval Request；跳转那一步的回执只有 B 的网址，没有 B 的页面内容（AC-09）。
- [ ] `tabs.list()` 不触发询问：已被允许的站点给出标题与网址并标出右栏选中的网页，未被允许的只有主机名（AC-22）。
- [ ] 规则在设置的权限界面里可以查看和删除，显示方式与其他规则一致。
- [ ] 测试：真实 Sidecar 覆盖 AC-07、09、10、11、22、43；判定逻辑的纯函数单测覆盖五种模式与规则组合；设置界面的规则显示用 Browser Mode 覆盖。
- [ ] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
