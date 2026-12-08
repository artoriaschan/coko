import { Type, type Static } from 'typebox'

// 内置浏览器在控制通道上的消息（.scratch 设计第 2 节）。网页列表的权威数据在 main；Sidecar 只负责告诉 main 哪些 Session 已不存在。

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
