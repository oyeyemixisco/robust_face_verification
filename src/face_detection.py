
import cv2
import numpy as np
from pathlib import Path
from threading import Lock


MODEL_PATH = (
    Path(__file__).resolve().parents[1]
    / "models"
    / "face_detection"
    / "face_detection_yunet_2023mar.onnx"
)


class FaceDetector:
    def __init__(self):
        if not MODEL_PATH.exists():
            raise FileNotFoundError(
                f"YuNet model not found: {MODEL_PATH}"
            )

        self.detector = cv2.FaceDetectorYN.create(
            model=str(MODEL_PATH),
            config="",
            input_size=(320, 320),
            score_threshold=0.75,
            nms_threshold=0.3,
            top_k=5000
        )

        self.lock = Lock()

    def detect_faces(self, frame):
        """Detect faces and return (x, y, w, h)."""

        height, width = frame.shape[:2]

        # Protect the model when Flask receives simultaneous requests.
        with self.lock:
            self.detector.setInputSize((width, height))
            _, detections = self.detector.detect(frame)

        if detections is not None and len(detections) > 1:
            print("\n[YuNet] Multiple face detections:")

            for i, detection in enumerate(detections):
                x, y, w, h = detection[:4]
                confidence = float(detection[14])

                print(
                    f"Face {i + 1}: "
                    f"Confidence={confidence:.4f}, "
                    f"Box=({x:.0f}, {y:.0f}, {w:.0f}, {h:.0f})"
                )

            debug_frame = frame.copy()

            for detection in detections:
                x, y, w, h = map(int, detection[:4])
                confidence = float(detection[14])

                cv2.rectangle(
                    debug_frame,
                    (x, y),
                    (x + w, y + h),
                    (0, 255, 0),
                    2
                )

                cv2.putText(
                    debug_frame,
                    f"{confidence:.2f}",
                    (x, max(y - 10, 15)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.6,
                    (0, 255, 0),
                    2
                )

            debug_path = (
                Path(__file__).resolve().parents[1]
                / "data"
                / "results"
                / "yunet_multiple_faces.jpg"
            )

            debug_path.parent.mkdir(parents=True, exist_ok=True)

            cv2.imwrite(str(debug_path), debug_frame)

        if detections is None:
            return []

        boxes = []

        for detection in detections:
            x, y, w, h = detection[:4]

            x1 = max(0, int(np.floor(x)))
            y1 = max(0, int(np.floor(y)))
            x2 = min(width, int(np.ceil(x + w)))
            y2 = min(height, int(np.ceil(y + h)))

            if x2 > x1 and y2 > y1:
                boxes.append((
                    x1,
                    y1,
                    x2 - x1,
                    y2 - y1
                ))

        return boxes


# Load YuNet once
face_detector = FaceDetector()


def detect_faces(frame):
    return face_detector.detect_faces(frame)
