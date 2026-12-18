// End-to-end smoke test: starts the app on a temporary database and checks the core workflows.
// Run with: npm test
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DB_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cj-test-')), 'test.db');
process.env.AI_PROVIDER = 'offline';
const app = require('../server/index');

let base, pass = 0, fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ✔', name); } else { fail++; console.log('  ✘', name, extra); } };
async function call(method, url, token, body) {
  const r = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const login = async (u, p) => (await call('POST', '/auth/login', null, { username: u, password: p })).body.token;
async function submitAndWait(token, problem_id, language, code) {
  const { body } = await call('POST', '/submissions', token, { problem_id, language, code });
  for (let i = 0; i < 120; i++) {
    const r = await call('GET', '/submissions/' + body.id, token);
    if (r.body.submission && r.body.submission.status === 'Done' && r.body.submission.ai_status !== 'pending') return r.body.submission;
    await new Promise(res => setTimeout(res, 250));
  }
  throw new Error('timeout waiting for judge');
}

const SOL = {
  sumPy: 'a, b = map(int, input().split())\nprint(a + b)\n',
  sumCpp: '#include <iostream>\nint main(){ long long a,b; std::cin>>a>>b; std::cout<<a+b<<"\\n"; }\n',
  sumCppWrong: '#include <iostream>\n// passes the examples but breaks on big values\nint main(){ long long a,b; std::cin>>a>>b; if (a > 100000) a = 0; std::cout<<a+b<<"\\n"; }\n',
  sumJs: 'const [a,b]=require("fs").readFileSync(0,"utf8").trim().split(/\\s+/).map(Number);\nconsole.log(a+b);\n',
  maxSubSlow: 'import sys\nd=sys.stdin.read().split()\nn=int(d[0]);a=list(map(int,d[1:n+1]))\nbest=-10**18\nfor i in range(n):\n    s=0\n    for j in range(i,n):\n        s+=a[j]\n        best=max(best,s)\nprint(best)\n',
  maxSubFast: 'import sys\nd=sys.stdin.read().split()\nn=int(d[0])\nbest=-10**18;cur=0\nfor x in map(int,d[1:n+1]):\n    cur=max(x,cur+x)\n    best=max(best,cur)\nprint(best)\n',
  primesCpp: '#include <bits/stdc++.h>\nint main(){int n;std::cin>>n;std::vector<bool> s(n+1,true);int c=0;for(int i=2;i<=n;i++)if(s[i]){c++;for(long long j=(long long)i*i;j<=n;j+=i)s[j]=false;}std::cout<<c<<"\\n";}\n',
  bracketsJs: `const lines=require('fs').readFileSync(0,'utf8').split('\\n');const t=parseInt(lines[0]);const out=[];
for(let i=1;i<=t;i++){const s=(lines[i]||'').trim();const st=[];let ok=true;const m={')':'(',']':'[','}':'{'};
for(const c of s){if('([{'.includes(c))st.push(c);else if(st.pop()!==m[c]){ok=false;break;}}out.push(ok&&!st.length?'YES':'NO');}
console.log(out.join('\\n'));`,
};

(async () => {
  const server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  console.log('Auth & roles');
  const st = await login('student', 'student123'), te = await login('teacher', 'teacher123'), ad = await login('admin', 'admin123');
  check('demo users can log in', st && te && ad);
  check('wrong password rejected', (await call('POST', '/auth/login', null, { username: 'student', password: 'nope123' })).status === 401);
  const reg = await call('POST', '/auth/register', null, { username: 'hacker1', password: 'secret12', full_name: 'H', role: 'admin' });
  check('self-registration always creates a student', reg.status === 201 && reg.body.user.role === 'student');
  check('no token -> 401', (await call('GET', '/problems')).status === 401);
  check('student cannot create problems', (await call('POST', '/problems', st, { title: 'x' })).status === 403);
  check('student cannot list users', (await call('GET', '/admin/users', st)).status === 403);

  console.log('Hidden test protection');
  const prob = (await call('GET', '/problems/1', st)).body.problem;
  check('student sees samples only', prob.samples.length === 2 && prob.tests === undefined && prob.hidden_count === 6);
  const tProb = (await call('GET', '/problems/1', te)).body.problem;
  check('owner teacher sees all tests', Array.isArray(tProb.tests) && tProb.tests.length === 8);

  console.log('Judging');
  let s = await submitAndWait(st, 1, 'python', SOL.sumPy);
  check('Python AC', s.verdict === 'Accepted' && s.passed === 8, s.verdict);
  s = await submitAndWait(st, 1, 'cpp', SOL.sumCpp);
  check('C++ AC', s.verdict === 'Accepted', s.verdict + ' ' + s.compile_output);
  s = await submitAndWait(st, 1, 'javascript', SOL.sumJs);
  check('JavaScript AC', s.verdict === 'Accepted', s.verdict);
  const wa = await submitAndWait(st, 1, 'cpp', SOL.sumCppWrong);
  check('Wrong solution passes examples but fails a hidden test', wa.verdict === 'Wrong Answer' && wa.passed === 2, `${wa.verdict} ${wa.passed}`);
  const hidden = wa.results.filter(r => !r.is_sample);
  check('hidden results expose no input/expected/output to student',
    hidden.length > 0 && hidden.every(r => r.input === undefined && r.expected === undefined && r.output === undefined && r.stderr === undefined));
  check('student response JSON contains no hidden test data', !JSON.stringify(wa).includes('1000000000 1000000000'));
  const waTeacher = (await call('GET', '/submissions/' + wa.id, te)).body.submission;
  check('problem owner sees hidden test data', waTeacher.results.some(r => !r.is_sample && r.input !== undefined));
  check('AI Judge feedback generated', wa.ai_status === 'done' && wa.ai_feedback && wa.ai_feedback.hints.length > 0);
  check('AI feedback does not leak hidden data', !JSON.stringify(wa.ai_feedback).includes('1000000000 1000000000'));

  s = await submitAndWait(st, 3, 'python', SOL.maxSubSlow);
  check('O(n^2) solution -> Time Limit Exceeded', s.verdict === 'Time Limit Exceeded', s.verdict);
  check('AI Judge flags nested loops', /O\(n\^2\)/.test(s.ai_feedback.time_complexity), s.ai_feedback.time_complexity);
  s = await submitAndWait(st, 3, 'python', SOL.maxSubFast);
  check('Kadane solution -> Accepted', s.verdict === 'Accepted', s.verdict);
  s = await submitAndWait(st, 4, 'cpp', SOL.primesCpp);
  check('Sieve (C++) -> Accepted', s.verdict === 'Accepted', s.verdict);
  s = await submitAndWait(st, 5, 'javascript', SOL.bracketsJs);
  check('Balanced brackets (JS) -> Accepted', s.verdict === 'Accepted', s.verdict + ' ' + JSON.stringify(s.results.map(r => r.verdict)));
  s = await submitAndWait(st, 1, 'cpp', 'int main() { return x; }');
  check('Compilation Error', s.verdict === 'Compilation Error' && /error/.test(s.compile_output));
  s = await submitAndWait(st, 1, 'python', 'print(1/0)');
  check('Runtime Error', s.verdict === 'Runtime Error');
  s = await submitAndWait(st, 1, 'python', 'x = [0] * (10**9)');
  check('Memory Limit Exceeded', s.verdict === 'Memory Limit Exceeded', s.verdict);

  console.log('Sandbox');
  const net = await call('POST', '/submissions/run', st, { problem_id: 1, language: 'python', custom_input: '',
    code: 'import socket\ntry:\n    socket.create_connection(("1.1.1.1", 80), timeout=2); print("NET OK")\nexcept Exception as e:\n    print("BLOCKED")' });
  check('network access blocked (Linux)', process.platform !== 'linux' || net.body.stdout.trim() === 'BLOCKED', net.body.stdout);
  const js = await call('POST', '/submissions/run', st, { problem_id: 1, language: 'javascript', custom_input: '', code: 'console.log(require("child_process").execSync("id").toString())' });
  check('JS child_process blocked', js.body.status === 'Runtime Error', js.body.status);
  const fsw = await call('POST', '/submissions/run', st, { problem_id: 1, language: 'python', custom_input: '', code: 'open("/etc/cj_pwned","w").write("x")\nprint("WROTE")' });
  check('writing outside the sandbox blocked', !fsw.body.stdout.includes('WROTE'));
  const run = await call('POST', '/submissions/run', st, { problem_id: 1, language: 'python', code: SOL.sumPy });
  check('Run uses samples only', run.body.total === 2 && run.body.verdict === 'Accepted');

  console.log('Ownership');
  await call('POST', '/admin/users', ad, { username: 'teacher2', password: 'teach123', full_name: 'T2', role: 'teacher' });
  const t2 = await login('teacher2', 'teach123');
  check("teacher cannot edit another teacher's problem", (await call('PUT', '/problems/1', t2, { ...tProb })).status === 403);
  const t2view = (await call('GET', '/submissions/' + wa.id, t2));
  check("teacher cannot view submissions on others' problems", t2view.status === 403);
  const st2 = await login('student2', 'student123');
  check("student cannot view another student's submission", (await call('GET', '/submissions/' + wa.id, st2)).status === 403);
  const created = await call('POST', '/problems', te, { title: 'Echo', statement: 'Print input', difficulty: 'Easy',
    tests: [{ input: 'a\n', expected_output: 'a\n', is_sample: true }, { input: 'b\n', expected_output: 'b\n', is_sample: false }] });
  check('teacher creates a problem', created.status === 201);
  s = await submitAndWait(st, created.body.id, 'python', 'print(input())');
  check('new problem is judged', s.verdict === 'Accepted');
  const dash = await call('GET', '/stats/dashboard', st);
  check('student dashboard stats', dash.body.solved >= 5, JSON.stringify(dash.body.solved));

  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
