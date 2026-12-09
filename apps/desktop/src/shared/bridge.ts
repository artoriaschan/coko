// main、preload 与 renderer 共用的受控 IPC 契约。renderer 只导入类型。
import type { ErrorCode, ModelProtocol, Provider, ProviderFields, ProviderModelsErrorCode, ProviderSaveMode } from '@coko/protocol'

export const IPC = {
  boot: 'coko:boot',
  pickDirectory: 'coko:pick-directory',
  openDirectory: 'coko:open-directory',
  openFile: 'coko:open-file',
  revealFile: 'coko:reveal-file',
  pickFiles: 'coko:pick-files',
  readPickedImage: 'coko:read-picked-image',
  validatePickedFile: 'coko:validate-picked-file',
  saveProvider: 'coko:save-provider',
  fetchProviderModels: 'coko:fetch-provider-models',
  cancelProviderModels: 'coko:cancel-provider-models',
  setSecret: 'coko:set-secret',
  log: 'coko:log',
  openLogs: 'coko:open-logs',
  /** main → renderer：boot 之后 Sidecar 的状态变化（重启、重启完成、终态失败）。 */
  sidecarState: 'coko:sidecar-state',
  /** main → renderer：打开某个会话（用户点击了桌面通知）；参数为 sessionId。 */
  openSession: 'coko:open-session',
  /** main → renderer：File → 关闭；监听登记是 preload 内部握手。 */
  menuClose: 'coko:menu-close',
  menuCloseListening: 'coko:menu-close-listening',
  requestCloseWindow: 'coko:request-close-window',
  /** main → renderer：自动更新的状态（UpdateStatus）。 */
  updateStatus: 'coko:update-status',
  /** renderer → main：读取当前更新状态（订阅时先给出一次）。 */
  getUpdateStatus: 'coko:get-update-status',
  checkForUpdates: 'coko:check-for-updates',
  installUpdate: 'coko:install-update',
  /** main → renderer：内置浏览器拦下了某个网页容器的一次导航或下载；参数为该容器的 webContents id 与 BrowserBlockedKind。 */
  browserBlocked: 'coko:browser-blocked',
  /** renderer → main：内置浏览器的网页列表（权威数据在 main/browser/pages.ts）：读取全部、新建、关闭、加载、认领网页容器。 */
  listBrowserPages: 'coko:list-browser-pages',
  createBrowserPage: 'coko:create-browser-page',
  closeBrowserPage: 'coko:close-browser-page',
  activateBrowserPage: 'coko:activate-browser-page',
  claimBrowserPage: 'coko:claim-browser-page',
  /** renderer → main：某个 Session 右栏选中的网页（browser 工具的 page 缺省指向它）。 */
  selectBrowserPage: 'coko:select-browser-page',
  /** main → renderer：某个 Session 的网页列表变化；参数为 sessionId 与该 Session 的全部网页（BrowserPageView[]）。 */
  browserPages: 'coko:browser-pages',
  /** main → renderer：Agent 在某个 Session 第一次使用浏览器；参数为 sessionId 与首个被操作的网页 id。 */
  browserReveal: 'coko:browser-reveal',
  /** main → renderer：Agent 正在操作的网页的全量列表，每次变化推送；参数为 BrowserPageRef[]。 */
  browserAgentActive: 'coko:browser-agent-active',
  /** renderer → main：清除内置浏览器分区的全部数据并重新加载网页容器（设置 → 浏览器）。 */
  clearBrowsingData: 'coko:clear-browsing-data',
  /** renderer → main：从本机浏览器导入登录状态：列出来源、列出用户配置的域名、导入勾选的域名。 */
  listImportSources: 'coko:list-import-sources',
  listImportDomains: 'coko:list-import-domains',
  importCookies: 'coko:import-cookies',
} as const

/** 内置浏览器的一个网页（右栏的一个浏览器 tab）。loaded 为 false 时渲染层不为它挂载网页容器，选中或 Agent 访问时才加载。 */
export interface BrowserPageView {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly loaded: boolean
}

/** 某个 Session 的一个网页。 */
export interface BrowserPageRef {
  readonly sessionId: string
  readonly pageId: string
}

/** 按 (Session, 网页) 索引的表的键；main 与 renderer 共用。 */
export const browserPageKey = (sessionId: string, pageId: string) => `${sessionId}\n${pageId}`

/** 内置浏览器拦下的种类：导航到不能去的地址，或下载。 */
export type BrowserBlockedKind = 'address' | 'download'

/** 可导入登录状态的来源浏览器（v1 只有 Chrome）与它的用户配置。 */
export interface BrowserImportSource {
  readonly id: 'chrome'
  readonly name: string
  readonly profiles: readonly { readonly id: string; readonly name: string }[]
}

/** 导入失败的原因：denied 为钥匙串授权被拒；unreadable 为来源数据或密钥读不出。两者都不改动内置浏览器的数据。 */
export type BrowserImportFailure = 'denied' | 'unreadable'
export type BrowserImportDomains = { readonly ok: true; readonly domains: readonly string[] } | { readonly ok: false; readonly reason: 'unreadable' }
export type BrowserImportResult =
  | { readonly ok: true; readonly imported: number; readonly skipped: number }
  | { readonly ok: false; readonly reason: BrowserImportFailure }

/**
 * 自动更新的状态：disabled 带原因（not-packaged：源码或测试运行；no-feed：构建时没有更新源）；available / downloading / downloaded 带
 * 版本；error 带说明（已脱敏）。
 */
export interface UpdateStatus {
  readonly state: 'idle' | 'disabled' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'not-available' | 'error'
  readonly reason?: string
  readonly version?: string
  readonly message?: string
}

/** boot 信息：不含启动令牌或 cookie。 */
export interface BootInfo {
  /** WebSocket 基址，例如 ws://127.0.0.1:51234 */
  readonly wsBaseUrl: string
  readonly platform: NodeJS.Platform
  readonly locale: string
}

export interface BootFailure {
  readonly code: string
  readonly message: string
}

export type BootResult = { readonly ok: true; readonly info: BootInfo } | { readonly ok: false; readonly error: BootFailure }

/**
 * boot 之后的 Sidecar 状态：restarting 时 renderer 暂停连接；ready 带新的 WebSocket 基址（cookie 已重新交换），
 * renderer 重连并补齐；failed 为终态（连续重启失败），renderer 停止重连。
 */
export type SidecarStateEvent =
  | { readonly phase: 'restarting'; readonly attempt: number }
  | { readonly phase: 'ready'; readonly wsBaseUrl: string }
  | { readonly phase: 'failed'; readonly error: BootFailure }

/**
 * main 一侧保存密钥类值的失败原因：invalid-input（输入不合要求）、encryption-unavailable（safeStorage 不可用，不回退明文）、
 * sidecar-unavailable（Sidecar 未就绪或已断开）、rejected（Sidecar 拒绝保存）、timeout。
 */
export type CredentialErrorCode = 'invalid-input' | 'encryption-unavailable' | 'sidecar-unavailable' | 'rejected' | 'timeout'

/**
 * 一次提交的 Provider 草稿（ADR 0010）：完整配置与可选的新 Key。新建必须带 Key；编辑不带 Key 表示保留原 Credential。
 * 不能通过空值删除已有 Key。
 */
export interface SaveProviderInput {
  readonly mode: ProviderSaveMode
  readonly provider: ProviderFields
  readonly secret?: string
}

/**
 * 一次提交的失败原因：main 一侧的 invalid-input（草稿或 Key 不合要求）、encryption-unavailable、sidecar-unavailable、timeout，
 * 以及 Sidecar 回答的协议错误码（already-exists、bad-request、not-found 等，details 原样带回）。任何失败都表示配置与 Key 都未写入。
 */
export type ProviderSaveErrorCode = Exclude<CredentialErrorCode, 'rejected'> | ErrorCode

/** 成功时回传保存后的 Provider（只含是否已配置与末四位）；密钥不返回 renderer。 */
export type SaveProviderResult =
  | { readonly ok: true; readonly provider: Provider }
  | { readonly ok: false; readonly code: ProviderSaveErrorCode; readonly message: string; readonly details?: Readonly<Record<string, unknown>> }

/**
 * 获取可用模型的请求（ADR 0010）：按表单中的协议与地址请求供应商的模型列表。secret 是表单中填写的 Key，只用于这一次请求、不保存；
 * 编辑时 secret 留空则用 providerId 已保存的 Credential。requestKey 由 renderer 生成，用于 cancelProviderModels。
 */
export interface FetchProviderModelsInput {
  readonly requestKey: string
  readonly api: ModelProtocol
  readonly baseUrl: string
  readonly providerId?: string
  readonly secret?: string
}

/** 获取可用模型的失败原因：main 一侧的 invalid-input、sidecar-unavailable，以及 Sidecar 回答的原因（含 timeout、cancelled）。 */
export type FetchProviderModelsErrorCode = 'invalid-input' | 'sidecar-unavailable' | ProviderModelsErrorCode

/** 成功时只有供应商返回的模型 ID（保持返回顺序）；失败说明已脱敏，status 为供应商的 HTTP 状态码。 */
export type FetchProviderModelsResult =
  | { readonly ok: true; readonly models: readonly string[] }
  | { readonly ok: false; readonly code: FetchProviderModelsErrorCode; readonly message: string; readonly status?: number }

/** 登记 Secret 的失败原因（invalid-input 为名字或值不合要求）。 */
export type SecretErrorCode = CredentialErrorCode

/** 成功时只回传末四位提示；值不返回 renderer（ADR 0007）。 */
export type SetSecretResult = { readonly ok: true; readonly hint: string } | { readonly ok: false; readonly code: SecretErrorCode; readonly message: string }

/** renderer 转发给 main 的一条日志；main 校验级别、字段与大小（上限 16 KiB）并标记来源。 */
export interface RendererLogInput {
  readonly level: 'trace' | 'debug' | 'info' | 'warning' | 'error' | 'fatal'
  readonly message: string
  /** 追加在 coko.renderer 之后的分类，最多 4 段。 */
  readonly category?: readonly string[]
  readonly properties?: Readonly<Record<string, unknown>>
}

/** preload 经 contextBridge 暴露为 window.coko。 */
export interface CokoBridge {
  /** 等待 sidecar 就绪并完成令牌交换。 */
  boot(): Promise<BootResult>
  /** 打开目录选择对话框；取消时为 null。 */
  pickDirectory(): Promise<string | null>
  openDirectory(path: string): Promise<boolean>
  /** Open an existing local file using its default application. */
  openFile(path: string): Promise<boolean>
  revealFile(path: string): Promise<boolean>
  /** 系统文件选择；取消返回空数组。 */
  pickFiles(): Promise<string[]>
  /** 只解析用户选择、粘贴或拖入的 File，不开放任意文件读取。 */
  getFilePath(file: File): string
  validatePickedFile(path: string): Promise<void>
  readPickedImage(path: string): Promise<{ name: string; mimeType: string; data: string }>
  /**
   * 一次提交 Provider（ADR 0010）：main 用 safeStorage 加密 Key 后，配置与密文经一条控制消息交给 Sidecar，在一个事务中写入；
   * 加密不可用时整次拒绝、不发送任何消息。Key 不经 HTTP，也不返回 renderer（ADR 0004）。
   */
  saveProvider(input: SaveProviderInput): Promise<SaveProviderResult>
  /**
   * 获取可用模型（ADR 0010）：main 经控制消息请 Sidecar 请求供应商的模型列表。表单中的 Key 只用于这一次请求，不加密、不保存；
   * 编辑时 Key 留空用已保存的 Credential。15 秒没有结果时以 timeout 结束。
   */
  fetchProviderModels(input: FetchProviderModelsInput): Promise<FetchProviderModelsResult>
  /** 取消进行中的获取（弹窗关闭）：对应的 fetchProviderModels 以 cancelled 结束，Sidecar 中止对供应商的请求。 */
  cancelProviderModels(requestKey: string): void
  /** 登记或替换一个 Secret：main 用 safeStorage 加密，密文经控制 IPC secret.store 存入 Sidecar（ADR 0007）；值不经 HTTP。 */
  setSecret(name: string, value: string): Promise<SetSecretResult>
  /** 把一条日志转发到 main 的 desktop.jsonl；不等待、不回报结果。 */
  log(record: RendererLogInput): void
  /** 在系统文件管理器中打开日志文件夹（诊断入口）；返回是否成功。 */
  openLogs(): Promise<boolean>
  /** 订阅 boot 之后的 Sidecar 状态变化；返回取消订阅函数。 */
  onSidecarState(listener: (event: SidecarStateEvent) => void): () => void
  /** main 要求打开某个会话（用户点击了桌面通知）；返回取消订阅。 */
  onOpenSession(listener: (sessionId: string) => void): () => void
  /** 处理应用菜单的关闭命令；返回取消订阅，不暴露任意 IPC。 */
  onMenuClose(listener: () => void): () => void
  /** 由 renderer 的关闭命令决定关闭窗口；仍经过 main 的正常关闭流程。 */
  requestCloseWindow(): void
  /** 订阅自动更新的状态：先给出当前状态，之后每次变化；返回取消订阅。 */
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void
  /** 检查更新（disabled 时不做任何事）；结果经 onUpdateStatus 给出。 */
  checkForUpdates(): Promise<void>
  /** 已下载时经退出确认后重启并安装；其他状态不做任何事。 */
  installUpdate(): Promise<void>
  /** 内置浏览器拦下网页容器的导航或下载时通知（参数为容器的 webContents id 与拦下的种类，不含网址）；返回取消订阅。 */
  onBrowserBlocked(listener: (webContentsId: number, kind: BrowserBlockedKind) => void): () => void
  /** 全部 Session 的网页列表（只含有网页的 Session）。 */
  listBrowserPages(): Promise<Record<string, BrowserPageView[]>>
  /** 在该 Session 新建一个空白网页（已加载）；返回网页。 */
  createBrowserPage(sessionId: string): Promise<BrowserPageView>
  /** 用户关闭网页 tab：销毁网页并删除记录。 */
  closeBrowserPage(sessionId: string, pageId: string): Promise<void>
  /** 用户选中未加载的网页：标为已加载，渲染层随后挂载容器并认领。 */
  activateBrowserPage(sessionId: string, pageId: string): Promise<void>
  /** 把刚附着的网页容器（<webview> 的 webContents id）认领为该网页；main 校验后加载网页记录的网址。返回是否认领成功。 */
  claimBrowserPage(sessionId: string, pageId: string, webContentsId: number): Promise<boolean>
  /** 该 Session 右栏当前选中的网页（没有选中网页 tab 时为 null）：browser 工具的 page 在 Agent 还没操作过网页时指向它。 */
  selectBrowserPage(sessionId: string, pageId: string | null): Promise<void>
  /** 订阅网页列表的变化（参数为 sessionId 与该 Session 的全部网页；删除的 Session 为空列表）；返回取消订阅。 */
  onBrowserPages(listener: (sessionId: string, pages: BrowserPageView[]) => void): () => void
  /** 订阅 Agent 在某个 Session 第一次使用浏览器（参数为 sessionId 与首个被操作的网页）；返回取消订阅。 */
  onBrowserReveal(listener: (sessionId: string, pageId: string) => void): () => void
  /** 订阅 Agent 正在操作的网页（每次变化给出全量列表）；返回取消订阅。 */
  onBrowserAgentActive(listener: (pages: BrowserPageRef[]) => void): () => void
  /** 清除内置浏览器的 cookie、站点存储和缓存，之后重新加载所有网页容器；返回是否全部清除成功。 */
  clearBrowsingData(): Promise<boolean>
  /** 本机可导入登录状态的来源；列出时不读密钥。 */
  listImportSources(): Promise<BrowserImportSource[]>
  /** 来源用户配置里有 cookie 的域名（子域名并入上级）；不读密钥。 */
  listImportDomains(sourceId: BrowserImportSource['id'], profileId: string): Promise<BrowserImportDomains>
  /** 导入勾选域名及其子域名的 cookie：此时才读来源的密钥（可能弹出钥匙串授权框）；返回导入与跳过的条数，或失败原因。不返回 cookie。 */
  importCookies(sourceId: BrowserImportSource['id'], profileId: string, domains: readonly string[]): Promise<BrowserImportResult>
}

// 声明放在契约旁：renderer 与 E2E（经 page.evaluate 访问 window.coko）分属不同 tsconfig 项目，都导入本文件。
declare global {
  interface Window {
    /** preload 暴露的受控 API；只在 coko-app://app 主窗口中存在。 */
    readonly coko?: CokoBridge
  }
}
