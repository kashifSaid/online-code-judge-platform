// JWT authentication and role-based authorization middleware.
const jwt = require('jsonwebtoken');
const config = require('./config');
const db = require('./db');

function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, config.jwtSecret, { expiresIn: config.jwtExpiry });
}

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please log in.' });
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    // Re-read the user so role changes and deactivation take effect immediately.
    const user = db.prepare('SELECT id, username, full_name, role, active FROM users WHERE id = ?').get(payload.id);
    if (!user || !user.active) return res.status(401).json({ error: 'Account not found or disabled.' });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Session expired. Please log in again.' });
  }
}

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'You do not have permission for this action.' });

// Teachers may only manage their own problems; admins may manage all.
function canManageProblem(user, problem) {
  return user.role === 'admin' || (user.role === 'teacher' && problem.author_id === user.id);
}

module.exports = { signToken, requireAuth, requireRole, canManageProblem };
