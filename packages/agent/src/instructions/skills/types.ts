// Skill 的形状（ADR 0009：用户编写的资源为文件；ADR 0008：allowed-tools 只展示，不放行任何调用）。
import { dirname, join } from 'node:path'
import type { PluginRoot } from '../../extensions/plugins/types.ts'

/**
 * project：<Workspace>/.coko/skills、<Workspace>/.agents/skills；user：COKO_HOME/skills 与其同级的 .agents/skills；builtin：随应用分发的只读位置
 * （Sidecar 资源目录下的 builtin-skills/），优先级最低。
 */
export type SkillScope = 'project' | 'user' | 'builtin'

/** 一个发现位置；同名时排在前面的位置优先。 */
export interface SkillLocation {
  dir: string
  scope: SkillScope
  /**
   * 该位置中的 Skill 的真实路径须在此目录（的真实路径）之内，否则不加载并诊断 skill-outside-workspace。项目位置为 Workspace：仓库内的
   * 符号链接不能把 Workspace 之外的目录变成读取根（ADR 0008）。用户位置省略。
   */
  boundary?: string
  /** 插件的 Skill 目录（ADR 0017）：Skill 以 <plugin>:<name> 登记，诊断的 source 为 plugin；boundary 为插件安装目录。 */
  plugin?: string
}

/** 一个已发现且合规的 Skill（含 SKILL.md 的目录）。 */
export interface Skill {
  /** 等于目录名（Agent Skills 规范）。 */
  name: string
  description: string
  /** SKILL.md 的绝对路径。 */
  path: string
  /** Skill 目录（SKILL.md 所在目录）：额外读取根。 */
  baseDir: string
  scope: SkillScope
  /** frontmatter 的 allowed-tools：只记录与展示，不改变权限判定（ADR 0008）。 */
  allowedTools: string[]
  /** true 时不进 <available_skills> 索引、skill 工具不调用，只能由用户以 /<name> 显式调用。 */
  disableModelInvocation: boolean
  /** frontmatter 的 argument-hint（/ 菜单显示）。 */
  argumentHint?: string | undefined
  /** 来自插件时为插件名（scope 为 user：插件是用户级资源）。 */
  plugin?: string
  /**
   * 只有内置 Skill 有：frontmatter metadata 的 coko-load-tools（空格分隔的工具名）。该 Skill 被调用（/<name> 或 skill 工具）时，这些工具若是本 Run
   * 尚未加载的按需工具，同时计为已加载。项目、用户与插件的 Skill 写了同样的键被忽略。
   */
  loadTools?: string[]
}

/** skill 工具与 /<name> 展开需要的内容：去掉 frontmatter 的正文与 Skill 目录下的文件清单。 */
export interface SkillContent {
  body: string
  /** 相对 baseDir 的路径（posix 分隔），不含 SKILL.md 与 . 开头的项，按目录深度优先、名字排序。 */
  files: string[]
  filesTruncated: boolean
}

/** 用户级 .agents/skills 是 COKO_HOME 的同级目录：缺省 COKO_HOME=~/.coko 时即 ~/.agents/skills；测试的临时 COKO_HOME 不读真实家目录。 */
/** builtin 为内置位置（省略时没有），排在全部位置之后。 */
export function skillLocations(input: { cwd: string; cokoHome: string; plugins?: readonly PluginRoot[]; builtin?: string }): SkillLocation[] {
  const project: SkillLocation[] = [
    { dir: join(input.cwd, '.coko', 'skills'), scope: 'project', boundary: input.cwd },
    { dir: join(input.cwd, '.agents', 'skills'), scope: 'project', boundary: input.cwd },
  ]
  // 插件的 Skill 排在最后：名字带插件前缀，不覆盖用户与项目的同名 Skill。
  const plugins: SkillLocation[] = (input.plugins ?? []).map((root) => ({ dir: root.path, scope: 'user', boundary: root.path, plugin: root.plugin }))
  const builtin: SkillLocation[] = input.builtin === undefined ? [] : [{ dir: input.builtin, scope: 'builtin' }]
  // COKO_HOME 为空时不读用户级（避免把相对路径解析到进程目录）。
  if (input.cokoHome === '') return [...project, ...plugins, ...builtin]
  return [
    ...project,
    { dir: join(input.cokoHome, 'skills'), scope: 'user' },
    { dir: join(dirname(input.cokoHome), '.agents', 'skills'), scope: 'user' },
    ...plugins,
    ...builtin,
  ]
}
