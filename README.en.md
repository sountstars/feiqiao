<p align="center"><img src="docs/images/icon.png" width="120" alt="Feiqiao" /></p>

<h1 align="center">Feiqiao 飞桥</h1>

<p align="center">A simple desktop proxy client · macOS / Windows · powered by sing-box</p>

<p align="center"><a href="README.md">简体中文</a> | English</p>

<p align="center"><img src="docs/images/home.png" width="720" alt="Home" /></p>

## Features

- **One-click connect**: sets the system proxy automatically and restores it when you disconnect or quit (even after a crash, on next launch)
- **Subscriptions**: paste a link and the format is detected — Clash / Clash.Meta, sing-box, or share links (plain or base64)
- **Protocols**: Shadowsocks, VMess, VLESS (REALITY / Vision), Trojan, Hysteria2, TUIC, AnyTLS; WebSocket, gRPC, HTTP/2 and HTTPUpgrade transports
- **Three modes**: smart routing (China direct, everything else proxied), global, direct
- **Nodes**: automatic fastest-node selection or manual pick; latency test for all nodes
- **Subscription usage**: used / total traffic and expiry date
- **Dark mode**: follows the system, or pick light / dark
- **Menu bar panel**: click the bridge icon in the menu bar (system tray on Windows) for a frosted-glass panel — power ring, current node and latency, live speed graph, mode switch, copy terminal proxy command
- **Live speed and logs**

> Feiqiao is only a client. **It does not provide any servers or nodes** — bring your own subscription.

## Download

Get the installers from [Releases](../../releases): `Feiqiao_*_universal.dmg` for macOS 13+, `Feiqiao_*_x64-setup.exe` / `Feiqiao_*_arm64-setup.exe` for Windows 10 / 11.

The macOS build is not notarized: right-click the app → Open the first time, or run `xattr -dr com.apple.quarantine /Applications/Feiqiao.app`.

**iPhone**: Feiqiao is desktop-only for now. On iPhone you can import the same subscription into the free, open-source Hiddify — see the [iPhone guide](docs/iphone.en.md).

## Build from source

Requires Node.js 22+ and Rust 1.87+.

```bash
npm install
npm run fetch-core      # download the sing-box core and rule sets for this platform
npm run tauri dev
npm run tauri build
```

## Buy me a coffee

Feiqiao is free and open source, and will stay that way. There is no paid version and nothing is locked behind a tip.

If it helps you, you're welcome to buy the author a coffee ☕ via Alipay (scan with the Alipay app). Starring the repo, opening an issue or telling a friend helps just as much.

<img src="docs/images/donate-alipay.png" width="260" alt="Alipay QR code" />

## License

- Feiqiao's own code is [MIT](LICENSE) licensed.
- The proxy core, [sing-box](https://github.com/SagerNet/sing-box) (GPL-3.0), is shipped unmodified as a separate executable; its source is available in its repository.
- Rule sets come from [sing-geosite](https://github.com/SagerNet/sing-geosite) and [sing-geoip](https://github.com/SagerNet/sing-geoip).

## Disclaimer

This software is a network proxy client for learning and research. Please comply with the laws and regulations where you live.
