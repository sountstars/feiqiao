// 主窗口推给菜单栏面板的状态快照,两边共用这个类型

import type { Mode } from '../core/config'
import type { Status, Theme } from '../state'

export interface PanelState {
  status: Status
  /** 当前节点(自动选择时带上自动选中的节点) */
  node: string
  /** 当前节点延迟,毫秒;没测过为 null */
  delay: number | null
  mode: Mode
  up: number
  down: number
  total: number
  connectedAt: number
  profile: string | null
  port: number
  theme: Theme
}

export type PanelAction = { type: 'toggle' } | { type: 'mode'; mode: Mode } | { type: 'ready' }
