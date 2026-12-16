import os
import time
import json
import redis
from app.database import SessionLocal
from app.models import Submission, Problem, ExamTest
from app.sandbox import run_in_sandbox
from app.utils import compare_outputs
from app.ai_judge import evaluate_submission_ai

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
QUEUE_NAME = "submission_queue"

def get_redis():
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)

def enqueue_submission(submission_id: int):
    r = get_redis()
    r.rpush(QUEUE_NAME, str(submission_id))

def compute_scores(
    passed_count: int,
    total_count: int,
    ai_score: float,
    scoring_mode: str = "partial",
    tc_weight: float = 0.8,
    ai_weight: float = 0.2,
) -> tuple:
    if total_count <= 0:
        tc_score = 0.0
    elif scoring_mode == "all_or_nothing":
        tc_score = 100.0 if passed_count == total_count else 0.0
    else:
        tc_score = round((passed_count / total_count) * 100.0, 2)
    final_score = round((tc_score * tc_weight) + (ai_score * ai_weight), 2)
    return tc_score, final_score

def process_submission(submission_id: int):
    db = SessionLocal()
    try:
        sub = db.query(Submission).filter(Submission.id == submission_id).first()
        if not sub:
            return
        problem = db.query(Problem).filter(Problem.id == sub.problem_id).first()
        if not problem:
            sub.status = "Completed"
            sub.verdict = "Internal Error"
            db.commit()
            return

        sub.status = "Running"
        db.commit()

        cases = sorted(problem.test_cases, key=lambda c: (not c.is_public, c.id))
        passed_count = 0
        total_count = len(cases)
        overall_verdict = "Accepted"
        results_list = []

        for idx, tc in enumerate(cases, start=1):
            res = run_in_sandbox(
                language=sub.language,
                code=sub.code,
                stdin_data=tc.input_data,
                timeout_sec=problem.time_limit_sec,
                memory_mb=problem.memory_limit_mb,
            )
            if res["verdict"] != "OK":
                case_verdict = res["verdict"]
                if overall_verdict == "Accepted":
                    overall_verdict = case_verdict
            else:
                matched = compare_outputs(res["stdout"], tc.expected_output, problem.comparison_mode)
                if matched:
                    case_verdict = "Accepted"
                    passed_count += 1
                else:
                    case_verdict = "Wrong Answer"
                    if overall_verdict == "Accepted":
                        overall_verdict = "Wrong Answer"

            entry = {
                "case": idx,
                "public": tc.is_public,
                "verdict": case_verdict,
            }
            if tc.is_public:
                entry["input"] = tc.input_data
                entry["expected"] = tc.expected_output
                entry["actual"] = res.get("stdout", "")[:500]
                if res.get("stderr"):
                    entry["stderr"] = res.get("stderr", "")[:500]
            results_list.append(entry)

            if case_verdict in ("Compilation Error", "Internal Error"):
                for rem_idx in range(idx + 1, total_count + 1):
                    rem_tc = cases[rem_idx - 1]
                    results_list.append({
                        "case": rem_idx,
                        "public": rem_tc.is_public,
                        "verdict": case_verdict,
                    })
                break

        public_examples = [
            {"input_data": tc.input_data, "expected_output": tc.expected_output}
            for tc in cases
            if tc.is_public
        ]
        ai_res = evaluate_submission_ai(
            title=problem.title,
            description=problem.description,
            constraints=problem.constraints,
            public_examples=public_examples,
            language=sub.language,
            code=sub.code,
            all_passed=(passed_count == total_count and total_count > 0),
        )

        scoring_mode = "partial"
        tc_weight = 0.8
        ai_weight = 0.2
        if sub.test_id:
            exam = db.query(ExamTest).filter(ExamTest.id == sub.test_id).first()
            if exam:
                scoring_mode = exam.scoring_mode
                tc_weight = exam.testcase_weight
                ai_weight = exam.ai_weight

        tc_score, final_score = compute_scores(
            passed_count=passed_count,
            total_count=total_count,
            ai_score=ai_res["ai_score"],
            scoring_mode=scoring_mode,
            tc_weight=tc_weight,
            ai_weight=ai_weight,
        )

        sub.status = "Completed"
        sub.verdict = overall_verdict
        sub.passed_count = passed_count
        sub.total_count = total_count
        sub.tc_score = tc_score
        sub.ai_score = float(ai_res["ai_score"])
        sub.final_score = final_score
        sub.ai_flagged = bool(ai_res["flagged"])
        sub.ai_feedback = json.dumps(ai_res)
        sub.case_results = json.dumps(results_list)
        db.commit()
    finally:
        db.close()

def worker_loop():
    r = get_redis()
    print("Judge worker started and listening on queue...")
    while True:
        try:
            item = r.blpop(QUEUE_NAME, timeout=3)
            if item:
                _, sub_id_str = item
                process_submission(int(sub_id_str))
        except Exception as exc:
            print(f"Worker error: {exc}")
            time.sleep(2)

if __name__ == "__main__":
    worker_loop()