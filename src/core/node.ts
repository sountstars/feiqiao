// 节点:一个名字 + 一段 sing-box 出站配置(不含 tag,生成配置时再按名字补上)

export type Outbound = Record<string, unknown>

export interface ProxyNode {
  name: string
  outbound: Outbound
}

/** 飞桥支持的出站类型;订阅里别的类型会被跳过并计数 */
export const SUPPORTED = new Set(['shadowsocks', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic', 'anytls'])

export interface TlsOptions {
  sni?: string
  insecure?: boolean
  alpn?: string[]
  /** uTLS 指纹:chrome / firefox / safari … */
  fingerprint?: string
  realityKey?: string
  realityShortId?: string
}

/** 拼 sing-box 的 tls 段;只写有值的字段 */
export function tls(o: TlsOptions): Outbound {
  const t: Outbound = { enabled: true }
  if (o.sni) t.server_name = o.sni
  if (o.insecure) t.insecure = true
  if (o.alpn?.length) t.alpn = o.alpn
  // REALITY 必须带 uTLS 指纹,没给就用 chrome
  const fp = o.fingerprint || (o.realityKey ? 'chrome' : '')
  if (fp) t.utls = { enabled: true, fingerprint: fp }
  if (o.realityKey) {
    t.reality = { enabled: true, public_key: o.realityKey, ...(o.realityShortId ? { short_id: o.realityShortId } : {}) }
  }
  return t
}

export interface TransportOptions {
  path?: string
  host?: string
  serviceName?: string
}

/** 拼 transport 段;tcp / 空 / 不认识的类型返回 undefined(直连 TCP) */
export function transport(net: string | undefined, o: TransportOptions): Outbound | undefined {
  switch ((net || 'tcp').toLowerCase()) {
    case 'ws':
    case 'websocket': {
      const t: Outbound = { type: 'ws' }
      let path = o.path || '/'
      // 「/path?ed=2048」是 Xray 的 0-RTT 写法,换成 sing-box 的 early data 字段
      const m = path.match(/[?&]ed=(\d+)/)
      if (m) {
        path = path.replace(/[?&]ed=\d+/, '').replace(/\?$/, '') || '/'
        t.max_early_data = Number(m[1])
        t.early_data_header_name = 'Sec-WebSocket-Protocol'
      }
      t.path = path
      if (o.host) t.headers = { Host: o.host }
      return t
    }
    case 'grpc':
      return { type: 'grpc', service_name: o.serviceName || '' }
    case 'http':
    case 'h2':
      return { type: 'http', ...(o.host ? { host: o.host.split(',').map((h) => h.trim()).filter(Boolean) } : {}), ...(o.path ? { path: o.path } : {}) }
    case 'httpupgrade':
      return { type: 'httpupgrade', ...(o.host ? { host: o.host } : {}), path: o.path || '/' }
    default:
      return undefined
  }
}

export function port(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim())
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null
}

/** 重名的节点后面加序号,保证每个 tag 唯一 */
export function dedupeNames(nodes: ProxyNode[], reserved: Iterable<string> = []): ProxyNode[] {
  const used = new Set(reserved)
  return nodes.map((n) => {
    const base = n.name.trim() || `${n.outbound.type} ${n.outbound.server}`
    let name = base
    for (let i = 2; used.has(name); i++) name = `${base} ${i}`
    used.add(name)
    return { ...n, name }
  })
}
