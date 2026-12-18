const express = require('express');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const config = require('../config');
const { requireAuth, canManageProblem } = require('../auth');
const { LANGUAGES, str } = require('../validate');
const judge = require('../judge/judge');
const ai = require('../ai/aiJudge');

const router = express.Router();
router.use(requireAuth);

const runLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, keyGenerator: req => String(req.user.id),
  standardHeaders: true, legacyHeaders: false, message: { error: 'Too many runs. Wait a minute and try again.' } });

function loadProblemFor(user, id) {
  const p = db.prepare('SELECT * FROM problems WHERE id = ?').get(id);
  if (!p || (!p.published && !canManageProblem(user, p))) return null;
  return p;
}

function validateCode(body) {
  const { language, code } = body || {};
  if (!LANGUAGES.includes(language)) return 'Choose Python, C++ or JavaScript.';
  if (typeof code !== 'string' || !code.trim()) return 'Code is empty.';
  if (Buffer.byteLength(code) > config.maxCodeBytes) return 'Code is too large (64 KB max).';
  return null;
}

// ---- Hidden-test protection ----
// Students (and teachers viewing other teachers' problems) only ever see full details of SAMPLE tests.
// For hidden tests they get the test number, verdict and run time, nothing else.
function sanitizeResults(results, revealHidden) {
  return results.map(r => {
    if (r.is_sample || revealHidden) return r;
    return { index: r.index, is_sample: false, verdict: r.verdict, time_ms: r.time_ms };
  });
}

function canViewSubmission(user, sub, problem) {
  return user.role === 'admin' || sub.user_id === user.id || canManageProblem(user, problem);
}

function present(sub, user) {
  const problem = db.prepare('SELECT id, title, author_id FROM problems WHERE id = ?').get(sub.problem_id);
  const revealHidden = canManageProblem(user, problem || {});
  const owner = db.prepare('SELECT username, full_name FROM users WHERE id = ?').get(sub.user_id) || {};
  return {
    id: sub.id, problem_id: sub.problem_id, problem_title: problem ? problem.title : '(deleted)',
    user_id: sub.user_id, username: owner.username, full_name: owner.full_name,
    language: sub.language, code: sub.code, status: sub.status, verdict: sub.verdict,
    passed: sub.passed, total: sub.total, max_time_ms: sub.max_time_ms, created_at: sub.created_at,
    compile_output: sub.compile_output,
    results: sub.results_json ? sanitizeResults(JSON.parse(sub.results_json), revealHidden) : [],
    ai_status: sub.ai_status, ai_feedback: sub.ai_feedback_json ? JSON.parse(sub.ai_feedback_json) : null,
    hidden_revealed: revealHidden,
  };
}

// ---- Run: samples or custom input, nothing is stored ----
router.post('/run', runLimiter, async (req, res) => {
  const err = validateCode(req.body);
  if (err) return res.status(400).json({ error: err });
  const p = loadProblemFor(req.user, req.body.problem_id);
  if (!p) return res.status(404).json({ error: 'Problem not found.' });
  const { language, code } = req.body;
  if (typeof req.body.custom_input === 'string') {
    const out = await judge.runCustom({ language, code, input: str(req.body.custom_input, 1_000_000), timeLimitMs: p.time_limit_ms, memoryMb: p.memory_limit_mb });
    return res.json({ mode: 'custom', ...out });
  }
  const samples = db.prepare('SELECT input, expected_output, is_sample FROM test_cases WHERE problem_id = ? AND is_sample = 1 ORDER BY position, id').all(p.id);
  const g = await judge.grade({ language, code, tests: samples, timeLimitMs: p.time_limit_ms, memoryMb: p.memory_limit_mb, stopOnFailure: false });
  res.json({ mode: 'samples', ...g });
});

// ---- Submit: all tests, stored, judged asynchronously ----
router.post('/', runLimiter, (req, res) => {
  const err = validateCode(req.body);
  if (err) return res.status(400).json({ error: err });
  const p = loadProblemFor(req.user, req.body.problem_id);
  if (!p) return res.status(404).json({ error: 'Problem not found.' });
  const { language, code } = req.body;
  const id = db.prepare('INSERT INTO submissions (user_id, problem_id, language, code, status) VALUES (?,?,?,?,?)')
    .run(req.user.id, p.id, language, code, 'Pending').lastInsertRowid;
  processSubmission(id).catch(e => console.error('[submit]', e));
  res.status(202).json({ id, queue: judge.queueLength() });
});

async function processSubmission(id) {
  const sub = db.prepare('SELECT * FROM submissions WHERE id = ?').get(id);
  const p = db.prepare('SELECT * FROM problems WHERE id = ?').get(sub.problem_id);
  const tests = db.prepare('SELECT input, expected_output, is_sample FROM test_cases WHERE problem_id = ? ORDER BY is_sample DESC, position, id').all(p.id);
  db.prepare("UPDATE submissions SET status='Judging', total=? WHERE id=?").run(tests.length, id);
  const g = await judge.grade({ language: sub.language, code: sub.code, tests, timeLimitMs: p.time_limit_ms, memoryMb: p.memory_limit_mb });
  db.prepare(`UPDATE submissions SET status='Done', verdict=?, passed=?, total=?, max_time_ms=?, compile_output=?, results_json=?, ai_status='pending' WHERE id=?`)
    .run(g.verdict, g.passed, g.total, g.maxTimeMs, g.compileOutput, JSON.stringify(g.results), id);
  await runAiReview(id, p, sub, g);
}

async function runAiReview(id, p, sub, g) {
  try {
    const feedback = await ai.review({
      problem: p, language: sub.language, code: sub.code, verdict: g.verdict, passed: g.passed, total: g.total,
      compileOutput: g.compileOutput,
      sampleResults: (g.results || []).filter(r => r.is_sample), // hidden tests are never sent to the AI
    });
    db.prepare("UPDATE submissions SET ai_status='done', ai_feedback_json=? WHERE id=?").run(JSON.stringify(feedback), id);
  } catch (e) {
    console.error('[ai]', e);
    db.prepare("UPDATE submissions SET ai_status='failed' WHERE id=?").run(id);
  }
}

// Re-run the AI Judge on demand (e.g. after configuring an API key).
router.post('/:id/ai', runLimiter, async (req, res) => {
  const sub = db.prepare('SELECT * FROM submissions WHERE id = ?').get(req.params.id);
  if (!sub) return res.status(404).json({ error: 'Submission not found.' });
  const p = db.prepare('SELECT * FROM problems WHERE id = ?').get(sub.problem_id);
  if (!canViewSubmission(req.user, sub, p)) return res.status(403).json({ error: 'Not allowed.' });
  if (sub.status !== 'Done') return res.status(409).json({ error: 'Submission is still being judged.' });
  db.prepare("UPDATE submissions SET ai_status='pending' WHERE id=?").run(sub.id);
  const g = { verdict: sub.verdict, passed: sub.passed, total: sub.total, compileOutput: sub.compile_output, results: JSON.parse(sub.results_json || '[]') };
  await runAiReview(sub.id, p, sub, g);
  res.json({ submission: present(db.prepare('SELECT * FROM submissions WHERE id = ?').get(sub.id), req.user) });
});

// List submissions. Students: their own. Teachers: their own + submissions to their problems. Admin: all.
router.get('/', (req, res) => {
  const u = req.user;
  const conds = [], params = [];
  if (u.role === 'student') { conds.push('s.user_id = ?'); params.push(u.id); }
  else if (u.role === 'teacher') { conds.push('(s.user_id = ? OR p.author_id = ?)'); params.push(u.id, u.id); }
  if (req.query.problem_id) { conds.push('s.problem_id = ?'); params.push(req.query.problem_id); }
  if (req.query.mine === '1') { conds.push('s.user_id = ?'); params.push(u.id); }
  if (req.query.verdict) { conds.push('s.verdict = ?'); params.push(String(req.query.verdict)); }
  const limit = Math.min(200, parseInt(req.query.limit, 10) || 50);
  const rows = db.prepare(`
    SELECT s.id, s.problem_id, p.title AS problem_title, s.user_id, u.username, u.full_name, s.language,
      s.status, s.verdict, s.passed, s.total, s.max_time_ms, s.created_at, s.ai_status,
      json_extract(s.ai_feedback_json, '$.quality_score') AS ai_score
    FROM submissions s JOIN problems p ON p.id = s.problem_id JOIN users u ON u.id = s.user_id
    ${conds.length ? 'WHERE ' + conds.join(' AND ') : ''}
    ORDER BY s.id DESC LIMIT ${limit}`).all(...params);
  res.json({ submissions: rows });
});

router.get('/:id', (req, res) => {
  const sub = db.prepare('SELECT * FROM submissions WHERE id = ?').get(req.params.id);
  if (!sub) return res.status(404).json({ error: 'Submission not found.' });
  const p = db.prepare('SELECT * FROM problems WHERE id = ?').get(sub.problem_id) || {};
  if (!canViewSubmission(req.user, sub, p)) return res.status(403).json({ error: 'Not allowed.' });
  res.json({ submission: present(sub, req.user) });
});

module.exports = router;
