
import {
    FaceLandmarker,
    FilesetResolver
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/vision_bundle.mjs";
import { speak, speakAndWait, isVoiceEnabled } from "./voice_assistant.js";

let landmarker = null;
let challengeRunning = false;
let loadingPromise = null;

const sleep = ms =>
    new Promise(resolve => setTimeout(resolve, ms));



export async function loadMediaPipe() {
    if (landmarker) return landmarker;

    if (!loadingPromise) {
        loadingPromise = (async () => {
            const vision = await FilesetResolver.forVisionTasks(
                "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm"
            );

            landmarker = await FaceLandmarker.createFromOptions(
                vision,
                {
                    baseOptions: {
                        modelAssetPath: "/static/models/face_landmarker.task",
                        delegate: "CPU"
                    },
                    runningMode: "VIDEO",
                    numFaces: 2,
                    outputFaceBlendshapes: true,
                    outputFacialTransformationMatrixes: true
                }
            );

            return landmarker;
        })().catch(error => {
            loadingPromise = null;
            throw error;
        });
    }

    return loadingPromise;
}

export function isChallengeRunning() {
    return challengeRunning;
}



function getBlendshape(categories, name) {
    return categories.find(
        item => item.categoryName === name
    )?.score ?? 0;
}


function measureFrame(result, timestamp) {
    const faces = result.faceLandmarks.length;

    const sample = {
        t: timestamp,
        faces: Math.min(faces, 2),
        blinkLeft: 0,
        blinkRight: 0,
        jawOpen: 0,
        yaw: 0
    };

    if (faces !== 1) {
        return sample;
    }

    const landmarks = result.faceLandmarks[0];

    const categories =
        result.faceBlendshapes?.[0]?.categories || [];

    const required = [
        "eyeBlinkLeft",
        "eyeBlinkRight",
        "jawOpen"
    ];

    const missing = required.filter(
        name => !categories.some(
            item => item.categoryName === name
        )
    );

    if (missing.length > 0) {
        throw new Error(
            "MediaPipe blendshapes missing: " + missing.join(", ")
        );
    }

    sample.blinkLeft = getBlendshape(
        categories, "eyeBlinkLeft"
    );

    sample.blinkRight = getBlendshape(
        categories, "eyeBlinkRight"
    );

    sample.jawOpen = getBlendshape(
        categories, "jawOpen"
    );

    // Approximate horizontal head orientation.
    // These are normalized facial landmark coordinates.
    const nose = landmarks[1];
    const eyeA = landmarks[33];
    const eyeB = landmarks[263];

    const eyeWidth = Math.abs(eyeA.x - eyeB.x);

    if (eyeWidth > 0.001) {
        const eyeCenter = (eyeA.x + eyeB.x) / 2;

        sample.yaw = (
            nose.x - eyeCenter
        ) / eyeWidth;
    }

    return sample;
}


// The spoken challenge finishes BEFORE the ten-second movement countdown.
// This also gives MediaPipe a separate one-second neutral baseline.
const NEUTRAL_BASELINE_MS = 1100;
const MOVEMENT_DURATION_MS = 5000;
const SAMPLE_INTERVAL_MS = 50;

async function runActiveChallenge() {
    const btn = document.getElementById("activeBtn");
    const status = document.getElementById("activeStatus");
    const instruction = document.getElementById("activeInstruction");
    const video = document.getElementById("video");
    const userStatus = document.getElementById("activeUserStatus");
    const challengeLabel = document.getElementById("challengeStateLabel");
    const challengeCard = document.getElementById("activeChallengeCard");
    const timer = document.getElementById("challengeTimer");
    const countdown = document.getElementById("challengeCountdown");
    const timerBar = document.getElementById("challengeTimerBar");

    if (challengeRunning) return;

    if (!video.srcObject || video.readyState < 2) {
        status.textContent = "Start the camera first.";
        return;
    }

    challengeRunning = true;
    window.faceidChallengeRunning = true;
    btn.disabled = true;
    challengeLabel.textContent = "Preparing";
    challengeCard.classList.add("is-active");
    userStatus.textContent = "Preparing your movement challenge...";
    timer.hidden = true;

    const samples = [];
    let lastTimestamp = -1;

    // Sampling is the only source of measurements submitted to Flask.
    // The browser's speech engine never changes the movement decision.
    async function recordFor(durationMs, timeOffsetMs, phase) {
        const start = performance.now();
        while (performance.now() - start < durationMs) {
            if (!video.srcObject || video.readyState < 2) {
                throw new Error("Camera stream was interrupted.");
            }
            const now = performance.now();
            const elapsed = now - start;
            const t = Math.max(lastTimestamp + 0.001, timeOffsetMs + elapsed);
            const faceResult = model.detectForVideo(video, now);
            const sample = measureFrame(faceResult, t);
            samples.push(sample);
            lastTimestamp = t;

            if (phase === "movement") {
                const remaining = Math.max(0, durationMs - elapsed);
                countdown.textContent = String(Math.ceil(remaining / 1000));
                timerBar.style.width = `${Math.max(0, remaining / durationMs * 100)}%`;
                userStatus.textContent = sample.faces === 1
                    ? "Follow the instruction above."
                    : "Keep exactly one face visible to the camera.";
            } else {
                userStatus.textContent = sample.faces === 1
                    ? "Keep your eyes open and mouth closed."
                    : "Keep exactly one face visible to the camera.";
            }

            status.textContent =
                `Face: ${sample.faces === 1 ? "Detected" : "Not detected"} | ` +
                `Left eye: ${sample.blinkLeft.toFixed(3)} | ` +
                `Right eye: ${sample.blinkRight.toFixed(3)} | ` +
                `Mouth: ${sample.jawOpen.toFixed(3)} | ` +
                `Samples: ${samples.length}`;

            await sleep(SAMPLE_INTERVAL_MS);
        }
    }

    let model;
    try {
        status.textContent = "Loading MediaPipe...";
        model = await loadMediaPipe();

        const challengeResponse = await fetch(
            "/api/active-challenge", {method: "POST"}
        );
        const challenge = await challengeResponse.json();
        if (!challengeResponse.ok || !challenge.success) {
            throw new Error(challenge.message || "Unable to start challenge.");
        }

        // The baseline is recorded only after the neutral prompt is finished.
        instruction.textContent = "Look at the camera with your eyes open and mouth closed.";
        userStatus.textContent = "Get ready. We'll begin with a neutral face.";
        await speakAndWait(
            "Get ready. Look straight at the camera. Keep your eyes open and your mouth closed.",
            {maxWaitMs: 9000}
        );
        challengeLabel.textContent = "Get ready";
        await recordFor(NEUTRAL_BASELINE_MS, 0, "baseline");

        instruction.textContent = challenge.instruction;
        userStatus.textContent = "Listen or read the instruction. Begin when the countdown starts.";
        challengeLabel.textContent = "Instructions";
        // Do not start the action timer until the spoken command has ended.
        const voiceActive = isVoiceEnabled();
        await speakAndWait(
            `${challenge.instruction} Begin when the countdown starts.`,
            {maxWaitMs: 12000}
        );
        if (!voiceActive) await sleep(900);

        challengeLabel.textContent = "In progress";
        timer.hidden = false;
        countdown.textContent = String(
            Math.ceil(MOVEMENT_DURATION_MS / 1000)
        );
        timerBar.style.width = "100%";
        await recordFor(MOVEMENT_DURATION_MS, NEUTRAL_BASELINE_MS, "movement");
        countdown.textContent = "0";
        timerBar.style.width = "0%";
        timer.hidden = true;

        status.textContent = "Evaluating challenge...";
        userStatus.textContent = "Checking your movement...";
        challengeLabel.textContent = "Evaluating";
        const response = await fetch("/api/active-challenge/check", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({token: challenge.token, samples})
        });
        const output = await response.json();
        if (!response.ok || !output.success) {
            throw new Error(output.message || "Challenge evaluation failed.");
        }

        const passed = output.active_liveness_passed === true;
        instruction.textContent = passed
            ? "Movement challenge completed."
            : "Movement challenge not completed.";
        userStatus.textContent = passed
            ? "Great! Your movement was verified."
            : "We couldn't confirm the requested movement.";
        challengeLabel.textContent = passed ? "Completed" : "Not passed";
        status.textContent =
            `${passed ? "PASSED" : "FAILED"} | ` +
            `${output.details} | ` +
            `Tracked: ${output.valid_samples}/${output.total_samples}`;

        if (!window.fullAuthRunning) {
            void speak(passed
                ? "Movement challenge passed."
                : "Movement challenge not completed. Please try again.");
        }
        window.dispatchEvent(new CustomEvent("faceid:active-result", {
            detail: {
                passed,
                message: passed
                    ? "Active liveness challenge passed."
                    : "Active liveness challenge failed."
            }
        }));
    } catch (error) {
        status.textContent = "Error: " + error.message;
        instruction.textContent = "Please try again.";
        userStatus.textContent = "The challenge could not be completed.";
        challengeLabel.textContent = "Not passed";
        if (!window.fullAuthRunning) void speak("The challenge could not be completed. Please try again.");
        window.dispatchEvent(new CustomEvent("faceid:active-result", {
            detail: {passed: false, message: error.message}
        }));
    } finally {
        timer.hidden = true;
        challengeRunning = false;
        window.faceidChallengeRunning = false;
        btn.disabled = !video.srcObject;
        challengeCard.classList.remove("is-active");
    }
}

document.getElementById("activeBtn")
    .addEventListener("click", runActiveChallenge);
