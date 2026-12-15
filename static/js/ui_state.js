// Presentation helpers only. Model predictions and decisions stay in the existing APIs.
const STAGE_NODES = {
    identity: document.getElementById("authStageIdentity"),
    passive: document.getElementById("authStagePassive"),
    active: document.getElementById("authStageActive")
};

const STAGE_LABELS = {
    waiting: "Waiting",
    checking: "Checking",
    passed: "Passed",
    failed: "Not passed"
};

const DEFAULT_DESCRIPTIONS = {
    identity: "Match your face to the enrolled reference.",
    passive: "Screen for photo and video presentation attacks.",
    active: "Complete a random facial movement challenge."
};

export function setAuthStage(name, state, description = null) {
    const node = STAGE_NODES[name];
    if (!node || !STAGE_LABELS[state]) return;
    node.dataset.state = state;
    node.querySelector(".stage-pill").textContent = STAGE_LABELS[state];
    node.querySelector(".stage-description").textContent =
        description || DEFAULT_DESCRIPTIONS[name];
}

export function resetAuthStages() {
    for (const name of Object.keys(STAGE_NODES)) {
        setAuthStage(name, "waiting");
    }
    updateAuthProgress(0, "Not started");
}

export function updateAuthProgress(percent, label) {
    const progress = document.getElementById("authStepTrack");
    const value = Math.max(0, Math.min(100, percent));
    progress.style.width = `${value}%`;
    document.getElementById("authStepLabel").textContent = label;
}

export function setAuthBanner(state, title, description) {
    const card = document.getElementById("authResultCard");
    card.dataset.state = state;
    document.getElementById("authResultTitle").textContent = title;
    document.getElementById("fullAuthStatus").textContent = description;
}

export function setChallengeStatus(label) {
    document.getElementById("challengeStateLabel").textContent = label;
    document.getElementById("activeChallengeCard")
        .classList.toggle("is-active", label === "In progress");
}
