// 各页面的 HTML。只拼字符串,事件统一在 main.ts 里用 data-action 委托处理

import { activeProfile, data, runtime, type Profile } from '../state'
import { ago, bytes, date, delayClass, delayText, duration, esc, speed } from './dom'

const STATUS_TEXT = { off: '未连接', starting: '正在连接…', on: '已连接', stopping: '正在断开…' } as const
const MODES = [
  ['rule', '智能分流', '国内直连,国外走代理'],
  ['global', '全局代理', '所有流量都走代理'],
  ['direct', '直连', '不走代理'],
] as const

const TYPE_LABEL: Record<string, string> = {
  shadowsocks: 'SS',
  vmess: 'VMess',
  vless: 'VLESS',
  trojan: 'Trojan',
  hysteria2: 'Hy2',
  tuic: 'TUIC',
  anytls: 'AnyTLS',
}

function usageBar(p: Profile): string {
  const u = p.usage
  if (!u || u.total <= 0) return ''
  const used = u.upload + u.download
  const pct = Math.min(100, (used / u.total) * 100)
  const expire = u.expire ? ` · ${date(u.expire)} 到期` : ''
  return `
    <div class="usage">
      <div class="bar"><span style="width:${pct.toFixed(1)}%" class="${pct > 90 ? 'hot' : ''}"></span></div>
      <div class="muted small">已用 ${bytes(used)} / ${bytes(u.total)}${expire}</div>
    </div>`
}

export function home(): string {
  const st = runtime.status
  const p = activeProfile()
  const on = st === 'on'
  const current = runtime.selected === 'auto' ? `自动选择${runtime.autoPick ? ` · ${runtime.autoPick}` : ''}` : runtime.selected
  const delay = runtime.delays[runtime.selected === 'auto' ? runtime.autoPick : runtime.selected]
  return `
    <section class="hero">
      <button class="power ${st}" data-action="toggle" aria-label="${on ? '断开' : '连接'}" ${st === 'starting' || st === 'stopping' ? 'disabled' : ''}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v8" /><path d="M6.4 6.6a8 8 0 1 0 11.2 0" /></svg>
      </button>
      <div class="status-text ${st}">${STATUS_TEXT[st]}</div>
      <div class="muted">${on ? `${esc(current)}${delay ? ` · <span class="delay ${delayClass(delay)}">${delayText(delay)}</span>` : ''}` : p ? `订阅:${esc(p.name)} · ${p.nodes.length} 个节点` : '还没有订阅,先去「订阅」导入一个'}</div>
      ${runtime.proxyWarning ? `<div class="warn">${esc(runtime.proxyWarning)}</div>` : ''}
    </section>

    <section class="modes" role="radiogroup" aria-label="代理模式">
      ${MODES.map(
        ([id, name, tip]) => `
        <button class="mode ${data.settings.mode === id ? 'active' : ''}" role="radio" aria-checked="${data.settings.mode === id}" data-action="mode" data-mode="${id}">
          <b>${name}</b><span>${tip}</span>
        </button>`,
      ).join('')}
    </section>

    <section class="stats">
      <div class="stat"><span class="muted small">上传</span><b>${on ? speed(runtime.up) : '—'}</b></div>
      <div class="stat"><span class="muted small">下载</span><b>${on ? speed(runtime.down) : '—'}</b></div>
      <div class="stat"><span class="muted small">本次流量</span><b>${on ? bytes(runtime.totalUp + runtime.totalDown) : '—'}</b></div>
      <div class="stat"><span class="muted small">已连接</span><b>${on ? duration(Date.now() - runtime.connectedAt) : '—'}</b></div>
    </section>

    ${p ? `<section class="card">${'<div class="row between"><b>' + esc(p.name) + '</b><span class="muted small">' + ago(p.updatedAt) + '更新</span></div>'}${usageBar(p)}</section>` : ''}
    <p class="muted small center">本机代理 127.0.0.1:${data.settings.mixedPort}(HTTP / SOCKS5)</p>`
}

export function nodesToolbar(): string {
  const p = activeProfile()
  const on = runtime.status === 'on'
  return `
    <div class="toolbar">
      <input id="node-search" type="search" placeholder="搜索节点" autocomplete="off" spellcheck="false" />
      <button class="btn" data-action="test-all" ${on && !runtime.testing && p ? '' : 'disabled'}>${runtime.testing ? '测速中…' : '全部测速'}</button>
    </div>
    ${on ? '' : '<p class="hint">连接后可以切换节点和测速</p>'}`
}

export function nodesGrid(filter: string): string {
  const p = activeProfile()
  if (!p) return '<div class="empty">还没有订阅</div>'
  const on = runtime.status === 'on'
  const f = filter.trim().toLowerCase()
  const nodes = p.nodes.filter((n) => !f || n.name.toLowerCase().includes(f))
  const card = (name: string, type: string, extra = '') => {
    const d = runtime.delays[name]
    const selected = on && runtime.selected === name
    return `
      <button class="node ${selected ? 'selected' : ''}" data-action="select" data-name="${esc(name)}" ${on ? '' : 'disabled'}>
        <span class="node-name" title="${esc(name)}">${esc(name)}</span>
        <span class="node-meta"><span class="tag">${esc(type)}</span>${extra}
          <span class="delay ${delayClass(d)}" data-action="test-one" data-name="${esc(name)}">${delayText(d) || (on ? '测速' : '')}</span>
        </span>
      </button>`
  }
  const auto = !f || '自动选择'.includes(f) ? card('auto', '自动', runtime.autoPick ? `<span class="muted small ellipsis">${esc(runtime.autoPick)}</span>` : '') : ''
  const list = nodes.map((n) => card(n.name, TYPE_LABEL[String(n.outbound.type)] ?? String(n.outbound.type))).join('')
  return auto + list || '<div class="empty">没有匹配的节点</div>'
}

export function subs(): string {
  const list = data.profiles
    .map(
      (p) => `
      <article class="card sub ${p.id === data.activeId ? 'active' : ''}">
        <div class="row between">
          <label class="row gap pick">
            <input type="radio" name="active-sub" data-action="use" data-id="${p.id}" ${p.id === data.activeId ? 'checked' : ''} />
            <b>${esc(p.name)}</b>
          </label>
          <div class="row gap">
            ${p.url ? `<button class="btn small" data-action="update" data-id="${p.id}">更新</button>` : ''}
            <button class="btn small" data-action="rename" data-id="${p.id}">改名</button>
            <button class="btn small danger-text" data-action="delete" data-id="${p.id}">删除</button>
          </div>
        </div>
        <div class="muted small">${p.nodes.length} 个节点${p.skipped ? ` · ${p.skipped} 个不支持已跳过` : ''} · ${p.format === 'clash' ? 'Clash' : p.format === 'sing-box' ? 'sing-box' : '分享链接'} · ${ago(p.updatedAt)}更新</div>
        ${usageBar(p)}
      </article>`,
    )
    .join('')
  return `
    <div class="toolbar"><h2>订阅</h2><button class="btn primary" data-action="add-sub">＋ 导入订阅</button></div>
    ${list || '<div class="empty">把机场给的订阅链接粘贴进来,或者直接粘贴 vless:// 之类的节点链接</div>'}`
}

export function settings(): string {
  const s = data.settings
  const opt = (v: string, label: string, cur: string) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${label}</option>`
  return `
    <h2>设置</h2>
    <section class="card form">
      <h3>外观</h3>
      <label class="field"><span>主题</span>
        <select data-setting="theme">${opt('auto', '跟随系统', s.theme)}${opt('light', '浅色', s.theme)}${opt('dark', '深色', s.theme)}</select>
      </label>
      <label class="field switch"><span>打开时自动连接</span><input type="checkbox" data-setting="autoConnect" ${s.autoConnect ? 'checked' : ''} /></label>
    </section>
    <section class="card form">
      <h3>代理</h3>
      <label class="field"><span>本机代理端口</span><input type="number" min="1024" max="65535" data-setting="mixedPort" value="${s.mixedPort}" /></label>
      <label class="field"><span>控制接口端口</span><input type="number" min="1024" max="65535" data-setting="apiPort" value="${s.apiPort}" /></label>
      <label class="field switch"><span>允许局域网设备连接</span><input type="checkbox" data-setting="allowLan" ${s.allowLan ? 'checked' : ''} /></label>
    </section>
    <section class="card form">
      <h3>DNS</h3>
      <label class="field"><span>国外 DNS(走代理)</span><input type="text" data-setting="remoteDns" value="${esc(s.remoteDns)}" spellcheck="false" /></label>
      <label class="field"><span>国内 DNS(直连)</span><input type="text" data-setting="localDns" value="${esc(s.localDns)}" spellcheck="false" /></label>
      <label class="field"><span>日志级别</span>
        <select data-setting="logLevel">${opt('debug', '调试', s.logLevel)}${opt('info', '信息', s.logLevel)}${opt('warn', '警告', s.logLevel)}${opt('error', '错误', s.logLevel)}</select>
      </label>
      <p class="muted small">端口、DNS、日志级别改动后会自动重连生效</p>
    </section>
    <section class="card about">
      <h3>关于</h3>
      <p>飞桥 Feiqiao ${esc(import.meta.env.PACKAGE_VERSION ?? '')} · MIT 许可证</p>
      <p class="muted small">代理内核使用 <a href="https://github.com/SagerNet/sing-box" target="_blank" rel="noopener">sing-box</a>(GPL-3.0),分流规则来自 sing-geosite / sing-geoip。</p>
      <p class="muted small">飞桥只是客户端,不提供任何节点或服务。请遵守当地法律法规使用。</p>
    </section>
    <section class="card donate">
      <img src="/donate-alipay.png" width="132" alt="支付宝收款码" />
      <div>
        <h3>请作者喝杯咖啡 ☕</h3>
        <p class="muted small">飞桥免费、开源,没有付费版。觉得好用的话,可以用支付宝扫码随意打赏,多少都是心意;不方便也没关系,去 GitHub 点个 ⭐ 一样开心。</p>
        <a class="small" href="https://github.com/sountstars/feiqiao" target="_blank" rel="noopener">github.com/sountstars/feiqiao</a>
      </div>
    </section>`
}

export function logs(): string {
  const lines = runtime.logs
  return `
    <div class="toolbar"><h2>日志</h2><button class="btn small" data-action="copy-logs" ${lines.length ? '' : 'disabled'}>复制</button></div>
    <pre class="logs" id="log-box">${lines.length ? lines.map((l) => `<span class="${/\bERROR|FATAL/.test(l) ? 'err' : /\bWARN/.test(l) ? 'warn-line' : ''}">${esc(l)}</span>`).join('\n') : '<span class="muted">连接后这里会显示内核日志</span>'}</pre>`
}
