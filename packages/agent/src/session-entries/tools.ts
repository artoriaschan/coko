// 工具执行记录（Execution Record）的条目 payload。
import { Type, type Static } from 'typebox'
import { definePayloads, type EntryJson } from './define.ts'

const Id = Type.String({ minLength: 1 })

/** side-effect 调用取得执行槽后、执行前提交；幂等键为 `<sessionId>:<toolCallId>`。 */
export const toolExecPayloadSchema = Type.Object({ toolCallId: Id, toolName: Type.String(), idempotencyKey: Id }, { additionalProperties: false })
export type ToolExecPayload = Static<typeof toolExecPayloadSchema>

/** 幂等键：同一 Session 内的 toolCallId 唯一，恢复后重新计算得到同一个键。 */
export const idempotencyKeyFor = (sessionId: string, toolCallId: string) => `${sessionId}:${toolCallId}`

const Names = Type.Array(Id, { minItems: 1, uniqueItems: true })

/** tool_load v1：工具搜索或乐观加载，toolCallId 为触发它的调用。 */
const toolLoadV1Schema = Type.Object(
  { names: Names, source: Type.Union([Type.Literal('search'), Type.Literal('optimistic')]), toolCallId: Id },
  { additionalProperties: false },
)

/**
 * tool_load v2：另有 source skill——内置 Skill 被调用时加载它声明的工具（coko-load-tools）；skill 为 Skill 名，经 skill 工具时带它的 toolCallId，
 * 经 /<name> 命令时没有（v1 原样迁移）。
 */
export const toolLoadPayloadSchema = Type.Union([
  toolLoadV1Schema,
  Type.Object({ names: Names, source: Type.Literal('skill'), skill: Id, toolCallId: Type.Optional(Id) }, { additionalProperties: false }),
])
export type ToolLoadPayload = Static<typeof toolLoadPayloadSchema>

export interface ToolEntryPayloads {
  tool_load: ToolLoadPayload
  tool_exec: ToolExecPayload
}

export const toolEntryPayloads = definePayloads({
  tool_exec: [{ schema: toolExecPayloadSchema }],
  tool_load: [{ schema: toolLoadV1Schema }, { schema: toolLoadPayloadSchema, migrate: (previous: EntryJson) => previous }],
} satisfies Record<keyof ToolEntryPayloads, unknown>)
