const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const timerSource = readFileSync(path.join(__dirname, '../electron/modules/timer.js'), 'utf8');

function createTimer({ idleSeconds: initialIdleSeconds = 0 } = {}) {
    let now = 100000;
    let tick;
    let sounds = 0;
    let ends = 0;
    let idleSeconds = initialIdleSeconds;
    let unavailable = false;
    const context = {
        module: { exports: {} },
        require: (name) => {
            assert.equal(name, 'electron');
            return { shell: { beep() { throw new Error('Unexpected fallback beep'); } } };
        },
        Date: { now: () => now },
        setInterval: (callback, delay) => {
            assert.equal(delay, 1000);
            tick = callback;
            return 1;
        },
        clearInterval() {},
    };
    vm.runInNewContext(timerSource, context);
    const manager = new context.module.exports.TimerManager({
        state: { timer: {}, lastEnded: null },
        settings: { durations: { workMinutes: 8, breakMinutes: 3 } },
        saveData() {},
    }, { playTimerEndSound() { sounds++; } });
    manager.onEnd = () => ends++;
    manager.startTicking(() => manager.updateActivity(idleSeconds, unavailable));
    return {
        manager,
        elapse(ms) { now += ms; },
        tick() { tick(); },
        setActivity(seconds, isUnavailable = false) {
            idleSeconds = seconds;
            unavailable = isUnavailable;
        },
        get sounds() { return sounds; },
        get ends() { return ends; },
    };
}

test('quick subtraction clamps at zero and additions start from zero', () => {
    const { manager } = createTimer();
    manager.extendTimer(-300);
    assert.equal(manager.timeRemainingSeconds(), 180);
    manager.extendTimer(-300);
    assert.equal(manager.timeRemainingSeconds(), 0);
    manager.extendTimer(300);
    assert.equal(manager.timeRemainingSeconds(), 300);
    manager.extendTimer(300);
    assert.equal(manager.timeRemainingSeconds(), 600);
});

test('adding during the zero grace period cancels completion without losing time', () => {
    const timer = createTimer();
    timer.manager.extendTimer(-600);
    timer.manager.extendTimer(-300);
    timer.elapse(800);
    assert.equal(timer.sounds, 0);
    assert.equal(timer.manager.state.timer.running, true);
    timer.manager.extendTimer(300);
    assert.equal(timer.manager.timeRemainingSeconds(), 300);
    timer.elapse(200);
    timer.tick();
    assert.equal(timer.sounds, 0);
    assert.equal(timer.ends, 0);
    assert.equal(timer.manager.state.timer.running, true);
    assert.equal(timer.manager.state.lastEnded, null);
});

test('manual zero completes on the next tick and starts a break', () => {
    const timer = createTimer();
    timer.manager.extendTimer(-600);
    assert.equal(timer.sounds, 0);
    assert.equal(timer.ends, 0);
    timer.elapse(1000);
    timer.tick();
    assert.equal(timer.sounds, 1);
    assert.equal(timer.ends, 1);
    assert.equal(timer.manager.state.timer.running, true);
    assert.equal(timer.manager.state.timer.isBreak, true);
    assert.equal(timer.manager.timeRemainingSeconds(), 180);
    timer.elapse(1000);
    timer.tick();
    assert.equal(timer.sounds, 1);
    timer.manager.extendTimer(300);
    assert.equal(timer.manager.timeRemainingSeconds(), 479);
    assert.equal(timer.manager.state.timer.running, true);
    assert.equal(timer.manager.state.lastEnded, null);
});

test('ordinary running adjustments preserve fractional seconds', () => {
    const timer = createTimer();
    timer.elapse(250);
    timer.manager.extendTimer(300);
    assert.equal(timer.manager.state.timer.endTs, 880000);
    assert.equal(timer.manager.timeRemainingSeconds(), 779);
});

test('paused adjustments clamp at zero and stay paused', () => {
    const { manager } = createTimer();
    manager.pauseTimer();
    manager.extendTimer(-600);
    manager.extendTimer(300);
    assert.equal(manager.timeRemainingSeconds(), 300);
    assert.equal(manager.state.timer.running, false);
});

test('subtracting to zero notifies listeners when the timer ends', () => {
    const timer = createTimer();
    let ticks = 0;
    timer.manager.onTick = () => ticks++;
    timer.manager.extendTimer(-600);
    assert.equal(timer.manager.state.timer.remainingSeconds, 0);
    ticks = 0;
    timer.tick();
    assert.equal(timer.ends, 1);
    assert.equal(timer.manager.state.timer.isBreak, true);
    assert.equal(ticks, 1);
});

test('launch starts a Pomodoro and both phases repeat with one alert per transition', () => {
    const timer = createTimer();
    assert.equal(timer.manager.timeRemainingSeconds(), 480);
    timer.elapse(479500);
    timer.tick();
    assert.equal(timer.ends, 0);
    timer.elapse(500);
    timer.tick();
    assert.equal(timer.manager.state.timer.isBreak, true);
    assert.equal(timer.manager.timeRemainingSeconds(), 180);
    timer.elapse(180000);
    timer.tick();
    assert.equal(timer.manager.state.timer.isBreak, false);
    assert.equal(timer.manager.timeRemainingSeconds(), 480);
    assert.equal(timer.ends, 2);
    assert.equal(timer.sounds, 2);
});

test('five minutes away preserves the current phase and its remaining time', () => {
    const timer = createTimer();
    timer.manager.startTimer(true);
    timer.elapse(60000);
    timer.setActivity(60);
    timer.tick();
    assert.equal(timer.manager.state.timer.running, false);
    assert.equal(timer.manager.timeRemainingSeconds(), 120);
    timer.elapse(240000);
    timer.setActivity(0);
    timer.tick();
    assert.equal(timer.manager.state.timer.running, true);
    assert.equal(timer.manager.state.timer.isBreak, true);
    assert.equal(timer.manager.timeRemainingSeconds(), 120);
    assert.equal(timer.sounds, 0);
});

test('more than five minutes away starts a fresh Pomodoro upon return', () => {
    const timer = createTimer();
    timer.manager.startTimer(true);
    timer.elapse(60000);
    timer.setActivity(60);
    timer.tick();
    timer.elapse(241000);
    timer.setActivity(301);
    timer.tick();
    assert.equal(timer.manager.state.timer.running, false);
    timer.setActivity(0);
    timer.tick();
    assert.equal(timer.manager.state.timer.isBreak, false);
    assert.equal(timer.manager.timeRemainingSeconds(), 480);
    assert.equal(timer.sounds, 0);
});

test('a locked or sleeping computer pauses immediately', () => {
    const timer = createTimer();
    timer.elapse(10000);
    timer.setActivity(0, true);
    timer.tick();
    assert.equal(timer.manager.state.timer.running, false);
    timer.elapse(20000);
    timer.setActivity(0);
    timer.tick();
    assert.equal(timer.manager.timeRemainingSeconds(), 470);
});

test('launch while away waits for input and a manual pause survives AFK', () => {
    const timer = createTimer({ idleSeconds: 120 });
    assert.ok(!timer.manager.state.timer.running);
    timer.setActivity(0);
    timer.tick();
    assert.equal(timer.manager.timeRemainingSeconds(), 480);
    timer.manager.pauseTimer();
    timer.elapse(60000);
    timer.setActivity(60);
    timer.tick();
    timer.elapse(241000);
    timer.setActivity(0);
    timer.tick();
    assert.equal(timer.manager.state.timer.running, false);
});

test('a Situate pass sets the timer once and then leaves it editable', () => {
    const timer=createTimer();
    assert.equal(timer.manager.applySituatePass(160000),true);
    assert.equal(timer.manager.timeRemainingSeconds(),60);
    timer.manager.extendTimer(300);
    timer.elapse(1000);
    assert.equal(timer.manager.applySituatePass(160000),false);
    assert.equal(timer.manager.timeRemainingSeconds(),359);
    timer.manager.pauseTimer();
    assert.equal(timer.manager.state.timer.running,false);
    assert.equal(timer.manager.applySituatePass(null),false);
    assert.equal(timer.manager.applySituatePass(400000),true);
    assert.equal(timer.manager.timeRemainingSeconds(),299);
});
