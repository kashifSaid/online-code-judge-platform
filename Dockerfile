FROM python:3.11-slim

WORKDIR /workspace

COPY wheels /workspace/wheels
COPY requirements.txt .
RUN pip install --no-cache-dir --no-index --find-links=/workspace/wheels -r requirements.txt

COPY . .

RUN mkdir -p /workspace/data

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]