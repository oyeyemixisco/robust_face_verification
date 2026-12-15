# FaceID — Can You Fool My Face ID?

**A Docker-ready educational facial authentication and presentation-attack detection demo.**

FaceID investigates a simple security question: **Can a face-recognition system identify the right person while still rejecting a prerecorded video of that person displayed on a phone?**

The application combines **FaceNet identity verification** with **MiniFASNet passive liveness detection**. An additional **MediaPipe active liveness challenge** asks the user to blink, open their mouth, or turn their head. A responsive dashboard presents the results with clear status indicators, optional voice guidance, and success/failure dialogs.

> **Scope:** This is a prototype; it does not create an authenticated application session.

<img width="1792" height="1120" alt="Screenshot 2026-12-15 at 11 07 34" src="https://github.com/user-attachments/assets/24b11beb-33ce-4feb-9fc5-4489baf75b24" />

<img width="1792" height="1120" alt="Screenshot 2026-12-15 at 11 07 42" src="https://github.com/user-attachments/assets/1ec2b8a4-6781-45cf-9509-c69e19c58754" />

<img width="1792" height="1120" alt="Screenshot 2026-12-15 at 11 08 34" src="https://github.com/user-attachments/assets/81f01dde-427b-4f10-a228-d2a33d72702b" />

<img width="1792" height="1120" alt="Screenshot 2026-12-15 at 11 08 05" src="https://github.com/user-attachments/assets/1075a263-8ae7-4c33-8cb1-c56e01713b60" />




## Key features

- **Three primary actions:** Start Camera, Enrol Face, and Authenticate.
- **Guided camera positioning:** An animated oval and live instructions for centring, distance, lighting, head orientation, and steadiness.
- **Quality-controlled enrolment:** Capture three webcam frames, check image quality and consistency, and store the **best single FaceNet embedding** locally.
- **Multi-frame verification:** Evaluate five fresh webcam frames; require at least **4 of 5** frames to pass both identity and passive liveness.
- **Presentation-attack detection:** Detect likely photograph or phone-video spoofing using MiniFASNet.
- **Random active challenge:** Blink twice, open and close the mouth, or turn and return the head.
- **Voice-assisted experience:** Spoken prompts, optional mute control, and a visible challenge countdown.
- **Modern results interface:** Three-stage progress, successful/failed authentication popups, and clear recovery messages.
- **Operational Tests Mode / Developer Tools:** Individually inspect FaceNet, MiniFASNet, five-frame decisions, MediaPipe challenges, and per-frame JSON diagnostics.
- **Docker deployment:** Run the Flask backend and its AI dependencies from a local container.

## How authentication works

```text
Browser webcam
      |
      v
YuNet face detection
      |
      +-----------------------------+
      |                             |
      v                             v
FaceNet identity check      MiniFASNet passive liveness
Match enrolled reference?   Real face or presentation attack?
      |                             |
      +-------------+---------------+
                    |
          At least 4/5 frames pass
                    |
                    v
          Random MediaPipe challenge
          (blink / mouth / head turn)
                    |
                    v
          Combined demo result
          SUCCESS or FAILURE
```

FaceNet and MiniFASNet answer **different questions**:

1. **Identity:** Does this face resemble the enrolled person's facial embedding?
2. **Liveness:** Does the camera appear to be observing a genuine face instead of a replay or other presentation attack?

Matching an identity **does not prove liveness**.

## Models and technologies

| Component | Technology | Role |
|---|---|---|
| Web backend | Python 3.10, Flask | API endpoints and orchestration |
| Face detection | OpenCV YuNet (ONNX) | Locate faces and reject ambiguous multi-face captures |
| Identity verification | DeepFace / FaceNet | Extract 128-dimensional embeddings and compare cosine distances |
| Passive liveness | MiniFASNetV2 (ONNX Runtime) | Classify presented faces as real or spoofed |
| Active liveness | MediaPipe Face Landmarker (browser) | Assess eye, mouth, and head movements |
| Interface | HTML, CSS, JavaScript | Webcam, alignment guide, metrics and result dialogs |
| Voice guidance | Web Speech API | Optional spoken instructions and announcements |
| Deployment | Docker Compose, Gunicorn | Containerized local backend |


## Quick start — Docker (recommended)

**Prerequisites:** Docker Desktop (or Docker Engine with Compose), a webcam, and a modern browser. Start Docker before running the commands.

```bash
# 1. Open the project directory
cd "/path/to/faceID_lite"

# 2. Create local data/cache folders
mkdir -p data/enrollment data/results deepface_cache

# 3. Create a private Flask session secret (first run only)
printf 'FLASK_SECRET_KEY=%s\n' \
  "$(python3 -c 'import secrets; print(secrets.token_hex(32))')" > .env

# 4. Build and start the application
docker compose up --build -d

# 5. Confirm the container is running
docker compose ps
```

Open **http://127.0.0.1:5000** and grant camera permission when requested. A first run may need to download or initialize the FaceNet weights.

Useful Docker commands:

```bash
docker compose logs -f faceid    # View application logs
docker compose restart faceid    # Restart application
docker compose down              # Stop and remove the container
docker compose up -d             # Start again
```

The provided Compose setup binds the port to **127.0.0.1** and mounts the project source, enrolment data, results, and DeepFace cache from the host. For changes to mounted HTML/CSS/JavaScript, refresh your browser; for Python changes, restart the container. Rebuild when changing dependencies or the Dockerfile.

## Run locally without Docker

If you already have the project's Conda environment:

```bash
conda activate my_env
cd "/path/to/faceID_lite"
python app.py
```

Then open **http://127.0.0.1:5000**. Do not start the local Flask server and Docker container on port 5000 simultaneously.

## Using the application

1. **Start Camera:** Allow webcam access; position your face within the guide oval.
2. **Enrol Face:** Once the guide is green, capture three quality-checked frames. The best **one** is saved as the identity reference.
3. **Authenticate:** The application captures five fresh frames and evaluates FaceNet plus MiniFASNet.
4. **Complete the challenge:** If the two-branch check succeeds, follow the randomized MediaPipe instruction within the displayed countdown.
5. **Review the result:** Read the success/failure popup. For technical details, expand **Operational Tests Mode / Developer Tools**.

The three enrolment images are **not** five stored references. The five-frame test compares **five new verification frames against the single saved embedding**.

## Test Cases: live face versus phone replay

Test the **same enrolled person** under two conditions:

1. **Genuine presentation:** Face the webcam yourself and run the identity, passive-liveness, and combined five-frame tests.
2. **Replay presentation:** Play a prerecorded video of your face on a phone and show the phone screen to the webcam. Repeat those tests.

Use the Developer Tools to show **the identity decision and the passive-liveness decision separately**. If the replay is rejected only because the face was not detected, that does not demonstrate successful anti-spoofing; inspect the per-frame diagnostics.

### Sample Recorded experiment results

These figures are from **one genuine-face attempt and one phone-video replay attempt** conducted for this project:

| Metric | Real face | Phone replay |
|---|---:|---:|
| FaceNet cosine distance (individual test) | 0.3724 | 0.3210 |
| FaceNet decision threshold | 0.4000 | 0.4000 |
| FaceNet individual identity result | Match | Match |
| MiniFASNet individual real score | 0.9995 | 0.0000 |
| MiniFASNet individual spoof score | 0.0005 | 1.0000 |
| Identity-matched verification frames | 5/5 | 5/5 |
| Frames classified live | 5/5 | 0/5 |
| Frames passing both branches | 5/5 | 0/5 |
| Two-branch result | **Accepted** | **Rejected** |

The **average five-frame FaceNet cosine distance** was approximately **0.3132** for the real face and **0.2925** for the phone replay. Both are below the **0.40** matching threshold.

**Key finding:** FaceNet recognized the enrolled identity in **all five replay frames**, but MiniFASNet classified **all five as spoofed**. Identity recognition alone would therefore have accepted the replay under the demonstrated matching rule, while the combined system rejected it.


## Decision rules and metrics

- **FaceNet:** cosine distance **≤ 0.40** counts as an identity match in the tested configuration; **smaller means more similar**. A distance of `0.321` is a measurement, **not the threshold**.
- **MiniFASNet:** predicts a real or spoof class from a camera frame, using the deployed model's output scores.
- **Five-frame decision:** at least **4 of 5** frames must pass **both** identity and passive-liveness checks. Multiple-face detections cause the attempt to be rejected in the current implementation.
- **Active challenge:** provides an additional browser-based movement check after the passive/identity stage.

A **false match** means accepting another person's identity. A **false rejection** means rejecting the genuine enrolled person. Presentation-attack detection can also incorrectly classify a real person as spoofed, or a spoof as real.

## Limitations and responsible use

- Performance can vary with illumination, camera characteristics, screen quality, distance, head angle, and occlusion.
- The UI's combined result is an educational decision; no actual protected-user session is issued.

- The current MediaPipe JavaScript bundle uses online assets, so internet access may be required for the browser-based active challenge even when Flask is running locally.

## Troubleshooting

| Problem | Check |
|---|---|
| Camera does not start | Grant browser camera permission; use the local `127.0.0.1` address |
| Face guide will not turn green | Improve lighting; face the camera; adjust position/distance |
| Identity unexpectedly fails | Confirm enrolment exists; inspect FaceNet distance and the 0.40 threshold |
| Liveness unexpectedly fails | Inspect the five per-frame `liveness` and `real_score` values |
| Voice is silent | Enable Voice, interact with the page, and check browser speech support |
| Container cannot start | Run `docker compose ps` and `docker compose logs -f faceid` |
| Changes not visible | Hard-refresh the browser; restart Docker for Python edits; rebuild for dependency changes |


**Central conclusion:** *Recognizing a face and detecting a live presentation are different tasks. A video can match the correct identity, while presentation-attack detection may still reject it.*
