/** `memory_append` and `memory_edit`: the two entry-level writes the model gets. */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { probeEnvironment } from '../env.js'
import { resolveCwd } from '../inject.js'
import { TARGETS } from '../write/store.js'

/** Render the write value for the model without the presentation-only diff. */
function renderWriteResult(_args, value) {
  const visible = value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'diff'))
    : value
  return [{ type: 'text', text: JSON.stringify(visible, null, 2) }]
}

/** Keep only a well-formed applied diff from replayed or older metadata. */
function diffsFromMeta(meta) {
  if (!meta || typeof meta !== 'object' || !Array.isArray(meta.diffs)) return undefined
  const diffs = []
  for (const diff of meta.diffs) {
    if (!diff || typeof diff.path !== 'string' || typeof diff.newText !== 'string') return undefined
    if (diff.oldText !== null && typeof diff.oldText !== 'string') return undefined
    diffs.push({ path: diff.path, oldText: diff.oldText, newText: diff.newText })
  }
  return diffs.length > 0 ? diffs : undefined
}

function presentWriteResult(args, result) {
  if (result.isError) return undefined
  const diffs = diffsFromMeta(result.meta)
  if (!diffs) return undefined
  const verb = args.match === undefined ? 'Append to' : args.mode === 'remove' ? 'Remove from' : 'Edit'
  return { card: 'diff', title: `${verb} WorkBuddy memory`, diffs }
}

/**
 * @param {object} deps
 * @param {object} deps.cfg
 * @param {object} deps.store
 */
export function appendTool({ cfg, store, ctx }) {
  return defineTool({
    name: 'memory_append',
    description:
      'Append one entry to WorkBuddy memory: a section of MEMORY.md, or a bullet in today\'s daily note. On a daily note, passing `section` creates that `##` heading when missing and appends under it (the file is rewritten with a backup); without `section` the bullet is appended at the end of the file, which lands in the last section if the note already has one. Use target project-memory for facts about this project/repo; if the project has no MEMORY.md yet, the first append creates the directory and file (when write.ensureLayout is on) — do not fall back to user-memory just because project memory is missing. Use user-memory only for cross-project preferences and general environment/tool pitfalls. Returns the new revision; pass it back as expectedRevision on the next write.',
    parameters: {
      target: {
        type: 'string',
        required: true,
        description: `${TARGETS.join(' | ')} — project-memory: this project/repo (created automatically on first append; default for project-specific facts) | project-daily: this project's daily process/trial log | user-memory: cross-project preferences and general pitfalls, never a fallback for a missing project memory`,
      },
      text: { type: 'string', required: true, description: 'entry text, without the leading "- "' },
      section: {
        type: 'string',
        description:
          'section heading to append under; created if missing. Name a new topic section by when to read it (e.g. "Git push times out -> use the local proxy"), not just the noun: the heading is the only thing the injected topic directory shows. For a daily note, omitting it appends a bare bullet at the end of the file',
      },
      date: { type: 'string', description: 'YYYY-MM-DD, only for project-daily' },
      expectedRevision: { type: 'string', description: 'revision from memory_read; the write is refused when it no longer matches' },
      operationId: { type: 'string', description: 'idempotency key; replaying the same value does not write twice' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: renderWriteResult,
      presentationMeta: (_args, value) => (value?.ok === true && value.diff ? { diffs: [value.diff] } : null),
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Append to WorkBuddy memory',
      kind: 'edit',
      rawInput: { target: args.target, section: args.section ?? null, date: args.date ?? null },
    }),
    presentResult: presentWriteResult,
    async execute(args, exec) {
      const probe = probeEnvironment({ cfg, cwd: resolveCwd({ agent: exec?.agent }, ctx) ?? null, detail: false })
      return store.append(
        {
          target: String(args.target ?? ''),
          section: args.section ? String(args.section) : undefined,
          text: String(args.text ?? ''),
          date: args.date ? String(args.date) : undefined,
          expectedRevision: args.expectedRevision ? String(args.expectedRevision) : undefined,
          operationId: args.operationId ? String(args.operationId) : undefined,
        },
        probe,
      )
    },
  })
}

/** `memory_edit`: replace or remove one entry. */
export function editTool({ cfg, store, ctx }) {
  return defineTool({
    name: 'memory_edit',
    description:
      'Replace or remove one existing bullet entry in a WorkBuddy MEMORY.md, matched by literal text inside the given section. Only bullet lines are addressable: prose and sub-headings are refused with not_an_entry, and an ambiguous match is refused rather than guessed. The "- " marker and indentation are preserved, so replacement takes the entry text, not a whole line. A daily note can be edited the same way; pass its date. Target project-memory for entries about this project/repo and user-memory only for cross-project preferences and general pitfalls.',
    parameters: {
      target: {
        type: 'string',
        required: true,
        description: 'project-memory (this project/repo; default for project-specific facts) | user-memory (cross-project preferences and general pitfalls; not a fallback for missing project memory) | project-daily (this project\'s daily log; pass date)',
      },
      date: { type: 'string', description: 'YYYY-MM-DD, only for project-daily; defaults to today' },
      section: { type: 'string', required: true, description: 'section heading that contains the entry' },
      match: { type: 'string', required: true, description: 'literal text identifying exactly one bullet entry in that section' },
      replacement: { type: 'string', description: 'new entry text for mode=replace; the leading "- " is optional and never needed. Required (non-empty) when replacing.' },
      mode: { type: 'string', description: 'replace (default) | remove' },
      expectedRevision: { type: 'string', description: 'revision from memory_read' },
      operationId: { type: 'string', description: 'idempotency key' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: renderWriteResult,
      presentationMeta: (_args, value) => (value?.ok === true && value.diff ? { diffs: [value.diff] } : null),
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Edit WorkBuddy memory',
      kind: 'edit',
      rawInput: { target: args.target, section: args.section, mode: args.mode ?? 'replace', date: args.date ?? null },
    }),
    presentResult: presentWriteResult,
    async execute(args, exec) {
      const probe = probeEnvironment({ cfg, cwd: resolveCwd({ agent: exec?.agent }, ctx) ?? null, detail: false })
      return store.edit(
        {
          target: String(args.target ?? ''),
          date: args.date ? String(args.date) : undefined,
          section: String(args.section ?? ''),
          match: String(args.match ?? ''),
          replacement: args.replacement === undefined ? undefined : String(args.replacement),
          mode: args.mode === 'remove' ? 'remove' : 'replace',
          expectedRevision: args.expectedRevision ? String(args.expectedRevision) : undefined,
          operationId: args.operationId ? String(args.operationId) : undefined,
        },
        probe,
      )
    },
  })
}
