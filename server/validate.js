// Small input validators shared by routes.
const LANGUAGES = ['python', 'cpp', 'javascript'];

const validUsername = u => typeof u === 'string' && /^[A-Za-z0-9_]{3,30}$/.test(u);
const validPassword = p => typeof p === 'string' && p.length >= 6 && p.length <= 100;
const cleanName = n => (typeof n === 'string' ? n.trim().slice(0, 60) : '');
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const intIn = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

module.exports = { LANGUAGES, validUsername, validPassword, cleanName, str, intIn };
