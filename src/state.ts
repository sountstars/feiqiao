// 应用状态:订阅、设置(存本机)+ 连接状态(运行时)。变化时通知界面重画

import { DEFAULT_SETTINGS, type Mode } from './core/config'
import type { ProxyNode } from './core/node'
import type { SubFormat, Usage } from './core/subscription'

export type Theme = 'auto' | 'light' | 'dark'

export interface Profile {
  id: string
  name: string
  /** 远程订阅地址;手动粘贴的没有 */
  url?: string
  format: SubFormat
  nodes: ProxyNode[]
  skipped: number
  updatedAt: number
  usage?: Usage | null
}

export interface Settings {
  theme: Theme
  mode: Mode
  mixedPort: number
  apiPort: number
  allowLan: boolean
  remoteDns: string
  localDns: string
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  /** 打开应用时自动连接上次的订阅 */
  autoConnect: boolean
}

export interface Persisted {
  profiles: Profile[]
  activeId: string | null
  settings: Settings
  /** 内核控制接口的密钥,第一次启动随机生成 */
  apiSecret: string
}

export type Status = 'off' | 'starting' | 'on' | 'stopping'

export interface Runtime {
  status: Status
  /** 代理组当前选的节点(proxy 组) */
  selected: string
  /** auto 组当前自动选中的节点 */
  autoPick: string
  delays: Record<string, number>
  testing: boolean
  up: number
  down: number
  /** 本次连接累计流量 */
  totalUp: number
  totalDown: number
  connectedAt: number
  /** 系统代理没设成功时的提示 */
  proxyWarning: string
  logs: string[]
}

const KEY = 'feiqiao.v1'

export const DEFAULTS: Settings = {
  theme: 'auto',
  mode: 'rule',
  autoConnect: false,
  ...DEFAULT_SETTINGS,
}

function randomSecret() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function load(): Persisted {
  let saved: Partial<Persisted> = {}
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Persisted>
  } catch {
    saved = {}
  }
  const profiles = Array.isArray(saved.profiles) ? saved.profiles.filter((p) => p && Array.isArray(p.nodes)) : []
  return {
    profiles,
    activeId: profiles.some((p) => p.id === saved.activeId) ? (saved.activeId as string) : (profiles[0]?.id ?? null),
    settings: { ...DEFAULTS, ...(saved.settings ?? {}) },
    apiSecret: typeof saved.apiSecret === 'string' && saved.apiSecret ? saved.apiSecret : randomSecret(),
  }
}

export const data: Persisted = load()

export const runtime: Runtime = {
  status: 'off',
  selected: 'auto',
  autoPick: '',
  delays: {},
  testing: false,
  up: 0,
  down: 0,
  totalUp: 0,
  totalDown: 0,
  connectedAt: 0,
  proxyWarning: '',
  logs: [],
}

const listeners = new Set<() => void>()

export function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function notify() {
  for (const fn of listeners) fn()
}

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data))
  } catch {
    // 存储满了或被禁用:本次运行照常,只是下次打开要重新导入
  }
  notify()
}

export const activeProfile = () => data.profiles.find((p) => p.id === data.activeId) ?? null

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

export function upsertProfile(profile: Profile) {
  const i = data.profiles.findIndex((p) => p.id === profile.id)
  if (i >= 0) data.profiles[i] = profile
  else data.profiles.push(profile)
  if (!data.activeId) data.activeId = profile.id
  save()
}

export function removeProfile(id: string) {
  data.profiles = data.profiles.filter((p) => p.id !== id)
  if (data.activeId === id) data.activeId = data.profiles[0]?.id ?? null
  save()
}
