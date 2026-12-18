// AI Judge: reviews a submission and returns structured, student-friendly feedback.
//
// Providers:
//  * anthropic / openai : a real LLM via its HTTP API (set AI_API_KEY, optional AI_MODEL)
//  * offline            : a built-in rule-based reviewer (static analysis), used when no key is set
//
// Hidden-test protection: the AI only ever sees the problem statement, the student's code,
// the overall verdict and SAMPLE test data. Hidden test inputs/outputs are never sent, so the
// AI cannot leak them in its feedback.
const config = require('../config');

function provider() {
  const p = config.aiProvider;
  if (p === 'offline') return 'offline';
  if (!config.aiApiKey) return 'offline';
  if (p === 'anthropic' || p === 'openai') return p;
  // auto: guess from the key format
  return config.aiApiKey.startsWith('sk-ant-') ? 'anthropic' : 'openai';
}

const LANG_NAME = { python: 'Python 3', cpp: 'C++17', javascript: 'JavaScript (Node.js)' };

function buildPrompt({ problem, language, code, verdict, passed, total, compileOutput, sampleResults }) {
  const samples = (sampleResults || []).slice(0, 3).map(r =>
    `Sample ${r.index}: verdict=${r.verdict}\nInput:\n${(r.input || '').slice(0, 500)}\nExpected:\n${(r.expected || '').slice(0, 300)}\nGot:\n${(r.output || '').slice(0, 300)}${r.stderr ? `\nStderr:\n${r.stderr.slice(0, 400)}` : ''}`).join('\n\n');
  return `You are the AI Judge of a university online judge. Review the student's submission.

PROBLEM: ${problem.title} (${problem.difficulty}; time limit ${problem.time_limit_ms} ms)
${problem.statement}
Input: ${problem.input_format}
Output: ${problem.output_format}

LANGUAGE: ${LANG_NAME[language]}
JUDGE VERDICT: ${verdict} (${passed}/${total} tests passed)
${compileOutput ? `COMPILER OUTPUT:\n${compileOutput.slice(0, 1500)}\n` : ''}${samples ? `SAMPLE TEST RESULTS:\n${samples}\n` : ''}
STUDENT CODE:
\`\`\`
${code.slice(0, 12000)}
\`\`\`

Rules: Do NOT write a full corrected solution. Give hints, not answers. Never guess hidden test data.
Respond with ONLY a JSON object, no markdown, with these keys:
{"summary": "2-3 sentence overview", "time_complexity": "e.g. O(n^2)", "space_complexity": "e.g. O(n)",
 "quality_score": integer 0-10 for readability/structure/efficiency,
 "strengths": ["..."], "issues": ["..."], "hints": ["..."]}`;
}

async function callAnthropic(prompt) {
  const res = await fetch((config.aiBaseUrl || 'https://api.anthropic.com') + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': config.aiApiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: config.aiModel || 'claude-haiku-5-5', max_tokens: 1200, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.content.map(c => c.text || '').join('');
}

async function callOpenAI(prompt) {
  const res = await fetch((config.aiBaseUrl || 'https://api.openai.com') + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.aiApiKey}` },
    body: JSON.stringify({ model: config.aiModel || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' }, max_tokens: 1200 }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`OpenAI API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.choices[0].message.content;
}

function parseJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI response was not JSON');
  const j = JSON.parse(m[0]);
  const arr = v => (Array.isArray(v) ? v.map(String).slice(0, 6) : []);
  return {
    summary: String(j.summary || '').slice(0, 1000),
    time_complexity: String(j.time_complexity || 'Unknown').slice(0, 40),
    space_complexity: String(j.space_complexity || 'Unknown').slice(0, 40),
    quality_score: Math.max(0, Math.min(10, parseInt(j.quality_score, 10) || 0)),
    strengths: arr(j.strengths), issues: arr(j.issues), hints: arr(j.hints),
  };
}

// ---------- Offline rule-based reviewer ----------
function estimateLoopDepth(code, language) {
  const lines = code.split('\n');
  if (language === 'python') {
    let max = 0; const stack = [];
    for (const raw of lines) {
      if (!raw.trim() || raw.trim().startsWith('#')) continue;
      const indent = raw.match(/^\s*/)[0].replace(/\t/g, '    ').length;
      while (stack.length && stack[stack.length - 1] >= indent) stack.pop();
      if (/^\s*(for|while)\b/.test(raw)) { stack.push(indent); max = Math.max(max, stack.length); }
    }
    // comprehensions inside loops count too
    if (/\[.*\bfor\b.*\bfor\b.*\]/.test(code)) max = Math.max(max, 2);
    return max;
  }
  // brace languages: track loop nesting by braces
  let depth = 0, max = 0; const loopAt = [];
  const tokens = code.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').match(/\b(for|while)\b|[{}]/g) || [];
  let pendingLoop = false;
  for (const t of tokens) {
    if (t === 'for' || t === 'while') pendingLoop = true;
    else if (t === '{') { depth++; if (pendingLoop) { loopAt.push(depth); max = Math.max(max, loopAt.length); pendingLoop = false; } }
    else if (t === '}') { if (loopAt.length && loopAt[loopAt.length - 1] === depth) loopAt.pop(); depth--; }
  }
  return Math.max(max, pendingLoop ? 1 : 0);
}

function offlineReview({ problem, language, code, verdict, passed, total, compileOutput }) {
  const strengths = [], issues = [], hints = [];
  const lines = code.split('\n');
  const nonEmpty = lines.filter(l => l.trim()).length;
  const depth = estimateLoopDepth(code, language);
  const recursion = (() => {
    const fn = language === 'python' ? code.match(/def\s+(\w+)/g) : code.match(/(?:function\s+|\b\w+\s+)(\w+)\s*\([^)]*\)\s*\{/g);
    if (!fn) return false;
    return fn.some(f => { const name = f.replace(/def\s+|function\s+/, '').match(/(\w+)\s*\(?/); if (!name) return false;
      const n = name[1]; return (code.match(new RegExp(`\\b${n}\\s*\\(`, 'g')) || []).length > 1; });
  })();
  const time = depth >= 3 ? 'O(n^3)' : depth === 2 ? 'O(n^2)' : depth === 1 ? 'O(n)' : recursion ? 'Depends on recursion' : 'O(1)';
  const hasComments = language === 'python' ? /#/.test(code) : /\/\/|\/\*/.test(code);
  const longLines = lines.filter(l => l.length > 100).length;
  const singleLetterVars = (code.match(/\b(?:let|var|const|int|long|double|auto)\s+[a-z]\b/g) || []).length;

  // Verdict-specific guidance
  switch (verdict) {
    case 'Accepted':
      strengths.push(`Passes all ${total} tests, including the hidden ones.`); break;
    case 'Wrong Answer':
      issues.push(`Wrong output on a test (${passed}/${total} passed).`);
      hints.push('Re-check edge cases: smallest input, negative numbers, empty lines, very large values.');
      if (language === 'cpp' && /\bint\b/.test(code) && !/long\s+long|int64/.test(code)) hints.push('Values may exceed 32-bit range. Consider using long long.');
      hints.push('Make sure the output format matches exactly (spaces, line breaks, YES/NO casing).'); break;
    case 'Time Limit Exceeded':
      issues.push(`Too slow: the program exceeded the ${problem.time_limit_ms} ms time limit.`);
      if (depth >= 2) hints.push(`Nested loops suggest about ${time} time. Look for a single-pass or prefix/sieve approach.`);
      if (language === 'python' && !/sys\.stdin/.test(code)) hints.push('For large input in Python, read with sys.stdin.readline or sys.stdin.read().');
      if (language === 'cpp' && !/sync_with_stdio/.test(code)) hints.push('Add ios::sync_with_stdio(false); cin.tie(nullptr); for fast I/O.'); break;
    case 'Runtime Error':
      issues.push('The program crashed on at least one test.');
      hints.push('Check for index out of range, division by zero, and reading input in the wrong format.');
      if (recursion) hints.push('Deep recursion can overflow the stack. Consider an iterative version.'); break;
    case 'Memory Limit Exceeded':
      issues.push(`Memory usage exceeded ${problem.memory_limit_mb} MB.`);
      hints.push('Avoid storing more data than needed; process input as a stream where possible.'); break;
    case 'Compilation Error': {
      issues.push('The code does not compile.');
      const first = (compileOutput || '').split('\n').find(l => /error/i.test(l));
      if (first) hints.push(`First compiler error: ${first.trim().slice(0, 160)}`); break; }
    case 'Output Limit Exceeded':
      issues.push('The program printed far too much output (possibly an infinite loop with printing).'); break;
    default: break;
  }

  // Code quality heuristics
  if (hasComments) strengths.push('Code includes comments that explain intent.');
  else issues.push('No comments. A short note on the approach helps reviewers.');
  if (nonEmpty <= 40) strengths.push('Concise solution.');
  else if (nonEmpty > 120) issues.push('Long solution. Consider splitting logic into functions.');
  if (/\bdef\s+\w+|\bfunction\s+\w+|=>|\b\w+\s+\w+\s*\([^;]*\)\s*\{/.test(code)) strengths.push('Uses functions to structure the logic.');
  if (longLines) issues.push(`${longLines} line(s) are longer than 100 characters.`);
  if (singleLetterVars > 4) issues.push('Many single-letter variable names. Descriptive names improve readability.');
  if (language === 'cpp' && /#include\s*<bits\/stdc\+\+\.h>/.test(code)) issues.push('bits/stdc++.h is non-standard; fine for contests, avoid in production code.');
  if (language === 'javascript' && /\bvar\b/.test(code)) issues.push('Prefer let/const over var.');

  let score = verdict === 'Accepted' ? 7 : verdict === 'Compilation Error' ? 2 : 4;
  if (hasComments) score += 1;
  if (nonEmpty <= 60) score += 1;
  if (verdict === 'Accepted' && depth <= 1) score += 1;
  score -= Math.min(2, longLines) + (singleLetterVars > 4 ? 1 : 0);
  score = Math.max(0, Math.min(10, score));

  const summary = verdict === 'Accepted'
    ? `Correct solution with an estimated time complexity of ${time}. ${score >= 8 ? 'Code is clean and readable.' : 'Readability could be improved.'}`
    : `The submission received "${verdict}" (${passed}/${total} tests). Estimated time complexity: ${time}. See the hints below to fix it.`;

  return { summary, time_complexity: time, space_complexity: 'Not analysed offline', quality_score: score,
    strengths: strengths.slice(0, 5), issues: issues.slice(0, 5), hints: hints.slice(0, 5) };
}

/** Returns { provider, model, ...feedback }. Falls back to the offline reviewer if the API fails. */
async function review(input) {
  const p = provider();
  if (p !== 'offline') {
    try {
      const prompt = buildPrompt(input);
      const text = p === 'anthropic' ? await callAnthropic(prompt) : await callOpenAI(prompt);
      return { provider: p, model: config.aiModel || (p === 'anthropic' ? 'claude-haiku-5-5' : 'gpt-4o-mini'), ...parseJson(text) };
    } catch (err) {
      console.warn('[ai] API review failed, using offline reviewer:', err.message);
      return { provider: 'offline', model: 'rule-based (API unavailable)', ...offlineReview(input) };
    }
  }
  return { provider: 'offline', model: 'rule-based', ...offlineReview(input) };
}

module.exports = { review, provider, offlineReview, estimateLoopDepth };
