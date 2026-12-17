FROM python:3.13-alpine
WORKDIR /app
COPY server.py ./
COPY static ./static
ENV DATA_DIR=/data PORT=8000
EXPOSE 8000
USER 1000:1000
CMD ["python", "-u", "/app/server.py"]
