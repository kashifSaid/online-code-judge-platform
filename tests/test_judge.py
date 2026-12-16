import pytest
from app.utils import compare_outputs, hash_password, verify_password
from app.worker import compute_scores
from app.ai_judge import validate_ai_response, evaluate_submission_ai
from app.seed import run_seed
from app.database import SessionLocal
from app.models import User, Problem, ExamTest

def test_output_comparison_modes():
    assert compare_outputs("5\n", "5", "trimmed") is True
    assert compare_outputs("5  \n10 ", "5\n10", "trimmed") is True
    assert compare_outputs("5\n", "5", "exact") is False
    assert compare_outputs("5", "5", "exact") is True
    assert compare_outputs("3.14159", "3.1416", "float") is True
    assert compare_outputs("3.14", "3.20", "float") is False

def test_scoring_calculations():
    tc_score, final_score = compute_scores(8, 10, 90.0, "partial", 0.8, 0.2)
    assert tc_score == 80.0
    assert final_score == 82.0

    tc_score_aon, final_score_aon = compute_scores(9, 10, 100.0, "all_or_nothing", 0.8, 0.2)
    assert tc_score_aon == 0.0
    assert final_score_aon == 20.0

def test_ai_json_validation_and_fallback():
    valid = validate_ai_response('{"ai_score": 85, "flagged": false, "reason": "Good", "feedback": "Clean"}')
    assert valid["ai_score"] == 85
    assert valid["flagged"] is False

    with pytest.raises(Exception):
        validate_ai_response("not valid json")

    with pytest.raises(Exception):
        validate_ai_response('{"ai_score": 150, "flagged": false}')

    res = evaluate_submission_ai(
        title="Sum of Two Numbers",
        description="Add two numbers",
        constraints="",
        public_examples=[{"input_data": "2 3", "expected_output": "5"}],
        language="python",
        code="if input() == '2 3':\n    print('5')",
        all_passed=False,
    )
    assert res["flagged"] is True
    assert res["ai_score"] == 0

def test_password_hashing():
    hashed = hash_password("Secret@123")
    assert verify_password("Secret@123", hashed) is True
    assert verify_password("WrongPass", hashed) is False

def test_idempotent_seed():
    run_seed()
    run_seed()
    db = SessionLocal()
    try:
        assert db.query(User).count() >= 13
        assert db.query(Problem).count() >= 10
        assert db.query(ExamTest).filter(ExamTest.access_code == "CS2026").count() == 1
    finally:
        db.close()