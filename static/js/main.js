import { speak, resetGuidanceSpeech } from "./voice_assistant.js";

// The working endpoints and webcam capture logic are retained; only UI rendering changes.
const video = document.getElementById("video");
const statusBox = document.getElementById("status");
const enrollBtn = document.getElementById("enrollBtn");
const startBtn = document.getElementById("startBtn");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function showSystemMessage(text) {
    statusBox.textContent = text;
}

function setCameraUi(active) {
    const badge = document.getElementById("cameraStateBadge");
    const overlay = document.querySelector(".face-guide-overlay");
    document.querySelector(".camera-container").classList.toggle("camera-on", active);
    document.getElementById("cameraOverlayGuide").classList.toggle("is-visible", active);
    badge.classList.toggle("is-on", active);
    badge.innerHTML = active
        ? '<span class="badge-dot"></span> Camera on'
        : '<span class="badge-dot"></span> Camera off';
    overlay.classList.toggle("camera-active", active);
    if (!active) {
        overlay.classList.remove("ready");
        window.enrollmentGuideReady = false;
        document.getElementById("guideProgressBar").style.width = "0%";
        document.getElementById("guideMeter").setAttribute("aria-valuenow", "0");
    }
    startBtn.disabled = active;
    startBtn.classList.toggle("camera-started", active);
    startBtn.querySelector("span").textContent = active ? "Camera On" : "Start Camera";
    for (const id of ["verifyBtn", "livenessBtn", "authenticateBtn", "activeBtn"]) {
        document.getElementById(id).disabled = !active;
    }
    if (!active) {
        enrollBtn.disabled = true;
        document.getElementById("fullAuthBtn").disabled = true;
    }
}

async function startCamera() {
    if (video.srcObject?.getVideoTracks().some(track => track.readyState === "live")) return;
    startBtn.disabled = true;
    showSystemMessage("Requesting camera access...");
    // Trigger speech directly from the user click (browser autoplay policy).
    void speak("Welcome to Face ID. Please allow camera access to begin.");
    try {
        const stream = await navigator.mediaDevices.getUserMedia({video: true, audio: false});
        video.srcObject = stream;
        try {
            await video.play();
        } catch (error) {
            stream.getTracks().forEach(track => track.stop());
            video.srcObject = null;
            throw error;
        }
        setCameraUi(true);
        resetGuidanceSpeech();
        showSystemMessage("Camera ready. Position your face inside the oval.");
        void speak("Camera ready. Position your face inside the oval, and look straight ahead.");
        for (const track of stream.getVideoTracks()) {
            track.addEventListener("ended", () => {
                if (video.srcObject === stream) {
                    video.srcObject = null;
                    setCameraUi(false);
                    showSystemMessage("Camera disconnected. Start it again to continue.");
                    void speak("The camera disconnected. Please restart the camera.");
                }
            });
        }
    } catch (error) {
        setCameraUi(false);
        showSystemMessage("Unable to start camera: " + error.message);
    }
}

async function enrollFace() {
    if (!window.enrollmentGuideReady) {
        showSystemMessage("Align your face inside the oval before enrolling.");
        return;
    }
    if (window.faceEnrolling || window.fullAuthRunning) return;
    if (!video.videoWidth || video.readyState < 2) {
        showSystemMessage("Camera is not ready.");
        return;
    }

    window.faceEnrolling = true;
    enrollBtn.disabled = true;
    try {
        const canvas = document.createElement("canvas");
        const captureWidth = Math.min(video.videoWidth, 1280);
        canvas.width = captureWidth;
        canvas.height = Math.round(video.videoHeight * captureWidth / video.videoWidth);
        const context = canvas.getContext("2d");
        const formData = new FormData();
        for (let i = 0; i < 3; i++) {
            if (i > 0) await sleep(300);
            if (!video.srcObject || video.readyState < 2) {
                throw new Error("Camera connection was interrupted.");
            }
            showSystemMessage(`Capturing your face: image ${i + 1} of 3...`);
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.88));
            if (!blob) throw new Error("Unable to capture an image.");
            formData.append("frames", blob, `enrollment_${i + 1}.jpg`);
        }
        showSystemMessage("Checking image quality and selecting the best reference...");
        const response = await fetch("/api/enroll-multiframe", {method: "POST", body: formData});
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || "Enrolment failed.");
        }
        showSystemMessage("Enrolment complete. Your best facial reference has been saved. You can now authenticate.");
        void speak("Enrolment completed. Your face has been registered. You can now authenticate.");
        document.getElementById("frameDetails").textContent =
            `Enrolment successful.\nCaptures: ${result.captured_images}\nAccepted: ${result.accepted_images}\nSelected image: ${result.selected_image}\nStored embeddings: ${result.stored_embeddings}\nConsistency distance: ${result.consistency_distance}\nQuality score: ${result.quality_score}`;
    } catch (error) {
        showSystemMessage("Enrolment not completed: " + error.message);
    } finally {
        window.faceEnrolling = false;
        enrollBtn.disabled = !window.enrollmentGuideReady || window.fullAuthRunning;
    }
}

async function captureSingleImage(filename) {
    if (!video.videoWidth || video.readyState < 2) throw new Error("Camera is not ready.");
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error("Unable to capture an image.");
    const data = new FormData();
    data.append("image", blob, filename);
    return data;
}

async function verifyFace() {
    const btn = document.getElementById("verifyBtn");
    if (window.fullAuthRunning) return;
    btn.disabled = true;
    showSystemMessage("Checking the enrolled identity...");
    try {
        const data = await captureSingleImage("verify.jpg");
        const response = await fetch("/api/verify", {method: "POST", body: data});
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || "Verification failed.");
        showSystemMessage(result.verified ? "Identity matched the enrolled face." : "This face did not match the enrolled reference.");
        void speak(result.verified ? "Identity verification passed." : "Identity verification failed.");
        document.getElementById("frameDetails").textContent = JSON.stringify(result, null, 2);
    } catch (error) {
        showSystemMessage("Identity check: " + error.message);
    } finally {
        btn.disabled = !video.srcObject;
    }
}

async function checkLiveness() {
    const btn = document.getElementById("livenessBtn");
    if (window.fullAuthRunning) return;
    btn.disabled = true;
    showSystemMessage("Checking passive liveness...");
    try {
        const data = await captureSingleImage("liveness.jpg");
        const response = await fetch("/api/liveness", {method: "POST", body: data});
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || "Liveness check failed.");
        showSystemMessage(result.liveness.is_live
            ? "The face was classified as a live presentation."
            : "Possible presentation attack detected.");
        void speak(result.liveness.is_live
            ? "Passive liveness check passed."
            : "Passive liveness check failed. A possible presentation attack was detected.");
        document.getElementById("frameDetails").textContent = JSON.stringify(result, null, 2);
    } catch (error) {
        showSystemMessage("Passive liveness check: " + error.message);
    } finally {
        btn.disabled = !video.srcObject;
    }
}

async function authenticateMultiFrame() {
    const btn = document.getElementById("authenticateBtn");
    if (window.fullAuthRunning) return;
    btn.disabled = true;
    const details = document.getElementById("frameDetails");
    details.textContent = "Capturing five frames...";
    try {
        if (!video.videoWidth || video.readyState < 2) throw new Error("Camera is not ready.");
        const data = new FormData();
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext("2d");
        for (let i = 0; i < 5; i++) {
            if (i > 0) await sleep(200);
            if (video.readyState < 2) throw new Error("Camera stream was interrupted.");
            showSystemMessage(`Capturing verification frame ${i + 1} of 5...`);
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.8));
            if (!blob) throw new Error(`Failed to capture frame ${i + 1}.`);
            data.append("frames", blob, `frame_${i + 1}.jpg`);
        }
        showSystemMessage("Analysing identity and passive liveness...");
        const response = await fetch("/api/authenticate-multiframe", {method: "POST", body: data});
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || "Authentication check failed.");
        details.textContent = JSON.stringify(result, null, 2);
        showSystemMessage(result.authenticated
            ? "Five-frame identity and passive liveness checks passed."
            : "Five-frame verification did not pass. Expand Demo Tools to see why.");
        void speak(result.authenticated
            ? "Identity and passive liveness checks passed."
            : "The five-frame verification did not pass. Please check the results and try again.");
    } catch (error) {
        details.textContent = "Error: " + error.message;
        showSystemMessage("Five-frame check: " + error.message);
    } finally {
        btn.disabled = !video.srcObject;
    }
}

startBtn.addEventListener("click", startCamera);
enrollBtn.addEventListener("click", enrollFace);
document.getElementById("verifyBtn").addEventListener("click", verifyFace);
document.getElementById("livenessBtn").addEventListener("click", checkLiveness);
document.getElementById("authenticateBtn").addEventListener("click", authenticateMultiFrame);
