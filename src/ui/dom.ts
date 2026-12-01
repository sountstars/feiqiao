// 界面小工具:转义、格式化、提示条、对话框

/** 订阅里的节点名、备注都是外部数据,拼进 HTML 前一律转义 */
export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

export function bytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const v = n / 1024 ** i
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`
}

export const speed = (n: number) => `${bytes(n)}/s`

export function ago(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 60) return '刚刚'
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`
  return `${Math.floor(s / 86400)} 天前`
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (x: number) => String(x).padStart(2, '0')
  return `${h ? `${h}:` : ''}${pad(m)}:${pad(sec)}`
}

export function date(tsSeconds: number): string {
  const d = new Date(tsSeconds * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 延迟的颜色档:绿 / 黄 / 红 / 灰(超时) */
export function delayClass(ms: number | undefined): string {
  if (ms === undefined) return ''
  if (ms < 0) return 'testing'
  if (ms === 0) return 'timeout'
  if (ms < 300) return 'good'
  if (ms < 800) return 'ok'
  return 'slow'
}

export function delayText(ms: number | undefined): string {
  if (ms === undefined) return ''
  if (ms < 0) return '···'
  if (ms === 0) return '超时'
  return `${ms} ms`
}

let toastTimer: ReturnType<typeof setTimeout> | null = null

export function toast(msg: string, kind: 'info' | 'error' = 'info') {
  let el = document.getElementById('toast')
  if (!el) {
    el = document.createElement('div')
    el.id = 'toast'
    el.setAttribute('role', 'status')
    document.body.append(el)
  }
  el.textContent = msg
  el.className = `show ${kind}`
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el!.classList.remove('show'), kind === 'error' ? 5000 : 2600)
}

/** 简单的确认框,返回用户是否点了确定 */
export function confirmDialog(title: string, body: string, okText = '确定', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog')
    dlg.className = 'dialog'
    dlg.innerHTML = `
      <form method="dialog">
        <h3>${esc(title)}</h3>
        <p class="muted">${esc(body)}</p>
        <div class="actions">
          <button value="cancel" class="btn">取消</button>
          <button value="ok" class="btn ${danger ? 'danger' : 'primary'}">${esc(okText)}</button>
        </div>
      </form>`
    document.body.append(dlg)
    dlg.addEventListener('close', () => {
      resolve(dlg.returnValue === 'ok')
      dlg.remove()
    })
    dlg.showModal()
  })
}
