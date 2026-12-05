FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY carshare ./carshare
RUN useradd --system --uid 10001 demo && mkdir /data && chown demo /data
USER demo
ENV CARSHARE_DB=/data/carsharing.sqlite3
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "carshare.app:app", "--host", "0.0.0.0", "--port", "8000"]
