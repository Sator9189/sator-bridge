// Registry of the supported CLIs.
import * as claude from './claude.mjs';
import * as codex from './codex.mjs';
import * as antigravity from './agy.mjs';

export const ADAPTERS = Object.freeze({ claude, codex, antigravity });

/** Tells the agent that it works on one delegated task and not on whatever it finds in the project. */
export function withPreamble(prompt, { mode, useWorktree = false }) {
  const rules = [
    'You were called by another agent for one single task. Do only this task.',
    'Do not continue unfinished work of the project, even if its notes or start-up hooks suggest it.',
    mode === 'write'
      ? `You may change files, but only inside the current ${useWorktree ? 'git worktree' : 'project folder'}. Do not commit or push unless the task asks for it.`
      : 'You have read-only access: do not try to change anything.',
    'If something is refused, do not look for a way around it, report it.',
    'Return the complete result as text, in the language of the task.',
  ];
  return `${rules.join(' ')}\n\nTask:\n${prompt}`;
}
