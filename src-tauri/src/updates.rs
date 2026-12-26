/// Canonical GitHub Releases page for Triage.
pub const RELEASES_URL: &str = "https://github.com/marjhonie-siasol/Triage/releases";

const RELEASES_URL_TRAILING_SLASH: &str = "https://github.com/marjhonie-siasol/Triage/releases/";
const RELEASES_TAG_PREFIX: &str = "https://github.com/marjhonie-siasol/Triage/releases/tag/";
const MAX_RELEASE_TAG_LEN: usize = 64;

/// Validates and normalizes a Triage GitHub Releases URL against a strict allowlist.
///
/// Allowed inputs:
/// - `None` or whitespace-only -> returns `RELEASES_URL`.
/// - Exact `RELEASES_URL` (or with a single trailing `/`) -> normalized to `RELEASES_URL`.
/// - Exact `RELEASES_URL/tag/<tag>` where `<tag>` is 1..=64 ASCII `[A-Za-z0-9._-]`
///   characters, is not `"."`, and does not contain `".."`.
///
/// All other inputs (non-HTTPS schemes, foreign hosts/repos, query strings, fragments,
/// path traversal, percent-encoding, whitespace/control chars, shell metacharacters)
/// are rejected.
pub fn validate_releases_url(url: Option<&str>) -> Result<String, String> {
    let Some(raw) = url else {
        return Ok(RELEASES_URL.to_string());
    };

    if raw.trim().is_empty() {
        return Ok(RELEASES_URL.to_string());
    }

    if raw == RELEASES_URL || raw == RELEASES_URL_TRAILING_SLASH {
        return Ok(RELEASES_URL.to_string());
    }

    if let Some(tag) = raw.strip_prefix(RELEASES_TAG_PREFIX) {
        if is_valid_release_tag(tag) {
            return Ok(format!("{RELEASES_TAG_PREFIX}{tag}"));
        }
        return Err("Invalid release tag in Triage releases URL.".to_string());
    }

    Err("URL is not an allowed Triage GitHub Releases URL.".to_string())
}

fn is_valid_release_tag(tag: &str) -> bool {
    if tag.is_empty() || tag.len() > MAX_RELEASE_TAG_LEN {
        return false;
    }
    if tag == "." || tag.contains("..") {
        return false;
    }
    tag.bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

#[cfg(windows)]
fn open_url_in_default_browser(url: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let open_wide: Vec<u16> = OsStr::new("open")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let url_wide: Vec<u16> = OsStr::new(url)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    // SAFETY: `open_wide` and `url_wide` are NUL-terminated UTF-16 buffers that remain
    // alive across the `ShellExecuteW` call, and `url` has passed strict allowlist
    // validation (pure printable ASCII HTTPS URL with no NULs or shell metacharacters).
    let ret = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            open_wide.as_ptr(),
            url_wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };

    let code = ret as isize;
    if code > 32 {
        Ok(())
    } else {
        Err(format!(
            "Failed to open Triage releases page in default browser (ShellExecuteW code {code})."
        ))
    }
}

#[cfg(not(windows))]
fn open_url_in_default_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(not(target_os = "macos"))]
    let program = "xdg-open";

    std::process::Command::new(program)
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|err| format!("Failed to open Triage releases page via {program}: {err}"))
}

/// Opens the validated Triage GitHub Releases page (or a specific release tag page)
/// in the system default web browser.
#[tauri::command]
pub fn open_releases_page(url: Option<String>) -> Result<(), String> {
    let validated = validate_releases_url(url.as_deref())?;
    open_url_in_default_browser(&validated)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn none_and_whitespace_default_to_releases_url() {
        assert_eq!(validate_releases_url(None).unwrap(), RELEASES_URL);
        assert_eq!(validate_releases_url(Some("")).unwrap(), RELEASES_URL);
        assert_eq!(validate_releases_url(Some("   \t\r\n  ")).unwrap(), RELEASES_URL);
    }

    #[test]
    fn exact_root_and_single_trailing_slash_are_normalized() {
        assert_eq!(
            validate_releases_url(Some(RELEASES_URL)).unwrap(),
            RELEASES_URL
        );
        assert_eq!(
            validate_releases_url(Some("https://github.com/marjhonie-siasol/Triage/releases/"))
                .unwrap(),
            RELEASES_URL
        );
    }

    #[test]
    fn valid_release_tag_urls_are_accepted() {
        let valid_cases = [
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.1.0",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0-beta.1",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/release_1.0.0-rc.2",
        ];
        for url in valid_cases {
            assert_eq!(
                validate_releases_url(Some(url)).unwrap(),
                url,
                "expected valid URL to pass: {url}"
            );
        }

        let max_len_tag = "v".to_string() + &"1".repeat(MAX_RELEASE_TAG_LEN - 1);
        let max_len_url = format!("{RELEASES_TAG_PREFIX}{max_len_tag}");
        assert_eq!(
            validate_releases_url(Some(&max_len_url)).unwrap(),
            max_len_url
        );
    }

    #[test]
    fn rejects_non_https_and_dangerous_schemes() {
        let cases = [
            "http://github.com/marjhonie-siasol/Triage/releases",
            "http://github.com/marjhonie-siasol/Triage/releases/tag/v0.1.0",
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
            "data:text/html,<script>alert(1)</script>",
            "cmd://calc",
        ];
        for url in cases {
            assert!(
                validate_releases_url(Some(url)).is_err(),
                "expected scheme attack to be rejected: {url}"
            );
        }
    }

    #[test]
    fn rejects_foreign_domains_and_repositories() {
        let cases = [
            "https://evil.example/marjhonie-siasol/Triage/releases",
            "https://github.com/other/Triage/releases",
            "https://github.com/marjhonie-siasol/OtherRepo/releases",
            "https://github.com/marjhonie-siasol/Triage/releases.evil.example",
            "https://github.com@evil.example/marjhonie-siasol/Triage/releases",
            "https://github.com/marjhonie-siasol/Triage/releases/latest",
            "https://github.com/marjhonie-siasol/Triage/releases//",
        ];
        for url in cases {
            assert!(
                validate_releases_url(Some(url)).is_err(),
                "expected foreign/unallowed URL to be rejected: {url}"
            );
        }
    }

    #[test]
    fn rejects_path_traversal_and_invalid_tag_segments() {
        let overlong_tag = format!("{RELEASES_TAG_PREFIX}{}", "a".repeat(MAX_RELEASE_TAG_LEN + 1));
        let cases = [
            "https://github.com/marjhonie-siasol/Triage/releases/tag/",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/.",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/..",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/...",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0..v0.3.0",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0/../foo",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/a/b",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0/",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0\\evil",
            overlong_tag.as_str(),
        ];
        for url in cases {
            assert!(
                validate_releases_url(Some(url)).is_err(),
                "expected invalid/traversal tag URL to be rejected: {url}"
            );
        }
    }

    #[test]
    fn rejects_query_fragment_whitespace_control_and_shell_metacharacters() {
        let cases = [
            "https://github.com/marjhonie-siasol/Triage/releases?x=1",
            "https://github.com/marjhonie-siasol/Triage/releases#frag",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0?foo=bar",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0#frag",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0&calc",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0|calc",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0;calc",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0%20",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0%2F..",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0\n",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0\0",
            " https://github.com/marjhonie-siasol/Triage/releases",
            "https://github.com/marjhonie-siasol/Triage/releases ",
            "   \0   ",
            "https://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0\u{200B}",
        ];
        for url in cases {
            assert!(
                validate_releases_url(Some(url)).is_err(),
                "expected unsafe/spoofed URL to be rejected: {url:?}"
            );
        }
    }

    #[test]
    fn tauri_configs_have_expected_beta_and_dev_window_titles() {
        let canonical_version = include_str!("../../VERSION").trim();
        assert!(
            !canonical_version.is_empty(),
            "VERSION file should not be empty"
        );

        let pkg_json: serde_json::Value =
            serde_json::from_str(include_str!("../../package.json"))
                .expect("package.json should parse as valid JSON");
        assert_eq!(pkg_json["version"], canonical_version);

        let prod_conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json"))
                .expect("tauri.conf.json should parse as valid JSON");
        assert_eq!(prod_conf["productName"], "Triage");
        assert_eq!(prod_conf["identifier"], "com.triage.desktop");
        assert_eq!(env!("CARGO_PKG_VERSION"), canonical_version);
        assert_eq!(prod_conf["version"], canonical_version);

        let prod_main = prod_conf["app"]["windows"]
            .as_array()
            .expect("tauri.conf.json app.windows should be an array")
            .iter()
            .find(|w| w["label"] == "main")
            .expect("tauri.conf.json should define main window");
        assert_eq!(prod_main["title"], "Triage (Beta)");

        let dev_conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.dev.conf.json"))
                .expect("tauri.dev.conf.json should parse as valid JSON");
        let dev_main = dev_conf["app"]["windows"]
            .as_array()
            .expect("tauri.dev.conf.json app.windows should be an array")
            .iter()
            .find(|w| w["label"] == "main")
            .expect("tauri.dev.conf.json should define main window");
        assert_eq!(dev_main["title"], "Triage (Dev)");
    }
}
