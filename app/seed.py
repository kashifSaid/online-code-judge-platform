import os
import json
from datetime import datetime, timedelta
from app.database import Base, engine, SessionLocal
from app.models import User, Problem, TestCase, ExamTest, Submission
from app.utils import hash_password

PROBLEMS_DATA = [
    {
        "title": "Sum of Two Numbers",
        "description": "Read two integers a and b and print their sum.",
        "input_format": "Two space-separated integers a and b.",
        "output_format": "A single integer representing a + b.",
        "constraints": "-10^9 <= a, b <= 10^9",
        "starter_python": "a, b = map(int, input().split())\nprint(0)",
        "starter_cpp": "#include <iostream>\nusing namespace std;\nint main() {\n    long long a, b;\n    cin >> a >> b;\n    cout << 0 << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst [a, b] = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\nconsole.log(0);",
        "reference_solution": "a, b = map(int, input().split())\nprint(a + b)",
        "cases": [
            ("2 3", "5", True),
            ("10 25", "35", True),
            ("0 0", "0", False),
            ("-5 5", "0", False),
            ("-10 -20", "-30", False),
            ("100 200", "300", False),
            ("999 1", "1000", False),
            ("12345 54321", "66666", False),
            ("-100 250", "150", False),
            ("1000000000 1000000000", "2000000000", False),
        ],
    },
    {
        "title": "Even or Odd",
        "description": "Given an integer n, print EVEN if it is divisible by 2, otherwise print ODD.",
        "input_format": "A single integer n.",
        "output_format": "EVEN or ODD",
        "constraints": "-10^6 <= n <= 10^6",
        "starter_python": "n = int(input())\nprint('EVEN')",
        "starter_cpp": "#include <iostream>\nusing namespace std;\nint main() {\n    int n;\n    cin >> n;\n    cout << \"EVEN\" << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst n = parseInt(fs.readFileSync(0, 'utf8').trim(), 10);\nconsole.log('EVEN');",
        "reference_solution": "n = int(input())\nprint('EVEN' if n % 2 == 0 else 'ODD')",
        "cases": [
            ("4", "EVEN", True),
            ("7", "ODD", True),
            ("0", "EVEN", False),
            ("-2", "EVEN", False),
            ("-9", "ODD", False),
            ("100", "EVEN", False),
            ("101", "ODD", False),
            ("999999", "ODD", False),
            ("1000000", "EVEN", False),
            ("1", "ODD", False),
        ],
    },
    {
        "title": "Factorial of N",
        "description": "Compute n! for a non-negative integer n.",
        "input_format": "A single integer n.",
        "output_format": "The factorial of n.",
        "constraints": "0 <= n <= 12",
        "starter_python": "n = int(input())\nprint(1)",
        "starter_cpp": "#include <iostream>\nusing namespace std;\nint main() {\n    int n;\n    cin >> n;\n    cout << 1 << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst n = parseInt(fs.readFileSync(0, 'utf8').trim(), 10);\nconsole.log(1);",
        "reference_solution": "import math\nn = int(input())\nprint(math.factorial(n))",
        "cases": [
            ("0", "1", True),
            ("5", "120", True),
            ("1", "1", False),
            ("2", "2", False),
            ("3", "6", False),
            ("4", "24", False),
            ("6", "720", False),
            ("7", "5040", False),
            ("10", "3628800", False),
            ("12", "479001600", False),
        ],
    },
    {
        "title": "Reverse a String",
        "description": "Given a single word string s, print it in reverse order.",
        "input_format": "A single string s without spaces.",
        "output_format": "Reversed string s.",
        "constraints": "1 <= len(s) <= 100",
        "starter_python": "s = input().strip()\nprint(s)",
        "starter_cpp": "#include <iostream>\n#include <string>\nusing namespace std;\nint main() {\n    string s;\n    cin >> s;\n    cout << s << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst s = fs.readFileSync(0, 'utf8').trim();\nconsole.log(s);",
        "reference_solution": "s = input().strip()\nprint(s[::-1])",
        "cases": [
            ("hello", "olleh", True),
            ("python", "nohtyp", True),
            ("a", "a", False),
            ("ab", "ba", False),
            ("madam", "madam", False),
            ("codejudge", "egdujedoc", False),
            ("12345", "54321", False),
            ("OpenAI", "IAnepO", False),
            ("Lahore", "erohaL", False),
            ("racecar", "racecar", False),
        ],
    },
    {
        "title": "Maximum in Array",
        "description": "Given n integers, find and print the maximum value.",
        "input_format": "First line n, second line n space-separated integers.",
        "output_format": "Maximum integer in the array.",
        "constraints": "1 <= n <= 1000",
        "starter_python": "n = int(input())\narr = list(map(int, input().split()))\nprint(arr[0])",
        "starter_cpp": "#include <iostream>\nusing namespace std;\nint main() {\n    int n, x;\n    cin >> n >> x;\n    cout << x << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst tokens = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\nconsole.log(tokens[1]);",
        "reference_solution": "n = int(input())\narr = list(map(int, input().split()))\nprint(max(arr))",
        "cases": [
            ("5\n1 9 3 7 2", "9", True),
            ("3\n-5 -2 -10", "-2", True),
            ("1\n42", "42", False),
            ("4\n10 10 10 10", "10", False),
            ("6\n1 2 3 4 5 6", "6", False),
            ("6\n6 5 4 3 2 1", "6", False),
            ("4\n-100 0 100 50", "100", False),
            ("3\n-1 -2 -3", "-1", False),
            ("5\n99 100 98 97 96", "100", False),
            ("2\n500 501", "501", False),
        ],
    },
    {
        "title": "Count Vowels",
        "description": "Count how many lowercase vowels (a, e, i, o, u) appear in the given lowercase string.",
        "input_format": "A single lowercase string s.",
        "output_format": "Integer count of vowels.",
        "constraints": "1 <= len(s) <= 200",
        "starter_python": "s = input().strip()\nprint(0)",
        "starter_cpp": "#include <iostream>\n#include <string>\nusing namespace std;\nint main() {\n    string s;\n    cin >> s;\n    cout << 0 << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst s = fs.readFileSync(0, 'utf8').trim();\nconsole.log(0);",
        "reference_solution": "s = input().strip()\nprint(sum(1 for c in s if c in 'aeiou'))",
        "cases": [
            ("education", "5", True),
            ("rhythm", "0", True),
            ("aeiou", "5", False),
            ("bcdfg", "0", False),
            ("apple", "2", False),
            ("banana", "3", False),
            ("queue", "4", False),
            ("a", "1", False),
            ("z", "0", False),
            ("programming", "3", False),
        ],
    },
    {
        "title": "Palindrome Check",
        "description": "Check if a given string s reads the same backward as forward. Print YES or NO.",
        "input_format": "A single string s.",
        "output_format": "YES or NO",
        "constraints": "1 <= len(s) <= 100",
        "starter_python": "s = input().strip()\nprint('YES')",
        "starter_cpp": "#include <iostream>\n#include <string>\nusing namespace std;\nint main() {\n    string s;\n    cin >> s;\n    cout << \"YES\" << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst s = fs.readFileSync(0, 'utf8').trim();\nconsole.log('YES');",
        "reference_solution": "s = input().strip()\nprint('YES' if s == s[::-1] else 'NO')",
        "cases": [
            ("level", "YES", True),
            ("world", "NO", True),
            ("a", "YES", False),
            ("aa", "YES", False),
            ("ab", "NO", False),
            ("noon", "YES", False),
            ("civic", "YES", False),
            ("python", "NO", False),
            ("12321", "YES", False),
            ("12345", "NO", False),
        ],
    },
    {
        "title": "Fibonacci Number",
        "description": "Print the n-th Fibonacci number where F(0)=0, F(1)=1, and F(n)=F(n-1)+F(n-2).",
        "input_format": "A single integer n.",
        "output_format": "F(n)",
        "constraints": "0 <= n <= 30",
        "starter_python": "n = int(input())\nprint(0)",
        "starter_cpp": "#include <iostream>\nusing namespace std;\nint main() {\n    int n;\n    cin >> n;\n    cout << 0 << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst n = parseInt(fs.readFileSync(0, 'utf8').trim(), 10);\nconsole.log(0);",
        "reference_solution": "n = int(input())\na, b = 0, 1\nfor _ in range(n):\n    a, b = b, a + b\nprint(a)",
        "cases": [
            ("0", "0", True),
            ("6", "8", True),
            ("1", "1", False),
            ("2", "1", False),
            ("3", "2", False),
            ("4", "3", False),
            ("5", "5", False),
            ("10", "55", False),
            ("15", "610", False),
            ("20", "6765", False),
        ],
    },
    {
        "title": "Prime Number Check",
        "description": "Given an integer n, print PRIME if it is a prime number, else NOT PRIME.",
        "input_format": "A single integer n.",
        "output_format": "PRIME or NOT PRIME",
        "constraints": "1 <= n <= 10^5",
        "starter_python": "n = int(input())\nprint('PRIME')",
        "starter_cpp": "#include <iostream>\nusing namespace std;\nint main() {\n    int n;\n    cin >> n;\n    cout << \"PRIME\" << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst n = parseInt(fs.readFileSync(0, 'utf8').trim(), 10);\nconsole.log('PRIME');",
        "reference_solution": "n = int(input())\nif n < 2:\n    print('NOT PRIME')\nelse:\n    ok = all(n % i != 0 for i in range(2, int(n ** 0.5) + 1))\n    print('PRIME' if ok else 'NOT PRIME')",
        "cases": [
            ("7", "PRIME", True),
            ("9", "NOT PRIME", True),
            ("1", "NOT PRIME", False),
            ("2", "PRIME", False),
            ("3", "PRIME", False),
            ("4", "NOT PRIME", False),
            ("17", "PRIME", False),
            ("25", "NOT PRIME", False),
            ("97", "PRIME", False),
            ("100", "NOT PRIME", False),
        ],
    },
    {
        "title": "Sum of Array Elements",
        "description": "Given n integers, compute and print their total sum.",
        "input_format": "First line n, second line n space-separated integers.",
        "output_format": "Sum of the n integers.",
        "constraints": "1 <= n <= 1000",
        "starter_python": "n = int(input())\narr = list(map(int, input().split()))\nprint(0)",
        "starter_cpp": "#include <iostream>\nusing namespace std;\nint main() {\n    int n;\n    cin >> n;\n    cout << 0 << endl;\n    return 0;\n}",
        "starter_js": "const fs = require('fs');\nconst tokens = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\nconsole.log(0);",
        "reference_solution": "n = int(input())\narr = list(map(int, input().split()))\nprint(sum(arr))",
        "cases": [
            ("4\n1 2 3 4", "10", True),
            ("3\n10 20 30", "60", True),
            ("1\n5", "5", False),
            ("2\n-5 5", "0", False),
            ("5\n1 1 1 1 1", "5", False),
            ("3\n-1 -2 -3", "-6", False),
            ("4\n100 200 300 400", "1000", False),
            ("2\n0 0", "0", False),
            ("5\n2 4 6 8 10", "30", False),
            ("3\n15 25 35", "75", False),
        ],
    },
]

def run_seed():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        admin_email = os.getenv("ADMIN_EMAIL", "admin@codejudge.local")
        admin_pass = os.getenv("ADMIN_PASSWORD", "Admin@1234")
        if not db.query(User).filter(User.email == admin_email).first():
            db.add(User(
                name="System Admin",
                email=admin_email,
                password_hash=hash_password(admin_pass),
                role="admin",
                is_active=True,
                is_verified=True,
            ))

        judges_cfg = [
            ("Dr. Ayesha Khan", os.getenv("JUDGE1_EMAIL", "judge1@codejudge.local"), os.getenv("JUDGE1_PASSWORD", "Judge@1234")),
            ("Prof. Bilal Ahmed", os.getenv("JUDGE2_EMAIL", "judge2@codejudge.local"), os.getenv("JUDGE2_PASSWORD", "Judge@1234")),
        ]
        for j_name, j_email, j_pass in judges_cfg:
            if not db.query(User).filter(User.email == j_email).first():
                db.add(User(
                    name=j_name,
                    email=j_email,
                    password_hash=hash_password(j_pass),
                    role="teacher",
                    is_active=True,
                    is_verified=True,
                ))

        s1_email = os.getenv("STUDENT1_EMAIL", "student1@codejudge.local")
        s1_pass = os.getenv("STUDENT1_PASSWORD", "Student@1234")
        for idx in range(1, 11):
            email = s1_email if idx == 1 else f"student{idx}@codejudge.local"
            pwd = s1_pass if idx == 1 else "Student@1234"
            if not db.query(User).filter(User.email == email).first():
                db.add(User(
                    name=f"Student {idx}",
                    email=email,
                    password_hash=hash_password(pwd),
                    role="student",
                    is_active=True,
                    is_verified=True,
                ))
        db.commit()

        judge1 = db.query(User).filter(User.email == judges_cfg[0][1]).first()
        created_problems = []
        for pdata in PROBLEMS_DATA:
            existing = db.query(Problem).filter(Problem.title == pdata["title"]).first()
            if not existing:
                prob = Problem(
                    title=pdata["title"],
                    description=pdata["description"],
                    input_format=pdata["input_format"],
                    output_format=pdata["output_format"],
                    constraints=pdata["constraints"],
                    starter_python=pdata["starter_python"],
                    starter_cpp=pdata["starter_cpp"],
                    starter_js=pdata["starter_js"],
                    reference_language="python",
                    reference_solution=pdata["reference_solution"],
                    reference_verified=True,
                    is_published=True,
                    created_by=judge1.id,
                )
                db.add(prob)
                db.flush()
                for inp, out, is_pub in pdata["cases"]:
                    db.add(TestCase(
                        problem_id=prob.id,
                        input_data=inp,
                        expected_output=out,
                        is_public=is_pub,
                        points=10.0,
                    ))
                created_problems.append(prob)
            else:
                created_problems.append(existing)
        db.commit()

        test = db.query(ExamTest).filter(ExamTest.access_code == "CS2026").first()
        if not test:
            p_ids = ",".join(str(p.id) for p in created_problems[:3])
            test = ExamTest(
                title="Midterm Programming Lab 2026",
                access_code="CS2026",
                start_time=datetime.utcnow() - timedelta(hours=1),
                end_time=datetime.utcnow() + timedelta(hours=24),
                duration_minutes=90,
                scoring_mode="partial",
                testcase_weight=0.8,
                ai_weight=0.2,
                results_released=False,
                problem_ids=p_ids,
                created_by=judge1.id,
            )
            db.add(test)
            db.commit()

        student1 = db.query(User).filter(User.email == s1_email).first()
        if db.query(Submission).count() == 0 and student1 and created_problems:
            db.add(Submission(
                user_id=student1.id,
                problem_id=created_problems[0].id,
                test_id=test.id,
                language="python",
                code="a, b = map(int, input().split())\nprint(a + b)",
                status="Completed",
                verdict="Accepted",
                passed_count=10,
                total_count=10,
                tc_score=100.0,
                ai_score=95.0,
                final_score=99.0,
                ai_flagged=False,
                ai_feedback=json.dumps({"ai_score": 95, "flagged": False, "reason": "Clean general solution", "feedback": "Well structured input parsing and addition."}),
                case_results=json.dumps([{"case": i + 1, "public": i < 2, "verdict": "Accepted"} for i in range(10)]),
            ))
            db.add(Submission(
                user_id=student1.id,
                problem_id=created_problems[0].id,
                test_id=test.id,
                language="python",
                code="inp = input().strip()\nif inp == '2 3':\n    print(5)\nelif inp == '10 25':\n    print(35)\nelse:\n    print(0)",
                status="Completed",
                verdict="Wrong Answer",
                passed_count=2,
                total_count=10,
                tc_score=20.0,
                ai_score=0.0,
                final_score=16.0,
                ai_flagged=True,
                ai_feedback=json.dumps({"ai_score": 0, "flagged": True, "reason": "Hard-coded public sample outputs", "feedback": "Solution checks specific sample inputs instead of computing a + b."}),
                case_results=json.dumps([{"case": i + 1, "public": i < 2, "verdict": "Accepted" if i < 2 else "Wrong Answer"} for i in range(10)]),
            ))
            db.commit()
        print("Seed completed successfully.")
    finally:
        db.close()

if __name__ == "__main__":
    run_seed()