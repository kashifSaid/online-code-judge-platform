const express = require('express');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const { signToken, requireAuth } = require('../auth');
const { validUsername, validPassword, cleanName } = require('../validate');

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in a few minutes.' } });

const publicUser = u => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role });

// Self-registration always creates a student. Teachers/admins are created by an admin.
router.post('/register', authLimiter, (req, res) => {
  const { username, password, full_name } = req.body || {};
  if (!validUsername(username)) return res.status(400).json({ error: 'Username must be 3-30 letters, digits or underscores.' });
  if (!validPassword(password)) return res.status(400).json({ error: 'Password must be 6-100 characters.' });
  const name = cleanName(full_name);
  if (!name) return res.status(400).json({ error: 'Full name is required.' });
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username))
    return res.status(409).json({ error: 'That username is taken.' });
  const id = db.prepare('INSERT INTO users (username, full_name, password_hash, role) VALUES (?,?,?,?)')
    .run(username, name, bcrypt.hashSync(password, 10), 'student').lastInsertRowid;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

router.post('/login', authLimiter, (req, res) => {
  const { username, password } = req.body || {};
  const user = typeof username === 'string' ? db.prepare('SELECT * FROM users WHERE username = ?').get(username) : null;
  if (!user || typeof password !== 'string' || !bcrypt.compareSync(password, user.password_hash))
    return res.status(401).json({ error: 'Invalid username or password.' });
  if (!user.active) return res.status(403).json({ error: 'This account has been disabled by an administrator.' });
  res.json({ token: signToken(user), user: publicUser(user) });
});

router.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

router.post('/change-password', requireAuth, (req, res) => {
  const { current_password, new_password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (typeof current_password !== 'string' || !bcrypt.compareSync(current_password, user.password_hash))
    return res.status(400).json({ error: 'Current password is incorrect.' });
  if (!validPassword(new_password)) return res.status(400).json({ error: 'New password must be 6-100 characters.' });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(new_password, 10), user.id);
  res.json({ ok: true });
});

module.exports = router;
