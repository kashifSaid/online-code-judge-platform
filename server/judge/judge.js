// Grading logic: compiles once, runs each test, compares output, produces verdicts.
const fs = require('fs');
const path = require('path');
const config = require('../config');
const ex = require('./executor');

// ---------- A tiny in-process job queue (limits concurrent sandbox runs) ----------
const queue = [];
let active = 0;
function enqueue(job) {
  return new Promise((resolve, reject) => {
    queue.push({ job, resolve, reject });
    pump();
  });
}
function pump() {
  while (active < config.judgeConcurrency && queue.length) {
    const { job, resolve, reject } = queue.shift();
    active++;
    Promise.resolve().then(job).then(resolve, reject).finally(() => { active--; pump(); });
  }
}
const queueLength = () => queue.length + active;

// ---------- Output comparison ----------
// Ignores trailing spaces on each line, trailing blank lines and CRLF vs LF differences.
function normalize(s) {
  return s.replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '');
}
const outputsMatch = (actual, expected) => normalize(actual) === normalize(expected);

const MEMORY_PATTERNS = /MemoryError|std::bad_alloc|heap out of memory|Allocation failed|Cannot allocate memory|out of memory/i;

function classify(r, expected) {
  if (r.timedOut) return 'Time Limit Exceeded';
  if (r.outputExceeded) return 'Output Limit Exceeded';
  if (r.exitCode !== 0 || r.signal) {
    if (MEMORY_PATTERNS.test(r.stderr) || r.exitCode === 137) return 'Memory Limit Exceeded';
    return 'Runtime Error';
  }
  return outputsMatch(r.stdout, expected) ? 'Accepted' : 'Wrong Answer';
}

const SHORT = { 'Accepted': 'AC', 'Wrong Answer': 'WA', 'Time Limit Exceeded': 'TLE', 'Runtime Error': 'RE',
  'Memory Limit Exceeded': 'MLE', 'Output Limit Exceeded': 'OLE', 'Compilation Error': 'CE', 'Skipped': 'SK', 'System Error': 'SE' };

function trimForStorage(s, n = 4000) { return s.length > n ? s.slice(0, n) + '\n…(truncated)' : s; }

// Hides host paths from error messages.
function cleanStderr(s, workDir) { return trimForStorage(s.split(workDir + path.sep).join('').split('/sandbox/').join('')); }

/**
 * Grades code against test cases.
 * @param {object} opts { language, code, tests:[{input, expected_output, is_sample}], timeLimitMs, memoryMb, stopOnFailure }
 * @returns {object} { verdict, passed, total, maxTimeMs, compileOutput, results[] }
 */
async function grade({ language, code, tests, timeLimitMs, memoryMb, stopOnFailure = true }) {
  return enqueue(async () => {
    if (!ex.languageAvailable(language)) {
      return { verdict: 'System Error', passed: 0, total: tests.length, maxTimeMs: 0,
        compileOutput: `The ${language} compiler is not installed on this server.`, results: [] };
    }
    const workDir = ex.makeWorkDir();
    try {
      fs.writeFileSync(path.join(workDir, ex.SOURCE_FILE[language]), code, { mode: 0o644 });
      const c = await ex.compile(language, workDir);
      if (!c.ok) {
        return { verdict: 'Compilation Error', passed: 0, total: tests.length, maxTimeMs: 0, compileOutput: c.output,
          results: tests.map((t, i) => ({ index: i + 1, is_sample: !!t.is_sample, verdict: 'Skipped' })) };
      }
      const results = [];
      let verdict = 'Accepted', passed = 0, maxTimeMs = 0, failed = false;
      for (let i = 0; i < tests.length; i++) {
        const t = tests[i];
        if (failed && stopOnFailure) { results.push({ index: i + 1, is_sample: !!t.is_sample, verdict: 'Skipped' }); continue; }
        const r = await ex.runProgram(language, workDir, t.input, { timeLimitMs, memoryMb });
        const v = classify(r, t.expected_output);
        if (v === 'Accepted') passed++;
        else if (!failed) { verdict = v; failed = true; }
        maxTimeMs = Math.max(maxTimeMs, Math.min(r.timeMs, timeLimitMs));
        results.push({
          index: i + 1, is_sample: !!t.is_sample, verdict: v, time_ms: Math.min(r.timeMs, timeLimitMs),
          input: trimForStorage(t.input), expected: trimForStorage(t.expected_output),
          output: trimForStorage(r.stdout), stderr: cleanStderr(r.stderr, workDir),
        });
      }
      return { verdict, passed, total: tests.length, maxTimeMs, compileOutput: null, results };
    } catch (err) {
      console.error('[judge] error', err);
      return { verdict: 'System Error', passed: 0, total: tests.length, maxTimeMs: 0, compileOutput: 'Internal judge error.', results: [] };
    } finally {
      ex.removeWorkDir(workDir);
    }
  });
}

/** Runs code once on custom input (the "Run" button with custom input). */
async function runCustom({ language, code, input, timeLimitMs, memoryMb }) {
  return enqueue(async () => {
    if (!ex.languageAvailable(language)) return { status: 'System Error', stdout: '', stderr: `${language} is not available.`, time_ms: 0 };
    const workDir = ex.makeWorkDir();
    try {
      fs.writeFileSync(path.join(workDir, ex.SOURCE_FILE[language]), code, { mode: 0o644 });
      const c = await ex.compile(language, workDir);
      if (!c.ok) return { status: 'Compilation Error', stdout: '', stderr: c.output, time_ms: 0 };
      const r = await ex.runProgram(language, workDir, input, { timeLimitMs, memoryMb });
      const status = r.timedOut ? 'Time Limit Exceeded' : r.outputExceeded ? 'Output Limit Exceeded'
        : (r.exitCode !== 0 || r.signal) ? (MEMORY_PATTERNS.test(r.stderr) ? 'Memory Limit Exceeded' : 'Runtime Error') : 'Finished';
      return { status, stdout: trimForStorage(r.stdout), stderr: cleanStderr(r.stderr, workDir), time_ms: Math.min(r.timeMs, timeLimitMs) };
    } finally {
      ex.removeWorkDir(workDir);
    }
  });
}

module.exports = { grade, runCustom, queueLength, SHORT, outputsMatch };
