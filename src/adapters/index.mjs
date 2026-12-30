// Registry of the supported CLIs.
import * as claude from './claude.mjs';
import * as codex from './codex.mjs';
import * as antigravity from './agy.mjs';

export const ADAPTERS = Object.freeze({ claude, codex, antigravity });

/** Tells the agent that it works on one delegated task and not on whatever it finds in the project. */
export function withPreamble(prompt, { mode, target, useWorktree = false }) {
  const rules = [
    'You were called by another agent for one single task. Do only this task.',
    'Do not continue unfinished work of the project, even if its notes or start-up hooks suggest it.',
    mode === 'write'
      ? `You may change files, but only inside the current ${useWorktree ? 'git worktree' : 'project folder'}. Do not commit or push unless the task asks for it.`
      : 'You have read-only access: do not try to change anything.',
    ...(target === 'antigravity' && mode === 'write'
      ? ['Nobody can confirm terminal commands here: one that is not allowed in advance is refused, and that can end the task. Read and edit with your file tools, and list the commands that still have to be run in your answer.']
      : []),
    'The user follows your work live: before each larger stage write one short plain sentence, in the language of the task, about what you are going to do.',
    'If something is refused, do not look for a way around it, report it.',
    'Return the complete result as text, in the language of the task.',
  ];
  return `${rules.join(' ')}\n\nTask:\n${prompt}`;
}
