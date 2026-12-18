const express = require('express');
const db = require('../db');
const { requireAuth, requireRole, canManageProblem } = require('../auth');
const { str, intIn } = require('../validate');

const router = express.Router();
router.use(requireAuth);

const DIFFS = ['Easy', 'Medium', 'Hard'];

// List problems visible to the current user, with the user's own progress.
router.get('/', (req, res) => {
  const u = req.user;
  let where = 'p.published = 1';
  const params = [u.id];
  if (u.role === 'admin') where = '1=1';
  else if (u.role === 'teacher') { where = '(p.published = 1 OR p.author_id = ?)'; params.push(u.id); }
  const rows = db.prepare(`
    SELECT p.id, p.title, p.difficulty, p.published, p.author_id, p.time_limit_ms, p.created_at,
      a.full_name AS author_name,
      (SELECT COUNT(*) FROM submissions s WHERE s.problem_id = p.id) AS submissions,
      (SELECT COUNT(DISTINCT s.user_id) FROM submissions s WHERE s.problem_id = p.id AND s.verdict = 'Accepted') AS solvers,
      (SELECT COUNT(*) FROM submissions s WHERE s.problem_id = p.id AND s.verdict = 'Accepted') AS accepted,
      EXISTS(SELECT 1 FROM submissions s WHERE s.problem_id = p.id AND s.user_id = ? AND s.verdict = 'Accepted') AS solved
    FROM problems p LEFT JOIN users a ON a.id = p.author_id
    WHERE ${where} ORDER BY p.id`).all(...params);
  rows.forEach(r => { r.can_edit = canManageProblem(u, r); r.solved = !!r.solved; });
  res.json({ problems: rows });
});

// Problem details. Hidden test cases are only returned to the problem's owner or an admin.
router.get('/:id', (req, res) => {
  const p = db.prepare('SELECT p.*, a.full_name AS author_name FROM problems p LEFT JOIN users a ON a.id = p.author_id WHERE p.id = ?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Problem not found.' });
  const manage = canManageProblem(req.user, p);
  if (!p.published && !manage) return res.status(404).json({ error: 'Problem not found.' });
  const tests = db.prepare('SELECT id, input, expected_output, is_sample FROM test_cases WHERE problem_id = ? ORDER BY position, id').all(p.id);
  p.can_edit = manage;
  p.hidden_count = tests.filter(t => !t.is_sample).length;
  p.samples = tests.filter(t => t.is_sample).map(t => ({ input: t.input, output: t.expected_output }));
  if (manage) p.tests = tests.map(t => ({ ...t, is_sample: !!t.is_sample }));
  res.json({ problem: p });
});

function parseProblem(body) {
  const b = body || {};
  const p = {
    title: str(b.title, 120).trim(),
    statement: str(b.statement, 20000).trim(),
    input_format: str(b.input_format, 4000),
    output_format: str(b.output_format, 4000),
    difficulty: DIFFS.includes(b.difficulty) ? b.difficulty : 'Easy',
    time_limit_ms: intIn(b.time_limit_ms, 200, 10000, 2000),
    memory_limit_mb: intIn(b.memory_limit_mb, 32, 1024, 256),
    published: b.published === false || b.published === 0 ? 0 : 1,
  };
  const tests = Array.isArray(b.tests) ? b.tests.slice(0, 50).map(t => ({
    input: str(t && t.input, 2_000_000), expected_output: str(t && t.expected_output, 2_000_000), is_sample: t && t.is_sample ? 1 : 0,
  })) : [];
  if (!p.title) return { error: 'Title is required.' };
  if (!p.statement) return { error: 'Problem statement is required.' };
  if (!tests.length) return { error: 'Add at least one test case.' };
  if (!tests.some(t => t.is_sample)) return { error: 'Mark at least one test case as a visible sample.' };
  if (!tests.some(t => !t.is_sample)) return { error: 'Add at least one hidden test case.' };
  return { p, tests };
}

const insertTests = db.prepare('INSERT INTO test_cases (problem_id, input, expected_output, is_sample, position) VALUES (?,?,?,?,?)');

router.post('/', requireRole('teacher', 'admin'), express.json({ limit: '10mb' }), (req, res) => {
  const parsed = parseProblem(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const { p, tests } = parsed;
  const id = db.transaction(() => {
    const pid = db.prepare(`INSERT INTO problems (title, statement, input_format, output_format, difficulty, time_limit_ms, memory_limit_mb, published, author_id)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(p.title, p.statement, p.input_format, p.output_format, p.difficulty, p.time_limit_ms, p.memory_limit_mb, p.published, req.user.id).lastInsertRowid;
    tests.forEach((t, i) => insertTests.run(pid, t.input, t.expected_output, t.is_sample, i));
    return pid;
  })();
  res.status(201).json({ id });
});

router.put('/:id', requireRole('teacher', 'admin'), express.json({ limit: '10mb' }), (req, res) => {
  const existing = db.prepare('SELECT * FROM problems WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Problem not found.' });
  if (!canManageProblem(req.user, existing)) return res.status(403).json({ error: 'You can only edit your own problems.' });
  const parsed = parseProblem(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const { p, tests } = parsed;
  db.transaction(() => {
    db.prepare(`UPDATE problems SET title=?, statement=?, input_format=?, output_format=?, difficulty=?, time_limit_ms=?, memory_limit_mb=?, published=? WHERE id=?`)
      .run(p.title, p.statement, p.input_format, p.output_format, p.difficulty, p.time_limit_ms, p.memory_limit_mb, p.published, existing.id);
    db.prepare('DELETE FROM test_cases WHERE problem_id = ?').run(existing.id);
    tests.forEach((t, i) => insertTests.run(existing.id, t.input, t.expected_output, t.is_sample, i));
  })();
  res.json({ ok: true });
});

router.delete('/:id', requireRole('teacher', 'admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM problems WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Problem not found.' });
  if (!canManageProblem(req.user, existing)) return res.status(403).json({ error: 'You can only delete your own problems.' });
  db.prepare('DELETE FROM problems WHERE id = ?').run(existing.id);
  res.json({ ok: true });
});

module.exports = router;
