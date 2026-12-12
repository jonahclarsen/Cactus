const { shell } = require('electron');

const IDLE_THRESHOLD_SECONDS = 60;
const RESTART_AFTER_IDLE_SECONDS = 5 * 60;

class TimerManager {
    constructor(stateManager, soundPlayer = null) {
        this.stateManager = stateManager;
        this.soundPlayer = soundPlayer;
        this.tickInterval = null;
        this.minuteTrackingInterval = null;
        this.onTick = null; // Callback when timer updates
        this.onEnd = null; // Callback when timer ends
    }

    get state() {
        return this.stateManager.state;
    }

    get settings() {
        return this.stateManager.settings;
    }

    displayRemainingSeconds() {
        return this.timeRemainingSeconds();
    }

    // Each new Situate pass sets the timer once; after that it's an ordinary timer.
    // The applied end time is saved so relaunching Cactus mid-pass doesn't reset edits.
    applySituatePass(until, now = Date.now()) {
        if (!until || until === this.state.situateAppliedUntil) return false;
        this.state.situateAppliedUntil = until;
        this.startTimerSeconds(Math.ceil((until - now) / 1000));
        this.stateManager.saveData?.();
        return true;
    }

    timeRemainingSeconds() {
        if (!this.state.timer.running) return this.state.timer.remainingSeconds || 0;
        const rem = Math.max(0, Math.floor((this.state.timer.endTs - Date.now()) / 1000));
        return rem;
    }

    secondsToMinutesFloor(seconds) {
        return Math.max(0, Math.floor(seconds / 60));
    }


    getTodayDateString() {
        return this.stateManager.getTodayDateString();
    }

    isInMinuteTrackingWindow() {
        const now = new Date();
        const seconds = now.getSeconds();
        return seconds >= 5 && seconds <= 15;
    }

    incrementDailyMinute() {
        // Mission tracking removed - no-op
    }

    startMinuteTracking() {
        if (this.minuteTrackingInterval) clearTimeout(this.minuteTrackingInterval);

        const scheduleNext = () => {
            if (this.isInMinuteTrackingWindow()) {
                // We're in the tracking window (x:05 to x:15)
                this.incrementDailyMinute();
                // Set timer to run again in 30 seconds
                this.minuteTrackingInterval = setTimeout(scheduleNext, 30000);
            } else {
                // We're outside the tracking window, check again in 5 seconds
                this.minuteTrackingInterval = setTimeout(scheduleNext, 5000);
            }
        };

        // Start the tracking cycle
        scheduleNext();
    }

    updateActivity(idleSeconds, unavailable = false) {
        const timer = this.state.timer;
        const lastInputAt = Date.now() - idleSeconds * 1000;
        if (unavailable || idleSeconds >= IDLE_THRESHOLD_SECONDS) {
            if (timer.idleSince == null) {
                timer.idleSince = lastInputAt;
                this.freezeTimer();
                this.onTick?.();
                this.stateManager.saveData();
            }
            return;
        }

        const restart = timer.idleSince != null
            && lastInputAt - timer.idleSince > RESTART_AFTER_IDLE_SECONDS * 1000;
        timer.idleSince = null;
        if (timer.manuallyPaused) return;

        if (restart || (!timer.running && !timer.remainingSeconds)) {
            this.startTimer(false);
        } else if (!timer.running) {
            this.resumeTimer();
        }
    }

    startTicking(checkActivity) {
        if (this.tickInterval) clearInterval(this.tickInterval);
        const timer = this.state.timer;
        if (timer.running && timer.endTs <= Date.now()) {
            this.freezeTimer();
        }
        checkActivity();
        this.tickInterval = setInterval(() => {
            checkActivity();
            if (this.state.timer.running) {
                const rem = this.timeRemainingSeconds();
                const lastRem = this.state.timer.remainingSeconds;
                this.state.timer.remainingSeconds = rem;
                if (this.state.timer.endTs <= Date.now()) {
                    this.state.timer.running = false;
                    this.state.timer.endTs = 0;
                    this.state.lastEnded = {
                        isBreak: this.state.timer.isBreak,
                        ts: Date.now()
                    };
                    if (this.onEnd) this.onEnd();
                    // Play sound using sound player if available, otherwise fall back to beep
                    if (this.soundPlayer) {
                        this.soundPlayer.playTimerEndSound();
                    } else {
                        try { shell.beep(); } catch { }
                    }
                    this.startTimer(!this.state.timer.isBreak);
                    this.stateManager.saveData();
                } else if (lastRem !== rem && this.onTick) {
                    this.onTick();
                }
            }
        }, 1000);
    }

    startTimer(isBreak) {
        const minutes = isBreak ?
            (this.settings.durations.breakMinutes) :
            (this.settings.durations.workMinutes);
        this.startTimerSeconds(minutes * 60, isBreak);
    }

    startTimerSeconds(seconds, isBreak = false) {
        const timer = this.state.timer;
        timer.isBreak = !!isBreak;
        timer.manuallyPaused = false;
        timer.running = timer.idleSince == null;
        timer.remainingSeconds = Math.max(0, Math.floor(seconds));
        timer.initialSeconds = timer.remainingSeconds;
        timer.endTs = timer.running ? Date.now() + timer.remainingSeconds * 1000 : 0;
        this.state.lastEnded = null;
        if (this.onTick) this.onTick();
    }

    stopTimer() {
        this.pauseTimer();
    }

    pauseTimer() {
        this.state.timer.manuallyPaused = true;
        this.freezeTimer();
        this.onTick?.();
    }

    freezeTimer() {
        if (!this.state.timer.running) return;
        this.state.timer.remainingSeconds = Math.max(0, Math.ceil((this.state.timer.endTs - Date.now()) / 1000));
        this.state.timer.running = false;
        this.state.timer.endTs = 0;
    }

    resumeTimer() {
        this.state.timer.manuallyPaused = false;
        if (this.state.timer.running || this.state.timer.idleSince != null) return;
        const next = Math.max(0, this.state.timer.remainingSeconds || 0);
        if (next <= 0) return;
        this.state.timer.endTs = Date.now() + next * 1000;
        this.state.timer.running = true;
        this.state.lastEnded = null;
        if (!this.state.timer.initialSeconds) this.state.timer.initialSeconds = next;
        if (this.onTick) this.onTick();
    }

    extendTimer(secondsDelta) {
        const delta = Math.floor(secondsDelta);
        const wasRunning = this.state.timer.running;
        if (wasRunning) {
            const now = Date.now();
            // Clamp both before and after adjustment so zero never carries a
            // negative balance, including while waiting for the next end tick.
            const remainingMs = Math.max(0, this.state.timer.endTs - now);
            this.state.timer.endTs = now + Math.max(0, remainingMs + delta * 1000);
            this.state.timer.remainingSeconds = this.timeRemainingSeconds();
        } else {
            const next = Math.max(0, (this.state.timer.remainingSeconds || 0) + delta);
            this.state.timer.remainingSeconds = next;
            // If timer had ended (lastEnded set) and user extends, auto-resume.
            // If it's just paused (no lastEnded), stay paused.
            if (next > 0 && this.state.lastEnded
                && !this.state.timer.manuallyPaused && this.state.timer.idleSince == null) {
                this.state.timer.endTs = Date.now() + next * 1000;
                this.state.timer.running = true;
                if (!this.state.timer.initialSeconds) this.state.timer.initialSeconds = next;
                this.state.lastEnded = null;
            } else {
                this.state.timer.endTs = 0;
                this.state.timer.running = false;
            }
        }
        if (this.onTick) this.onTick();
    }


    stop() {
        if (this.tickInterval) {
            clearInterval(this.tickInterval);
            this.tickInterval = null;
        }
        if (this.minuteTrackingInterval) {
            clearTimeout(this.minuteTrackingInterval);
            this.minuteTrackingInterval = null;
        }
    }
}

module.exports = { TimerManager };
