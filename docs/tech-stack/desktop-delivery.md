---
kind: technical-spec
description: "Electron Forge 构建、sidecar 进程与打包及 macOS 更新链路的技术约定。"
lifecycle: active
---

# 桌面构建与交付约定

项目级技术约定，不代表已有实现或已验证结果；候选、可选和待决项沿用原标注，适用范围与变更规则见 [专项导航](README.md)。

构建集成通过 Forge hooks 调用 tsdown 与 Vite API，统一管理构建顺序、开发服务器、监听任务和输出目录。[Forge hooks](https://www.electronforge.io/config/hooks)

### 构建职责

| 范围 | 工具与产物 |
| --- | --- |
| Electron main | tsdown，输出 `dist/electron/main.cjs`，由 Electron 执行 |
| Electron preload | tsdown，输出 `dist/electron/preload.cjs`，由 Electron 加载 |
| sidecar 与 Agent | tsdown，target 为 Electron 内置 Node.js 24.14.0，输出到 `dist/sidecar/`，包含 ESM 服务入口及所需 chunks，以 `ELECTRON_RUN_AS_NODE=1` 执行；由 apps/desktop 的构建编排把 apps/server 的入口打出 |
| 共享模块 | 不单独构建；以源码导出，由 sidecar、main / preload 的 tsdown 构建与 renderer 的 Vite 构建打入各自产物，见 [构建与测试归属](architecture.md#构建与测试归属) |
| React renderer | Vite + React / Tailwind 插件，输出 HTML、JS、CSS 与静态资源到 `dist/renderer/` |
| 应用与安装包 | Electron Forge + DMG / ZIP Makers |

main / preload 与 sidecar 都按 Electron 内置 Node.js 设置 target；sidecar 以纯 Node 模式运行，不导入 `electron`；运行时无关的共享模块不得引入 Electron 或 Node 宿主专属模块。tsdown 的 sidecar 构建只生成服务代码，安装包不携带独立运行时。[tsdown 平台配置](https://tsdown.dev/options/platform)

### Forge 构建边界

统一由 `forge.config.ts` 配置插件、Makers、资源、签名、公证和 hooks。桌面 workspace 的 scripts 使用：

```json
{
  "scripts": {
    "start": "electron-forge start",
    "package": "electron-forge package",
    "make": "electron-forge make",
    "publish": "electron-forge publish"
  }
}
```

使用 pnpm 调用这些 scripts，Forge CLI、tsdown 和 Vite 由开发机 Node.js 执行。`package.json` 的 `main` 指向 `dist/electron/main.cjs`，preload 路径指向 `dist/electron/preload.cjs`。main / preload 在同一 tsdown 构建批次中生成；Electron、sidecar 和 renderer 使用独立输出目录，各构建任务只清理自己的目录。

开发时通过 Forge 的 `preStart` hook 接入 tsdown 首次构建和 watch，并通过 Vite API 启动 renderer 开发服务器；首次构建成功且开发服务器就绪后再启动 Electron。开发 URL 通过显式约定的环境变量传给 main；生产环境加载 `dist/renderer/index.html`，renderer 的 Vite `base` 配置为 `./`，确保本地资源路径正确。

开发接线负责在 main / preload 重建后重启 Electron、在 sidecar 重建后重启服务，并在开发会话退出时清理 watcher 和子进程。该逻辑接入 Forge 的开发生命周期，Electron 启动与安装包流程继续由 Forge 管理。

Agent 与 Hono 服务运行在独立的 sidecar 进程中。Electron main 用 `child_process.spawn` 以 `ELECTRON_RUN_AS_NODE=1` 启动 `process.execPath`，stdio 含 `ipc` 通道；sidecar 经 IPC 报告 starting、ready（携带端口与启动令牌）、fatal 和 shutdown-complete。main 负责就绪检测和分级退出：先发 IPC 关闭请求，宽限期后依次 SIGTERM、SIGKILL，并等待进程实际退出。默认时限（apps/desktop 的 `DEFAULT_SIDECAR_TIMEOUTS`）：ready 30 秒，关闭请求宽限 10 秒，SIGTERM 后 5 秒，SIGKILL 后 5 秒，inspect-quit 回答 2 秒。sidecar 在 ready 之后意外退出时，main 重启它并重新交换 cookie，期间协议代理返回 503、renderer 显示重启中，完成后 renderer 连向新地址并以 afterSeq 补齐；一次故障最多连续重启 3 次（间隔 250 毫秒、1 秒、3 秒），用尽后进入终态失败，弹出错误对话框，renderer 停止重连。稳定运行 60 秒后再退出算作新的一次故障。首次启动失败不自动重启。错误对话框与 renderer 的失败提示提供"打开日志文件夹"；sidecar 的 stderr 尾部脱敏后写入 desktop.jsonl。`node:sqlite` 等宿主模块仅在 sidecar 的运行时适配层中导入。访问认证见 [项目架构约定](architecture.md#本地服务访问认证)。

这种启动方式要求 Forge Fuses 配置保持 `RunAsNode` 开启；风险与重新评估条件见 [ADR 0001](../adr/0001-sidecar-on-electron-node.md)。

打包时通过 Forge 的 `prePackage` hook 调用 tsdown，按依赖顺序构建 sidecar / Agent 和 main / preload，并通过 Vite API 构建 renderer；所有构建成功后进入应用打包阶段。应用文件包含 `dist/electron/`、`dist/renderer/` 和所需生产依赖。`packagerConfig.extraResource` 携带 sidecar 入口及 chunks、所需运行依赖和 ripgrep 等资源。

打包时保留实际的生产依赖。pnpm 使用 `nodeLinker: hoisted` 安装布局，避免 Forge 在收集依赖时遗漏链接包；仍须通过安装包运行验收确认 workspace 代码、原生模块与资源已完整收集。`electron`、Node 内置模块（含 `node:sqlite`）和 koffi 等原生模块在对应 tsdown 构建中保留为 external。sidecar 与 main 共用 Electron 的 Node ABI，原生模块统一由 Forge 的原生模块处理和 ASAR 解包配置处理。[Forge 依赖收集说明](https://www.electronforge.io/cli)

### 内置 ripgrep

ripgrep 只由桌面应用分发，packages/agent 不依赖它。apps/desktop 依赖 @vscode/ripgrep：构建时把该包为当前平台解析的可执行文件复制到 `dist/ripgrep/`，开发时使用这份副本，打包时经 `extraResource` 携带到资源目录的 `ripgrep/`；main 启动 sidecar 时把实际路径作为启动参数传入。该包是 ESM 且按自身位置解析平台包，不打进 CommonJS 的 main。apps/server 不导入 ripgrep 包，收到路径后在 adapters 中构造基于 ripgrep 的 grep 实现，并在装配时覆盖内置 grep，遵守 [工具扩展与覆盖](agent-runtime.md#工具扩展与覆盖) 的契约。

传入的路径缺失或不可执行时，sidecar 报告 fatal 并退出，不静默回退到内置实现，以免掩盖打包缺陷；未传入路径（例如脱离桌面单独运行 sidecar）时使用内置 grep。安装包 smoke 需确认 sidecar 实际使用的是随包 ripgrep。

### 随包 node-pty

PTY 后台任务（[命令执行与子进程登记](../subsystems/execution.md#pty-与-stdin)）由 apps/server 依赖的 node-pty 提供，它是带预编译 `pty.node` 与 `spawn-helper` 的原生模块。sidecar 的 tsdown 构建把 `node-pty` 保留为 external（`deps.neverBundle`），`buildSidecar` 在 tsdown 之后把 apps/server 解析到的 node-pty 的 `package.json`、`LICENSE`、`lib/` 与当前平台的 `prebuilds/<platform>-<arch>/` 复制到 `dist/sidecar/node_modules/node-pty/`，并把 `spawn-helper` 设为 0755（npm 包会丢失可执行位）。node-pty 的运行依赖 node-addon-api 只在编译时使用，不复制。sidecar 的 `index.mjs` 按 Node 的解析规则从相邻的 `node_modules` 加载它，开发与打包产物走同一路径。

`dist/sidecar` 经 `extraResource` 原样放在 `Resources/sidecar`，不在 asar 内，因此不需要 asar 解包（`asar.unpack`）或 auto-unpack-natives 插件：`spawn-helper` 是从文件系统直接 exec 的可执行文件，node-pty 自己的 `app.asar` → `app.asar.unpacked` 路径替换也不会触发。`pty.node` 基于 N-API，sidecar 与 main 共用 Electron 的 Node，不需要按 Electron ABI 重新编译。Sidecar 启动时探测 node-pty，日志 `pty backend selected` 带实际加载的路径；产物 smoke 断言 `Resources/sidecar/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper` 可执行、该路径被加载，并在打包应用中运行一个 tty 后台任务读到 `ok`。只打当前平台的预编译产物；扩展到其他平台时按目标平台复制。

### 随包钥匙串读取模块

内置浏览器从 Chrome 导入登录状态时读钥匙串（[内置浏览器](../subsystems/builtin-browser.md#从-chrome-导入登录状态)）。源码是 `apps/desktop/native/keychain.c`：只声明用到的 Node-API C 函数，不依赖 node 头文件或 node-gyp。`buildNative`（`pnpm run build`、Forge 的 `preStart` 与 `prePackage`）在 macOS 上用系统 clang（Xcode 命令行工具）按当前架构编译为 `dist/native/keychain.node`，链接 Security 与 CoreFoundation，缺少 clang 时构建失败；其他平台只建空目录。它经 `extraResource` 放在 `Resources/native`，不在 asar 内，main 进程以 `process.dlopen` 直接加载；Node-API 的 ABI 稳定，不需要按 Electron 版本重新编译。

### 自动更新

`electron-forge make` 生成 ZIP（`MakerZIP`，仅 darwin，自动更新下载的格式）与 DMG（`MakerDMG`，ULFO，首次安装）；`COKO_FORGE_OUT_DIR` 改变产物目录（缺省 `out`）。客户端使用 Electron `autoUpdater`（macOS 为 Squirrel.Mac），由 main 的 `UpdateCoordinator` 接线：更新源只来自构建期的 `COKO_UPDATE_FEED_URL`（`build.ts` 定义为 `__COKO_UPDATE_FEED__`，缺省空），不是用户设置；未打包或更新源为空时 disabled（`not-packaged` / `no-feed`），否则启动 30 秒后与每 6 小时检查一次，状态经 preload 推给设置 → 关于，已下载时经退出确认后 `quitAndInstall`。测试构建另读 `COKO_TEST_UPDATE_FEED_URL`，发布构建忽略。当前做法、状态映射与验证入口见 [安装包、自动更新与发布构建](../subsystems/delivery.md)。[Forge 自动更新说明](https://www.electronforge.io/advanced/auto-update)

当前产物为 adhoc 签名，E2E 只验证到"请求到达 feed、204 为已是最新、下载内容不是合法应用时为 error"，没有验证一次成功的下载与安装。Developer ID 签名、公证与更新 feed 服务端（发布目的地）尚未接入，接入前更新链路不能交付给用户。

保留原清单的首发范围：本地 macOS arm64 构建。Windows、Linux 的 Makers 与更新策略在扩展平台时另行选定；发布目的地确定后，再加入精确锁定为 8.0.1 的对应 Forge Publisher。
