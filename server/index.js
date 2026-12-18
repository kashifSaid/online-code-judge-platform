// CodeJudge server entry point.
const express = require('express');
const helmet = require('helmet');
const path = require('path');
const config = require('./config');
require('./db'); // create schema + seed
const executor = require('./judge/executor');
const ai = require('./ai/aiJudge');

const app = express();
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://cdnjs.cloudflare.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
    },
  },
}));
app.use(express.json({ limit: '10mb' }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/problems', require('./routes/problems'));
app.use('/api/submissions', require('./routes/submissions'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/stats', require('./routes/stats'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

app.use('/vendor/codemirror', express.static(path.join(__dirname, '..', 'node_modules', 'codemirror')));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use((req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// JSON error handler (bad JSON bodies, payload too large, unexpected errors)
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});

if (require.main === module) {
  app.listen(config.port, () => {
    const sb = executor.describe();
    console.log(`\n  CodeJudge running at http://localhost:${config.port}`);
    console.log(`  Sandbox: ${sb.mode}${sb.secure ? '' : ' (REDUCED ISOLATION - development only)'} - ${sb.details}`);
    console.log(`  AI Judge: ${ai.provider()}`);
    console.log('  Demo logins: admin/admin123, teacher/teacher123, student/student123\n');
  });
}

module.exports = app;
