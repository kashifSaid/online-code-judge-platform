// SQLite database: schema creation and first-run seeding.
// Uses Node's built-in SQLite (node:sqlite, Node 22.5+): no native module to compile.
const origEmitWarning = process.emitWarning;
process.emitWarning = (w, ...rest) => { if (String(w).includes('SQLite')) return; return origEmitWarning.call(process, w, ...rest); };
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const config = require('./config');
const seedProblems = require('./seedProblems');

const raw = new DatabaseSync(config.dbFile);
// Thin wrapper giving the small API the routes use: prepare / exec / transaction.
const db = {
  prepare: sql => raw.prepare(sql),
  exec: sql => raw.exec(sql),
  transaction: fn => (...args) => {
    raw.exec('BEGIN');
    try { const r = fn(...args); raw.exec('COMMIT'); return r; } catch (e) { raw.exec('ROLLBACK'); throw e; }
  },
};
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('student','teacher','admin')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS problems (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  input_format TEXT NOT NULL DEFAULT '',
  output_format TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL CHECK (difficulty IN ('Easy','Medium','Hard')),
  time_limit_ms INTEGER NOT NULL DEFAULT 2000,
  memory_limit_mb INTEGER NOT NULL DEFAULT 256,
  published INTEGER NOT NULL DEFAULT 1,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS test_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  input TEXT NOT NULL,
  expected_output TEXT NOT NULL,
  is_sample INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem_id INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  language TEXT NOT NULL,
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending',
  verdict TEXT,
  passed INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  max_time_ms INTEGER,
  compile_output TEXT,
  results_json TEXT,
  ai_status TEXT NOT NULL DEFAULT 'none',
  ai_feedback_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sub_user ON submissions(user_id);
CREATE INDEX IF NOT EXISTS idx_sub_problem ON submissions(problem_id);
CREATE INDEX IF NOT EXISTS idx_tc_problem ON test_cases(problem_id);
`);

// Submissions left mid-judging by a crash/restart are marked as system errors.
db.prepare(`UPDATE submissions SET status='Done', verdict='System Error'
            WHERE status IN ('Pending','Judging')`).run();
db.prepare(`UPDATE submissions SET ai_status='failed' WHERE ai_status='pending'`).run();

function seed() {
  const count = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (count > 0) return;
  const addUser = db.prepare('INSERT INTO users (username, full_name, password_hash, role) VALUES (?,?,?,?)');
  const users = [
    ['admin', 'Platform Admin', 'admin123', 'admin'],
    ['teacher', 'Dr. Ayesha Khan', 'teacher123', 'teacher'],
    ['student', 'Ali Raza', 'student123', 'student'],
    ['student2', 'Sara Ahmed', 'student123', 'student'],
  ];
  const ids = {};
  for (const [u, n, p, r] of users) ids[u] = addUser.run(u, n, bcrypt.hashSync(p, 10), r).lastInsertRowid;

  const addProblem = db.prepare(`INSERT INTO problems
    (title, statement, input_format, output_format, difficulty, time_limit_ms, memory_limit_mb, author_id)
    VALUES (?,?,?,?,?,?,?,?)`);
  const addTest = db.prepare('INSERT INTO test_cases (problem_id, input, expected_output, is_sample, position) VALUES (?,?,?,?,?)');
  db.transaction(() => {
    for (const p of seedProblems) {
      const pid = addProblem.run(p.title, p.statement, p.input_format, p.output_format, p.difficulty,
        p.time_limit_ms, p.memory_limit_mb, ids.teacher).lastInsertRowid;
      p.tests.forEach((t, i) => addTest.run(pid, t.input, t.output, t.sample ? 1 : 0, i));
    }
  })();
  console.log('[db] Seeded demo users and problems.');
}
seed();

module.exports = db;
