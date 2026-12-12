/**
 * A real browser for the cases Node cannot check: a page under
 * tests/adversarial/fixtures/, served by a scratch Vite dev server and opened
 * in its own agent-browser session, with a raw CDP session onto it. The same
 * plumbing as mouse_reporting_headless.test.js, for the files after it.
 *
 *   - The server runs on a free 127.0.0.1 port picked at runtime, from a
 *     config written outside the repo with its own cacheDir and
 *     `--strictPort` — never the app's own :1420/:1425, or a fixed port a
 *     concurrent run might hold.
 *   - agent-browser is used for lifecycle only (open the page, hand back its
 *     CDP WebSocket URL, close). Everything on the page — evaluation, mouse,
 *     wheel — goes over one raw `Target`-attached session, so the order of
 *     events is the order they were sent in.
 *   - Every CDP round trip and the server poll has its own timeout, so a hung
 *     browser or a dead target cannot hang the suite. A server that dies is a
 *     real failure, reported as such at once; a browser that cannot start
 *     (`BrowserUnavailable`) is for the caller to turn into a skip.
 *   - The browser start is bounded and retried (`startWithRetries`): a start
 *     that fails is torn down and tried again in a fresh session, within a
 *     budget that fits the runner's 120 s per case. Under load one start
 *     hung outright, and its session outlived the run (see START_LIMITS).
 *   - Teardown is synchronous, idempotent, and also runs from
 *     `process.on('exit')`, so it happens even when a case threw.
 *
 * Not a test file: the runner does not import it. headless_browser_start.test.js
 * checks the start's retry, budget and teardown logic with no browser, and
 * runs `openHarness` itself against stand-ins (its `driver` option), so a
 * harness that stopped starting through the retries fails there.
 */
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Whether there is a browser to drive: `agent-browser` (and the Chromium it
 * drives). CI machines and most checkouts have neither, so there every case
 * reports itself skipped rather than failing. `NEXTERM_SKIP_HEADLESS` skips
 * them where there is one.
 *
 * A probe that ran past its budget found the program — it started, it was
 * only slow — so that counts as installed: on a loaded machine the browser
 * start then decides, and a suite that fails when the browser does not start
 * (RV-01) fails, instead of every case skipping as "not installed".
 */
export function installedFrom(probe) {
  if (probe?.error?.code === 'ETIMEDOUT') return true;
  return probe?.status === 0;
}

export const HEADLESS_AVAILABLE = (() => {
  if (process.env.NEXTERM_SKIP_HEADLESS) return false;
  try {
    return installedFrom(spawnSync('agent-browser', ['--version'], { encoding: 'utf8', timeout: 20000 }));
  } catch {
    return false;
  }
})();

/** The browser itself could not start or be reached — a skip, not a failure. */
export class BrowserUnavailable extends Error {}

/**
 * The harness's own waits, exported so headless_browser_start.test.js adds
 * up the real values (HBS-10): the vite server's budget (`waitForServer`),
 * the page's to get ready (`readyExpression`), `ps`'s answer
 * (`stopSessionDaemon`), and the least an agent-browser or CDP call of the
 * start is given once its budget is spent (the start's `left()`).
 */
export const VITE_MS = 20000;
export const READY_MS = 15000;
export const PS_MS = 5000;
export const MIN_CALL_MS = 1000;

/** `env`, when given, is the whole environment of the call (openHarness's opt-in `env`); else this process's. */
function sh(cmd, args, env = undefined, timeoutMs = 20000) {
  return execFileSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, ...(env ? { env } : {}) }).trim();
}

/**
 * How long the browser start may take, and how often it is tried.
 *
 * agent-browser starts a daemon and a Chrome for each session. Under load
 * one start hung: RV-01 failed with `spawnSync agent-browser ETIMEDOUT`
 * after 40 s, the `open` and then teardown's `close` each spending their
 * 20 s, and that session's daemon, with a Chrome stuck at launch (two
 * processes, 0.08 s of CPU), was still running half a day later. A longer
 * wait would not have helped that start; a new session, with a new daemon
 * and Chrome, does. So:
 *
 *   - `attempts`: a failed start is torn down (`releaseSession`) and tried
 *     again in a fresh session, at most this many times in all;
 *   - `budgetMs`: the whole start, its retries and their teardowns
 *     included. A new attempt begins only with `minAttemptMs` of it left,
 *     and every agent-browser call is cut to what is left. With the vite
 *     server's 20 s, the page's 15 s to get ready and a `close`, that stays
 *     inside the runner's 120 s per case (headless_browser_start.test.js);
 *   - `openMs` for `open`, which launches the daemon and Chrome (0.8 s when
 *     the machine is idle); `callMs` for every other call, as before;
 *     `closeMs` for a `close`, after which the session's daemon is stopped
 *     directly (`stopSessionDaemon`).
 *
 * A browser that really cannot start still fails, naming every attempt:
 * `BrowserUnavailable`, which RV-01 (and every case that does not catch it)
 * fails on and the suites that skip on it skip on, as before.
 */
export const START_LIMITS = Object.freeze({
  attempts: 3,
  budgetMs: 60000,
  minAttemptMs: 15000,
  openMs: 25000,
  callMs: 20000,
  closeMs: 10000,
});

/** An error's message on one line: execFileSync's carries the program's stderr after a newline. */
const oneLine = (err) => String(err?.message ?? err).replace(/\s*\n\s*/g, ' ').trim();

/**
 * The session of attempt `k`: the caller's, or `<prefix>-<pid>` when it gave
 * none, then `…-retry<k>`. Every name carries this process's pid, so no
 * concurrent run shares it. (Attempt 1 used to take the name agent-browser
 * gives a worktree, which two runs in one worktree share: one run's teardown
 * could then reach the other's daemon. Found in review, R2.)
 */
export function sessionForAttempt(session, prefix, k, pid = process.pid) {
  const first = session || `${prefix}-${pid}`;
  return k === 1 ? first : `${first}-retry${k}`;
}

/**
 * Whether session `name` is one this process named: `pid` is one of its
 * dash-separated parts. sessionForAttempt puts it into every name it makes,
 * and every caller that passes its own session builds it from
 * `process.pid`. No two live processes have one pid, so a name that does not
 * carry it may be another run's, and `stopSessionDaemon` leaves its daemon
 * alone.
 */
export function namedByThisProcess(name, pid = process.pid) {
  return typeof name === 'string' && name.split('-').includes(String(pid));
}

/**
 * Run `attempt(slot, deadline)` until one resolves, and hand back what it
 * resolved to with `session` (the name it ran in), `startedAt` and
 * `attempts`. `slot` is `{ name, startedAt }`; an attempt given no name
 * may set the one it resolved (openHarness always names it). After an
 * attempt throws, `release(name, startedAt)` tears down whatever it left and
 * says how; then a fresh session, while `limits` allow. When none started,
 * throws `BrowserUnavailable` with every attempt's error and its release.
 * `note` hears one line when a start needed a retry, so a log shows it.
 */
export async function startWithRetries({ sessionName, attempt, release, limits = START_LIMITS, now = Date.now, note = (line) => process.stderr.write(`${line}\n`) }) {
  const deadline = now() + limits.budgetMs;
  const failures = [];
  for (let k = 1; k <= limits.attempts; k += 1) {
    if (k > 1 && deadline - now() < limits.minAttemptMs) {
      failures.push(`no attempt ${k}: under ${limits.minAttemptMs} ms of the ${limits.budgetMs} ms start budget left`);
      break;
    }
    const slot = { name: sessionName(k), startedAt: now() };
    try {
      const value = await attempt(slot, deadline);
      if (k > 1) note(`[headless_browser] the browser started on attempt ${k}, session ${slot.name}, after: ${failures.join('; ')}`);
      return { ...value, session: slot.name, startedAt: slot.startedAt, attempts: k };
    } catch (err) {
      const released = slot.name ? release(slot.name, slot.startedAt) : 'no session was named';
      failures.push(`attempt ${k} of ${limits.attempts} (session ${slot.name ?? 'not named'}): ${oneLine(err)} [${released}]`);
    }
  }
  throw new BrowserUnavailable(`agent-browser could not start: ${failures.join('; ')}`);
}

/**
 * Stop the daemon of session `name` directly — the last resort after its
 * `close` got no answer, which a daemon waiting on a Chrome hung at launch
 * never gives.
 *
 * Relies on agent-browser internals (0.34.0, checked by hand): the running
 * daemon of a session keeps its pid in `~/.agent-browser/<session>.pid`,
 * which no command prints, and on SIGTERM it closes its Chrome and removes
 * its files. Signalled only when all of these hold, so nothing this run did
 * not start is touched: `name` is a session this process named
 * (`namedByThisProcess`; checked first, before any file is read); the file
 * was written no earlier than the attempt that opened it (1 s allowed); its
 * pid is alive and its command is the agent-browser program. Anything else
 * (no file — the daemon is gone, or a namespace keeps it elsewhere — on
 * Windows no `ps` to ask) stops nothing and says why.
 */
export function stopSessionDaemon(name, notBefore, {
  dir = path.join(homedir(), '.agent-browser'),
  platform = process.platform,
  pid: ownPid = process.pid,
  mtimeOf = (file) => statSync(file).mtimeMs,
  read = (file) => readFileSync(file, 'utf8'),
  commandOf = (pid) => execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_MS }).trim(),
  kill = (pid) => process.kill(pid, 'SIGTERM'),
} = {}) {
  if (!namedByThisProcess(name, ownPid)) return `its daemon was not stopped: session ${name} was not named by this process (pid ${ownPid})`;
  if (platform === 'win32') return 'its daemon was not stopped: no process check on Windows';
  const file = path.join(dir, `${name}.pid`);
  let pid;
  let mtimeMs;
  try {
    mtimeMs = mtimeOf(file);
    pid = Number(read(file).trim());
  } catch {
    return 'no daemon pid file is left';
  }
  if (!Number.isInteger(pid) || pid <= 1) return 'its daemon was not stopped: the pid file holds no pid';
  if (mtimeMs < notBefore - 1000) return 'its daemon was not stopped: the pid file is older than this session';
  let command;
  try {
    command = commandOf(pid);
  } catch {
    return `its daemon (pid ${pid}) is not running`;
  }
  if (!/agent-browser/.test(command)) return `its daemon was not stopped: pid ${pid} is not agent-browser`;
  try {
    kill(pid);
    return `its daemon (pid ${pid}) was sent SIGTERM`;
  } catch (err) {
    return `its daemon (pid ${pid}) was not stopped: ${err.message}`;
  }
}

/**
 * Tear down session `name`, opened at `startedAt`: `close`, and when that
 * fails, `stopSessionDaemon`. Returns what happened, for the start's error.
 */
export function releaseSession(name, startedAt, {
  close = (session) => sh('agent-browser', ['--session', session, 'close'], undefined, START_LIMITS.closeMs),
  stopDaemon = stopSessionDaemon,
} = {}) {
  try {
    close(name);
    return 'closed';
  } catch (err) {
    return `close failed (${oneLine(err)}); ${stopDaemon(name, startedAt)}`;
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** A vite config living entirely outside the repo: its own cacheDir, nothing committed. */
function writeScratchConfig(dir, port) {
  const configPath = path.join(dir, 'vite.config.mjs');
  const config = {
    root: REPO_ROOT,
    clearScreen: false,
    cacheDir: path.join(dir, '.vite'),
    server: { port, strictPort: true, host: '127.0.0.1' },
  };
  writeFileSync(configPath, `export default ${JSON.stringify(config)};\n`, 'utf8');
  return configPath;
}

/** Rejects the moment the vite child exits or fails to spawn — raced against `waitForServer`. */
function waitForProcessExit(child) {
  return new Promise((_resolve, reject) => {
    child.once('exit', (code, signal) => {
      reject(new Error(`the scratch vite server exited early (code=${code}, signal=${signal})`));
    });
    child.once('error', (err) => {
      reject(new Error(`the scratch vite server failed to start: ${err.message}`));
    });
  });
}

/** Each poll gets its own short budget, so one hung request cannot stall the deadline. */
async function waitForServer(url, timeoutMs = VITE_MS, perRequestMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    const controller = new AbortController();
    const perRequestTimer = setTimeout(() => controller.abort(), perRequestMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.status === 200) return;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(perRequestTimer);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`the scratch vite server never answered ${url}: ${lastErr}`);
}

function connectWs(url, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out opening the CDP socket at ${url} after ${timeoutMs}ms`)), timeoutMs);
    const socket = new WebSocket(url);
    socket.addEventListener('open', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error(`could not open the CDP socket at ${url}`));
    });
  });
}

/** `(method, params, sessionId, timeoutMs) -> Promise<result>` over one CDP WebSocket, every call timed out. */
function makeSender(socket, defaultTimeoutMs = 15000) {
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  return (method, params = {}, sessionId, timeoutMs = defaultTimeoutMs) =>
    new Promise((resolve, reject) => {
      const thisId = ++id;
      const timer = setTimeout(() => {
        pending.delete(thisId);
        reject(new Error(`CDP call ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(thisId, { resolve, reject, timer });
      const payload = { id: thisId, method, params };
      if (sessionId) payload.sessionId = sessionId;
      socket.send(JSON.stringify(payload));
    });
}

/**
 * One attempt of the browser start, for `startWithRetries`: open `url` in the
 * slot's session, wait for it to load, and attach a CDP session to its page.
 * Every call gets what is left of the start's budget (`deadline`), at most
 * its own limit and at least MIN_CALL_MS. An attempt that fails after its CDP
 * socket opened closes that socket before it throws, so a retry leaves none
 * behind.
 *
 * `driver` is what the attempt talks through, each part optional:
 * `run(cmd, args, env, timeoutMs)` for agent-browser (default `sh`),
 * `connect(url, timeoutMs)` for the CDP socket, `makeSend(socket)` for its
 * calls, and `now`. Suites leave it unset; headless_browser_start.test.js
 * passes stand-ins.
 */
export function browserAttempt(url, { env = null, run = sh, connect = connectWs, makeSend = makeSender, now = Date.now } = {}) {
  return async (slot, deadline) => {
    const left = (ms) => Math.max(MIN_CALL_MS, Math.min(ms, deadline - now()));
    run('agent-browser', ['--session', slot.name, 'open', url], env, left(START_LIMITS.openMs));
    run('agent-browser', ['--session', slot.name, 'wait', '--load', 'networkidle'], env, left(START_LIMITS.callMs));
    const socket = await connect(run('agent-browser', ['--session', slot.name, 'get', 'cdp-url'], env, left(START_LIMITS.callMs)), left(10000));
    try {
      const sendRaw = makeSend(socket);
      const { targetInfos } = await sendRaw('Target.getTargets', {}, undefined, left(15000));
      const page = targetInfos.find((t) => t.type === 'page' && t.url.startsWith(url));
      if (!page) throw new Error('the harness page is not the active tab of its own agent-browser session');
      const { sessionId } = await sendRaw('Target.attachToTarget', { targetId: page.targetId, flatten: true }, undefined, left(15000));
      return { socket, sendRaw, pageSessionId: sessionId };
    } catch (err) {
      socket.close();
      throw err;
    }
  };
}

/**
 * Start the browser on `url` the way `openHarness` does: `browserAttempt`
 * under `startWithRetries`, in the sessions `sessionForAttempt` names, each
 * failed one released (`releaseSession`, its `close` through `driver.run`,
 * and `driver.stopDaemon` in place of `stopSessionDaemon` when given);
 * `driver.note` hears the retry line in place of stderr.
 * Resolves to what the attempt resolved to, with `session`, `startedAt` and
 * `attempts`.
 */
export function startBrowser({ url, prefix, session = null, env = null, driver = {} }) {
  const run = driver.run ?? sh;
  const closeSession = (name) => run('agent-browser', ['--session', name, 'close'], env, START_LIMITS.closeMs);
  return startWithRetries({
    sessionName: (k) => sessionForAttempt(session, prefix, k),
    release: (name, startedAt) => releaseSession(name, startedAt, { close: closeSession, stopDaemon: driver.stopDaemon ?? stopSessionDaemon }),
    attempt: browserAttempt(url, { ...driver, env }),
    ...(driver.now ? { now: driver.now } : {}),
    ...(driver.note ? { note: driver.note } : {}),
  });
}

/**
 * Serve the repo, open `fixture` (a path from the repo root) in a session
 * named after `prefix`, and wait until `readyExpression` evaluates to true on
 * the page. Returns `{ evalJs, send, onEvent, teardown, session }`:
 * `evalJs(expression)` awaits a promise and returns the value;
 * `send(method, params)` is a raw CDP call on the page's session, and
 * `onEvent(method, callback)` hears its events (it returns the function that
 * stops it). `session` is the agent-browser session the page is in: the one
 * asked for, or a fresh one when the start needed a retry (START_LIMITS).
 *
 * `session`, when given, is the agent-browser session to use instead of
 * `<prefix>-<pid>`. It should carry `process.pid` too: a session this
 * process did not name is closed, but its daemon is never signalled
 * (`stopSessionDaemon`). (The name agent-browser gives a worktree, used here
 * before, is one two runs at once share, and the second then could not
 * start: found in review, both reported a browser that was there as
 * missing.)
 *
 * `serve`, when given, serves the page instead of the scratch Vite server:
 * `serve(port)` starts a server of its own on 127.0.0.1:`port` and resolves
 * to the function that stops it (preview_headless.test.js serves the built
 * app in dist/, with and without the production CSP as a response header).
 *
 * `env`, when given, is the whole environment of every agent-browser call
 * the harness makes (open, wait, cdp-url, close) instead of this process's:
 * a suite passes one without the variables that attach a session to a
 * running browser (webgl_hidden_release_headless.test.js). Opt-in; every
 * other caller is unchanged.
 *
 * `pageErrors()` lists every exception the page threw and nobody caught —
 * an event listener's included — since the harness attached
 * (`Runtime.exceptionThrown`). A suite that asserts it is empty fails on an
 * error the page swallowed into the console: one such error — a timer
 * called the way a browser refuses — passed every case in Node.
 *
 * `platform`, when given (e.g. 'Win32'), is what `navigator.platform` says
 * from the page's first script on — and a user agent of that platform with
 * it — so that src/lib/platform.js and xterm's own platform checks, both read
 * once at import, take the page for that OS. The page is loaded once more
 * under the override and only then waited for. Off (null) by default: every
 * other caller gets the browser's own platform, as before.
 *
 * `driver`, for headless_browser_start.test.js only, replaces agent-browser,
 * the CDP socket and the start's clock with stand-ins (see `browserAttempt`
 * and `startBrowser`); with it a test runs this function, start, readiness
 * and teardown included, without a browser. Every suite leaves it unset.
 */
export async function openHarness(fixture, { prefix, readyExpression, session = null, serve = null, env = null, platform = null, driver = {} }) {
  let viteChild = null;
  let stopServer = null;
  let scratchDir = null;
  let sessionName = null;
  let sessionStartedAt = 0;
  let ws = null;
  let tornDown = false;
  const run = driver.run ?? sh;
  const closeSession = (name) => run('agent-browser', ['--session', name, 'close'], env, START_LIMITS.closeMs);

  const teardown = () => {
    if (tornDown) return;
    tornDown = true;
    try {
      ws?.close();
    } catch {
      // best-effort
    }
    // best-effort — a daemon already gone is not a failure here; one that
    // does not answer `close` is stopped (releaseSession).
    if (sessionName) releaseSession(sessionName, sessionStartedAt, { close: closeSession, stopDaemon: driver.stopDaemon ?? stopSessionDaemon });
    try {
      viteChild?.kill();
    } catch {
      // best-effort
    }
    try {
      stopServer?.();
    } catch {
      // best-effort
    }
    if (scratchDir) {
      try {
        rmSync(scratchDir, { recursive: true, force: true });
      } catch {
        // best-effort
      }
    }
  };
  process.on('exit', teardown);

  try {
    scratchDir = mkdtempSync(path.join(tmpdir(), `nexterm-${prefix}-`));
    const port = await getFreePort();
    const url = `http://127.0.0.1:${port}/${fixture}`;
    if (serve) {
      stopServer = await serve(port);
      await waitForServer(url);
    } else {
      const configPath = writeScratchConfig(scratchDir, port);
      viteChild = spawn(path.join(REPO_ROOT, 'node_modules', '.bin', 'vite'), ['--config', configPath], {
        cwd: REPO_ROOT,
        stdio: 'ignore',
      });
      await Promise.race([waitForServer(url), waitForProcessExit(viteChild)]);
    }

    // From here on a failure means "the browser could not start", not "the
    // code under test is broken" — once START_LIMITS' attempts are spent.
    // HBS-11..HBS-13 fail if this start goes back to a single try.
    const started = await startBrowser({ url, prefix, session, env, driver });
    sessionName = started.session;
    sessionStartedAt = started.startedAt;
    ws = started.socket;
    const { sendRaw, pageSessionId } = started;

    const send = (method, params = {}) => sendRaw(method, params, pageSessionId);
    const errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method !== 'Runtime.exceptionThrown' || msg.sessionId !== pageSessionId) return;
      const details = msg.params?.exceptionDetails ?? {};
      errors.push(details.exception?.description ?? details.text ?? 'an exception');
    });
    await send('Runtime.enable');
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`page eval failed: ${JSON.stringify(r.exceptionDetails)}`);
      return r.result.value;
    };

    if (platform) {
      // The page already ran its imports under the browser's own platform:
      // override it, mark the next document, reload, and wait for that mark —
      // so the readiness below is never read from the old document.
      const userAgent = platform === 'Win32'
        ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0'
        : (await evalJs('navigator.userAgent'));
      await send('Emulation.setUserAgentOverride', { userAgent, platform });
      await send('Page.enable');
      const mark = `platform-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__harnessDocument = ${JSON.stringify(mark)};` });
      await send('Page.reload', { ignoreCache: true });
      const reloadDeadline = Date.now() + 15000;
      while ((await evalJs(`window.__harnessDocument === ${JSON.stringify(mark)}`).catch(() => false)) !== true) {
        if (Date.now() > reloadDeadline) throw new Error(`the harness page did not reload under platform ${platform}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    // `onEvent(method, callback)`: every CDP event `method` of the page's
    // session — `Fetch.requestPaused`, for one — handed its params, until the
    // function it returns is called.
    const onEvent = (method, callback) => {
      const listener = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.method === method && msg.sessionId === pageSessionId) callback(msg.params);
      };
      ws.addEventListener('message', listener);
      return () => ws.removeEventListener('message', listener);
    };

    // The harness module awaits its own setup; give it a few seconds.
    const deadline = Date.now() + READY_MS;
    while ((await evalJs(readyExpression)) !== true) {
      if (Date.now() > deadline) throw new Error('the harness module did not finish loading');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { evalJs, send, onEvent, teardown, pageErrors: () => errors.slice(), session: sessionName, startAttempts: started.attempts };
  } catch (err) {
    teardown();
    throw err;
  }
}
