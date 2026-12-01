// 菜单栏面板:能量环开关、当前节点、实时网速曲线、模式切换。
// 状态全部来自主窗口(panel-state 事件),操作发回主窗口(panel-action 事件)执行

import './panel.css'
import { invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import type { Mode } from '../core/config'
import { bytes, delayClass, duration, esc, speed } from '../ui/dom'
import type { PanelAction, PanelState } from './state'

/** 网速曲线保留最近这么多秒 */
const HISTORY = 60

const MODES: [Mode, string][] = [
  ['rule', '智能分流'],
  ['global', '全局'],
  ['direct', '直连'],
]

const STATUS_TEXT = { off: '未连接', starting: '连接中', on: '已连接', stopping: '断开中' } as const

let state: PanelState | null = null
const ups: number[] = []
const downs: number[] = []
let lastSample = 0
let copiedUntil = 0

const root = document.getElementById('panel')!

const send = (action: PanelAction) => emitTo('main', 'panel-action', action).catch(() => undefined)

function shell() {
  root.innerHTML = `
    <header class="head">
      <div class="brand"><img src="/logo.svg" alt="" width="22" height="22" /><b>飞桥</b></div>
      <span class="chip" id="chip"><i></i><span></span></span>
    </header>

    <section class="orb-wrap">
      <button class="orb" id="orb" aria-label="连接">
        <span class="ring"></span>
        <span class="core">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v7.5" /><path d="M6.6 6.9a7.6 7.6 0 1 0 10.8 0" /></svg>
        </span>
      </button>
      <div class="title" id="title"></div>
      <div class="node" id="node"></div>
    </section>

    <section class="speed">
      <div class="speed-head">
        <span class="down">↓ <b id="down">0 B/s</b></span>
        <span class="up">↑ <b id="up">0 B/s</b></span>
      </div>
      <canvas id="spark" width="560" height="112" aria-hidden="true"></canvas>
    </section>

    <nav class="modes" id="modes" role="radiogroup" aria-label="代理模式">
      <span class="thumb" id="thumb"></span>
      ${MODES.map(([id, label]) => `<button role="radio" data-mode="${id}">${label}</button>`).join('')}
    </nav>

    <footer class="foot">
      <span class="meta" id="meta"></span>
      <div class="tools">
        <button class="tool" data-act="copy" title="复制终端代理命令" aria-label="复制终端代理命令">
          <svg viewBox="0 0 24 24"><path d="M4 17l6-5-6-5M12 19h8" /></svg>
        </button>
        <button class="tool" data-act="open" title="打开主界面" aria-label="打开主界面">
          <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 9h18" /></svg>
        </button>
        <button class="tool" data-act="quit" title="退出飞桥" aria-label="退出飞桥">
          <svg viewBox="0 0 24 24"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" /></svg>
        </button>
      </div>
    </footer>`
}

function applyTheme(theme: PanelState['theme']) {
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function render() {
  if (!state) return
  const s = state
  const on = s.status === 'on'
  applyTheme(s.theme)
  document.body.dataset.status = s.status

  const chip = document.getElementById('chip')!
  chip.className = `chip ${s.status}`
  chip.querySelector('span')!.textContent = STATUS_TEXT[s.status]

  const orb = document.getElementById('orb') as HTMLButtonElement
  orb.className = `orb ${s.status}`
  orb.disabled = s.status === 'starting' || s.status === 'stopping'
  orb.setAttribute('aria-label', on ? '断开' : '连接')

  document.getElementById('title')!.textContent = on ? '已连接' : s.status === 'off' ? '点一下连接' : `${STATUS_TEXT[s.status]}…`
  const node = document.getElementById('node')!
  if (on) {
    const d = s.delay
    node.innerHTML = `<span class="name">${esc(s.node)}</span>${d !== null ? `<span class="delay ${delayClass(d)}">${d > 0 ? `${d} ms` : '超时'}</span>` : ''}`
  } else {
    node.innerHTML = `<span class="name muted">${s.profile ? esc(s.profile) : '还没有订阅,去主界面导入'}</span>`
  }

  document.getElementById('down')!.textContent = speed(on ? s.down : 0)
  document.getElementById('up')!.textContent = speed(on ? s.up : 0)

  const modes = document.getElementById('modes')!
  const idx = MODES.findIndex(([id]) => id === s.mode)
  for (const b of modes.querySelectorAll<HTMLButtonElement>('button')) {
    const active = b.dataset.mode === s.mode
    b.classList.toggle('active', active)
    b.setAttribute('aria-checked', String(active))
  }
  document.getElementById('thumb')!.style.transform = `translateX(${Math.max(0, idx) * 100}%)`

  const meta = document.getElementById('meta')!
  meta.textContent = Date.now() < copiedUntil ? '已复制终端代理命令' : on ? `${duration(Date.now() - s.connectedAt)} · ${bytes(s.total)}` : `127.0.0.1:${s.port}`
  drawSpark()
}

/** 网速曲线:下载是填充的渐变面积,上传是一条细线;纵轴按最近一分钟的峰值自动缩放 */
function drawSpark() {
  const canvas = document.getElementById('spark') as HTMLCanvasElement | null
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  const css = getComputedStyle(document.documentElement)
  const a1 = css.getPropertyValue('--a1').trim() || '#38bdf8'
  const a2 = css.getPropertyValue('--a2').trim() || '#a855f7'
  const grid = css.getPropertyValue('--grid').trim() || 'rgba(127,127,127,.15)'

  ctx.strokeStyle = grid
  ctx.lineWidth = 1
  ctx.setLineDash([3, 6])
  for (const y of [h * 0.33, h * 0.66]) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  ctx.setLineDash([])

  const peak = Math.max(1024, ...downs, ...ups) * 1.15
  const x = (i: number, len: number) => w - (len - 1 - i) * (w / (HISTORY - 1))
  const y = (v: number) => h - 4 - (v / peak) * (h - 10)
  const path = (data: number[]) => {
    ctx.beginPath()
    data.forEach((v, i) => (i ? ctx.lineTo(x(i, data.length), y(v)) : ctx.moveTo(x(i, data.length), y(v))))
  }

  if (downs.length > 1) {
    path(downs)
    ctx.lineTo(x(downs.length - 1, downs.length), h)
    ctx.lineTo(x(0, downs.length), h)
    ctx.closePath()
    const fill = ctx.createLinearGradient(0, 0, 0, h)
    fill.addColorStop(0, `${a1}66`)
    fill.addColorStop(1, `${a1}00`)
    ctx.fillStyle = fill
    ctx.fill()
    path(downs)
    ctx.strokeStyle = a1
    ctx.lineWidth = 3
    ctx.lineJoin = 'round'
    ctx.stroke()
  }
  if (ups.length > 1) {
    path(ups)
    ctx.strokeStyle = a2
    ctx.lineWidth = 2
    ctx.stroke()
  }
}

function sample(s: PanelState) {
  // 主窗口每秒推一次流量,其它变化也会推;按秒取样,避免一秒里重复记录
  const now = Date.now()
  if (s.status !== 'on') {
    ups.length = 0
    downs.length = 0
    return
  }
  if (now - lastSample < 900) {
    ups[ups.length - 1] = s.up
    downs[downs.length - 1] = s.down
    return
  }
  lastSample = now
  ups.push(s.up)
  downs.push(s.down)
  if (ups.length > HISTORY) ups.shift()
  if (downs.length > HISTORY) downs.shift()
}

function bind() {
  document.getElementById('orb')!.addEventListener('click', () => send({ type: 'toggle' }))
  document.getElementById('modes')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]')
    if (b && state && b.dataset.mode !== state.mode) send({ type: 'mode', mode: b.dataset.mode as Mode })
  })
  root.querySelector('.tools')!.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act]')?.dataset.act
    if (act === 'open') void invoke('open_main', { page: null })
    if (act === 'quit') void invoke('quit_app')
    if (act === 'copy' && state) {
      void invoke('copy_proxy_command', { port: state.port }).then(() => {
        copiedUntil = Date.now() + 1800
        render()
        setTimeout(render, 1900)
      })
    }
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') void invoke('hide_panel')
  })
  // 跟随系统深浅色变化重画曲线颜色
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawSpark)
}

async function main() {
  shell()
  bind()
  await listen<PanelState>('panel-state', (e) => {
    state = e.payload
    sample(e.payload)
    render()
  })
  await listen('panel-shown', () => send({ type: 'ready' }))
  await send({ type: 'ready' })
}

void main()
