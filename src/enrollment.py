
import cv2
import numpy as np


CANDIDATE_COUNT = 3
MAX_FRAME_BYTES = 3 * 1024 * 1024

# Initial quality thresholds.
MIN_BRIGHTNESS = 45
MAX_BRIGHTNESS = 215
MIN_SHARPNESS = 25

# Maximum allowed cosine distance between enrolment samples.
MAX_CONSISTENCY_DISTANCE = 0.35


def crop_face(frame, bbox):
    """Crop the detected face with a 20% margin."""

    x, y, w, h = map(int, bbox)
    margin = int(0.20 * max(w, h))

    x1 = max(0, x - margin)
    y1 = max(0, y - margin)
    x2 = min(frame.shape[1], x + w + margin)
    y2 = min(frame.shape[0], y + h + margin)

    face = frame[y1:y2, x1:x2]

    if face.size == 0:
        raise ValueError("Invalid face crop.")

    return face


def evaluate_quality(frame, bbox, face):
    """Evaluate the actual image received by Flask."""

    frame_height, frame_width = frame.shape[:2]
    x, y, w, h = map(int, bbox)

    relative_width = w / frame_width
    relative_height = h / frame_height

    if relative_width < 0.17 or relative_height < 0.22:
        raise ValueError("Move closer to the camera.")

    if relative_width > 0.80 or relative_height > 0.85:
        raise ValueError("Move slightly away from the camera.")

    centre_x = (x + w / 2) / frame_width
    centre_y = (y + h / 2) / frame_height

    if (
        abs(centre_x - 0.5) > 0.22
        or abs(centre_y - 0.5) > 0.22
    ):
        raise ValueError("Centre your face in the camera.")

    gray = cv2.cvtColor(face, cv2.COLOR_BGR2GRAY)

    brightness = float(np.mean(gray))
    sharpness = float(
        cv2.Laplacian(gray, cv2.CV_64F).var()
    )

    if brightness < MIN_BRIGHTNESS:
        raise ValueError("Improve lighting on your face.")

    if brightness > MAX_BRIGHTNESS:
        raise ValueError("Reduce excessive lighting.")

    if sharpness < MIN_SHARPNESS:
        raise ValueError("Hold still. The image is blurry.")

    # Score quality for choosing the best accepted image.
    sharpness_score = min(sharpness / 180.0, 1.0)

    lighting_score = max(
        0.0,
        1.0 - abs(brightness - 125.0) / 125.0
    )

    centring_score = max(
        0.0,
        1.0
        - abs(centre_x - 0.5)
        - abs(centre_y - 0.5)
    )

    quality_score = (
        0.60 * sharpness_score
        + 0.25 * lighting_score
        + 0.15 * centring_score
    )

    return {
        "brightness": brightness,
        "sharpness": sharpness,
        "score": float(quality_score)
    }


def prepare_enrollment(files, detect_faces, extract_embedding):
    """
    Validate three webcam captures and select one reference.

    The three embeddings are used for consistency checking.
    Only the best-quality embedding is returned for storage.
    """

    if len(files) != CANDIDATE_COUNT:
        raise ValueError(
            "Exactly three facial images are required."
        )

    candidates = []
    errors = []

    for index, image_file in enumerate(files, start=1):
        try:
            raw = image_file.read(MAX_FRAME_BYTES + 1)

            if not raw:
                raise ValueError("Empty camera image.")

            if len(raw) > MAX_FRAME_BYTES:
                raise ValueError("Image exceeds the size limit.")

            frame = cv2.imdecode(
                np.frombuffer(raw, dtype=np.uint8),
                cv2.IMREAD_COLOR
            )

            if frame is None:
                raise ValueError("Unable to read camera image.")

            height, width = frame.shape[:2]

            if width > 2560 or height > 2560:
                raise ValueError("Image resolution is too large.")

            faces = detect_faces(frame)

            if len(faces) == 0:
                raise ValueError("No face detected.")

            if len(faces) > 1:
                raise ValueError("Multiple faces detected.")

            face = crop_face(frame, faces[0])

            quality = evaluate_quality(
                frame,
                faces[0],
                face
            )

            # FaceNet receives the same 224x224 crop format
            # used in our earlier implementation.
            face_resized = cv2.resize(
                face,
                (224, 224)
            )

            embedding = np.asarray(
                extract_embedding(face_resized),
                dtype=np.float64
            )

            if (
                embedding.ndim != 1
                or embedding.size != 128
                or not np.all(np.isfinite(embedding))
                or np.linalg.norm(embedding) < 1e-10
            ):
                raise ValueError("Invalid FaceNet embedding.")

            candidates.append({
                "image_number": index,
                "face": face_resized,
                "embedding": embedding,
                "quality": quality
            })

        except ValueError as error:
            errors.append(f"Image {index}: {error}")

    if len(candidates) != CANDIDATE_COUNT:
        detail = " ".join(errors)

        raise ValueError(
            f"Only {len(candidates)} of 3 images passed "
            f"the quality checks. {detail} Please try again."
        )

    # Check that all three captures are mutually consistent.
    vectors = np.stack([
        candidate["embedding"]
        for candidate in candidates
    ])

    norms = np.linalg.norm(
        vectors,
        axis=1,
        keepdims=True
    )

    normalized = vectors / norms

    similarities = np.clip(
        normalized @ normalized.T,
        -1.0,
        1.0
    )

    distances = 1.0 - similarities

    # Ignore diagonal values when measuring pairwise distance.
    upper_triangle = distances[
        np.triu_indices(CANDIDATE_COUNT, k=1)
    ]

    maximum_distance = float(
        np.max(upper_triangle)
    )

    if maximum_distance > MAX_CONSISTENCY_DISTANCE:
        raise ValueError(
            "The captured faces are not sufficiently "
            "consistent. Please remain in front of "
            "the camera and try again."
        )

    # Select the best-quality image, not the first image.
    best = max(
        candidates,
        key=lambda item: item["quality"]["score"]
    )

    return {
        "embedding": best["embedding"].tolist(),
        "reference_face": best["face"],
        "selected_image": best["image_number"],
        "accepted_count": len(candidates),
        "consistency_distance": maximum_distance,
        "quality": best["quality"]
    }
