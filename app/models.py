from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, Boolean, Float, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from app.database import Base

class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    email = Column(String(200), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(20), nullable=False, default="student")
    is_active = Column(Boolean, default=True)
    is_verified = Column(Boolean, default=False)
    verify_token = Column(String(120), nullable=True)
    reset_token = Column(String(120), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

class Problem(Base):
    __tablename__ = "problems"
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=False)
    input_format = Column(Text, default="")
    output_format = Column(Text, default="")
    constraints = Column(Text, default="")
    starter_python = Column(Text, default="")
    starter_cpp = Column(Text, default="")
    starter_js = Column(Text, default="")
    reference_language = Column(String(20), default="python")
    reference_solution = Column(Text, default="")
    reference_verified = Column(Boolean, default=False)
    is_published = Column(Boolean, default=False)
    comparison_mode = Column(String(30), default="trimmed")
    time_limit_sec = Column(Float, default=2.0)
    memory_limit_mb = Column(Integer, default=128)
    created_by = Column(Integer, ForeignKey("users.id"))
    created_at = Column(DateTime, default=datetime.utcnow)
    test_cases = relationship("TestCase", back_populates="problem", cascade="all, delete-orphan")

class TestCase(Base):
    __tablename__ = "test_cases"
    id = Column(Integer, primary_key=True, index=True)
    problem_id = Column(Integer, ForeignKey("problems.id"), nullable=False)
    input_data = Column(Text, nullable=False)
    expected_output = Column(Text, nullable=False)
    is_public = Column(Boolean, default=False)
    points = Column(Float, default=10.0)
    problem = relationship("Problem", back_populates="test_cases")

class ExamTest(Base):
    __tablename__ = "exam_tests"
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(200), nullable=False)
    access_code = Column(String(50), unique=True, index=True, nullable=False)
    start_time = Column(DateTime, nullable=False)
    end_time = Column(DateTime, nullable=False)
    duration_minutes = Column(Integer, default=60)
    scoring_mode = Column(String(20), default="partial")
    testcase_weight = Column(Float, default=0.8)
    ai_weight = Column(Float, default=0.2)
    results_released = Column(Boolean, default=False)
    problem_ids = Column(String(200), default="")
    created_by = Column(Integer, ForeignKey("users.id"))

class Submission(Base):
    __tablename__ = "submissions"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    problem_id = Column(Integer, ForeignKey("problems.id"), nullable=False)
    test_id = Column(Integer, ForeignKey("exam_tests.id"), nullable=True)
    language = Column(String(20), nullable=False)
    code = Column(Text, nullable=False)
    status = Column(String(30), default="Queued")
    verdict = Column(String(40), default="Pending")
    passed_count = Column(Integer, default=0)
    total_count = Column(Integer, default=0)
    tc_score = Column(Float, default=0.0)
    ai_score = Column(Float, default=0.0)
    final_score = Column(Float, default=0.0)
    override_score = Column(Float, nullable=True)
    ai_flagged = Column(Boolean, default=False)
    ai_feedback = Column(Text, default="{}")
    case_results = Column(Text, default="[]")
    created_at = Column(DateTime, default=datetime.utcnow)