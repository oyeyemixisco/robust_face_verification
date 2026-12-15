import { speak, speakAndWait } from "./voice_assistant.js";
import { isChallengeRunning } from "./active_liveness.js";
import { showAuthenticationModal, friendlyAuthenticationError } from "./auth_modal.js";
import {
    resetAuthStages,
    setAuthStage,
    updateAuthProgress,
    setAuthBanner,
    setChallengeStatus
} from "./ui_state.js";

const video = document.getElementById("video");
const fullAuthBtn = document.getElementById("fullAuthBtn");
const fullAuthDetails = document.getElementById("fullAuthDetails");
const activeBtn = document.getElementById("activeBtn");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function captureFiveFrames() {
    const canvas = document.createElement("canvas");
    const captureWidth = Math.min(video.videoWidth, 960);
    canvas.width = captureWidth;
    canvas.height = Math.round(video.videoHeight * captureWidth / video.videoWidth);
    const context = canvas.getContext("2d");
    const formData = new FormData();

    for (let i = 0; i < 5; i++) {
        if (i > 0) await sleep(220);
        if (!video.srcObject || video.readyState < 2) {
            throw new Error("Camera connection was interrupted.");
        }
        if (!window.enrollmentGuideReady) {
            throw new Error("Face alignment was lost. Please reposition yourself inside the oval.");
        }
        setAuthBanner("checking", "Checking your face", `Capturing verification image ${i + 1} of 5...`);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
        if (!blob) throw new Error("Unable to capture webcam frame.");
        formData.append("frames", blob, `verification_${i + 1}.jpg`);
    }
    return formData;
}

async function verifyIdentityAndPassiveLiveness() {
    setAuthStage("identity", "checking", "Comparing your face with the enrolled reference...");
    setAuthStage("passive", "checking", "Checking your five camera frames...");
    updateAuthProgress(12, "Checking face · 1 of 3");
    const frames = await captureFiveFrames();
    setAuthBanner("checking", "Analysing your face", "Verifying identity and checking passive liveness...");

    const response = await fetch("/api/authenticate-multiframe", {method: "POST", body: frames});
    const result = await response.json();
    fullAuthDetails.textContent = JSON.stringify(result, null, 2);
    if (!response.ok || result.success !== true) {
        throw new Error(result.message || "Verification request failed.");
    }

    if (result.authenticated !== true) {
        const summary = result.summary || {};
        const required = summary.required_passes ?? 4;
        const faceCountProblem = (summary.multiple_face_frames || 0) > 0;
        const identityPass = !faceCountProblem && (summary.identity_matches || 0) >= required;
        const passivePass = !faceCountProblem && (summary.live_frames || 0) >= required;
        if (identityPass) setAuthStage("identity", "passed", "Identity matched in enough frames.");
        else setAuthStage("identity", "failed", faceCountProblem ? "Multiple faces were detected." : "Identity check did not meet the required frame count.");
        if (passivePass) setAuthStage("passive", "passed", "Passive liveness detected in enough frames.");
        else setAuthStage("passive", "failed", faceCountProblem ? "Attempt rejected because multiple faces were detected." : "Passive liveness did not meet the required frame count.");
        // Both models can pass individually but not on the same four frames.
        if (identityPass && passivePass) {
            setAuthStage("passive", "failed", "Not enough frames passed identity and liveness together.");
        }
        const failure = new Error("Face verification was not accepted. See detailed results in Demo Tools.");
        failure.verificationSummary = summary;
        throw failure;
    }

    setAuthStage("identity", "passed", "Face matched the enrolled reference.");
    setAuthStage("passive", "passed", "Five-frame passive liveness check accepted.");
    updateAuthProgress(67, "Identity & passive passed · 2 of 3");
    // Sequential spoken results finish before the random movement challenge starts.
    await speakAndWait("Identity verification passed.", {maxWaitMs: 6500});
    await speakAndWait("Passive liveness check passed.", {maxWaitMs: 6500});
    return result;
}

function waitForActiveChallenge() {
    return new Promise((resolve, reject) => {
        let finished = false;
        const finish = (error, value) => {
            if (finished) return;
            finished = true;
            clearTimeout(timeout);
            window.removeEventListener("faceid:active-result", onResult);
            if (error) reject(error);
            else resolve(value);
        };
        const onResult = event => finish(null, event.detail);
        window.addEventListener("faceid:active-result", onResult);
        // Longer challenge, two spoken prompts, and server evaluation need extra headroom.
        const timeout = setTimeout(() => finish(new Error("Movement challenge timed out.")), 70000);
        if (activeBtn.disabled) {
            finish(new Error("Active liveness is unavailable. Restart the camera and try again."));
            return;
        }
        activeBtn.click(); // Reuse the working active-challenge handler.
    });
}

async function runFullAuthentication() {
    if (window.fullAuthRunning) return;
    if (!window.enrollmentGuideReady || isChallengeRunning()) {
        setAuthBanner("idle", "Align your face", "Please hold still inside the oval and finish any current challenge first.");
        return;
    }
    window.fullAuthRunning = true;
    fullAuthBtn.disabled = true;
    document.getElementById("enrollBtn").disabled = true;
    for (const id of ["verifyBtn", "livenessBtn", "authenticateBtn"]) {
        document.getElementById(id).disabled = true;
    }
    resetAuthStages();
    setChallengeStatus("Awaiting check");
    document.getElementById("activeInstruction").textContent = "Your movement instruction will appear here shortly.";
    document.getElementById("activeUserStatus").textContent = "First, verifying your face...";
    fullAuthDetails.textContent = "Starting verification...";
    setAuthBanner("checking", "Authentication in progress", "Please keep your face inside the oval.");
    void speak("Authentication started. Please keep your face still inside the oval.");
    let lastStep = "identity";
    let verificationSummary = null;
    let authenticationPassed = false;
    let failureReason = "";

    try {
        const identityResult = await verifyIdentityAndPassiveLiveness();
        verificationSummary = identityResult.summary || null;
        lastStep = "active";
        setAuthStage("active", "checking", "Waiting for your movement challenge...");
        updateAuthProgress(72, "Movement challenge · 3 of 3");
        setAuthBanner("checking", "One last step", "Follow the random movement instruction to finish.");
        setChallengeStatus("In progress");
        const activeResult = await waitForActiveChallenge();
        if (!activeResult.passed) {
            setAuthStage("active", "failed", "Movement challenge was not completed.");
            throw new Error(activeResult.message || "Movement challenge did not pass.");
        }
        setAuthStage("active", "passed", "Movement challenge completed.");
        setChallengeStatus("Completed");
        updateAuthProgress(100, "All 3 checks completed");
        setAuthBanner("success", "Authentication successful", "Your face matched, and both liveness checks passed.");
        fullAuthDetails.textContent += "\n\nActive challenge: PASSED\nCombined demo result: PASSED";
        authenticationPassed = true;
    } catch (error) {
        verificationSummary ||= error.verificationSummary || null;
        if (lastStep === "identity") {
            // A capture/network error is not proof that either model rejected the face.
            if (document.getElementById("authStageIdentity").dataset.state === "checking") {
                setAuthStage("identity", "waiting", "Check could not be completed.");
            }
            if (document.getElementById("authStagePassive").dataset.state === "checking") {
                setAuthStage("passive", "waiting", "Check could not be completed.");
            }
        } else {
            setAuthStage("active", "failed", "Movement challenge was not accepted.");
            setChallengeStatus("Not passed");
        }
        updateAuthProgress(0, "Attempt not completed");
        setAuthBanner("failed", "Authentication not completed", error.message);
        fullAuthDetails.textContent += "\n\nCombined demo result: NOT PASSED\nReason: " + error.message;
        failureReason = error.message;
    } finally {
        window.fullAuthRunning = false;
        fullAuthBtn.disabled = !window.enrollmentGuideReady;
        document.getElementById("enrollBtn").disabled = !window.enrollmentGuideReady;
        for (const id of ["verifyBtn", "livenessBtn", "authenticateBtn"]) {
            document.getElementById(id).disabled = !video.srcObject;
        }
    }

    // Display the result only once the entire workflow and button cleanup finish.
    const stages = Object.fromEntries(
        [["identity", "authStageIdentity"], ["passive", "authStagePassive"], ["active", "authStageActive"]]
            .map(([name, id]) => [name, document.getElementById(id).dataset.state])
    );
    showAuthenticationModal({
        success: authenticationPassed,
        stages,
        summary: verificationSummary,
        reason: authenticationPassed ? "" : friendlyAuthenticationError(failureReason, stages),
        onRetry: () => {
            if (!window.enrollmentGuideReady) {
                setAuthBanner("idle", "Align your face", "Reposition your face inside the oval, then select Authenticate.");
                fullAuthBtn.focus();
                return;
            }
            runFullAuthentication();
        }
    });
}

fullAuthBtn.addEventListener("click", runFullAuthentication);
