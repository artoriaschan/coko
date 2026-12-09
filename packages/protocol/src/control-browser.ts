import { Type, type Static } from 'typebox'

// 内置浏览器在控制通道上的消息（docs/subsystems/builtin-browser.md）。网页列表的权威数据在 main：Sidecar 告诉 main 哪些 Session 已不存在，
// main 把每个 Session 的网页镜像推给 Sidecar；browser 工具的浏览器函数经 browser.call 由 main 执行。

const strict = { additionalProperties: false } as const
const RequestId = Type.Integer({ minimum: 1 })
const SessionIds = Type.Array(Type.String({ minLength: 1 }))

/** Session 被永久删除（含其子 Session）：main 销毁这些 Session 的网页容器并删除网页列表记录。 */
export const SidecarBrowserSessionsDeleted = Type.Object({ type: Type.Literal('browser.sessions-deleted'), sessionIds: SessionIds }, strict)
export type SidecarBrowserSessionsDeleted = Static<typeof SidecarBrowserSessionsDeleted>
/** 对 browser.sessions-exist 的回答：其中已不存在的 Session id。 */
export const SidecarBrowserSessionsExistResult = Type.Object(
  { type: Type.Literal('browser.sessions-exist.result'), requestId: RequestId, missing: SessionIds },
  strict,
)
export type SidecarBrowserSessionsExistResult = Static<typeof SidecarBrowserSessionsExistResult>

/** 启动对账：Sidecar 每次就绪后，main 询问网页列表里的 Session 是否仍存在，补上删除通知丢失的情况。 */
export const MainBrowserSessionsExist = Type.Object({ type: Type.Literal('browser.sessions-exist'), requestId: RequestId, sessionIds: SessionIds }, strict)
export type MainBrowserSessionsExist = Static<typeof MainBrowserSessionsExist>

// ---- browser 工具的浏览器请求（Agent 侧）----

/** 网页的站点：主机名（小写，去掉末尾的点，IPv6 带方括号，不含端口）；非 http(s) 网址（空白页、加载失败页）为 null。Sidecar 与 main 共用。 */
export function browserSite(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  return parsed.hostname.toLowerCase().replace(/\.$/, '') || null
}

/** 网页 id 的格式：主进程按 Session 递增分配的正整数，至多 16 位（网页列表、渲染层 IPC 与 browser.call 共用）。 */
export const BROWSER_PAGE_ID_PATTERN = '^[1-9][0-9]{0,15}$'

/** 应用窗口已关闭时浏览器函数给模型的说明：主进程的执行端与 Sidecar 在控制通道断开时共用。 */
export const BROWSER_WINDOW_CLOSED_TEXT = 'The app window is closed, so the built-in browser is unavailable.'

/** 经主进程执行的浏览器函数；tabs.list 与 tabs.get 只读 Sidecar 的网页镜像，不发请求。 */
export const BrowserFunction = Type.Union([
  Type.Literal('tabs.open'),
  Type.Literal('page.goto'),
  Type.Literal('page.info'),
  Type.Literal('bu.state'),
  Type.Literal('bu.click'),
  Type.Literal('bu.type'),
  Type.Literal('page.cdp'),
  Type.Literal('page.evaluate'),
  Type.Literal('page.waitFor'),
  Type.Literal('page.snapshot'),
  Type.Literal('page.clickAt'),
  Type.Literal('page.typeText'),
  Type.Literal('page.pressKey'),
  Type.Literal('page.scroll'),
  Type.Literal('page.screenshot'),
  Type.Literal('page.console'),
])
export type BrowserFunction = Static<typeof BrowserFunction>

/**
 * 浏览器请求失败的原因：page-not-found（id 不在本 Session 或已关闭）、window-closed（应用窗口已关闭）、container-timeout（网页容器没有按时就绪）、
 * blocked-address（地址规则拒绝）、site-changed（网页已不在 Sidecar 判定所用的站点，未执行，带当前站点 site）、password-field（bu.type / page.typeText
 * 的目标是密码框）、cdp-denied（page.cdp 的命令在拒绝名单上）、invalid-argument（含页面感知里已失效的元素 id、page.evaluate 里抛出的异常）、timeout（主进程侧单个函数的上限到时：page.evaluate、
 * page.waitFor、page.screenshot）、internal。
 */
export const BrowserErrorCode = Type.Union([
  Type.Literal('page-not-found'),
  Type.Literal('window-closed'),
  Type.Literal('container-timeout'),
  Type.Literal('blocked-address'),
  Type.Literal('site-changed'),
  Type.Literal('password-field'),
  Type.Literal('cdp-denied'),
  Type.Literal('invalid-argument'),
  Type.Literal('timeout'),
  Type.Literal('internal'),
])
export type BrowserErrorCode = Static<typeof BrowserErrorCode>

/**
 * 一次浏览器函数（已在 Sidecar 经权限判定）。callId 为外层 browser 调用的 toolCallId；pageId 除 tabs.open 外必填（Sidecar 按 page 指针选定）；
 * deadlineMs 为脚本剩余的时限，主进程的等待不超过它。expectedSite 是 Sidecar 判定时看到的目标网页的站点（导航类函数同样是网页当前的站点；
 * 没有站点为 null）：主进程轮到这个请求时网页的站点与它不同则不执行，以 site-changed 回答。tabs.open 没有目标网页，不带它。
 */
export const SidecarBrowserCall = Type.Object(
  {
    type: Type.Literal('browser.call'),
    requestId: RequestId,
    sessionId: Type.String({ minLength: 1 }),
    callId: Type.String({ minLength: 1 }),
    fn: BrowserFunction,
    pageId: Type.Optional(Type.String({ pattern: BROWSER_PAGE_ID_PATTERN })),
    expectedSite: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    args: Type.Record(Type.String(), Type.Unknown()),
    deadlineMs: Type.Integer({ minimum: 0 }),
  },
  strict,
)
export type SidecarBrowserCall = Static<typeof SidecarBrowserCall>
/**
 * 一次外层 browser 调用开始（active: true）与结束（active: false，含超时、出错与 Run 中断）：main 在其间给本次调用收到过请求的网页的工具栏
 * 显示 Agent 操作提示。
 */
export const SidecarBrowserActivity = Type.Object(
  { type: Type.Literal('browser.activity'), sessionId: Type.String({ minLength: 1 }), callId: Type.String({ minLength: 1 }), active: Type.Boolean() },
  strict,
)
export type SidecarBrowserActivity = Static<typeof SidecarBrowserActivity>
/** 脚本超时、Run 中断或放弃等待：主进程不再开始该请求剩余的步骤，也不回答。 */
export const SidecarBrowserCallCancel = Type.Object({ type: Type.Literal('browser.call.cancel'), requestId: RequestId }, strict)
export type SidecarBrowserCallCancel = Static<typeof SidecarBrowserCallCancel>

/** 截图（page.screenshot）：base64 的 JPEG 与像素尺寸。 */
export const BrowserImage = Type.Object(
  { data: Type.String(), mimeType: Type.String(), width: Type.Integer({ minimum: 0 }), height: Type.Integer({ minimum: 0 }) },
  strict,
)
export type BrowserImage = Static<typeof BrowserImage>
/** 函数执行期间网页弹出、已自动接受的 JS 对话框；prompt 带默认值（即填入的回答）。 */
export const BrowserDialog = Type.Object({ type: Type.String(), message: Type.String(), defaultPrompt: Type.Optional(Type.String()) }, strict)
export type BrowserDialog = Static<typeof BrowserDialog>

/**
 * 对 browser.call 的回答：value 为交给脚本的 JSON 值；images 为截图（不经脚本，由 browser 工具收进结果）；dialogs 为执行期间网页弹出的对话框。
 * 失败时 message 是给模型的英文说明。
 */
export const MainBrowserCallResult = Type.Union([
  Type.Object(
    {
      type: Type.Literal('browser.call.result'),
      requestId: RequestId,
      ok: Type.Literal(true),
      value: Type.Unknown(),
      images: Type.Optional(Type.Array(BrowserImage)),
      dialogs: Type.Optional(Type.Array(BrowserDialog)),
    },
    strict,
  ),
  Type.Object(
    {
      type: Type.Literal('browser.call.result'),
      requestId: RequestId,
      ok: Type.Literal(false),
      /** site：site-changed 时网页当前的站点。 */
      error: Type.Object({ code: BrowserErrorCode, message: Type.String(), site: Type.Optional(Type.Union([Type.String(), Type.Null()])) }, strict),
    },
    strict,
  ),
])
export type MainBrowserCallResult = Static<typeof MainBrowserCallResult>

/**
 * 某个 Session 网页镜像的全量替换：列表、地址、标题或右栏选中的网页变化时推送，Sidecar 每次就绪后对所有有记录的 Session 各推一次。
 * selected 是该 Session 右栏当前选中的网页（没有或未知时省略）。
 */
export const MainBrowserPages = Type.Object(
  {
    type: Type.Literal('browser.pages'),
    sessionId: Type.String({ minLength: 1 }),
    pages: Type.Array(
      Type.Object({ pageId: Type.String({ minLength: 1 }), url: Type.String(), site: Type.Union([Type.String(), Type.Null()]), title: Type.String() }, strict),
    ),
    selected: Type.Optional(Type.String({ minLength: 1 })),
  },
  strict,
)
export type MainBrowserPages = Static<typeof MainBrowserPages>
