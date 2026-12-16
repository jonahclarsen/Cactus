// Optional per-user LaunchAgent (installed by scripts/install-launch-agent.sh)
// that keeps the macOS app running and restarts it whenever it exits.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LABEL = 'com.haligonian.cactus';
const PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const DOMAIN = `gui/${process.getuid ? process.getuid() : 0}`;

function isSupervised() {
    return process.platform === 'darwin' && process.env.CACTUS_LAUNCH_AGENT === '1';
}

function isInstalled() {
    return process.platform === 'darwin' && fs.existsSync(PLIST);
}

// Ask launchd to start the supervised copy once this process has exited.
function handOffToAgent() {
    const child = spawn('/bin/sh', ['-c',
        `sleep 1; launchctl bootstrap ${DOMAIN} "$1" 2>/dev/null; launchctl kickstart ${DOMAIN}/${LABEL}`,
        'sh', PLIST,
    ], { detached: true, stdio: 'ignore' });
    child.unref();
}

// Unload the agent so launchd stops restarting the app. launchd then sends
// SIGTERM to this process. It loads again at the next login or app launch.
function stopAgent() {
    execFile('launchctl', ['bootout', `${DOMAIN}/${LABEL}`], () => {});
}

module.exports = { isSupervised, isInstalled, handOffToAgent, stopAgent };
