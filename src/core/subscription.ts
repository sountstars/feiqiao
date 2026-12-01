// 订阅内容 → 节点列表。自动识别:sing-box JSON、Clash YAML、分享链接(明文或整段 base64)

import yaml from 'js-yaml'
import { fromClashProxy } from './clash'
import { decodeBase64, isLink, parseLink } from './links'
import { dedupeNames, SUPPORTED, type ProxyNode } from './node'

export type SubFormat = 'sing-box' | 'clash' | 'links'

export interface ParseResult {
  format: SubFormat
  nodes: ProxyNode[]
  /** 不支持或格式错误、被跳过的条数 */
  skipped: number
}

export class SubscriptionError extends Error {}

function fromSingBox(text: string): ParseResult | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  const outbounds = (data as { outbounds?: unknown })?.outbounds
  if (!Array.isArray(outbounds)) return null
  const nodes: ProxyNode[] = []
  let skipped = 0
  for (const o of outbounds) {
    if (!o || typeof o !== 'object') continue
    const { tag, detour: _detour, ...rest } = o as Record<string, unknown>
    // selector / urltest / direct 之类的分组、内置出站不算节点,也不算「跳过」
    if (!SUPPORTED.has(String(rest.type))) {
      if (rest.server) skipped++
      continue
    }
    nodes.push({ name: String(tag ?? ''), outbound: rest })
  }
  return { format: 'sing-box', nodes, skipped }
}

function fromClash(text: string): ParseResult | null {
  let data: unknown
  try {
    data = yaml.load(text)
  } catch {
    return null
  }
  const proxies = (data as { proxies?: unknown } | null)?.proxies
  if (!Array.isArray(proxies)) return null
  const nodes: ProxyNode[] = []
  let skipped = 0
  for (const p of proxies) {
    const n = fromClashProxy(p)
    if (n) nodes.push(n)
    else skipped++
  }
  return { format: 'clash', nodes, skipped }
}

function fromLinks(text: string): ParseResult | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (!lines.some(isLink)) return null
  const nodes: ProxyNode[] = []
  let skipped = 0
  for (const line of lines) {
    const n = parseLink(line)
    if (n) nodes.push(n)
    else skipped++
  }
  return { format: 'links', nodes, skipped }
}

export function parseSubscription(input: string): ParseResult {
  const text = input.replace(/^﻿/, '').trim()
  if (!text) throw new SubscriptionError('订阅内容是空的')
  const result =
    (text.startsWith('{') ? fromSingBox(text) : null) ??
    (/^\s*proxies\s*:/m.test(text) ? fromClash(text) : null) ??
    fromLinks(text) ??
    (() => {
      const decoded = decodeBase64(text)
      return decoded ? fromLinks(decoded) : null
    })()
  if (!result) throw new SubscriptionError('看不懂这份订阅:不是 Clash、sing-box 配置,也不是分享链接')
  if (!result.nodes.length) throw new SubscriptionError(`订阅里没有可用的节点${result.skipped ? `(${result.skipped} 个类型不支持)` : ''}`)
  return { ...result, nodes: dedupeNames(result.nodes, RESERVED_TAGS) }
}

/** 生成配置时内置出站占用的名字,节点不能和它们重名 */
export const RESERVED_TAGS = ['proxy', 'auto', 'direct', 'block', 'dns-out', 'GLOBAL']

export interface Usage {
  upload: number
  download: number
  total: number
  /** 到期时间(秒级时间戳);0 = 没给 */
  expire: number
}

/** subscription-userinfo 响应头:upload=1; download=2; total=3; expire=4 */
export function parseUserinfo(header: string | null | undefined): Usage | null {
  if (!header) return null
  const v: Record<string, number> = {}
  for (const part of header.split(';')) {
    const [k, n] = part.split('=').map((s) => s.trim())
    const num = Number(n)
    if (k && Number.isFinite(num)) v[k.toLowerCase()] = num
  }
  if (!('total' in v)) return null
  return { upload: v.upload ?? 0, download: v.download ?? 0, total: v.total, expire: v.expire ?? 0 }
}
