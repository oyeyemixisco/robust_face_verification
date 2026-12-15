/*
 * Browser-native voice prompts for the classroom FaceID demonstration.
 * The application does not send audio or biometrics to a separate TTS API.
 * Browser/OS voices vary and may use online services, depending on settings.
 * All speech is optional; unsupported browsers keep the written guidance.
 */
const supported = typeof window !== "undefined" &&
    "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

let enabled = supported;
let currentSpeechId = 0;
let lastGuideKey = "";
let lastGuideAt = 0;
let voiceBusy = false;
let activeUtterance = null; // Hold a strong reference until the browser finishes speaking.
let activeFinish = null;

const toggle = document.getElementById("voiceToggle");
const toggleText = document.getElementById("voiceToggleText");
const toggleIcon = document.getElementById("voiceToggleIcon");
const voiceHint = document.getElementById("voiceAssistHint");

function preferredVoice() {
    if (!supported) return null;
    const voices = window.speechSynthesis.getVoices();
    return voices.find(v => v.lang === "en-GB" && v.localService) ||
        voices.find(v => v.lang === "en-GB") ||
        voices.find(v => v.lang.toLowerCase().startsWith("en") && v.localService) ||
        voices.find(v => v.lang.toLowerCase().startsWith("en")) || null;
}

function syncToggle() {
    if (!toggle) return;
    toggle.disabled = !supported;
    toggle.setAttribute("aria-pressed", String(enabled));
    toggle.setAttribute("aria-label", enabled ? "Mute voice guidance" : "Enable voice guidance");
    if (toggleText) toggleText.textContent = supported ? (enabled ? "Voice on" : "Voice off") : "Voice unavailable";
    if (toggleIcon) toggleIcon.setAttribute("href", enabled ? "#i-volume" : "#i-volume-off");
    if (voiceHint) voiceHint.textContent = supported
        ? (enabled ? "Voice guidance is enabled. You can mute it at any time." : "Voice guidance is muted. All prompts remain on screen.")
        : "This browser does not support speech playback. Follow the on-screen prompts.";
}

/**
 * Speak one instruction. By default, high-priority messages interrupt old prompts.
 * The promise always settles, even if a browser never fires a speech event.
 * NOTE: speech synthesis often requires the user's first click before it works.
 */
export function speak(message, {interrupt = true, wait = false, maxWaitMs = 9000} = {}) {
    if (!enabled || !supported || !message) return Promise.resolve(false);
    if (!interrupt && (voiceBusy || window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        return Promise.resolve(false);
    }

    if (interrupt) stopSpeech();
    const id = ++currentSpeechId;
    voiceBusy = true;

    return new Promise(resolve => {
        let finished = false;
        let timeout = null;
        const finish = wasSpoken => {
            if (finished) return;
            finished = true;
            if (timeout) clearTimeout(timeout);
            if (id === currentSpeechId) {
                activeUtterance = null;
                activeFinish = null;
                voiceBusy = false;
            }
            resolve(wasSpoken);
        };
        try {
            const utterance = new SpeechSynthesisUtterance(message);
            activeUtterance = utterance;
            activeFinish = finish;
            utterance.lang = "en-GB";
            utterance.rate = 0.96;
            utterance.pitch = 1;
            utterance.volume = 1;
            const selected = preferredVoice();
            if (selected) utterance.voice = selected;
            utterance.onend = () => finish(true);
            utterance.onerror = () => finish(false);
            timeout = setTimeout(() => {
                if (id === currentSpeechId) window.speechSynthesis.cancel();
                finish(false);
            }, maxWaitMs);
            window.speechSynthesis.speak(utterance);
            // Non-blocking callers can continue, but keep the utterance alive
            // and keep voiceBusy true until the actual speech finishes.
            if (!wait) resolve(true);
        } catch (error) {
            finish(false);
        }
    });
}

// A promise that reliably waits for speech to finish.
export function speakAndWait(message, options = {}) {
    return speak(message, {...options, wait: true});
}

/** Avoid repeating fluctuating alignment guidance every 200ms. */
export function speakGuidance(message, key = message) {
    if (!enabled || !supported || !message || window.fullAuthRunning ||
        window.faceEnrolling || window.faceidChallengeRunning ||
        document.getElementById("authModal")?.hidden === false) return;
    const now = performance.now();
    if (key === lastGuideKey || now - lastGuideAt < 6500) return;
    if (voiceBusy || window.speechSynthesis.speaking || window.speechSynthesis.pending) return;
    lastGuideKey = key;
    lastGuideAt = now;
    void speak(message, {interrupt: false});
}

export function resetGuidanceSpeech() {
    lastGuideKey = "";
    lastGuideAt = 0;
}

export function isVoiceEnabled() { return enabled; }

export function stopSpeech() {
    if (typeof activeFinish === "function") activeFinish(false);
    ++currentSpeechId;
    voiceBusy = false;
    activeFinish = null;
    activeUtterance = null;
    if (supported) window.speechSynthesis.cancel();
}

if (toggle) {
    toggle.addEventListener("click", () => {
        enabled = supported && !enabled;
        stopSpeech();
        resetGuidanceSpeech();
        syncToggle();
        if (enabled) void speak("Voice guidance is now on.");
    });
}

syncToggle();
