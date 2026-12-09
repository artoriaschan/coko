# 19: 从 Chrome 导入登录状态

**What to build:** 用户可以把本机浏览器里指定站点的 cookie 复制进内置浏览器，不必逐个重新登录。入口在浏览器页工具栏的更多菜单和设置的「浏览器」分区。流程是选择来源浏览器和用户配置，从列出的域名里搜索并勾选，确认后导入，最后看到导入了多少条、跳过了多少条。导入是一次性复制；只在用户确认时读取来源的密钥，系统钥匙串的授权框由此触发。授权被拒或来源读不出时说明原因，内置浏览器已有的数据不变。

**规格场景:** [spec](../spec.md) 的 BR-23 至 BR-26；AC-38；AC-40 的导入对话框部分；界面文案表的更多菜单、导入对话框标题、导入说明、导入结果、钥匙串被拒五行。

**设计依据:** 02 号票的证据，含 v1 支持的来源清单；[程小帮研究](../research/chengxiaobang.md)第 8 节的解密方式。02 号票结论为 Chrome 不成立时，本票不实施，按规格把 cookie 导入移出 v1 并修订规格。

**文档影响:** 内置浏览器子系统文档说明导入的来源、范围、触发方式、钥匙串授权与失败表现；[技术栈](../../../docs/TECH_STACK.md)记录因导入新增的依赖（如有）。

**Blocked by:** 02 验证：Chrome cookie 解密与钥匙串授权；10 设置「浏览器」分区与清除浏览数据

**Status:** ready-for-agent

- [x] 工具栏更多菜单与设置的「浏览器」分区都能打开导入对话框。
- [x] 来源列表只含 02 号票确认可用的浏览器，必须有 Chrome；只检测到一个来源和一个用户配置时跳过选择。本机没有任何可用来源时对话框说明原因。
- [x] 域名列表在不读取密钥的情况下列出，可以搜索和勾选；勾选一个域名同时包含它的子域名。
- [x] 确认后才读取来源的密钥；导入完成后访问勾选站点的请求带上导入的 cookie，未勾选的站点没有（AC-38）。
- [x] 无法解密的格式跳过；结果显示导入与跳过的条数（AC-38）。
- [x] 钥匙串授权被拒、来源数据读不出时显示对应的文案，内置浏览器已有的 cookie 不变（AC-38）。
- [x] 导入是一次性复制，之后来源里的变化不会同步；再次导入同一域名时以新值覆盖同名 cookie。
- [x] 导入过程不把 cookie 的值写入日志、条目或发给模型。
- [x] 对话框的中英文与界面文案表一致；明暗主题、390px 宽度与键盘操作按界面约定验收。
- [x] 测试：解密与域名匹配的单元测试使用测试数据；Electron E2E 用测试准备的来源数据目录与密钥，经只在测试构建生效的钩子指向它，不读用户真实的浏览器数据和钥匙串；发布构建忽略该钩子有用例验证。Browser Mode 覆盖对话框。
- [x] 真实钥匙串授权框与真实 Chrome 数据的表现引用 02 号票的手动证据，报告时列为未自动验证。实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：main 新增 `chrome-cookies.ts`（读 `Local State` 的用户配置；只读打开 `Network/Cookies` 或旧位置的 `Cookies` 列出域名，不读密钥，前导点去掉、子域名并入已列出的上级；按 02 号证据的方式解密 v10，`meta.version` ≥ 24 校验并去掉 host 摘要；v11、解不开的、分区 cookie 跳过并计数；`expires_utc` 在 SQL 里换算成 Unix 秒，避免超出 JS 安全整数）与 `cookie-import.ts`（来源解析与测试钩子、读口令、全部解密后才逐条 `cookies.set`，写入被拒的计入跳过，成功后 `flushStore`；日志只记个数、条数、原因与 OSStatus）。IPC `coko:list-import-sources` / `coko:list-import-domains` / `coko:import-cookies`，只接受主窗口主框架，用户配置须是当前列出的之一（会拼进路径）。renderer 新增 `import-sign-ins-dialog.tsx`，入口为浏览器页工具栏新增的「更多」菜单与设置 → 浏览器的新行；只有一个来源和用户配置时不显示选择，多个时用「来源」菜单切换；结果与失败用应用级提示，失败时对话框与勾选保留。
  - 读钥匙串的方式：不用 `/usr/bin/security`。新增仓库内 Node-API C 模块 `apps/desktop/native/keychain.c`（手写声明用到的 Node-API 函数，不依赖 node 头文件与 node-gyp），构建时 `buildNative` 用系统 clang 编译为 `dist/native/keychain.node`，经 `extraResource` 放在 `Resources/native`，main 进程 `process.dlopen` 加载，在线程池里调用 `SecKeychainFindGenericPassword`（等待授权框不阻塞 main）。授权框的请求方因此是 Coko 自身，「始终允许」只把 Coko 加入该条目的访问列表；独立的 helper 可执行文件不采用，因为任何程序都能执行它而不弹框，与 `security` 无实质区别。-128 / -25293 归为“钥匙串被拒”，其他状态与模块加载失败归为“读不出”。
  - 先红后绿：`chrome-cookies.test.ts` 7 例（首跑缺模块失败；实现后 1 例因 `expires_utc` 超出安全整数失败，改为 SQL 换算后通过）；`cookie-import.test.ts` 9 例（含发布构建忽略钩子、只设数据目录时不回退到真实钥匙串、密钥失败与来源读不出时不写入）；`build-flags.test.ts` 补两个钩子名在发布构建中被列为忽略。Browser Mode（系统 Chrome，见下）：`import-sign-ins-dialog.browser.test.tsx` 8 例；`browser-tab.browser.test.tsx` 新增中英文更多菜单 2 例（先红：找不到按钮）；`browser-section.browser.test.tsx` 新增中英文入口 2 例（先红；首版焦点不回到按钮，改用 DialogTrigger / returnFocus 后通过）。另做了两次变异确认：把“多于一个选择才显示来源菜单”改成“至少一个”时对话框首例失败；去掉域名过滤时 E2E 失败。
  - Electron E2E：`pnpm exec vitest run --project desktop-e2e apps/desktop/e2e/builtin-browser.e2e.test.ts apps/desktop/e2e/builtin-browser-import.e2e.test.ts`，2 文件 5 例通过，前台与 Dock 采样 40 次均为 0。新文件 `builtin-browser-import.e2e.test.ts`（AC-38）：测试来源由 `src/main/testing/chrome-profile.ts` 生成（测试口令加密的 v10、v11 各一），经 `COKO_TEST_CHROME_DATA_DIR` / `COKO_TEST_CHROME_KEY_FILE` 指向；设置 → 浏览器 → 导入只勾选 `localhost` → 提示“已导入 1 条，跳过 1 条。”，从内置浏览器分区发出的请求 `localhost` 带导入的 cookie、`127.0.0.1` 没有；改写来源后未同步，再次导入以新值覆盖；删掉口令文件后导入 `127.0.0.1` → 钥匙串被拒的提示，对话框保留，两个站点的 cookie 不变；退出后桌面日志含 `cookie import finished` 与 `"reason":"denied"`，不含任何 cookie 值与口令。规格的 a.test / b.test 以 `localhost` / `127.0.0.1` 代替（cookie 不区分端口，只访问本机）；请求用分区的 `session.fetch` 发出而非浏览器页，以免与并行的 07 号票改动浏览器页互相影响。
  - 产物：E2E 的 globalSetup 打出的测试构建 `out/Coko-darwin-arm64/Coko.app` 含 `Resources/native/keychain.node`；以该应用的可执行文件（`ELECTRON_RUN_AS_NODE=1`）加载它并查一个不存在的条目，返回 -25300，不弹框、不读任何真实条目。
  - 其他检查：`pnpm exec vitest run packages/i18n apps/desktop/src/main apps/desktop/src/shared` 168 例通过；settings 与 right-panel 两个目录的 Browser Mode 28 文件 201 例通过；`pnpm run typecheck`、`pnpm run lint`、`pnpm run check:docs` 通过；改动文件 oxfmt 已格式化。Browser Mode 与 10 号票相同：本机没有 Playwright 的 Chromium，临时把 `vitest.browser.config.ts` 的 provider 换成 `channel: 'chrome'`，用后还原、未提交；另用临时 Browser Mode 截图核对了浅色 1280px（中文）与深色 390px（英文）的对话框排版，截图未保留。
  - 文档影响：`docs/subsystems/builtin-browser.md` 新增“从 Chrome 导入登录状态”一节（来源、范围、触发方式、解密、跳过、失败表现、IPC、日志、测试钩子），结构入口、工具栏与验证清单同步；`docs/tech-stack/desktop-delivery.md` 新增“随包钥匙串读取模块”；`docs/TECH_STACK.md` 桌面端表补钥匙串读取与 `node:sqlite` 两行（不新增 npm 依赖）；`docs/README.md` 内置浏览器摘要补导入。
  - 未自动验证：真实钥匙串授权框与真实 Chrome 数据（引用 [02 号证据](../evidence/02-chrome-cookie-import.md) 的手动结果）；应用内经 `keychain.node` 读真实条目的全流程（测试只走钩子，模块只验证了加载与“条目不存在”）；签名构建下访问列表里记录的身份；Intel Mac；真实指针 hover 与原生层；`e2e-release/release.e2e.test.ts` 只在钩子列表里加了两个名字，未运行（需完整 make）。
  - 待用户确认：（1）读钥匙串改为仓库内 C 模块，构建机需要 Xcode 命令行工具的 clang，缺少时构建失败；`docs/TECH_STACK.md` 已选但未接入的原生依赖是 koffi，本票没有引入它，若希望统一到 koffi，只需替换 main 里加载模块的那一处。（2）规格界面文案表之外补的文案：「更多」、「来源」、「搜索站点」、「导入」、无来源、读不出、无站点、无匹配、读取中（中英文见 `packages/i18n/src/dictionaries/domains/browser.ts`）；“读不出”的提示与“钥匙串被拒”并列。（3）域名列表不使用公共后缀表：只把已列出上级的子域名并入，`a.github.io` 与 `b.github.io` 仍分别列出。
  - 合入 `claude/builtin-browser`（含 07 号票的多网页 tab）后：`browser-tab.tsx` 的导入与组件签名冲突、`builtin-browser.md` 的摘要、结构入口与验证清单冲突已解决（更多菜单随每个网页 tab 的工具栏出现）；重跑 typecheck、lint、check:docs，i18n / main / shared 单元 168 例，settings 与 right-panel 的 Browser Mode 29 文件 204 例（系统 Chrome），`builtin-browser` 与 `builtin-browser-import` E2E 2 文件 6 例，均通过。
  - 2026-12-09 用户裁定（待确认三项都按推荐，即保留现有实现）：（1）钥匙串读取继续用仓库内 C 模块，构建机依赖 Xcode 命令行工具的 clang，不改用 koffi；（2）界面文案表之外补的文案保留；（3）域名列表不使用公共后缀表，`a.github.io` 与 `b.github.io` 分别列出。

Closed: true
