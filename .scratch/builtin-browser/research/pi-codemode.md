---
kind: reference
description: "@earendil-works/pi-codemode 1.4.0 的能力与限制：在 QuickJS WebAssembly 虚拟机里运行模型所写的脚本，唯一能力是调用宿主注入的函数；API、隔离、超时、结果格式、打包要求，以及与 Coko 脚本工具的契合点。"
lifecycle: active
---

# pi-codemode 承载脚本执行

核查日期：2026-12-07。研究材料，未批准为 Coko 设计，未实施。只读检查本机克隆的 `earendil-works/pi`，`a92283056`（2026-10-27，v1.4.0 之后 103 个提交），其中 `packages/codemode` 的版本为 1.4.0（CHANGELOG 记为 2026-10-21 发布）。没有安装或运行这个包。证据路径相对该仓库根目录，README 指 `packages/codemode/README.md`。

## 一句话结论

它在编译成 WebAssembly 的 QuickJS 虚拟机里跑模型写的 JavaScript，脚本唯一的能力是调用宿主注入的函数；每次执行新开一个工作线程和一个全新的虚拟机；调用以消息回到宿主线程执行。这三点分别对应 Coko 已定的“脚本碰不到文件、网络和进程”“每次调用全新作用域”“浏览器函数回宿主执行”。

## 1. 包信息

- 名称 `@earendil-works/pi-codemode`，版本 1.4.0，MIT，描述为 “Sandboxed JavaScript execution where the only capability is calling injected tools”（`packages/codemode/package.json`）。
- 只依赖 `quickjs-wasi` 3.6.2，没有 pi 的其他依赖。`engines` 要求 Node ≥22.19.0。Coko 的 Electron 41.0.3 内置 Node.js 24.14.0。
- Coko 使用的 `pi-agent-core`、`pi-ai`、`pi-mcp` 同为 1.4.0。
- pi 的编程 agent 用它实现内置的 `codemode` 工具（README:5）。

## 2. 用法

```ts
import { CodemodeSandbox } from "@earendil-works/pi-codemode";

const sandbox = new CodemodeSandbox({ timeoutMs: 60_000, tools: [{ name, execute }] });
const result = await sandbox.execute(code, { signal });
await sandbox.close();
```

`code` 是一个 async 函数体，`return` 和顶层 `await` 可用（README:47）。三种沙箱共用一套 API：Node 与 Bun 用 `CodemodeSandbox`（每次执行一个工作线程）；Cloudflare 用 `RemoteCodemodeSandbox`；`InlineCodemodeSandbox` 在调用线程上运行（README:7-14）。

## 3. 脚本里有什么

- `tools.<name>(args)` 返回 promise；参数和结果经 JSON 往返；工具抛错时以同样的消息 reject（README:49）。
- `globals`：以顶层函数的形式调用，不记入 `result.calls`。名字形如 `models.classify` 时函数挂在冻结的 `models` 对象上；`spread: true` 时 `execute` 收到全部调用参数的数组（README:54）。
- `text(value)`、`console.*` 追加文本输出；`image(urlOrItem)` 追加图片，接受 base64 `data:` URL 或图片块，拒绝远程 URL（README:51-52）。
- `exit()` 立即成功结束；`store(key, value)` / `load(key)` 同步读写 JSON 值。
- 除此之外什么都没有：没有定时器、`fetch`、`process`、`require`、模块、`WebAssembly`。`eval` 和 `Function` 可用，但只在同一个虚拟机里产生代码（README:56）。

## 4. 隔离是怎么做的

- 每次 `execute()` 启动一个工作线程（含虚拟机创建约 20 毫秒），从编译好的 wasm 模块实例化一个全新的 QuickJS 虚拟机。虚拟机是独立的 wasm 实例，有自己的线性内存；它的导入只有一个 WASI 垫片（时钟、随机数、被丢弃的标准输出）和一个宿主调用入口（README:362）。
- 工具调用以消息转给宿主线程，宿主执行后把 JSON 结果传回（README:366）。
- 宿主持有截止时间和中断信号，触发时设置共享的中断标志并 `worker.terminate()`。

## 5. 限额与中断

- `timeoutMs`：`Infinity` 时不设截止时间，脚本运行到结束或 `signal` 中断（README:58）。等待一个不可能完成的 promise 的脚本会立即失败而不是挂起。
- `memoryLimitBytes`：限制虚拟机堆，默认每个虚拟机 32 MiB（README:60,219）。
- 中断预算：脚本只做计算、不调用工具时，由 QuickJS 的中断轮询计数限制，默认 100000 次，在 Apple M 系列笔记本上约 2 秒的紧循环（README:216-217）。
- `acquireWorker()` 与 `onWorkerStarted(exited)` 供宿主做并发准入和跟踪工作线程的实际退出（README:64-78）。

## 6. 结果

`execute()` 不因脚本失败而 reject。`result.error.kind` 取值：`script`（脚本抛错或解析失败，栈指向 `codemode.js:<line>`）、`timeout`、`aborted`、`sandbox`（README:347-354）。

`result.output` 按产生顺序保存文本和图片项，失败的执行也保留；项的形状与 `@earendil-works/pi-ai` 的 `TextContent`、`ImageContent` 一致（README:312,356）。`result.calls` 列出每次工具调用及其状态；脚本返回时仍在运行的调用通过工具的 `signal` 中止并记为 `cancelled`。

## 7. 与 pi-agent-core 一起用

README:266-312 给出把 `execute()` 包成 `AgentTool` 的写法。直接调用 `tool.execute()` 会跳过 agent 的 `beforeToolCall` 和 `afterToolCall` 钩子；要让嵌套调用也经过钩子，用 `@earendil-works/pi-agent-core` 的 `runToolCall()`（`packages/agent/src/agent-loop.ts:821`），示例见 `packages/agent/examples/mcp-codemode/tools.ts:80-98`。

`renderDeclarations({ tools, globals })` 把带 `description`、`inputSchema`、`outputSchema` 的工具和全局函数渲染成 TypeScript 声明，用于面向模型的工具说明（README:250-264）。

## 8. 打包要求

默认从已安装的包里加载 `quickjs-wasi/quickjs.wasm`，并启动位于包模块旁边的 worker 文件。宿主被打包后这两个文件都不在磁盘上，需要传入 `wasm: loadQuickJSWasm(path)` 和 `workerUrl`，worker 入口文件内容为 `import "@earendil-works/pi-codemode/worker";`（README:106-124）。QuickJS 的 wasm 约 640 KB（README:173）。

## 9. 其他能力

- `store` / `load`：沙箱本身不持久化，宿主把当前值作为 `options.store` 传入，成功的结果在 `result.storeWrites` 里报告改动（README:80-92）。
- `sandbox.start(code, options)`：确定性运行，时间、随机数、时区固定，宿主按序号应答每次调用，可据调用结果的日志在重启后重放（README:314-343）。
- `parseCodemodeSource()`：脚本首行可带 `// @options: {"max_output_tokens":…, "timeout_ms":…}`（README:94-104）。

## 与 Coko 脚本工具的契合与差异

**契合**

- 浏览器函数用 `globals` 挂成 `page.*`、`tabs.*`、`bu.*`，写法可与 browser-use 官方 TS 版保持一致。
- 超时、中断、内存上限、输出与图片格式现成。
- 嵌套调用可经 `runToolCall()` 进入 `beforeToolCall`，Coko 的权限判定正是挂在这个钩子上；“脚本执行中途遇到未允许的站点时暂停询问”有可能复用现有审批流程。

**差异与代价**

- 参数和结果经 JSON 往返：`page.evaluate` 只能传代码字符串，不能传函数对象；截图通过 `image()` 输出。
- QuickJS 是解释器，重计算比 V8 慢（README:374）。
- sidecar 是打包产物，要把 wasm 和 worker 入口作为额外资源。
- 审批等待期间的超时计时需要宿主自己处理，例如用 `timeoutMs: Infinity` 加自管的中断信号。

## 没有核实的

- Coko 的包源能否安装到这个包。本机默认包源查询返回 403，没有换 Coko 实际使用的包源验证。
- 它在以 `ELECTRON_RUN_AS_NODE` 运行的 sidecar 里能否启动工作线程并加载 wasm，包括打包后的资源路径。
- Coko 的权限判定能否在外层工具执行期间再进一次，以及调度器对执行槽的占用。

## 验证范围

只读 README、package.json、CHANGELOG 与相关源码位置。没有安装或运行。
