//! In-app updates (B7): what this build of NexTerm may do about them, decided
//! once at start and kept in managed state ([`Updates`]).
//!
//! The work itself — asking the endpoint, downloading, checking the
//! signature, running the platform's installer — is tauri-plugin-updater's,
//! called from Rust only: the webview is granted none of the plugin's
//! commands (capabilities/default.json) and its CSP names no remote origin.
//! This module decides three things before any of that may happen.
//!
//! **How NexTerm was installed** ([`InstallKind`], from a [`Probe`]). Tauri's
//! bundler patches the bundle type into the executable it puts in a .deb, an
//! .rpm, an AppImage, an MSI or an NSIS installer, and
//! `tauri::utils::platform::bundle_type` reads it back (tauri-utils 2.9.3,
//! platform.rs:353). Three things are not taken from it alone:
//!
//! - A `NexTerm.portable` file next to the executable ([`PORTABLE_MARKER`])
//!   means the portable zip, whatever the bundle type says. The zip carries
//!   the executable the bundler built for the installers, and a portable copy
//!   that took itself for an NSIS install would run the installer and leave a
//!   second, installed NexTerm beside itself.
//! - On macOS an executable nobody patched reads as `App` (platform.rs:362),
//!   `cargo run` and `tauri dev` included. The plugin replaces the folder two
//!   levels above an executable in `Contents/MacOS`, and otherwise the folder
//!   the executable is in (tauri-plugin-updater 2.12.0,
//!   `extract_path_from_executable`, updater.rs:1430) — for a binary run from
//!   `target/debug`, that folder. So `App` counts only for an executable that
//!   really is `<name>.app/Contents/MacOS/<exe>`.
//! - The plugin updates an AppImage by rewriting the file `APPIMAGE` names,
//!   or the running executable when it is unset (lib.rs:115, updater.rs:1053).
//!   So `AppImage` counts only when NexTerm was started as one.
//!
//! Anything else — no bundle type (a build from source), or one of the above
//! not holding — is [`InstallKind::Unknown`], which, like .deb, .rpm and the
//! portable zip, is only ever told that an update exists (human decision Q7).
//!
//! **Which entry of latest.json is this build's** ([`target_key`]). The
//! release publishes one latest.json for every platform. Left to itself the
//! plugin takes `{os}-{arch}-{installer}` and falls back to `{os}-{arch}`
//! (updater.rs:608-637), so an MSI install would be handed the NSIS installer
//! whenever the MSI's entry were missing. Given a target, it looks up that
//! key and nothing else (updater.rs:614), so the target is always set: the
//! installer's own key for the kinds updated in the app, and `{os}-{arch}` for
//! the others, which only compare versions.
//!
//! **Whether this build can check what it downloads** ([`pubkey_configured`]).
//! Until the release key is made, tauri.conf.json's `plugins.updater.pubkey`
//! is empty. The plugin does not mind: its configuration takes any string
//! (config.rs:169), and the key is first read after a download, to check the
//! signature (updater.rs:743, 1538). So an empty key would not stop a check
//! or a download; it is stopped here. A build without a key the plugin can
//! decode, or without an endpoint, is not configured: the plugin is not even
//! registered ([`Updates::plugin`]), and [`Updates::checking`] and
//! [`Updates::installing`] refuse without running what they were given.

use std::path::Path;

use base64::Engine;
use serde::Serialize;
use tauri::plugin::TauriPlugin;
use tauri::utils::config::BundleType;
use tauri::Runtime;

/// The file that marks a portable copy, next to the executable. The portable
/// zip's packaging writes it (.github/workflows/build.yml, from plan step P7 on).
pub const PORTABLE_MARKER: &str = "NexTerm.portable";

/// How this copy of NexTerm was installed, as far as updating it goes.
///
/// Serialised in lower case (`"app"`, `"appimage"`, …) for the page.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum InstallKind {
    /// macOS: NexTerm.app, from the .dmg. Updated in the app.
    App,
    /// Windows: installed by the NSIS installer (`…-setup.exe`). Updated in the app.
    Nsis,
    /// Windows: installed by the MSI. Updated in the app.
    Msi,
    /// Linux: the AppImage. Updated in the app.
    AppImage,
    /// Linux: the .deb. Only told about updates (Q7).
    Deb,
    /// Linux: the .rpm. Only told about updates (Q7).
    Rpm,
    /// Windows: the portable zip ([`PORTABLE_MARKER`]). Only told about updates.
    Portable,
    /// A build from source, or anything not recognised above. Only told about updates.
    Unknown,
}

impl InstallKind {
    /// The installer's name in latest.json's key, for the kinds NexTerm
    /// updates itself — the plugin's own names (`Installer::name`,
    /// updater.rs:59). `None` for the kinds that are only told.
    fn installer(self) -> Option<&'static str> {
        match self {
            InstallKind::App => Some("app"),
            InstallKind::Nsis => Some("nsis"),
            InstallKind::Msi => Some("msi"),
            InstallKind::AppImage => Some("appimage"),
            InstallKind::Deb | InstallKind::Rpm | InstallKind::Portable | InstallKind::Unknown => None,
        }
    }

    /// Whether NexTerm downloads and installs an update itself for this kind.
    pub fn in_app(self) -> bool {
        self.installer().is_some()
    }

    /// The only OS this kind exists on; `None` for the ones that can be anywhere.
    fn os(self) -> Option<&'static str> {
        match self {
            InstallKind::App => Some("macos"),
            InstallKind::Nsis | InstallKind::Msi => Some("windows"),
            InstallKind::AppImage | InstallKind::Deb | InstallKind::Rpm => Some("linux"),
            InstallKind::Portable | InstallKind::Unknown => None,
        }
    }
}

/// What [`install_kind`] decides from: read once by [`Probe::current`], made
/// by hand in the tests.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Probe {
    /// What `tauri::utils::platform::bundle_type` says.
    pub bundle: Option<BundleType>,
    /// Whether [`PORTABLE_MARKER`] is next to the executable.
    pub portable_marker: bool,
    /// Whether the executable is `<name>.app/Contents/MacOS/<exe>` ([`inside_app_bundle`]).
    pub inside_app_bundle: bool,
    /// Whether NexTerm was started as an AppImage (`APPIMAGE` is set).
    pub appimage: bool,
}

impl Probe {
    /// This process's facts. Never fails: what cannot be read counts as not there.
    pub fn current() -> Probe {
        // The executable the process started as, kept by Tauri at start
        // (what the plugin itself replaces), not re-read through a link.
        let exe = tauri::utils::platform::current_exe().ok();
        Probe {
            bundle: tauri::utils::platform::bundle_type(),
            portable_marker: exe.as_deref().is_some_and(has_portable_marker),
            inside_app_bundle: exe.as_deref().is_some_and(inside_app_bundle),
            appimage: std::env::var_os("APPIMAGE").is_some_and(|v| !v.is_empty()),
        }
    }
}

/// Whether [`PORTABLE_MARKER`] is next to `exe`. Anything by that name counts,
/// a folder or a link included: taking an install for portable costs an
/// automatic install, the other way round costs a second copy.
fn has_portable_marker(exe: &Path) -> bool {
    exe.parent()
        .is_some_and(|dir| dir.join(PORTABLE_MARKER).symlink_metadata().is_ok())
}

/// Whether `exe` is `<name>.app/Contents/MacOS/<exe>`, by its path alone.
pub fn inside_app_bundle(exe: &Path) -> bool {
    let named = |p: &Path, name: &str| p.file_name().is_some_and(|n| n == name);
    let Some(macos) = exe.parent() else { return false };
    let Some(contents) = macos.parent() else { return false };
    let Some(app) = contents.parent() else { return false };
    exe.file_name().is_some()
        && named(macos, "MacOS")
        && named(contents, "Contents")
        && app.extension().is_some_and(|e| e == "app")
        && app.file_stem().is_some_and(|s| !s.is_empty())
}

/// How this copy was installed, from what [`Probe`] found. See the module's
/// documentation for why each rule is there.
pub fn install_kind(probe: &Probe) -> InstallKind {
    if probe.portable_marker {
        return InstallKind::Portable;
    }
    // No `_` arm: a bundle type Tauri adds must be decided here, not let through.
    match &probe.bundle {
        None => InstallKind::Unknown,
        Some(BundleType::Nsis) => InstallKind::Nsis,
        Some(BundleType::Msi) => InstallKind::Msi,
        Some(BundleType::Deb) => InstallKind::Deb,
        Some(BundleType::Rpm) => InstallKind::Rpm,
        Some(BundleType::AppImage) if probe.appimage => InstallKind::AppImage,
        Some(BundleType::AppImage) => InstallKind::Unknown,
        // The bundler never patches `Dmg` in: the .dmg carries the .app, and
        // `bundle_type` says `App` for it (updater.rs:1515).
        Some(BundleType::App | BundleType::Dmg) if probe.inside_app_bundle => InstallKind::App,
        Some(BundleType::App | BundleType::Dmg) => InstallKind::Unknown,
    }
}

/// latest.json's `{os}-{arch}` for a platform NexTerm publishes a release
/// for — build.yml's release job: macOS on Apple silicon, Windows and Linux
/// on x86-64. `os` and `arch` as `std::env::consts` spells them; the plugin
/// writes macOS as `darwin` (updater.rs:1401).
fn release_platform(os: &str, arch: &str) -> Option<&'static str> {
    match (os, arch) {
        ("macos", "aarch64") => Some("darwin-aarch64"),
        ("windows", "x86_64") => Some("windows-x86_64"),
        ("linux", "x86_64") => Some("linux-x86_64"),
        _ => None,
    }
}

/// The key of this build's entry in latest.json: `{os}-{arch}-{installer}`
/// for a kind NexTerm updates itself (`darwin-aarch64-app`,
/// `windows-x86_64-nsis`, `windows-x86_64-msi`, `linux-x86_64-appimage`),
/// `{os}-{arch}` for a kind that is only told. `None` where NexTerm publishes
/// nothing — another architecture, or a kind that does not exist on `os`.
pub fn target_key(kind: InstallKind, os: &str, arch: &str) -> Option<String> {
    let platform = release_platform(os, arch)?;
    if kind.os().is_some_and(|only| only != os) {
        return None;
    }
    Some(match kind.installer() {
        Some(installer) => format!("{platform}-{installer}"),
        None => platform.to_string(),
    })
}

/// Whether `pubkey` is a key the plugin can check a signature with: decoded
/// exactly as the plugin decodes it — base64 (`base64_to_string`,
/// updater.rs:1606), then a minisign public key (`PublicKey::decode`,
/// updater.rs:1539). The empty key the repository ships, and any placeholder
/// or file path put there instead of a key, are not.
pub fn pubkey_configured(pubkey: &str) -> bool {
    let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(pubkey) else {
        return false;
    };
    let Ok(text) = std::str::from_utf8(&decoded) else {
        return false;
    };
    minisign_verify::PublicKey::decode(text).is_ok()
}

/// Why [`Updates`] refused, before anything was asked or run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// No key the plugin can check a signature with, or no endpoint, in this build.
    NotConfigured,
    /// NexTerm publishes no update for this OS, architecture and install kind.
    UnsupportedPlatform,
    /// Installed in a way NexTerm does not update itself (.deb, .rpm, portable, unknown).
    ManualInstall,
}

impl Refusal {
    /// The error code the page is given.
    pub fn code(self) -> &'static str {
        match self {
            Refusal::NotConfigured => "not-configured",
            Refusal::UnsupportedPlatform => "unsupported-platform",
            Refusal::ManualInstall => "manual-install",
        }
    }
}

/// What this build may do about updates, for the page.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Facts {
    /// How this copy was installed.
    pub kind: InstallKind,
    /// Whether this build carries a key the plugin can decode and an
    /// endpoint to ask. Without both nothing is ever asked or downloaded.
    pub configured: bool,
    /// This build's key in latest.json ([`target_key`]).
    pub target: Option<String>,
}

/// The updater's managed state.
pub struct Updates {
    facts: Facts,
}

impl Updates {
    /// From tauri.conf.json's `plugins.updater` (`None` when absent), a
    /// [`Probe`], and the OS and architecture as `std::env::consts` spells them.
    ///
    /// The configuration counts only when the plugin's own deserialiser
    /// accepts it — the one Tauri runs as the plugin starts (tauri 2.11.5,
    /// plugin.rs:800) — so a configuration that would fail there is never
    /// handed to the plugin ([`Updates::plugin`]).
    pub fn new(plugin_config: Option<&serde_json::Value>, probe: &Probe, os: &str, arch: &str) -> Updates {
        let configured = plugin_config
            .and_then(|value| serde_json::from_value::<tauri_plugin_updater::Config>(value.clone()).ok())
            .is_some_and(|config| !config.endpoints.is_empty() && pubkey_configured(&config.pubkey));
        let kind = install_kind(probe);
        Updates {
            facts: Facts {
                kind,
                configured,
                target: target_key(kind, os, arch),
            },
        }
    }

    /// This process's: the app's configuration, [`Probe::current`], and the
    /// platform it was built for.
    pub fn detect(config: &tauri::Config) -> Updates {
        Updates::new(
            config.plugins.0.get("updater"),
            &Probe::current(),
            std::env::consts::OS,
            std::env::consts::ARCH,
        )
    }

    /// The target to ask with, or why there is none.
    fn usable_target(&self) -> Result<&str, Refusal> {
        if !self.facts.configured {
            return Err(Refusal::NotConfigured);
        }
        self.facts.target.as_deref().ok_or(Refusal::UnsupportedPlatform)
    }

    /// The updater plugin, set to this build's target — only for a build that
    /// can check what it would download, so an unconfigured build has no
    /// updater code running at all, and an `app.updater()` there could only
    /// be a mistake. Registered exactly when [`Updates::checking`] would run.
    pub fn plugin<R: Runtime>(&self) -> Option<TauriPlugin<R, tauri_plugin_updater::Config>> {
        let target = self.usable_target().ok()?;
        Some(tauri_plugin_updater::Builder::new().target(target).build())
    }

    /// What this build may do, for the page.
    pub fn facts(&self) -> &Facts {
        &self.facts
    }

    /// Runs `check` — the only way to the update endpoint — with this build's
    /// target, or refuses without running it.
    pub fn checking<T>(&self, check: impl FnOnce(&str) -> T) -> Result<T, Refusal> {
        let target = self.usable_target()?;
        Ok(check(target))
    }

    /// As [`Updates::checking`], for a download or an install: only for a
    /// kind NexTerm updates itself.
    pub fn installing<T>(&self, step: impl FnOnce(&str) -> T) -> Result<T, Refusal> {
        let target = self.usable_target()?;
        if !self.facts.kind.in_app() {
            return Err(Refusal::ManualInstall);
        }
        Ok(step(target))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::test_scratch::Scratch;
    use std::cell::Cell;
    use std::path::PathBuf;

    /// Every bundle type Tauri knows. The match keeps the list honest: a
    /// variant Tauri adds stops this compiling until it is listed here.
    const EVERY_BUNDLE: [BundleType; 7] = [
        BundleType::Deb,
        BundleType::Rpm,
        BundleType::AppImage,
        BundleType::Msi,
        BundleType::Nsis,
        BundleType::App,
        BundleType::Dmg,
    ];
    #[allow(dead_code)]
    fn every_bundle_is_listed(bundle: BundleType) {
        match bundle {
            BundleType::Deb
            | BundleType::Rpm
            | BundleType::AppImage
            | BundleType::Msi
            | BundleType::Nsis
            | BundleType::App
            | BundleType::Dmg => {}
        }
    }

    const EVERY_KIND: [InstallKind; 8] = [
        InstallKind::App,
        InstallKind::Nsis,
        InstallKind::Msi,
        InstallKind::AppImage,
        InstallKind::Deb,
        InstallKind::Rpm,
        InstallKind::Portable,
        InstallKind::Unknown,
    ];

    const ENDPOINT: &str = "https://github.com/xgeekover/nexterm/releases/latest/download/latest.json";

    /// A public key in the form `tauri signer` writes one: base64 of
    /// minisign's two lines. The 32 key bytes are made up — there is no
    /// private key behind them, and nothing is written anywhere.
    pub(crate) fn well_formed_pubkey() -> String {
        let b64 = &base64::engine::general_purpose::STANDARD;
        let mut key = b"Ed".to_vec();
        key.extend_from_slice(&[0x11; 8]); // key id
        key.extend_from_slice(&[0x5a; 32]); // not a real key
        b64.encode(format!(
            "untrusted comment: minisign public key: 1111111111111111\n{}\n",
            b64.encode(key)
        ))
    }

    pub(crate) fn plugin_config(pubkey: &str) -> serde_json::Value {
        serde_json::json!({
            "endpoints": [ENDPOINT],
            "pubkey": pubkey,
            "windows": { "installMode": "passive" },
        })
    }

    pub(crate) fn probe(bundle: Option<BundleType>, portable_marker: bool, inside_app_bundle: bool, appimage: bool) -> Probe {
        Probe { bundle, portable_marker, inside_app_bundle, appimage }
    }

    /// The installed-kind table, written out: for every bundle type and none,
    /// with and without the marker, inside a .app or not, started as an
    /// AppImage or not.
    #[test]
    fn updater_install_kind_for_every_bundle_type_and_marker() {
        let mut seen = 0;
        for bundle in EVERY_BUNDLE.iter().cloned().map(Some).chain([None]) {
            for marker in [false, true] {
                for in_app in [false, true] {
                    for appimage in [false, true] {
                        let expected = if marker {
                            InstallKind::Portable
                        } else {
                            match bundle {
                                None => InstallKind::Unknown,
                                Some(BundleType::Deb) => InstallKind::Deb,
                                Some(BundleType::Rpm) => InstallKind::Rpm,
                                Some(BundleType::Msi) => InstallKind::Msi,
                                Some(BundleType::Nsis) => InstallKind::Nsis,
                                Some(BundleType::AppImage) if appimage => InstallKind::AppImage,
                                Some(BundleType::AppImage) => InstallKind::Unknown,
                                Some(BundleType::App | BundleType::Dmg) if in_app => InstallKind::App,
                                Some(BundleType::App | BundleType::Dmg) => InstallKind::Unknown,
                            }
                        };
                        let p = probe(bundle.clone(), marker, in_app, appimage);
                        assert_eq!(install_kind(&p), expected, "{p:?}");
                        seen += 1;
                    }
                }
            }
        }
        assert_eq!(seen, 8 * 2 * 2 * 2);
    }

    /// The portable zip carries the installers' executable: the marker must
    /// win over the bundle type, above all over NSIS and MSI — or a portable
    /// copy would run the installer and leave an installed NexTerm beside it.
    #[test]
    fn updater_portable_marker_wins_over_nsis_and_msi() {
        for bundle in [BundleType::Nsis, BundleType::Msi] {
            let installed = probe(Some(bundle.clone()), false, false, false);
            let portable = probe(Some(bundle.clone()), true, false, false);
            assert!(install_kind(&installed).in_app(), "{bundle:?} without the marker is updated in the app");
            assert_eq!(install_kind(&portable), InstallKind::Portable, "{bundle:?} with the marker");
            assert!(!install_kind(&portable).in_app(), "a portable copy must never install");
        }
    }

    /// Which kinds are updated in the app (Q7: .deb and .rpm only told).
    #[test]
    fn updater_only_app_nsis_msi_and_appimage_install_in_the_app() {
        let in_app: Vec<_> = EVERY_KIND.into_iter().filter(|k| k.in_app()).collect();
        assert_eq!(in_app, [InstallKind::App, InstallKind::Nsis, InstallKind::Msi, InstallKind::AppImage]);
    }

    #[test]
    fn updater_install_kind_serialises_in_lower_case() {
        let names: Vec<_> = EVERY_KIND.into_iter().map(|k| serde_json::to_value(k).unwrap()).collect();
        assert_eq!(
            names,
            ["app", "nsis", "msi", "appimage", "deb", "rpm", "portable", "unknown"].map(serde_json::Value::from)
        );
    }

    /// A `cargo run`, `tauri dev` or test binary is no installed app: on macOS
    /// `bundle_type` says `App` for it, and the plugin would replace the
    /// folder the binary is in. This very test binary is one.
    #[test]
    fn updater_a_build_from_source_is_unknown() {
        let here = Probe::current();
        assert!(!here.inside_app_bundle, "the test binary is not in a .app: {here:?}");
        assert!(!here.portable_marker, "no {PORTABLE_MARKER} beside the test binary: {here:?}");
        assert_eq!(install_kind(&here), InstallKind::Unknown, "{here:?}");
        if cfg!(target_os = "macos") {
            assert_eq!(here.bundle, Some(BundleType::App), "tauri-utils' default on macOS changed — re-read platform.rs");
        }
    }

    #[test]
    fn updater_inside_app_bundle_by_path() {
        for yes in [
            "/Applications/NexTerm.app/Contents/MacOS/nexterm",
            "/Users/me/Applications/NexTerm.app/Contents/MacOS/nexterm",
            "/Volumes/NexTerm/NexTerm.app/Contents/MacOS/nexterm",
        ] {
            assert!(inside_app_bundle(Path::new(yes)), "{yes}");
        }
        for no in [
            "/work/nexterm/src-tauri/target/debug/nexterm",
            "/work/nexterm/src-tauri/target/release/nexterm",
            "/Applications/NexTerm.app/Contents/nexterm",
            "/Applications/NexTerm.app/MacOS/nexterm",
            "/Applications/NexTerm/Contents/MacOS/nexterm",
            "/Applications/.app/Contents/MacOS/nexterm",
            "/Applications/NexTerm.app/Contents/MacOS",
            "Contents/MacOS/nexterm",
            "nexterm",
            "",
        ] {
            assert!(!inside_app_bundle(Path::new(no)), "{no:?}");
        }
    }

    #[test]
    fn updater_portable_marker_is_found_beside_the_executable_only() {
        let dir = Scratch::new(format!("nexterm-updater-marker-{}", std::process::id()));
        let exe: PathBuf = dir.join("NexTerm.exe");
        std::fs::write(&exe, b"").unwrap();
        assert!(!has_portable_marker(&exe), "no marker yet");

        std::fs::create_dir(dir.join("sub")).unwrap();
        std::fs::write(dir.join("sub").join(PORTABLE_MARKER), b"").unwrap();
        assert!(!has_portable_marker(&exe), "a marker in a sub-folder is not beside the executable");

        std::fs::write(dir.join("nexterm.portable.txt"), b"").unwrap();
        assert!(!has_portable_marker(&exe), "only the exact name counts");

        std::fs::write(dir.join(PORTABLE_MARKER), b"").unwrap();
        assert!(has_portable_marker(&exe), "the marker beside the executable");
    }

    /// Every kind on every OS and architecture, against the exact key.
    #[test]
    fn updater_target_key_for_every_kind_os_and_arch() {
        use InstallKind::*;
        let expected = |kind: InstallKind, os: &str, arch: &str| -> Option<&'static str> {
            match (kind, os, arch) {
                (App, "macos", "aarch64") => Some("darwin-aarch64-app"),
                (Nsis, "windows", "x86_64") => Some("windows-x86_64-nsis"),
                (Msi, "windows", "x86_64") => Some("windows-x86_64-msi"),
                (AppImage, "linux", "x86_64") => Some("linux-x86_64-appimage"),
                (Deb | Rpm, "linux", "x86_64") => Some("linux-x86_64"),
                (Portable | Unknown, "macos", "aarch64") => Some("darwin-aarch64"),
                (Portable | Unknown, "windows", "x86_64") => Some("windows-x86_64"),
                (Portable | Unknown, "linux", "x86_64") => Some("linux-x86_64"),
                _ => None,
            }
        };
        let mut keys = 0;
        for kind in EVERY_KIND {
            for os in ["macos", "windows", "linux", "freebsd", "ios"] {
                for arch in ["aarch64", "x86_64", "x86", "arm"] {
                    let got = target_key(kind, os, arch);
                    assert_eq!(got.as_deref(), expected(kind, os, arch), "{kind:?} on {os} {arch}");
                    keys += usize::from(got.is_some());
                }
            }
        }
        assert_eq!(keys, 4 + 2 + 2 * 3, "the 4 installer keys, .deb and .rpm, portable and unknown on 3 platforms");
    }

    /// An MSI install must never be handed the NSIS installer, nor the other
    /// way round: their keys differ, and neither is the plain fallback.
    #[test]
    fn updater_msi_and_nsis_keys_are_their_own() {
        let msi = target_key(InstallKind::Msi, "windows", "x86_64").unwrap();
        let nsis = target_key(InstallKind::Nsis, "windows", "x86_64").unwrap();
        assert_ne!(msi, nsis);
        assert_ne!(msi, "windows-x86_64");
        assert_ne!(nsis, "windows-x86_64");
    }

    #[test]
    fn updater_pubkey_empty_or_placeholder_is_not_configured() {
        let b64 = &base64::engine::general_purpose::STANDARD;
        let good = well_formed_pubkey();
        let mut bad_algorithm = b"Xx".to_vec();
        bad_algorithm.extend_from_slice(&[0x11; 40]);
        let mut short = b"Ed".to_vec();
        short.extend_from_slice(&[0x11; 39]);
        for placeholder in [
            String::new(),
            " ".into(),
            "\n".into(),
            "REPLACE_ME".into(),
            "<your public key>".into(),
            "CONTENT FROM PUBLICKEY.PEM".into(),
            "~/.tauri/nexterm.key.pub".into(),
            b64.encode("untrusted comment: minisign public key"),
            b64.encode("untrusted comment: minisign public key\nnot base64 at all\n"),
            b64.encode(format!("untrusted comment: x\n{}\n", b64.encode(short))),
            b64.encode(format!("untrusted comment: x\n{}\n", b64.encode(bad_algorithm))),
            // The key itself, undecoded: the plugin wants the base64 of both lines.
            b64.decode(&good).map(|t| String::from_utf8(t).unwrap()).unwrap(),
            // Whitespace the plugin's decoder refuses.
            format!(" {good}"),
            format!("{good}\n"),
        ] {
            assert!(!pubkey_configured(&placeholder), "{placeholder:?} is no key");
        }
        assert!(pubkey_configured(&good), "a key in tauri signer's form is configured");
    }

    /// With the key empty or a placeholder, nothing is asked: the check and
    /// the install are refused before what they were given runs, and the
    /// plugin is not registered at all.
    #[test]
    fn updater_unconfigured_attempts_no_request() {
        let in_app = probe(Some(BundleType::Nsis), false, false, false);
        for pubkey in ["", "REPLACE_ME", "<your public key>"] {
            let updates = Updates::new(Some(&plugin_config(pubkey)), &in_app, "windows", "x86_64");
            assert!(!updates.facts().configured, "{pubkey:?}");

            let requests = Cell::new(0);
            assert_eq!(updates.checking(|_| requests.set(requests.get() + 1)), Err(Refusal::NotConfigured));
            assert_eq!(updates.installing(|_| requests.set(requests.get() + 1)), Err(Refusal::NotConfigured));
            assert_eq!(requests.get(), 0, "{pubkey:?}: a request was attempted");
            assert!(updates.plugin::<tauri::Wry>().is_none(), "{pubkey:?}: the plugin was registered");
        }
        assert_eq!(Refusal::NotConfigured.code(), "not-configured");
    }

    /// No `plugins.updater`, one the plugin would refuse to start with, or no
    /// endpoint: not configured either, and never handed to the plugin (whose
    /// start would fail the app's build).
    #[test]
    fn updater_missing_or_broken_config_is_not_configured() {
        let in_app = probe(Some(BundleType::Msi), false, false, false);
        let good = well_formed_pubkey();
        let no_endpoint = serde_json::json!({ "endpoints": [], "pubkey": good });
        let no_pubkey = serde_json::json!({ "endpoints": [ENDPOINT] });
        let not_a_list = serde_json::json!({ "endpoints": ENDPOINT, "pubkey": good });
        let not_a_url = serde_json::json!({ "endpoints": ["latest.json"], "pubkey": good });
        let bad_mode = serde_json::json!({ "endpoints": [ENDPOINT], "pubkey": good, "windows": { "installMode": "loud" } });
        for config in [None, Some(&serde_json::Value::Null), Some(&no_endpoint), Some(&no_pubkey), Some(&not_a_list), Some(&not_a_url), Some(&bad_mode)] {
            let updates = Updates::new(config, &in_app, "windows", "x86_64");
            let requests = Cell::new(0);
            assert_eq!(updates.checking(|_| requests.set(requests.get() + 1)), Err(Refusal::NotConfigured), "{config:?}");
            assert_eq!(requests.get(), 0, "{config:?}");
            assert!(updates.plugin::<tauri::Wry>().is_none(), "{config:?}");
        }
    }

    /// With a key: a check runs with the exact key, and an install only for a
    /// kind NexTerm updates itself.
    #[test]
    fn updater_configured_checks_with_the_exact_key_and_installs_only_in_app_kinds() {
        let config = plugin_config(&well_formed_pubkey());
        let cases = [
            (probe(Some(BundleType::App), false, true, false), "macos", "aarch64", "darwin-aarch64-app", true),
            (probe(Some(BundleType::Nsis), false, false, false), "windows", "x86_64", "windows-x86_64-nsis", true),
            (probe(Some(BundleType::Msi), false, false, false), "windows", "x86_64", "windows-x86_64-msi", true),
            (probe(Some(BundleType::AppImage), false, false, true), "linux", "x86_64", "linux-x86_64-appimage", true),
            (probe(Some(BundleType::Deb), false, false, false), "linux", "x86_64", "linux-x86_64", false),
            (probe(Some(BundleType::Rpm), false, false, false), "linux", "x86_64", "linux-x86_64", false),
            (probe(Some(BundleType::Nsis), true, false, false), "windows", "x86_64", "windows-x86_64", false),
            (probe(None, false, false, false), "windows", "x86_64", "windows-x86_64", false),
        ];
        for (p, os, arch, key, installs) in cases {
            let updates = Updates::new(Some(&config), &p, os, arch);
            assert!(updates.facts().configured, "{p:?}");
            assert_eq!(updates.checking(|target| target.to_string()), Ok(key.to_string()), "{p:?}");
            assert!(updates.plugin::<tauri::Wry>().is_some(), "{p:?}");
            let ran = Cell::new(false);
            let installed = updates.installing(|target| {
                ran.set(true);
                target.to_string()
            });
            if installs {
                assert_eq!(installed, Ok(key.to_string()), "{p:?}");
            } else {
                assert_eq!(installed, Err(Refusal::ManualInstall), "{p:?}");
                assert!(!ran.get(), "{p:?}: an install ran for a manual kind");
                assert_eq!(Refusal::ManualInstall.code(), "manual-install");
            }
        }
    }

    /// A platform NexTerm publishes nothing for: refused, nothing asked, no plugin.
    #[test]
    fn updater_unsupported_platform_attempts_no_request() {
        let config = plugin_config(&well_formed_pubkey());
        let intel_mac = Updates::new(Some(&config), &probe(Some(BundleType::App), false, true, false), "macos", "x86_64");
        let requests = Cell::new(0);
        assert_eq!(intel_mac.checking(|_| requests.set(requests.get() + 1)), Err(Refusal::UnsupportedPlatform));
        assert_eq!(intel_mac.installing(|_| requests.set(requests.get() + 1)), Err(Refusal::UnsupportedPlatform));
        assert_eq!(requests.get(), 0);
        assert!(intel_mac.plugin::<tauri::Wry>().is_none());
        assert_eq!(Refusal::UnsupportedPlatform.code(), "unsupported-platform");
    }

    /// The tauri.conf.json this repository ships: its `plugins.updater` is one
    /// the plugin starts with (so registering it could not fail the app's
    /// build), its key is empty, and so the build is not configured — no
    /// plugin, no request — on every platform and install kind.
    #[test]
    fn updater_shipped_config_starts_the_plugin_but_is_not_configured() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json");
        let conf: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let updater = conf.pointer("/plugins/updater").expect("tauri.conf.json has plugins.updater");

        let parsed: tauri_plugin_updater::Config =
            serde_json::from_value(updater.clone()).expect("the plugin accepts tauri.conf.json's plugins.updater");
        assert_eq!(parsed.endpoints.iter().map(|u| u.as_str()).collect::<Vec<_>>(), [ENDPOINT]);
        assert_eq!(parsed.pubkey, "", "the repository ships no key (the human pastes it, B7)");

        for p in [
            probe(Some(BundleType::App), false, true, false),
            probe(Some(BundleType::Nsis), false, false, false),
            probe(Some(BundleType::AppImage), false, false, true),
            Probe::current(),
        ] {
            let updates = Updates::new(Some(updater), &p, std::env::consts::OS, std::env::consts::ARCH);
            assert!(!updates.facts().configured, "{p:?}");
            let requests = Cell::new(0);
            assert_eq!(updates.checking(|_| requests.set(requests.get() + 1)), Err(Refusal::NotConfigured));
            assert_eq!(requests.get(), 0, "{p:?}");
            assert!(updates.plugin::<tauri::Wry>().is_none(), "{p:?}");
        }
    }
}
