// 内核控制接口(Clash 兼容 API):切节点、测速、切模式、看实时流量

import type { Mode } from './config'

export interface GroupInfo {
  type: string
  now?: string
  all?: string[]
  history?: { delay: number }[]
}

export class CoreApi {
  constructor(
    private port: number,
    private secret: string,
  ) {}

  private url(path: string) {
    return `http://127.0.0.1:${this.port}${path}`
  }

  private async req(path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(this.url(path), {
        ...init,
        signal: init.signal ?? ctrl.signal,
        headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      })
      if (!res.ok && res.status !== 204) throw new Error(`内核接口返回 ${res.status}`)
      return res
    } finally {
      clearTimeout(timer)
    }
  }

  async ready(): Promise<boolean> {
    try {
      await this.req('/version', {}, 1500)
      return true
    } catch {
      return false
    }
  }

  /** 等内核接口起来,最多 timeoutMs */
  async waitReady(timeoutMs = 8000): Promise<boolean> {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      if (await this.ready()) return true
      await new Promise((r) => setTimeout(r, 200))
    }
    return false
  }

  async proxies(): Promise<Record<string, GroupInfo>> {
    const res = await this.req('/proxies')
    return ((await res.json()) as { proxies: Record<string, GroupInfo> }).proxies ?? {}
  }

  async select(group: string, name: string) {
    await this.req(`/proxies/${encodeURIComponent(group)}`, { method: 'PUT', body: JSON.stringify({ name }) })
  }

  /** 测一个节点的延迟(毫秒);超时或失败返回 0 */
  async delay(name: string, url: string, timeoutMs = 5000): Promise<number> {
    try {
      const q = `timeout=${timeoutMs}&url=${encodeURIComponent(url)}`
      const res = await this.req(`/proxies/${encodeURIComponent(name)}/delay?${q}`, {}, timeoutMs + 2000)
      const data = (await res.json()) as { delay?: number }
      return data.delay && data.delay > 0 ? data.delay : 0
    } catch {
      return 0
    }
  }

  async setMode(mode: Mode) {
    await this.req('/configs', { method: 'PATCH', body: JSON.stringify({ mode }) })
  }

  /** 关掉已有连接:换节点后让正在用的网页立刻走新节点 */
  async closeConnections() {
    await this.req('/connections', { method: 'DELETE' }).catch(() => undefined)
  }

  /** 持续接收每秒的上下行速度,直到 signal 取消 */
  async traffic(onData: (up: number, down: number) => void, signal: AbortSignal) {
    const res = await fetch(this.url('/traffic'), { headers: { Authorization: `Bearer ${this.secret}` }, signal })
    const reader = res.body?.getReader()
    if (!reader) return
    const decoder = new TextDecoder()
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buf += decoder.decode(value, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        try {
          const d = JSON.parse(line) as { up?: number; down?: number }
          onData(d.up ?? 0, d.down ?? 0)
        } catch {
          // 半行或格式不对的数据直接丢掉
        }
      }
    }
  }
}
