use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyOutputPayload {
    pub session_id: String,
    pub data: String,
    /// `data`'s length in UTF-8 — what the page acknowledges once it has
    /// read it (`pty_ack`, src/pty/flow_gate.rs).
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyExitPayload {
    pub session_id: String,
    pub exit_code: Option<u32>,
}

/// Emitted when the shell reports (via OSC 133's "C" marker) that a command
/// has begun running — the moment its output starts.
///
/// No command text: the marker carries none, and the backend deliberately does
/// not reconstruct it from the echoed prompt line. What this says is only
/// "something is running in this session", which is what a tab indicator needs.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyCommandStartedPayload {
    pub session_id: String,
}

/// Emitted when the shell reports (via OSC 133) that a command finished.
///
/// `exit_code` is signed (PowerShell reports NTSTATUS exits as negative) and
/// `None` when the shell gave none, as cmd never does.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyCommandDonePayload {
    pub session_id: String,
    pub exit_code: Option<i32>,
}

/// Emitted when the shell reports (via OSC 7) its live working directory —
/// on every prompt, so this always reflects wherever the user last `cd`'d
/// to, not just where the session was originally spawned.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyCwdPayload {
    pub session_id: String,
    pub cwd: String,
}

/// Emitted when a program sets the window title (OSC 0 / OSC 2) — reported
/// from the backend, so a terminal that has never been shown reports it too.
/// `title` is exactly what was set, '' when it was cleared.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyTitlePayload {
    pub session_id: String,
    pub title: String,
}

/// `pty-program-status`: one OSC 7501 report a program in the terminal sent
/// (src/pty/program_status.rs). Reported from the backend, so a terminal that
/// has never been shown reports it too, and only while the terminal setting
/// lets NexTerm take part (`pty_set_program_status`, ON by default).
///
/// - `state`: `idle` | `working` | `done` | `blocked` | `error` | `clear`.
/// - `kind`: `permission` | `question` | `auth`, only with `blocked`; else null.
/// - `app`: the program's name for itself (`claude-code`), or null.
/// - `id`: null for the program's own (root) record; a child's path, such as
///   a subagent's, otherwise.
/// - `progress`: 0–100, only with `working` or `blocked`; else null.
/// - `msg`, `title`: decoded UTF-8 with no C0, DEL or C1 control in it, at
///   most 2048 and 192 bytes; null when absent or empty. The program's own
///   text: it may still hold bidi overrides or a secret, so it is cleaned
///   and masked before it is shown, and never typed anywhere.
///
/// Any program can print one; whether to believe it is the page's call.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyProgramStatusPayload {
    pub session_id: String,
    pub state: String,
    pub kind: Option<String>,
    pub app: Option<String>,
    pub id: Option<String>,
    pub progress: Option<u8>,
    pub msg: Option<String>,
    pub title: Option<String>,
}

/// `pty-program-status-reset`: what a terminal's program reported is over.
/// `reason` is `prompt` (a new shell prompt, OSC 133 A) or `ris` (a full
/// reset, `ESC c`). Sent only after a `pty-program-status` since the last
/// reset, and only while the setting is on.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyProgramStatusResetPayload {
    pub session_id: String,
    pub reason: String,
}

/// `pty-echo`: whether the program reading a terminal has its typing hidden —
/// echo off in canonical mode, a password prompt (src/pty/echo_watch.rs).
/// Sent only when it changes, and `secret: false` once as a session that
/// ended secret ends. unix-only, like what sends it.
#[cfg(unix)]
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyEchoPayload {
    pub session_id: String,
    pub secret: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtySessionInfo {
    pub id: String,
    pub session_id: String,
    pub shell: String,
    pub created_at: DateTime<Utc>,
    /// The directory the shell started in, as the backend chose it — the UI
    /// shows this rather than guessing from what it asked for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    /// The shell will say when its first prompt is drawn (an OSC 133 D, see
    /// `shell_integration::reports_first_prompt`). The page waits for that D
    /// before it types a line into a new shell on its own — an agent, a
    /// resume, a startup command — so as not to type into a question the
    /// user's rc file is still asking; for a shell that never sends one it
    /// types after a timeout instead. Always sent, `false` included.
    #[serde(default)]
    pub reports_prompt: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FileNode {
    pub id: String,
    pub name: String,
    pub path: String,
    /// What the entry opens as. A link to a folder is `true` here, so it can
    /// be expanded like the folder it leads to; `is_symlink` says it is a link.
    pub is_dir: bool,
    pub size: Option<u64>,
    pub children: Option<Vec<FileNode>>,
    pub extension: Option<String>,
    /// The entry is a symlink (or, on Windows, a junction). Deleting one
    /// removes the link and never what it leads to, whatever `recursive`
    /// says, so the Explorer can word its prompt for a link rather than for
    /// the folder's contents. Left out of the payload when false: most
    /// entries are not links, and a deep tree has thousands of them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_symlink: bool,
}

/// An image for an image tab (`fs_read_image`, src/fs/preview.rs): its bytes
/// as standard base64, for a `data:` URI, and what they are.
///
/// `mime` is decided by the bytes, never by the file's name. `width` and
/// `height` are what the header declares, nothing being decoded; both are
/// null for an SVG, which has no pixel size of its own, and are sent as null
/// rather than left out, so the webview reads one shape.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ImagePreview {
    pub mime: String,
    pub data: String,
    /// The file's length, before base64.
    pub bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FsChangePayload {
    pub path: String,
    pub kind: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SystemInfo {
    pub os: String,
    pub default_shell: String,
    pub home_dir: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_version: Option<String>,
    /// The Windows build number (e.g. 19045). xterm.js needs it to tell a
    /// ConPTY that ends wrapped lines with a real line break (before 21376)
    /// from one that wraps natively.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub os_build: Option<u32>,
    /// This machine's own name (gethostname; COMPUTERNAME on Windows). A
    /// program's OSC 8 `file://<host>/path` hyperlink opens in the editor only
    /// when its host is empty, `localhost` or this name (terminalLinks.js
    /// `fileLinkTarget`); asked once at startup, so a hover never waits on IPC.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_pty_payloads() {
        let out = PtyOutputPayload {
            session_id: "pty-1".to_string(),
            data: "hello\r\n".to_string(),
            bytes: 7,
        };
        let json = serde_json::to_string(&out).unwrap();
        assert!(json.contains("\"session_id\":\"pty-1\""));
        assert!(json.contains("\"data\":\"hello\\r\\n\""));
        // The page acknowledges by this name (src/lib/ptyOutputBus.js).
        assert!(json.contains("\"bytes\":7"));

        let exit = PtyExitPayload {
            session_id: "pty-1".to_string(),
            exit_code: Some(0),
        };
        let exit_json = serde_json::to_string(&exit).unwrap();
        assert!(exit_json.contains("\"exit_code\":0"));
    }

    #[test]
    fn test_pty_session_info() {
        let info = PtySessionInfo {
            id: "pty-1".to_string(),
            session_id: "pty-1".to_string(),
            shell: "/bin/zsh".to_string(),
            created_at: Utc::now(),
            cwd: Some("/Users/test".to_string()),
            reports_prompt: true,
        };
        let json = serde_json::to_string(&info).unwrap();
        assert!(json.contains("\"id\":\"pty-1\""));
        assert!(json.contains("\"session_id\":\"pty-1\""));
        assert!(json.contains("\"shell\":\"/bin/zsh\""));
        assert!(json.contains("\"cwd\":\"/Users/test\""));
        // The page reads `ptySession.reports_prompt`, snake_case like the rest.
        assert!(json.contains("\"reports_prompt\":true"), "{json}");
    }

    /// A shell that never reports its first prompt says so out loud: the
    /// field is there as `false`, not left out the way an unknown `cwd` is.
    /// A payload from before the field existed reads as `false`.
    #[test]
    fn a_session_says_whether_its_shell_reports_its_first_prompt() {
        let info = PtySessionInfo {
            id: "pty-2".to_string(),
            session_id: "pty-2".to_string(),
            shell: "/usr/local/bin/fish".to_string(),
            created_at: Utc::now(),
            cwd: None,
            reports_prompt: false,
        };
        let json = serde_json::to_string(&info).unwrap();
        assert!(json.contains("\"reports_prompt\":false"), "{json}");

        let older: PtySessionInfo = serde_json::from_str(
            r#"{"id":"pty-3","session_id":"pty-3","shell":"/bin/zsh","created_at":"2026-12-07T00:00:00Z"}"#,
        )
        .unwrap();
        assert!(!older.reports_prompt);
    }

    #[test]
    fn test_system_info() {
        let sys = SystemInfo {
            os: "macos".to_string(),
            default_shell: "/bin/zsh".to_string(),
            home_dir: "/Users/test".to_string(),
            arch: Some("aarch64".to_string()),
            app_version: Some("0.1.0".to_string()),
            os_build: None,
            hostname: None,
        };
        let json = serde_json::to_string(&sys).unwrap();
        assert!(json.contains("\"os\":\"macos\""));
        assert!(json.contains("\"default_shell\":\"/bin/zsh\""));
        // Left out when unknown, like the other optional fields.
        assert!(!json.contains("hostname"));
    }

    #[test]
    fn a_file_node_names_a_link_and_says_nothing_about_anything_else() {
        let mut node = FileNode {
            id: "/w/shared".to_string(),
            name: "shared".to_string(),
            path: "/w/shared".to_string(),
            is_dir: true,
            size: Some(0),
            children: Some(Vec::new()),
            extension: None,
            is_symlink: false,
        };
        let plain = serde_json::to_string(&node).unwrap();
        assert!(!plain.contains("is_symlink"), "{plain}");

        node.is_symlink = true;
        let link = serde_json::to_string(&node).unwrap();
        assert!(link.contains("\"is_symlink\":true"), "{link}");

        let read_back: FileNode = serde_json::from_str(&plain).unwrap();
        assert!(!read_back.is_symlink, "absent reads as not a link");
    }

    /// The shape the image tab and the browser stand-in (src/lib/ipc.js)
    /// read: these five names, and a null size for an SVG rather than none.
    #[test]
    fn an_image_preview_has_one_shape_with_or_without_a_size() {
        let png = ImagePreview {
            mime: "image/png".to_string(),
            data: "iVBORw==".to_string(),
            bytes: 4,
            width: Some(1920),
            height: Some(1080),
        };
        let json: serde_json::Value = serde_json::to_value(&png).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"mime": "image/png", "data": "iVBORw==", "bytes": 4, "width": 1920, "height": 1080})
        );

        let svg = ImagePreview { mime: "image/svg+xml".to_string(), width: None, height: None, ..png };
        let json = serde_json::to_string(&svg).unwrap();
        assert!(json.contains("\"width\":null") && json.contains("\"height\":null"), "{json}");
    }
}
