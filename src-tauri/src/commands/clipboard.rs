//! What the clipboard holds, for a right-click paste in a terminal, and the
//! one write a terminal program may ask for (OSC 52).
//!
//! The terminal half — what a right-click does, and the paste itself, through
//! xterm's own `paste` so that a program that asked for bracketed paste gets it
//! bracketed — is src/lib/terminalRightClick.js. `clipboard_read` reads the
//! clipboard: its text, whether an image is on it, and the files on it.
//!
//! The files (bundle 7, F7) are for Settings ▸ Terminal ▸ Paste Copied Files
//! as Paths: files copied in Finder or Explorer paste as their paths, written
//! for the tab's shell as a drop of the same files is (src/lib/pasteFiles.js).
//! Neither webview hands a page the paths of files on the clipboard — WebKit
//! even empties a paste's text when the pasteboard holds file names, so as
//! not to show the page where they are — so they are read here:
//!
//! - macOS: the pasteboard's file URLs (`files_on`), what Finder's Copy
//!   writes, a Finder file reference (`file:///.file/id=…`) resolved to its
//!   path;
//! - Windows: CF_HDROP, what Explorer's Copy puts there, through arboard's
//!   `file_list` (clipboard-win underneath);
//! - Linux: X11's `text/uri-list` through the same `file_list` (arboard 3.6.1,
//!   already here; Wayland goes through XWayland, as the text does).
//!
//! A failure to read them is no files, not an error: the text still pastes.
//!
//! Read here rather than in the webview, because the webview cannot be relied
//! on to answer a right-click:
//!
//! - WebView2 asks the user before `navigator.clipboard.readText()` may read
//!   anything. wry grants that permission itself only for a window built with
//!   `enable_clipboard_access()`, and NexTerm's window is made from
//!   tauri.conf.json, which has no such switch.
//! - WKWebView shows a "Paste" button of its own under the pointer, to be
//!   clicked, for anything another app copied.
//! - Neither can say an image is there without reading all of it.
//!
//! The text comes from arboard (1Password's, and what
//! tauri-plugin-clipboard-manager is built on) with its `image-data` feature
//! off. The plugin, or arboard with that feature, can tell an image is there
//! only by decoding it — tens of megabytes of pixels for a screenshot, made to
//! be thrown away. Whether one is there is instead one question to the OS
//! (`has_image`).
//!
//! `clipboard_write_text` is the only write, for two callers:
//!
//! - OSC 52: a program in a terminal (tmux, vim, a shell over ssh) asking to
//!   put text on the clipboard, which src/lib/osc52.js decides on — off
//!   unless the user turned it on, never a read, never a clear;
//! - Copy Diagnostics (src/lib/diagnosticsReport.js): the masked report the
//!   user asked for, made only after the backend's `diagnostics_snapshot`
//!   answered. By then the click that asked is over, and WebKit may refuse
//!   `navigator.clipboard.writeText` (release check H9); a write here needs
//!   no click.
//!
//! Copying a selection is still the webview's own (src/lib/terminalClipboard.js).
//! What is written is the user's: it is checked for size here before the
//! clipboard is touched, and it is never logged nor put into an error.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::Serialize;

/// What a right-click can paste, as the frontend reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ClipboardContents {
    /// The clipboard's text; empty when it holds none.
    pub text: String,
    /// Whether it holds an image. A program that pastes images — OpenCode,
    /// Claude Code — reads one for itself when it is handed an empty
    /// bracketed paste.
    pub has_image: bool,
    /// The absolute paths of the files on it, in the order they were copied;
    /// empty when it holds none. When there are any, a paste writes these and
    /// not `text` (Finder's text is only the files' names) unless the user
    /// turned that off.
    pub files: Vec<String>,
}

/// The paths a file-list read gives, as the frontend takes them: absolute,
/// and text — a name that is not UTF-8 (Linux) could not be written back to
/// the shell as the same file, so it is left out. One `\r` at the end goes:
/// `text/uri-list` ends its lines with CRLF, and arboard splits at the LF. A
/// failed read is no files: the text still pastes.
fn paths_from(read: Result<Vec<PathBuf>, arboard::Error>) -> Vec<String> {
    read.unwrap_or_default()
        .into_iter()
        .filter_map(|path| path.into_os_string().into_string().ok())
        .map(|path| path.strip_suffix('\r').map(str::to_owned).unwrap_or(path))
        .filter(|path| Path::new(path).is_absolute())
        .collect()
}

/// What a text read means for a paste. No text is an answer — an image, or
/// nothing at all — and any other failure is an error the frontend reports.
fn text_from(read: Result<String, arboard::Error>) -> Result<String, String> {
    match read {
        Ok(text) => Ok(text),
        Err(arboard::Error::ContentNotAvailable) => Ok(String::new()),
        Err(e) => Err(format!("could not read the clipboard: {e}")),
    }
}

/// The clipboard's text, whether an image is on it, and the files on it.
///
/// Off the event loop (`async`): Windows lets one window at a time open the
/// clipboard, and arboard waits for whoever has it — a wait that, on the event
/// loop, would freeze the window.
#[tauri::command(async, rename_all = "snake_case")]
pub fn clipboard_read() -> Result<ClipboardContents, String> {
    // First, so that an OS with no clipboard to give (macOS answers no
    // pasteboard at all to a daemon) is an error here, before `has_image`
    // asks it anything.
    let mut clipboard =
        arboard::Clipboard::new().map_err(|e| format!("could not open the clipboard: {e}"))?;
    let text = text_from(clipboard.get_text())?;
    Ok(ClipboardContents {
        text,
        has_image: has_image(),
        files: files(&mut clipboard),
    })
}

/// The files on the general pasteboard — see `files_on`.
#[cfg(target_os = "macos")]
fn files(_clipboard: &mut arboard::Clipboard) -> Vec<String> {
    // A pool of its own: this runs on a worker thread, which has none.
    objc2::rc::autoreleasepool(|_| files_on(&objc2_app_kit::NSPasteboard::generalPasteboard()))
}

/// The files on `pasteboard`: its file URLs as paths, what Finder's Copy
/// writes. Read as NSURLs with file URLs only, so a web link copied from a
/// browser, or text that merely looks like `file:///…`, is no file. A Finder
/// file reference (`file:///.file/id=…`) comes back as the file's path, and
/// a name is kept exactly as the pasteboard holds it — Finder's Hangul
/// decomposed (NFD) included, which src/lib/dropPaths.js composes, as it does
/// for a drop.
#[cfg(target_os = "macos")]
fn files_on(pasteboard: &objc2_app_kit::NSPasteboard) -> Vec<String> {
    use objc2::ClassType;
    use objc2_app_kit::NSPasteboardURLReadingFileURLsOnlyKey;
    use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSURL};

    let classes = NSArray::from_slice(&[NSURL::class()]);
    // SAFETY: AppKit's own option name, which lives as long as the process,
    // with the NSNumber it is documented to take.
    let options = NSDictionary::from_slices(
        &[unsafe { NSPasteboardURLReadingFileURLsOnlyKey }],
        &[NSNumber::new_bool(true).as_ref()],
    );
    // SAFETY: an array of classes that conform to NSPasteboardReading (NSURL),
    // and an options dictionary of the documented key and value types.
    let Some(objects) = (unsafe { pasteboard.readObjectsForClasses_options(&classes, Some(&options)) })
    else {
        return Vec::new();
    };
    let paths = objects
        .iter()
        .filter_map(|object| object.downcast::<NSURL>().ok())
        .filter_map(|url| url.path())
        .map(|path| PathBuf::from(path.to_string()))
        .collect();
    paths_from(Ok(paths))
}

/// The files Explorer's Copy put on the clipboard (CF_HDROP), read through
/// arboard (clipboard-win's file list underneath). Asked first without
/// opening the clipboard, so a paste of text — nearly every paste — opens it
/// no more often than before.
#[cfg(windows)]
fn files(clipboard: &mut arboard::Clipboard) -> Vec<String> {
    use clipboard_win::{formats, is_format_avail};
    if !is_format_avail(formats::CF_HDROP) {
        return Vec::new();
    }
    paths_from(clipboard.get().file_list())
}

/// The files a file manager copied, as X11's `text/uri-list`, read through
/// arboard's own connection; `file://host/…` from another machine is no
/// path here (`paths_from` keeps absolute ones only).
#[cfg(not(any(windows, target_os = "macos")))]
fn files(clipboard: &mut arboard::Clipboard) -> Vec<String> {
    paths_from(clipboard.get().file_list())
}

/// The most text a program may put on the clipboard: 128 KiB, as UTF-8. The
/// page refuses more before it asks (src/lib/osc52.js, MAX_OSC52_BYTES); this
/// is the same line held again, for whatever else calls.
pub const MAX_WRITE_BYTES: usize = 131_072;

/// Whether `text` may go on the clipboard: not empty — an empty write would be
/// a clear, which is refused — and not more than `MAX_WRITE_BYTES`. The reason
/// never quotes the text: it is the program's, and the error is shown and
/// may be logged.
fn check_write(text: &str) -> Result<(), String> {
    if text.is_empty() {
        return Err("nothing to put on the clipboard".to_string());
    }
    if text.len() > MAX_WRITE_BYTES {
        return Err(format!(
            "too much to put on the clipboard: {} bytes, more than {MAX_WRITE_BYTES}",
            text.len()
        ));
    }
    Ok(())
}

/// The one clipboard the writes go through, kept for as long as the app runs.
///
/// On Linux the text a program copies is not handed to the system: the app
/// that set it serves it to whoever pastes, from arboard's `Clipboard`, and
/// when the last one is dropped the text goes with it unless a clipboard
/// manager took a copy. One made and dropped inside each call would lose every
/// write the moment the command returned. Kept, the text stays until something
/// else is copied or NexTerm quits. On Windows and macOS the OS keeps the text
/// either way; one kept there costs nothing (arboard opens the Windows
/// clipboard only for each operation), and the lock puts writes one at a time,
/// which Windows asks for.
static KEPT: Mutex<Option<arboard::Clipboard>> = Mutex::new(None);

/// Put `text` on the system clipboard, for a program's OSC 52 the user allowed
/// or for Copy Diagnostics' report.
///
/// Off the event loop (`async`), like `clipboard_read`: Windows lets one
/// window at a time open the clipboard, and arboard waits for whoever has it.
/// Refused — before the clipboard is opened — when it is empty or over
/// `MAX_WRITE_BYTES`. Nothing is logged, and no error carries the text.
#[tauri::command(async, rename_all = "snake_case")]
pub fn clipboard_write_text(text: String) -> Result<(), String> {
    check_write(&text)?;
    let mut kept = KEPT.lock().unwrap_or_else(PoisonError::into_inner);
    let clipboard = match kept.as_mut() {
        Some(clipboard) => clipboard,
        None => kept.insert(
            arboard::Clipboard::new().map_err(|e| format!("could not open the clipboard: {e}"))?,
        ),
    };
    clipboard.set_text(text).map_err(|e| {
        // A connection that failed once (the X server went away) is made anew
        // by the next write rather than kept failing.
        *kept = None;
        format!("could not write the clipboard: {e}")
    })
}

/// Whether an image is on the clipboard: one of the bitmap formats Windows
/// converts between (CF_DIB, CF_DIBV5, CF_BITMAP — one there means all three),
/// or the "PNG" that browsers and the Snipping Tool put beside them. Asked
/// without opening the clipboard, and without reading the image.
#[cfg(windows)]
fn has_image() -> bool {
    use clipboard_win::{formats, is_format_avail, register_format};
    [formats::CF_DIB, formats::CF_DIBV5, formats::CF_BITMAP]
        .into_iter()
        .any(is_format_avail)
        || register_format("PNG").is_some_and(|png| is_format_avail(png.get()))
}

/// Whether an image is on the general pasteboard — see `holds_image`.
#[cfg(target_os = "macos")]
fn has_image() -> bool {
    // A pool of its own: this runs on a worker thread, which has none.
    objc2::rc::autoreleasepool(|_| holds_image(&objc2_app_kit::NSPasteboard::generalPasteboard()))
}

/// Whether `pasteboard` holds an image, as PNG or TIFF — the types an image on
/// a Mac pasteboard comes in, from a screenshot, Preview or a browser's Copy
/// Image. Asked of the pasteboard's types, without reading the image.
#[cfg(target_os = "macos")]
fn holds_image(pasteboard: &objc2_app_kit::NSPasteboard) -> bool {
    use objc2_app_kit::{NSPasteboardTypePNG, NSPasteboardTypeTIFF};
    use objc2_foundation::NSArray;

    // SAFETY: AppKit's own type names, which live as long as the process.
    let (png, tiff) = unsafe { (NSPasteboardTypePNG, NSPasteboardTypeTIFF) };
    pasteboard
        .availableTypeFromArray(&NSArray::from_slice(&[png, tiff]))
        .is_some()
}

/// Not asked on Linux: X11 answers that through arboard's own connection, which
/// arboard does not lend out. There, an image alone on the clipboard pastes
/// nothing.
#[cfg(not(any(windows, target_os = "macos")))]
fn has_image() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_text_on_the_clipboard_is_an_empty_paste_not_an_error() {
        assert_eq!(text_from(Ok("ls -la\n".into())), Ok("ls -la\n".to_string()));
        assert_eq!(
            text_from(Err(arboard::Error::ContentNotAvailable)),
            Ok(String::new()),
            "an image alone, or nothing at all, is an answer"
        );
        for error in [
            arboard::Error::ClipboardOccupied,
            arboard::Error::ClipboardNotSupported,
            arboard::Error::ConversionFailure,
        ] {
            let read = text_from(Err(error));
            assert!(
                read.as_ref().is_err_and(|e| e.starts_with("could not read the clipboard")),
                "a clipboard that could not be read must say so: {read:?}"
            );
        }
    }

    #[test]
    fn the_answer_has_the_field_names_the_frontend_reads() {
        // src/lib/terminalRightClick.js reads `text`, `has_image` and — since
        // bundle 7, F7, which added the field — `files`.
        let value = serde_json::to_value(ClipboardContents {
            text: "hello".into(),
            has_image: true,
            files: vec!["/Users/me/a b.txt".into()],
        })
        .expect("serialises");
        assert_eq!(
            value,
            serde_json::json!({ "text": "hello", "has_image": true, "files": ["/Users/me/a b.txt"] })
        );
        let none = serde_json::to_value(ClipboardContents {
            text: String::new(),
            has_image: false,
            files: Vec::new(),
        })
        .expect("serialises");
        assert_eq!(none, serde_json::json!({ "text": "", "has_image": false, "files": [] }));
    }

    #[test]
    fn a_file_list_read_keeps_absolute_text_paths_and_a_failed_one_is_no_files() {
        #[cfg(windows)]
        let (a, b) = (r"C:\Users\me\a b.txt", r"\\server\share\x.txt");
        #[cfg(not(windows))]
        let (a, b) = ("/home/me/a b.txt", "/tmp/한글.txt");
        assert_eq!(
            paths_from(Ok(vec![PathBuf::from(a), PathBuf::from("relative/x.txt"), PathBuf::from(b)])),
            vec![a.to_string(), b.to_string()],
            "a relative path names no file the shell can find"
        );
        // text/uri-list's CRLF, split at the LF by arboard.
        assert_eq!(paths_from(Ok(vec![PathBuf::from(format!("{a}\r"))])), vec![a.to_string()]);
        for error in [
            arboard::Error::ContentNotAvailable,
            arboard::Error::ClipboardOccupied,
            arboard::Error::ConversionFailure,
        ] {
            assert_eq!(paths_from(Err(error)), Vec::<String>::new(), "no files, and the text still pastes");
        }
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStringExt;
            let not_utf8 = PathBuf::from(std::ffi::OsString::from_vec(b"/tmp/\xff.txt".to_vec()));
            assert_eq!(paths_from(Ok(vec![not_utf8])), Vec::<String>::new(), "not writable back as the same file");
        }
    }

    /// A pasteboard made with `pasteboardWithUniqueName`, released when it is
    /// dropped — at the end of the test, and also when an assertion fails
    /// first — so a failed run leaves no pasteboard in pboard until logout.
    #[cfg(target_os = "macos")]
    struct UniquePasteboard(objc2::rc::Retained<objc2_app_kit::NSPasteboard>);

    #[cfg(target_os = "macos")]
    impl UniquePasteboard {
        fn new() -> Self {
            Self(objc2_app_kit::NSPasteboard::pasteboardWithUniqueName())
        }
    }

    #[cfg(target_os = "macos")]
    impl std::ops::Deref for UniquePasteboard {
        type Target = objc2_app_kit::NSPasteboard;
        fn deref(&self) -> &Self::Target {
            &self.0
        }
    }

    #[cfg(target_os = "macos")]
    impl Drop for UniquePasteboard {
        fn drop(&mut self) {
            // SAFETY: `releaseGlobally` takes no arguments and returns nothing;
            // the pasteboard is not used after it.
            let () = unsafe { objc2::msg_send![&*self.0, releaseGlobally] };
        }
    }

    /// AC-F7-1: the macOS file read, against a pasteboard of its own — never
    /// the user's clipboard. File URLs are written as Finder writes them (one
    /// pasteboard item each), for real files in a directory of the test's own.
    /// (The Windows read asks the one, global clipboard, which a test may not
    /// write to; WINDOWS_VERIFICATION.md V79 checks it by hand.)
    #[cfg(target_os = "macos")]
    #[test]
    fn file_urls_on_the_pasteboard_are_read_back_as_absolute_paths() {
        use objc2::runtime::ProtocolObject;
        use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString, NSPasteboardWriting};
        use objc2_foundation::{NSArray, NSString, NSURL};

        // Removed when the test ends, a failing one too.
        let dir = crate::test_scratch::Scratch::at(format!("nexterm-clipboard-files-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("a directory of the test's own");
        // A space, and Hangul decomposed into jamo (NFD), as Finder names it.
        let names = ["a b.txt", "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}.txt"];
        let paths: Vec<PathBuf> = names.iter().map(|name| dir.join(name)).collect();
        for path in &paths {
            std::fs::write(path, b"").expect("a file of the test's own");
        }
        let urls: Vec<_> = paths
            .iter()
            .map(|path| NSURL::fileURLWithPath(&NSString::from_str(path.to_str().expect("UTF-8"))))
            .collect();
        let write = |pasteboard: &NSPasteboard, urls: &[&NSURL]| {
            let objects: Vec<&ProtocolObject<dyn NSPasteboardWriting>> =
                urls.iter().map(|url| ProtocolObject::from_ref(*url)).collect();
            pasteboard.clearContents();
            assert!(pasteboard.writeObjects(&NSArray::from_slice(&objects)), "written");
        };

        // Released when dropped, even if an assertion below fails.
        let pasteboard = UniquePasteboard::new();
        // SAFETY: AppKit's own type name, which lives as long as the process.
        let string = unsafe { NSPasteboardTypeString };

        pasteboard.clearContents();
        assert_eq!(files_on(&pasteboard), Vec::<String>::new(), "an empty pasteboard");

        write(&pasteboard, &urls.iter().map(|u| &**u).collect::<Vec<_>>());
        let read = files_on(&pasteboard);
        let expected: Vec<String> = paths.iter().map(|p| p.to_str().unwrap().to_string()).collect();
        assert_eq!(read, expected, "both files, in order, as absolute paths");
        assert!(read[0].ends_with("/a b.txt"), "the space kept, unquoted: quoting is the shell's");
        assert!(
            read[1].contains('\u{1112}') && !read[1].contains('\u{D55C}'),
            "the pasteboard gives the name as written, decomposed — dropPaths.js composes it"
        );

        // Finder's Copy also puts the names on as text; the files are still read.
        pasteboard.setString_forType(&NSString::from_str("a b.txt"), string);
        assert_eq!(files_on(&pasteboard), expected, "files beside text");

        // A Finder file reference, file:///.file/id=…, comes back as a path.
        let reference = urls[0].fileReferenceURL().expect("a reference to a real file");
        write(&pasteboard, &[&reference]);
        let canonical = std::fs::canonicalize(&paths[0]).expect("exists");
        assert_eq!(files_on(&pasteboard), vec![canonical.to_str().unwrap().to_string()], "resolved");

        // Text alone — even text that looks like a file URL — is no file.
        for text in ["echo hi", "file:///tmp/x.txt"] {
            pasteboard.clearContents();
            pasteboard.setString_forType(&NSString::from_str(text), string);
            assert_eq!(files_on(&pasteboard), Vec::<String>::new(), "text only: {text}");
        }
        // A web link, as a browser's Copy Link writes it, is no file either.
        let web = NSURL::URLWithString(&NSString::from_str("https://example.com/a.txt")).expect("a URL");
        write(&pasteboard, &[&web]);
        assert_eq!(files_on(&pasteboard), Vec::<String>::new(), "a web link");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The macOS probe, against a pasteboard of its own — never the user's
    /// clipboard. The data is not an image at all: the type is what counts,
    /// and nothing is decoded. (The Windows probe asks the one, global
    /// clipboard, which a test may not write to; WINDOWS_VERIFICATION.md V22
    /// checks it by hand.)
    #[cfg(target_os = "macos")]
    #[test]
    fn an_image_on_the_pasteboard_is_seen_by_its_type_alone() {
        use objc2::msg_send;
        use objc2_app_kit::{
            NSPasteboard, NSPasteboardTypePNG, NSPasteboardTypeString, NSPasteboardTypeTIFF,
        };
        use objc2_foundation::{NSData, NSString};

        let pasteboard = NSPasteboard::pasteboardWithUniqueName();
        // SAFETY: AppKit's own type names, which live as long as the process.
        let (string, png, tiff) =
            unsafe { (NSPasteboardTypeString, NSPasteboardTypePNG, NSPasteboardTypeTIFF) };

        pasteboard.clearContents();
        assert!(!holds_image(&pasteboard), "an empty pasteboard");
        pasteboard.setString_forType(&NSString::from_str("echo hi"), string);
        assert!(!holds_image(&pasteboard), "text alone is no image");
        for (kind, name) in [(png, "PNG"), (tiff, "TIFF")] {
            pasteboard.clearContents();
            pasteboard.setData_forType(Some(&NSData::with_bytes(b"never decoded")), kind);
            assert!(holds_image(&pasteboard), "{name}");
            pasteboard.setString_forType(&NSString::from_str("alt text"), string);
            assert!(holds_image(&pasteboard), "{name}, beside text");
        }

        // SAFETY: `releaseGlobally` takes no arguments and returns nothing; the
        // pasteboard is not used again.
        let () = unsafe { msg_send![&*pasteboard, releaseGlobally] };
    }

    #[test]
    fn a_write_is_refused_when_empty_or_over_128_kib_and_accepted_at_exactly_128_kib() {
        assert_eq!(MAX_WRITE_BYTES, 131_072);
        assert!(check_write("").is_err(), "an empty write would be a clear");
        assert_eq!(check_write("hi"), Ok(()));
        assert_eq!(check_write(&"a".repeat(131_072)), Ok(()), "exactly 128 KiB goes");
        assert!(check_write(&"a".repeat(131_073)).is_err(), "one byte more does not");
        // Bytes, not characters: 43,691 three-byte characters are 131,073 bytes.
        assert_eq!(check_write(&"한".repeat(43_690)), Ok(()));
        assert!(check_write(&"한".repeat(43_691)).is_err());
    }

    #[test]
    fn a_refusal_never_quotes_the_text() {
        let secret = "hunter2-the-program-wrote-this";
        let over = secret.repeat(131_072 / secret.len() + 1);
        assert!(over.len() > MAX_WRITE_BYTES);
        let reason = check_write(&over).expect_err("over the limit");
        assert!(!reason.contains(secret), "{reason}");
        assert!(!reason.contains("hunter2"), "{reason}");
        let reason = check_write("").expect_err("empty");
        assert!(!reason.is_empty());
    }

    #[test]
    fn the_command_refuses_before_it_opens_the_clipboard() {
        // Only refusals are asked for: a write the command accepted would land
        // on the user's own clipboard, which no test may touch.
        let secret = "do-not-echo-me";
        for text in [String::new(), secret.repeat(131_072 / secret.len() + 1)] {
            let reason = clipboard_write_text(text).expect_err("refused");
            assert!(!reason.contains(secret), "{reason}");
            assert!(!reason.starts_with("could not"), "refused by the check, not by the OS: {reason}");
        }
        assert!(
            KEPT.lock().unwrap_or_else(PoisonError::into_inner).is_none(),
            "a refused write never opened the clipboard"
        );
    }

    #[test]
    fn reading_the_real_clipboard_answers_or_says_why_it_cannot() {
        // Reads only — the clipboard is the user's. What it holds is not
        // asserted; that the platform calls run (AppKit's selectors, the Win32
        // format queries) without panicking is. A CI machine with no display
        // has no clipboard, and that has to be an error, not a panic.
        match clipboard_read() {
            Ok(contents) => {
                let _ = contents.has_image;
                assert!(
                    contents.files.iter().all(|path| Path::new(path).is_absolute()),
                    "only absolute paths go to the frontend"
                );
            }
            Err(e) => assert!(e.starts_with("could not"), "{e}"),
        }
    }
}
