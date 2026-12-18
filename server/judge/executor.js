// Sandboxed program execution.
//
// Two isolation backends:
//  * docker : each run in a throw-away container (no network, read-only FS, memory/CPU/PID
//             limits, all capabilities dropped, unprivileged user). Recommended for real use.
//  * local  : runs on the host. On Linux it is still isolated: a private network namespace
//             (no internet), an unprivileged user (nobody), and kernel resource limits
//             (CPU time, address space, process count, file size) via prlimit. On Windows/macOS
//             only time and output limits apply (development use only).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../config');

const isLinux = process.platform === 'linux';
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
const isWin = process.platform === 'win32';
const has = bin => (isWin ? spawnSync('where', [bin]) : spawnSync('sh', ['-c', `command -v ${bin}`])).status === 0;

// ---------- Capability detection (runs once at startup) ----------
function detectDocker() {
  if (!has('docker')) return false;
  const r = spawnSync('docker', ['image', 'inspect', config.dockerImage], { timeout: 8000 });
  return r.status === 0;
}

function detectNodePermissionFlag() {
  for (const flag of ['--permission', '--experimental-permission']) {
    const r = spawnSync(process.execPath, [flag, '-e', '0'], { timeout: 5000 });
    if (r.status === 0) return flag;
  }
  return null;
}

function detectLocalIsolation() {
  if (!isLinux || !has('prlimit')) return { netns: false, dropUser: false, rlimits: false };
  const rlimits = true;
  let netns = false, dropUser = false;
  if (isRoot) {
    netns = spawnSync('unshare', ['-n', 'true']).status === 0;
    dropUser = has('setpriv') && spawnSync('setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', 'true']).status === 0;
  } else {
    netns = spawnSync('unshare', ['-rn', 'true']).status === 0;
  }
  return { netns, dropUser, rlimits };
}

let MODE = config.sandboxMode;
if (MODE === 'auto') MODE = detectDocker() ? 'docker' : 'local';
if (MODE === 'docker' && !detectDocker()) {
  console.warn(`[sandbox] Docker image "${config.dockerImage}" not found; falling back to local mode.`);
  MODE = 'local';
}
const LOCAL = detectLocalIsolation();
const NODE_PERM_FLAG = detectNodePermissionFlag();
const PYTHON = !isWin && has('python3') ? 'python3' : 'python';
const GXX = has('g++') ? 'g++' : null;

function describe() {
  if (MODE === 'docker') return { mode: 'docker', secure: true, details: 'Docker container per run: no network, read-only FS, memory/CPU/PID limits, no capabilities.' };
  const parts = [];
  if (LOCAL.netns) parts.push('no network (namespace)');
  if (LOCAL.dropUser || !isRoot) parts.push('unprivileged user');
  if (LOCAL.rlimits) parts.push('kernel limits (CPU, memory, processes, file size)');
  if (NODE_PERM_FLAG) parts.push('Node.js permission model');
  parts.push('time & output limits');
  const secure = LOCAL.netns && LOCAL.rlimits && (LOCAL.dropUser || !isRoot);
  return { mode: 'local', secure, details: parts.join(', ') };
}

// ---------- Helpers ----------
function makeWorkDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-'));
  fs.chmodSync(dir, 0o777); // the unprivileged sandbox user must be able to write a binary here
  return dir;
}
function removeWorkDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }

const SOURCE_FILE = { python: 'main.py', cpp: 'main.cpp', javascript: 'main.js' };

function languageAvailable(lang) {
  if (MODE === 'docker') return true;
  if (lang === 'cpp') return !!GXX;
  return true;
}

// Builds the program command for a given language (inside the sandbox working dir).
function programCommand(lang, workDir, memoryMb) {
  const inDocker = MODE === 'docker';
  const dir = inDocker ? '/sandbox' : workDir;
  const join = inDocker ? path.posix.join : path.join;
  if (lang === 'python') return [inDocker ? 'python3' : PYTHON, '-I', '-S', '-B', join(dir, 'main.py')];
  if (lang === 'cpp') return [join(dir, !inDocker && isWin ? 'main.exe' : 'main')];
  if (lang === 'javascript') {
    const args = [inDocker ? 'node' : process.execPath, `--max-old-space-size=${memoryMb}`, '--stack-size=8000'];
    if (!inDocker && NODE_PERM_FLAG) args.push(NODE_PERM_FLAG, `--allow-fs-read=${dir}`);
    args.push(join(dir, 'main.js'));
    return args;
  }
  throw new Error('Unsupported language');
}

function compileCommand(workDir) {
  const inDocker = MODE === 'docker';
  const join = inDocker ? path.posix.join : path.join;
  const dir = inDocker ? '/sandbox' : workDir;
  return [inDocker ? 'g++' : GXX, '-O2', '-std=c++17', '-pipe', '-o', join(dir, !inDocker && isWin ? 'main.exe' : 'main'), join(dir, 'main.cpp')];
}

// Wraps a command with the local isolation layers available on this host.
function wrapLocal(cmd, { cpuSeconds, memoryBytes, nproc, applyAddressLimit }) {
  let wrapped = cmd;
  if (LOCAL.rlimits) {
    const lim = [`--cpu=${cpuSeconds}`, `--nproc=${nproc}`, '--fsize=33554432', '--core=0'];
    if (applyAddressLimit) lim.push(`--as=${memoryBytes}`);
    wrapped = ['prlimit', ...lim, '--', ...wrapped];
  }
  if (isRoot && LOCAL.dropUser) wrapped = ['setpriv', '--reuid=65534', '--regid=65534', '--clear-groups', '--', ...wrapped];
  if (LOCAL.netns) wrapped = isRoot ? ['unshare', '-n', '--', ...wrapped] : ['unshare', '-rn', '--', ...wrapped];
  return wrapped;
}

function wrapDocker(cmd, { workDir, memoryMb, writable, timeLimitMs }) {
  return ['docker', 'run', '--rm', '-i',
    '--network', 'none', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--user', '65534:65534', '--read-only', '--tmpfs', '/tmp:rw,size=16m,exec',
    '--memory', `${memoryMb}m`, '--memory-swap', `${memoryMb}m`, '--cpus', '1', '--pids-limit', '64',
    '-v', `${workDir}:/sandbox:${writable ? 'rw' : 'ro'}`, '-w', '/sandbox',
    config.dockerImage, '/usr/local/bin/cj-run', String(Math.ceil(timeLimitMs / 1000) + 1), ...cmd];
}

// Runs a command with stdin, a wall-clock limit and an output cap.
function exec(argv, { stdin = '', timeLimitMs, cwd, extraWallMs = 0 }) {
  return new Promise(resolve => {
    const start = process.hrtime.bigint();
    const child = spawn(argv[0], argv.slice(1), {
      cwd, detached: !isWin, // own process group so we can kill everything it spawns
      windowsHide: true,
      env: isWin ? { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: cwd || os.tmpdir() }
        : { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', HOME: '/tmp' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = Buffer.alloc(0), stderr = Buffer.alloc(0), outputExceeded = false, timedOut = false, done = false;
    const killAll = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } };
    const timer = setTimeout(() => { timedOut = true; killAll(); }, timeLimitMs + extraWallMs);
    const cap = config.maxOutputBytes;
    child.stdout.on('data', d => {
      if (stdout.length + d.length > cap) { outputExceeded = true; stdout = Buffer.concat([stdout, d]).subarray(0, cap); killAll(); }
      else stdout = Buffer.concat([stdout, d]);
    });
    child.stderr.on('data', d => { if (stderr.length < cap) stderr = Buffer.concat([stderr, d]).subarray(0, cap); });
    child.stdin.on('error', () => { /* program may exit without reading stdin */ });
    child.stdin.end(stdin);
    const finish = (code, signal) => {
      if (done) return; done = true;
      clearTimeout(timer);
      const timeMs = Number(process.hrtime.bigint() - start) / 1e6;
      resolve({ stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8'), exitCode: code, signal, timeMs: Math.round(timeMs), timedOut, outputExceeded });
    };
    child.on('error', err => { stderr = Buffer.from(String(err.message)); finish(-1, null); });
    child.on('close', finish);
  });
}

// Docker runs print "__CJ_META__ <exit> <ms>" as the last stderr line (see docker/cj-run).
function parseDockerMeta(r, timeLimitMs) {
  const m = r.stderr.match(/__CJ_META__ (\d+) (\d+)\s*$/);
  if (m) {
    r.stderr = r.stderr.slice(0, m.index);
    r.exitCode = parseInt(m[1], 10);
    r.timeMs = parseInt(m[2], 10);
    if (r.exitCode === 137 || r.timeMs > timeLimitMs) r.timedOut = r.timeMs >= timeLimitMs;
    if (r.exitCode === 137 && !r.timedOut) r.signal = 'SIGKILL';
  }
  return r;
}

async function compile(lang, workDir) {
  if (lang !== 'cpp') return { ok: true };
  const cmd = compileCommand(workDir);
  let r;
  if (MODE === 'docker') {
    r = parseDockerMeta(await exec(wrapDocker(cmd, { workDir, memoryMb: 512, writable: true, timeLimitMs: config.compileTimeoutMs }),
      { timeLimitMs: config.compileTimeoutMs, extraWallMs: 5000 }), config.compileTimeoutMs);
  } else {
    r = await exec(wrapLocal(cmd, { cpuSeconds: 20, memoryBytes: 1024 * 1024 * 1024, nproc: 64, applyAddressLimit: true }),
      { timeLimitMs: config.compileTimeoutMs, cwd: workDir });
  }
  if (r.timedOut) return { ok: false, output: 'Compilation timed out.' };
  if (r.exitCode !== 0) return { ok: false, output: cleanCompilerOutput(r.stderr || r.stdout, workDir) };
  return { ok: true };
}

function cleanCompilerOutput(text, workDir) {
  return text.split(workDir + path.sep).join('').split('/sandbox/').join('').slice(0, 8000);
}

async function runProgram(lang, workDir, stdin, { timeLimitMs, memoryMb }) {
  const cmd = programCommand(lang, workDir, memoryMb);
  if (MODE === 'docker') {
    // Docker start-up time is excluded: the in-container wrapper measures the program itself.
    const r = await exec(wrapDocker(cmd, { workDir, memoryMb: Math.max(memoryMb, 64) + (lang === 'javascript' ? 64 : 0), writable: false, timeLimitMs }),
      { stdin, timeLimitMs, extraWallMs: 5000 });
    return parseDockerMeta(r, timeLimitMs);
  }
  const r = await exec(wrapLocal(cmd, {
    cpuSeconds: Math.ceil(timeLimitMs / 1000) + 1,
    memoryBytes: (memoryMb + 32) * 1024 * 1024,
    nproc: 64,
    applyAddressLimit: lang !== 'javascript', // V8 reserves large virtual memory; JS is capped via --max-old-space-size
  }), { stdin, timeLimitMs, cwd: workDir });
  if (r.signal === 'SIGXCPU' || (r.signal === 'SIGKILL' && r.timeMs >= timeLimitMs)) r.timedOut = true;
  if (r.timeMs > timeLimitMs) r.timedOut = true;
  return r;
}

module.exports = { MODE, describe, makeWorkDir, removeWorkDir, compile, runProgram, SOURCE_FILE, languageAvailable, cleanCompilerOutput };
