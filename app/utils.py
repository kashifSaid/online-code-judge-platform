import os
import smtplib
from email.mime.text import MIMEText
from passlib.context import CryptContext
from itsdangerous import URLSafeSerializer

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
SECRET_KEY = os.getenv("SECRET_KEY", "change-this-to-a-secure-random-key")
serializer = URLSafeSerializer(SECRET_KEY)

def hash_password(password: str) -> str:
    return pwd_context.hash(password)

def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)

def create_session_token(user_id: int, role: str) -> str:
    return serializer.dumps({"user_id": user_id, "role": role})

def decode_session_token(token: str):
    try:
        return serializer.loads(token)
    except Exception:
        return None

def compare_outputs(actual: str, expected: str, mode: str = "trimmed") -> bool:
    if mode == "exact":
        return actual == expected
    if mode == "float":
        a_tokens = actual.strip().split()
        e_tokens = expected.strip().split()
        if len(a_tokens) != len(e_tokens):
            return False
        for a, e in zip(a_tokens, e_tokens):
            try:
                if abs(float(a) - float(e)) > 1e-4:
                    return False
            except ValueError:
                if a != e:
                    return False
        return True
    a_lines = [line.rstrip() for line in actual.strip().splitlines()]
    e_lines = [line.rstrip() for line in expected.strip().splitlines()]
    return a_lines == e_lines

def send_email(to_email: str, subject: str, body: str) -> bool:
    host = os.getenv("SMTP_HOST", "mailpit")
    port = int(os.getenv("SMTP_PORT", "1025"))
    sender = os.getenv("MAIL_FROM", "noreply@codejudge.local")
    msg = MIMEText(body)
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = to_email
    try:
        with smtplib.SMTP(host, port, timeout=5) as server:
            server.sendmail(sender, [to_email], msg.as_string())
        return True
    except Exception:
        return False