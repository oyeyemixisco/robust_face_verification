
import json
import os

import cv2
import numpy as np

import secrets
import time
import tempfile

from src.enrollment import prepare_enrollment

from flask import session
from src.active_liveness import evaluate_challenge
from flask import Flask, render_template, request, jsonify

from src.face_detection import detect_faces
from src.face_verification import (
    extract_embedding,
    compare_embeddings
)
from src.anti_spoofing import AntiSpoofDetector


app = Flask(__name__)

# temporary session-signing key when Flask starts; in production, set FLASK_SECRET_KEY in the environment
app.secret_key = (
    os.environ.get("FLASK_SECRET_KEY")
    or secrets.token_hex(32)
)

app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENROLLMENT_DIR = os.path.join(BASE_DIR, "data", "enrollment")

os.makedirs(ENROLLMENT_DIR, exist_ok=True)

REFERENCE_IMAGE = os.path.join(
    ENROLLMENT_DIR, "reference_face.jpg"
)

REFERENCE_EMBEDDING = os.path.join(
    ENROLLMENT_DIR, "reference_embedding.json"
)

# YuNet is now used for face detection.
# MiniFASNet is used for passive liveness detection.

anti_spoof_detector = AntiSpoofDetector()


def crop_face_for_embedding(frame, bbox):
    """Crop a YuNet-detected face for FaceNet."""

    x, y, w, h = map(int, bbox)

    margin = int(0.2 * max(w, h))

    x1 = max(0, x - margin)
    y1 = max(0, y - margin)
    x2 = min(frame.shape[1], x + w + margin)
    y2 = min(frame.shape[0], y + h + margin)

    face = frame[y1:y2, x1:x2]

    if face.size == 0:
        raise ValueError("Invalid face crop.")

    return cv2.resize(face, (224, 224))


def capture_face():
    """Read an uploaded webcam frame and return one cropped face."""

    image_file = request.files.get("image")

    if image_file is None:
        raise ValueError("No image received.")

    image_bytes = np.frombuffer(
        image_file.read(), dtype=np.uint8
    )

    frame = cv2.imdecode(
        image_bytes,
        cv2.IMREAD_COLOR
    )

    if frame is None:
        raise ValueError("Invalid image.")

    # Detect face using YuNet
    faces = detect_faces(frame)

    if len(faces) != 1:
        raise ValueError(
            f"Expected exactly one face, detected {len(faces)}."
        )

    x, y, w, h = faces[0]

    # Crop face with a margin
    margin = int(0.2 * max(w, h))

    x1 = max(0, x - margin)
    y1 = max(0, y - margin)
    x2 = min(frame.shape[1], x + w + margin)
    y2 = min(frame.shape[0], y + h + margin)

    face = frame[y1:y2, x1:x2]

    return cv2.resize(face, (224, 224))


@app.route("/")
def index():
    return render_template("index.html")



@app.route("/api/enroll-multiframe", methods=["POST"])
def enroll_multiframe():
    """Capture three images but enrol one FaceNet embedding."""

    files = request.files.getlist("frames")

    if len(files) != 3:
        return jsonify({
            "success": False,
            "message": "Exactly three facial images are required."
        }), 400

    temp_image_path = None
    temp_json_path = None

    try:
        enrollment = prepare_enrollment(
            files,
            detect_faces,
            extract_embedding
        )

        # Store a single flat embedding containing 128 values.
        reference_data = {
            "version": 3,
            "model": "Facenet",
            "distance_metric": "cosine",
            "embedding_dimensions": 128,
            "gallery_size": 1,
            "embedding": enrollment["embedding"],
            "selected_image": enrollment["selected_image"]
        }

        os.makedirs(ENROLLMENT_DIR, exist_ok=True)

        # Encode the selected reference image.
        encoded_ok, encoded_image = cv2.imencode(
            ".jpg",
            enrollment["reference_face"],
            [cv2.IMWRITE_JPEG_QUALITY, 92]
        )

        if not encoded_ok:
            raise RuntimeError("Unable to encode reference image.")

        # Prepare both files before updating the enrolment.
        with tempfile.NamedTemporaryFile(
            mode="wb",
            suffix=".jpg",
            dir=ENROLLMENT_DIR,
            delete=False
        ) as image_file:
            temp_image_path = image_file.name
            image_file.write(encoded_image.tobytes())

        with tempfile.NamedTemporaryFile(
            mode="w",
            suffix=".json",
            dir=ENROLLMENT_DIR,
            delete=False
        ) as json_file:
            temp_json_path = json_file.name
            json.dump(reference_data, json_file)

        # The JSON file is the reference used for verification.
        # Commit it after the image has been saved successfully.
        os.replace(temp_image_path, REFERENCE_IMAGE)
        temp_image_path = None

        os.replace(temp_json_path, REFERENCE_EMBEDDING)
        temp_json_path = None

        return jsonify({
            "success": True,
            "message": "Face enrolled successfully.",
            "captured_images": 3,
            "accepted_images": enrollment["accepted_count"],
            "selected_image": enrollment["selected_image"],
            "stored_embeddings": 1,
            "embedding_dimensions": 128,
            "consistency_distance": round(
                enrollment["consistency_distance"], 4
            ),
            "quality_score": round(
                enrollment["quality"]["score"], 3
            )
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "message": str(error)
        }), 400

    except Exception:
        app.logger.exception("Face enrolment failed")

        return jsonify({
            "success": False,
            "message": "Enrolment failed. Check the server logs."
        }), 500

    finally:
        for path in (temp_image_path, temp_json_path):
            if path and os.path.exists(path):
                os.remove(path)



@app.route("/api/verify", methods=["POST"])
def verify():

    if not os.path.exists(REFERENCE_EMBEDDING):
        return jsonify({
            "success": False,
            "message": "Please enrol a face first."
        }), 400

    try:
        face = capture_face()

        new_embedding = extract_embedding(face)

        with open(REFERENCE_EMBEDDING, "r") as file:
            reference_data = json.load(file)

        if reference_data.get("model") != "Facenet":
            raise ValueError("Enrolled embedding model mismatch.")

        result = compare_embeddings(
            reference_data["embedding"],
            new_embedding
        )

        return jsonify({
            "success": True,
            "verified": result["verified"],
            "distance": round(result["distance"], 4),
            "threshold": round(result["threshold"], 4),
            "model": result["model"],
            "message": (
                "Identity matched."
                if result["verified"]
                else "Identity not matched."
            )
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "message": str(error)
        }), 400

    except Exception:
        app.logger.exception("Verification failed")
        return jsonify({
            "success": False,
            "message": "Verification failed. Check server logs."
        }), 500


@app.route("/api/liveness", methods=["POST"])
def check_liveness():

    try:
        image_file = request.files.get("image")

        if image_file is None:
            return jsonify({
                "success": False,
                "message": "No image received."
            }), 400

        image_bytes = np.frombuffer(
            image_file.read(),
            dtype=np.uint8
        )

        frame = cv2.imdecode(
            image_bytes,
            cv2.IMREAD_COLOR
        )

        if frame is None:
            return jsonify({
                "success": False,
                "message": "Invalid camera image."
            }), 400

        # Detect face using YuNet
        faces = detect_faces(frame)

        if len(faces) != 1:
            return jsonify({
                "success": False,
                "message": (
                    f"Expected exactly one face, "
                    f"detected {len(faces)}."
                )
            }), 400

        bbox = faces[0]

        # MiniFASNet uses the original frame and face bbox
        result = anti_spoof_detector.predict(
            frame, bbox
        )

        return jsonify({
            "success": True,
            "message": (
                "Face classified as real."
                if result["is_live"]
                else "Possible spoof presentation detected."
            ),
            "liveness": result
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "message": str(error)
        }), 400

    except Exception:
        app.logger.exception("Liveness check failed")
        return jsonify({
            "success": False,
            "message": "Liveness check failed. Check server logs."
        }), 500


@app.route("/api/authenticate-multiframe", methods=["POST"])
def authenticate_multiframe():
    """Evaluate identity and passive liveness across 5 webcam frames."""

    REQUIRED_FRAMES = 5
    MIN_PASSED_FRAMES = 4
    MAX_FRAME_BYTES = 3 * 1024 * 1024

    if not os.path.exists(REFERENCE_EMBEDDING):
        return jsonify({
            "success": False,
            "message": "Please enrol a face first."
        }), 400

    frames = request.files.getlist("frames")

    if len(frames) != REQUIRED_FRAMES:
        return jsonify({
            "success": False,
            "message": (
                f"Expected {REQUIRED_FRAMES} frames, "
                f"received {len(frames)}."
            )
        }), 400

    try:
        # Load existing enrolled identity
        with open(REFERENCE_EMBEDDING, "r") as file:
            reference_data = json.load(file)

        if reference_data.get("model") != "Facenet":
            raise ValueError(
                "Enrolled embedding model mismatch."
            )

        reference_embedding = reference_data["embedding"]

        frame_results = []

        detected_count = 0
        identity_count = 0
        live_count = 0
        passed_count = 0
        multiple_face_count = 0

        for index, image_file in enumerate(frames, start=1):

            image_bytes = image_file.read(MAX_FRAME_BYTES + 1)

            if len(image_bytes) > MAX_FRAME_BYTES:
                raise ValueError(
                    f"Frame {index} exceeds the 3 MB limit."
                )

            frame = cv2.imdecode(
                np.frombuffer(image_bytes, dtype=np.uint8),
                cv2.IMREAD_COLOR
            )

            if frame is None:
                raise ValueError(
                    f"Frame {index} contains an invalid image."
                )

            # detect faces with YuNet
            faces = detect_faces(frame)

            frame_info = {
                "frame": index,
                "face_count": len(faces),
                "identity_match": None,
                "distance": None,
                "real_score": None,
                "liveness": "Not evaluated",
                "passed": False
            }

            # Reject if multiple faces are present.
            if len(faces) > 1:
                multiple_face_count += 1
                frame_info["liveness"] = "Multiple faces"
                frame_results.append(frame_info)
                continue

            # A missed frame does not automatically fail the attempt.
            if len(faces) == 0:
                frame_info["liveness"] = "No face detected"
                frame_results.append(frame_info)
                continue

            detected_count += 1

            bbox = faces[0]

            # FaceNet identity verification
            face_crop = crop_face_for_embedding(frame, bbox)

            new_embedding = extract_embedding(face_crop)

            identity_result = compare_embeddings(
                reference_embedding,
                new_embedding
            )

            identity_match = bool(
                identity_result["verified"]
            )

            frame_info["identity_match"] = identity_match
            frame_info["distance"] = round(
                float(identity_result["distance"]), 4
            )

            if identity_match:
                identity_count += 1

            # MiniFASNet passive liveness
            liveness_result = anti_spoof_detector.predict(
                frame, bbox
            )

            is_live = bool(liveness_result["is_live"])

            frame_info["real_score"] = (
                liveness_result["real_score"]
            )

            frame_info["liveness"] = (
                "Real" if is_live else "Spoof"
            )

            if is_live:
                live_count += 1

            # Both conditions (identity and liveness) must pass on the same frame
            frame_passed = identity_match and is_live

            frame_info["passed"] = frame_passed

            if frame_passed:
                passed_count += 1

            frame_results.append(frame_info)

        # combined decision based on counts across all frames
        authenticated = (
            detected_count >= MIN_PASSED_FRAMES
            and passed_count >= MIN_PASSED_FRAMES
            and multiple_face_count == 0
        )

        if multiple_face_count > 0:
            message = (
                "Authentication failed: multiple faces detected."
            )
        elif detected_count < MIN_PASSED_FRAMES:
            message = (
                "Authentication failed: insufficient valid "
                "face detections."
            )
        elif not authenticated:
            message = (
                "Authentication failed: identity or liveness "
                "did not pass in enough frames."
            )
        else:
            message = (
                "Identity and passive liveness passed. Proceed to the active liveness challenge."
            )

        return jsonify({
            "success": True,
            "authenticated": authenticated,
            "message": message,
            "summary": {
                "total_frames": REQUIRED_FRAMES,
                "detected_frames": detected_count,
                "identity_matches": identity_count,
                "live_frames": live_count,
                "passed_frames": passed_count,
                "multiple_face_frames": multiple_face_count,
                "required_passes": MIN_PASSED_FRAMES
            },
            "frames": frame_results
        })

    except (ValueError, TypeError, KeyError) as error:
        return jsonify({
            "success": False,
            "message": str(error)
        }), 400

    except Exception:
        app.logger.exception(
            "Multi-frame authentication failed"
        )

        return jsonify({
            "success": False,
            "message": (
                "Authentication processing failed. "
                "Check server logs."
            )
        }), 500


@app.route("/api/active-challenge", methods=["POST"])
def create_active_challenge():
    """Issue a random, short-lived facial movement challenge."""

    challenges = {
        "blink_twice": (
            "Close both eyes briefly, reopen them fully, "
            "then repeat once more."
        ),
        "open_mouth": (
            "Open your mouth widely, hold briefly, "
            "then close it."
        ),
        "turn_head": (
            "Turn your head to one side, then face forward."
        )
    }

    challenge = secrets.choice(list(challenges))

    token = secrets.token_urlsafe(24)

    session["active_challenge"] = {
        "type": challenge,
        "token": token,
        "expires": time.time() + 60
    }

    return jsonify({
        "success": True,
        "challenge": challenge,
        "instruction": challenges[challenge],
        "token": token
    })


@app.route("/api/active-challenge/check", methods=["POST"])
def check_active_challenge():
    """Validate measurements for the issued challenge."""

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request."
        }), 400

    stored = session.pop("active_challenge", None)

    if not stored:
        return jsonify({
            "success": False,
            "message": "No active challenge. Start again."
        }), 400

    if time.time() > stored["expires"]:
        return jsonify({
            "success": False,
            "message": "Challenge expired. Try again."
        }), 400

    if not secrets.compare_digest(
        str(data.get("token", "")),
        stored["token"]
    ):
        return jsonify({
            "success": False,
            "message": "Invalid challenge token."
        }), 400

    try:
        result = evaluate_challenge(
            stored["type"],
            data.get("samples")
        )

    except ValueError as error:
        return jsonify({
            "success": False,
            "message": str(error)
        }), 400

    return jsonify({
        "success": True,
        "challenge": stored["type"],
        "active_liveness_passed": result["passed"],
        "message": result["message"],
        "details": result.get("details", ""),
        "valid_samples": result.get("valid_samples", 0),
        "total_samples": result.get("total_samples", 0)
    })


@app.errorhandler(413)
def image_too_large(error):
    return jsonify({
        "success": False,
        "message": "Upload exceeds the 16 MB request limit."
    }), 413


if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=5000,
        debug=False
    )
