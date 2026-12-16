const { app, globalShortcut, powerMonitor } = require('electron');

const { StateManager } = require('./modules/state');
const { TimerManager } = require('./modules/timer');
const { WindowManager } = require('./modules/window');
const { TrayManager } = require('./modules/tray');
const { SoundPlayer } = require('./modules/sound');
const { setupIpcHandlers } = require('./modules/ipc-handlers');
const { SituateReader } = require('./modules/situate');
const situateReader = new SituateReader();
const { ShortcutManager } = require('./modules/shortcuts');
const launchAgent = require('./modules/launch-agent');

const isDev = !app.isPackaged;

// One copy only: opening Cactus again shows the running copy's window.
if (!app.requestSingleInstanceLock()) {
    app.exit(0);
    return;
}
// With the LaunchAgent installed, only launchd's copy runs, so it gets restarted if it exits.
if (!isDev && !launchAgent.isSupervised() && launchAgent.isInstalled()) {
    app.releaseSingleInstanceLock();
    launchAgent.handOffToAgent();
    app.exit(0);
    return;
}
const DEV_PORT = process.env.VITE_DEV_PORT || '5173';

// Initialize managers
const stateManager = new StateManager();
const windowManager = new WindowManager(isDev, DEV_PORT);
const soundPlayer = new SoundPlayer(windowManager, stateManager);
const timerManager = new TimerManager(stateManager, soundPlayer);
const trayManager = new TrayManager(timerManager, windowManager);

app.whenReady().then(() => {
    // Hide dock icon on macOS
    if (process.platform === 'darwin') {
        try {
            app.dock.hide();
        } catch (e) {
            console.error('Failed to hide dock icon:', e);
        }
    }

    // Load data and start auto-save
    stateManager.loadData();
    stateManager.startAutoSave();

    // Create window and tray
    windowManager.createWindow();
    const tray = trayManager.createTray();
    windowManager.setTray(tray);
    app.on('second-instance', () => windowManager.showWindowNearTray());

    // launchd starts this copy at login, so a login item would only open a duplicate.
    if (launchAgent.isSupervised() && app.getLoginItemSettings().openAtLogin) {
        app.setLoginItemSettings({ openAtLogin: false });
    }

    const startWorkIfNeeded = () => {
        // Preserve work sessions with time left, including paused sessions.
        if (!timerManager.state.timer.isBreak && timerManager.timeRemainingSeconds() > 0) {
            return;
        }
        timerManager.startTimer(false);
    };
    tray.on('right-click', startWorkIfNeeded);

    const shortcutManager = new ShortcutManager(globalShortcut, {
        subtractMinute: () => timerManager.extendTimer(-60),
        addMinute: () => timerManager.extendTimer(60),
        subtractFiveMinutes: () => timerManager.extendTimer(-300),
        addFiveMinutes: () => timerManager.extendTimer(300),
        startPomodoro: startWorkIfNeeded,
        toggleWindow: () => windowManager.toggleWindow(),
    });
    shortcutManager.load(stateManager.settings.shortcuts);
    setupIpcHandlers(stateManager, timerManager, windowManager, trayManager, shortcutManager);

    let suspended = false;
    let locked = powerMonitor.getSystemIdleState(60) === 'locked';
    const checkActivity = () => {
        timerManager.updateActivity(powerMonitor.getSystemIdleTime(), suspended || locked);
    };
    powerMonitor.on('suspend', () => {
        suspended = true;
        checkActivity();
    });
    powerMonitor.on('resume', () => {
        suspended = false;
        checkActivity();
    });
    powerMonitor.on('lock-screen', () => {
        locked = true;
        checkActivity();
    });
    powerMonitor.on('unlock-screen', () => {
        locked = false;
        checkActivity();
    });
    timerManager.startTicking(checkActivity);
    timerManager.startMinuteTracking();

    situateReader.start(
        until => timerManager.applySituatePass(until),
        () => timerManager.startTimerSeconds(5 * 60),
    );
});

app.on('window-all-closed', (e) => {
    // Prevent full quit on macOS
    if (process.platform === 'darwin') {
        e.preventDefault();
    }
});

// launchd stops the app with SIGTERM; quit normally so state is saved.
process.on('SIGTERM', () => app.quit());

app.on('before-quit', () => {
    globalShortcut.unregisterAll();
    stateManager.stopAutoSave();
    timerManager.stop();
    situateReader.stop();
    stateManager.saveData();
});
