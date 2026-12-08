import { Type, type Static } from 'typebox'

// Run 生命周期、模型可见消息、执行记录与恢复确认的条目 payload，以及 Session 的运行状态。

const strict = { additionalProperties: false } as const
const Id = Type.String({ minLength: 1 })

export const RunStatus = Type.Union([
  Type.Literal('completed'),
  Type.Literal('aborted'),
  Type.Literal('error'),
  Type.Literal('paused'),
  Type.Literal('interrupted'),
])
export type RunStatus = Static<typeof RunStatus>

/** Session 的派生运行状态。Session DTO 仍保留 running（是否有 Run 在进行）。 */
export const SessionActivity = Type.Union([
  Type.Literal('idle'),
  Type.Literal('running'),
  Type.Literal('awaiting-approval'),
  Type.Literal('awaiting-confirmation'),
  Type.Literal('paused'),
  Type.Literal('interrupted'),
])
export type SessionActivity = Static<typeof SessionActivity>

/**
 * compact：手动 /compact 的 Run，只提交 compaction（或失败的 run_end）；goal：Goal Round（自动推进 Goal 的 Run）；schedule：定时任务到期；
 * subagent：子 Session 的 Run；handoff：只发一次摘要请求的交接 Run。
 */
export const RunTrigger = Type.Union([
  Type.Literal('submit'),
  Type.Literal('retry'),
  Type.Literal('continue'),
  Type.Literal('compact'),
  Type.Literal('goal'),
  Type.Literal('schedule'),
  Type.Literal('subagent'),
  Type.Literal('handoff'),
])
export type RunTrigger = Static<typeof RunTrigger>

/**
 * run_start v4：Goal Round 另带所属 Goal 与轮次，定时任务的 Run 另带任务与到期时刻，子 Session 的 Run 另带触发它的根 Run
 * （subagent.triggerRunId，Goal 预算按它归属）；v1–v3 原样迁移。
 */
export const RunStartPayload = Type.Object(
  {
    trigger: RunTrigger,
    goal: Type.Optional(Type.Object({ goalId: Id, round: Type.Integer({ minimum: 1 }) }, strict)),
    schedule: Type.Optional(Type.Object({ scheduleId: Id, occurrence: Type.Integer({ minimum: 0 }) }, strict)),
    subagent: Type.Optional(Type.Object({ triggerRunId: Id }, strict)),
  },
  strict,
)
export type RunStartPayload = Static<typeof RunStartPayload>

export const RunEndPayload = Type.Object(
  {
    status: RunStatus,
    error: Type.Optional(Type.Object({ code: Type.String(), message: Type.String() }, strict)),
    undeliveredSteering: Type.Optional(Type.Array(Type.String())),
  },
  strict,
)
export type RunEndPayload = Static<typeof RunEndPayload>

/**
 * run_end.error.code 中宿主写入的取值：hook_stopped（Hook 输出 continue: false）、hook_blocked（PreCompact Hook 阻止了手动压缩）、
 * max_turns（子代理的轮次上限）。
 */
export const RUN_ERROR_HOOK_STOPPED = 'hook_stopped'
export const RUN_ERROR_HOOK_BLOCKED = 'hook_blocked'
export const RUN_ERROR_MAX_TURNS = 'max_turns'
/** Native tool transport was rejected with HTTP 400/422; the client appends its localized Provider-setting hint. */
export const RUN_ERROR_INCREMENTAL_TOOLS_REJECTED = 'incremental_tools_rejected'

const ContentBlocks = Type.Array(Type.Object({ type: Type.String() }))

/** 模型可见消息：按 role 判别；其余字段沿用 Agent 消息，原样传递。 */
export const MessagePayload = Type.Union([
  Type.Object({ role: Type.Literal('user'), content: Type.Union([Type.String(), ContentBlocks]) }),
  Type.Object({ role: Type.Literal('assistant'), content: ContentBlocks, stopReason: Type.String(), errorMessage: Type.Optional(Type.String()) }),
  Type.Object({
    role: Type.Literal('toolResult'),
    toolCallId: Id,
    toolName: Type.String(),
    content: ContentBlocks,
    isError: Type.Boolean(),
    details: Type.Optional(Type.Unknown()),
  }),
  Type.Object({ role: Type.Literal('system'), content: Type.Union([Type.String(), ContentBlocks]) }),
])
export type MessagePayload = Static<typeof MessagePayload>

export const ToolExecPayload = Type.Object({ toolCallId: Id, toolName: Type.String(), idempotencyKey: Id }, strict)
export type ToolExecPayload = Static<typeof ToolExecPayload>

export const ConfirmationRequestPayload = Type.Object({ toolCallId: Id }, strict)
export type ConfirmationRequestPayload = Static<typeof ConfirmationRequestPayload>

/** 用户对结果不明的调用的回答：已生效 / 未生效 / 不确定（让 Agent 自行核实）。 */
export const ConfirmationAnswer = Type.Union([Type.Literal('applied'), Type.Literal('not-applied'), Type.Literal('unknown')])
export type ConfirmationAnswer = Static<typeof ConfirmationAnswer>

export const ConfirmationAnswerPayload = Type.Object({ toolCallId: Id, answer: ConfirmationAnswer }, strict)
export type ConfirmationAnswerPayload = Static<typeof ConfirmationAnswerPayload>

/** POST …/confirmations/:toolCallId 的请求体。 */
export const AnswerConfirmationRequest = Type.Object({ answer: ConfirmationAnswer }, strict)
export type AnswerConfirmationRequest = Static<typeof AnswerConfirmationRequest>

// ---- 运行控制（Steering、暂停、继续） ----

/** 追加指令：当前工具批次结束后送达，送达时提交为 user message。 */
export const SteerRequest = Type.Object({ text: Type.String({ minLength: 1 }) }, strict)
export type SteerRequest = Static<typeof SteerRequest>

/** 运行控制路由。 */
export const runPaths = {
  /** POST SteerRequest，204；没有进行中的 Run 时 409 no-active-run。 */
  sessionSteer: (id: string) => `/api/sessions/${encodeURIComponent(id)}/steer`,
  /** POST，204：当前批次完成后停下，Run 以 paused 结束；没有进行中的 Run 时 409 no-active-run。 */
  sessionPause: (id: string) => `/api/sessions/${encodeURIComponent(id)}/pause`,
  /** POST，202 { runId }：接着 paused / interrupted 的上一 Run；否则 409 nothing-to-continue（有待确认结果时 confirmation-pending）。 */
  sessionContinue: (id: string) => `/api/sessions/${encodeURIComponent(id)}/continue`,
  /**
   * POST AnswerConfirmationRequest，204：回答恢复时结果不明的调用，提交 confirmation_answer 与补齐的 toolResult。
   * 该调用没有待回答的确认（不存在或已回答）时 404 not-found。
   */
  sessionConfirmation: (id: string, toolCallId: string) => `/api/sessions/${encodeURIComponent(id)}/confirmations/${encodeURIComponent(toolCallId)}`,
} as const

/** 本领域的 kind → payload schema；entries.ts 据此组成 SessionEntry。 */
/** tool_load v2：source skill 为内置 Skill 被调用时加载它声明的工具（skill 为 Skill 名；经 /<name> 命令时没有 toolCallId）。 */
export const ToolLoadPayload = Type.Union([
  Type.Object(
    { names: Type.Array(Id, { minItems: 1, uniqueItems: true }), source: Type.Union([Type.Literal('search'), Type.Literal('optimistic')]), toolCallId: Id },
    strict,
  ),
  Type.Object({ names: Type.Array(Id, { minItems: 1, uniqueItems: true }), source: Type.Literal('skill'), skill: Id, toolCallId: Type.Optional(Id) }, strict),
])
export type ToolLoadPayload = Static<typeof ToolLoadPayload>

export const runEntryPayloadSchemas = {
  tool_load: ToolLoadPayload,
  run_start: RunStartPayload,
  message: MessagePayload,
  run_end: RunEndPayload,
  tool_exec: ToolExecPayload,
  confirmation_request: ConfirmationRequestPayload,
  confirmation_answer: ConfirmationAnswerPayload,
}
