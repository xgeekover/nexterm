import React, { useEffect, useMemo } from 'react';
import { Folder, GitBranch, TerminalSquare, XCircle } from 'lucide-react';
import { useTerminalStore } from '../../stores/terminalStore.js';
import { useEditorStore } from '../../stores/editorStore.js';
import { useSettingsStore } from '../../stores/settingsStore.js';
import { useSystemStore } from '../../stores/systemStore.js';
import { buildStatusItems } from '../../lib/statusInfo.js';
import { runMenuAction } from '../../lib/menuActions.js';
import { BUILD_INFO } from '../../lib/buildInfo.js';
import { useGitStore } from '../../stores/gitStore.js';
import { NotificationCenter } from './NotificationCenter.jsx';
import { useUpdateStore } from '../../stores/updateStore.js';
import { cn } from '../../lib/utils.js';

const ICONS = { folder: Folder, terminal: TerminalSquare, x: XCircle, branch: GitBranch };

/** The items holding a path: they give way first, truncating, so the right end (the bell) stays. */
const SHRINKS = new Set(['workspace', 'cwd']);

/**
 * One chip. An item carrying an `action` is a real control and renders as a
 * button; everything else is a read-out and stays a div, so nothing on this
 * bar looks clickable without being clickable — which is exactly what the
 * notifications bell that used to sit at the end of it did for four versions.
 */
function StatusItem({ item }) {
  const Icon = item.icon ? ICONS[item.icon] : null;
  const className = cn(
    'h-full px-2 flex items-center gap-1 whitespace-nowrap',
    SHRINKS.has(item.id) ? 'min-w-0' : 'shrink-0',
    item.action ? 'cursor-pointer' : 'cursor-default',
    item.kind === 'accent' && 'bg-vsc-accent-solid text-vsc-accent-fg font-medium',
    item.kind === 'error' && 'bg-vsc-error text-white',
    item.kind === 'plain' && 'text-vsc-fg hover:bg-vsc-item-hover'
  );
  const body = (
    <>
      {Icon && <Icon size={13} className="shrink-0" />}
      <span className="truncate">{item.text}</span>
    </>
  );

  // An `ariaLabel` names a button only: a read-out's div is no control, and
  // ARIA gives a plain div no name. Absent, no attribute is written.
  if (item.action) {
    return (
      <button
        type="button"
        data-status-id={item.id}
        title={item.title || undefined}
        aria-label={item.ariaLabel || undefined}
        onClick={() => runMenuAction(item.action)}
        className={className}
      >
        {body}
      </button>
    );
  }

  return (
    <div data-status-id={item.id} title={item.title || undefined} className={className}>
      {body}
    </div>
  );
}

/**
 * 'Update ready' (B7, HUMAN DECISION Q2): while a downloaded update waits for
 * the restart — after Later too — a chip before the bell that opens the
 * restart warning (`requestRestart`). Nothing restarts from here.
 */
export function UpdateReadyItem() {
  const ready = useUpdateStore((s) => s.state === 'ready' && s.status?.in_app === true);
  const version = useUpdateStore((s) => s.version);
  if (!ready) return null;
  const what = version ? `NexTerm ${version}` : 'The update';
  return (
    <button
      type="button"
      data-status-id="update-ready"
      title={`${what} is downloaded: restart to finish updating`}
      aria-label={`Update ready, restart to install ${what}`}
      onClick={() => useUpdateStore.getState().requestRestart()}
      className="h-full px-2 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer bg-vsc-accent-solid text-vsc-accent-fg font-medium"
    >
      <span className="truncate">Update ready</span>
    </button>
  );
}

/**
 * The status bar.
 *
 * Everything here is read from real state. It used to claim a git branch of
 * "main" and a shell of "zsh" no matter what was running, which on a Windows
 * machine in cmd.exe was wrong twice over — and a bar that lies is worse than
 * no bar. What genuinely differs by platform (line endings, the code page
 * Windows consoles still get wrong, what a shell is called, whether `~` means
 * anything) differs here too, in src/lib/statusInfo.js.
 */
export function StatusBar() {
  const initSystem = useSystemStore((s) => s.init);
  const os = useSystemStore((s) => s.os);
  const arch = useSystemStore((s) => s.arch);
  const homeDir = useSystemStore((s) => s.homeDir);
  const systemShell = useSystemStore((s) => s.defaultShell);

  const tabs = useTerminalStore((s) => s.tabs);
  const activeTabId = useTerminalStore((s) => s.activeTabId);
  const groups = useTerminalStore((s) => s.groups);
  const storeCwd = useTerminalStore((s) => s.cwd);
  // Null until the backend has been asked, and while no folder is open.
  const rootPath = useEditorStore((s) => (s.rootResolved ? s.rootPath : null));
  const configuredShell = useSettingsStore((s) => s.terminalDefaultShell);
  const git = useGitStore((s) => s.status);
  const terminalFontSize = useSettingsStore((s) => s.terminalFontSize);
  const defaultFontSize = useSettingsStore((s) => s.settingsDefaults.terminalFontSize);

  useEffect(() => {
    initSystem();
  }, [initSystem]);

  const activeTab = tabs.find((t) => t.id === activeTabId) || null;

  // `lastSize` is written by the store on every PTY resize, as "<cols>x<rows>".
  const [cols, rows] = useMemo(() => {
    const parsed = /^(\d+)x(\d+)$/.exec(activeTab?.lastSize || '');
    return parsed ? [Number(parsed[1]), Number(parsed[2])] : [null, null];
  }, [activeTab?.lastSize]);

  // The shell's own verdict on the last command, recorded from
  // `pty-command-done` for every command that runs in the terminal.
  const lastExitCode = activeTab?.lastExitCode ?? null;

  const { left, right } = useMemo(
    () =>
      buildStatusItems({
        os,
        arch,
        homeDir,
        workspacePath: rootPath,
        cwd: activeTab?.cwd || storeCwd,
        // The ACTIVE terminal's own shell first. Terminals can now differ —
        // a Git Bash tab beside a PowerShell one — so reading the global
        // setting here would be right for at most one of them, which is the
        // shape of every lie this bar has already had removed from it.
        shell: activeTab?.shell
          || (configuredShell && configuredShell !== 'default' ? configuredShell : systemShell),
        cols,
        rows,
        groupCount: groups.length,
        terminalCount: tabs.length,
        lastExitCode,
        shellExited: Boolean(activeTab?.exited),
        fontSize: terminalFontSize,
        defaultFontSize,
        git,
        // The build's own version (vite.config.js); fixed for the session.
        version: BUILD_INFO.version,
      }),
    [
      os, arch, homeDir, rootPath, activeTab?.cwd, activeTab?.exited, storeCwd,
      configuredShell, systemShell, activeTab?.shell, cols, rows, groups.length, tabs.length, lastExitCode,
      terminalFontSize, defaultFontSize, git,
    ]
  );

  return (
    <footer
      role="status"
      className="h-statusbar shrink-0 flex items-center justify-between bg-vsc-statusbar border-t border-vsc-border text-[12px] text-vsc-fg select-none overflow-hidden"
    >
      <div className="flex-1 min-w-0 flex items-center h-full overflow-hidden">
        {left.map((it) => (
          <StatusItem key={it.id} item={it} />
        ))}
      </div>

      <div className="shrink-0 flex items-center h-full">
        {right.map((it) => (
          <StatusItem key={it.id} item={it} />
        ))}
        <UpdateReadyItem />
        <NotificationCenter />
      </div>
    </footer>
  );
}

export default StatusBar;
