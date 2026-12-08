use crate::models::SystemInfo;
use crate::pty::shells::{self, ShellProfile};
use crate::pty::PtyManager;

#[tauri::command(rename_all = "snake_case")]
pub fn system_get_info() -> Result<SystemInfo, String> {
    let os = std::env::consts::OS.to_string();
    let arch = std::env::consts::ARCH.to_string();
    let default_shell = PtyManager::default_shell();
    let home_dir = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| "/".to_string());

    Ok(SystemInfo {
        os: if os == "macos" || os == "darwin" {
            "macos".to_string()
        } else {
            os
        },
        default_shell,
        home_dir,
        arch: Some(arch),
        app_version: Some(env!("CARGO_PKG_VERSION").to_string()),
        os_build: os_build(),
        hostname: hostname(),
    })
}

/// The shells this machine actually has, for the profile picker.
///
/// Found rather than assumed: the Settings window used to offer a fixed list
/// per platform, which promised "PowerShell 7" on boxes without it and never
/// mentioned Git Bash or WSL. An empty list is a legitimate answer — the caller
/// still has "Default".
#[tauri::command(rename_all = "snake_case")]
pub fn system_list_shells() -> Result<Vec<ShellProfile>, String> {
    Ok(shells::list())
}

/// The Windows build number, as the registry records it (e.g. 19045). Also
/// what Copy Diagnostics names Windows by (src/diagnostics.rs `os_facts`).
#[cfg(windows)]
pub(crate) fn os_build() -> Option<u32> {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .ok()?;
    let build: String = key.get_value("CurrentBuildNumber").ok()?;
    build.trim().parse().ok()
}

#[cfg(not(windows))]
pub(crate) fn os_build() -> Option<u32> {
    None
}

/// This machine's name as programs print it in a `file://<host>/…` hyperlink:
/// `ls --hyperlink`, gcc and the rest ask gethostname(3), so this asks the
/// same. Std has no gethostname, and libc is already a dependency here.
/// None when it cannot be read, and then only an empty host and `localhost`
/// count as this machine. Copy Diagnostics masks it (src/diagnostics.rs
/// `mask_material`).
#[cfg(unix)]
pub(crate) fn hostname() -> Option<String> {
    let mut buf = [0u8; 256];
    // SAFETY: the buffer is valid for its whole length, and one byte is kept
    // back so the name is NUL-terminated even when it was truncated.
    let rc = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len() - 1) };
    if rc != 0 {
        return None;
    }
    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    let name = std::str::from_utf8(&buf[..end]).ok()?.trim();
    (!name.is_empty()).then(|| name.to_string())
}

/// Windows sets COMPUTERNAME for every process: the name MSYS and Cygwin
/// tools put in a `file://` hyperlink, compared without regard to case.
#[cfg(windows)]
pub(crate) fn hostname() -> Option<String> {
    let name = std::env::var("COMPUTERNAME").ok()?;
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_string())
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn hostname() -> Option<String> {
    None
}

#[cfg(all(test, unix))]
mod hostname_tests {
    use super::*;

    #[test]
    fn reports_the_name_gethostname_gives() {
        let name = hostname().expect("gethostname answers on every unix this builds for");
        assert!(!name.is_empty() && !name.contains('\0'), "implausible hostname {name:?}");
        let info = system_get_info().expect("system_get_info answers");
        assert_eq!(info.hostname.as_deref(), Some(name.as_str()));
        let json = serde_json::to_value(&info).expect("SystemInfo serialises");
        assert_eq!(json["hostname"], serde_json::Value::String(name), "sent to the frontend as `hostname`");
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn reports_the_windows_build_this_machine_runs() {
        let build = os_build().expect("CurrentBuildNumber is readable on every Windows install");
        // Windows 10 RTM was 10240; nothing older runs WebView2.
        assert!(build >= 10240, "implausible Windows build {build}");
    }
}

/// Re-register the native menu with the accelerators the user has bound.
///
/// The menu is built once at startup from `menu::spec`, so a shortcut rebound
/// in Settings changed what the key did while the menu went on printing the
/// old chord beside it — the same "the label and the handler disagree" bug
/// this app has already shipped twice, just in the other direction.
///
/// macOS only: it is the only platform where a native menu is installed (see
/// `main.rs`). Elsewhere the app draws its own menu from the same data the
/// keybindings come from, so there is nothing to synchronise.
#[tauri::command(rename_all = "snake_case")]
pub fn menu_set_accelerators(
    app: tauri::AppHandle,
    accelerators: std::collections::HashMap<String, Option<String>>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let menu = crate::menu::build_with(&app, &accelerators)
            .map_err(|e| format!("could not rebuild the menu: {e}"))?;
        app.set_menu(menu).map_err(|e| format!("could not install the menu: {e}"))?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, accelerators);
    }
    Ok(())
}
