# SATOR BRIDGE

English · [Русский](README.ru.md)

Local MCP bridge that lets **Claude Code**, **Codex** and **Antigravity** ask each other for code reviews, second opinions and small, undoable edits on your machine, using your existing CLI logins and zero npm dependencies.

On macOS it builds a native menu bar and camera-notch monitor (`SATOR BRIDGE.app`) so you can see which agent is working, what step it is on, how many fresh vs cached tokens were spent, inspect the exact diff of a task, revert its edits in one click, or copy a command to continue that session interactively in your terminal.

![SATOR BRIDGE main window and task inspector](docs/window.png)

## When it fits (and when a direct chat is better)

Each delegated task invokes the target agent's non-interactive CLI (`claude -p`, `codex exec`, `agy -p`) in a detached background worker. No new GUI chat window pops up during the run, and each call starts fresh from the prompt and the project files on disk.

- **Good fit:** second opinions without leaving your current chat, targeted security or SQL migration checks, plan critiques, small isolated fixes with one-click undo, and long background reviews that keep running even if you close the chat that started them.
- **Better in a direct chat:** large multi-step features where you want several back-and-forth turns with shared conversational memory. When a one-off bridge check turns into a deeper discussion, every finished task gives you a ready `claude --resume`, `codex resume` or `agy --resume` command to pick up that exact session interactively in the terminal.

<p align="center">
  <img src="docs/notch.png" alt="Camera notch live panel" width="49%" />
  <img src="docs/card.png" alt="Menu bar popover card" width="42%" />
</p>

## Requirements

- **Node.js 22+** (uses built-in modules only, `dependencies: {}`).
- At least two of the official CLIs installed and signed in:
  - **Claude Code** (`claude`, verified with `claude auth status`)
  - **Codex CLI** (`codex`, verified with `codex login status`)
  - **Antigravity CLI** (`agy`)
- **macOS 12+** with Xcode Command Line Tools (`xcode-select --install`) for the native menu bar and notch app. On Linux (or macOS without Swift), `sator-bridge dashboard` opens the same offline dashboard in your browser.

## Quick start

```bash
git clone https://github.com/Sator9189/sator-bridge.git
cd sator-bridge

# 1. Check installed CLIs, logins and secret protection
node bin/sator-bridge.mjs doctor

# 2. Connect MCP settings + shared skill to your installed agents (creates backups first)
node bin/sator-bridge.mjs setup
```

Optional: run `npm link` inside the folder if you want the `sator-bridge` command in your `PATH`.

Restart any open agent chats once after `setup`, then ask naturally in any of the three tools:

- *"Ask Codex to review `migrations/0042_ledger.sql` for lock contention."*
- *"Let Claude check `src/exec/spill.rs` for cancellation bugs."*
- *"Ask Antigravity to audit keyboard focus in `PaymentSheet.tsx`."*

## MCP tools exposed to agents

| Tool | Purpose |
|---|---|
| `delegate_read` | Default read-only delegation: analysis, code review, bug hunting, architecture plans. |
| `delegate_write` | File-changing delegation. Refuses prompts over 1,500 chars unless `plan_approved: true` is set after the user approves a short plan. Supports `use_worktree: true` for Claude Code and Codex. |
| `check_task` | Waits up to 45 s per call for a running `job_id`, returning live plain-language step status or the final answer. |
| `list_tasks` | Lists active and recent tasks for the current project (`cwd`). |
| `undo_task` | Reverts (or reapplies with `redo: true`) only the file edits made by a finished `delegate_write` task. Refuses if any affected file was modified afterwards. |
| `cancel_task` | Stops a running worker and its entire child process tree (`SIGSTOP` -> tree walk -> `SIGTERM` -> `SIGKILL`). |

## CLI commands

```bash
sator-bridge doctor [--live] [--json]               # verify CLIs, MCP entries and sandbox rules
sator-bridge setup [--dry-run] [--only claude,codex]
sator-bridge uninstall [--dry-run] [--only <agents>]

sator-bridge dashboard                              # open the local HTML dashboard in a browser
sator-bridge app [--dir ~/Applications] [--lang en|ru]

sator-bridge run --target codex --prompt "..." [--mode read|write] [--cwd .] [--worktree]
sator-bridge check <job_id> [--wait 30] [--json]
sator-bridge list [--limit 20] [--status running] [--target claude]
sator-bridge diff <job_id>                          # show only the diff produced by this task
sator-bridge undo <job_id> [--redo]                 # revert or reapply the task's changes
sator-bridge cancel <job_id> [--reason "..."]
```

## Safety model and its boundaries

1. **Read-only by default.** Agents are instructed via `SKILL.md` and tool annotations to use `delegate_read` unless the user explicitly asks another agent to edit files. Large write prompts require an approved plan first.
2. **Three loop guards.** Child CLIs are started with `sator-bridge` disabled in their MCP flags, carry `SATOR_BRIDGE_DEPTH=1` in the environment, and are checked against ancestor worker PIDs so nested `A -> B -> C` chains are blocked even if a wrapper strips environment variables.
3. **Single writer per repository & clean undo.** A `realpath` lock prevents two `write` tasks from editing the same project tree at once (parallel edits can use `use_worktree: true`). Before a direct write task in a Git repo, `sator-bridge` snapshots working files into `~/.sator-bridge/undo/<job_id>` using a private Git index and object directory, leaving your repository's `.git` history and index untouched.

![Task inspector with per-task diff, Take back and Continue in CLI](docs/inspector.png)
4. **Subscription-first environment.** `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` and `GOOGLE_API_KEY` are stripped from child CLI environments by default so delegated runs do not silently bill an API key left in your shell profile (configurable per target via `allowApiKey` in `~/.sator-bridge/config.json`).
5. **Secret file hiding differs by agent:**
   - **Codex:** enforced by the OS sandbox profile across your home folder and workspace roots (`**/.env*`, `*.pem`, `*.key`, SSH/AWS/cloud credentials, agent auth configs). Before every Codex task, `preflight` tests the sandbox on throwaway probe files and aborts if a probe key is readable.
   - **Claude Code:** enforced via `--settings` permission `deny` masks (`Read(//**/.env*)`, `.git/config`, credential directories). In `read` mode only `Read,Grep,Glob` tools are enabled; in `write` mode shell commands are available, so tool-level rules are weaker than an OS sandbox.
   - **Antigravity:** `agy` does not support path globs or an OS sandbox. The bridge scans the project folder for secret filenames and passes explicit `read_file(...)` deny rules for found files and known home credential paths, then checks `git status` after read-only runs. Also note: because background runs have no interactive window to confirm terminal commands, `agy -p` refuses unapproved shell commands; delegate test-running tasks to Codex or Claude Code.
6. **Local-only storage.** Records live in `~/.sator-bridge/` with `0700`/`0600` permissions, automatic token pattern redaction and rotation (500 runs by default). Neither the MCP server nor the macOS app makes network connections of its own.

## Compliance and provider terms

`sator-bridge` is a local process launcher and telemetry viewer. It invokes only the unmodified official CLIs (`claude`, `codex`, `agy`) already installed and authenticated by you on your own workstation:

- It **does not** extract, read, store or refresh OAuth tokens, session cookies or private credentials.
- It **does not** expose an HTTP API, wrap models as a proxy server, share accounts across users or bypass rate/plan limits (every delegated call consumes your normal plan quota).

Provider terms for automated or non-interactive CLI usage evolve over time. Review the current terms for your subscriptions before use: [Anthropic Claude Code Legal & Compliance](https://code.claude.com/docs/en/legal-and-compliance), [OpenAI Terms of Use](https://openai.com/policies/terms-of-use/) & [Codex CLI docs](https://github.com/openai/codex), and [Google Antigravity Terms](https://antigravity.google/terms). You can disable any target at any time with `"enabled": false` in `~/.sator-bridge/config.json`.

## Author and license

Created by **SATOR** ([@Sator9189](https://github.com/Sator9189)). Companion local tool: [SATOR Gate](https://github.com/Sator9189/sator-gate).

Released under the [MIT License](LICENSE). Copyright (c) 2026 SATOR.
