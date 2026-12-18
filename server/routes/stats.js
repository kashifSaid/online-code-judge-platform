const express = require('express');
const db = require('../db');
const { requireAuth } = require('../auth');
const executor = require('../judge/executor');
const ai = require('../ai/aiJudge');
const judge = require('../judge/judge');

const router = express.Router();
router.use(requireAuth);

const verdictBreakdown = (where = '1=1', params = []) => db.prepare(`
  SELECT COALESCE(s.verdict, s.status) AS verdict, COUNT(*) AS n FROM submissions s
  JOIN problems p ON p.id = s.problem_id WHERE ${where} GROUP BY 1 ORDER BY n DESC`).all(...params);

router.get('/dashboard', (req, res) => {
  const u = req.user;
  if (u.role === 'student') {
    const totalProblems = db.prepare('SELECT COUNT(*) c FROM problems WHERE published = 1').get().c;
    const solved = db.prepare("SELECT COUNT(DISTINCT problem_id) c FROM submissions WHERE user_id = ? AND verdict = 'Accepted'").get(u.id).c;
    const attempts = db.prepare('SELECT COUNT(*) c FROM submissions WHERE user_id = ?').get(u.id).c;
    const accepted = db.prepare("SELECT COUNT(*) c FROM submissions WHERE user_id = ? AND verdict = 'Accepted'").get(u.id).c;
    const byDifficulty = db.prepare(`SELECT p.difficulty, COUNT(DISTINCT p.id) total,
        COUNT(DISTINCT CASE WHEN s.verdict='Accepted' THEN p.id END) solved
      FROM problems p LEFT JOIN submissions s ON s.problem_id = p.id AND s.user_id = ?
      WHERE p.published = 1 GROUP BY p.difficulty ORDER BY CASE p.difficulty WHEN 'Easy' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END`).all(u.id);
    const rank = db.prepare(`SELECT COUNT(*) + 1 r FROM (SELECT user_id, COUNT(DISTINCT problem_id) c FROM submissions
      WHERE verdict='Accepted' GROUP BY user_id) t WHERE t.c > ?`).get(solved).r;
    return res.json({ role: 'student', totalProblems, solved, attempts, accepted, rank, byDifficulty,
      verdicts: verdictBreakdown('s.user_id = ?', [u.id]) });
  }
  if (u.role === 'teacher') {
    const problems = db.prepare(`SELECT p.id, p.title, p.difficulty, p.published,
        (SELECT COUNT(*) FROM submissions s WHERE s.problem_id = p.id) submissions,
        (SELECT COUNT(*) FROM submissions s WHERE s.problem_id = p.id AND s.verdict='Accepted') accepted,
        (SELECT COUNT(DISTINCT user_id) FROM submissions s WHERE s.problem_id = p.id) students,
        (SELECT ROUND(AVG(json_extract(ai_feedback_json,'$.quality_score')),1) FROM submissions s WHERE s.problem_id = p.id) avg_ai_score
      FROM problems p WHERE p.author_id = ? ORDER BY p.id`).all(u.id);
    const students = db.prepare("SELECT COUNT(*) c FROM users WHERE role='student' AND active=1").get().c;
    return res.json({ role: 'teacher', problems, students,
      totalSubmissions: problems.reduce((a, p) => a + p.submissions, 0),
      verdicts: verdictBreakdown('p.author_id = ?', [u.id]) });
  }
  // admin
  const users = db.prepare('SELECT role, COUNT(*) n FROM users GROUP BY role').all();
  const problems = db.prepare('SELECT COUNT(*) c FROM problems').get().c;
  const submissions = db.prepare('SELECT COUNT(*) c FROM submissions').get().c;
  const today = db.prepare("SELECT COUNT(*) c FROM submissions WHERE created_at >= date('now')").get().c;
  const byLanguage = db.prepare('SELECT language, COUNT(*) n FROM submissions GROUP BY language').all();
  res.json({ role: 'admin', users, problems, submissions, today, byLanguage, verdicts: verdictBreakdown(),
    system: { sandbox: executor.describe(), ai: ai.provider(), queue: judge.queueLength() } });
});

router.get('/leaderboard', (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.full_name,
      COUNT(DISTINCT CASE WHEN s.verdict='Accepted' THEN s.problem_id END) solved,
      COUNT(s.id) attempts,
      MAX(CASE WHEN s.verdict='Accepted' THEN s.created_at END) last_ac
    FROM users u LEFT JOIN submissions s ON s.user_id = u.id
    WHERE u.role = 'student' AND u.active = 1
    GROUP BY u.id ORDER BY solved DESC, attempts ASC, last_ac ASC LIMIT 100`).all();
  res.json({ leaderboard: rows });
});

router.get('/system', (req, res) => res.json({ sandbox: executor.describe(), ai: ai.provider(), languages: ['python', 'cpp', 'javascript'] }));

module.exports = router;
