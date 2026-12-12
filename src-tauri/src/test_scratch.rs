//! Scratch folders for the tests, removed when the test ends, however it ends.
//!
//! cargo runs the tests in parallel, so each test makes a folder of its own in
//! the temp directory, named for the test and the process
//! (`nexterm-<tag>-<pid>`). The helpers used to hand back a bare `PathBuf`, and
//! each test removed its folder as its last step. A failing assertion skipped
//! that step, so every failed run left its folders behind in $TMPDIR. A
//! `Scratch` removes its folder in `Drop`, which also runs while a panic
//! unwinds.
//!
//! A guard removes exactly the one path it made, `<temp>/<name>`, and nothing
//! else: never a pattern, never a parent. The name must be one plain path
//! component, so the path cannot leave the temp directory. A link at that path
//! is removed as a link; what it points to is kept.
//!
//! The guard dereferences to the path the test works with, so the helpers'
//! callers keep writing `dir.join(..)` and `&dir`. That path is the folder as
//! made, its canonical spelling (as an open folder is), or a path inside it.
#![cfg(test)]

use std::ffi::OsStr;
use std::fmt;
use std::fs;
use std::ops::Deref;
use std::path::{Component, Path, PathBuf};

/// A test's own folder in the temp directory, removed when dropped.
#[must_use = "the folder is removed as soon as the guard is dropped"]
pub(crate) struct Scratch {
    /// `<temp>/<name>`: the one path `Drop` removes.
    made: PathBuf,
    /// The path the test works with: `made`, another spelling of it, or a
    /// path inside it.
    seen: PathBuf,
}

impl Scratch {
    /// `<temp>/<name>`, cleared of what an earlier, killed run of the same
    /// process id left there; not made.
    pub(crate) fn at(name: impl Into<String>) -> Scratch {
        let name = name.into();
        assert!(one_component(&name), "a scratch folder's name is one plain path component: {name:?}");
        let made = std::env::temp_dir().join(&name);
        let _ = fs::remove_dir_all(&made);
        Scratch { seen: made.clone(), made }
    }

    /// `<temp>/<name>`, fresh, and made.
    pub(crate) fn new(name: impl Into<String>) -> Scratch {
        let scratch = Scratch::at(name);
        fs::create_dir_all(&scratch.made).unwrap();
        scratch
    }

    /// As [`Scratch::new`], seen through its canonical path as an open folder
    /// is: `dunce`, so no `\\?\` on Windows, and `/private/var/…` on macOS.
    pub(crate) fn canonical(name: impl Into<String>) -> Scratch {
        let scratch = Scratch::new(name);
        let seen = dunce::canonicalize(&scratch.made).unwrap();
        scratch.seen_as(seen)
    }

    /// The same guard, with the test working at `seen`: a path inside the
    /// folder, or the spelling a helper made of it. `Drop` still removes only
    /// the folder made.
    pub(crate) fn seen_as(mut self, seen: PathBuf) -> Scratch {
        self.seen = seen;
        self
    }

    /// The path the test works with.
    pub(crate) fn path(&self) -> &Path {
        &self.seen
    }
}

/// Whether `name` is one plain path component: nothing that leads out of the
/// temp directory (`..`, a separator, an absolute path), nor the temp
/// directory itself (`""`, `.`).
fn one_component(name: &str) -> bool {
    let mut parts = Path::new(name).components();
    matches!((parts.next(), parts.next()), (Some(Component::Normal(_)), None))
}

impl Deref for Scratch {
    type Target = PathBuf;

    fn deref(&self) -> &PathBuf {
        &self.seen
    }
}

impl AsRef<Path> for Scratch {
    fn as_ref(&self) -> &Path {
        &self.seen
    }
}

impl AsRef<OsStr> for Scratch {
    fn as_ref(&self) -> &OsStr {
        self.seen.as_os_str()
    }
}

/// Printed as the path, so an assertion's message reads as it did when the
/// helpers returned a `PathBuf`.
impl fmt::Debug for Scratch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.seen.fmt(f)
    }
}

/// Compared as the path the test works with, as the `PathBuf` it replaces was.
impl PartialEq<Scratch> for PathBuf {
    fn eq(&self, other: &Scratch) -> bool {
        *self == other.seen
    }
}

impl PartialEq<Scratch> for &Path {
    fn eq(&self, other: &Scratch) -> bool {
        *self == other.seen
    }
}

impl PartialEq<PathBuf> for Scratch {
    fn eq(&self, other: &PathBuf) -> bool {
        self.seen == *other
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        // Does not follow a link at `made`, nor the links a test made inside:
        // std removes each as a link.
        let _ = fs::remove_dir_all(&self.made);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::panic::{catch_unwind, AssertUnwindSafe};

    fn name(tag: &str) -> String {
        format!("nexterm-scratch-{tag}-{}", std::process::id())
    }

    fn gone(path: &Path) -> bool {
        fs::symlink_metadata(path).is_err()
    }

    /// The point of the guard: a test that fails leaves nothing behind, for
    /// every way a helper makes its folder.
    #[test]
    fn a_scratch_folder_goes_when_its_test_fails() {
        type Make = fn(String) -> Scratch;
        let makers: [(&str, Make); 4] = [
            ("at", |n| {
                let scratch = Scratch::at(n);
                fs::create_dir_all(scratch.path()).unwrap();
                scratch
            }),
            ("new", |n| Scratch::new(n)),
            ("canonical", |n| Scratch::canonical(n)),
            ("seen-as", |n| {
                let scratch = Scratch::new(n);
                let inner = scratch.join("inner");
                scratch.seen_as(inner)
            }),
        ];
        for (tag, make) in makers {
            let path = std::env::temp_dir().join(name(&format!("fails-{tag}")));
            let failed = catch_unwind(AssertUnwindSafe(|| {
                let scratch = make(name(&format!("fails-{tag}")));
                fs::create_dir_all(scratch.join("sub")).unwrap();
                fs::write(scratch.join("sub").join("file"), "x").unwrap();
                assert!(path.is_dir(), "setup ({tag}): the folder was made");
                panic!("a failing assertion");
            }));
            assert!(failed.is_err(), "the closure was meant to panic ({tag})");
            assert!(gone(&path), "{} was left behind ({tag})", path.display());
        }
    }

    /// Freshness and spelling, as the helpers had them: what a killed run
    /// left is cleared, `new` is the folder as made, `canonical` is its
    /// canonical spelling, and `at` makes nothing.
    #[test]
    fn a_scratch_folder_is_fresh_and_spelled_as_asked() {
        let stale = std::env::temp_dir().join(name("fresh"));
        fs::create_dir_all(stale.join("left")).unwrap();
        let scratch = Scratch::new(name("fresh"));
        assert_eq!(scratch.path(), stale, "new: the folder as made");
        assert!(scratch.is_dir(), "new: made");
        assert!(!scratch.join("left").exists(), "new: what a killed run left is cleared");
        drop(scratch);
        assert!(gone(&stale), "dropped: removed");

        let scratch = Scratch::canonical(name("fresh"));
        assert_eq!(*scratch, dunce::canonicalize(&stale).unwrap(), "canonical: the canonical spelling");
        drop(scratch);
        assert!(gone(&stale), "canonical, dropped: removed");

        fs::create_dir_all(stale.join("left")).unwrap();
        let scratch = Scratch::at(name("fresh"));
        assert_eq!(scratch.path(), stale, "at: the path as asked");
        assert!(gone(&stale), "at: cleared, and not made");
        drop(scratch);
        assert!(gone(&stale), "at, dropped: still nothing");
    }

    /// A guard removes only the one path it made: a folder whose name starts
    /// the same, the target of a link inside, and the target of a link at the
    /// path itself are all kept.
    #[test]
    fn a_scratch_folder_takes_nothing_but_itself() {
        let keep = Scratch::new(name("keep"));
        fs::write(keep.join("kept"), "x").unwrap();
        // The same name with more after it, as a pattern would match.
        let sibling = Scratch::new(format!("{}-sibling", name("own")));
        fs::write(sibling.join("kept"), "x").unwrap();

        let own = Scratch::new(name("own"));
        #[cfg(unix)]
        std::os::unix::fs::symlink(keep.path(), own.join("link")).unwrap();
        fs::write(own.join("file"), "x").unwrap();
        let path = own.path().to_path_buf();
        drop(own);
        assert!(gone(&path), "its own folder is removed");
        assert!(keep.join("kept").is_file(), "the target of a link inside is kept");
        assert!(sibling.join("kept").is_file(), "a folder with a longer name is kept");

        #[cfg(unix)]
        {
            let link = Scratch::at(name("link"));
            std::os::unix::fs::symlink(keep.path(), link.path()).unwrap();
            let at = link.path().to_path_buf();
            drop(link);
            assert!(gone(&at), "the link at the path is removed");
            assert!(keep.join("kept").is_file(), "what the link at the path points to is kept");
        }
    }

    /// The name is one plain component: nothing that reaches outside the
    /// temp directory, nor the temp directory itself. The names that would
    /// reach the temp directory or its parent are checked on the rule alone,
    /// so a broken rule cannot make this test remove either.
    #[test]
    fn a_scratch_name_is_one_plain_component() {
        let outside = if cfg!(windows) { r"C:\nexterm-scratch-abs" } else { "/nexterm-scratch-abs" };
        for bad in ["", ".", "..", "a/b", "../nexterm-scratch-up", "nexterm-scratch/..", outside] {
            assert!(!one_component(bad), "{bad:?} was accepted");
        }
        assert!(one_component(&name("plain")), "a plain name");

        // And `at` refuses before it removes anything: a folder at the path
        // a refused name spells is still there afterwards.
        let parent = Scratch::new(name("refused"));
        fs::create_dir_all(parent.join("inner")).unwrap();
        fs::write(parent.join("inner").join("kept"), "x").unwrap();
        let refused = catch_unwind(|| {
            let _ = Scratch::at(format!("{}/inner", name("refused")));
        });
        assert!(refused.is_err(), "a name with a separator was accepted");
        assert!(parent.join("inner").join("kept").is_file(), "the refused name's folder was removed");
    }
}
