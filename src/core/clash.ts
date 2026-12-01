// Clash / Clash.Meta 配置里的 proxies → 节点

import { port, tls, transport, type Outbound, type ProxyNode } from './node'

type Dict = Record<string, unknown>

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v))
const obj = (v: unknown): Dict => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {})
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : [])

/** Clash 的传输层写法:network + ws-opts / grpc-opts / h2-opts / http-opts */
function clashTransport(p: Dict): Outbound | undefined {
  const net = str(p.network)
  if (net === 'ws') {
    const ws = obj(p['ws-opts'])
    const host = str(obj(ws.headers).Host) || str(obj(ws.headers).host)
    const t = transport('ws', { path: str(ws.path) || '/', host })
    const early = Number(ws['max-early-data'])
    if (t && early > 0) {
      t.max_early_data = early
      t.early_data_header_name = str(ws['early-data-header-name']) || 'Sec-WebSocket-Protocol'
    }
    return t
  }
  if (net === 'grpc') return transport('grpc', { serviceName: str(obj(p['grpc-opts'])['grpc-service-name']) })
  if (net === 'h2') {
    const h2 = obj(p['h2-opts'])
    return transport('http', { host: list(h2.host).join(','), path: str(h2.path) })
  }
  if (net === 'http') {
    const http = obj(p['http-opts'])
    const path = Array.isArray(http.path) ? str(http.path[0]) : str(http.path)
    return transport('http', { host: list(obj(http.headers).Host).join(','), path })
  }
  return undefined
}

function clashTls(p: Dict, server: string): Outbound {
  const reality = obj(p['reality-opts'])
  return tls({
    sni: str(p.servername) || str(p.sni) || server,
    insecure: p['skip-cert-verify'] === true,
    alpn: list(p.alpn),
    fingerprint: str(p['client-fingerprint']) || undefined,
    realityKey: str(reality['public-key']) || undefined,
    realityShortId: str(reality['short-id']) || undefined,
  })
}

/** 一条 Clash proxy → 节点;不支持的类型返回 null */
export function fromClashProxy(raw: unknown): ProxyNode | null {
  const p = obj(raw)
  const server = str(p.server)
  const sp = port(p.port) ?? (str(p.ports) ? port(str(p.ports).split(/[,-]/)[0]) : null)
  if (!server || !sp) return null
  const base = { server, server_port: sp }
  let out: Outbound
  switch (str(p.type)) {
    case 'ss': {
      out = { type: 'shadowsocks', ...base, method: str(p.cipher), password: str(p.password) }
      const plugin = str(p.plugin)
      if (plugin) {
        const opts = obj(p['plugin-opts'])
        if (plugin === 'obfs') {
          out.plugin = 'obfs-local'
          out.plugin_opts = [`obfs=${str(opts.mode) || 'http'}`, opts.host ? `obfs-host=${str(opts.host)}` : ''].filter(Boolean).join(';')
        } else if (plugin === 'v2ray-plugin') {
          out.plugin = 'v2ray-plugin'
          out.plugin_opts = [`mode=${str(opts.mode) || 'websocket'}`, opts.tls ? 'tls' : '', opts.host ? `host=${str(opts.host)}` : '', opts.path ? `path=${str(opts.path)}` : ''].filter(Boolean).join(';')
        } else {
          return null
        }
      }
      break
    }
    case 'vmess':
      out = { type: 'vmess', ...base, uuid: str(p.uuid), security: str(p.cipher) || 'auto', alter_id: Number(p.alterId) || 0 }
      if (p.tls === true) out.tls = clashTls(p, server)
      break
    case 'vless':
      out = { type: 'vless', ...base, uuid: str(p.uuid) }
      if (p.flow) out.flow = str(p.flow)
      if (p.tls === true || p['reality-opts']) out.tls = clashTls(p, server)
      break
    case 'trojan':
      out = { type: 'trojan', ...base, password: str(p.password), tls: clashTls(p, server) }
      break
    case 'hysteria2':
      out = { type: 'hysteria2', ...base, password: str(p.password), tls: clashTls(p, server) }
      if (p.obfs) out.obfs = { type: str(p.obfs), password: str(p['obfs-password']) }
      break
    case 'tuic':
      out = {
        type: 'tuic',
        ...base,
        uuid: str(p.uuid),
        password: str(p.password),
        congestion_control: str(p['congestion-controller']) || 'bbr',
        tls: clashTls({ ...p, alpn: p.alpn ?? ['h3'] }, server),
      }
      if (p['udp-relay-mode']) out.udp_relay_mode = str(p['udp-relay-mode'])
      break
    case 'anytls':
      out = { type: 'anytls', ...base, password: str(p.password), tls: clashTls(p, server) }
      break
    default:
      return null
  }
  if (['vmess', 'vless', 'trojan'].includes(str(out.type))) {
    const tr = clashTransport(p)
    if (tr) out.transport = tr
  }
  return { name: str(p.name), outbound: out }
}
