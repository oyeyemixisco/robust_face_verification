
from deepface import DeepFace
import numpy as np

MODEL_NAME = "Facenet"


def extract_embedding(face_image):
    """Convert a cropped BGR face image into a FaceNet embedding."""

    result = DeepFace.represent(
        img_path=face_image,
        model_name=MODEL_NAME,
        detector_backend="skip",
        enforce_detection=False
    )

    return [float(value) for value in result[0]["embedding"]]


def compare_embeddings(reference_embedding, new_embedding):
    """Compare a captured face against one or multiple references."""

    references = np.asarray(
        reference_embedding, dtype=np.float64
    )

    probe = np.asarray(new_embedding, dtype=np.float64)

    # Support the old single-embedding format.
    if references.ndim == 1:
        references = references.reshape(1, -1)

    if (
        references.ndim != 2
        or probe.ndim != 1
        or references.shape[1] != probe.size
        or references.shape[0] < 1
        or not np.all(np.isfinite(references))
        or not np.all(np.isfinite(probe))
    ):
        raise ValueError("Invalid reference or probe embeddings.")

    reference_norms = np.linalg.norm(references, axis=1)
    probe_norm = np.linalg.norm(probe)

    if (
        np.any(reference_norms < 1e-10)
        or probe_norm < 1e-10
    ):
        raise ValueError("Embedding norm is invalid.")

    # Get the model-specific threshold from DeepFace.
    threshold_result = DeepFace.verify(
        img1_path=references[0].tolist(),
        img2_path=probe.tolist(),
        model_name=MODEL_NAME,
        distance_metric="cosine",
        silent=True
    )

    threshold = float(threshold_result["threshold"])

    # Calculate cosine distance for all reference embeddings.
    normalized_refs = references / reference_norms[:, None]
    normalized_probe = probe / probe_norm

    similarities = np.clip(
        normalized_refs @ normalized_probe,
        -1.0,
        1.0
    )

    distances = 1.0 - similarities

    matches = int(np.sum(distances <= threshold))
    total_references = int(len(references))

    # Require a majority, not just one matching reference.
    required_matches = total_references // 2 + 1

    verified = matches >= required_matches

    return {
        "verified": bool(verified),
        "distance": float(np.median(distances)),
        "best_distance": float(np.min(distances)),
        "threshold": threshold,
        "matched_references": matches,
        "reference_count": total_references,
        "required_matches": required_matches,
        "model": MODEL_NAME
    }