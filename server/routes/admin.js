const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { requireAuth, requireRole } = require('../auth');
const { validUsername, validPassword, cleanName } = require('../validate');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));
const ROLES = ['student', 'teacher', 'admin'];

router.get('/users', (req, res) => {
  const users = db.prepare(`
    SELECT u.id, u.username, u.full_name, u.role, u.active, u.created_at,
      (SELECT COUNT(*) FROM submissions s WHERE s.user_id = u.id) AS submissions,
      (SELECT COUNT(DISTINCT problem_id) FROM submissions s WHERE s.user_id = u.id AND s.verdict = 'Accepted') AS solved
    FROM users u ORDER BY u.id`).all();
  res.json({ users });
});

router.post('/users', (req, res) => {
  const { username, password, full_name, role } = req.body || {};
  if (!validUsername(username)) return res.status(400).json({ error: 'Username must be 3-30 letters, digits or underscores.' });
  if (!validPassword(password)) return res.status(400).json({ error: 'Password must be 6-100 characters.' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role.' });
  const name = cleanName(full_name);
  if (!name) return res.status(400).json({ error: 'Full name is required.' });
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return res.status(409).json({ error: 'That username is taken.' });
  const id = db.prepare('INSERT INTO users (username, full_name, password_hash, role) VALUES (?,?,?,?)')
    .run(username, name, bcrypt.hashSync(password, 10), role).lastInsertRowid;
  res.status(201).json({ id });
});

router.patch('/users/:id', (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const { role, active, password } = req.body || {};
  if (user.id === req.user.id && ((role && role !== 'admin') || active === false))
    return res.status(400).json({ error: 'You cannot demote or disable your own account.' });
  if (role !== undefined) {
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role.' });
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, user.id);
  }
  if (active !== undefined) db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, user.id);
  if (password !== undefined) {
    if (!validPassword(password)) return res.status(400).json({ error: 'Password must be 6-100 characters.' });
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), user.id);
  }
  res.json({ ok: true });
});

router.delete('/users/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account.' });
  const r = db.prepare('DELETE FROM users WHERE id = ?').run(id);
  if (!r.changes) return res.status(404).json({ error: 'User not found.' });
  res.json({ ok: true });
});

module.exports = router;
