<p align="center"><img src="docs/images/icon.png" width="120" alt="飞桥" /></p>

<h1 align="center">飞桥 Feiqiao</h1>

<p align="center">简洁好用的桌面代理客户端 · macOS / Windows · 基于 sing-box 内核</p>

<p align="center">简体中文 | <a href="README.en.md">English</a></p>

<p align="center"><img src="docs/images/home.png" width="720" alt="首页" /></p>

## 功能

- **一键连接**:点中间的大按钮就连上,自动设置系统代理;断开或退出时自动还原,异常退出下次打开也会还原
- **导入订阅**:粘贴订阅链接自动识别格式 —— Clash / Clash.Meta 配置、sing-box 配置、分享链接(明文或 base64)
- **支持的协议**:Shadowsocks、VMess、VLESS(含 REALITY / Vision)、Trojan、Hysteria2、TUIC、AnyTLS;传输层支持 WebSocket、gRPC、HTTP/2、HTTPUpgrade
- **三种模式**:智能分流(国内直连、国外走代理)、全局代理、直连,随时切换
- **节点**:自动选择最快节点,也可以手动选;一键测速,延迟按颜色区分
- **订阅信息**:显示已用流量、总流量和到期时间;已连接时更新订阅会走代理
- **深色模式**:跟随系统,也可以手动选浅色 / 深色
- **菜单栏面板**:点菜单栏(Windows 是任务栏右下角)的小桥图标,弹出一块毛玻璃面板 —— 能量环开关、当前节点和延迟、实时网速曲线、模式切换、一键复制终端代理命令;关掉主窗口也不断线
- **实时网速和日志**:上传下载速度、本次流量、内核日志

<p align="center"><img src="docs/images/panel.png" width="560" alt="菜单栏面板" /></p>

| 节点 | 订阅 | 深色模式 |
|---|---|---|
| <img src="docs/images/nodes.png" alt="节点" /> | <img src="docs/images/subs.png" alt="订阅" /> | <img src="docs/images/home-dark.png" alt="深色模式" /> |

> 飞桥只是客户端,**本身不提供任何节点或服务**,需要自备订阅链接或服务器。

## 下载安装

到 [Releases](../../releases) 下载:

| 系统 | 文件 |
|---|---|
| macOS 13 及以上(Apple 芯片和 Intel 通用) | `Feiqiao_*_universal.dmg` |
| Windows 10 / 11 | `Feiqiao_*_x64-setup.exe` |
| Windows on ARM(骁龙笔记本) | `Feiqiao_*_arm64-setup.exe` |

**macOS 首次打开**:安装包没有苹果签名,第一次打开会提示「无法验证开发者」。在「访达 → 应用程序」里**右键飞桥 → 打开**,再点一次「打开」即可;或者在终端运行 `xattr -dr com.apple.quarantine /Applications/Feiqiao.app`。

**Windows 首次打开**:如果出现「Windows 已保护你的电脑」,点「更多信息 → 仍要运行」。

**iPhone**:飞桥目前是电脑版,iPhone 上可以用免费开源的 Hiddify 导入同一个订阅,见 [iPhone 使用教程](docs/iphone.md)。

## 使用

1. 打开「订阅」→「导入订阅」,粘贴机场给的订阅链接(或者直接粘贴 `vless://`、`hysteria2://` 之类的节点链接)。
2. 回到「首页」,点中间的按钮连接。
3. 默认是「智能分流」:国内网站直连,国外网站走代理。

本机代理地址是 `127.0.0.1:17890`(HTTP 和 SOCKS5 共用),需要手动配置代理的程序可以填这个。端口可以在「设置」里改。

## 从源码构建

需要 Node.js 22+、Rust 1.87+。

```bash
npm install
npm run fetch-core          # 下载 sing-box 内核和分流规则集(按本机平台)
npm run tauri dev           # 开发运行
npm run tauri build         # 打包
```

打 macOS 通用包:`node scripts/fetch-core.mjs universal-apple-darwin && npm run tauri build -- --target universal-apple-darwin`。

## 项目结构

```
src/
  core/        订阅解析(分享链接、Clash、sing-box)、配置生成、内核控制接口
  ui/          页面
  controller.ts  连接、导入、测速等动作
src-tauri/src/
  core.rs      内核进程:校验配置、启动、日志、停止
  sysproxy.rs  系统代理(macOS networksetup / Windows 注册表)
  fetch.rs     下载订阅(读取流量信息响应头)
scripts/fetch-core.mjs  下载内核和规则集
```

## 请作者喝杯咖啡

飞桥免费、开源,以后也一直是,没有付费版,也没有「打赏解锁」的功能。

如果它帮到了你,愿意的话可以用支付宝扫码请作者喝杯咖啡 ☕,多少都是心意。不方便也完全没关系:点个 ⭐ Star、提个 Issue、或者推荐给需要的朋友,一样很开心。

<img src="docs/images/donate-alipay.png" width="260" alt="支付宝收款码" />

## 致谢与许可证

- 飞桥自身代码使用 [MIT](LICENSE) 许可证。
- 代理内核是 [sing-box](https://github.com/SagerNet/sing-box)(GPL-3.0),以独立程序的形式随安装包分发,未做修改,源码见其仓库。
- 分流规则集来自 [sing-geosite](https://github.com/SagerNet/sing-geosite) 和 [sing-geoip](https://github.com/SagerNet/sing-geoip)。

## 免责声明

本软件仅为网络代理客户端,仅供学习与研究网络技术使用。请遵守所在地法律法规及所在单位的网络管理规定。
