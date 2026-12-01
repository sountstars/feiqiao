//! 下载订阅。放在 Rust 端做:网页里直接请求会被跨域拦住,也拿不到流量信息的响应头

use std::io::Read;
use std::time::Duration;

use serde::Serialize;

/// 订阅内容最大 20MB,防止误填了一个大文件的地址
const MAX_BODY: u64 = 20 * 1024 * 1024;
/// 机场一般按 UA 决定返回什么格式;带 clash / meta 字样时大多返回完整的 Clash 配置
const USER_AGENT: &str = concat!("ClashMeta/1.19 Feiqiao/", env!("CARGO_PKG_VERSION"));

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fetched {
    pub body: String,
    /// subscription-userinfo 响应头:upload=…; download=…; total=…; expire=…
    pub userinfo: Option<String>,
    /// 机场在 content-disposition 里给的订阅名
    pub filename: Option<String>,
}

/// 从 content-disposition 里取文件名,优先 filename*=UTF-8''xxx
pub fn parse_filename(header: &str) -> Option<String> {
    let mut plain = None;
    for part in header.split(';').map(str::trim) {
        if let Some(v) = part.strip_prefix("filename*=") {
            let v = v.trim_matches('"');
            let encoded = v.split_once("''").map(|(_, rest)| rest).unwrap_or(v);
            if let Some(name) = percent_decode(encoded) {
                return Some(name).filter(|n| !n.is_empty());
            }
        } else if let Some(v) = part.strip_prefix("filename=") {
            plain = Some(v.trim_matches('"').to_string());
        }
    }
    plain.filter(|n| !n.is_empty())
}

fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// via_proxy:已连接时可以走自己的代理去更新(有的订阅地址直连打不开)
pub fn fetch(url: &str, via_proxy: Option<u16>) -> Result<Fetched, String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("订阅地址要以 http:// 或 https:// 开头".into());
    }
    let tls = native_tls::TlsConnector::new().map_err(|e| format!("初始化 TLS 失败:{e}"))?;
    let mut builder = ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(tls))
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .user_agent(USER_AGENT);
    if let Some(port) = via_proxy {
        let proxy = ureq::Proxy::new(format!("http://127.0.0.1:{port}")).map_err(|e| e.to_string())?;
        builder = builder.proxy(proxy);
    }
    let resp = builder.build().get(url).call().map_err(|e| match e {
        ureq::Error::Status(code, _) => format!("订阅服务器返回 {code}"),
        other => format!("下载失败:{other}"),
    })?;
    let userinfo = resp.header("subscription-userinfo").map(String::from);
    let filename = resp.header("content-disposition").and_then(parse_filename);
    let mut body = String::new();
    resp.into_reader()
        .take(MAX_BODY + 1)
        .read_to_string(&mut body)
        .map_err(|e| format!("读取订阅内容失败:{e}"))?;
    if body.len() as u64 > MAX_BODY {
        return Err("订阅内容过大".into());
    }
    Ok(Fetched { body, userinfo, filename })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filename_prefers_utf8_form() {
        assert_eq!(
            parse_filename("attachment; filename=\"sub.yaml\"; filename*=UTF-8''%E9%A3%9E%E6%A1%A5"),
            Some("飞桥".to_string())
        );
        assert_eq!(parse_filename("attachment; filename=\"my sub\""), Some("my sub".to_string()));
        assert_eq!(parse_filename("attachment"), None);
    }

    /// 本机起一个只回一次的 HTTP 服务,返回它的地址
    fn serve_once(response: &'static str) -> String {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 4096];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(response.as_bytes());
            }
        });
        format!("http://{addr}/sub")
    }

    #[test]
    fn reads_body_and_subscription_headers() {
        let url = serve_once(
            "HTTP/1.1 200 OK\r\nsubscription-userinfo: upload=1; download=2; total=3; expire=4\r\ncontent-disposition: attachment; filename*=UTF-8''%E6%B5%8B%E8%AF%95\r\ncontent-length: 11\r\nconnection: close\r\n\r\nproxies: []",
        );
        let got = fetch(&url, None).unwrap();
        assert_eq!(got.body, "proxies: []");
        assert_eq!(got.userinfo.as_deref(), Some("upload=1; download=2; total=3; expire=4"));
        assert_eq!(got.filename.as_deref(), Some("测试"));
    }

    #[test]
    fn reports_http_errors() {
        let url = serve_once("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
        assert_eq!(fetch(&url, None).err().as_deref(), Some("订阅服务器返回 403"));
    }

    #[test]
    fn rejects_non_http_urls() {
        assert!(fetch("file:///etc/passwd", None).is_err());
        assert!(fetch("vless://abc", None).is_err());
    }
}
