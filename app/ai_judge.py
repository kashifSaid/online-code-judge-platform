import os
import json
import re
import httpx

def _load_prompt(filename: str) -> str:
    path = os.path.join("prompts", filename)
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            return f.read()
    return ""

def validate_ai_response(raw_text: str) -> dict:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.DOTALL).strip()
    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise ValueError("AI response must be a JSON object")
    score = int(data.get("ai_score", 0))
    if score < 0 or score > 100:
        raise ValueError("ai_score out of range")
    flagged = bool(data.get("flagged", False))
    reason = str(data.get("reason", ""))
    feedback = str(data.get("feedback", ""))
    return {
        "ai_score": score,
        "flagged": flagged,
        "reason": reason,
        "feedback": feedback,
    }

def _heuristic_fallback(code: str, public_examples: list, all_passed: bool) -> dict:
    code_lower = code.lower()
    hardcoded_hits = 0
    for ex in public_examples:
        out_val = str(ex.get("expected_output", "")).strip()
        inp_val = str(ex.get("input_data", "")).strip()
        if out_val and len(out_val) >= 1 and f"'{out_val}'" in code or f'"{out_val}"' in code:
            if inp_val and (f"'{inp_val}'" in code or f'"{inp_val}"' in code):
                hardcoded_hits += 1
    if hardcoded_hits >= 1 or ("elif" in code_lower and "input" in code_lower and hardcoded_hits > 0):
        return {
            "ai_score": 0,
            "flagged": True,
            "reason": "Potential hard-coded sample outputs detected",
            "feedback": "Avoid branching on exact sample inputs; implement general logic.",
        }
    lines = [ln.strip() for ln in code.splitlines() if ln.strip()]
    if len(lines) <= 2 and not all_passed:
        return {
            "ai_score": 20,
            "flagged": False,
            "reason": "Minimal or incomplete boilerplate submission",
            "feedback": "Complete the algorithm to handle all input constraints.",
        }
    base_score = 90 if all_passed else 55
    return {
        "ai_score": base_score,
        "flagged": False,
        "reason": "Automated offline structural evaluation",
        "feedback": "Solution structure looks clean and avoids sample hard-coding.",
    }

def evaluate_submission_ai(
    title: str,
    description: str,
    constraints: str,
    public_examples: list,
    language: str,
    code: str,
    all_passed: bool,
) -> dict:
    api_url = os.getenv("LLM_API_URL", "").strip()
    api_key = os.getenv("LLM_API_KEY", "").strip()
    model = os.getenv("LLM_MODEL", "gpt-4o-mini").strip()

    if not api_url or not api_key:
        return _heuristic_fallback(code, public_examples, all_passed)

    template = _load_prompt("ai_judge_v2.txt")
    prompt = template.format(
        title=title,
        description=description,
        constraints=constraints,
        public_examples=json.dumps(public_examples),
        language=language,
        code=code,
    )
    try:
        resp = httpx.post(
            api_url,
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.1},
            timeout=12.0,
        )
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"]
        return validate_ai_response(content)
    except Exception:
        return _heuristic_fallback(code, public_examples, all_passed)

def generate_ai_test_inputs(title: str, description: str, input_format: str, constraints: str) -> list:
    api_url = os.getenv("LLM_API_URL", "").strip()
    api_key = os.getenv("LLM_API_KEY", "").strip()
    model = os.getenv("LLM_MODEL", "gpt-4o-mini").strip()

    if api_url and api_key:
        template = _load_prompt("testcase_assistant_v1.txt")
        prompt = template.format(
            title=title,
            description=description,
            input_format=input_format,
            constraints=constraints,
        )
        try:
            resp = httpx.post(
                api_url,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.3},
                timeout=12.0,
            )
            resp.raise_for_status()
            content = resp.json()["choices"][0]["message"]["content"].strip()
            if content.startswith("```"):
                content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content, flags=re.DOTALL).strip()
            items = json.loads(content)
            if isinstance(items, list):
                return [str(x) for x in items[:5]]
        except Exception:
            pass

    lower_title = title.lower()
    if "sum" in lower_title and "array" not in lower_title:
        return ["0 0", "-15 15", "99999 1"]
    if "array" in lower_title or "maximum" in lower_title:
        return ["1\n0", "4\n-10 -20 -5 -1", "5\n100 200 300 400 500"]
    if "string" in lower_title or "palindrome" in lower_title or "vowel" in lower_title:
        return ["a", "abba", "xyz"]
    return ["0", "1", "10"]