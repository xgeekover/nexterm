//! The update commands (B7, plan step P2): what the page may ask about
//! in-app updates. Nothing here runs on its own — each is one call from the
//! page — and only [`update_install_and_restart`] installs or restarts: the
//! user's "Restart Now" in the restart warning (plan step P6) is the one
//! place that calls it.
//!
//! - [`update_status`]: what this build may do and how far an update has
//!   come ([`Status`]). Never fails, never asks anything.
//! - [`update_check`]: asks the endpoint whether there is a newer version.
//! - [`update_download`]: fetches what the check found. The plugin checks its
//!   signature against the build's key before handing the bytes back
//!   (`Update::download`, tauri-plugin-updater 2.12.0 updater.rs:680-750),
//!   and only bytes that passed are kept, in [`Session`], for the install.
//! - [`update_install_and_restart`]: installs those bytes and restarts.
//!
//! **Who may.** [`Updates`] (src/updater/mod.rs) decides first, before
//! anything is asked or run. A build without a key it can check a signature
//! with is refused `not-configured`, a platform NexTerm publishes nothing for
//! `unsupported-platform`, and a download or an install for a copy NexTerm
//! does not update itself (.deb, .rpm, the portable zip, a build from source)
//! `manual-install`. The plugin is reached only inside the closure
//! [`Updates::checking`] runs, and only a build it would run that closure for
//! registered the plugin ([`Updates::plugin`]). That matters:
//! `updater_builder` reads the plugin's managed state with `state()`
//! (tauri-plugin-updater lib.rs:86), which panics where the plugin was not
//! registered (tauri 2.11.5 lib.rs:735) — the shipped build, whose key is
//! empty, can never get there.
//!
//! **How far** ([`Session`], managed state): idle → checking → available →
//! downloading → ready → installing. A download needs what a check found
//! (`no-update` before one), an install needs a finished download
//! (`not-downloaded` before one), and nothing starts while a check, a
//! download or an install is running (`busy`). A check while an update is
//! ready asks nothing: the downloaded update waits for the restart. A failed
//! check, download or install goes back to where it started from.
//!
//! **Errors** are strings, as every command's here: one of [`Code`]'s codes,
//! then `": "` and the plugin's words when there are any —
//! `"download-failed: …"`. A download whose signature does not check out is
//! `bad-signature`. The browser mock (src/lib/ipc.js) rejects with the same
//! codes, and `updateErrorCode` there reads the code back out of either;
//! tests/adversarial/ipc_contract.test.js holds the two lists together.
//!
//! **Progress.** While downloading, [`PROGRESS_EVENT`]
//! (`"update-download-progress"`) carries a [`DownloadProgress`] —
//! `{ version, downloaded, total }`: the version being fetched, the bytes so
//! far, and the size the server announced (`null` when it announced none).
//! Sent when the whole percent changes, or each MiB when the size is
//! unknown ([`progress_step`]), so a download is about a hundred events, not
//! one per network chunk. [`update_status`] has the same two numbers, for a
//! page that starts listening half-way.
//!
//! **Installing and restarting** ([`after_install`]).
//! - Windows: the plugin's install starts the NSIS or MSI installer (passive)
//!   and ends the process itself, `std::process::exit(0)` (updater.rs:882),
//!   so `RunEvent::Exit` never runs. Just before, it runs the hook it was
//!   built with; NexTerm's ([`before_installer_exits`]) lets go of what
//!   `RunEvent::Exit` lets go of — the very same function,
//!   [`crate::release_on_exit`] — and then does Tauri's own cleanup, which is
//!   what the plugin's default hook did (lib.rs:120-123). The installer starts
//!   NexTerm again when it is done.
//!   The plugin runs that hook *before* it starts the installer
//!   (`ShellExecuteW`, updater.rs:849-879). Should the installer then fail to
//!   start, the install returns an error to an app that is already shut down
//!   for it (windows gone, the control API closed) and must not use Tauri's
//!   API again. So the hook marks the session ([`Session::cleaned_up`]), and
//!   an install that fails after it ends the process with
//!   [`INSTALLER_NOT_STARTED_EXIT_CODE`] instead of going back to `ready`
//!   (the download is not kept; the next start can check again). A failure
//!   before the hook (unpacking the download) changes nothing: still
//!   `ready`, `install-failed`, try again. A panic is taken the same way: one
//!   before the hook puts the download back (`ready`, [`Installing`]); one
//!   after it leaves the session `installing` and the command ends the
//!   process.
//! - macOS and Linux: the install replaces the app (the .app, the AppImage)
//!   and returns, and NexTerm restarts with `AppHandle::request_restart`
//!   (tauri 2.11.5 app.rs:615): it asks the event loop to exit, so
//!   `RunEvent::Exit` and its cleanup run as on any quit, and Tauri starts the
//!   new version once the loop has ended (app.rs:1434). Not `restart`: on the
//!   main thread it skips `RunEvent::Exit` and that cleanup altogether, and
//!   anywhere else it never returns, so this command would never answer.
//! - A panic in that last step, the restart after an install that went
//!   through, is not put back to `ready`: the new version is in place, and
//!   there is nothing to install again. The session stays `installing` until
//!   NexTerm is restarted, any further install is `busy`, and the command
//!   answers `install-failed`, although the install went through.

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::UpdaterExt;

use crate::updater::{InstallKind, Refusal, Updates};

/// The event the download's progress is sent on ([`DownloadProgress`]).
pub const PROGRESS_EVENT: &str = "update-download-progress";

/// Why a command refused or failed — the start of its error string.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Code {
    /// Refused by the build, before anything is asked ([`Refusal`]).
    Refused(Refusal),
    /// A download, with no update found by a check to download.
    NoUpdate,
    /// An install, with no finished download to install.
    NotDownloaded,
    /// A check, a download or an install is already running.
    Busy,
    /// The check did not get an answer from the endpoint, or not one it could read.
    CheckFailed,
    /// The download did not finish.
    DownloadFailed,
    /// The download finished, and its signature does not check out against
    /// the build's key: nothing of it is kept.
    BadSignature,
    /// The installer did not run, or failed.
    InstallFailed,
}

impl Code {
    /// Every code, in the order the page's list has them (src/lib/ipc.js
    /// `UPDATE_ERROR_CODES`).
    pub const ALL: [Code; 10] = [
        Code::Refused(Refusal::NotConfigured),
        Code::Refused(Refusal::UnsupportedPlatform),
        Code::Refused(Refusal::ManualInstall),
        Code::NoUpdate,
        Code::NotDownloaded,
        Code::Busy,
        Code::CheckFailed,
        Code::DownloadFailed,
        Code::BadSignature,
        Code::InstallFailed,
    ];

    /// The code as the page is given it.
    pub fn as_str(self) -> &'static str {
        match self {
            Code::Refused(refusal) => refusal.code(),
            Code::NoUpdate => "no-update",
            Code::NotDownloaded => "not-downloaded",
            Code::Busy => "busy",
            Code::CheckFailed => "check-failed",
            Code::DownloadFailed => "download-failed",
            Code::BadSignature => "bad-signature",
            Code::InstallFailed => "install-failed",
        }
    }
}

/// A refusal or a failure: its [`Code`], and the plugin's words when there are any.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateError {
    pub code: Code,
    pub detail: Option<String>,
}

impl UpdateError {
    fn new(code: Code) -> UpdateError {
        UpdateError { code, detail: None }
    }

    fn with(code: Code, detail: impl Into<String>) -> UpdateError {
        UpdateError { code, detail: Some(detail.into()) }
    }

    /// The error string the page is given: `"busy"`, `"check-failed: …"`.
    pub fn wire(&self) -> String {
        match &self.detail {
            Some(detail) => format!("{}: {detail}", self.code.as_str()),
            None => self.code.as_str().to_string(),
        }
    }
}

impl From<Refusal> for UpdateError {
    fn from(refusal: Refusal) -> UpdateError {
        UpdateError::new(Code::Refused(refusal))
    }
}

/// The code for a download the plugin failed: `bad-signature` for every way
/// the signature check can fail (updater.rs:1530-1553), `download-failed` for
/// the rest.
pub fn download_failure(error: &tauri_plugin_updater::Error) -> UpdateError {
    use tauri_plugin_updater::Error;
    let code = match error {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => Code::BadSignature,
        _ => Code::DownloadFailed,
    };
    UpdateError::with(code, error.to_string())
}

/// An update a check found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Offer<U> {
    /// The plugin's `Update` in the app; whatever stands for it in the tests.
    pub update: U,
    /// Its version, as latest.json announces it.
    pub version: String,
    /// Its release notes, if latest.json has some.
    pub notes: Option<String>,
}

/// Where an update is. The variants are [`Phase`]'s.
enum Stage<U> {
    Idle,
    /// The update found before, if any, put back if the check fails.
    Checking(Option<Offer<U>>),
    Available(Offer<U>),
    Downloading { offer: Offer<U>, downloaded: u64, total: Option<u64> },
    /// The bytes passed the signature check.
    Ready(Offer<U>, Arc<Vec<u8>>),
    Installing(Offer<U>, Arc<Vec<u8>>),
}

/// [`Stage`] as the page reads it (`state`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Idle,
    Checking,
    Available,
    Downloading,
    Ready,
    Installing,
}

/// How far an update has come, kept from one command to the next.
pub struct Session<U> {
    stage: Mutex<Stage<U>>,
    /// Set by the installer's hook ([`installer_exit_hook`]) once it has run:
    /// the app is shut down for the installer, for good.
    cleaned_up: Arc<AtomicBool>,
}

impl<U> Default for Session<U> {
    fn default() -> Self {
        Session { stage: Mutex::new(Stage::Idle), cleaned_up: Arc::new(AtomicBool::new(false)) }
    }
}

impl<U> Session<U> {
    /// Whether the installer's hook has run (Windows: the app was shut down
    /// for the installer). Never unset: nothing undoes that cleanup.
    pub fn cleaned_up(&self) -> bool {
        self.cleaned_up.load(Ordering::SeqCst)
    }

    /// What [`installer_exit_hook`] sets: shared by every updater the checks build.
    fn cleanup_marker(&self) -> Arc<AtomicBool> {
        self.cleaned_up.clone()
    }
}

/// How NexTerm ends when the installer could not be started after the app
/// was shut down for it (module docs): not 0, which the plugin's own exit
/// after starting the installer uses.
pub const INSTALLER_NOT_STARTED_EXIT_CODE: i32 = 1;

/// The session the app manages (main.rs).
pub type UpdateSession = Session<tauri_plugin_updater::Update>;

/// What [`update_status`] answers, and every command on success.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Status {
    /// How this copy was installed.
    pub kind: InstallKind,
    /// Whether NexTerm downloads and installs an update itself for `kind`;
    /// the others are only told, and offered the download page.
    pub in_app: bool,
    /// Whether this build carries a key and an endpoint. Without both,
    /// nothing is ever asked or downloaded.
    pub configured: bool,
    /// This build's key in latest.json, or `null` where NexTerm publishes nothing.
    pub target: Option<String>,
    /// The version running.
    pub current_version: String,
    pub state: Phase,
    /// The version found, from `available` on.
    pub version: Option<String>,
    /// Its release notes, if any.
    pub notes: Option<String>,
    /// Bytes downloaded: so far while downloading, all of them once ready.
    pub downloaded: u64,
    /// The size the server announced, if it did.
    pub total: Option<u64>,
}

/// A [`PROGRESS_EVENT`]'s payload.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DownloadProgress {
    pub version: String,
    pub downloaded: u64,
    pub total: Option<u64>,
}

/// One MiB: the progress step when the server announced no size.
const UNKNOWN_SIZE_STEP: u64 = 1024 * 1024;

/// The step `downloaded` is at: its whole percent of `total`, or how many
/// MiB when the size is unknown. A [`PROGRESS_EVENT`] is sent when it changes.
pub fn progress_step(downloaded: u64, total: Option<u64>) -> u64 {
    match total {
        Some(total) if total > 0 => downloaded.min(total).saturating_mul(100) / total,
        _ => downloaded / UNKNOWN_SIZE_STEP,
    }
}

/// What follows a successful install.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AfterInstall {
    /// macOS and Linux: the new version is in place; restart into it.
    Restart,
    /// Windows: the installer runs, closes NexTerm and starts it again; the
    /// plugin has already ended the process (updater.rs:882). Should a
    /// later plugin return instead, NexTerm exits — a restart would start
    /// the old copy beside the installer.
    Exit,
}

/// What follows a successful install on `os` (as `std::env::consts::OS` spells it).
pub fn after_install(os: &str) -> AfterInstall {
    if os == "windows" {
        AfterInstall::Exit
    } else {
        AfterInstall::Restart
    }
}

impl<U: Clone> Session<U> {
    /// Where things are, for the page.
    pub fn status(&self, updates: &Updates, current_version: &str) -> Status {
        let facts = updates.facts();
        let (state, offer, downloaded, total) = match &*self.stage.lock() {
            Stage::Idle => (Phase::Idle, None, 0, None),
            Stage::Checking(_) => (Phase::Checking, None, 0, None),
            Stage::Available(offer) => (Phase::Available, Some(offer.clone()), 0, None),
            Stage::Downloading { offer, downloaded, total } => {
                (Phase::Downloading, Some(offer.clone()), *downloaded, *total)
            }
            Stage::Ready(offer, bytes) => (Phase::Ready, Some(offer.clone()), bytes.len() as u64, Some(bytes.len() as u64)),
            Stage::Installing(offer, bytes) => {
                (Phase::Installing, Some(offer.clone()), bytes.len() as u64, Some(bytes.len() as u64))
            }
        };
        Status {
            kind: facts.kind,
            in_app: facts.kind.in_app(),
            configured: facts.configured,
            target: facts.target.clone(),
            current_version: current_version.to_string(),
            state,
            version: offer.as_ref().map(|o| o.version.clone()),
            notes: offer.and_then(|o| o.notes),
            downloaded,
            total,
        }
    }

    /// A chunk of `chunk` bytes arrived; the server announced `total`.
    /// Returns the bytes so far, and whether the step changed
    /// ([`progress_step`]), i.e. whether to send a [`PROGRESS_EVENT`].
    fn advance(&self, chunk: usize, announced: Option<u64>) -> Option<(u64, Option<u64>, bool)> {
        let mut stage = self.stage.lock();
        let Stage::Downloading { downloaded, total, .. } = &mut *stage else {
            return None;
        };
        let before = (*downloaded > 0).then(|| progress_step(*downloaded, *total));
        *downloaded = downloaded.saturating_add(chunk as u64);
        *total = announced;
        let now = progress_step(*downloaded, *total);
        Some((*downloaded, *total, before != Some(now)))
    }
}

/// [`Stage::Checking`] or [`Stage::Downloading`] until the work is done; put
/// back to `undo` if it is dropped first — the work panicked, or its future
/// was dropped — so a session is never stuck `busy`.
struct Running<'a, U> {
    session: &'a Session<U>,
    undo: Option<Stage<U>>,
}

impl<U> Running<'_, U> {
    /// Finished: what the session is now.
    fn finish(mut self, next: Stage<U>) {
        self.undo = None;
        *self.session.stage.lock() = next;
    }
}

impl<U> Drop for Running<'_, U> {
    fn drop(&mut self) {
        if let Some(undo) = self.undo.take() {
            *self.session.stage.lock() = undo;
        }
    }
}

/// [`Stage::Installing`] while the installer runs: put back to `ready` (the
/// same offer and download) if it is dropped armed — the install panicked,
/// or failed before the hook — so a session is never stuck `busy`. Not once
/// the installer's hook ran ([`Session::cleaned_up`]): the app is shut down
/// for the installer then, and is never `ready` again; and not once the
/// install went through ([`Installing::finish`]), whatever the restart does
/// (module docs).
struct Installing<'a, U> {
    session: &'a Session<U>,
    undo: Option<Stage<U>>,
}

impl<U> Installing<'_, U> {
    /// The install went through: `installing` until the restart.
    fn finish(mut self) {
        self.undo = None;
    }
}

impl<U> Drop for Installing<'_, U> {
    fn drop(&mut self) {
        if let Some(undo) = self.undo.take() {
            if !self.session.cleaned_up() {
                *self.session.stage.lock() = undo;
            }
        }
    }
}

/// [`update_check`]'s work. `ask` is the request to the endpoint, given the
/// build's target; it is called only when the build and the session allow a
/// check, and answers the update found (or `None`) or the plugin's words.
pub async fn check<U, F, Fut>(updates: &Updates, session: &Session<U>, ask: F) -> Result<(), UpdateError>
where
    U: Clone,
    F: FnOnce(&str) -> Fut,
    Fut: Future<Output = Result<Option<Offer<U>>, String>>,
{
    let begun = updates.checking(|target| {
        let mut stage = session.stage.lock();
        let previous = match &*stage {
            Stage::Checking(_) | Stage::Downloading { .. } | Stage::Installing(..) => {
                return Err(UpdateError::new(Code::Busy))
            }
            // Downloaded and waiting for the restart: nothing to ask.
            Stage::Ready(..) => return Ok(None),
            Stage::Idle => None,
            Stage::Available(offer) => Some(offer.clone()),
        };
        *stage = Stage::Checking(previous.clone());
        drop(stage);
        let running = Running { session, undo: Some(previous.map_or(Stage::Idle, Stage::Available)) };
        Ok(Some((running, ask(target))))
    })??;
    let Some((running, asking)) = begun else {
        return Ok(());
    };
    match asking.await {
        Ok(Some(offer)) => running.finish(Stage::Available(offer)),
        Ok(None) => running.finish(Stage::Idle),
        // `running` is dropped: the update found before, if any, is put back.
        Err(detail) => return Err(UpdateError::with(Code::CheckFailed, detail)),
    }
    Ok(())
}

/// [`update_download`]'s work. `fetch` downloads the update the check found
/// and checks its signature; it is called only for a kind NexTerm updates
/// itself, with an update found and nothing running. Its progress goes
/// through [`Session::advance`].
pub async fn download<U, F, Fut>(updates: &Updates, session: &Session<U>, fetch: F) -> Result<(), UpdateError>
where
    U: Clone,
    F: FnOnce(U) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, UpdateError>>,
{
    let begun = updates.installing(|_target| {
        let mut stage = session.stage.lock();
        let offer = match &*stage {
            Stage::Idle => return Err(UpdateError::new(Code::NoUpdate)),
            Stage::Checking(_) | Stage::Downloading { .. } | Stage::Installing(..) => {
                return Err(UpdateError::new(Code::Busy))
            }
            // Already downloaded: nothing to fetch.
            Stage::Ready(..) => return Ok(None),
            Stage::Available(offer) => offer.clone(),
        };
        // Every copy is made while the update is still `available`: one that
        // panicked after the stage is set, before `running` is there to undo
        // it, would leave the session `busy` for good.
        let update = offer.update.clone();
        let undo = Stage::Available(offer.clone());
        let next = Stage::Downloading { offer: offer.clone(), downloaded: 0, total: None };
        *stage = next;
        drop(stage);
        let running = Running { session, undo: Some(undo) };
        Ok(Some((running, offer, fetch(update))))
    })??;
    let Some((running, offer, fetching)) = begun else {
        return Ok(());
    };
    // On an error `running` is dropped, and the update is available again.
    let bytes = fetching.await?;
    running.finish(Stage::Ready(offer, Arc::new(bytes)));
    Ok(())
}

/// [`update_install_and_restart`]'s work. `install` runs the installer on
/// the downloaded bytes; `then` — the restart — runs only after it
/// succeeded. Neither runs for a kind NexTerm does not update itself, nor
/// without a finished download. An install that fails before the
/// installer's hook ran puts the download back (`ready`, try again); one
/// that fails after it calls `gone` — the end of the process in the app
/// ([`INSTALLER_NOT_STARTED_EXIT_CODE`]), since the app is already shut down
/// for the installer — and is never `ready` again (module docs). The same
/// holds for an install that panics: before the hook, the download is put
/// back ([`Installing`]); after it, the session stays `installing` and the
/// command's JoinError branch ends the process. A panic in `then`, after the
/// install went through, puts nothing back either: the session stays
/// `installing` until NexTerm is restarted, further installs are `busy`, and
/// the command answers `install-failed` although the install went through.
pub fn install<U, I, T, G>(updates: &Updates, session: &Session<U>, install: I, then: T, gone: G) -> Result<(), UpdateError>
where
    U: Clone,
    I: FnOnce(&U, &[u8]) -> Result<(), String>,
    T: FnOnce(),
    G: FnOnce(&str),
{
    let (installing, offer, bytes) = updates.installing(|_target| {
        let mut stage = session.stage.lock();
        let (offer, bytes) = match &*stage {
            Stage::Ready(offer, bytes) => (offer.clone(), bytes.clone()),
            Stage::Installing(..) => return Err(UpdateError::new(Code::Busy)),
            Stage::Idle | Stage::Checking(_) | Stage::Available(_) | Stage::Downloading { .. } => {
                return Err(UpdateError::new(Code::NotDownloaded))
            }
        };
        // Every copy is made while the session is still `ready`, as in
        // `download`: nothing is left to copy between the stage and its guard.
        let undo = Stage::Ready(offer.clone(), bytes.clone());
        let next = Stage::Installing(offer.clone(), bytes.clone());
        *stage = next;
        drop(stage);
        // Should `install` panic, dropping this puts the download back. Made
        // with the stage unlocked: its drop locks it.
        let installing = Installing { session, undo: Some(undo) };
        Ok((installing, offer, bytes))
    })??;
    if let Err(detail) = install(&offer.update, &bytes) {
        if session.cleaned_up() {
            // The hook ran, then the installer did not start: the app is shut
            // down and may not use Tauri's API again. No way back to `ready`
            // (`installing` puts nothing back now).
            gone(&detail);
            return Err(UpdateError::with(Code::InstallFailed, detail));
        }
        // The bytes are still good: the user may try again.
        drop(installing);
        return Err(UpdateError::with(Code::InstallFailed, detail));
    }
    installing.finish();
    then();
    Ok(())
}

/// The hook the plugin runs on Windows: `ran` set first, then `cleanup`.
fn installer_exit_hook(ran: Arc<AtomicBool>, cleanup: impl Fn() + Send + Sync + 'static) -> impl Fn() + Send + Sync + 'static {
    move || {
        ran.store(true, Ordering::SeqCst);
        cleanup();
    }
}

/// What the plugin runs on Windows after unpacking the download and before
/// it starts the installer and ends the process (`on_before_exit`,
/// updater.rs:849-879): what `RunEvent::Exit` does, then Tauri's cleanup, as
/// the plugin's own hook does (lib.rs:120-123) — the session marked first
/// (`ran`, [`Session::cleaned_up`]), so an installer that then fails to
/// start ends the process rather than leave it shut down and running.
fn before_installer_exits(app: &AppHandle, control: Arc<crate::control::Control>, ran: Arc<AtomicBool>) -> impl Fn() + Send + Sync + 'static {
    let app = app.clone();
    installer_exit_hook(ran, move || {
        crate::release_on_exit(&control);
        app.cleanup_before_exit();
    })
}

fn current_version(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

/// What this build may do about updates, and how far one has come.
#[tauri::command(rename_all = "snake_case")]
pub fn update_status(app: AppHandle, updates: State<'_, Updates>, session: State<'_, UpdateSession>) -> Status {
    session.inner().status(updates.inner(), &current_version(&app))
}

/// Ask the endpoint for a newer version. Answers the status: `available`
/// with the version found, or `idle` when there is none. Refused
/// `not-configured` or `unsupported-platform` without a request, `busy`
/// while something runs; `check-failed: …` when the endpoint did not answer
/// usably.
#[tauri::command(rename_all = "snake_case")]
pub async fn update_check(
    app: AppHandle,
    updates: State<'_, Updates>,
    session: State<'_, UpdateSession>,
    state: State<'_, crate::AppState>,
) -> Result<Status, String> {
    let (updates, session) = (updates.inner(), session.inner());
    let control = state.control.clone();
    let ran = session.cleanup_marker();
    check(updates, session, |target| {
        // Only reached in a build that registered the plugin (module docs).
        let built = app
            .updater_builder()
            .target(target)
            .on_before_exit(before_installer_exits(&app, control, ran))
            .build();
        async move {
            let updater = built.map_err(|e| e.to_string())?;
            let found = updater.check().await.map_err(|e| e.to_string())?;
            Ok(found.map(|update| Offer {
                version: update.version.clone(),
                notes: update.body.clone(),
                update,
            }))
        }
    })
    .await
    .map_err(|e| e.wire())?;
    Ok(session.status(updates, &current_version(&app)))
}

/// Download the update the check found, and have its signature checked.
/// Answers the status, `ready` on success; progress on [`PROGRESS_EVENT`].
/// Refused `not-configured`, `unsupported-platform`, `manual-install`,
/// `no-update` or `busy` without a request; `download-failed: …` or
/// `bad-signature: …` when it failed, and nothing of it is kept.
#[tauri::command(rename_all = "snake_case")]
pub async fn update_download(
    app: AppHandle,
    updates: State<'_, Updates>,
    session: State<'_, UpdateSession>,
) -> Result<Status, String> {
    let (updates, session) = (updates.inner(), session.inner());
    download(updates, session, |update| {
        let app = app.clone();
        async move {
            let version = update.version.clone();
            update
                .download(
                    |chunk, announced| {
                        if let Some((downloaded, total, step)) = session.advance(chunk, announced) {
                            if step {
                                let progress = DownloadProgress { version: version.clone(), downloaded, total };
                                let _ = app.emit(PROGRESS_EVENT, &progress);
                            }
                        }
                    },
                    || {},
                )
                .await
                .map_err(|e| download_failure(&e))
        }
    })
    .await
    .map_err(|e| e.wire())?;
    Ok(session.status(updates, &current_version(&app)))
}

/// Install the downloaded update and restart NexTerm into it — the user's
/// "Restart Now", after the page's own unsaved-changes guard and scrollback
/// save (plan step P6). Refused `not-configured`, `unsupported-platform`,
/// `manual-install`, `not-downloaded` or `busy` without running anything;
/// `install-failed: …` when the installer failed, and the download is kept
/// for another try — unless the app was already shut down for the Windows
/// installer, which then could not be started: NexTerm ends instead
/// ([`INSTALLER_NOT_STARTED_EXIT_CODE`], module docs).
#[tauri::command(rename_all = "snake_case")]
pub async fn update_install_and_restart(app: AppHandle) -> Result<(), String> {
    // Read now: after the hook, no Tauri API may be used to reach it.
    let cleaned_up = app.state::<UpdateSession>().cleanup_marker();
    // Off the async workers: an install unpacks and moves a whole app.
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let updates = worker.state::<Updates>();
        let session = worker.state::<UpdateSession>();
        install(
            updates.inner(),
            session.inner(),
            |update, bytes| update.install(bytes).map_err(|e| e.to_string()),
            || match after_install(std::env::consts::OS) {
                AfterInstall::Restart => worker.request_restart(),
                AfterInstall::Exit => worker.exit(0),
            },
            |_| std::process::exit(INSTALLER_NOT_STARTED_EXIT_CODE),
        )
    })
    .await
    .map_err(|e| {
        // The install panicked: ended too if the app was shut down for it.
        // Otherwise `install` put the download back (`ready`), unless it was
        // the restart that panicked, after the install went through: then the
        // session stays `installing` (module docs), and this is still said.
        if cleaned_up.load(Ordering::SeqCst) {
            std::process::exit(INSTALLER_NOT_STARTED_EXIT_CODE);
        }
        UpdateError::with(Code::InstallFailed, e.to_string()).wire()
    })?
    .map_err(|e| e.wire())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::updater::tests::{plugin_config, probe, well_formed_pubkey};
    use std::cell::Cell;
    use std::rc::Rc;
    use tauri::utils::config::BundleType;

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct Fake(&'static str);

    /// An update whose copying can be made to panic: with its fuse at
    /// `Some(n)`, the nth clone from then on does, and every one after it
    /// until the fuse is off (`None`). [`Session::status`] copies too, so a
    /// test turns the fuse off before it reads the state.
    struct Fused(Rc<Cell<Option<u32>>>);

    impl Clone for Fused {
        fn clone(&self) -> Fused {
            match self.0.get() {
                Some(1) => panic!("the offer could not be copied"),
                Some(n) => self.0.set(Some(n - 1)),
                None => {}
            }
            Fused(self.0.clone())
        }
    }

    fn fused_offer(fuse: &Rc<Cell<Option<u32>>>) -> Offer<Fused> {
        Offer { update: Fused(fuse.clone()), version: "2.0.0".into(), notes: None }
    }

    /// More clones than an install or a download makes: the bound of the
    /// tests that let each one panic in turn.
    const CLONES_AT_MOST: u32 = 20;

    fn offer(version: &'static str) -> Offer<Fake> {
        Offer { update: Fake(version), version: version.to_string(), notes: Some(format!("notes {version}")) }
    }

    /// A build with a key, installed as `bundle`, on Windows (NSIS, MSI,
    /// .deb-less) or Linux (.deb, .rpm).
    fn configured(bundle: BundleType, marker: bool) -> Updates {
        let os = match bundle {
            BundleType::Deb | BundleType::Rpm | BundleType::AppImage => "linux",
            _ => "windows",
        };
        let appimage = bundle == BundleType::AppImage;
        Updates::new(Some(&plugin_config(&well_formed_pubkey())), &probe(Some(bundle), marker, false, appimage), os, "x86_64")
    }

    fn shipped_key(pubkey: &str) -> Updates {
        Updates::new(Some(&plugin_config(pubkey)), &probe(Some(BundleType::Nsis), false, false, false), "windows", "x86_64")
    }

    /// The manual kinds, configured: .deb, .rpm, the portable zip, a build from source.
    fn manual_kinds() -> Vec<Updates> {
        let config = plugin_config(&well_formed_pubkey());
        vec![
            configured(BundleType::Deb, false),
            configured(BundleType::Rpm, false),
            configured(BundleType::Nsis, true),
            configured(BundleType::Msi, true),
            Updates::new(Some(&config), &probe(None, false, false, false), "windows", "x86_64"),
        ]
    }

    fn block_on<F: Future>(f: F) -> F::Output {
        tauri::async_runtime::block_on(f)
    }

    fn state<U: Clone>(updates: &Updates, session: &Session<U>) -> Phase {
        session.status(updates, "1.0.0").state
    }

    /// Puts `session` where `stage` says, as the commands would have.
    fn at(session: &Session<Fake>, stage: Stage<Fake>) {
        *session.stage.lock() = stage;
    }

    fn ready(version: &'static str) -> Stage<Fake> {
        Stage::Ready(offer(version), Arc::new(vec![1, 2, 3]))
    }

    /// Counts what the endpoint, the download and the installer were asked.
    #[derive(Default)]
    struct Calls {
        asked: Cell<u32>,
        fetched: Cell<u32>,
        installed: Cell<u32>,
        restarted: Cell<u32>,
        /// How often the process would have been ended (`install`'s `gone`).
        ended: Cell<u32>,
    }

    impl Calls {
        async fn check(&self, updates: &Updates, session: &Session<Fake>, answer: Result<Option<Offer<Fake>>, String>) -> Result<(), UpdateError> {
            check(updates, session, |_| {
                self.asked.set(self.asked.get() + 1);
                async move { answer }
            })
            .await
        }

        async fn download(&self, updates: &Updates, session: &Session<Fake>, answer: Result<Vec<u8>, UpdateError>) -> Result<(), UpdateError> {
            download(updates, session, |_| {
                self.fetched.set(self.fetched.get() + 1);
                async move { answer }
            })
            .await
        }

        fn install(&self, updates: &Updates, session: &Session<Fake>, answer: Result<(), String>) -> Result<(), UpdateError> {
            install(
                updates,
                session,
                |_, _| {
                    self.installed.set(self.installed.get() + 1);
                    answer
                },
                || self.restarted.set(self.restarted.get() + 1),
                |_| self.ended.set(self.ended.get() + 1),
            )
        }

        fn total(&self) -> u32 {
            self.asked.get() + self.fetched.get() + self.installed.get() + self.restarted.get() + self.ended.get()
        }
    }

    fn code(result: Result<(), UpdateError>) -> &'static str {
        result.expect_err("refused").code.as_str()
    }

    /// AC3: with the key empty (or a placeholder) a check answers
    /// `not-configured` and nothing is asked; nor is anything downloaded or
    /// installed, whatever the session holds.
    #[test]
    fn update_check_unconfigured_is_not_configured_without_a_request() {
        for pubkey in ["", "REPLACE_ME"] {
            let updates = shipped_key(pubkey);
            let session = Session::<Fake>::default();
            let calls = Calls::default();
            assert_eq!(code(block_on(calls.check(&updates, &session, Ok(Some(offer("9.9.9")))))), "not-configured");
            for stage in [Stage::Available(offer("9.9.9")), ready("9.9.9")] {
                at(&session, stage);
                assert_eq!(code(block_on(calls.download(&updates, &session, Ok(vec![0])))), "not-configured");
                assert_eq!(code(calls.install(&updates, &session, Ok(()))), "not-configured");
            }
            assert_eq!(calls.total(), 0, "{pubkey:?}: something was asked, fetched, installed or restarted");
            let status = session.status(&updates, "1.0.0");
            assert!(!status.configured);
            assert_eq!(UpdateError::from(Refusal::NotConfigured).wire(), "not-configured");
        }
    }

    /// The shipped tauri.conf.json, read as main.rs reads it: not configured,
    /// and a check asks nothing.
    #[test]
    fn update_check_with_the_shipped_config_asks_nothing() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json");
        let conf: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let updates = Updates::new(conf.pointer("/plugins/updater"), &probe(Some(BundleType::Msi), false, false, false), "windows", "x86_64");
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        assert_eq!(code(block_on(calls.check(&updates, &session, Ok(None)))), "not-configured");
        assert_eq!(calls.total(), 0);
    }

    #[test]
    fn update_unsupported_platform_asks_nothing() {
        let config = plugin_config(&well_formed_pubkey());
        let intel_mac = Updates::new(Some(&config), &probe(Some(BundleType::App), false, true, false), "macos", "x86_64");
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        assert_eq!(code(block_on(calls.check(&intel_mac, &session, Ok(None)))), "unsupported-platform");
        at(&session, Stage::Available(offer("2.0.0")));
        assert_eq!(code(block_on(calls.download(&intel_mac, &session, Ok(vec![0])))), "unsupported-platform");
        at(&session, ready("2.0.0"));
        assert_eq!(code(calls.install(&intel_mac, &session, Ok(()))), "unsupported-platform");
        assert_eq!(calls.total(), 0);
    }

    /// AC3: .deb, .rpm, the portable zip and a build from source check (and
    /// are told), but a download and an install are refused `manual-install`
    /// without fetching, installing or restarting.
    #[test]
    fn update_download_and_install_refuse_manual_kinds() {
        for updates in manual_kinds() {
            let kind = updates.facts().kind;
            let session = Session::<Fake>::default();
            let calls = Calls::default();
            assert_eq!(block_on(calls.check(&updates, &session, Ok(Some(offer("2.0.0"))))), Ok(()), "{kind:?}");
            assert_eq!(calls.asked.get(), 1, "{kind:?}: a manual kind is still told");
            assert_eq!(state(&updates, &session), Phase::Available);
            assert_eq!(code(block_on(calls.download(&updates, &session, Ok(vec![0])))), "manual-install", "{kind:?}");
            at(&session, ready("2.0.0"));
            assert_eq!(code(calls.install(&updates, &session, Ok(()))), "manual-install", "{kind:?}");
            assert_eq!((calls.fetched.get(), calls.installed.get(), calls.restarted.get()), (0, 0, 0), "{kind:?}");
            assert!(!session.status(&updates, "1.0.0").in_app);
        }
    }

    /// AC3: an install with no finished download is refused `not-downloaded`
    /// — before any check, with an update found, while it downloads — and
    /// nothing is installed or restarted.
    #[test]
    fn update_install_refuses_a_not_yet_downloaded_update() {
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        for stage in [
            Stage::Idle,
            Stage::Checking(None),
            Stage::Checking(Some(offer("2.0.0"))),
            Stage::Available(offer("2.0.0")),
            Stage::Downloading { offer: offer("2.0.0"), downloaded: 10, total: Some(100) },
        ] {
            at(&session, stage);
            let before = state(&updates, &session);
            assert_eq!(code(calls.install(&updates, &session, Ok(()))), "not-downloaded", "{before:?}");
            assert_eq!(state(&updates, &session), before, "a refusal changes nothing");
        }
        at(&session, Stage::Installing(offer("2.0.0"), Arc::new(vec![1])));
        assert_eq!(code(calls.install(&updates, &session, Ok(()))), "busy");
        assert_eq!((calls.installed.get(), calls.restarted.get()), (0, 0));
    }

    /// A download with nothing found is `no-update`; one while something
    /// runs is `busy`; one with the update already downloaded fetches nothing.
    #[test]
    fn update_download_needs_an_update_found_and_nothing_running() {
        let updates = configured(BundleType::Msi, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        assert_eq!(code(block_on(calls.download(&updates, &session, Ok(vec![0])))), "no-update");
        for stage in [
            Stage::Checking(None),
            Stage::Downloading { offer: offer("2.0.0"), downloaded: 0, total: None },
            Stage::Installing(offer("2.0.0"), Arc::new(vec![1])),
        ] {
            at(&session, stage);
            assert_eq!(code(block_on(calls.download(&updates, &session, Ok(vec![0])))), "busy");
        }
        at(&session, ready("2.0.0"));
        assert_eq!(block_on(calls.download(&updates, &session, Ok(vec![9]))), Ok(()));
        assert_eq!(calls.fetched.get(), 0, "fetched again");
        assert_eq!(session.status(&updates, "1.0.0").downloaded, 3, "the first download's bytes are kept");
    }

    /// idle → available → ready → installed and restarted, each step
    /// called exactly once, and the restart only after the install.
    #[test]
    fn update_check_download_install_and_restart_in_order() {
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        let order = std::cell::RefCell::new(Vec::new());
        assert_eq!(state(&updates, &session), Phase::Idle);

        block_on(check(&updates, &session, |target| {
            order.borrow_mut().push(format!("ask {target}"));
            async { Ok(Some(offer("2.0.0"))) }
        }))
        .unwrap();
        let status = session.status(&updates, "1.0.0");
        assert_eq!((status.state, status.version.as_deref(), status.notes.as_deref()), (Phase::Available, Some("2.0.0"), Some("notes 2.0.0")));

        block_on(download(&updates, &session, |update| {
            order.borrow_mut().push(format!("fetch {}", update.0));
            async { Ok(vec![7; 5]) }
        }))
        .unwrap();
        let status = session.status(&updates, "1.0.0");
        assert_eq!((status.state, status.downloaded, status.total), (Phase::Ready, 5, Some(5)));

        install(
            &updates,
            &session,
            |update, bytes| {
                order.borrow_mut().push(format!("install {} {}", update.0, bytes.len()));
                Ok(())
            },
            || order.borrow_mut().push("restart".into()),
            |_| order.borrow_mut().push("ended".into()),
        )
        .unwrap();
        assert_eq!(state(&updates, &session), Phase::Installing);
        assert_eq!(*order.borrow(), ["ask windows-x86_64-nsis", "fetch 2.0.0", "install 2.0.0 5", "restart"]);
    }

    /// A failed install restarts nothing and keeps the download for another try.
    #[test]
    fn update_install_failure_restarts_nothing() {
        let updates = configured(BundleType::AppImage, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        at(&session, ready("2.0.0"));
        let err = calls.install(&updates, &session, Err("disk full".into())).unwrap_err();
        assert_eq!(err.wire(), "install-failed: disk full");
        assert_eq!((calls.installed.get(), calls.restarted.get()), (1, 0));
        assert_eq!(state(&updates, &session), Phase::Ready);
        assert_eq!(calls.install(&updates, &session, Ok(())), Ok(()));
        assert_eq!((calls.installed.get(), calls.restarted.get()), (2, 1));
        assert_eq!(calls.ended.get(), 0, "an install that failed before the hook ended the process");
    }

    /// Review A-R1. Windows: the plugin runs NexTerm's hook (what
    /// `RunEvent::Exit` does, and Tauri's cleanup) before it starts the
    /// installer. If the installer then does not start, the app is already
    /// shut down: the process is ended (`gone`), never put back to `ready`
    /// with an install-failed nobody could see.
    #[test]
    fn update_install_failing_after_the_hook_ran_ends_the_process_not_ready() {
        use std::sync::atomic::AtomicU32;
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        at(&session, ready("2.0.0"));
        assert!(!session.cleaned_up(), "a new session is not cleaned up");
        // The hook as update_check builds it, the cleanup counted: it sees
        // the session already marked when it runs.
        let cleanups = Arc::new(AtomicU32::new(0));
        let marked_first = Arc::new(AtomicBool::new(false));
        let hook = {
            let (cleanups, marked_first, ran) = (cleanups.clone(), marked_first.clone(), session.cleanup_marker());
            installer_exit_hook(session.cleanup_marker(), move || {
                marked_first.store(ran.load(Ordering::SeqCst), Ordering::SeqCst);
                cleanups.fetch_add(1, Ordering::SeqCst);
            })
        };
        let order = std::cell::RefCell::new(Vec::<String>::new());
        let err = install(
            &updates,
            &session,
            |update, _| {
                // The plugin: unpack, run the hook, then ShellExecuteW fails.
                order.borrow_mut().push(format!("install {}", update.0));
                hook();
                Err("the installer could not be started".to_string())
            },
            || order.borrow_mut().push("restart".into()),
            |detail| order.borrow_mut().push(format!("ended: {detail}")),
        )
        .unwrap_err();
        assert_eq!(*order.borrow(), ["install 2.0.0", "ended: the installer could not be started"], "the process is not ended");
        assert_eq!(cleanups.load(Ordering::SeqCst), 1);
        assert!(marked_first.load(Ordering::SeqCst), "the session is marked after the cleanup, not before");
        assert!(session.cleaned_up());
        assert_eq!(err.wire(), "install-failed: the installer could not be started");
        assert_ne!(state(&updates, &session), Phase::Ready, "back to ready in a shut-down app");
        assert_eq!(state(&updates, &session), Phase::Installing);
        // Nothing more runs in it: another Restart Now is refused, and ends nothing twice.
        let calls = Calls::default();
        assert_eq!(code(calls.install(&updates, &session, Ok(()))), "busy");
        assert_eq!(calls.total(), 0);
        assert_eq!(INSTALLER_NOT_STARTED_EXIT_CODE, 1, "not 0, the plugin's exit after starting the installer");
    }

    /// Review A-R1, the other side: an install that fails before the hook
    /// (the download could not be unpacked) leaves the app as it was —
    /// `ready`, `install-failed`, the download kept — and ends nothing.
    #[test]
    fn update_install_failing_before_the_hook_stays_ready_and_ends_nothing() {
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        at(&session, ready("2.0.0"));
        let err = calls.install(&updates, &session, Err("the download could not be unpacked".into())).unwrap_err();
        assert_eq!(err.wire(), "install-failed: the download could not be unpacked");
        assert_eq!(state(&updates, &session), Phase::Ready, "the download was not kept");
        assert_eq!((calls.installed.get(), calls.restarted.get(), calls.ended.get()), (1, 0, 0), "the process was ended");
        assert!(!session.cleaned_up());
        // And it can be tried again.
        assert_eq!(calls.install(&updates, &session, Ok(())), Ok(()));
        assert_eq!((calls.installed.get(), calls.restarted.get(), calls.ended.get()), (2, 1, 0));
    }

    /// F-B4: an install that panics before the installer's hook (in the
    /// plugin's unpacking, say) is not left `installing`, busy for good: it
    /// goes back to `ready` with the same offer and download, as a failure
    /// there does. Nothing restarts and nothing is ended.
    #[test]
    fn update_install_panicking_before_the_hook_goes_back_to_ready() {
        use std::panic::{catch_unwind, AssertUnwindSafe};
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        at(&session, ready("2.0.0"));
        let panicked = catch_unwind(AssertUnwindSafe(|| {
            install(
                &updates,
                &session,
                |_, _| {
                    calls.installed.set(calls.installed.get() + 1);
                    panic!("the download could not be unpacked")
                },
                || calls.restarted.set(calls.restarted.get() + 1),
                |_| calls.ended.set(calls.ended.get() + 1),
            )
        }));
        assert!(panicked.is_err(), "the install did not panic");
        assert!(!session.cleaned_up());
        let status = session.status(&updates, "1.0.0");
        assert_eq!(status.state, Phase::Ready, "left {:?}: busy until NexTerm restarts", status.state);
        assert_eq!((status.version.as_deref(), status.downloaded), (Some("2.0.0"), 3), "not the same offer and download");
        assert_eq!((calls.installed.get(), calls.restarted.get(), calls.ended.get()), (1, 0, 0));
        // Not busy: Restart Now can be tried again, on the same bytes.
        let again = std::cell::RefCell::new(Vec::<String>::new());
        let tried = install(
            &updates,
            &session,
            |update, bytes| {
                again.borrow_mut().push(format!("install {} {bytes:?}", update.0));
                Ok(())
            },
            || again.borrow_mut().push("restart".into()),
            |_| again.borrow_mut().push("ended".into()),
        );
        assert_eq!(tried, Ok(()));
        assert_eq!(*again.borrow(), ["install 2.0.0 [1, 2, 3]", "restart"]);
    }

    /// F-B4, the A-R1 side: a panic after the hook ran (the app is shut down
    /// for the installer) never puts the session back to `ready`. It stays
    /// `installing`, another Restart Now is busy, and the command's own
    /// JoinError branch ends the process.
    #[test]
    fn update_install_panicking_after_the_hook_is_never_ready_again() {
        use std::panic::{catch_unwind, AssertUnwindSafe};
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        at(&session, ready("2.0.0"));
        let hook = installer_exit_hook(session.cleanup_marker(), || {});
        let panicked = catch_unwind(AssertUnwindSafe(|| {
            install(
                &updates,
                &session,
                |_, _| {
                    calls.installed.set(calls.installed.get() + 1);
                    hook();
                    panic!("the installer could not be started")
                },
                || calls.restarted.set(calls.restarted.get() + 1),
                |_| calls.ended.set(calls.ended.get() + 1),
            )
        }));
        assert!(panicked.is_err(), "the install did not panic");
        assert!(session.cleaned_up());
        assert_ne!(state(&updates, &session), Phase::Ready, "back to ready in a shut-down app");
        assert_eq!(state(&updates, &session), Phase::Installing);
        // `gone` is for an error install answers; a panic never answers.
        assert_eq!((calls.installed.get(), calls.restarted.get(), calls.ended.get()), (1, 0, 0));
        assert_eq!(code(calls.install(&updates, &session, Ok(()))), "busy");
        assert_eq!(calls.installed.get(), 1, "a second install ran");
        // The panic reaches update_install_and_restart as a JoinError, which
        // ends the process when the hook ran. A Windows checkout has CRLF
        // line endings, and include_str! keeps them.
        let src = include_str!("update.rs").replace("\r\n", "\n");
        let production = &src[..src.find("\n#[cfg(test)]").expect("update.rs's tests")];
        let command = &production[production.find("pub async fn update_install_and_restart(").unwrap()..];
        let joined = &command[command.find(".await\n    .map_err(|e| {").expect("the JoinError branch")..];
        assert!(
            joined.contains("if cleaned_up.load(Ordering::SeqCst) {\n            std::process::exit(INSTALLER_NOT_STARTED_EXIT_CODE);"),
            "{joined}"
        );
    }

    /// F-C2: every copy of the offer is made before the session is
    /// `installing`, so a copy that panics — whichever it is — leaves it
    /// `ready`, never `installing` with nobody to put it back (busy for
    /// good). The installer did not run, and Restart Now can be tried again.
    #[test]
    fn update_install_with_an_offer_that_cannot_be_copied_stays_ready() {
        use std::panic::{catch_unwind, AssertUnwindSafe};
        let updates = configured(BundleType::Nsis, false);
        let mut panics = 0;
        let mut completed = false;
        for n in 1..=CLONES_AT_MOST {
            let fuse = Rc::new(Cell::new(None));
            let session = Session::<Fused>::default();
            *session.stage.lock() = Stage::Ready(fused_offer(&fuse), Arc::new(vec![1, 2, 3]));
            let calls = Calls::default();
            let restart_now = || {
                install(
                    &updates,
                    &session,
                    |_, _| {
                        calls.installed.set(calls.installed.get() + 1);
                        Ok(())
                    },
                    || calls.restarted.set(calls.restarted.get() + 1),
                    |_| calls.ended.set(calls.ended.get() + 1),
                )
            };
            fuse.set(Some(n));
            let first = catch_unwind(AssertUnwindSafe(restart_now));
            fuse.set(None);
            if let Ok(answer) = first {
                assert_eq!(answer, Ok(()), "an install that copied everything");
                completed = true;
                break;
            }
            panics += 1;
            let left = state(&updates, &session);
            assert_eq!(left, Phase::Ready, "copy {n} panicked and left {left:?}: busy until NexTerm restarts");
            assert_eq!(calls.total(), 0, "copy {n} panicked and something ran");
            assert_eq!(restart_now(), Ok(()), "copy {n}: Restart Now cannot be tried again");
            assert_eq!((calls.installed.get(), calls.restarted.get(), calls.ended.get()), (1, 1, 0));
        }
        assert!(completed, "no install went through in {CLONES_AT_MOST} tries");
        assert!(panics > 0, "no copy panicked: nothing was tested");
    }

    /// F-C2, the same for a download: whichever copy of the offer panics,
    /// the update is still `available`, nothing was fetched, and the download
    /// can be tried again.
    #[test]
    fn update_download_with_an_offer_that_cannot_be_copied_stays_available() {
        use std::panic::{catch_unwind, AssertUnwindSafe};
        let updates = configured(BundleType::Nsis, false);
        let mut panics = 0;
        let mut completed = false;
        for n in 1..=CLONES_AT_MOST {
            let fuse = Rc::new(Cell::new(None));
            let session = Session::<Fused>::default();
            *session.stage.lock() = Stage::Available(fused_offer(&fuse));
            let calls = Calls::default();
            let fetch_it = || {
                block_on(download(&updates, &session, |_| {
                    calls.fetched.set(calls.fetched.get() + 1);
                    async { Ok(vec![7; 5]) }
                }))
            };
            fuse.set(Some(n));
            let first = catch_unwind(AssertUnwindSafe(fetch_it));
            fuse.set(None);
            if let Ok(answer) = first {
                assert_eq!(answer, Ok(()), "a download that copied everything");
                completed = true;
                break;
            }
            panics += 1;
            let left = state(&updates, &session);
            assert_eq!(left, Phase::Available, "copy {n} panicked and left {left:?}: busy until NexTerm restarts");
            assert_eq!(calls.total(), 0, "copy {n} panicked and something was fetched");
            assert_eq!(fetch_it(), Ok(()), "copy {n}: the download cannot be tried again");
            assert_eq!(calls.fetched.get(), 1);
            let status = session.status(&updates, "1.0.0");
            assert_eq!((status.state, status.downloaded, status.version.as_deref()), (Phase::Ready, 5, Some("2.0.0")));
        }
        assert!(completed, "no download went through in {CLONES_AT_MOST} tries");
        assert!(panics > 0, "no copy panicked: nothing was tested");
    }

    /// F-C4, as the module docs say it: a panic in the restart, after the
    /// install went through, is not put back. The session stays `installing`
    /// (the new version is in place: there is nothing to install again) until
    /// NexTerm is restarted, another Restart Now is `busy`, and nothing is
    /// ended: the app was not shut down for an installer.
    #[test]
    fn update_install_panicking_in_the_restart_stays_installing() {
        use std::panic::{catch_unwind, AssertUnwindSafe};
        let updates = configured(BundleType::AppImage, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        at(&session, ready("2.0.0"));
        let panicked = catch_unwind(AssertUnwindSafe(|| {
            install(
                &updates,
                &session,
                |_, _| {
                    calls.installed.set(calls.installed.get() + 1);
                    Ok(())
                },
                || panic!("the restart could not be asked for"),
                |_| calls.ended.set(calls.ended.get() + 1),
            )
        }));
        assert!(panicked.is_err(), "the restart did not panic");
        assert_eq!(state(&updates, &session), Phase::Installing);
        assert!(!session.cleaned_up(), "taken for an app shut down for an installer");
        assert_eq!((calls.installed.get(), calls.ended.get()), (1, 0));
        assert_eq!(code(calls.install(&updates, &session, Ok(()))), "busy");
        assert_eq!((calls.installed.get(), calls.restarted.get(), calls.ended.get()), (1, 0, 0), "a second install ran");
    }

    /// A failed check puts back what was found before; a failed download
    /// leaves the update available, with nothing kept.
    #[test]
    fn update_failures_go_back_to_where_they_started() {
        let updates = configured(BundleType::Msi, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        let err = block_on(calls.check(&updates, &session, Err("offline".into()))).unwrap_err();
        assert_eq!(err.wire(), "check-failed: offline");
        assert_eq!(state(&updates, &session), Phase::Idle);

        block_on(calls.check(&updates, &session, Ok(Some(offer("2.0.0"))))).unwrap();
        block_on(calls.check(&updates, &session, Err("offline".into()))).unwrap_err();
        let status = session.status(&updates, "1.0.0");
        assert_eq!((status.state, status.version.as_deref()), (Phase::Available, Some("2.0.0")));

        let bad = UpdateError::with(Code::BadSignature, "no");
        assert_eq!(block_on(calls.download(&updates, &session, Err(bad.clone()))), Err(bad));
        let status = session.status(&updates, "1.0.0");
        assert_eq!((status.state, status.downloaded), (Phase::Available, 0));

        // A check that finds nothing newer forgets the old offer.
        block_on(calls.check(&updates, &session, Ok(None))).unwrap();
        assert_eq!(session.status(&updates, "1.0.0").version, None);
    }

    /// A check while a downloaded update waits for the restart asks nothing.
    #[test]
    fn update_check_while_ready_asks_nothing() {
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        let calls = Calls::default();
        at(&session, ready("2.0.0"));
        assert_eq!(block_on(calls.check(&updates, &session, Ok(Some(offer("3.0.0"))))), Ok(()));
        assert_eq!(calls.asked.get(), 0);
        assert_eq!(session.status(&updates, "1.0.0").version.as_deref(), Some("2.0.0"));
        for stage in [Stage::Checking(None), Stage::Downloading { offer: offer("2.0.0"), downloaded: 0, total: None }] {
            at(&session, stage);
            assert_eq!(code(block_on(calls.check(&updates, &session, Ok(None)))), "busy");
        }
        assert_eq!(calls.asked.get(), 0);
    }

    /// A check or a download whose future is dropped half-way (or panics)
    /// does not leave the session `busy` for good.
    #[test]
    fn update_dropped_work_is_not_stuck_busy() {
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        at(&session, Stage::Available(offer("2.0.0")));
        let pending = check(&updates, &session, |_| std::future::pending::<Result<Option<Offer<Fake>>, String>>());
        let mut pending = Box::pin(pending);
        let waker = std::task::Waker::noop();
        assert!(pending.as_mut().poll(&mut std::task::Context::from_waker(waker)).is_pending());
        assert_eq!(state(&updates, &session), Phase::Checking);
        drop(pending);
        assert_eq!(state(&updates, &session), Phase::Available);

        let pending = download(&updates, &session, |_| std::future::pending::<Result<Vec<u8>, UpdateError>>());
        let mut pending = Box::pin(pending);
        assert!(pending.as_mut().poll(&mut std::task::Context::from_waker(waker)).is_pending());
        assert_eq!(state(&updates, &session), Phase::Downloading);
        drop(pending);
        assert_eq!(state(&updates, &session), Phase::Available);
    }

    /// Every code, once, as the page's list has them (src/lib/ipc.js).
    #[test]
    fn update_error_codes_are_named_and_distinct() {
        let codes: Vec<_> = Code::ALL.iter().map(|c| c.as_str()).collect();
        assert_eq!(
            codes,
            [
                "not-configured",
                "unsupported-platform",
                "manual-install",
                "no-update",
                "not-downloaded",
                "busy",
                "check-failed",
                "download-failed",
                "bad-signature",
                "install-failed",
            ]
        );
        assert_eq!(UpdateError::with(Code::Busy, "x").wire(), "busy: x");
    }

    /// Every way the plugin's signature check fails is `bad-signature`.
    #[test]
    fn update_signature_failures_are_bad_signature() {
        use tauri_plugin_updater::Error;
        for error in [
            Error::SignatureUtf8("x".into()),
            Error::MissingSignedVersion,
            Error::SignedVersionMismatch { signed: "1".into(), announced: "2".into() },
            Error::Base64(base64::DecodeError::InvalidLength(3)),
        ] {
            assert_eq!(download_failure(&error).code, Code::BadSignature, "{error}");
        }
        for error in [Error::Network("503".into()), Error::ReleaseNotFound, Error::EmptyEndpoints] {
            let failure = download_failure(&error);
            assert_eq!(failure.code, Code::DownloadFailed, "{error}");
            assert_eq!(failure.detail, Some(error.to_string()));
        }
    }

    #[test]
    fn update_after_install_restarts_except_on_windows() {
        assert_eq!(after_install("windows"), AfterInstall::Exit);
        assert_eq!(after_install("macos"), AfterInstall::Restart);
        assert_eq!(after_install("linux"), AfterInstall::Restart);
    }

    /// One event per whole percent, or per MiB when the size is unknown.
    #[test]
    fn update_progress_is_sent_per_percent() {
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        assert_eq!(session.advance(10, Some(100)), None, "nothing is downloading");
        at(&session, Stage::Downloading { offer: offer("2.0.0"), downloaded: 0, total: None });
        let mut sent = 0;
        for _ in 0..1000 {
            let (_, _, step) = session.advance(10, Some(10_000)).unwrap();
            sent += u32::from(step);
        }
        assert_eq!(sent, 101, "the first chunk (0 %), then 1 % … 100 %");
        let status = session.status(&updates, "1.0.0");
        assert_eq!((status.state, status.downloaded, status.total), (Phase::Downloading, 10_000, Some(10_000)));

        at(&session, Stage::Downloading { offer: offer("2.0.0"), downloaded: 0, total: None });
        let sent: u32 = (0..64).map(|_| u32::from(session.advance(64 * 1024, None).unwrap().2)).sum();
        assert_eq!(sent, 5, "the first chunk, then each of the 4 MiB");
        assert_eq!(progress_step(5, Some(0)), 0, "a size of 0 is no size");
        assert_eq!(progress_step(200, Some(100)), 100);
    }

    #[test]
    fn update_status_serialises_with_snake_case_names() {
        let updates = configured(BundleType::Nsis, false);
        let session = Session::<Fake>::default();
        at(&session, Stage::Downloading { offer: offer("2.0.0"), downloaded: 4, total: Some(8) });
        let json = serde_json::to_value(session.status(&updates, "1.0.0")).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "kind": "nsis", "in_app": true, "configured": true, "target": "windows-x86_64-nsis",
                "current_version": "1.0.0", "state": "downloading", "version": "2.0.0",
                "notes": "notes 2.0.0", "downloaded": 4, "total": 8,
            })
        );
        let progress = DownloadProgress { version: "2.0.0".into(), downloaded: 1, total: None };
        assert_eq!(serde_json::to_value(progress).unwrap(), serde_json::json!({ "version": "2.0.0", "downloaded": 1, "total": null }));
    }

    /// The source, as power.rs's `the_quit_path_calls_release` reads it: the
    /// plugin is reached in one place only, inside `check`'s gate; the hook
    /// the Windows installer runs before it ends the process does what
    /// `RunEvent::Exit` does, through the same function, then Tauri's cleanup.
    #[test]
    fn update_the_plugin_is_reached_only_through_the_gate_and_the_hook_reuses_the_exit_cleanup() {
        let src = include_str!("update.rs").replace("\r\n", "\n");
        let production = &src[..src.find("\n#[cfg(test)]").expect("update.rs's tests")];
        assert_eq!(production.matches("updater_builder()").count(), 1, "one way to the plugin");
        assert_eq!(production.matches(".updater()").count(), 0);
        let in_check = &production[production.find("pub async fn update_check(").unwrap()..];
        let in_check = &in_check[..in_check.find("\n}").unwrap()];
        assert!(in_check.contains("check(updates, session, |target| {"), "{in_check}");
        assert!(in_check.contains("app\n            .updater_builder()"), "inside the closure `check` gates: {in_check}");
        assert!(in_check.contains("let ran = session.cleanup_marker();"), "{in_check}");
        assert!(in_check.contains(".on_before_exit(before_installer_exits(&app, control, ran))"), "{in_check}");

        let hook = &production[production.find("fn before_installer_exits(").unwrap()..];
        let hook = &hook[..hook.find("\n}").unwrap()];
        assert!(hook.contains("installer_exit_hook(ran, move || {"), "the session is not marked: {hook}");
        let released = hook.find("crate::release_on_exit(&control);").expect("the exit cleanup");
        assert!(released < hook.find("app.cleanup_before_exit();").expect("Tauri's cleanup"), "{hook}");

        // The app's install ends the process when the hook ran first.
        let command = &production[production.find("pub async fn update_install_and_restart(").unwrap()..];
        assert!(command.contains("|_| std::process::exit(INSTALLER_NOT_STARTED_EXIT_CODE),"), "{command}");

        let main = include_str!("../main.rs").replace("\r\n", "\n");
        let exit = &main[main.find("tauri::RunEvent::Exit = event").expect("the exit event")..];
        let exit = &exit[..exit.find('}').expect("the end of the exit arm")];
        assert!(exit.lines().any(|l| l.trim() == "release_on_exit(&control);"), "{exit}");
    }
}
