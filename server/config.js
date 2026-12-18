// Central configuration. Values come from environment variables or a local .env file.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Tiny .env loader (avoids an extra dependency)
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const dataDir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

// Persist a random JWT secret if none was configured, so tokens survive restarts.
function jwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const f = path.join(dataDir, '.jwt_secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}

module.exports = {
  port: parseInt(process.env.PORT || '3000', 10),
  dbFile: process.env.DB_FILE || path.join(dataDir, 'codejudge.db'),
  jwtSecret: jwtSecret(),
  jwtExpiry: '12h',
  // Judge
  sandboxMode: (process.env.SANDBOX_MODE || 'auto').toLowerCase(), // auto | docker | local
  dockerImage: process.env.DOCKER_IMAGE || 'codejudge-runner',
  judgeConcurrency: parseInt(process.env.JUDGE_CONCURRENCY || '2', 10),
  maxCodeBytes: 64 * 1024,
  maxOutputBytes: 64 * 1024,
  compileTimeoutMs: 15000,
  // AI Judge
  aiProvider: (process.env.AI_PROVIDER || 'auto').toLowerCase(), // auto | anthropic | openai | offline
  aiApiKey: process.env.AI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || '',
  aiModel: process.env.AI_MODEL || '',
  aiBaseUrl: process.env.AI_BASE_URL || '',
};
