import { fields } from './config.js'

export type Viewport = { width: number; height: number; dpr?: number }
export interface ExternalMock {
  url: string
  method?: 'GET' | 'POST'
  type: 'json' | 'text' | 'script' | 'css' | 'svg'
  body: string
  status?: number
  delayMs?: number
}
export interface VerifyOptions {
  mocks?: ExternalMock[]
  quietMs?: number
  paths?: string[]
  readySelector?: string
  base?: string
  spa?: boolean
  viewports?: Viewport[]
  executablePath?: string
  runs?: number
  baseline?: string
  strict?: boolean
  budgets?: { bytes?: number; lcp?: number; cls?: number }
}

export function validateVerify(o: VerifyOptions) {
  fields(
    o,
    [
      'paths',
      'mocks',
      'quietMs',
      'base',
      'spa',
      'readySelector',
      'viewports',
      'executablePath',
      'runs',
      'baseline',
      'strict',
      'budgets',
    ],
    'verify',
  )
  const invalid = (s: string) => {
    throw new Error('Invalid verify.' + s)
  }
  for (const k of ['spa', 'strict'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') invalid(k)
  for (const k of ['executablePath', 'baseline', 'base'] as const)
    if (o[k] !== undefined && typeof o[k] !== 'string') invalid(k)
  if (o.readySelector !== undefined && (typeof o.readySelector !== 'string' || !o.readySelector.trim()))
    invalid('readySelector')
  const local = (p: string) =>
    typeof p === 'string' && /^\/(?!\/)/.test(p) && !/[\\?#]/.test(p) && !p.includes('..')
  if (o.base && o.base !== './' && !local(o.base)) invalid('base')
  if (o.paths !== undefined && (!Array.isArray(o.paths) || !o.paths.length || !o.paths.every(local)))
    invalid('paths')
  if (o.viewports !== undefined) {
    if (!Array.isArray(o.viewports) || !o.viewports.length) invalid('viewports')
    for (const v of o.viewports) {
      fields(v, ['width', 'height', 'dpr'], 'viewport')
      if (
        ![v.width, v.height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096) ||
        (v.dpr !== undefined && !(Number.isFinite(v.dpr) && v.dpr > 0 && v.dpr <= 4))
      )
        invalid('viewports')
    }
  }
  if (o.runs !== undefined && (!Number.isInteger(o.runs) || o.runs < 1 || o.runs > 10)) invalid('runs')
  if (o.quietMs !== undefined && (!Number.isInteger(o.quietMs) || o.quietMs < 500 || o.quietMs > 5000))
    invalid('quietMs')
  if (o.mocks !== undefined) {
    if (!Array.isArray(o.mocks) || o.mocks.length > 32) invalid('mocks')
    const urls = new Set<string>()
    let total = 0
    for (const m of o.mocks) {
      fields(m, ['url', 'method', 'type', 'body', 'status', 'delayMs'], 'verify.mocks')
      if (typeof m.url !== 'string' || m.url.length > 4096 || m.url.includes('#') || !URL.canParse(m.url))
        invalid('mocks.url')
      const url = new URL(m.url)
      const key = (m.method ?? 'GET') + ' ' + url.href
      if (
        m.method !== undefined &&
        m.method !== 'GET' &&
        (m.method !== 'POST' || !['json', 'text'].includes(m.type))
      )
        invalid('mocks.method')
      if (url.protocol !== 'https:' || url.username || url.password || urls.has(key)) invalid('mocks.url')
      urls.add(key)
      if (!['json', 'text', 'script', 'css', 'svg'].includes(m.type)) invalid('mocks.type')
      if (typeof m.body !== 'string' || (total += Buffer.byteLength(m.body)) > 1048576) invalid('mocks.body')
      if (m.type === 'json') {
        try {
          JSON.parse(m.body)
        } catch {
          invalid('mocks.body')
        }
      }
      if (
        m.status !== undefined &&
        (!Number.isInteger(m.status) || (m.status !== 200 && (m.status < 400 || m.status > 599)))
      )
        invalid('mocks.status')
      if (m.delayMs !== undefined && (!Number.isInteger(m.delayMs) || m.delayMs < 0 || m.delayMs > 5000))
        invalid('mocks.delayMs')
    }
  }
  if (o.budgets !== undefined) {
    fields(o.budgets, ['bytes', 'lcp', 'cls'], 'budgets')
    if (Object.values(o.budgets).some((n) => !Number.isFinite(n) || n < 0)) invalid('budgets')
  }
}
