/* CodeJudge single-page frontend (vanilla JS, no build step). */
(() => {
'use strict';

// ---------------- Utilities ----------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vclass = v => 'v v-' + String(v || 'Pending').replace(/\s+/g, '');
const SHORT = { 'Accepted': 'AC', 'Wrong Answer': 'WA', 'Time Limit Exceeded': 'TLE', 'Runtime Error': 'RE', 'Memory Limit Exceeded': 'MLE',
  'Output Limit Exceeded': 'OLE', 'Compilation Error': 'CE', 'Skipped': 'SKIP', 'System Error': 'SE', 'Pending': 'QUEUED', 'Judging': 'JUDGING' };
const verdictTag = (v, short) => `<span class="${vclass(v)}">${esc(short ? (SHORT[v] || v) : v)}</span>`;
const LANGS = { python: 'Python 3', cpp: 'C++17', javascript: 'JavaScript' };
const CM_MODE = { python: 'python', cpp: 'text/x-c++src', javascript: 'javascript' };
const fmtDate = s => { if (!s) return ''; const d = new Date(s.replace(' ', 'T') + 'Z'); return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

// Minimal, safe markdown: escape first, then **bold**, `code`, paragraphs.
function md(text) {
  return esc(text).split(/\n{2,}/).map(p => '<p>' + p
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>') + '</p>').join('');
}

let toastTimer;
function toast(msg, isErr) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.className = 'toast', 3200);
}

// ---------------- API ----------------
const auth = {
  token: store.get('cj_token'),
  user: JSON.parse(store.get('cj_user') || 'null'),
  set(token, user) { this.token = token; this.user = user; store.set('cj_token', token); store.set('cj_user', JSON.stringify(user)); },
  clear() { this.token = null; this.user = null; store.del('cj_token'); store.del('cj_user'); },
};

async function api(method, url, body) {
  const res = await fetch('/api' + url, {
    method, headers: { 'Content-Type': 'application/json', ...(auth.token ? { Authorization: 'Bearer ' + auth.token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && auth.token) { auth.clear(); location.hash = '#/login'; }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ---------------- Router ----------------
const routes = [];
const route = (pattern, handler, opts = {}) => routes.push({ re: new RegExp('^' + pattern.replace(/:(\w+)/g, '([^/]+)') + '$'), handler, ...opts });
let cleanup = null; // per-page teardown (timers etc.)

async function render() {
  if (cleanup) { cleanup(); cleanup = null; }
  const path = location.hash.slice(1) || '/';
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    if (!r.public && !auth.user) { location.hash = '#/login'; return; }
    if (r.public && auth.user) { location.hash = '#/dashboard'; return; }
    if (r.roles && !r.roles.includes(auth.user.role)) { location.hash = '#/dashboard'; return; }
    try { await r.handler(...m.slice(1)); }
    catch (e) { shell(`<div class="card empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p></div>`); }
    return;
  }
  location.hash = auth.user ? '#/dashboard' : '#/login';
}
window.addEventListener('hashchange', render);

// ---------------- Shell ----------------
function shell(content, active = '') {
  const u = auth.user;
  const link = (href, ico, label, key) => `<a href="#${href}" class="${active === key ? 'active' : ''}"><span class="ico">${ico}</span>${label}</a>`;
  let nav = link('/dashboard', '◧', 'Dashboard', 'dashboard') + link('/problems', '{}', 'Problems', 'problems') +
    link('/submissions', '≡', u.role === 'student' ? 'My Submissions' : 'Submissions', 'submissions') + link('/leaderboard', '★', 'Leaderboard', 'leaderboard');
  if (u.role !== 'student') nav += `<div class="nav-label">Manage</div>` + link('/manage/new', '+', 'New Problem', 'new');
  if (u.role === 'admin') nav += link('/admin/users', '◎', 'Users', 'users');
  $('#app').innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand"><div class="logo">&lt;/&gt;</div>CodeJudge</div>
        <nav class="nav">${nav}</nav>
        <div class="userbox">
          <div class="name">${esc(u.full_name)}</div>
          <div class="row between" style="margin-top:6px"><span class="pill role role-${u.role}">${u.role}</span>
          <button class="btn ghost sm" id="logout">Log out</button></div>
        </div>
      </aside>
      <main class="main">${content}</main>
    </div>`;
  $('#logout').onclick = () => { auth.clear(); location.hash = '#/login'; };
}

// ---------------- Auth pages ----------------
function authPage(mode) {
  const isLogin = mode === 'login';
  $('#app').innerHTML = `
  <div class="auth-wrap">
    <section class="auth-hero">
      <div class="brand" style="padding:0 0 30px"><div class="logo">&lt;/&gt;</div>CodeJudge</div>
      <h1>Write code. Get judged. <em>Get better.</em></h1>
      <p>An online judge for Python, C++ and JavaScript with sandboxed execution, hidden test cases and an AI Judge that reviews every submission.</p>
      <div class="terminal">
        <div><span class="dim">$</span> submit sum_of_two.cpp</div>
        <div class="dim">compiling… ok</div>
        <div>test 1 <span class="ok">AC</span> 4ms · test 2 <span class="ok">AC</span> 3ms · test 3 <span class="ok">AC</span> 5ms</div>
        <div>hidden tests <span class="ok">5/5 passed</span></div>
        <div><span class="ok">✔ Accepted</span> <span class="dim">· AI Judge score 9/10</span></div>
      </div>
    </section>
    <section class="auth-form">
      <div class="card">
        <h2>${isLogin ? 'Welcome back' : 'Create your account'}</h2>
        <p class="muted small" style="margin-top:0">${isLogin ? 'Log in to continue solving.' : 'New accounts are student accounts.'}</p>
        <form id="authForm">
          ${isLogin ? '' : '<div class="field"><label>Full name</label><input name="full_name" required maxlength="60"></div>'}
          <div class="field"><label>Username</label><input name="username" required autocomplete="username" maxlength="30"></div>
          <div class="field"><label>Password</label><input name="password" type="password" required autocomplete="${isLogin ? 'current-password' : 'new-password'}" minlength="6"></div>
          <div class="error-msg" id="authErr"></div>
          <button class="btn primary" style="width:100%">${isLogin ? 'Log in' : 'Sign up'}</button>
        </form>
        <p class="small muted" style="text-align:center;margin:16px 0 0">${isLogin ? 'No account? <a href="#/register">Sign up</a>' : 'Have an account? <a href="#/login">Log in</a>'}</p>
        ${isLogin ? `<div class="nav-label" style="padding-left:0">Demo accounts</div>
        <div class="demo-logins">
          <button class="btn sm" data-demo="student">Student</button>
          <button class="btn sm" data-demo="teacher">Teacher</button>
          <button class="btn sm" data-demo="admin">Admin</button>
        </div>` : ''}
      </div>
    </section>
  </div>`;
  const form = $('#authForm');
  const submit = async () => {
    const body = Object.fromEntries(new FormData(form));
    try {
      const r = await api('POST', isLogin ? '/auth/login' : '/auth/register', body);
      auth.set(r.token, r.user); location.hash = '#/dashboard';
    } catch (e) { $('#authErr').textContent = e.message; }
  };
  form.onsubmit = e => { e.preventDefault(); submit(); };
  $$('[data-demo]').forEach(b => b.onclick = () => {
    form.username.value = b.dataset.demo; form.password.value = b.dataset.demo + '123'; submit();
  });
}
route('/login', () => authPage('login'), { public: true });
route('/register', () => authPage('register'), { public: true });

// ---------------- Dashboards ----------------
function verdictBars(verdicts) {
  const total = verdicts.reduce((a, v) => a + v.n, 0);
  if (!total) return '<div class="empty small">No submissions yet.</div>';
  const color = v => ({ 'Accepted': 'var(--ac)', 'Wrong Answer': 'var(--wa)', 'Time Limit Exceeded': 'var(--tle)', 'Runtime Error': 'var(--re)',
    'Memory Limit Exceeded': 'var(--mle)', 'Compilation Error': 'var(--ce)' }[v] || 'var(--cyan)');
  return `<div class="bars">${verdicts.map(v => `<div class="bar-row"><span>${verdictTag(v.verdict)}</span>
    <div class="bar"><span style="width:${(v.n / total * 100).toFixed(1)}%;background:${color(v.verdict)}"></span></div>
    <span class="mono muted">${v.n}</span></div>`).join('')}</div>`;
}

async function recentSubsTable(query, showUser) {
  const { submissions } = await api('GET', '/submissions?limit=8' + query);
  if (!submissions.length) return '<div class="empty small">No submissions yet. <a href="#/problems">Pick a problem</a> to start.</div>';
  return `<div class="table-wrap"><table><thead><tr><th>#</th>${showUser ? '<th>Student</th>' : ''}<th>Problem</th><th>Language</th><th>Verdict</th><th>When</th></tr></thead><tbody>
    ${submissions.map(s => `<tr><td><a href="#/submission/${s.id}" class="mono">${s.id}</a></td>${showUser ? `<td>${esc(s.full_name)}</td>` : ''}
    <td><a href="#/problem/${s.problem_id}">${esc(s.problem_title)}</a></td><td class="muted">${LANGS[s.language]}</td>
    <td>${verdictTag(s.verdict || s.status)}</td><td class="muted small">${fmtDate(s.created_at)}</td></tr>`).join('')}</tbody></table></div>`;
}

route('/dashboard', async () => {
  const d = await api('GET', '/stats/dashboard');
  const u = auth.user;
  let html;
  if (d.role === 'student') {
    const pct = d.totalProblems ? Math.round(d.solved / d.totalProblems * 100) : 0;
    const acc = d.attempts ? Math.round(d.accepted / d.attempts * 100) : 0;
    html = `
      <div class="page-head"><div><h1>Hi, ${esc(u.full_name.split(' ')[0])} 👋</h1><p>Here's how your practice is going.</p></div>
        <a class="btn primary" href="#/problems">Solve a problem →</a></div>
      <div class="grid grid-4">
        <div class="card stat accent"><div class="label">Solved</div><div class="value">${d.solved}<span class="faint" style="font-size:18px">/${d.totalProblems}</span></div><div class="sub">problems accepted</div></div>
        <div class="card stat"><div class="label">Submissions</div><div class="value">${d.attempts}</div><div class="sub">total attempts</div></div>
        <div class="card stat"><div class="label">Acceptance</div><div class="value">${acc}%</div><div class="sub">accepted / attempts</div></div>
        <div class="card stat"><div class="label">Rank</div><div class="value">#${d.rank}</div><div class="sub">on the leaderboard</div></div>
      </div>
      <div class="grid grid-3" style="margin-top:16px">
        <div class="card" style="display:flex;gap:22px;align-items:center">
          <div class="progress-ring" style="--p:${pct}"><div><div class="mono" style="font-size:24px;font-weight:700">${pct}%</div><div class="faint small">complete</div></div></div>
          <div style="flex:1">${d.byDifficulty.map(x => `<div class="row between" style="margin:6px 0"><span class="pill diff-${x.difficulty}">${x.difficulty}</span><span class="mono">${x.solved}/${x.total}</span></div>`).join('')}</div>
        </div>
        <div class="card" style="grid-column:span 2"><h3>Verdict breakdown</h3>${verdictBars(d.verdicts)}</div>
      </div>
      <div class="card" style="margin-top:16px"><div class="row between"><h3>Recent submissions</h3><a href="#/submissions" class="small">View all</a></div>${await recentSubsTable('', false)}</div>`;
  } else if (d.role === 'teacher') {
    html = `
      <div class="page-head"><div><h1>Teacher dashboard</h1><p>Your problems and how students are doing on them.</p></div>
        <a class="btn primary" href="#/manage/new">+ New problem</a></div>
      <div class="grid grid-3">
        <div class="card stat accent"><div class="label">My problems</div><div class="value">${d.problems.length}</div><div class="sub">${d.problems.filter(p => p.published).length} published</div></div>
        <div class="card stat"><div class="label">Submissions</div><div class="value">${d.totalSubmissions}</div><div class="sub">on your problems</div></div>
        <div class="card stat"><div class="label">Active students</div><div class="value">${d.students}</div><div class="sub">registered</div></div>
      </div>
      <div class="grid grid-2" style="margin-top:16px">
        <div class="card flush"><div class="table-wrap"><table><thead><tr><th>Problem</th><th>Students</th><th>Acceptance</th><th>Avg AI score</th><th></th></tr></thead><tbody>
        ${d.problems.map(p => `<tr><td><a href="#/problem/${p.id}">${esc(p.title)}</a> ${p.published ? '' : '<span class="pill" style="background:var(--bg-2)">draft</span>'}</td>
          <td class="mono">${p.students}</td><td class="mono">${p.submissions ? Math.round(p.accepted / p.submissions * 100) + '%' : '—'}</td>
          <td class="mono">${p.avg_ai_score ?? '—'}</td><td><a class="btn sm" href="#/manage/${p.id}">Edit</a></td></tr>`).join('') || '<tr><td colspan="5" class="empty">No problems yet.</td></tr>'}
        </tbody></table></div></div>
        <div class="card"><h3>Verdicts on your problems</h3>${verdictBars(d.verdicts)}</div>
      </div>
      <div class="card" style="margin-top:16px"><div class="row between"><h3>Latest student submissions</h3><a href="#/submissions" class="small">View all</a></div>${await recentSubsTable('', true)}</div>`;
  } else {
    const n = r => (d.users.find(x => x.role === r) || {}).n || 0;
    const sb = d.system.sandbox;
    html = `
      <div class="page-head"><div><h1>Admin dashboard</h1><p>Platform overview and system health.</p></div>
        <a class="btn primary" href="#/admin/users">Manage users</a></div>
      <div class="grid grid-4">
        <div class="card stat accent"><div class="label">Users</div><div class="value">${n('student') + n('teacher') + n('admin')}</div><div class="sub">${n('student')} students · ${n('teacher')} teachers · ${n('admin')} admins</div></div>
        <div class="card stat"><div class="label">Problems</div><div class="value">${d.problems}</div><div class="sub">in the problem set</div></div>
        <div class="card stat"><div class="label">Submissions</div><div class="value">${d.submissions}</div><div class="sub">${d.today} today</div></div>
        <div class="card stat"><div class="label">Judge queue</div><div class="value">${d.system.queue}</div><div class="sub">jobs running/waiting</div></div>
      </div>
      <div class="grid grid-2" style="margin-top:16px">
        <div class="card"><h3>System status</h3>
          <div class="row" style="margin:10px 0"><span class="status-dot ${sb.secure ? '' : 'warn'}"></span><strong>Sandbox: ${esc(sb.mode)}</strong>${sb.secure ? '' : '<span class="pill diff-Medium">reduced isolation</span>'}</div>
          <p class="muted small" style="margin:0 0 14px">${esc(sb.details)}</p>
          <div class="row"><span class="status-dot ${d.system.ai === 'offline' ? 'warn' : ''}"></span><strong>AI Judge: ${d.system.ai === 'offline' ? 'offline rule-based reviewer' : esc(d.system.ai) + ' API'}</strong></div>
          <p class="muted small" style="margin:6px 0 0">${d.system.ai === 'offline' ? 'Set AI_API_KEY in .env to use an LLM.' : 'LLM reviews are active.'}</p>
          <h3 style="margin-top:20px">Submissions by language</h3>
          ${d.byLanguage.map(l => `<div class="row between" style="margin:6px 0"><span>${LANGS[l.language] || esc(l.language)}</span><span class="mono">${l.n}</span></div>`).join('') || '<p class="muted small">None yet.</p>'}
        </div>
        <div class="card"><h3>All verdicts</h3>${verdictBars(d.verdicts)}</div>
      </div>
      <div class="card" style="margin-top:16px"><div class="row between"><h3>Latest submissions</h3><a href="#/submissions" class="small">View all</a></div>${await recentSubsTable('', true)}</div>`;
  }
  shell(html, 'dashboard');
});

// ---------------- Problems list ----------------
route('/problems', async () => {
  const { problems } = await api('GET', '/problems');
  const u = auth.user;
  const draw = filter => problems.filter(p => !filter || p.difficulty === filter).map(p => `
    <tr><td class="mono faint">${p.id}</td>
      <td><a href="#/problem/${p.id}"><strong>${esc(p.title)}</strong></a> ${p.published ? '' : '<span class="pill" style="background:var(--bg-2);color:var(--muted)">draft</span>'}</td>
      <td><span class="pill diff-${p.difficulty}">${p.difficulty}</span></td>
      <td class="mono muted">${p.submissions ? Math.round(p.accepted / p.submissions * 100) + '%' : '—'}</td>
      <td class="mono muted">${p.solvers}</td>
      <td>${p.solved ? '<span class="v v-Accepted">✔ Solved</span>' : ''}</td>
      <td style="text-align:right">${p.can_edit ? `<a class="btn sm" href="#/manage/${p.id}">Edit</a> ` : ''}<a class="btn sm ${u.role === 'student' ? 'primary' : ''}" href="#/problem/${p.id}">${u.role === 'student' ? 'Solve' : 'Open'}</a></td></tr>`).join('');
  shell(`
    <div class="page-head"><div><h1>Problems</h1><p>${problems.length} problems · Python, C++ and JavaScript supported</p></div>
      <div class="row"><select id="diffFilter" style="width:auto"><option value="">All difficulties</option><option>Easy</option><option>Medium</option><option>Hard</option></select>
      ${u.role !== 'student' ? '<a class="btn primary" href="#/manage/new">+ New problem</a>' : ''}</div></div>
    <div class="card flush"><div class="table-wrap"><table><thead><tr><th>#</th><th>Title</th><th>Difficulty</th><th>Acceptance</th><th>Solvers</th><th>Status</th><th></th></tr></thead>
    <tbody id="plist">${draw('') || '<tr><td colspan="7" class="empty">No problems yet.</td></tr>'}</tbody></table></div></div>`, 'problems');
  $('#diffFilter').onchange = e => { $('#plist').innerHTML = draw(e.target.value) || '<tr><td colspan="7" class="empty">No problems match.</td></tr>'; };
});

// ---------------- Solve page (IDE) ----------------
const TEMPLATES = {
  python: `import sys\n\ndef main():\n    data = sys.stdin.read().split()\n    # TODO: solve the problem\n    print(data)\n\nmain()\n`,
  cpp: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    // TODO: solve the problem\n    return 0;\n}\n`,
  javascript: `const input = require('fs').readFileSync(0, 'utf8');\nconst lines = input.split('\\n');\n// TODO: solve the problem\nconsole.log(lines[0]);\n`,
};

route('/problem/:id', async id => {
  const { problem: p } = await api('GET', '/problems/' + id);
  shell(`
  <div class="ide">
    <section class="pane">
      <div class="statement">
        <div class="row between"><a href="#/problems" class="small">← Problems</a>${p.can_edit ? `<a class="btn sm" href="#/manage/${p.id}">Edit problem</a>` : ''}</div>
        <h1 style="margin-top:14px">${esc(p.title)}</h1>
        <div class="meta"><span class="pill diff-${p.difficulty}">${p.difficulty}</span>
          <span class="pill">⏱ ${p.time_limit_ms} ms</span><span class="pill">▤ ${p.memory_limit_mb} MB</span>
          <span class="pill">by ${esc(p.author_name || 'unknown')}</span></div>
        ${md(p.statement)}
        <h3>Input</h3>${md(p.input_format)}
        <h3>Output</h3>${md(p.output_format)}
        <h3>Examples</h3>
        ${p.samples.map((s, i) => `<div class="sample">
          <div class="io"><div class="io-h">Input ${i + 1}</div><pre>${esc(s.input)}</pre></div>
          <div class="io"><div class="io-h">Output ${i + 1}</div><pre>${esc(s.output)}</pre></div></div>`).join('')}
        <div class="hidden-note"><span class="lock">🔒</span><span>Your submission is also judged on <strong>${p.hidden_count} hidden test${p.hidden_count === 1 ? '' : 's'}</strong>. Their data is never shown.</span></div>
        <h3>My submissions</h3><div id="mySubs" class="small muted">Loading…</div>
      </div>
    </section>
    <section class="pane">
      <div class="toolbar">
        <select id="lang">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <button class="btn ghost sm" id="resetCode" title="Reset to template">↺ Reset</button>
        <span style="flex:1"></span>
        <button class="btn sm" id="runBtn">▶ Run</button>
        <button class="btn primary sm" id="submitBtn">Submit</button>
      </div>
      <div class="editor-wrap" id="editorWrap"></div>
      <div class="console">
        <div class="tabs"><button data-tab="result" class="active">Result</button><button data-tab="custom">Custom input</button></div>
        <div class="console-body" id="tab-result"><div class="muted small">Press <strong>Run</strong> to test against the examples, or <strong>Submit</strong> to be judged on all tests.</div></div>
        <div class="console-body hidden" id="tab-custom">
          <label>Input passed to your program on stdin</label>
          <textarea id="customInput" rows="4">${esc(p.samples[0] ? p.samples[0].input : '')}</textarea>
          <div class="row" style="margin-top:10px"><button class="btn sm" id="runCustom">▶ Run with this input</button></div>
          <div id="customOut" style="margin-top:12px"></div>
        </div>
      </div>
    </section>
  </div>`, 'problems');

  // Editor
  const langSel = $('#lang');
  langSel.value = store.get('cj_lang') || 'python';
  const draftKey = () => `cj_draft_${p.id}_${langSel.value}`;
  let editor;
  if (window.CodeMirror) {
    editor = CodeMirror($('#editorWrap'), { value: store.get(draftKey()) || TEMPLATES[langSel.value], mode: CM_MODE[langSel.value],
      lineNumbers: true, indentUnit: 4, tabSize: 4, matchBrackets: true, autoCloseBrackets: true,
      extraKeys: { Tab: cm => cm.somethingSelected() ? cm.indentSelection('add') : cm.replaceSelection('    ') } });
  } else { // offline fallback
    const ta = document.createElement('textarea'); ta.className = 'fallback'; ta.spellcheck = false;
    ta.value = store.get(draftKey()) || TEMPLATES[langSel.value]; $('#editorWrap').appendChild(ta);
    editor = { getValue: () => ta.value, setValue: v => { ta.value = v; }, setOption() {}, on: (e, f) => ta.addEventListener('input', f) };
  }
  editor.on('change', () => store.set(draftKey(), editor.getValue()));
  langSel.onchange = () => {
    store.set('cj_lang', langSel.value);
    editor.setOption('mode', CM_MODE[langSel.value]);
    editor.setValue(store.get(draftKey()) || TEMPLATES[langSel.value]);
  };
  $('#resetCode').onclick = () => { if (confirm('Replace your code with the starter template?')) { editor.setValue(TEMPLATES[langSel.value]); } };

  // Tabs
  const showTab = t => { $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === t)); $('#tab-result').classList.toggle('hidden', t !== 'result'); $('#tab-custom').classList.toggle('hidden', t !== 'custom'); };
  $$('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));

  const busy = on => { $('#runBtn').disabled = on; $('#submitBtn').disabled = on; $('#runCustom').disabled = on; };
  const out = $('#tab-result');

  // Run against samples
  $('#runBtn').onclick = async () => {
    showTab('result'); busy(true);
    out.innerHTML = '<div class="muted"><span class="spinner"></span> Running examples…</div>';
    try {
      const r = await api('POST', '/submissions/run', { problem_id: p.id, language: langSel.value, code: editor.getValue() });
      out.innerHTML = resultView(r, { title: r.verdict === 'Accepted' ? 'All examples passed' : r.verdict, sub: `${r.passed}/${r.total} examples · Run only, not saved` });
      bindTestChips(out, r.results);
    } catch (e) { out.innerHTML = `<div class="error-msg">${esc(e.message)}</div>`; }
    busy(false);
  };

  // Custom input
  $('#runCustom').onclick = async () => {
    busy(true); const box = $('#customOut'); box.innerHTML = '<div class="muted"><span class="spinner"></span> Running…</div>';
    try {
      const r = await api('POST', '/submissions/run', { problem_id: p.id, language: langSel.value, code: editor.getValue(), custom_input: $('#customInput').value });
      box.innerHTML = `<div class="row" style="margin-bottom:8px">${verdictTag(r.status)}<span class="muted small mono">${r.time_ms} ms</span></div>
        <div class="io"><div class="io-h">stdout</div><pre>${esc(r.stdout) || '<span class="faint">(empty)</span>'}</pre></div>
        ${r.stderr ? `<div class="io" style="margin-top:8px"><div class="io-h">stderr</div><pre style="color:#fca5a5">${esc(r.stderr)}</pre></div>` : ''}`;
    } catch (e) { box.innerHTML = `<div class="error-msg">${esc(e.message)}</div>`; }
    busy(false);
  };

  // Submit and poll
  let pollTimer = null;
  cleanup = () => clearTimeout(pollTimer);
  $('#submitBtn').onclick = async () => {
    showTab('result'); busy(true);
    out.innerHTML = '<div class="muted"><span class="spinner"></span> Submitting…</div>';
    try {
      const { id: sid } = await api('POST', '/submissions', { problem_id: p.id, language: langSel.value, code: editor.getValue() });
      const poll = async () => {
        const { submission: s } = await api('GET', '/submissions/' + sid);
        if (s.status !== 'Done') {
          out.innerHTML = `<div class="muted"><span class="spinner"></span> ${s.status === 'Pending' ? 'Waiting in queue' : 'Judging'}… (submission #${s.id})</div>`;
          pollTimer = setTimeout(poll, 700); return;
        }
        out.innerHTML = submissionResult(s);
        bindTestChips(out, s.results);
        busy(false); loadMySubs();
        if (s.ai_status === 'pending') pollTimer = setTimeout(pollAi, 1200);
        function pollAi() {
          api('GET', '/submissions/' + sid).then(({ submission: s2 }) => {
            if (s2.ai_status === 'pending') { pollTimer = setTimeout(pollAi, 1200); return; }
            const slot = $('#aiSlot', out); if (slot) slot.innerHTML = aiView(s2);
          }).catch(() => {});
        }
      };
      poll();
    } catch (e) { out.innerHTML = `<div class="error-msg">${esc(e.message)}</div>`; busy(false); }
  };

  async function loadMySubs() {
    const { submissions } = await api('GET', `/submissions?mine=1&problem_id=${p.id}&limit=10`);
    $('#mySubs').innerHTML = submissions.length ? `<table><tbody>${submissions.map(s => `<tr><td><a class="mono" href="#/submission/${s.id}">#${s.id}</a></td>
      <td>${verdictTag(s.verdict || s.status)}</td><td class="muted">${LANGS[s.language]}</td><td class="faint">${fmtDate(s.created_at)}</td></tr>`).join('')}</tbody></table>`
      : 'No submissions yet.';
  }
  loadMySubs();
});

function bannerClass(v) { return v === 'Accepted' ? 'ok' : v === 'Time Limit Exceeded' || v === 'Memory Limit Exceeded' ? 'warn' : 'bad'; }

function resultView(r, { title, sub }) {
  if (r.verdict === 'Compilation Error' || r.verdict === 'System Error') {
    return `<div class="verdict-banner bad"><div><div class="big">${esc(r.verdict)}</div><div class="small muted">${esc(sub)}</div></div></div>
      <div class="io"><div class="io-h">Compiler output</div><pre style="color:#fca5a5">${esc(r.compileOutput || r.compile_output || '')}</pre></div>`;
  }
  return `<div class="verdict-banner ${bannerClass(r.verdict)}"><div><div class="big">${esc(title)}</div><div class="small muted">${esc(sub)}</div></div>
      <div class="mono small muted">max ${r.maxTimeMs ?? r.max_time_ms ?? 0} ms</div></div>
    ${testChips(r.results)}<div class="test-detail"></div>`;
}

function testChips(results) {
  return `<div class="tests">${results.map((t, i) => {
    const visible = t.input !== undefined;
    return `<div class="test-chip ${visible ? 'clickable' : ''}" data-i="${i}" title="${visible ? 'Click to see details' : 'Hidden test: data is protected'}">
      <span class="t">${t.is_sample ? 'Example' : (visible ? 'Hidden' : '🔒 Hidden')} ${t.index}</span>${verdictTag(t.verdict, true)} ${t.time_ms != null ? `<span class="faint">${t.time_ms}ms</span>` : ''}</div>`;
  }).join('')}</div>`;
}

function bindTestChips(root, results) {
  const detail = $('.test-detail', root);
  if (!detail) return;
  const firstVisibleFail = results.findIndex(t => t.input !== undefined && t.verdict !== 'Accepted' && t.verdict !== 'Skipped');
  const show = i => {
    const t = results[i]; if (!t || t.input === undefined) return;
    $$('.test-chip', root).forEach(c => c.classList.toggle('sel', +c.dataset.i === i));
    detail.innerHTML = `<div class="grid grid-3" style="gap:10px">
      <div class="io"><div class="io-h">Input</div><pre>${esc(t.input)}</pre></div>
      <div class="io"><div class="io-h">Expected</div><pre>${esc(t.expected)}</pre></div>
      <div class="io"><div class="io-h">Your output ${verdictTag(t.verdict, true)}</div><pre>${esc(t.output) || '<span class="faint">(empty)</span>'}</pre></div></div>
      ${t.stderr ? `<div class="io" style="margin-top:10px"><div class="io-h">stderr</div><pre style="color:#fca5a5">${esc(t.stderr)}</pre></div>` : ''}`;
  };
  $$('.test-chip.clickable', root).forEach(c => c.onclick = () => show(+c.dataset.i));
  if (firstVisibleFail >= 0) show(firstVisibleFail);
}

function submissionResult(s) {
  const sub = `${s.passed}/${s.total} tests passed · ${LANGS[s.language]} · submission #${s.id}`;
  const title = s.verdict === 'Accepted' ? '✔ Accepted' : s.verdict;
  return resultView({ ...s, results: s.results }, { title, sub }) + `<div id="aiSlot" style="margin-top:14px">${aiView(s)}</div>`;
}

function aiView(s) {
  if (s.ai_status === 'pending') return '<div class="ai-card"><h4>🤖 AI Judge <span class="spinner"></span></h4><p class="small muted" style="margin:6px 0 0">Reviewing your code…</p></div>';
  if (s.ai_status === 'failed') return `<div class="ai-card"><h4>🤖 AI Judge</h4><p class="small muted">Review failed. <button class="btn sm" data-ai-retry="${s.id}">Retry</button></p></div>`;
  const f = s.ai_feedback; if (!f) return '';
  const sc = f.quality_score; const col = sc >= 8 ? 'var(--ac)' : sc >= 5 ? 'var(--tle)' : 'var(--wa)';
  const list = (arr, empty) => arr && arr.length ? `<ul>${arr.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="faint small" style="margin:0">${empty}</p>`;
  return `<div class="ai-card">
    <div class="row between" style="align-items:flex-start;flex-wrap:nowrap">
      <div><h4>🤖 AI Judge <span class="ai-badge">${esc(f.provider === 'offline' ? 'offline · ' + f.model : f.provider + ' · ' + f.model)}</span></h4>
        <p style="margin:8px 0 0">${esc(f.summary)}</p>
        <div class="row small muted" style="margin-top:6px"><span>Time: <span class="mono">${esc(f.time_complexity)}</span></span><span>Space: <span class="mono">${esc(f.space_complexity)}</span></span></div></div>
      <div class="score-ring" style="border:3px solid ${col};color:${col}" title="Code quality score">${sc}</div>
    </div>
    <div class="ai-cols">
      <div><h5 style="color:var(--ac)">Strengths</h5>${list(f.strengths, 'None noted.')}</div>
      <div><h5 style="color:var(--wa)">Issues</h5>${list(f.issues, 'No issues found.')}</div>
      <div><h5 style="color:var(--cyan)">Hints</h5>${list(f.hints, 'No hints needed.')}</div>
    </div></div>`;
}

// AI retry buttons (delegated)
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-ai-retry]'); if (!b) return;
  b.disabled = true; b.textContent = 'Reviewing…';
  try { const { submission } = await api('POST', `/submissions/${b.dataset.aiRetry}/ai`); const slot = b.closest('#aiSlot'); if (slot) slot.innerHTML = aiView(submission); else render(); }
  catch (err) { toast(err.message, true); b.disabled = false; b.textContent = 'Retry'; }
});

// ---------------- Submissions ----------------
route('/submissions', async () => {
  const u = auth.user;
  const { problems } = await api('GET', '/problems');
  const showUser = u.role !== 'student';
  const load = async () => {
    const pid = $('#fProblem').value, v = $('#fVerdict').value;
    const { submissions } = await api('GET', `/submissions?limit=100${pid ? '&problem_id=' + pid : ''}${v ? '&verdict=' + encodeURIComponent(v) : ''}`);
    $('#subsBody').innerHTML = submissions.map(s => `<tr><td><a class="mono" href="#/submission/${s.id}">#${s.id}</a></td>
      ${showUser ? `<td>${esc(s.full_name)} <span class="faint small">@${esc(s.username)}</span></td>` : ''}
      <td><a href="#/problem/${s.problem_id}">${esc(s.problem_title)}</a></td><td class="muted">${LANGS[s.language]}</td>
      <td>${verdictTag(s.verdict || s.status)}</td><td class="mono muted">${s.passed}/${s.total}</td>
      <td class="mono muted">${s.max_time_ms != null ? s.max_time_ms + ' ms' : '—'}</td>
      <td class="mono">${s.ai_score != null ? s.ai_score + '/10' : '—'}</td><td class="muted small">${fmtDate(s.created_at)}</td></tr>`).join('')
      || `<tr><td colspan="9" class="empty">No submissions found.</td></tr>`;
  };
  shell(`<div class="page-head"><div><h1>${u.role === 'student' ? 'My submissions' : 'Submissions'}</h1>
      <p>${u.role === 'teacher' ? 'Submissions to your problems.' : u.role === 'admin' ? 'All submissions on the platform.' : 'Every attempt you have made.'}</p></div>
      <div class="row"><select id="fProblem" style="width:auto"><option value="">All problems</option>${problems.map(p => `<option value="${p.id}">${esc(p.title)}</option>`).join('')}</select>
      <select id="fVerdict" style="width:auto"><option value="">All verdicts</option>${['Accepted', 'Wrong Answer', 'Time Limit Exceeded', 'Runtime Error', 'Memory Limit Exceeded', 'Compilation Error'].map(v => `<option>${v}</option>`).join('')}</select></div></div>
    <div class="card flush"><div class="table-wrap"><table><thead><tr><th>#</th>${showUser ? '<th>Student</th>' : ''}<th>Problem</th><th>Language</th><th>Verdict</th><th>Tests</th><th>Time</th><th>AI score</th><th>When</th></tr></thead>
    <tbody id="subsBody"><tr><td colspan="9" class="empty"><span class="spinner"></span></td></tr></tbody></table></div></div>`, 'submissions');
  $('#fProblem').onchange = load; $('#fVerdict').onchange = load;
  await load();
});

route('/submission/:id', async id => {
  const { submission: s } = await api('GET', '/submissions/' + id);
  shell(`<div class="page-head"><div><a href="#/submissions" class="small">← Submissions</a>
      <h1 style="margin-top:8px">Submission #${s.id}</h1>
      <p>${esc(s.full_name)} · <a href="#/problem/${s.problem_id}">${esc(s.problem_title)}</a> · ${LANGS[s.language]} · ${fmtDate(s.created_at)}</p></div>
      ${s.hidden_revealed ? '<span class="pill diff-Medium">Teacher view: hidden test data visible</span>' : ''}</div>
    <div class="card" id="subRes">${s.status === 'Done' ? submissionResult(s) : `<span class="spinner"></span> ${esc(s.status)}…`}</div>
    <div class="card"><div class="row between"><h3>Source code</h3><button class="btn sm" id="copyCode">Copy</button></div><pre class="code-view">${esc(s.code)}</pre></div>`, 'submissions');
  if (s.status === 'Done') bindTestChips($('#subRes'), s.results);
  $('#copyCode').onclick = () => navigator.clipboard.writeText(s.code).then(() => toast('Code copied.'), () => toast('Copy failed.', true));
  if (s.status !== 'Done' || s.ai_status === 'pending') { const t = setTimeout(render, 1500); cleanup = () => clearTimeout(t); }
});

// ---------------- Leaderboard ----------------
route('/leaderboard', async () => {
  const { leaderboard } = await api('GET', '/stats/leaderboard');
  const medal = i => ['🥇', '🥈', '🥉'][i] || `<span class="mono faint">${i + 1}</span>`;
  shell(`<div class="page-head"><div><h1>Leaderboard</h1><p>Ranked by problems solved, then by fewest attempts.</p></div></div>
    <div class="card flush"><div class="table-wrap"><table><thead><tr><th style="width:60px">Rank</th><th>Student</th><th>Solved</th><th>Attempts</th><th>Last accepted</th></tr></thead><tbody>
    ${leaderboard.map((r, i) => `<tr ${r.id === auth.user.id ? 'style="background:#1a2414"' : ''}><td>${medal(i)}</td><td><strong>${esc(r.full_name)}</strong> <span class="faint small">@${esc(r.username)}</span></td>
      <td class="mono" style="color:var(--accent);font-weight:700">${r.solved}</td><td class="mono muted">${r.attempts}</td><td class="muted small">${fmtDate(r.last_ac) || '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No students yet.</td></tr>'}
    </tbody></table></div></div>`, 'leaderboard');
});

// ---------------- Problem editor (teacher/admin) ----------------
async function problemEditor(id) {
  const isNew = !id;
  let p = { title: '', statement: '', input_format: '', output_format: '', difficulty: 'Easy', time_limit_ms: 2000, memory_limit_mb: 256, published: 1,
    tests: [{ input: '', expected_output: '', is_sample: true }, { input: '', expected_output: '', is_sample: false }] };
  if (!isNew) {
    p = (await api('GET', '/problems/' + id)).problem;
    if (!p.can_edit) { location.hash = '#/problem/' + id; return; }
  }
  shell(`<div class="page-head"><div><a href="#/problems" class="small">← Problems</a><h1 style="margin-top:8px">${isNew ? 'New problem' : 'Edit problem'}</h1>
      <p>Samples are shown to students. Hidden tests are used for judging and are never revealed.</p></div>
      <div class="row">${isNew ? '' : '<button class="btn danger" id="delP">Delete</button>'}<button class="btn primary" id="saveP">Save problem</button></div></div>
    <form id="pForm" class="grid" style="grid-template-columns: 1.3fr 1fr; align-items:start">
      <div class="card">
        <div class="field"><label>Title</label><input name="title" value="${esc(p.title)}" maxlength="120" required></div>
        <div class="field"><label>Statement <span class="faint">(supports **bold** and \`code\`)</span></label><textarea name="statement" rows="8" style="font-family:var(--sans);font-size:14px">${esc(p.statement)}</textarea></div>
        <div class="grid grid-2"><div class="field"><label>Input format</label><textarea name="input_format" rows="3" style="font-family:var(--sans);font-size:14px">${esc(p.input_format)}</textarea></div>
        <div class="field"><label>Output format</label><textarea name="output_format" rows="3" style="font-family:var(--sans);font-size:14px">${esc(p.output_format)}</textarea></div></div>
      </div>
      <div class="card">
        <div class="field"><label>Difficulty</label><select name="difficulty">${['Easy', 'Medium', 'Hard'].map(d => `<option ${p.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
        <div class="grid grid-2"><div class="field"><label>Time limit (ms)</label><input name="time_limit_ms" type="number" min="200" max="10000" value="${p.time_limit_ms}"></div>
        <div class="field"><label>Memory limit (MB)</label><input name="memory_limit_mb" type="number" min="32" max="1024" value="${p.memory_limit_mb}"></div></div>
        <label class="checkbox"><input type="checkbox" name="published" ${p.published ? 'checked' : ''}> Published (visible to students)</label>
      </div>
    </form>
    <div class="card"><div class="row between"><h3>Test cases</h3><button class="btn sm" id="addTc">+ Add test case</button></div>
      <p class="small muted" style="margin-top:0">At least one sample and one hidden test are required. Output is compared ignoring trailing spaces and blank lines.</p>
      <div id="tcList"></div></div>`, isNew ? 'new' : 'problems');

  const tcList = $('#tcList');
  const tcHtml = (t, i) => `<div class="tc" data-i="${i}"><div class="row between" style="margin-bottom:8px"><strong class="mono">Test ${i + 1}</strong>
    <div class="row"><label class="checkbox"><input type="checkbox" class="tc-sample" ${t.is_sample ? 'checked' : ''}> Visible sample</label>
    <button class="btn danger sm tc-del" type="button">Remove</button></div></div>
    <div class="grid grid-2"><div><label>Input</label><textarea class="tc-in">${esc(t.input)}</textarea></div>
    <div><label>Expected output</label><textarea class="tc-out">${esc(t.expected_output)}</textarea></div></div></div>`;
  const collect = () => $$('.tc', tcList).map(el => ({ input: $('.tc-in', el).value, expected_output: $('.tc-out', el).value, is_sample: $('.tc-sample', el).checked }));
  const draw = tests => { tcList.innerHTML = tests.map(tcHtml).join(''); $$('.tc-del', tcList).forEach((b, i) => b.onclick = () => { const t = collect(); t.splice(i, 1); draw(t); }); };
  draw(p.tests);
  $('#addTc').onclick = () => draw([...collect(), { input: '', expected_output: '', is_sample: false }]);

  $('#saveP').onclick = async () => {
    const f = $('#pForm');
    const body = { title: f.title.value, statement: f.statement.value, input_format: f.input_format.value, output_format: f.output_format.value,
      difficulty: f.difficulty.value, time_limit_ms: +f.time_limit_ms.value, memory_limit_mb: +f.memory_limit_mb.value, published: f.published.checked, tests: collect() };
    try {
      if (isNew) { const r = await api('POST', '/problems', body); toast('Problem created.'); location.hash = '#/problem/' + r.id; }
      else { await api('PUT', '/problems/' + id, body); toast('Problem saved.'); location.hash = '#/problem/' + id; }
    } catch (e) { toast(e.message, true); }
  };
  if (!isNew) $('#delP').onclick = async () => {
    if (!confirm('Delete this problem and all its submissions? This cannot be undone.')) return;
    try { await api('DELETE', '/problems/' + id); toast('Problem deleted.'); location.hash = '#/problems'; } catch (e) { toast(e.message, true); }
  };
}
route('/manage/new', () => problemEditor(null), { roles: ['teacher', 'admin'] });
route('/manage/:id', id => problemEditor(id), { roles: ['teacher', 'admin'] });

// ---------------- Admin: users ----------------
route('/admin/users', async () => {
  const { users } = await api('GET', '/admin/users');
  shell(`<div class="page-head"><div><h1>Users</h1><p>Create teacher accounts, change roles, disable or remove users.</p></div></div>
    <div class="card"><h3>Create user</h3>
      <form id="newUser" class="grid" style="grid-template-columns: 1fr 1fr 1fr 140px auto; align-items:end">
        <div><label>Full name</label><input name="full_name" required maxlength="60"></div>
        <div><label>Username</label><input name="username" required maxlength="30"></div>
        <div><label>Password</label><input name="password" type="password" required minlength="6"></div>
        <div><label>Role</label><select name="role"><option>student</option><option selected>teacher</option><option>admin</option></select></div>
        <button class="btn primary">Create</button>
      </form></div>
    <div class="card flush"><div class="table-wrap"><table><thead><tr><th>#</th><th>Name</th><th>Username</th><th>Role</th><th>Solved</th><th>Submissions</th><th>Status</th><th></th></tr></thead><tbody>
    ${users.map(x => `<tr data-id="${x.id}"><td class="mono faint">${x.id}</td><td>${esc(x.full_name)}</td><td class="mono">@${esc(x.username)}</td>
      <td><select class="u-role" style="width:auto;padding:5px 8px" ${x.id === auth.user.id ? 'disabled' : ''}>${['student', 'teacher', 'admin'].map(r => `<option ${x.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
      <td class="mono">${x.solved}</td><td class="mono">${x.submissions}</td>
      <td>${x.active ? '<span class="v v-Accepted">active</span>' : '<span class="v v-WrongAnswer">disabled</span>'}</td>
      <td style="text-align:right;white-space:nowrap">${x.id === auth.user.id ? '<span class="faint small">you</span>' : `
        <button class="btn sm u-toggle">${x.active ? 'Disable' : 'Enable'}</button>
        <button class="btn sm u-pass">Reset password</button>
        <button class="btn sm danger u-del">Delete</button>`}</td></tr>`).join('')}
    </tbody></table></div></div>`, 'users');

  $('#newUser').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/admin/users', Object.fromEntries(new FormData(e.target))); toast('User created.'); render(); } catch (err) { toast(err.message, true); }
  };
  $$('tr[data-id]').forEach(tr => {
    const uid = tr.dataset.id, x = users.find(u => String(u.id) === uid);
    const patch = async (body, msg) => { try { await api('PATCH', '/admin/users/' + uid, body); toast(msg); render(); } catch (err) { toast(err.message, true); render(); } };
    const sel = $('.u-role', tr); if (sel) sel.onchange = () => patch({ role: sel.value }, 'Role updated.');
    const tg = $('.u-toggle', tr); if (tg) tg.onclick = () => patch({ active: !x.active }, x.active ? 'User disabled.' : 'User enabled.');
    const pw = $('.u-pass', tr); if (pw) pw.onclick = () => { const v = prompt(`New password for @${x.username} (min 6 characters):`); if (v) patch({ password: v }, 'Password reset.'); };
    const del = $('.u-del', tr); if (del) del.onclick = async () => {
      if (!confirm(`Delete @${x.username} and all their submissions? This cannot be undone.`)) return;
      try { await api('DELETE', '/admin/users/' + uid); toast('User deleted.'); render(); } catch (err) { toast(err.message, true); }
    };
  });
}, { roles: ['admin'] });

route('/', () => { location.hash = auth.user ? '#/dashboard' : '#/login'; }, { public: false });

render();
})();
