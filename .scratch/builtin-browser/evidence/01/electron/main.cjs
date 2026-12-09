// 一次性原型（01 号验证票）：在 Electron 41 的 <webview> 进程内调试会话（webContents.debugger）上实测 CDP 命令、用户操作、开发者工具互斥与后台网页。
// 不进入产品。运行：electron main.cjs <输出 JSON 路径>。窗口从不显示，macOS 下为 accessory，不抢前台。
const { app, BrowserWindow, nativeImage } = require('electron')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const out = process.argv[process.argv.length - 1]
const results = { versions: { ...process.versions }, phases: {} }
const log = (...args) => console.log('[proto]', ...args)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const timeout = (promise, ms, label) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout ${ms}ms: ${label}`)), ms))])

// 全局兜底：任何情况下 400 秒后退出。
setTimeout(() => {
  results.fatal = 'global timeout'
  fs.writeFileSync(out, JSON.stringify(results, null, 2))
  app.exit(2)
}, 400_000).unref()

const NAMES = ['visible', 'hiddenLater', 'hiddenFromStart', 'collapsed', 'visHidden', 'noThrottle']
const shell = (port) => `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0;display:flex;flex-wrap:wrap} .pane{width:600px;height:400px;overflow:hidden;flex:none}
  webview{width:600px;height:400px;display:inline-flex}
</style></head><body>
${NAMES.map(
  (n) =>
    `<div class="pane" id="p-${n}"><webview id="${n}" partition="persist:proto" src="http://localhost:${port}/page.html?v=${n}"` +
    `${n === 'noThrottle' ? ' webpreferences="backgroundThrottling=no"' : ''}${n === 'hiddenFromStart' ? ' style="display:none"' : ''}></webview></div>`,
).join('\n')}
</body></html>`

function serve() {
  const dir = __dirname
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/shell.html') {
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end(shell(server.address().port))
    }
    if (url.pathname === '/ping') {
      res.writeHead(200, { 'content-type': 'text/plain' })
      return res.end('pong')
    }
    const file = path.join(dir, path.basename(url.pathname))
    if (!fs.existsSync(file)) {
      res.writeHead(404)
      return res.end()
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(fs.readFileSync(file))
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

/** 包一层：记录调试会话的事件，命令带超时。 */
function session(wc) {
  const dbg = wc.debugger
  const events = []
  const onMessage = (_e, method, params, sessionId) => events.push({ method, params, sessionId, at: Date.now() })
  dbg.on('message', onMessage)
  const detaches = []
  dbg.on('detach', (_e, reason) => detaches.push(reason))
  return {
    dbg,
    events,
    detaches,
    attach() {
      if (!dbg.isAttached()) dbg.attach('1.3')
    },
    detach() {
      if (dbg.isAttached()) dbg.detach()
    },
    send: (method, params = {}, sessionId, ms = 5000) => timeout(dbg.sendCommand(method, params, sessionId), ms, method),
    waitEvent: async (method, ms = 5000, since = 0) => {
      const start = Date.now()
      while (Date.now() - start < ms) {
        const found = events.find((e) => e.method === method && e.at >= since)
        if (found) return found
        await sleep(25)
      }
      throw new Error(`no event ${method} within ${ms}ms`)
    },
    dispose() {
      dbg.removeListener('message', onMessage)
    },
  }
}

async function run(name, fn) {
  try {
    const value = await fn()
    return { ok: true, ...(value === undefined ? {} : { value }) }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
}

/** 截图解码：尺寸、是否全为同一颜色、红色像素占比（页面上有一个红色方块）。 */
function inspectPng(base64) {
  const image = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'))
  const { width, height } = image.getSize()
  const bitmap = image.toBitmap() // BGRA
  let red = 0
  let first = bitmap.readUInt32LE(0)
  let uniform = true
  for (let i = 0; i < bitmap.length; i += 4) {
    if (uniform && bitmap.readUInt32LE(i) !== first) uniform = false
    if (bitmap[i + 2] > 200 && bitmap[i + 1] < 80 && bitmap[i] < 80) red++
  }
  return { width, height, uniform, redPixels: red }
}

async function cdpCatalogue(wc) {
  const s = session(wc)
  s.attach()
  const r = {}
  r['Page.enable'] = await run('', () => s.send('Page.enable'))
  r['Runtime.enable'] = await run('', () => s.send('Runtime.enable'))
  r['DOM.enable'] = await run('', () => s.send('DOM.enable'))
  r['Accessibility.enable'] = await run('', () => s.send('Accessibility.enable'))
  r['Network.enable'] = await run('', () => s.send('Network.enable'))
  r['Page.getFrameTree'] = await run('', async () => {
    const t = await s.send('Page.getFrameTree')
    return { frameId: t.frameTree.frame.id, url: t.frameTree.frame.url, children: (t.frameTree.childFrames ?? []).map((c) => c.frame.url) }
  })
  const frameId = r['Page.getFrameTree'].value?.frameId
  let buttonBackendId
  r['Accessibility.getFullAXTree'] = await run('', async () => {
    const t = await s.send('Accessibility.getFullAXTree', {})
    const button = t.nodes.find((n) => n.role?.value === 'button' && n.name?.value === 'Press me')
    buttonBackendId = button?.backendDOMNodeId
    const iframeInner = t.nodes.find((n) => n.name?.value === 'Inner button')
    return { nodes: t.nodes.length, button: Boolean(button), crossSiteIframeButtonVisible: Boolean(iframeInner) }
  })
  r['Accessibility.getFullAXTree(frameId)'] = await run('', async () => (await s.send('Accessibility.getFullAXTree', { frameId })).nodes.length)
  r['Accessibility.getPartialAXTree'] = await run('', async () => {
    const t = await s.send('Accessibility.getPartialAXTree', { backendNodeId: buttonBackendId, fetchRelatives: true })
    return t.nodes.length
  })
  let objectId
  r['DOM.resolveNode'] = await run('', async () => {
    const o = await s.send('DOM.resolveNode', { backendNodeId: buttonBackendId, objectGroup: 'proto' })
    objectId = o.object.objectId
    return o.object.description
  })
  r['DOM.describeNode'] = await run('', async () => (await s.send('DOM.describeNode', { backendNodeId: buttonBackendId })).node.nodeName)
  r['DOM.scrollIntoViewIfNeeded'] = await run('', () => s.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: buttonBackendId }))
  r['DOM.getBoxModel'] = await run('', async () => (await s.send('DOM.getBoxModel', { backendNodeId: buttonBackendId })).model.content.slice(0, 2))
  r['DOM.getDocument'] = await run('', async () => (await s.send('DOM.getDocument', { depth: 1 })).root.nodeName)
  r['DOM.getNodeForLocation'] = await run('', async () => {
    const box = (await s.send('DOM.getBoxModel', { backendNodeId: buttonBackendId })).model.content
    const n = await s.send('DOM.getNodeForLocation', { x: Math.round(box[0] + 3), y: Math.round(box[1] + 3), includeUserAgentShadowDOM: false })
    return { sameNode: n.backendNodeId === buttonBackendId }
  })
  r['DOM.focus'] = await run('', async () => {
    const input = await s.send('Runtime.evaluate', { expression: 'document.getElementById("field")', objectGroup: 'proto' })
    const node = await s.send('DOM.describeNode', { objectId: input.result.objectId })
    await s.send('DOM.focus', { backendNodeId: node.node.backendNodeId })
    return (await s.send('Runtime.evaluate', { expression: 'document.activeElement.id', returnByValue: true })).result.value
  })
  r['Runtime.evaluate'] = await run('', async () => (await s.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true })).result.value)
  r['Runtime.evaluate(awaitPromise)'] = await run(
    '',
    async () => (await s.send('Runtime.evaluate', { expression: 'fetch("/ping").then(r => r.text())', awaitPromise: true, returnByValue: true })).result.value,
  )
  r['Runtime.callFunctionOn'] = await run(
    '',
    async () => (await s.send('Runtime.callFunctionOn', { objectId, functionDeclaration: 'function(){return this.textContent}', returnByValue: true })).result.value,
  )
  r['Runtime.getProperties'] = await run('', async () => (await s.send('Runtime.getProperties', { objectId, ownProperties: true })).result.length)
  r['Runtime.releaseObject'] = await run('', () => s.send('Runtime.releaseObject', { objectId }))
  r['Runtime.releaseObjectGroup'] = await run('', () => s.send('Runtime.releaseObjectGroup', { objectGroup: 'proto' }))
  r['Network events'] = await run('', async () => {
    const since = Date.now()
    await s.send('Runtime.evaluate', { expression: 'fetch("/ping?x=" + Math.random()).then(r => r.text())', awaitPromise: true })
    const sent = await s.waitEvent('Network.requestWillBeSent', 3000, since)
    const done = await s.waitEvent('Network.loadingFinished', 3000, since)
    return { requestWillBeSent: sent.params.request.url, loadingFinished: Boolean(done) }
  })
  r['Input.insertText'] = await run('', async () => {
    await s.send('Runtime.evaluate', { expression: 'document.getElementById("field").value="";document.getElementById("field").focus()' })
    await s.send('Input.insertText', { text: 'héllo 你好' })
    return (await s.send('Runtime.evaluate', { expression: 'document.getElementById("field").value', returnByValue: true })).result.value
  })
  r['Input.dispatchKeyEvent'] = await run('', async () => {
    for (const type of ['keyDown', 'keyUp'])
      await s.send('Input.dispatchKeyEvent', { type, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 })
    await s.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', text: 'a', windowsVirtualKeyCode: 65 })
    await s.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 })
    return (await s.send('Runtime.evaluate', { expression: 'document.getElementById("field").value', returnByValue: true })).result.value
  })
  r['Input.dispatchMouseEvent'] = await run('', async () => {
    await s.send('Runtime.evaluate', { expression: 'window.scrollTo(0,0); window.__clicks = 0' })
    const box = (await s.send('DOM.getBoxModel', { backendNodeId: buttonBackendId })).model.content
    const x = (box[0] + box[2]) / 2
    const y = (box[1] + box[5]) / 2
    await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await s.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await s.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    return (await s.send('Runtime.evaluate', { expression: 'window.__clicks', returnByValue: true })).result.value
  })
  r['Page.captureScreenshot'] = await run('', async () => inspectPng((await s.send('Page.captureScreenshot', { format: 'png' })).data))
  r['Page.javascriptDialogOpening + Page.handleJavaScriptDialog'] = await run('', async () => {
    const since = Date.now()
    await s.send('Runtime.evaluate', { expression: 'setTimeout(() => { window.__confirm = confirm("proto?") }, 0); 1' })
    const ev = await s.waitEvent('Page.javascriptDialogOpening', 4000, since)
    await s.send('Page.handleJavaScriptDialog', { accept: true })
    await sleep(100)
    const value = (await s.send('Runtime.evaluate', { expression: 'window.__confirm', returnByValue: true })).result.value
    return { type: ev.params.type, message: ev.params.message, confirmResult: value }
  })
  r['Page.navigate (cross-site) and stay attached'] = await run('', async () => {
    const port = new URL(wc.getURL()).port
    const since = Date.now()
    await s.send('Page.navigate', { url: `http://127.0.0.1:${port}/page.html?v=visible-nav` })
    await s.waitEvent('Page.loadEventFired', 5000, since)
    const href = (await s.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).result.value
    return { href, attached: s.dbg.isAttached(), detaches: [...s.detaches] }
  })
  // 跨进程 iframe：页面级会话上用 Target.setAutoAttach(flatten) 接管子会话（设计阶段待评估的做法）。
  r['Target.setAutoAttach(flatten) OOPIF'] = await run('', async () => {
    const since = Date.now()
    await s.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    const ev = await s.waitEvent('Target.attachedToTarget', 4000, since)
    const sid = ev.params.sessionId
    const ax = await s.send('Accessibility.getFullAXTree', {}, sid)
    const inner = ax.nodes.find((n) => n.name?.value === 'Inner button')
    const title = (await s.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, sid)).result.value
    return { type: ev.params.targetInfo.type, url: ev.params.targetInfo.url, childAxHasInnerButton: Boolean(inner), childTitle: title }
  })
  r['Target.getTargets (browser-level)'] = await run('', async () => (await s.send('Target.getTargets')).targetInfos.length)
  r['Target.createTarget (browser-level)'] = await run('', async () => (await s.send('Target.createTarget', { url: 'about:blank' })).targetId)
  r['Browser.setDownloadBehavior (browser-level)'] = await run('', () => s.send('Browser.setDownloadBehavior', { behavior: 'deny' }))
  s.detach()
  s.dispose()
  return r
}

/** 调试会话附着期间的用户操作（经 sendInputEvent，走与真实输入相同的 RenderWidgetHost 路径），以及按需附着 / 分离。 */
async function userWhileAttached(wc) {
  const s = session(wc)
  const r = {}
  const evalPage = (code) => wc.executeJavaScript(code)
  await wc.loadURL(wc.getURL().replace(/\?.*/, '?v=user'))
  await sleep(300)
  s.attach()
  await s.send('Runtime.enable')
  const rect = await evalPage('(() => { const r = document.getElementById("btn").getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2} })()')
  const fieldRect = await evalPage('(() => { const r = document.getElementById("field").getBoundingClientRect(); return {x: r.x + 5, y: r.y + 5} })()')
  const click = (p) => {
    wc.sendInputEvent({ type: 'mouseDown', x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: 1 })
  }
  const type = (text) => {
    for (const ch of text) {
      wc.sendInputEvent({ type: 'keyDown', keyCode: ch })
      wc.sendInputEvent({ type: 'char', keyCode: ch })
      wc.sendInputEvent({ type: 'keyUp', keyCode: ch })
    }
  }
  click(rect)
  await sleep(200)
  r.userClickWhileAttached = await evalPage('window.__clicks || 0')
  click(fieldRect)
  type('abc')
  await sleep(200)
  // 同时由调试会话插入文本：两路输入并存。
  await s.send('Input.insertText', { text: 'XY' })
  type('d')
  await sleep(200)
  r.userTypingInterleavedWithCdp = await evalPage('document.getElementById("field").value')
  r.cdpStillWorks = (await s.send('Runtime.evaluate', { expression: '1+1', returnByValue: true })).result.value
  // 空闲分离后用户继续操作，再按需附着。
  s.detach()
  click(rect)
  await sleep(200)
  r.userClickAfterDetach = await evalPage('window.__clicks || 0')
  const attachTimes = []
  for (let i = 0; i < 5; i++) {
    const t0 = process.hrtime.bigint()
    s.attach()
    await s.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true })
    attachTimes.push(Number(process.hrtime.bigint() - t0) / 1e6)
    s.detach()
  }
  r.attachPlusFirstEvaluateMs = attachTimes.map((t) => Math.round(t * 10) / 10)
  r.detachEvents = [...s.detaches]
  // 分离后先前取得的 objectId 不再可用（重新附着是新的会话）。
  s.attach()
  const o = await s.send('Runtime.evaluate', { expression: 'document.body' })
  s.detach()
  s.attach()
  r.oldObjectIdAfterReattach = await run('', () => s.send('Runtime.callFunctionOn', { objectId: o.result.objectId, functionDeclaration: 'function(){return 1}' }))
  s.detach()
  s.dispose()
  return r
}

/** 后台网页：每个网页读取可访问性树、执行页面 JS、requestAnimationFrame、截图与鼠标点击。 */
async function background(byName, label) {
  const r = {}
  for (const name of Object.keys(byName)) {
    const wc = byName[name]
    const s = session(wc)
    s.attach()
    const row = {}
    row.visibilityState = await run('', async () => (await s.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true })).result.value)
    row.axTree = await run('', async () => {
      const t = await s.send('Accessibility.getFullAXTree', {})
      return { nodes: t.nodes.length, button: t.nodes.some((n) => n.role?.value === 'button' && /Press me|Pressed/.test(n.name?.value ?? '')) }
    })
    row.evaluate = await run('', async () => (await s.send('Runtime.evaluate', { expression: 'document.title + " " + innerWidth + "x" + innerHeight', returnByValue: true })).result.value)
    row.requestAnimationFrame = await run(
      '',
      async () =>
        (
          await s.send('Runtime.evaluate', {
            expression: 'Promise.race([new Promise(r => requestAnimationFrame(() => r("fired"))), new Promise(r => setTimeout(() => r("not fired in 1s"), 1000))])',
            awaitPromise: true,
            returnByValue: true,
          })
        ).result.value,
    )
    row.captureScreenshot = await run('', async () => inspectPng((await s.send('Page.captureScreenshot', { format: 'png' }, undefined, 4000)).data))
    row.captureScreenshotFromSurfaceFalse = await run('', async () =>
      inspectPng((await s.send('Page.captureScreenshot', { format: 'png', fromSurface: false }, undefined, 4000)).data),
    )
    row.electronCapturePage = await run('', async () => {
      const img = await timeout(wc.capturePage(), 4000, 'capturePage')
      return { ...img.getSize(), empty: img.isEmpty() }
    })
    row.cdpMouseClick = await run('', async () => {
      await s.send('Runtime.evaluate', { expression: 'window.scrollTo(0,0); window.__clicks = 0' })
      const box = (await s.send('Runtime.evaluate', { expression: '(() => { const r = document.getElementById("btn").getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2] })()', returnByValue: true })).result.value
      await s.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box[0], y: box[1], button: 'left', clickCount: 1 })
      await s.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box[0], y: box[1], button: 'left', clickCount: 1 })
      return (await s.send('Runtime.evaluate', { expression: 'window.__clicks', returnByValue: true })).result.value
    })
    row.domClickViaEvaluate = await run('', async () => (await s.send('Runtime.evaluate', { expression: 'window.__clicks = 0; document.getElementById("btn").click(); window.__clicks', returnByValue: true })).result.value)
    s.detach()
    s.dispose()
    r[name] = row
  }
  return { label, rows: r }
}

/** CDP 文本输入的前提：窗口隐藏时网页容器没有焦点，Input.insertText / dispatchKeyEvent(text) 是否生效，及两种补救。 */
async function textInput(wc) {
  const s = session(wc)
  s.attach()
  const value = async () => (await s.send('Runtime.evaluate', { expression: 'document.getElementById("field").value', returnByValue: true })).result.value
  const reset = () =>
    s.send('Runtime.evaluate', { expression: 'window.scrollTo(0,0); var f = document.getElementById("field"); f.value = ""; f.focus(); document.hasFocus()', returnByValue: true })
  const r = {}
  r.documentHasFocusAfterJsFocus = (await reset()).result.value
  await s.send('Input.insertText', { text: 'plain' })
  r.insertTextPlain = await value()
  await s.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  r.documentHasFocusWithEmulation = (await reset()).result.value
  await s.send('Input.insertText', { text: 'emulated' })
  await s.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '!', text: '!' })
  await s.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '!' })
  r.insertTextAndKeyWithFocusEmulation = await value()
  await s.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  s.detach()
  s.attach()
  // 另一种补救：先用 CDP 鼠标点击输入框。
  await reset()
  const box = (await s.send('Runtime.evaluate', { expression: '(() => { const r = document.getElementById("field").getBoundingClientRect(); return [r.x + 5, r.y + 5] })()', returnByValue: true }))
    .result.value
  await s.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box[0], y: box[1], button: 'left', clickCount: 1 })
  await s.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box[0], y: box[1], button: 'left', clickCount: 1 })
  await s.send('Input.insertText', { text: 'clicked' })
  r.insertTextAfterCdpClick = await value()
  r.webContentsFocusedAfterCdpClick = wc.isFocused()
  s.detach()
  s.dispose()
  return r
}

/** 页面级会话能否经 Target 域够到其他 target（应用主窗口的页面）：原始 CDP 拒绝名单的依据。 */
async function targetReach(wc, shellUrl) {
  const s = session(wc)
  s.attach()
  const r = {}
  r.getTargets = await run('', async () => (await s.send('Target.getTargets')).targetInfos.map((t) => `${t.type} ${t.url.replace(/:\d+/, ':PORT')}`))
  r.attachToShellPage = await run('', async () => {
    const targets = (await s.send('Target.getTargets')).targetInfos
    const shell = targets.find((t) => t.url === shellUrl)
    const { sessionId } = await s.send('Target.attachToTarget', { targetId: shell.targetId, flatten: true })
    const href = (await s.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, sessionId)).result.value
    return { attached: true, shellHref: href.replace(/:\d+/, ':PORT') }
  })
  r.attachToBrowserTarget = await run('', async () => (await s.send('Target.attachToBrowserTarget')).sessionId)
  s.detach()
  s.dispose()
  return r
}

/** 后台网页截图失败时的补救：Electron capturePage 的 stayHidden、invalidate 后重试、焦点模拟、设备尺寸覆盖，以及把容器移出视口而不是缩为 0。 */
async function remedies(win, byName) {
  await win.webContents.executeJavaScript(`
    document.getElementById('p-collapsed').style.width = '0px';
    document.getElementById('visHidden').style.visibility = 'hidden';
    document.getElementById('hiddenLater').style.display = 'none';
    var pane = document.getElementById('p-visible'); pane.style.position = 'fixed'; pane.style.left = '-10000px';
  `)
  await sleep(1500)
  const r = {}
  for (const name of ['collapsed', 'visHidden', 'hiddenLater', 'visible', 'hiddenFromStart']) {
    const wc = byName[name]
    const s = session(wc)
    s.attach()
    const row = {}
    row.layout = name === 'visible' ? 'pane moved off-viewport (position:fixed; left:-10000px), full size' : name
    row.plain = await run('', async () => inspectPng((await s.send('Page.captureScreenshot', { format: 'png' }, undefined, 4000)).data))
    row.capturePageStayHidden = await run('', async () => {
      const img = await timeout(wc.capturePage(undefined, { stayHidden: true, stayAwake: true }), 4000, 'capturePage stayHidden')
      return { ...img.getSize(), empty: img.isEmpty() }
    })
    row.invalidateThenCapture = await run('', async () => {
      wc.invalidate()
      await sleep(200)
      return inspectPng((await s.send('Page.captureScreenshot', { format: 'png' }, undefined, 4000)).data)
    })
    row.focusEmulationThenCapture = await run('', async () => {
      await s.send('Emulation.setFocusEmulationEnabled', { enabled: true })
      return inspectPng((await s.send('Page.captureScreenshot', { format: 'png' }, undefined, 4000)).data)
    })
    row.deviceMetricsOverrideThenCapture = await run('', async () => {
      await s.send('Emulation.setDeviceMetricsOverride', { width: 600, height: 400, deviceScaleFactor: 1, mobile: false })
      try {
        return inspectPng((await s.send('Page.captureScreenshot', { format: 'png' }, undefined, 4000)).data)
      } finally {
        await s.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      }
    })
    s.detach()
    s.dispose()
    r[name] = row
  }
  return r
}

/** 开发者工具与调试会话的先后两种顺序；开发者工具装进一个从不显示的窗口（setDevToolsWebContents），每种顺序单独一个进程。 */
async function devtoolsOrder(wc, mode) {
  const s = session(wc)
  const h = new BrowserWindow({ show: false })
  const r = { mode }
  const open = async () => {
    wc.setDevToolsWebContents(h.webContents)
    const opened = new Promise((resolve) => wc.once('devtools-opened', resolve))
    wc.openDevTools({ mode: 'detach', activate: false })
    await timeout(opened, 8000, 'devtools-opened')
    await timeout(
      new Promise((resolve) => (h.webContents.isLoading() ? h.webContents.once('did-finish-load', resolve) : resolve())),
      8000,
      'devtools frontend load',
    )
    await sleep(1500)
    r.devtoolsHostUrl = h.webContents.getURL().slice(0, 40)
    r.devtoolsHostVisible = h.isVisible()
  }
  const probe = async (label) => {
    r[label] = await run('', async () => ({
      debuggerAttached: s.dbg.isAttached(),
      evaluate: (await s.send('Runtime.evaluate', { expression: '"ok"', returnByValue: true })).result.value,
      detaches: [...s.detaches],
    }))
  }
  if (mode === 'devtools-attach-first') {
    s.attach()
    await probe('beforeOpen')
    r.open = await run('', open)
    await probe('afterOpen')
    // 开发者工具前端自己也会发 Runtime.evaluate：两边的会话互不影响。
    r.devtoolsFrontendCanEvaluate = await run('', async () => h.webContents.executeJavaScript('typeof SDK !== "undefined" || document.title'))
    wc.closeDevTools()
    await sleep(500)
    await probe('afterClose')
  } else {
    r.open = await run('', open)
    r.attach = await run('', () => s.attach())
    await probe('afterAttach')
    wc.closeDevTools()
    await sleep(500)
    await probe('afterClose')
  }
  s.detach()
  h.destroy()
  s.dispose()
  return r
}

app.whenReady().then(async () => {
  try {
    if (process.platform === 'darwin') {
      app.setActivationPolicy('accessory')
      app.dock?.hide()
    }
    const server = await serve()
    const port = server.address().port
    const guests = []
    app.on('web-contents-created', (_e, wc) => {
      if (wc.getType() === 'webview') guests.push(wc)
    })
    const win = new BrowserWindow({ show: false, width: 1800, height: 900, webPreferences: { webviewTag: true, contextIsolation: true, nodeIntegration: false, sandbox: true } })
    // 与规格一致：附着时强制网页容器的配置。
    win.webContents.on('will-attach-webview', (_e, prefs) => {
      delete prefs.preload
      prefs.nodeIntegration = false
      prefs.contextIsolation = true
      prefs.sandbox = true
    })
    await win.loadURL(`http://localhost:${port}/shell.html`)
    const start = Date.now()
    while (guests.filter((g) => !g.isLoading() && g.getURL().includes('page.html')).length < NAMES.length && Date.now() - start < 15000) await sleep(100)
    await sleep(500)
    const byName = {}
    for (const g of guests) {
      const v = new URL(g.getURL()).searchParams.get('v')
      if (v) byName[v] = g
    }
    results.guests = Object.keys(byName)
    results.windowVisible = win.isVisible()
    log('guests', results.guests)

    const mode = process.env.PROTO_MODE ?? 'main'
    results.mode = mode
    // 生命周期诊断：渲染进程退出、网页容器销毁、窗口关闭。
    results.lifecycle = []
    const t0 = Date.now()
    const watch = (label, wc) => {
      wc.on('render-process-gone', (_e, d) => results.lifecycle.push({ label, event: 'render-process-gone', reason: d.reason, exitCode: d.exitCode, ms: Date.now() - t0 }))
      wc.on('destroyed', () => results.lifecycle.push({ label, event: 'destroyed', ms: Date.now() - t0 }))
    }
    watch('shell', win.webContents)
    for (const [n, g] of Object.entries(byName)) watch(n, g)
    win.on('closed', () => results.lifecycle.push({ label: 'window', event: 'closed', ms: Date.now() - t0 }))
    const mark = (label) => results.lifecycle.push({ label, event: 'phase-start', ms: Date.now() - t0 })
    const shellUrl = `http://localhost:${port}/shell.html`
    if (mode === 'main') {
      mark('cdpCatalogue')
      results.phases.cdpCatalogue = await cdpCatalogue(byName.visible)
      mark('textInput')
      results.phases.textInput = await textInput(byName.collapsed)
      mark('targetReach')
      results.phases.targetReach = await targetReach(byName.visHidden, shellUrl)
      mark('userWhileAttached')
      results.phases.userWhileAttached = await userWhileAttached(byName.visible)
      mark('backgroundBeforeHiding')
      results.phases.backgroundBeforeHiding = await background(byName, 'window hidden; hiddenFromStart is display:none since creation; others laid out normally')
      // 切换：tab 未选中（display:none）、右栏收起（容器宽度 0）、visibility:hidden；noThrottle 同为 display:none 但关闭 backgroundThrottling。
      mark('hide')
      await win.webContents.executeJavaScript(`
        document.getElementById('hiddenLater').style.display = 'none';
        document.getElementById('noThrottle').style.display = 'none';
        document.getElementById('p-collapsed').style.width = '0px';
        document.getElementById('visHidden').style.visibility = 'hidden';
      `)
      await sleep(2000)
      mark('backgroundAfterHiding')
      results.phases.backgroundAfterHiding = await background(byName, 'window hidden; hiddenLater/noThrottle display:none after load; collapsed pane width 0; visHidden visibility:hidden')
      if (!win.isDestroyed()) {
        mark('reshow')
        await win.webContents.executeJavaScript(
          `document.getElementById('hiddenLater').style.display = ''; document.getElementById('p-collapsed').style.width = '600px'; document.getElementById('visHidden').style.visibility = '';`,
        )
        await sleep(800)
        results.phases.backgroundAfterReshow = await background({ hiddenLater: byName.hiddenLater, collapsed: byName.collapsed, visHidden: byName.visHidden }, 'restored')
      }
    } else if (mode === 'layouts') {
      // 不显示的网页换几种保持“可见布局”的摆法：被上层元素盖住、opacity 0、容器只留 1px、截图前临时恢复显示。
      await win.webContents.executeJavaScript(`
        var upper = document.getElementById('p-visible'); upper.style.position = 'absolute'; upper.style.left = '0'; upper.style.top = '0'; upper.style.zIndex = '2'; upper.style.background = 'white';
        var under = document.getElementById('p-hiddenLater'); under.style.position = 'absolute'; under.style.left = '0'; under.style.top = '0'; under.style.zIndex = '1';
        document.getElementById('visHidden').style.opacity = '0';
        document.getElementById('p-collapsed').style.width = '1px';
        document.getElementById('noThrottle').style.display = 'none';
      `)
      await sleep(1500)
      const shot = async (wc) => {
        const s = session(wc)
        s.attach()
        try {
          return await run('', async () => inspectPng((await s.send('Page.captureScreenshot', { format: 'png' }, undefined, 4000)).data))
        } finally {
          s.detach()
          s.dispose()
        }
      }
      const r = {}
      r.coveredByOpaqueSibling = await shot(byName.hiddenLater)
      r.topOfStack = await shot(byName.visible)
      r.opacity0 = await shot(byName.visHidden)
      r.paneWidth1px = await shot(byName.collapsed)
      r.displayNone = await shot(byName.noThrottle)
      r.revealForCapture = await run('', async () => {
        const t = Date.now()
        await win.webContents.executeJavaScript(`document.getElementById('noThrottle').style.display = ''`)
        await sleep(100)
        const value = await shot(byName.noThrottle)
        await win.webContents.executeJavaScript(`document.getElementById('noThrottle').style.display = 'none'`)
        return { ...value, totalMs: Date.now() - t }
      })
      results.phases.layouts = r
    } else if (mode === 'remedies') {
      results.phases.remedies = await remedies(win, byName)
    } else if (mode === 'devtools-attach-first' || mode === 'devtools-open-first') {
      results.phases.devtools = await devtoolsOrder(byName.visible, mode)
    }
  } catch (error) {
    results.fatal = String(error?.stack ?? error)
  }
  fs.writeFileSync(out, JSON.stringify(results, null, 2))
  log('written', out)
  app.exit(0)
})
