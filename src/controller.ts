// 连接 / 断开、导入和更新订阅、切节点、测速:界面上的动作都走这里

import { invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { CoreApi } from './core/api'
import { buildConfig, TEST_URL, type Mode } from './core/config'
import type { PanelAction, PanelState } from './panel/state'
import { parseSubscription, parseUserinfo } from './core/subscription'
import { activeProfile, data, newId, notify, runtime, save, upsertProfile, type Profile } from './state'

interface Fetched {
  body: string
  userinfo: string | null
  filename: string | null
}

let api: CoreApi | null = null
let trafficAbort: AbortController | null = null
let rulesDir = ''
let pollTimer: ReturnType<typeof setTimeout> | null = null

export const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : '未知错误')

async function getRulesDir() {
  if (!rulesDir) rulesDir = (await invoke<{ rulesDir: string }>('app_paths')).rulesDir
  return rulesDir
}

function stopTraffic() {
  trafficAbort?.abort()
  trafficAbort = null
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
  runtime.up = 0
  runtime.down = 0
}

function startTraffic() {
  if (!api) return
  stopTraffic()
  const ctrl = new AbortController()
  trafficAbort = ctrl
  api
    .traffic((up, down) => {
      runtime.up = up
      runtime.down = down
      runtime.totalUp += up
      runtime.totalDown += down
      notify()
    }, ctrl.signal)
    .catch(() => undefined)
  // auto 组选中的节点会变,隔一会儿刷新一次
  const poll = async () => {
    await refreshGroups()
    if (trafficAbort === ctrl) pollTimer = setTimeout(poll, 15_000)
  }
  void poll()
}

export async function refreshGroups() {
  if (!api || runtime.status !== 'on') return
  try {
    const groups = await api.proxies()
    runtime.selected = groups.proxy?.now ?? 'auto'
    runtime.autoPick = groups.auto?.now ?? ''
    for (const [name, g] of Object.entries(groups)) {
      const last = g.history?.[g.history.length - 1]?.delay
      if (last !== undefined && !(name in runtime.delays)) runtime.delays[name] = last
    }
    notify()
  } catch {
    // 内核刚好在重启,下次再刷
  }
}

export async function connect() {
  const profile = activeProfile()
  if (!profile?.nodes.length) throw new Error('先在「订阅」里导入一个订阅')
  if (runtime.status === 'starting' || runtime.status === 'stopping') return
  runtime.status = 'starting'
  runtime.proxyWarning = ''
  runtime.logs = []
  notify()
  try {
    const s = data.settings
    const config = buildConfig(profile.nodes, { ...s, rulesDir: await getRulesDir(), apiSecret: data.apiSecret })
    await invoke('core_start', { config: JSON.stringify(config, null, 2) })
    api = new CoreApi(s.apiPort, data.apiSecret)
    if (!(await api.waitReady())) throw new Error('内核没有响应,请到「日志」查看原因(可能是端口被占用)')
    // 缓存里记着上次的模式,以设置为准
    await api.setMode(s.mode).catch(() => undefined)
    try {
      await invoke('proxy_enable', { port: s.mixedPort })
    } catch (e) {
      runtime.proxyWarning = `系统代理设置失败:${errorText(e)}。可以手动把代理设为 127.0.0.1:${s.mixedPort}`
    }
    runtime.status = 'on'
    runtime.connectedAt = Date.now()
    runtime.totalUp = 0
    runtime.totalDown = 0
    runtime.delays = {}
    startTraffic()
  } catch (e) {
    await invoke('core_stop').catch(() => undefined)
    api = null
    runtime.status = 'off'
    notify()
    throw e
  }
  notify()
}

export async function disconnect() {
  if (runtime.status !== 'on' && runtime.status !== 'starting') return
  runtime.status = 'stopping'
  notify()
  stopTraffic()
  try {
    await invoke('proxy_disable', { port: data.settings.mixedPort }).catch(() => undefined)
    await invoke('core_stop')
  } finally {
    api = null
    runtime.status = 'off'
    runtime.proxyWarning = ''
    notify()
  }
}

export async function toggle() {
  if (runtime.status === 'on') await disconnect()
  else if (runtime.status === 'off') await connect()
}

/** 已连接时重连一次,让新的订阅 / 设置生效 */
export async function reconnectIfOn() {
  if (runtime.status !== 'on') return
  await disconnect()
  await connect()
}

export async function setMode(mode: Mode) {
  data.settings.mode = mode
  save()
  if (api && runtime.status === 'on') {
    await api.setMode(mode)
    await api.closeConnections()
  }
}

export async function selectNode(name: string) {
  if (!api || runtime.status !== 'on') throw new Error('连接后才能切换节点')
  await api.select('proxy', name)
  await api.closeConnections()
  runtime.selected = name
  notify()
}

/** 测所有节点的延迟,同时最多 8 个 */
export async function testAll() {
  const profile = activeProfile()
  if (!api || runtime.status !== 'on' || !profile || runtime.testing) return
  runtime.testing = true
  notify()
  const queue = profile.nodes.map((n) => n.name)
  const worker = async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      runtime.delays[name] = await api!.delay(name, TEST_URL)
      notify()
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker))
  } finally {
    runtime.testing = false
    notify()
  }
}

export async function testOne(name: string) {
  if (!api || runtime.status !== 'on') return
  runtime.delays[name] = -1
  notify()
  runtime.delays[name] = await api.delay(name, TEST_URL)
  notify()
}

/** 下载订阅;已连接时走自己的代理(很多订阅地址直连打不开),失败再直连试一次 */
async function download(url: string): Promise<Fetched> {
  if (runtime.status === 'on') {
    try {
      return await invoke<Fetched>('fetch_subscription', { url, viaProxy: data.settings.mixedPort })
    } catch {
      // 走代理失败,下面直连再试
    }
  }
  return invoke<Fetched>('fetch_subscription', { url, viaProxy: null })
}

function hostName(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return '订阅'
  }
}

/** 导入:remote 为订阅地址;否则 content 是粘贴进来的配置或链接 */
export async function importProfile(input: { name: string; url?: string; content?: string }): Promise<Profile> {
  let body = input.content ?? ''
  let fetched: Fetched | null = null
  if (input.url) {
    fetched = await download(input.url.trim())
    body = fetched.body
  }
  const parsed = parseSubscription(body)
  const profile: Profile = {
    id: newId(),
    name: input.name.trim() || fetched?.filename || (input.url ? hostName(input.url) : '手动导入'),
    url: input.url?.trim() || undefined,
    format: parsed.format,
    nodes: parsed.nodes,
    skipped: parsed.skipped,
    updatedAt: Date.now(),
    usage: parseUserinfo(fetched?.userinfo),
  }
  upsertProfile(profile)
  return profile
}

export async function updateProfile(profile: Profile) {
  if (!profile.url) return
  const fetched = await download(profile.url)
  const parsed = parseSubscription(fetched.body)
  upsertProfile({
    ...profile,
    format: parsed.format,
    nodes: parsed.nodes,
    skipped: parsed.skipped,
    updatedAt: Date.now(),
    usage: parseUserinfo(fetched.userinfo) ?? profile.usage,
  })
  if (profile.id === data.activeId) await reconnectIfOn()
}

export async function useProfile(id: string) {
  if (data.activeId === id) return
  data.activeId = id
  save()
  await reconnectIfOn()
}

/** 接上 Rust 端的事件:内核日志、内核意外退出、托盘的连接开关 */
export async function bindNative(onError: (msg: string) => void) {
  runtime.logs = await invoke<string[]>('core_logs').catch(() => [])
  await listen<string>('core-log', (e) => {
    runtime.logs.push(e.payload)
    if (runtime.logs.length > 500) runtime.logs.splice(0, runtime.logs.length - 500)
    notify()
  })
  await listen('core-exit', async () => {
    if (runtime.status !== 'on') return
    stopTraffic()
    await invoke('proxy_disable', { port: data.settings.mixedPort }).catch(() => undefined)
    api = null
    runtime.status = 'off'
    notify()
    onError('内核意外退出,已断开。到「日志」看看原因')
  })
  await listen('tray-toggle', () => {
    toggle().catch((e) => onError(errorText(e)))
  })
}

let lastTray = ''

function currentNode() {
  return runtime.selected === 'auto' ? `自动 · ${runtime.autoPick || '选择中'}` : runtime.selected
}

/** 把状态推给菜单栏:图标和悬停提示(没变化就不推),以及弹出面板要显示的全部内容 */
export function syncTray() {
  const label = { on: `已连接 · ${currentNode()}`, starting: '正在连接…', stopping: '正在断开…', off: '未连接' }[runtime.status]
  const state = { label, connected: runtime.status === 'on' }
  const key = JSON.stringify(state)
  if (key !== lastTray) {
    lastTray = key
    invoke('tray_sync', { state }).catch(() => {
      lastTray = ''
    })
  }
  pushPanel()
}

function pushPanel() {
  const delay = runtime.delays[runtime.selected === 'auto' ? runtime.autoPick : runtime.selected]
  const state: PanelState = {
    status: runtime.status,
    node: currentNode(),
    delay: delay === undefined || delay < 0 ? null : delay,
    mode: data.settings.mode,
    up: runtime.up,
    down: runtime.down,
    total: runtime.totalUp + runtime.totalDown,
    connectedAt: runtime.connectedAt,
    profile: activeProfile()?.name ?? null,
    port: data.settings.mixedPort,
    theme: data.settings.theme,
  }
  emitTo('panel', 'panel-state', state).catch(() => undefined)
}

/** 面板上的操作:连接开关、切模式;面板刚打开时要一份最新状态 */
export async function bindPanel(onError: (msg: string) => void) {
  await listen<PanelAction>('panel-action', (e) => {
    const a = e.payload
    if (a.type === 'ready') pushPanel()
    else if (a.type === 'toggle') toggle().catch((err) => onError(errorText(err)))
    else if (a.type === 'mode' && (a.mode === 'rule' || a.mode === 'global' || a.mode === 'direct')) setMode(a.mode).catch((err) => onError(errorText(err)))
  })
}
