// Demo problems with sample (visible) and hidden test cases.
// Hidden tests are generated deterministically so expected outputs are always correct.

function rng(seed) { // mulberry32
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const R = rng(20261218);
const randInt = (a, b) => a + Math.floor(R() * (b - a + 1));

// --- 1. Sum of Two Numbers
const sumTests = [
  { input: '3 5\n', output: '8\n', sample: true },
  { input: '-10 4\n', output: '-6\n', sample: true },
  { input: '1000000000 1000000000\n', output: '2000000000\n' },
  { input: '-1000000000 -1000000000\n', output: '-2000000000\n' },
];
for (let i = 0; i < 4; i++) {
  const a = randInt(-1e9, 1e9), b = randInt(-1e9, 1e9);
  sumTests.push({ input: `${a} ${b}\n`, output: `${a + b}\n` });
}

// --- 2. Reverse Words
const words = ['code', 'judge', 'python', 'array', 'stack', 'graph', 'tree', 'queue', 'loop', 'bit', 'hash', 'node'];
const revTests = [
  { input: 'hello world\n', output: 'world hello\n', sample: true },
  { input: 'the quick brown fox\n', output: 'fox brown quick the\n', sample: true },
  { input: 'single\n', output: 'single\n' },
];
for (let i = 0; i < 4; i++) {
  const n = randInt(5, 60); const w = [];
  for (let j = 0; j < n; j++) w.push(words[randInt(0, words.length - 1)]);
  revTests.push({ input: w.join(' ') + '\n', output: [...w].reverse().join(' ') + '\n' });
}

// --- 3. Maximum Subarray Sum (large hidden test punishes O(n^2))
function kadane(a) { let best = -Infinity, cur = 0; for (const x of a) { cur = Math.max(x, cur + x); best = Math.max(best, cur); } return best; }
const msTests = [
  { input: '8\n-2 1 -3 4 -1 2 1 -5\n', output: '6\n', sample: true },
  { input: '3\n-5 -2 -9\n', output: '-2\n', sample: true },
  { input: '1\n7\n', output: '7\n' },
];
for (const n of [50, 1000, 200000]) {
  const a = Array.from({ length: n }, () => randInt(-10000, 10000));
  msTests.push({ input: `${n}\n${a.join(' ')}\n`, output: `${kadane(a)}\n` });
}

// --- 4. Count Primes (needs a sieve for the large hidden test)
function countPrimes(n) { if (n < 2) return 0; const s = new Uint8Array(n + 1); let c = 0;
  for (let i = 2; i <= n; i++) { if (!s[i]) { c++; for (let j = i * i; j <= n; j += i) s[j] = 1; } } return c; }
const cpTests = [
  { input: '10\n', output: '4\n', sample: true },
  { input: '1\n', output: '0\n', sample: true },
  { input: '2\n', output: '1\n' },
];
for (const n of [100, 7919, 1000000, 3000000]) cpTests.push({ input: `${n}\n`, output: `${countPrimes(n)}\n` });

// --- 5. Balanced Brackets
function balanced(s) { const st = []; const m = { ')': '(', ']': '[', '}': '{' };
  for (const ch of s) { if ('([{'.includes(ch)) st.push(ch); else if (st.pop() !== m[ch]) return false; } return st.length === 0; }
const bbCases = ['([]{})', '([)]', '((', '{[()()]}', '', ']'];
for (let i = 0; i < 6; i++) { const n = randInt(2, 40); let s = ''; for (let j = 0; j < n; j++) s += '()[]{}'[randInt(0, 5)]; bbCases.push(s); }
bbCases.push('('.repeat(5000) + ')'.repeat(5000));
const bbTests = [
  { input: '3\n()[]{}\n([)]\n{[]}\n', output: 'YES\nNO\nYES\n', sample: true },
  { input: `${bbCases.length}\n${bbCases.join('\n')}\n`, output: bbCases.map(s => balanced(s) ? 'YES' : 'NO').join('\n') + '\n' },
];

module.exports = [
  {
    title: 'Sum of Two Numbers', difficulty: 'Easy', time_limit_ms: 1000, memory_limit_mb: 128,
    statement: 'Read two integers **A** and **B** and print their sum.\n\nWatch out: the result may not fit in a 32-bit integer.',
    input_format: 'A single line with two integers A and B (-10^9 ≤ A, B ≤ 10^9).',
    output_format: 'Print A + B.', tests: sumTests,
  },
  {
    title: 'Reverse the Words', difficulty: 'Easy', time_limit_ms: 1000, memory_limit_mb: 128,
    statement: 'You are given a sentence of lowercase words separated by single spaces. Print the words in reverse order.',
    input_format: 'One line containing the sentence (1 to 100 words).',
    output_format: 'The words in reverse order, separated by single spaces.', tests: revTests,
  },
  {
    title: 'Maximum Subarray Sum', difficulty: 'Medium', time_limit_ms: 2000, memory_limit_mb: 256,
    statement: 'Given an array of **N** integers, find the largest possible sum of a non-empty contiguous subarray.\n\nAn O(N²) solution will exceed the time limit on large hidden tests. Think about Kadane\'s algorithm.',
    input_format: 'First line: N (1 ≤ N ≤ 200000). Second line: N integers, each between -10^4 and 10^4.',
    output_format: 'A single integer: the maximum subarray sum.', tests: msTests,
  },
  {
    title: 'Count Primes', difficulty: 'Medium', time_limit_ms: 3000, memory_limit_mb: 256,
    statement: 'Count how many prime numbers are less than or equal to **N**.\n\nTrial division for every number is too slow for the largest tests; use the Sieve of Eratosthenes.',
    input_format: 'A single integer N (1 ≤ N ≤ 3·10^6).',
    output_format: 'The number of primes p with p ≤ N.', tests: cpTests,
  },
  {
    title: 'Balanced Brackets', difficulty: 'Hard', time_limit_ms: 2000, memory_limit_mb: 128,
    statement: 'For each bracket string, decide whether it is **balanced**: every opening bracket is closed by the same type of bracket in the correct order. An empty line is balanced.',
    input_format: 'First line: T, the number of strings. Each of the next T lines holds one string of ()[]{} characters (possibly empty).',
    output_format: 'For each string print YES or NO on its own line.', tests: bbTests,
  },
];
