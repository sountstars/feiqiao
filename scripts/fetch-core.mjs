// 下载 sing-box 内核和分流规则集,放到 Tauri 打包要用的位置。
// 用法:node scripts/fetch-core.mjs [目标三元组…]   不写目标时按本机
//   例:node scripts/fetch-core.mjs universal-apple-darwin
//       node scripts/fetch-core.mjs x86_64-pc-windows-msvc
// 用系统自带的 curl 下载(会自动走 http(s)_proxy 环境变量),tar / PowerShell 解压

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const VERSION = '1.14.6'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BIN_DIR = join(ROOT, 'src-tauri', 'binaries')
const RULES_DIR = join(ROOT, 'src-tauri', 'resources', 'rules')

/** Rust 目标三元组 → sing-box 发布包里的平台名 */
const PLATFORMS = {
  'aarch64-apple-darwin': 'darwin-arm64',
  'x86_64-apple-darwin': 'darwin-amd64',
  'x86_64-pc-windows-msvc': 'windows-amd64',
  'aarch64-pc-windows-msvc': 'windows-arm64',
  'x86_64-unknown-linux-gnu': 'linux-amd64',
  'aarch64-unknown-linux-gnu': 'linux-arm64',
}

const RULES = {
  'geosite-cn.srs': 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-cn.srs',
  'geoip-cn.srs': 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs',
}

function download(url, file) {
  console.log(`下载 ${url}`)
  execFileSync('curl', ['-fsSL', '--retry', '3', '-o', file, url], { stdio: 'inherit' })
  if (!statSync(file).size) throw new Error(`下载内容为空:${url}`)
}

function findFile(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) {
      const hit = findFile(p, name)
      if (hit) return hit
    } else if (entry.name === name) {
      return p
    }
  }
  return null
}

/** 下载并解压一个平台的内核,返回解压出来的可执行文件路径 */
function fetchCore(platform, work) {
  const windows = platform.startsWith('windows')
  const archive = `sing-box-${VERSION}-${platform}.${windows ? 'zip' : 'tar.gz'}`
  const file = join(work, archive)
  download(`https://github.com/SagerNet/sing-box/releases/download/v${VERSION}/${archive}`, file)
  const out = join(work, platform)
  mkdirSync(out, { recursive: true })
  if (windows && process.platform === 'win32') {
    // Windows 上 PATH 里的 tar 可能是 Git 带的 GNU tar,解不了 zip,用 PowerShell 解
    execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${file}' -DestinationPath '${out}' -Force`], { stdio: 'inherit' })
  } else {
    // macOS 自带的 bsdtar 能解 zip 和 tar.gz
    execFileSync('tar', ['-xf', file, '-C', out], { stdio: 'inherit' })
  }
  const bin = findFile(out, windows ? 'sing-box.exe' : 'sing-box')
  if (!bin) throw new Error(`压缩包里没找到内核:${archive}`)
  return bin
}

function hostTriple() {
  const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' })
  const m = out.match(/^host: (.+)$/m)
  if (!m) throw new Error('无法从 rustc 得到本机目标三元组')
  return m[1].trim()
}

function main() {
  const targets = process.argv.slice(2)
  if (!targets.length) targets.push(hostTriple())
  mkdirSync(BIN_DIR, { recursive: true })
  mkdirSync(RULES_DIR, { recursive: true })
  const work = mkdtempSync(join(tmpdir(), 'feiqiao-core-'))
  try {
    for (const target of targets) {
      if (target === 'universal-apple-darwin') {
        // 通用包:Tauri 会先分别编两个架构再合并,所以两个架构各要一份,再用 lipo 合成通用版
        const arm = fetchCore(PLATFORMS['aarch64-apple-darwin'], work)
        const intel = fetchCore(PLATFORMS['x86_64-apple-darwin'], work)
        const dest = join(BIN_DIR, 'sing-box-universal-apple-darwin')
        execFileSync('lipo', ['-create', arm, intel, '-output', dest], { stdio: 'inherit' })
        for (const [triple, bin] of [['aarch64-apple-darwin', arm], ['x86_64-apple-darwin', intel]]) {
          const single = join(BIN_DIR, `sing-box-${triple}`)
          if (existsSync(single)) rmSync(single)
          renameSync(bin, single)
          chmodSync(single, 0o755)
        }
        chmodSync(dest, 0o755)
        console.log(`✓ ${dest}(以及两个单架构版本)`)
        continue
      }
      const platform = PLATFORMS[target]
      if (!platform) throw new Error(`不支持的目标:${target}(支持:${Object.keys(PLATFORMS).join(', ')}, universal-apple-darwin)`)
      const bin = fetchCore(platform, work)
      const dest = join(BIN_DIR, `sing-box-${target}${target.includes('windows') ? '.exe' : ''}`)
      if (existsSync(dest)) rmSync(dest)
      renameSync(bin, dest)
      chmodSync(dest, 0o755)
      console.log(`✓ ${dest}`)
    }
    for (const [name, url] of Object.entries(RULES)) {
      download(url, join(RULES_DIR, name))
    }
    console.log(`✓ 规则集 → ${RULES_DIR}`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

main()
