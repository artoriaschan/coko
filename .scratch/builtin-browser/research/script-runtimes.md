---
kind: reference
description: "模型所写脚本的执行环境比对：browser-use TypeScript 版的 fork 子进程与程小帮 node_repl 的一次性工作线程，在隔离、状态保留、helper 执行位置、超时、输出与审批上的差异。"
lifecycle: active
---

# 脚本执行环境比对

核查日期：2026-12-07。研究材料，未批准为 Coko 设计，未实施。只读检查两处，没有运行其中的代码：

- A：`browser-use/browser-use-pi` `6a838a9`，证据前缀 `A/`，路径相对该仓库。
- B：本机 chengxiaobang 仓库 `decompiled/v2.1.5/`，证据前缀 `B/`，路径相对该目录。

Coko 侧可复用的机制见 [Coko 现有的接入点](coko-integration-points.md)。Coko 最终采用的执行环境见 [pi-codemode](pi-codemode.md)。

## 关键差异

| | A browser-use TS 版 | B 程小帮 node_repl |
| --- | --- | --- |
| 跑在哪 | fork 出的子进程加 vm，环境变量为空 | 后端内的工作线程加 vm，每次调用新开 |
| 隔离 | 有 `process`、`require`、`fetch`，自称不是沙箱 | 无 Node 能力，禁用字符串生成代码 |
| 状态保留 | 变量常驻，超时或取消后清空 | 每次新作用域；会话级写屏障在内存里 |
| 页面任意 JS | 有，`page.evaluate` | 没有 |
| 原始 CDP | 完全开放 | 没有 |
| 审批 | 无，只有宿主钩子和域名策略 | 整个脚本按中风险审批；黑名单直接报错 |

## A. browser-use TS 版

**代码在哪跑。** `fork(worker.js, {execPath, execArgv:['--max-old-space-size=256'], env:{}, stdio:[ignore×3,'ipc'], serialization:'json'})`（`A/src/runtime.ts:136-142`）；配置经 IPC 传入（`A/src/worker.ts:23-25`）；子进程内 `createContext` 并开启 `importModuleDynamically`（`A/src/worker.ts:168-174`）。

**隔离。** 文档明写 “A worker is not a security sandbox: code can read files and use the network”（`A/docs/browser.md:49`，同见 `A/README.md:60`）。全局对象（`A/src/worker.ts:230-409,438`）：global、process、Buffer、URL、fetch、AbortController、定时器、structuredClone、TextEncoder / TextDecoder、browser、tabs、page、bu（仅 ultrafast）、search、downloads、workspace、reconnect、solveCaptcha、uploadFile、fillSecret、checkpoint、require、screenshot、showImage、snapshot、artifact、console。没有冻结原型，也没有禁用 `Function`。

**状态。** 用 `replMode:true` 求值，变量在多次调用间常驻（`A/src/worker.ts:447-452`）。超时、取消或崩溃时 SIGKILL，`stateReset=true`（`A/src/runtime.ts:198-211,289-296`）。从磁盘恢复历史后给模型注入一句 “JavaScript bindings and connections were reset”（`A/src/index.ts:285-289`）。

**helper 执行。** worker 自己通过 WebSocket 直连 CDP，不经父进程（`A/src/worker.ts:29`）。helper 失败在脚本里表现为普通抛错。

**浏览器 API。** `page`：`goto(url)`、`info()`、`evaluate(fn|string, arg)`、`waitFor(fn, arg, {timeoutMs})`、`snapshot()`、`clickAt(x,y)`、`typeText(t)`、`pressKey(k,mod)`、`scroll(x,y,dy,dx)`、`screenshot({quality})`、`cdp(method,params)`、`close()`（`A/src/page.ts`）。`tabs`：`list`、`open(url)`、`get(id)`。`browser`：`send(method,params,sessionId)`、`waitFor(event,opts)`。`bu`（仅 ultrafast）：`state()`、`click(id)`、`type(id,text,{enter})`（`A/src/ax.ts:39-48`）。唯一的限制是设置了域名策略时 `Page.navigate` / `Target.createTarget` 要先过域名校验（`A/src/policy.ts:127-141`）。

**超时与中断。** 单次调用默认 120 秒（`A/src/protocol.ts:30`、`A/src/runtime.ts:272-279`）；单个 CDP 操作 20 秒；AbortSignal 触发后 SIGKILL（`A/src/runtime.ts:198-203,314-321`）。

**输出。** console 输出加最后表达式的 inspect 结果（`A/src/worker.ts:473-493,569`）；默认 `maxOutputChars` 12000，超出时全文写到 `.browser-use/cells/<uuid>.txt`（`A/src/index.ts:212`、`A/src/worker.ts:558-559`）；每次最多 4 张图、每张 8 MB，最长边缩到 2048（`A/src/worker.ts:364,515-531`、`A/src/images.ts:72`）。

**审批。** 每次调用不审批，执行中途也不会暂停询问。访问被禁止的域名时直接抛错（`A/src/policy.ts:72`）。

## B. 程小帮 node_repl

**代码在哪跑。** Bun 后端进程里，每次调用 `new Worker(workerPath(), {resourceLimits:{maxOldGenerationSizeMb:64}})`（`B/backend/modules/src/tools/javascript/script-tool.ts:67`）；上下文 `vm.createContext(DONT_CONTEXTIFY, {codeGeneration:{strings:false, wasm:false}})`（`B/backend/auxiliary/tool-script-worker/modules/src/tools/javascript/script-worker.ts:177-181`）。

**隔离。** 工具描述写 “no persistent variables or general Node modules/files/network”（`B/backend/modules/src/tools/javascript/node-repl-tool.ts:16`）。全局对象：browser（及 computer）、agent、print、console（已冻结）、nodeRepl `{write, emitImage}`、由主线程代理的定时器（单个不超过 120 秒、最多 128 个），再加 JS 内建对象（`script-worker.ts:74-119`）。禁用 eval 和从字符串构造 Function，各 api 对象已冻结。没看到冻结内建原型的代码。

**状态。** 每次调用结束都 `worker.terminate()`（`script-tool.ts:106`）。跨调用保留的只有会话级的写屏障和 state / frame 映射，都在内存里（`B/backend/modules/src/tools/javascript/script-session.ts:7-13,142-179`）。进程重启、会话恢复、上下文压缩时这些状态如何处理没查到。

**helper 执行。** worker 发 `call` 消息回主线程，主线程排队串行执行，再交给浏览器桥（`script-tool.ts:195-265`）。每个脚本最多 64 次操作。能确认请求没发出时脚本收到 `ToolOperationError{…, dispatch_status:'not_sent', retry:'reobserve'}`（`:277-291`）；其他情况整个脚本终止，写操作再设写屏障（`:216,293-301`）。

**浏览器 API。** 原始操作 `browser.<op>`：tabs、open、switch、close、goto、back、forward、reload、read、screenshot、click、click_at、hover、select、wait、downloads、fill、press、type、scroll、snapshot、find、query、inspect、frames、network、console、dialog、drag、check、fill_form、history、viewport、save_media、detach（`B/shared/src/builtin-commands.ts:25-30`）。明确排除了 help、upload、js、cdp（`B/backend/modules/src/tools/browser-script-tool.ts:4`）。封装层另有 Playwright 风格定位器（`B/backend/modules/src/tools/javascript/browser-sdk.ts`）。

**超时与中断。** `timeout_ms` 取值 1000–120000，默认 60000（`script-tool.ts:54`）；同步执行段另有上限 min(timeout, 5000)（`:314`）；内存守护在 RSS 增长超过 1 GB 时探测堆（`:16,137-168`）；取消时 terminate。

**输出。** 一段 JSON 文本，后面附图。print 和 `nodeRepl.write` 共用 8000 字符预算（`script-tool.ts:15,109`）；图片取最后一次截图的最多 2 张（`:222-227,239-245`）；没看到落盘。

**审批。** 粒度是整次脚本调用，中风险（`B/backend/modules/src/tools/approval-policy.ts:80-82`）。站点黑名单在执行前拦截，抛出带 `SITE_BLOCKED` 码的 not-sent 错误（`B/backend/modules/src/browser/browser-bridge.ts:265-268`）。

## 对 Coko 有什么意义

- 两家的参数可作参考：A 单次 120 秒、输出 12000 字符、4 张图；B 默认 60 秒、每段脚本最多 64 次操作、2 张图。
- B 的 helper 回主线程执行与写屏障，和 Coko 采用的“函数回主进程执行”是同一种架构。
- A 的“状态重置后给模型一句提示”可在需要时采用。

## 验证范围

只读源码与逆向产物。没有运行任何脚本执行环境。
