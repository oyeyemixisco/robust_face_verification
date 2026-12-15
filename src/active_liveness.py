
import math
from statistics import median


def evaluate_challenge(challenge, samples):
    """Evaluate MediaPipe facial movements using adaptive thresholds."""

    if not isinstance(samples, list) or not 12 <= len(samples) <= 360:
        raise ValueError("Invalid number of video samples.")

    rows = []
    previous_time = -1

    for sample in samples:
        if not isinstance(sample, dict):
            raise ValueError("Invalid sample format.")

        try:
            t = float(sample["t"])
            faces = int(sample["faces"])
            left = float(sample["blinkLeft"])
            right = float(sample["blinkRight"])
            jaw = float(sample["jawOpen"])
            yaw = float(sample["yaw"])
        except (KeyError, TypeError, ValueError):
            raise ValueError("Invalid facial measurements.")

        if not all(
            math.isfinite(v)
            for v in (t, left, right, jaw, yaw)
        ):
            raise ValueError("Invalid non-finite measurement.")

        if t <= previous_time or not 0 <= t <= 15000:
            raise ValueError("Invalid timestamps.")

        if (
            faces not in (0, 1, 2)
            or not all(0 <= v <= 1 for v in (left, right, jaw))
            or abs(yaw) > 3
        ):
            raise ValueError("Measurements outside expected range.")

        previous_time = t

        rows.append({
            "t": t,
            "faces": faces,
            "left": left,
            "right": right,
            "jaw": jaw,
            "yaw": yaw
        })

    if rows[-1]["t"] < 3000:
        return {
            "passed": False,
            "message": "Challenge recording was too short."
        }

    if any(r["faces"] > 1 for r in rows):
        return {
            "passed": False,
            "message": "Multiple faces detected during challenge."
        }

    valid = [r for r in rows if r["faces"] == 1]

    if len(valid) < max(12, math.ceil(len(rows) * 0.75)):
        return {
            "passed": False,
            "message": "Face tracking was not sufficiently consistent."
        }

    baseline = [r for r in valid if r["t"] < 900]
    action = [r for r in rows if r["t"] >= 1000]

    if len(baseline) < 3 or len(action) < 8:
        return {
            "passed": False,
            "message": "Insufficient neutral or movement samples."
        }

    def blink_score(r):
        return (r["left"] + r["right"]) / 2

    base_blink = median(blink_score(r) for r in baseline)
    base_jaw = median(r["jaw"] for r in baseline)
    base_yaw = median(r["yaw"] for r in baseline)

    # User must start in a reasonably neutral position.
    if base_blink > 0.42 or base_jaw > 0.40:
        return {
            "passed": False,
            "message": "Start with eyes open and mouth closed.",
            "details": (
                f"Initial blink={base_blink:.3f}, "
                f"jaw={base_jaw:.3f}"
            )
        }

    # Thresholds adapt to the initial neutral expression.
    blink_close = min(0.85, max(0.35, base_blink + 0.20))
    blink_reopen = min(
        blink_close - 0.12,
        max(0.16, base_blink + 0.06)
    )

    mouth_open = min(0.85, max(0.30, base_jaw + 0.19))
    mouth_close = min(
        mouth_open - 0.10,
        max(0.12, base_jaw + 0.05)
    )

    action_valid = [r for r in action if r["faces"] == 1]

    peak_blink = max(blink_score(r) for r in action_valid)
    peak_jaw = max(r["jaw"] for r in action_valid)

    passed = False
    details = ""

    if challenge == "blink_twice":
        blink_count = 0
        closed_at = None
        last_blink_at = -1000

        for r in action:
            if r["faces"] != 1:
                closed_at = None
                continue

            score = blink_score(r)

            both_closed = (
                score >= blink_close
                and min(r["left"], r["right"])
                    >= max(0.20, blink_close * 0.60)
            )

            both_open = score <= blink_reopen

            if (
                closed_at is None
                and both_closed
                and r["t"] - last_blink_at >= 230
            ):
                closed_at = r["t"]

            elif closed_at is not None and both_open:
                duration = r["t"] - closed_at

                if 35 <= duration <= 900:
                    blink_count += 1
                    last_blink_at = r["t"]

                closed_at = None

        passed = blink_count >= 2

        details = (
            f"Blinks detected: {blink_count}/2 | "
            f"Peak blink: {peak_blink:.3f} | "
            f"Close threshold: {blink_close:.3f}"
        )

    elif challenge == "open_mouth":
        opened_at = None

        for r in action:
            if r["faces"] != 1:
                opened_at = None
                continue

            if r["jaw"] >= mouth_open and opened_at is None:
                opened_at = r["t"]

            elif opened_at is not None and r["jaw"] <= mouth_close:
                duration = r["t"] - opened_at

                if 100 <= duration <= 4000:
                    passed = True
                    break

                opened_at = None

        details = (
            f"Peak jaw: {peak_jaw:.3f} | "
            f"Open threshold: {mouth_open:.3f} | "
            f"Close threshold: {mouth_close:.3f}"
        )

    elif challenge == "turn_head":
        turned_at = None
        max_deviation = 0

        for r in action:
            if r["faces"] != 1:
                turned_at = None
                continue

            deviation = abs(r["yaw"] - base_yaw)
            max_deviation = max(max_deviation, deviation)

            if deviation > 0.16 and turned_at is None:
                turned_at = r["t"]

            elif turned_at is not None and deviation < 0.09:
                passed = True
                break

        details = (
            f"Maximum head deviation: {max_deviation:.3f}"
        )

    else:
        raise ValueError("Unknown challenge.")

    return {
        "passed": bool(passed),
        "message": (
            "Active movement challenge passed."
            if passed
            else "Required movement not confirmed."
        ),
        "details": details,
        "valid_samples": len(valid),
        "total_samples": len(rows)
    }
