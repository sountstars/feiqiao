import './styles.css'
import { listen } from '@tauri-apps/api/event'
import {
  bindNative,
  bindPanel,
  connect,
  disconnect,
  errorText,
  importProfile,
  reconnectIfOn,
  selectNode,
  setMode,
  syncTray,
  testAll,
  testOne,
  toggle,
  updateProfile,
  useProfile,
} from './controller'
import type { Mode } from './core/config'
import { data, removeProfile, runtime, save, subscribe, upsertProfile, type Settings } from './state'
import { confirmDialog, esc, toast } from './ui/dom'
import * as views from './ui/views'

type Page = 'home' | 'nodes' | 'subs' | 'settings' | 'logs'

const NAV: [Page, string, string][] = [
  ['home', '首页', 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
  ['nodes', '节点', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 0c3 3 3 17 0 20M12 2c-3 3-3 17 0 20M2 12h20'],
  ['subs', '订阅', 'M4 6h16M4 12h16M4 18h10'],
  ['settings', '设置', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm8.5 4a8.5 8.5 0 0 0-.1-1.3l2-1.6-2-3.4-2.4 1a8.6 8.6 0 0 0-2.2-1.3L15.4 3h-4l-.4 2.4a8.6 8.6 0 0 0-2.2 1.3l-2.4-1-2 3.4 2 1.6a8.5 8.5 0 0 0 0 2.6l-2 1.6 2 3.4 2.4-1a8.6 8.6 0 0 0 2.2 1.3l.4 2.4h4l.4-2.4a8.6 8.6 0 0 0 2.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3z'],
  ['logs', '日志', 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5'],
]

let page: Page = 'home'
let nodeFilter = ''

const app = document.getElementById('app')!

function applyTheme() {
  const t = data.settings.theme
  if (t === 'auto') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', t)
}

function shell() {
  app.innerHTML = `
    <aside class="side">
      <div class="brand"><img src="/logo.svg" alt="" width="30" height="30" /><span>飞桥</span></div>
      <nav>
        ${NAV.map(
          ([id, label, d]) => `
          <button class="nav" data-page="${id}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" /></svg><span>${label}</span>
          </button>`,
        ).join('')}
      </nav>
      <div class="side-status" id="side-status"></div>
    </aside>
    <main class="content" id="page"></main>`
}

function renderSideStatus() {
  const el = document.getElementById('side-status')
  if (!el) return
  const on = runtime.status === 'on'
  el.innerHTML = `<span class="dot ${runtime.status}"></span>${on ? '已连接' : runtime.status === 'off' ? '未连接' : '…'}`
}

function render() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('.nav')) b.classList.toggle('active', b.dataset.page === page)
  renderSideStatus()
  const el = document.getElementById('page')!
  el.dataset.page = page
  switch (page) {
    case 'home':
      el.innerHTML = views.home()
      break
    case 'nodes':
      el.innerHTML = `<h2>节点</h2><div id="nodes-bar">${views.nodesToolbar()}</div><div class="grid" id="nodes-grid">${views.nodesGrid(nodeFilter)}</div>`
      ;(document.getElementById('node-search') as HTMLInputElement).value = nodeFilter
      break
    case 'subs':
      el.innerHTML = views.subs()
      break
    case 'settings':
      el.innerHTML = views.settings()
      break
    case 'logs':
      el.innerHTML = views.logs()
      scrollLogs()
      break
  }
}

/**
 * 只替换内容有变化的顶层区块:首页每秒刷新网速,整页重画会把正在点的按钮换掉、吞掉点击
 */
function patchSections(root: HTMLElement, html: string) {
  const next = document.createElement('div')
  next.innerHTML = html
  const fresh = Array.from(next.children)
  const old = Array.from(root.children)
  if (fresh.length !== old.length || fresh.some((el, i) => el.tagName !== old[i].tagName || el.className !== old[i].className)) {
    root.innerHTML = html
    return
  }
  fresh.forEach((el, i) => {
    if (old[i].innerHTML !== el.innerHTML) old[i].replaceWith(el)
  })
}

function scrollLogs() {
  const box = document.getElementById('log-box')
  if (box) box.scrollTop = box.scrollHeight
}

/** 状态变化时只重画会变的部分:不打断正在输入的搜索框和设置项 */
function refresh() {
  renderSideStatus()
  if (page === 'home') {
    patchSections(document.getElementById('page')!, views.home())
  } else if (page === 'nodes') {
    const bar = document.getElementById('nodes-bar')
    const grid = document.getElementById('nodes-grid')
    if (grid) grid.innerHTML = views.nodesGrid(nodeFilter)
    const btn = bar?.querySelector<HTMLButtonElement>('[data-action="test-all"]')
    if (bar && btn) {
      const fresh = document.createElement('div')
      fresh.innerHTML = views.nodesToolbar()
      const next = fresh.querySelector<HTMLButtonElement>('[data-action="test-all"]')!
      btn.disabled = next.disabled
      btn.textContent = next.textContent
      const hint = bar.querySelector('.hint')
      const nextHint = fresh.querySelector('.hint')
      if (hint && !nextHint) hint.remove()
      if (!hint && nextHint) bar.append(nextHint)
    }
  } else if (page === 'subs') {
    document.getElementById('page')!.innerHTML = views.subs()
  } else if (page === 'logs') {
    const box = document.getElementById('log-box')
    const atBottom = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40
    document.getElementById('page')!.innerHTML = views.logs()
    if (atBottom) scrollLogs()
  }
}

async function run(task: () => Promise<unknown>, okMsg?: string) {
  try {
    await task()
    if (okMsg) toast(okMsg)
  } catch (e) {
    toast(errorText(e), 'error')
  }
}

function addSubDialog() {
  const dlg = document.createElement('dialog')
  dlg.className = 'dialog wide'
  dlg.innerHTML = `
    <form method="dialog" id="sub-form">
      <h3>导入订阅</h3>
      <div class="tabs" role="tablist">
        <button type="button" class="tab active" data-tab="url" role="tab">订阅链接</button>
        <button type="button" class="tab" data-tab="paste" role="tab">粘贴内容</button>
      </div>
      <label class="field stack" data-pane="url"><span>订阅地址</span><input name="url" type="url" placeholder="https://…" autocomplete="off" spellcheck="false" /></label>
      <label class="field stack" data-pane="paste" hidden><span>配置内容或节点链接(一行一个)</span><textarea name="content" rows="7" placeholder="vless://…&#10;hysteria2://…&#10;或者 Clash / sing-box 配置" spellcheck="false"></textarea></label>
      <label class="field stack"><span>名称(可不填)</span><input name="name" type="text" autocomplete="off" /></label>
      <p class="muted small">支持 Clash / Clash.Meta、sing-box 配置,以及 ss / vmess / vless / trojan / hysteria2 / tuic / anytls 链接。</p>
      <div class="actions">
        <button value="cancel" class="btn" formnovalidate>取消</button>
        <button value="ok" class="btn primary" id="sub-ok">导入</button>
      </div>
    </form>`
  document.body.append(dlg)
  let tab: 'url' | 'paste' = 'url'
  const form = dlg.querySelector('form')!
  for (const t of dlg.querySelectorAll<HTMLButtonElement>('.tab')) {
    t.addEventListener('click', () => {
      tab = t.dataset.tab as 'url' | 'paste'
      for (const x of dlg.querySelectorAll('.tab')) x.classList.toggle('active', x === t)
      for (const p of dlg.querySelectorAll<HTMLElement>('[data-pane]')) p.hidden = p.dataset.pane !== tab
    })
  }
  form.addEventListener('submit', async (e) => {
    const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null
    if (submitter?.value !== 'ok') return
    e.preventDefault()
    const fd = new FormData(form)
    const url = String(fd.get('url') ?? '').trim()
    const content = String(fd.get('content') ?? '').trim()
    if (tab === 'url' && !url) return toast('请填写订阅地址', 'error')
    if (tab === 'paste' && !content) return toast('请粘贴配置或链接', 'error')
    const ok = dlg.querySelector<HTMLButtonElement>('#sub-ok')!
    ok.disabled = true
    ok.textContent = '导入中…'
    try {
      const p = await importProfile({ name: String(fd.get('name') ?? ''), ...(tab === 'url' ? { url } : { content }) })
      dlg.close()
      toast(`已导入「${p.name}」:${p.nodes.length} 个节点${p.skipped ? `,跳过 ${p.skipped} 个不支持的` : ''}`)
    } catch (err) {
      toast(errorText(err), 'error')
      ok.disabled = false
      ok.textContent = '导入'
    }
  })
  dlg.addEventListener('close', () => dlg.remove())
  dlg.showModal()
}

function renameDialog(id: string) {
  const p = data.profiles.find((x) => x.id === id)
  if (!p) return
  const dlg = document.createElement('dialog')
  dlg.className = 'dialog'
  dlg.innerHTML = `
    <form method="dialog">
      <h3>订阅改名</h3>
      <label class="field stack"><span>名称</span><input name="name" type="text" value="${esc(p.name)}" required /></label>
      <div class="actions"><button value="cancel" class="btn" formnovalidate>取消</button><button value="ok" class="btn primary">保存</button></div>
    </form>`
  document.body.append(dlg)
  dlg.addEventListener('close', () => {
    const name = String(new FormData(dlg.querySelector('form')!).get('name') ?? '').trim()
    if (dlg.returnValue === 'ok' && name) upsertProfile({ ...p, name })
    dlg.remove()
  })
  dlg.showModal()
}

/** 改了需要重连才生效的设置 */
const NEEDS_RECONNECT = new Set<keyof Settings>(['mixedPort', 'apiPort', 'allowLan', 'remoteDns', 'localDns', 'logLevel'])

function onSettingChange(el: HTMLInputElement | HTMLSelectElement) {
  const key = el.dataset.setting as keyof Settings
  const s = data.settings as unknown as Record<string, unknown>
  let value: unknown
  if (el instanceof HTMLInputElement && el.type === 'checkbox') value = el.checked
  else if (el instanceof HTMLInputElement && el.type === 'number') {
    const n = Number(el.value)
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      toast('端口要在 1024 到 65535 之间', 'error')
      el.value = String(s[key])
      return
    }
    value = n
  } else value = el.value.trim()
  if ((key === 'remoteDns' || key === 'localDns') && !value) {
    el.value = String(s[key])
    return
  }
  if (key === 'mixedPort' || key === 'apiPort') {
    const other = key === 'mixedPort' ? data.settings.apiPort : data.settings.mixedPort
    if (value === other) {
      toast('两个端口不能相同', 'error')
      el.value = String(s[key])
      return
    }
  }
  if (s[key] === value) return
  // 端口变了要先按旧端口还原系统代理,所以先断开再保存
  const reconnect = NEEDS_RECONNECT.has(key) && runtime.status === 'on'
  void run(async () => {
    if (reconnect && (key === 'mixedPort' || key === 'apiPort')) {
      await disconnect()
      s[key] = value
      save()
      await connect()
    } else {
      s[key] = value
      save()
      if (key === 'theme') applyTheme()
      if (reconnect) await reconnectIfOn()
    }
  }, reconnect ? '已重新连接' : undefined)
}

function bindEvents() {
  app.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    const nav = target.closest<HTMLButtonElement>('.nav')
    if (nav) {
      page = nav.dataset.page as Page
      render()
      return
    }
    const el = target.closest<HTMLElement>('[data-action]')
    if (!el || (el as HTMLButtonElement).disabled) return
    const { action, name, id, mode } = el.dataset
    switch (action) {
      case 'toggle':
        void run(toggle)
        break
      case 'mode':
        void run(() => setMode(mode as Mode))
        break
      case 'select':
        if (name) void run(() => selectNode(name))
        break
      case 'test-one':
        e.stopPropagation()
        if (name && runtime.status === 'on') void testOne(name)
        break
      case 'test-all':
        void testAll()
        break
      case 'add-sub':
        addSubDialog()
        break
      case 'update': {
        const p = data.profiles.find((x) => x.id === id)
        if (p) {
          el.setAttribute('disabled', '')
          el.textContent = '更新中…'
          void run(() => updateProfile(p), `「${p.name}」已更新`).finally(refresh)
        }
        break
      }
      case 'rename':
        if (id) renameDialog(id)
        break
      case 'delete': {
        const p = data.profiles.find((x) => x.id === id)
        if (!p) break
        void confirmDialog('删除订阅', `确定删除「${p.name}」吗?`, '删除', true).then(async (ok) => {
          if (!ok) return
          const wasActive = p.id === data.activeId
          removeProfile(p.id)
          if (wasActive) await run(reconnectIfOn)
        })
        break
      }
      case 'copy-logs':
        void navigator.clipboard.writeText(runtime.logs.join('\n')).then(
          () => toast('日志已复制'),
          () => toast('复制失败', 'error'),
        )
        break
    }
  })
  app.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement
    if (el.dataset.setting) onSettingChange(el)
    if (el.dataset.action === 'use' && el.dataset.id) void run(() => useProfile(el.dataset.id!))
  })
  app.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement
    if (el.id === 'node-search') {
      nodeFilter = el.value
      const grid = document.getElementById('nodes-grid')
      if (grid) grid.innerHTML = views.nodesGrid(nodeFilter)
    }
  })
}

async function main() {
  applyTheme()
  shell()
  bindEvents()
  render()
  subscribe(refresh)
  subscribe(syncTray)
  // 首页的「已连接时长」每秒走一下
  setInterval(() => {
    if (page === 'home' && runtime.status === 'on') refresh()
  }, 1000)
  await bindNative((msg) => toast(msg, 'error'))
  await bindPanel((msg) => toast(msg, 'error'))
  // 面板上点「打开主界面」时可以指定跳到哪一页
  await listen<string>('navigate', (e) => {
    if (NAV.some(([id]) => id === e.payload)) {
      page = e.payload as Page
      render()
    }
  })
  syncTray()
  if (data.settings.autoConnect && data.profiles.length) await run(connect)
}

void main()
