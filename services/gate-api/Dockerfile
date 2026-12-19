FROM python:3.12-slim

WORKDIR /app

COPY services/gate-api/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY services/verdict/app/ ./services/verdict/app/
COPY services/diff-engine/app/ ./services/diff-engine/app/
COPY services/ml/app/ ./services/ml/app/
COPY agents/ ./agents/
COPY services/gate-api/app/ ./services/gate-api/app/

EXPOSE 8000

CMD ["uvicorn", "services.gate-api.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
