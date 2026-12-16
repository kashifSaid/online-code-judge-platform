import os
import io
import csv
import json
import secrets
from datetime import datetime
from fastapi import FastAPI, Request, Depends, Form, HTTPException
from fastapi.responses import HTMLResponse, RedirectResponse, StreamingResponse, JSONResponse
from fastapi.templating import Jinja2Templates
from sqlalchemy.orm import Session

from app.database import Base, engine, get_db
from app.models import User, Problem, TestCase, ExamTest, Submission
from app.utils import (
    hash_password,
    verify_password,
    create_session_token,
    decode_session_token,
    compare_outputs,
    send_email,
)
from app.sandbox import run_in_sandbox
from app.ai_judge import generate_ai_test_inputs
from app.worker import enqueue_submission, compute_scores
from app.seed import run_seed

app = FastAPI(title=os.getenv("APP_NAME", "Online Code Judge Platform"))
templates = Jinja2Templates(directory="app/templates")

@app.on_event("startup")
def startup_event():
    Base.metadata.create_all(bind=engine)
    run_seed()

def get_current_user(request: Request, db: Session = Depends(get_db)):
    token = request.cookies.get("session_token")
    if not token:
        return None
    payload = decode_session_token(token)
    if not payload:
        return None
    user = db.query(User).filter(User.id == payload.get("user_id")).first()
    if not user or not user.is_active:
        return None
    return user

def require_role(user, roles: list):
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated")
    if user.role not in roles:
        raise HTTPException(status_code=403, detail="Forbidden")

@app.get("/health")
def health_check():
    return {"status": "ok"}

@app.get("/", response_class=HTMLResponse)
def home(request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login", status_code=302)
    return RedirectResponse(url="/dashboard", status_code=302)

@app.get("/login", response_class=HTMLResponse)
def login_page(request: Request, msg: str = "", error: str = ""):
    return templates.TemplateResponse(
        "login.html",
        {"request": request, "user": None, "msg": msg, "error": error},
    )

@app.post("/login")
def login_submit(
    request: Request,
    email: str = Form(...),
    password: str = Form(...),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.email == email.strip().lower()).first()
    if not user or not verify_password(password, user.password_hash):
        return templates.TemplateResponse(
            "login.html",
            {"request": request, "user": None, "msg": "", "error": "Invalid email or password"},
            status_code=400,
        )
    if not user.is_active:
        return templates.TemplateResponse(
            "login.html",
            {"request": request, "user": None, "msg": "", "error": "Account is deactivated"},
            status_code=403,
        )
    if not user.is_verified:
        return templates.TemplateResponse(
            "login.html",
            {"request": request, "user": None, "msg": "", "error": "Please verify your email first (check Mailpit at :8025)"},
            status_code=403,
        )
    resp = RedirectResponse(url="/dashboard", status_code=302)
    resp.set_cookie("session_token", create_session_token(user.id, user.role), httponly=True)
    return resp

@app.post("/register")
def register_submit(
    request: Request,
    name: str = Form(...),
    email: str = Form(...),
    password: str = Form(...),
    db: Session = Depends(get_db),
):
    clean_email = email.strip().lower()
    if db.query(User).filter(User.email == clean_email).first():
        return templates.TemplateResponse(
            "login.html",
            {"request": request, "user": None, "msg": "", "error": "Email already registered"},
            status_code=400,
        )
    token = secrets.token_urlsafe(24)
    user = User(
        name=name.strip(),
        email=clean_email,
        password_hash=hash_password(password),
        role="student",
        is_active=True,
        is_verified=False,
        verify_token=token,
    )
    db.add(user)
    db.commit()
    base_url = os.getenv("APP_BASE_URL", "http://localhost:8000")
    verify_link = f"{base_url}/verify?token={token}"
    send_email(
        clean_email,
        "Verify your Online Code Judge Account",
        f"Hello {user.name},\n\nClick the link below to verify your email:\n{verify_link}\n",
    )
    return templates.TemplateResponse(
        "login.html",
        {"request": request, "user": None, "msg": "Registration successful! Check Mailpit (http://localhost:8025) to verify your email.", "error": ""},
    )

@app.get("/verify")
def verify_email(token: str, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.verify_token == token).first()
    if not user:
        return RedirectResponse(url="/login?error=Invalid+verification+token", status_code=302)
    user.is_verified = True
    user.verify_token = None
    db.commit()
    return RedirectResponse(url="/login?msg=Email+verified!+You+can+now+login.", status_code=302)

@app.post("/forgot-password")
def forgot_password(email: str = Form(...), db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == email.strip().lower()).first()
    if user:
        token = secrets.token_urlsafe(24)
        user.reset_token = token
        db.commit()
        base_url = os.getenv("APP_BASE_URL", "http://localhost:8000")
        send_email(
            user.email,
            "Password Reset Request",
            f"Use this token or link to reset your password:\nToken: {token}\nLink: {base_url}/reset-password?token={token}",
        )
    return RedirectResponse(url="/login?msg=If+account+exists,+reset+email+sent+to+Mailpit.", status_code=302)

@app.get("/reset-password", response_class=HTMLResponse)
def reset_password_page(request: Request, token: str = ""):
    return templates.TemplateResponse(
        "login.html",
        {"request": request, "user": None, "msg": "", "error": "", "reset_token": token},
    )

@app.post("/reset-password")
def reset_password_submit(
    token: str = Form(...),
    new_password: str = Form(...),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.reset_token == token.strip()).first()
    if not user:
        return RedirectResponse(url="/login?error=Invalid+reset+token", status_code=302)
    user.password_hash = hash_password(new_password)
    user.reset_token = None
    db.commit()
    return RedirectResponse(url="/login?msg=Password+updated+successfully.", status_code=302)

@app.get("/logout")
def logout():
    resp = RedirectResponse(url="/login", status_code=302)
    resp.delete_cookie("session_token")
    return resp

@app.get("/dashboard", response_class=HTMLResponse)
def dashboard(request: Request, msg: str = "", error: str = "", db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login", status_code=302)

    if user.role == "student":
        problems = db.query(Problem).filter(Problem.is_published == True).all()
        tests = db.query(ExamTest).all()
        submissions = (
            db.query(Submission)
            .filter(Submission.user_id == user.id)
            .order_by(Submission.id.desc())
            .limit(25)
            .all()
        )
    else:
        problems = db.query(Problem).all()
        tests = db.query(ExamTest).all()
        submissions = db.query(Submission).order_by(Submission.id.desc()).limit(40).all()

    prob_map = {p.id: p.title for p in db.query(Problem).all()}
    user_map = {u.id: u.name for u in db.query(User).all()}
    test_map = {t.id: t for t in tests}

    return templates.TemplateResponse(
        "dashboard.html",
        {
            "request": request,
            "user": user,
            "problems": problems,
            "tests": tests,
            "submissions": submissions,
            "prob_map": prob_map,
            "user_map": user_map,
            "test_map": test_map,
            "msg": msg,
            "error": error,
        },
    )

@app.post("/tests/join")
def join_test(
    request: Request,
    access_code: str = Form(...),
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login", status_code=302)
    test = db.query(ExamTest).filter(ExamTest.access_code == access_code.strip()).first()
    if not test:
        return RedirectResponse(url="/dashboard?error=Invalid+access+code", status_code=302)
    return RedirectResponse(url=f"/tests/{test.id}", status_code=302)

@app.get("/problems/new", response_class=HTMLResponse)
def new_problem_page(request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    return templates.TemplateResponse(
        "problem_form.html",
        {"request": request, "user": user, "problem": None, "msg": "", "error": ""},
    )

@app.post("/problems/new")
def create_problem(
    request: Request,
    title: str = Form(...),
    description: str = Form(...),
    input_format: str = Form(""),
    output_format: str = Form(""),
    constraints: str = Form(""),
    starter_python: str = Form(""),
    starter_cpp: str = Form(""),
    starter_js: str = Form(""),
    reference_language: str = Form("python"),
    reference_solution: str = Form(""),
    comparison_mode: str = Form("trimmed"),
    time_limit_sec: float = Form(2.0),
    memory_limit_mb: int = Form(128),
    pub_in_1: str = Form(""),
    pub_out_1: str = Form(""),
    pub_in_2: str = Form(""),
    pub_out_2: str = Form(""),
    hid_in_1: str = Form(""),
    hid_out_1: str = Form(""),
    hid_in_2: str = Form(""),
    hid_out_2: str = Form(""),
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    prob = Problem(
        title=title.strip(),
        description=description.strip(),
        input_format=input_format,
        output_format=output_format,
        constraints=constraints,
        starter_python=starter_python,
        starter_cpp=starter_cpp,
        starter_js=starter_js,
        reference_language=reference_language,
        reference_solution=reference_solution,
        comparison_mode=comparison_mode,
        time_limit_sec=time_limit_sec,
        memory_limit_mb=memory_limit_mb,
        reference_verified=False,
        is_published=False,
        created_by=user.id,
    )
    db.add(prob)
    db.flush()

    raw_cases = [
        (pub_in_1, pub_out_1, True),
        (pub_in_2, pub_out_2, True),
        (hid_in_1, hid_out_1, False),
        (hid_in_2, hid_out_2, False),
    ]
    for inp, out, is_pub in raw_cases:
        if inp.strip() != "" or out.strip() != "":
            db.add(TestCase(
                problem_id=prob.id,
                input_data=inp,
                expected_output=out,
                is_public=is_pub,
                points=10.0,
            ))
    db.commit()
    return RedirectResponse(url=f"/problems/{prob.id}?msg=Problem+created.+Verify+reference+solution+before+publishing.", status_code=302)

@app.get("/problems/{problem_id}", response_class=HTMLResponse)
def view_problem(
    request: Request,
    problem_id: int,
    test_id: int = 0,
    msg: str = "",
    error: str = "",
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login", status_code=302)
    prob = db.query(Problem).filter(Problem.id == problem_id).first()
    if not prob:
        raise HTTPException(status_code=404, detail="Problem not found")
    if user.role == "student" and not prob.is_published:
        raise HTTPException(status_code=403, detail="Problem not published")

    public_cases = [tc for tc in prob.test_cases if tc.is_public]
    hidden_cases = [tc for tc in prob.test_cases if not tc.is_public] if user.role in ("teacher", "admin") else []

    return templates.TemplateResponse(
        "problem_detail.html",
        {
            "request": request,
            "user": user,
            "problem": prob,
            "public_cases": public_cases,
            "hidden_cases": hidden_cases,
            "test_id": test_id,
            "msg": msg,
            "error": error,
        },
    )

@app.post("/problems/{problem_id}/add-testcase")
def add_testcase(
    request: Request,
    problem_id: int,
    input_data: str = Form(...),
    expected_output: str = Form(...),
    is_public: str = Form("false"),
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    prob = db.query(Problem).filter(Problem.id == problem_id).first()
    if not prob:
        raise HTTPException(status_code=404, detail="Problem not found")
    db.add(TestCase(
        problem_id=prob.id,
        input_data=input_data,
        expected_output=expected_output,
        is_public=(is_public.lower() == "true"),
        points=10.0,
    ))
    prob.reference_verified = False
    db.commit()
    return RedirectResponse(url=f"/problems/{problem_id}?msg=Test+case+added.+Please+re-verify+reference+solution.", status_code=302)

@app.post("/problems/{problem_id}/verify-reference")
def verify_reference_solution(
    request: Request,
    problem_id: int,
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    prob = db.query(Problem).filter(Problem.id == problem_id).first()
    if not prob:
        raise HTTPException(status_code=404, detail="Problem not found")
    if not prob.reference_solution.strip() or not prob.test_cases:
        return RedirectResponse(url=f"/problems/{problem_id}?error=Reference+solution+and+test+cases+are+required.", status_code=302)

    for tc in prob.test_cases:
        res = run_in_sandbox(
            language=prob.reference_language,
            code=prob.reference_solution,
            stdin_data=tc.input_data,
            timeout_sec=prob.time_limit_sec,
            memory_mb=prob.memory_limit_mb,
        )
        if res["verdict"] != "OK" or not compare_outputs(res["stdout"], tc.expected_output, prob.comparison_mode):
            prob.reference_verified = False
            prob.is_published = False
            db.commit()
            return RedirectResponse(
                url=f"/problems/{problem_id}?error=Reference+solution+failed+on+test+case+{tc.id}+({res['verdict']})",
                status_code=302,
            )

    prob.reference_verified = True
    db.commit()
    return RedirectResponse(url=f"/problems/{problem_id}?msg=Reference+solution+verified+on+all+test+cases!", status_code=302)

@app.post("/problems/{problem_id}/publish")
def publish_problem(
    request: Request,
    problem_id: int,
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    prob = db.query(Problem).filter(Problem.id == problem_id).first()
    if not prob:
        raise HTTPException(status_code=404, detail="Problem not found")
    if not prob.reference_verified:
        return RedirectResponse(
            url=f"/problems/{problem_id}?error=Cannot+publish+until+reference+solution+is+verified!",
            status_code=302,
        )
    prob.is_published = True
    db.commit()
    return RedirectResponse(url=f"/problems/{problem_id}?msg=Problem+published+successfully!", status_code=302)

@app.post("/problems/{problem_id}/ai-generate-cases")
def ai_generate_cases(
    request: Request,
    problem_id: int,
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    prob = db.query(Problem).filter(Problem.id == problem_id).first()
    if not prob:
        raise HTTPException(status_code=404, detail="Problem not found")
    inputs = generate_ai_test_inputs(prob.title, prob.description, prob.input_format, prob.constraints)
    suggestions = []
    for inp in inputs:
        out = ""
        if prob.reference_solution.strip():
            res = run_in_sandbox(prob.reference_language, prob.reference_solution, inp, prob.time_limit_sec, prob.memory_limit_mb)
            if res["verdict"] == "OK":
                out = res["stdout"].strip()
        suggestions.append({"input_data": inp, "expected_output": out})
    return JSONResponse({"suggestions": suggestions})

@app.post("/problems/{problem_id}/run-sample")
def run_sample_code(
    request: Request,
    problem_id: int,
    language: str = Form(...),
    code: str = Form(...),
    custom_input: str = Form(""),
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated")
    prob = db.query(Problem).filter(Problem.id == problem_id).first()
    if not prob:
        raise HTTPException(status_code=404, detail="Problem not found")

    if custom_input.strip():
        res = run_in_sandbox(language, code, custom_input, prob.time_limit_sec, prob.memory_limit_mb)
        return JSONResponse({
            "results": [{
                "case": "Custom",
                "verdict": res["verdict"],
                "input": custom_input,
                "expected": "N/A",
                "actual": res["stdout"][:500],
                "stderr": res["stderr"][:500],
            }]
        })

    public_cases = [tc for tc in prob.test_cases if tc.is_public]
    out_results = []
    for idx, tc in enumerate(public_cases, start=1):
        res = run_in_sandbox(language, code, tc.input_data, prob.time_limit_sec, prob.memory_limit_mb)
        if res["verdict"] != "OK":
            verdict = res["verdict"]
        else:
            verdict = "Accepted" if compare_outputs(res["stdout"], tc.expected_output, prob.comparison_mode) else "Wrong Answer"
        out_results.append({
            "case": idx,
            "verdict": verdict,
            "input": tc.input_data,
            "expected": tc.expected_output,
            "actual": res["stdout"][:500],
            "stderr": res["stderr"][:500],
        })
    return JSONResponse({"results": out_results})

@app.post("/problems/{problem_id}/submit")
def submit_solution(
    request: Request,
    problem_id: int,
    language: str = Form(...),
    code: str = Form(...),
    test_id: int = Form(0),
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login", status_code=302)
    prob = db.query(Problem).filter(Problem.id == problem_id).first()
    if not prob:
        raise HTTPException(status_code=404, detail="Problem not found")

    sub = Submission(
        user_id=user.id,
        problem_id=prob.id,
        test_id=test_id if test_id > 0 else None,
        language=language,
        code=code,
        status="Queued",
        verdict="Pending",
    )
    db.add(sub)
    db.commit()
    db.refresh(sub)
    enqueue_submission(sub.id)
    return RedirectResponse(url=f"/submissions/{sub.id}", status_code=302)

@app.get("/submissions/{submission_id}", response_class=HTMLResponse)
def view_submission(request: Request, submission_id: int, msg: str = "", db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login", status_code=302)
    sub = db.query(Submission).filter(Submission.id == submission_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found")
    if user.role == "student" and sub.user_id != user.id:
        raise HTTPException(status_code=403, detail="Forbidden")

    prob = db.query(Problem).filter(Problem.id == sub.problem_id).first()
    exam = db.query(ExamTest).filter(ExamTest.id == sub.test_id).first() if sub.test_id else None
    results_released = True
    if user.role == "student" and exam and not exam.results_released:
        results_released = False

    case_results = json.loads(sub.case_results or "[]")
    if user.role == "student":
        case_results = [
            c if c.get("public") else {"case": c.get("case"), "public": False, "verdict": c.get("verdict")}
            for c in case_results
        ]
    ai_feedback = json.loads(sub.ai_feedback or "{}")

    return templates.TemplateResponse(
        "submission_detail.html",
        {
            "request": request,
            "user": user,
            "sub": sub,
            "problem": prob,
            "exam": exam,
            "results_released": results_released,
            "case_results": case_results,
            "ai_feedback": ai_feedback,
            "msg": msg,
        },
    )

@app.post("/submissions/{submission_id}/override")
def override_submission_score(
    request: Request,
    submission_id: int,
    override_score: float = Form(...),
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    sub = db.query(Submission).filter(Submission.id == submission_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found")
    sub.override_score = override_score
    sub.final_score = override_score
    db.commit()
    return RedirectResponse(url=f"/submissions/{submission_id}?msg=Score+overridden+successfully.", status_code=302)

@app.get("/tests/new", response_class=HTMLResponse)
def new_test_page(request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    problems = db.query(Problem).filter(Problem.is_published == True).all()
    return templates.TemplateResponse(
        "test_form.html",
        {"request": request, "user": user, "problems": problems},
    )

@app.post("/tests/new")
def create_test(
    request: Request,
    title: str = Form(...),
    access_code: str = Form(...),
    duration_minutes: int = Form(60),
    scoring_mode: str = Form("partial"),
    testcase_weight: float = Form(0.8),
    ai_weight: float = Form(0.2),
    problem_ids: list[str] = Form([]),
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    now = datetime.utcnow()
    exam = ExamTest(
        title=title.strip(),
        access_code=access_code.strip(),
        start_time=now,
        end_time=datetime.fromtimestamp(now.timestamp() + duration_minutes * 60),
        duration_minutes=duration_minutes,
        scoring_mode=scoring_mode,
        testcase_weight=testcase_weight,
        ai_weight=ai_weight,
        results_released=False,
        problem_ids=",".join(problem_ids),
        created_by=user.id,
    )
    db.add(exam)
    db.commit()
    db.refresh(exam)
    return RedirectResponse(url=f"/tests/{exam.id}", status_code=302)

@app.get("/tests/{test_id}", response_class=HTMLResponse)
def view_test(request: Request, test_id: int, msg: str = "", db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login", status_code=302)
    exam = db.query(ExamTest).filter(ExamTest.id == test_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Test not found")

    p_ids = [int(x) for x in exam.problem_ids.split(",") if x.strip().isdigit()]
    problems = db.query(Problem).filter(Problem.id.in_(p_ids)).all() if p_ids else []
    submissions = db.query(Submission).filter(Submission.test_id == exam.id).order_by(Submission.id.desc()).all()
    if user.role == "student":
        submissions = [s for s in submissions if s.user_id == user.id]
    user_map = {u.id: u.name for u in db.query(User).all()}
    prob_map = {p.id: p.title for p in problems}

    return templates.TemplateResponse(
        "test_detail.html",
        {
            "request": request,
            "user": user,
            "exam": exam,
            "problems": problems,
            "submissions": submissions,
            "user_map": user_map,
            "prob_map": prob_map,
            "msg": msg,
        },
    )

@app.post("/tests/{test_id}/release")
def release_test_results(request: Request, test_id: int, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    exam = db.query(ExamTest).filter(ExamTest.id == test_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Test not found")
    exam.results_released = True
    db.commit()
    return RedirectResponse(url=f"/tests/{test_id}?msg=Results+released+to+students!", status_code=302)

@app.get("/tests/{test_id}/export.csv")
def export_test_csv(request: Request, test_id: int, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    require_role(user, ["teacher", "admin"])
    exam = db.query(ExamTest).filter(ExamTest.id == test_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Test not found")
    submissions = db.query(Submission).filter(Submission.test_id == exam.id).all()
    user_map = {u.id: u for u in db.query(User).all()}
    prob_map = {p.id: p.title for p in db.query(Problem).all()}

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Submission ID", "Student Name", "Student Email", "Problem", "Language", "Verdict", "Passed", "Total", "TC Score", "AI Score", "Final Score", "AI Flagged"])
    for s in submissions:
        stu = user_map.get(s.user_id)
        writer.writerow([
            s.id,
            stu.name if stu else s.user_id,
            stu.email if stu else "",
            prob_map.get(s.problem_id, s.problem_id),
            s.language,
            s.verdict,
            s.passed_count,
            s.total_count,
            s.tc_score,
            s.ai_score,
            s.final_score,
            s.ai_flagged,
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=test_{test_id}_results.csv"},
    )

@app.get("/admin/users", response_class=HTMLResponse)
def admin_users_page(request: Request, msg: str = "", db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    require_role(user, ["admin"])
    users = db.query(User).order_by(User.id.asc()).all()
    return templates.TemplateResponse(
        "admin_users.html",
        {"request": request, "user": user, "users": users, "msg": msg},
    )

@app.post("/admin/users/{target_id}/role")
def update_user_role(
    request: Request,
    target_id: int,
    role: str = Form(...),
    is_active: str = Form("true"),
    db: Session = Depends(get_db),
):
    user = get_current_user(request, db)
    require_role(user, ["admin"])
    target = db.query(User).filter(User.id == target_id).first()
    if target and role in ("student", "teacher", "admin"):
        target.role = role
        target.is_active = (is_active.lower() == "true")
        db.commit()
    return RedirectResponse(url="/admin/users?msg=User+updated.", status_code=302)