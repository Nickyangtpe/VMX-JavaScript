export type VmxPreset = 'standard' | 'hardened' | 'paranoid'

export interface VmxObfuscateOptions {
  preset?: VmxPreset
  controlFlow?: boolean
  permuteOpcodes?: boolean
  superInstructions?: boolean
  runtimeGuard?: boolean
  stripTopLevel?: boolean
  bindDomains?: string[]
  cleanIframeSnapshot?: boolean
  seed?: string
  seedGlobal?: string
}

export type PathRule = string | RegExp | ((pathname: string, req?: unknown) => boolean)

export interface VmxMiddlewareOptions extends VmxObfuscateOptions {
  /** 只針對符合條件的網頁或 JS 路徑啟用保護；未指定時保護所有符合類型的路徑 */
  include?: PathRule | PathRule[]
  /** 排除不需要保護的網頁或 JS 路徑（預設排除 *.min.js 與 /api/*） */
  exclude?: PathRule | PathRule[]
  /** 是否保護 HTML inline <script>（預設 true） */
  includeHtml?: boolean
  /** 是否保護 .js/.mjs/.cjs 回應（預設 true） */
  includeJs?: boolean
  /** 是否自動為 HTML 中的 inline onclick 等事件處理器補上 window.<fn> 匯出（預設 true） */
  exportInlineHandlers?: boolean
  /** 是否自動重算並更新 Content-Security-Policy header 中的 script-src hash（預設 true） */
  updateCsp?: boolean
  /** 即使原本回應沒有 Content-Security-Policy，也主動補上 CSP（預設 false） */
  alwaysSetCsp?: boolean
  /** 最大可處理檔案大小 KB（預設 2048） */
  maxFileKb?: number
  /** 快取筆數上限（預設 100） */
  cacheSize?: number
}

export function obfuscate(source: string, options?: VmxObfuscateOptions): {
  code: string
  stats: Record<string, number>
}

export function protectProgram(source: string, options?: VmxObfuscateOptions): {
  ok: boolean
  code: string
  mode: 'full' | 'partial' | 'skipped'
  stats?: Record<string, number>
  reason?: string
}

export function desugarSyntax(code: string): string

export function createExpressMiddleware(options?: VmxMiddlewareOptions): (req: any, res: any, next: () => void) => void
export const vmxMiddleware: typeof createExpressMiddleware

export function createVercelMiddleware(
  options?: VmxMiddlewareOptions & { fetch?: typeof globalThis.fetch }
): (request: Request) => Promise<Response | undefined>

export function protectHtmlInline(html: string, options?: VmxMiddlewareOptions): string
export function updateHtmlCsp(html: string, existingCsp?: string): string
export function escapeScriptClose(code: string): string
