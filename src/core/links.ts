// 分享链接 → 节点:ss:// vmess:// vless:// trojan:// hysteria2:// hy2:// tuic:// anytls://

import { port, tls, transport, type Outbound, type ProxyNode } from './node'

/** 兼容 URL 安全字符、缺 padding 的 base64;解不出返回 null */
export function decodeBase64(input: string): string | null {
  const s = input.trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  if (!s || !/^[A-Za-z0-9+/]*=*$/.test(s)) return null
  try {
    const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4))
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
  } catch {
    return null
  }
}

function decodeName(hash: string): string {
  const raw = hash.replace(/^#/, '')
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

const truthy = (v: string | null) => v === '1' || v === 'true'

/** 链接里通用的 tls 参数 */
function tlsFromQuery(q: URLSearchParams, fallbackSni: string): Outbound {
  return tls({
    sni: q.get('sni') || q.get('peer') || q.get('host') || fallbackSni,
    insecure: truthy(q.get('allowInsecure')) || truthy(q.get('insecure')) || truthy(q.get('allow_insecure')),
    alpn: q.get('alpn')?.split(',').map((s) => s.trim()).filter(Boolean),
    fingerprint: q.get('fp') || undefined,
    realityKey: q.get('pbk') || undefined,
    realityShortId: q.get('sid') || undefined,
  })
}

/**
 * 统一换成一个自定义 scheme 再交给 URL 解析:不能用 http,否则 80 / 443 这类默认端口会被吞掉;
 * 端口段写法「443,20000-30000」只取第一个端口
 */
function parseUrl(link: string): URL | null {
  const normalized = link.replace(/^[a-z0-9]+:\/\//i, 'fq://').replace(/^(fq:\/\/[^/?#]*:\d+)[,-][\d,-]*/, '$1')
  try {
    return new URL(normalized)
  } catch {
    return null
  }
}

/** URL 会把 IPv6 主机名带上方括号,sing-box 要的是裸地址 */
const hostOf = (u: URL) => u.hostname.replace(/^\[|\]$/g, '')

function shadowsocks(link: string): ProxyNode | null {
  const hashAt = link.indexOf('#')
  const name = hashAt >= 0 ? decodeName(link.slice(hashAt)) : ''
  let body = link.slice('ss://'.length, hashAt >= 0 ? hashAt : undefined)
  // 老格式:整段 base64(method:password@host:port)
  if (!body.includes('@')) {
    const decoded = decodeBase64(body.split('?')[0])
    if (!decoded) return null
    body = decoded
  }
  const u = parseUrl('ss://' + body)
  if (!u) return null
  let user = decodeURIComponent(u.username)
  let pass = decodeURIComponent(u.password)
  // SIP002:userinfo 是 base64(method:password)
  if (!pass) {
    const decoded = decodeBase64(user)
    if (!decoded || !decoded.includes(':')) return null
    const i = decoded.indexOf(':')
    ;[user, pass] = [decoded.slice(0, i), decoded.slice(i + 1)]
  }
  const p = port(u.port)
  if (!p || !user || !pass) return null
  const out: Outbound = { type: 'shadowsocks', server: hostOf(u), server_port: p, method: user, password: pass }
  const plugin = u.searchParams.get('plugin')
  if (plugin) {
    const [pname, ...opts] = plugin.split(';')
    if (pname === 'obfs-local' || pname === 'simple-obfs') out.plugin = 'obfs-local'
    else if (pname === 'v2ray-plugin') out.plugin = 'v2ray-plugin'
    else return null
    out.plugin_opts = opts.join(';')
  }
  return { name, outbound: out }
}

function vmess(link: string): ProxyNode | null {
  const json = decodeBase64(link.slice('vmess://'.length).split('#')[0])
  if (!json) return null
  let v: Record<string, unknown>
  try {
    v = JSON.parse(json)
  } catch {
    return null
  }
  const str = (k: string) => (v[k] === undefined || v[k] === null ? '' : String(v[k]))
  const p = port(v.port)
  if (!p || !str('add') || !str('id')) return null
  const out: Outbound = {
    type: 'vmess',
    server: str('add'),
    server_port: p,
    uuid: str('id'),
    security: str('scy') || 'auto',
    alter_id: Number(v.aid) || 0,
  }
  const net = str('net')
  // net=tcp 且 type=http 是 HTTP 伪装
  const tr = net === 'tcp' && str('type') === 'http' ? transport('http', { host: str('host'), path: str('path') }) : transport(net, { path: str('path'), host: str('host'), serviceName: str('path') })
  if (tr) out.transport = tr
  if (str('tls') === 'tls') {
    out.tls = tls({ sni: str('sni') || str('host') || str('add'), alpn: str('alpn').split(',').filter(Boolean), fingerprint: str('fp') || undefined })
  }
  return { name: str('ps'), outbound: out }
}

function vless(link: string): ProxyNode | null {
  const u = parseUrl(link)
  const p = u && port(u.port)
  if (!u || !p || !u.username) return null
  const q = u.searchParams
  const out: Outbound = { type: 'vless', server: hostOf(u), server_port: p, uuid: decodeURIComponent(u.username) }
  const flow = q.get('flow')
  if (flow) out.flow = flow
  const security = q.get('security')
  if (security === 'tls' || security === 'reality' || security === 'xtls') out.tls = tlsFromQuery(q, hostOf(u))
  const tr = transport(q.get('type') || 'tcp', { path: q.get('path') || undefined, host: q.get('host') || undefined, serviceName: q.get('serviceName') || undefined })
  if (tr) out.transport = tr
  if (q.get('packetEncoding')) out.packet_encoding = q.get('packetEncoding')
  return { name: decodeName(u.hash), outbound: out }
}

function trojan(link: string): ProxyNode | null {
  const u = parseUrl(link)
  const p = u && port(u.port)
  if (!u || !p || !u.username) return null
  const q = u.searchParams
  const out: Outbound = { type: 'trojan', server: hostOf(u), server_port: p, password: decodeURIComponent(u.username) }
  // trojan 默认就是 TLS,除非明确写了 security=none
  if (q.get('security') !== 'none') out.tls = tlsFromQuery(q, hostOf(u))
  const tr = transport(q.get('type') || 'tcp', { path: q.get('path') || undefined, host: q.get('host') || undefined, serviceName: q.get('serviceName') || undefined })
  if (tr) out.transport = tr
  return { name: decodeName(u.hash), outbound: out }
}

function hysteria2(link: string): ProxyNode | null {
  const u = parseUrl(link)
  if (!u) return null
  const q = u.searchParams
  const p = port(u.port) ?? 443
  const password = decodeURIComponent(u.password ? `${u.username}:${u.password}` : u.username)
  if (!password) return null
  const out: Outbound = {
    type: 'hysteria2',
    server: hostOf(u),
    server_port: p,
    password,
    tls: tls({ sni: q.get('sni') || hostOf(u), insecure: truthy(q.get('insecure')), alpn: q.get('alpn')?.split(',').filter(Boolean) }),
  }
  const obfs = q.get('obfs')
  if (obfs && obfs !== 'none') out.obfs = { type: obfs, password: q.get('obfs-password') || '' }
  return { name: decodeName(u.hash), outbound: out }
}

function tuic(link: string): ProxyNode | null {
  const u = parseUrl(link)
  const p = u && port(u.port)
  if (!u || !p || !u.username) return null
  const q = u.searchParams
  const out: Outbound = {
    type: 'tuic',
    server: hostOf(u),
    server_port: p,
    uuid: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    congestion_control: q.get('congestion_control') || 'bbr',
    tls: tls({
      sni: q.get('sni') || hostOf(u),
      insecure: truthy(q.get('allow_insecure')) || truthy(q.get('insecure')),
      alpn: (q.get('alpn') || 'h3').split(',').filter(Boolean),
    }),
  }
  if (q.get('udp_relay_mode')) out.udp_relay_mode = q.get('udp_relay_mode')
  return { name: decodeName(u.hash), outbound: out }
}

function anytls(link: string): ProxyNode | null {
  const u = parseUrl(link)
  const p = u && port(u.port)
  if (!u || !p || !u.username) return null
  const out: Outbound = { type: 'anytls', server: hostOf(u), server_port: p, password: decodeURIComponent(u.username), tls: tlsFromQuery(u.searchParams, hostOf(u)) }
  return { name: decodeName(u.hash), outbound: out }
}

const PARSERS: Record<string, (link: string) => ProxyNode | null> = {
  ss: shadowsocks,
  vmess,
  vless,
  trojan,
  hysteria2,
  hy2: hysteria2,
  tuic,
  anytls,
}

/** 解析一条分享链接;不支持或格式错误返回 null */
export function parseLink(line: string): ProxyNode | null {
  const link = line.trim()
  const scheme = link.match(/^([a-z0-9]+):\/\//i)?.[1].toLowerCase()
  const parser = scheme ? PARSERS[scheme] : undefined
  if (!parser) return null
  try {
    return parser(link)
  } catch {
    return null
  }
}

export const isLink = (line: string) => /^(ss|vmess|vless|trojan|hysteria2|hy2|tuic|anytls):\/\//i.test(line.trim())
