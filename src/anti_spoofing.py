
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort


MODEL_PATH = (
    Path(__file__).resolve().parents[1]
    / "models"
    / "anti_spoof"
    / "MiniFASNetV2.onnx"
)


class AntiSpoofDetector:
    def __init__(self):
        if not MODEL_PATH.exists():
            raise FileNotFoundError(
                f"Anti-spoofing model not found: {MODEL_PATH}"
            )

        self.session = ort.InferenceSession(
            str(MODEL_PATH),
            providers=["CPUExecutionProvider"]
        )

        self.input_name = self.session.get_inputs()[0].name
        self.output_name = self.session.get_outputs()[0].name
        self.scale = 2.7

    def preprocess(self, frame, bbox):
        """Prepare expanded face crop for MiniFASNetV2."""

        x, y, w, h = map(int, bbox)
        image_h, image_w = frame.shape[:2]

        if w <= 0 or h <= 0:
            raise ValueError("Invalid face bounding box.")

        scale = min(
            (image_h - 1) / h,
            (image_w - 1) / w,
            self.scale
        )

        new_w = w * scale
        new_h = h * scale

        center_x = x + w / 2
        center_y = y + h / 2

        x1 = max(0, int(center_x - new_w / 2))
        y1 = max(0, int(center_y - new_h / 2))
        x2 = min(image_w - 1, int(center_x + new_w / 2))
        y2 = min(image_h - 1, int(center_y + new_h / 2))

        crop = frame[y1:y2 + 1, x1:x2 + 1]

        if crop.size == 0:
            raise ValueError("Unable to crop detected face.")

        crop = cv2.resize(crop, (80, 80))

        # Keep BGR values in their original 0-255 scale.
        crop = crop.astype(np.float32)

        # HWC -> CHW -> NCHW
        tensor = crop.transpose(2, 0, 1)
        tensor = np.expand_dims(tensor, axis=0)

        return np.ascontiguousarray(tensor)

    def predict(self, frame, bbox):
        """Return liveness classification and model scores."""

        input_tensor = self.preprocess(frame, bbox)

        output = self.session.run(
            [self.output_name],
            {self.input_name: input_tensor}
        )[0]

        if output.shape != (1, 3):
            raise ValueError(
                f"Unexpected model output: {output.shape}"
            )

        # Stable softmax.
        logits = output.astype(np.float64)
        exp_scores = np.exp(
            logits - np.max(logits, axis=1, keepdims=True)
        )
        probabilities = (
            exp_scores / exp_scores.sum(axis=1, keepdims=True)
        )[0]

        predicted_class = int(np.argmax(probabilities))

        # MiniFASNet labels:
        # Class 0 = Fake
        # Class 1 = Real
        # Class 2 = Fake

        is_live = predicted_class == 1

        return {
            "is_live": bool(is_live),
            "label": "Real" if is_live else "Spoof",
            "real_score": round(float(probabilities[1]), 4),
            "spoof_score": round(
                float(probabilities[0] + probabilities[2]), 4
            ),
            "predicted_class": predicted_class
        }
