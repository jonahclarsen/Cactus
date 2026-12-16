After every change, commit and push it. But watch out for changes that have been being worked on in parallel; keep the commit clean and separate.

This is a public repo, so make sure to not commit and push any secrets.

The user runs `~/Applications/Cactus.app`, kept open by a LaunchAgent. After every change, run `heavy ./scripts/install-launch-agent.sh`: it rebuilds, installs, removes the built copies from `release/` so only one Cactus.app exists, and relaunches. Never leave a Cactus.app in `release/` or `/Applications`. 