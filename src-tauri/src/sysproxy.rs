//! 系统代理:连上时把系统 HTTP / HTTPS / SOCKS 代理指向本机内核,断开时还原。
//! 只关掉「指向我们端口」的代理,不动用户自己配的其它代理

/// 这些地址不走代理
#[cfg(target_os = "macos")]
const BYPASS: [&str; 7] = ["localhost", "127.0.0.1", "::1", "*.local", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];
#[cfg(windows)]
const BYPASS: &str = "localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.2*;172.30.*;172.31.*;192.168.*;<local>";

#[cfg(target_os = "macos")]
mod imp {
    use super::BYPASS;
    use std::process::Command;

    fn networksetup(args: &[&str]) -> Result<String, String> {
        let out = Command::new("/usr/sbin/networksetup")
            .args(args)
            .output()
            .map_err(|e| format!("无法运行 networksetup:{e}"))?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    }

    /// 所有启用中的网络服务(Wi-Fi、以太网…);第一行是说明,带 * 的是停用的
    fn services() -> Result<Vec<String>, String> {
        let out = networksetup(&["-listallnetworkservices"])?;
        Ok(parse_services(&out))
    }

    pub(super) fn parse_services(out: &str) -> Vec<String> {
        out.lines()
            .skip(1)
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with('*'))
            .map(String::from)
            .collect()
    }

    /// `-getwebproxy` 的输出里是否是「开着、指向本机这个端口」
    pub(super) fn points_to(out: &str, port: u16) -> bool {
        let field = |key: &str| {
            out.lines()
                .find_map(|l| l.strip_prefix(key).map(|v| v.trim().to_string()))
                .unwrap_or_default()
        };
        field("Enabled:") == "Yes" && field("Server:") == "127.0.0.1" && field("Port:") == port.to_string()
    }

    pub fn enable(port: u16) -> Result<(), String> {
        let port = port.to_string();
        let list = services()?;
        if list.is_empty() {
            return Err("没有可用的网络服务".into());
        }
        for svc in &list {
            let svc = svc.as_str();
            networksetup(&["-setwebproxy", svc, "127.0.0.1", &port])?;
            networksetup(&["-setsecurewebproxy", svc, "127.0.0.1", &port])?;
            networksetup(&["-setsocksfirewallproxy", svc, "127.0.0.1", &port])?;
            let mut args = vec!["-setproxybypassdomains", svc];
            args.extend(BYPASS);
            networksetup(&args)?;
        }
        Ok(())
    }

    pub fn disable(port: u16) -> Result<(), String> {
        for svc in services()? {
            let svc = svc.as_str();
            for (get, set) in [
                ("-getwebproxy", "-setwebproxystate"),
                ("-getsecurewebproxy", "-setsecurewebproxystate"),
                ("-getsocksfirewallproxy", "-setsocksfirewallproxystate"),
            ] {
                if points_to(&networksetup(&[get, svc])?, port) {
                    networksetup(&[set, svc, "off"])?;
                }
            }
        }
        Ok(())
    }
}

#[cfg(windows)]
mod imp {
    use super::BYPASS;
    use windows::Win32::Networking::WinInet::{InternetSetOptionW, INTERNET_OPTION_REFRESH, INTERNET_OPTION_SETTINGS_CHANGED};
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Internet Settings";

    fn key() -> Result<RegKey, String> {
        RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey_with_flags(KEY, KEY_READ | KEY_WRITE)
            .map_err(|e| format!("打开代理设置失败:{e}"))
    }

    /// 改完注册表要通知系统,浏览器等程序才会立刻生效
    fn notify() {
        unsafe {
            let _ = InternetSetOptionW(None, INTERNET_OPTION_SETTINGS_CHANGED, None, 0);
            let _ = InternetSetOptionW(None, INTERNET_OPTION_REFRESH, None, 0);
        }
    }

    pub fn enable(port: u16) -> Result<(), String> {
        let k = key()?;
        let err = |e: std::io::Error| format!("写入代理设置失败:{e}");
        k.set_value("ProxyServer", &format!("127.0.0.1:{port}")).map_err(err)?;
        k.set_value("ProxyOverride", &BYPASS).map_err(err)?;
        k.set_value("ProxyEnable", &1u32).map_err(err)?;
        notify();
        Ok(())
    }

    pub fn disable(port: u16) -> Result<(), String> {
        let k = key()?;
        let server: String = k.get_value("ProxyServer").unwrap_or_default();
        if server == format!("127.0.0.1:{port}") {
            k.set_value("ProxyEnable", &0u32).map_err(|e| format!("写入代理设置失败:{e}"))?;
            notify();
        }
        Ok(())
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod imp {
    pub fn enable(_port: u16) -> Result<(), String> {
        Err("当前系统暂不支持自动设置系统代理".into())
    }
    pub fn disable(_port: u16) -> Result<(), String> {
        Ok(())
    }
}

pub use imp::{disable, enable};

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::imp::*;

    #[test]
    fn lists_only_enabled_services() {
        let out = "An asterisk (*) denotes that a network service is disabled.\nWi-Fi\n*Thunderbolt Bridge\nUSB 10/100/1000 LAN\n";
        assert_eq!(parse_services(out), vec!["Wi-Fi", "USB 10/100/1000 LAN"]);
    }

    #[test]
    fn recognises_our_proxy_only() {
        let ours = "Enabled: Yes\nServer: 127.0.0.1\nPort: 17890\nAuthenticated Proxy Enabled: 0\n";
        assert!(points_to(ours, 17890));
        assert!(!points_to(ours, 7890));
        assert!(!points_to("Enabled: No\nServer: 127.0.0.1\nPort: 17890\n", 17890));
        assert!(!points_to("Enabled: Yes\nServer: 10.0.0.2\nPort: 17890\n", 17890));
    }
}
