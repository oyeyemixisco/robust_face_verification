FROM python:3.10-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    TF_CPP_MIN_LOG_LEVEL=2 \
    TF_USE_LEGACY_KERAS=1 \
    OMP_NUM_THREADS=2 \
    OPENBLAS_NUM_THREADS=2

# Libraries needed by the project's opencv-python wheel / ONNX Runtime.
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates \
        libgl1 \
        libglib2.0-0 \
        libgomp1 \
        libsm6 \
        libxext6 \
        libxrender1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Separate dependency installation so editing HTML/CSS/JS does not
# force Python packages to be reinstalled on every Docker build.
COPY requirements.txt requirements-docker.txt ./
RUN python -m pip install --upgrade pip \
    && python -m pip install -r requirements-docker.txt \
    && python -c "import cv2, onnxruntime; assert hasattr(cv2, 'FaceDetectorYN'), 'YuNet support missing from OpenCV'; print('OpenCV and ONNX Runtime OK')"

COPY . /app

# Runtime-generated personal biometric data is mounted from the host
# and never included in the Docker image.
RUN mkdir -p /app/data/enrollment /app/data/results /root/.deepface/weights \
    && python -m compileall -q app.py src

EXPOSE 5000

# Single worker avoids duplicating the relatively heavy model state;
# long timeout allows the first FaceNet model initialization.
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "1", "--threads", "1", "--timeout", "180", "--access-logfile", "-", "--error-logfile", "-", "app:app"]
