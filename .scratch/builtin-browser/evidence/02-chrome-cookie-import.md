---
kind: evidence
description: "02 号验证票：Chrome cookie 的域名列出、钥匙串授权表现、v10 解密、写入 Electron 持久分区并跨重启生效；Edge、Arc、Brave 未验证。"
lifecycle: active
---

# 验证：Chrome cookie 解密与钥匙串授权

## 验证对象

- 规格与场景：[内置浏览器规格](../spec.md)“实施顺序与验证票”第 3 项；BR-23 至 BR-26。
- 实施票：[02](../issues/02-verify-chrome-cookie-import.md)。
- 基线：集成分支 `claude/builtin-browser`，base `308138a1`；本票只新增本证据与票的 Comments，不改产品代码。
- 环境：macOS 26.4（arm64）；Google Chrome 158.0.8127.108，运行中，只有 `Default` 一个用户配置；Electron 41.0.3（仓库依赖）。Edge、Arc、Brave 本机未安装，钥匙串里也没有它们的 Safe Storage 条目。
- 用户在场，钥匙串授权框都由用户本人点击。原型脚本放在会话临时目录，不进入仓库，已删除取得的密钥和真实 cookie 的副本。本记录不含任何 cookie 的值或真实域名。

## 执行记录

| 命令或步骤 | 覆盖场景 | 实际范围与数量 | 结果 | 日志或产物 |
| --- | --- | --- | --- | --- |
| `sqlite3 -readonly` 直接读 Chrome 运行中的 `Default/Cookies`；读 `Local State` 的 `profile.info_cache` | 不读密钥列出域名；多配置；Chrome 运行时可读 | 782 条、202 个主机名；配置 1 个 | 通过 | 只输出计数 |
| `security find-generic-password -w -s "Chrome Safe Storage" -a Chrome` | 钥匙串授权框 | 1 次 | 不弹框直接成功：`/usr/bin/security` 在测试前已在该条目的访问控制列表里 | 退出码 0 |
| 自编译的探针程序调用 `SecKeychainFindGenericPassword`（不在访问控制列表里的请求方） | 拒绝 | 1 次 | 弹框；用户点「拒绝」→ 返回 -128（errSecUserCanceled） | — |
| 同一探针程序连续两次 | 允许、第二次是否再弹 | 2 次 | 第一次弹框、用户点「允许」→ 成功；第二次新进程再次弹框（耗时 5 秒后成功）；访问控制列表没有加入该程序 | `security dump-keychain -a` |
| python（ctypes）调用同一接口 | 授权框 | 1 次 | 弹框，用户报告点了「允许」，成功；之后 python 新进程不再弹框，访问控制列表里多了 `Python.app`，效果等同「始终允许」，原因未确认 | `security dump-keychain -a` |
| 「始终允许」 | 授权框第三种选择 | 0 | 未运行：按用户选择不主动测试，避免长期改动用户的钥匙串 | — |
| 用钥匙串密钥解密用户真实配置里的全部 cookie，内存中只校验不输出 | 不能解密的格式与占比 | 782 条 | v10：782/782 成功；其中分区 cookie（`top_frame_site_key` 非空）45 条 | 只输出计数 |
| 用临时 `--user-data-dir` 启动 Chrome（有界面与 headless 各一次）访问本机测试服务写入测试 cookie | 测试数据准备 | 2 条 | 写成 `v11`，用钥匙串密钥解不开（2/2 失败） | — |
| 在用户的 Chrome 里打开本机测试服务 `http://localhost:18765/set`，写入一条 10 分钟过期的测试 cookie `coko_localhost` | 用真实格式的测试数据 | 1 条 | 约 30 秒内落盘，格式 v10 | — |
| 解密该测试 cookie，经 Electron 41 `session.fromPartition('persist:…').cookies.set` 写入并 `flushStore`，隐藏窗口访问本机测试服务；再启动一次 Electron 不写入直接访问 | 写入持久分区、请求带上、跨重启 | 2 次请求 | 两次请求都带 `coko_localhost`；分区目录位于指定的 userData 内 | 测试服务只记录 `coko_` 前缀的 cookie |

外部边界替换：测试站点为本机 HTTP 服务；测试 cookie 的名称与值是专门准备的。真实 cookie 只参与“能否解密”的计数。

解密方式（与程小帮一致，已实测）：密钥为钥匙串条目 `Chrome Safe Storage`（account `Chrome`）的口令，经 PBKDF2-SHA1（盐 `saltysalt`，1003 次，16 字节）派生；去掉 `v10` 前缀后做 AES-128-CBC，IV 为 16 个空格。Cookie 库 `meta.version` 为 24 时，明文前 32 字节是 `host_key` 的 SHA-256，校验后去掉。

## 文档影响

| 行为或正文变化 | 所属文档 | 受影响引用、摘要与入口 | 已完成动作 | 检查结果与缺口 |
| --- | --- | --- | --- | --- |
| 无产品行为变化 | — | 票 02 Comments | 追加结论 | 无正式文档改动 |

## 结论与限制

- **v1 必须支持的 Chrome：成立。** 不读密钥即可列出域名；Chrome 运行中可直接只读打开 cookie 库，刚写入的 cookie 要等 Chrome 周期落盘（本次约 30 秒内）。
- **钥匙串授权：** 不在访问控制列表里的请求方每次新进程都弹框；「拒绝」得到 -128，可以据此显示 BR-26 的文案；「允许」只对当次进程有效。请求方已在列表里时不弹框。`/usr/bin/security` 在本机测试前就在列表里，所以产品若经 `security` 命令读取，在本机不会弹框；「始终允许」会把请求方长期加入列表，若请求方是 `security`，之后任何程序都能经它不弹框读到密钥。读取方式（`security` 命令还是由 Coko 自身调用系统接口，使请求方显示为 Coko）留给 19 号票的设计决定。
- **无法解密的格式：** v11（Chrome 158 在非默认数据目录新建的配置写入的格式，钥匙串密钥解不开）按“跳过并计数”处理可行。分区 cookie 能解密，但未验证 Electron `cookies.set` 能否写入分区 cookie；建议同样跳过并计数，本机占 45/782（5.8%）。
- **Edge、Arc、Brave：未验证。** 本机都没有安装，按 BR-25 不出现在来源列表里。
- **未验证：** 授权框的确切文字（用户未提供）；多个用户配置的真实数据（本机只有一个）；Intel Mac；「始终允许」的主动测试。
- **需要修订规格的地方：** 无阻塞性修订。BR-25 的来源 v1 只有 Chrome；“无法解密的格式”包括 v11 与分区 cookie，可在 19 号票实现时写进子系统文档。
- **测试对用户环境的影响：** 钥匙串条目 `Chrome Safe Storage` 的访问控制列表多了 `Python.app`；用户的 Chrome 里有一条 10 分钟后过期的测试 cookie `coko_localhost`。
