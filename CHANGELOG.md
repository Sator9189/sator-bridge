# Changelog

## Unreleased

- Repository scaffold.
- Recorded sanitized CLI output fixtures for Claude Code, Codex and Antigravity.
- Added configuration loading and CLI discovery.
- Added the run store: atomic records, dashboard state, totals, rotation and cross-process locks.
- Added adapters for Claude Code, Codex and Antigravity with common telemetry and error diagnosis.
- Added background workers: tasks survive the chat that started them, can be cancelled from anywhere and stop on a timeout.
- Added safety rules: loop protection, one writer per project, clean environment, masked secrets, checked secret protection for Codex.
- Added the commands `run`, `check`, `list` and `cancel`.
- Added the MCP server with the tools `delegate_read`, `delegate_write`, `check_task`, `list_tasks` and `cancel_task`, for both generations of the protocol.
- Fixed: a task could be reported as failed while its agent kept working, when the bridge failed to note the PID of the worker.
- Fixed: an agent kept running without supervision when its worker was killed right after the start. An agent now starts only after its PID is stored.
- Fixed: the unmasked prompt could stay on disk after an early death of the worker.
- Fixed: `--caller agy` slipped past the check for self calls; git variables of a surrounding hook could point the bridge at another repository.
- Claude Code and Antigravity now get rules against reading secret files too, not only Codex.
- Added `doctor`: versions, logins, connection and secret protection of every agent, with `--live` for a real short request.
- Added `setup` and `uninstall`: connect the bridge to all three agents and remove it again, with backups, `--dry-run` and `--only`.
- Added the shared skill `skill/SKILL.md`.
- Added the live dashboard: agents and the traffic between them, usage by agent and day, task list with filters and full records. `dashboard` opens it in the browser, `app` builds it as a Mac app. No server, no network.
- Redesigned the dashboard as SATOR BRIDGE: the agents stand on an arch, tasks fly along it. The Mac app now lives in the menu bar with a card of the latest numbers, has an optional tab at the edge of the screen, messages about finished tasks and a start at login. The number of runs per direction and the filter by mode are gone.
- Fixed after an audit: `uninstall` no longer drops sections of other projects from the Codex settings when their names hold brackets, a failed task shows its reason before the unfinished text, parallel tasks in worktrees know their own copy, `uninstall --only` cleans up the skill, `doctor --live` leaves the history alone, and the card of the Mac app closes on a click in its window.
- Agents can no longer be sent to write into start-up, settings and skill folders, and Antigravity does not see secret files in the root of a project or behind links.
- Fixed: Codex could read key files outside the folder where the task started: in the root of the repository, in the original project of a worktree and in other projects. They are now hidden in the whole home folder. The logins and settings of the agents are closed as well, and so is a bridge folder moved with `SATOR_BRIDGE_HOME`.
- `list_tasks` needs the project folder and shows only its tasks, so an agent does not come across other projects.
- The Mac app can stop a running task (the second click confirms) and show its files in Finder. Tasks that change files carry a label, an arrow points at the agent at work, the chart names its colours, the arch is lower and a failure is told once, now in plain English too.
