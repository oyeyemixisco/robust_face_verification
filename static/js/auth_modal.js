import { speak, stopSpeech } from "./voice_assistant.js";
/**
 * Accessible presentation-only dialog for the combined authentication result.
 * It never changes FaceNet, MiniFASNet, MediaPipe or the backend decision.
 */
const backdrop = document.getElementById("authModal");
const dialog = document.getElementById("authModalDialog");
const title = document.getElementById("authModalTitle");
const description = document.getElementById("authModalDescription");
const reasonCard = document.getElementById("authModalReason");
const reasonText = document.getElementById("authModalReasonText");
const doneBtn = document.getElementById("authModalDoneBtn");
const retryBtn = document.getElementById("authModalRetryBtn");
const closeBtn = document.getElementById("authModalCloseBtn");
const topCloseBtn = document.getElementById("authModalCloseTop");

let previouslyFocused = null;
let retryCallback = null;
let opened = false;

const STAGE_INFO = {
    identity: {statusId: "authModalIdentityStatus", detailId: "authModalIdentityDetail"},
    passive: {statusId: "authModalPassiveStatus", detailId: "authModalPassiveDetail"},
    active: {statusId: "authModalActiveStatus", detailId: "authModalActiveDetail"}
};

const DEFAULT_DETAIL = {
    identity: "FaceNet · Face matching",
    passive: "MiniFASNet · Presentation attack detection",
    active: "MediaPipe · Random movement challenge"
};

function normalizeStageStatus(status) {
    if (status === "passed") return {result: "passed", label: "Passed"};
    if (status === "failed") return {result: "failed", label: "Failed"};
    return {result: "pending", label: "Not run"};
}

function updateStage(name, status, detail) {
    const info = STAGE_INFO[name];
    const row = dialog.querySelector(`[data-stage="${name}"]`);
    const normalized = normalizeStageStatus(status);
    row.dataset.result = normalized.result;
    document.getElementById(info.statusId).textContent = normalized.label;
    document.getElementById(info.detailId).textContent = detail || DEFAULT_DETAIL[name];
}

/**
 * Convert a backend/JS failure to a helpful message for ordinary users.
 * The original error remains visible in Developer / Demo Tools.
 */
export function friendlyAuthenticationError(message, stages = {}) {
    const raw = String(message || "").toLowerCase();
    if (raw.includes("multiple face")) {
        return "More than one face was detected. Make sure only you are visible, then try again.";
    }
    if (raw.includes("camera") || raw.includes("webcam") || raw.includes("stream")) {
        return "The camera was interrupted. Check your camera connection and try again.";
    }
    if (raw.includes("align") || raw.includes("position") || raw.includes("oval")) {
        return "Your face moved out of the guide. Look straight ahead, hold still, and try again.";
    }
    if (raw.includes("timed out")) {
        return "The movement challenge took too long. Follow the next instruction as soon as it appears.";
    }
    if (stages.identity === "failed" && stages.passive !== "failed") {
        return "We couldn't match your face with the enrolled reference. Check your lighting and try again.";
    }
    if (stages.passive === "failed") {
        return "We couldn't confirm a live face in enough camera frames. Adjust the lighting and try again.";
    }
    if (stages.active === "failed") {
        return "The movement challenge was not completed successfully. Try again and follow the on-screen instruction.";
    }
    return "We couldn't complete all the verification checks. Please try again.";
}

function handleKeyboard(event) {
    if (!opened) return;
    if (event.key === "Escape") {
        event.preventDefault();
        closeAuthenticationModal();
        return;
    }
    if (event.key !== "Tab") return;

    const focusable = [...dialog.querySelectorAll("button:not([disabled])")]
        .filter(el => getComputedStyle(el).display !== "none");
    if (!focusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    } else if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
    }
}

export function closeAuthenticationModal() {
    if (!opened) return;
    stopSpeech();
    opened = false;
    backdrop.classList.remove("is-visible");
    backdrop.hidden = true;
    document.body.classList.remove("auth-modal-open");
    document.removeEventListener("keydown", handleKeyboard);
    retryCallback = null;
    if (previouslyFocused?.isConnected && !previouslyFocused.disabled) {
        previouslyFocused.focus({preventScroll: true});
    }
    previouslyFocused = null;
}

/**
 * @param {Object} result
 * @param {boolean} result.success - True only after all three checks pass.
 * @param {Object} result.stages - {identity, passive, active}: passed|failed|waiting
 * @param {Object|null} result.summary - Server-provided frame counts, if available.
 * @param {string} result.reason - Optional user-facing reason when failed.
 * @param {Function|null} result.onRetry - Re-run the workflow after a user click.
 */
export function showAuthenticationModal({success, stages = {}, summary = null, reason = "", onRetry = null}) {
    if (opened) closeAuthenticationModal();
    previouslyFocused = document.activeElement;
    retryCallback = typeof onRetry === "function" ? onRetry : null;
    dialog.dataset.outcome = success ? "success" : "failure";
    title.textContent = success ? "Authentication Successful" : "Authentication Failed";
    description.textContent = success
        ? "Your face matched the enrolled reference, and both liveness checks passed."
        : "We couldn't complete all the required verification checks.";

    const total = Number(summary?.total_frames);
    const identity = Number(summary?.identity_matches);
    const live = Number(summary?.live_frames);
    const hasCounts = Number.isFinite(total) && total > 0;

    updateStage(
        "identity", stages.identity,
        hasCounts && Number.isFinite(identity)
            ? `FaceNet · ${identity} of ${total} verification frames matched`
            : DEFAULT_DETAIL.identity
    );
    updateStage(
        "passive", stages.passive,
        hasCounts && Number.isFinite(live)
            ? `MiniFASNet · ${live}/${total} frames classified live`
            : DEFAULT_DETAIL.passive
    );
    updateStage("active", stages.active, DEFAULT_DETAIL.active);

    reasonCard.hidden = Boolean(success);
    if (!success) {
        reasonText.textContent = reason || friendlyAuthenticationError("", stages);
    }

    backdrop.hidden = false;
    document.body.classList.add("auth-modal-open");
    opened = true;
    document.addEventListener("keydown", handleKeyboard);
    requestAnimationFrame(() => backdrop.classList.add("is-visible"));
    (success ? doneBtn : retryBtn).focus({preventScroll: true});

    // Read the final result once; technical diagnostics remain visual only.
    void speak(success
        ? "Authentication successful. Your identity and liveness checks have passed."
        : `Authentication failed. ${reasonText.textContent || "Please check your camera and try again."}`
    );
}

function requestRetry() {
    const onRetry = retryCallback;
    closeAuthenticationModal();
    if (onRetry) onRetry();
}

doneBtn.addEventListener("click", closeAuthenticationModal);
closeBtn.addEventListener("click", closeAuthenticationModal);
topCloseBtn.addEventListener("click", closeAuthenticationModal);
retryBtn.addEventListener("click", requestRetry);
backdrop.addEventListener("click", event => {
    if (event.target === backdrop) closeAuthenticationModal();
});
