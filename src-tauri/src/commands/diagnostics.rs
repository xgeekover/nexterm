//! `diagnostics_snapshot`: what the backend knows for Copy Diagnostics.
//!
//! The page builds the report, because it alone knows the terminals, their
//! renderers and the settings, and it alone holds the secret masker
//! (scrollbackSnapshot.js) that the report goes through. It asks the backend
//! for the rest: the problems the backend recorded (src/diagnostics.rs — on
//! Windows a release build has no console, so this is the only place they can
//! be read), the app and OS facts the webview cannot tell, and the mask
//! material: the home folders, user names and host name the page masks the
//! whole report with, and never prints.
//!
//! Read-only and memory-only: nothing is written and nothing is sent. Run on
//! the blocking pool (`async`), as it reads files and, on Windows, the
//! registry. App commands need no capability entry here (build.rs is a bare
//! `tauri_build::build()`), so this one is allowed as every other is.

use crate::diagnostics::{self, DiagnosticsSnapshot};

#[tauri::command(async, rename_all = "snake_case")]
pub fn diagnostics_snapshot() -> Result<DiagnosticsSnapshot, String> {
    Ok(diagnostics::snapshot())
}
