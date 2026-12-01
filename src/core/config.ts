// 节点 + 设置 → 完整的 sing-box 配置(适配 1.14 的新格式:DNS 服务器带 type、嗅探走路由动作)

import type { Outbound, ProxyNode } from './node'

export type Mode = 'rule' | 'global' | 'direct'

export interface CoreSettings {
  /** 本机代理端口(HTTP + SOCKS 混合) */
  mixedPort: number
  /** 内核控制接口端口,界面用它切节点、测速、看流量 */
  apiPort: number
  apiSecret: string
  /** 规则集 .srs 文件所在目录 */
  rulesDir: string
  mode: Mode
  /** 允许局域网设备连这个端口 */
  allowLan: boolean
  /** 国外域名用的 DNS(走代理) */
  remoteDns: string
  /** 国内域名用的 DNS(直连) */
  localDns: string
  logLevel: 'debug' | 'info' | 'warn' | 'error'
}

export const DEFAULT_SETTINGS: Omit<CoreSettings, 'rulesDir' | 'apiSecret' | 'mode'> = {
  mixedPort: 17890,
  apiPort: 17891,
  allowLan: false,
  remoteDns: 'https://1.1.1.1/dns-query',
  localDns: 'https://223.5.5.5/dns-query',
  logLevel: 'info',
}

export const TEST_URL = 'https://www.gstatic.com/generate_204'

/** 「https://1.1.1.1/dns-query」「tls://8.8.8.8」「223.5.5.5」→ sing-box 的 DNS 服务器写法 */
export function dnsServer(tag: string, address: string, detour?: string): Outbound {
  const raw = address.trim()
  const m = raw.match(/^(https|tls|quic|h3|udp|tcp):\/\/([^/:]+|\[[^\]]+\])(?::(\d+))?(\/.*)?$/i)
  let server: Outbound
  if (!m) {
    server = { type: 'udp', server: raw }
  } else {
    const scheme = m[1].toLowerCase()
    server = { type: scheme === 'h3' ? 'h3' : scheme, server: m[2].replace(/^\[|\]$/g, '') }
    if (m[3]) server.server_port = Number(m[3])
    if ((scheme === 'https' || scheme === 'h3') && m[4] && m[4] !== '/dns-query') server.path = m[4]
  }
  // 服务器写的是域名时,要先用引导 DNS 把它解析出来
  const host = String(server.server)
  const isIp = /^[\d.]+$/.test(host) || host.includes(':')
  return { ...server, tag, ...(detour ? { detour } : {}), ...(isIp ? {} : { domain_resolver: BOOTSTRAP_TAG }) }
}

const BOOTSTRAP_TAG = 'bootstrap'
/** 引导 DNS:只用来解析 DNS 服务器自己的域名 */
const BOOTSTRAP: Outbound = { type: 'udp', tag: BOOTSTRAP_TAG, server: '223.5.5.5' }

function joinPath(dir: string, file: string) {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return dir.replace(/[\\/]+$/, '') + sep + file
}

export function buildConfig(nodes: ProxyNode[], s: CoreSettings): Outbound {
  if (!nodes.length) throw new Error('没有节点')
  const names = nodes.map((n) => n.name)
  const rule = (name: string) => ({ tag: name, type: 'local', format: 'binary', path: joinPath(s.rulesDir, `${name}.srs`) })
  return {
    log: { level: s.logLevel, timestamp: true },
    dns: {
      servers: [dnsServer('remote', s.remoteDns, 'proxy'), dnsServer('local', s.localDns), BOOTSTRAP],
      rules: [
        { clash_mode: 'direct', server: 'local' },
        { clash_mode: 'global', server: 'remote' },
        { rule_set: 'geosite-cn', server: 'local' },
      ],
      final: 'remote',
      strategy: 'prefer_ipv4',
    },
    inbounds: [{ type: 'mixed', tag: 'mixed-in', listen: s.allowLan ? '0.0.0.0' : '127.0.0.1', listen_port: s.mixedPort }],
    outbounds: [
      { type: 'selector', tag: 'proxy', outbounds: ['auto', ...names], default: 'auto' },
      { type: 'urltest', tag: 'auto', outbounds: names, url: TEST_URL, interval: '10m', tolerance: 50 },
      ...nodes.map((n) => ({ ...n.outbound, tag: n.name })),
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      rules: [
        { action: 'sniff' },
        { protocol: 'dns', action: 'hijack-dns' },
        { clash_mode: 'direct', outbound: 'direct' },
        { clash_mode: 'global', outbound: 'proxy' },
        { ip_is_private: true, outbound: 'direct' },
        { rule_set: ['geosite-cn', 'geoip-cn'], outbound: 'direct' },
      ],
      rule_set: [rule('geosite-cn'), rule('geoip-cn')],
      final: 'proxy',
      auto_detect_interface: true,
      default_domain_resolver: 'local',
    },
    experimental: {
      clash_api: {
        external_controller: `127.0.0.1:${s.apiPort}`,
        secret: s.apiSecret,
        default_mode: s.mode,
        access_control_allow_origin: ['*'],
        access_control_allow_private_network: true,
      },
      // 记住选过的节点和模式,重连后保持
      cache_file: { enabled: true },
    },
  }
}
