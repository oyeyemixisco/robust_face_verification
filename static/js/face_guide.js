
import {
    loadMediaPipe,
    isChallengeRunning
} from "./active_liveness.js";
import { speakGuidance, resetGuidanceSpeech } from "./voice_assistant.js";

const video = document.getElementById("video");
const enrollBtn = document.getElementById("enrollBtn");
const guideMessage = document.getElementById("guideMessage");
const guideProgress = document.getElementById("guideProgress");
const guideRing = document.getElementById("guideRing");
const guideOverlay = document.querySelector(".face-guide-overlay");

const HOLD_DURATION = 2000;
const RING_LENGTH = 100;

let stableDuration = 0;
let previousPosition = null;
let lastCheck = null;
let guideStarted = false;
let lastSpokenReady = false;

window.enrollmentGuideReady = false;
window.faceEnrolling = false;

// Small canvas for estimating brightness.
const lightCanvas = document.createElement("canvas");
lightCanvas.width = 96;
lightCanvas.height = 72;

const lightContext = lightCanvas.getContext(
    "2d",
    { willReadFrequently: true }
);

const fullAuthBtn = document.getElementById("fullAuthBtn");

window.fullAuthRunning = false;


function averageBrightness(bounds) {
    lightContext.drawImage(
        video, 0, 0,
        lightCanvas.width,
        lightCanvas.height
    );

    const { data } = lightContext.getImageData(
        0, 0,
        lightCanvas.width,
        lightCanvas.height
    );

    const x1 = Math.max(
        0, Math.floor(bounds.minX * lightCanvas.width)
    );

    const x2 = Math.min(
        lightCanvas.width,
        Math.ceil(bounds.maxX * lightCanvas.width)
    );

    const y1 = Math.max(
        0, Math.floor(bounds.minY * lightCanvas.height)
    );

    const y2 = Math.min(
        lightCanvas.height,
        Math.ceil(bounds.maxY * lightCanvas.height)
    );

    let total = 0;
    let count = 0;

    for (let y = y1; y < y2; y += 2) {
        for (let x = x1; x < x2; x += 2) {
            const i = (y * lightCanvas.width + x) * 4;

            const brightness =
                0.2126 * data[i] +
                0.7152 * data[i + 1] +
                0.0722 * data[i + 2];

            total += brightness;
            count++;
        }
    }

    return count ? total / count : 0;
}


function assessFace(result) {
    const faces = result.faceLandmarks || [];

    if (faces.length === 0) {
        previousPosition = null;
        return { ready: false, message: "No face detected. Look at the camera." };
    }

    if (faces.length !== 1) {
        previousPosition = null;
        return { ready: false, message: "Only one person should be visible." };
    }

    const landmarks = faces[0];

    const xs = landmarks.map(p => p.x);
    const ys = landmarks.map(p => p.y);

    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    const width = maxX - minX;
    const height = maxY - minY;

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const currentPosition = { cx, cy, width, height };
    const previous = previousPosition;
    previousPosition = currentPosition;

    if (width < 0.19 || height < 0.25) {
        return { ready: false, message: "Move a little closer to the camera." };
    }

    if (width > 0.65 || height > 0.84) {
        return { ready: false, message: "Move slightly away from the camera." };
    }

    if (Math.abs(cx - 0.5) > 0.10 ||
        Math.abs(cy - 0.5) > 0.13) {
        return { ready: false, message: "Centre your face inside the oval." };
    }


    // Obtain 3D head orientation from MediaPipe.
    const pose = result.facialTransformationMatrixes?.[0];

    if (!pose || !pose.data || pose.data.length !== 16) {
        return {
            ready: false,
            message: "Unable to determine head orientation."
        };
    }

    const m = pose.data;
    const toDegrees = 180 / Math.PI;

    // MediaPipe transformation matrix is column-major.
    // Approximate Euler angles using the rotation component.
    const yaw = Math.atan2(m[8], m[10]) * toDegrees;

    const pitch = Math.atan2(
        -m[9],
        Math.hypot(m[8], m[10])
    ) * toDegrees;

    const roll = Math.atan2(m[1], m[0]) * toDegrees;

    if (![yaw, pitch, roll].every(Number.isFinite)) {
        return {
            ready: false,
            message: "Invalid head orientation measurement."
        };
    }

    // Initial thresholds for frontal enrolment.
    const MAX_ROLL = 8;
    const MAX_YAW = 12;
    const MAX_PITCH = 15;

    
    if (Math.abs(roll) > MAX_ROLL) {
        return {
            ready: false,
            message: "Keep your head upright. Avoid tilting sideways."
        };
    }

    if (Math.abs(yaw) > MAX_YAW) {
        return {
            ready: false,
            message: "Turn your face towards the camera."
        };
    }

    if (Math.abs(pitch) > MAX_PITCH) {
        return {
            ready: false,
            message: "Look straight ahead, without looking up or down."
        };
    }



    const brightness = averageBrightness({
        minX, maxX, minY, maxY
    });

    if (brightness < 65) {
        return { ready: false, message: "Improve lighting on your face." };
    }

    if (brightness > 225) {
        return { ready: false, message: "Reduce very bright lighting." };
    }

    if (previous) {
        const movement =
            Math.hypot(
                cx - previous.cx,
                cy - previous.cy
            );

        if (movement > 0.035) {
            return { ready: false, message: "Hold your head steady." };
        }
    }

    return {
        ready: true,
        message: "Good positioning. Stay steady..."
    };
}


function updateGuide(message, progress, ready) {
    const percentage = Math.round(progress * 100);

    guideMessage.textContent = message;
    guideProgress.textContent = `Readiness: ${percentage}%`;

    document.getElementById("guideProgressBar").style.width = `${percentage}%`;
    document.getElementById("guideMeter").setAttribute("aria-valuenow", String(percentage));
    const cameraGuide = document.getElementById("cameraOverlayGuide");
    cameraGuide.classList.toggle("is-ready", ready);
    document.getElementById("cameraOverlayGuideText").textContent = ready
        ? "Face detected and aligned"
        : message;

    guideRing.style.strokeDashoffset =
        String(RING_LENGTH * (1 - progress));

    guideOverlay.classList.toggle("ready", ready);

    window.enrollmentGuideReady = ready;

    enrollBtn.disabled = !ready || window.faceEnrolling || window.fullAuthRunning;

    fullAuthBtn.disabled = !ready || window.faceEnrolling || window.fullAuthRunning;

    // Spoken alignment hints are deliberately rate-limited to avoid repetition.
    // Never speak prompts on page load or while an auth/challenge is in progress.
    if (video.srcObject && video.readyState >= 2 &&
        !window.fullAuthRunning && !window.faceEnrolling && !isChallengeRunning()) {
        if (ready && !lastSpokenReady) {
            speakGuidance(
                "Your face is aligned. You can now click Authenticate, or Enrol Face.",
                "alignment-ready"
            );
        } else if (!ready && message && message !== "Start the camera.") {
            speakGuidance(message, message);
        }
        lastSpokenReady = ready;
    } else if (!video.srcObject) {
        lastSpokenReady = false;
        resetGuidanceSpeech();
    }
}


async function guideLoop() {
    const now = performance.now();

    const elapsed = lastCheck === null
        ? 0
        : Math.min(now - lastCheck, 250);

    lastCheck = now;

    try {
        if (!video.srcObject || video.readyState < 2) {
            stableDuration = 0;
            previousPosition = null;

            updateGuide("Start the camera.", 0, false);

        } else if (isChallengeRunning()) {
            stableDuration = 0;
            previousPosition = null;

            updateGuide("Active liveness challenge in progress.", 0, false);

        } else if (window.faceEnrolling) {
            enrollBtn.disabled = true;
            fullAuthBtn.disabled = true;

        } else {
            const model = await loadMediaPipe();

            const result = model.detectForVideo(
                video,
                performance.now()
            );

            const assessment = assessFace(result);

            if (assessment.ready) {
                stableDuration = Math.min(
                    HOLD_DURATION,
                    stableDuration + elapsed
                );
            } else {
                // Invalid position: restart the readiness countdown.
                stableDuration = 0;
            }

            const progress = Math.min(
                stableDuration / HOLD_DURATION,
                1
            );

            const ready = progress >= 1;

            updateGuide(
                ready
                    ? "Face aligned. You can enrol or authenticate."
                    : assessment.message,
                progress,
                ready
            );
        }

    } catch (error) {
        stableDuration = 0;
        previousPosition = null;

        updateGuide(
            "Face guidance error: " + error.message,
            0,
            false
        );

        console.error("Face guidance error:", error);

    } finally {
        setTimeout(guideLoop, 200);
    }
}


function startGuide() {
    if (guideStarted) return;

    guideStarted = true;
    guideLoop();
}

video.addEventListener("playing", startGuide);

if (video.readyState >= 2 && !video.paused) {
    startGuide();
}