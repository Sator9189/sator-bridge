# Changelog

## 1.0.0 (2026-12-29)

### MCP bridge and CLI

- Local 3-way delegation between **Claude Code**, **Codex** and **Antigravity** over their official CLIs (`claude -p`, `codex exec`, `agy -p`), with zero npm dependencies on Node.js 22+.
- Stdio MCP server supporting both protocol generations (`2026-07-28` with `server/discover` and `2024-11-05`..`2025-11-25` with `initialize`), exposing `delegate_read`, `delegate_write`, `check_task`, `list_tasks`, `undo_task` and `cancel_task`.
- Detached background worker per task: long tasks survive when the calling chat closes, can be inspected or collected from any chat, and stop cleanly with their entire process tree on timeout or `cancel_task`.
- Interactive follow-up: every completed run records the CLI session ID and provides a ready `continue in CLI` command (`claude --resume`, `codex resume`, `agy --resume`) in both the tool output and the dashboard inspector.
- CLI commands: `doctor` (with `--live`), `setup` and `uninstall` (with config backups, `--dry-run` and `--only`), `run`, `check`, `list`, `cancel`, `diff`, `undo`, `dashboard` and `app`.
- Shared agent skill (`skill/SKILL.md`) installed automatically during `setup`.

### Safety and undo

- Read-only delegation (`delegate_read`) by default; `delegate_write` requires an explicit tool call and refuses prompts longer than 1,500 characters unless `plan_approved: true` is set after user approval.
- Three independent loop guards: child CLIs run without the bridge enabled, an environment depth marker blocks nested calls, and ancestor PID inspection catches subshells that strip environment variables.
- One writer per project root (`realpath` lock), with optional isolated `git worktree` execution for Claude Code and Codex (`use_worktree: true`).
- Paid API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`) are stripped from child environments by default so runs use existing CLI subscriptions unless explicitly enabled in `config.json`.
- Secret protection: OS-level sandbox rules hide secret files across the home folder for Codex (verified by a preflight probe before every run); tool-level deny rules cover Claude Code and Antigravity; known token formats are redacted before records hit disk (`0700` / `0600`).
- Task-scoped undo (`src/undo.mjs`): snapshots working tree files into `~/.sator-bridge/undo/` before a write task without touching the project's `.git` objects or index, shows the task's exact diff, and reverts (or reapplies) its edits while refusing to overwrite files modified afterwards.

### Live dashboard and macOS app

- Offline local dashboard (`dashboard/`, `file://` with `<script>` data wrappers, strict CSP `default-src 'none'`, English and Russian UI): live agent arch, active steps in plain words, token breakdown (fresh vs cached), 7-day chart, project/agent/status filters, task diff viewer, Undo, Stop and Continue in CLI buttons.
- Native macOS app (`macapp/main.swift`, `macapp/notch.swift`) compiled locally with `swiftc` during `setup` (or via `sator-bridge app`): camera-notch status panel, menu bar icon with popover card, optional screen-edge tab, completion notifications and launch-at-login toggle.
