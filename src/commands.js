/**
 * Human `/memory` command: read-only queries without a model round trip.
 *
 * The handler returns direct UI text through DSH's command registry. It never
 * writes: `/memory status`, `/memory search <literal>` (all memory) and
 * `/memory read <target> [section]` reuse the same code as the model tools.
 */

import { runRead } from './tools/read.js'
import { runSearch } from './tools/search.js'
import { runStatus } from './tools/status.js'

const usage = (t) => t('command.memory.usage')

function describeStatus(result) {
  const lines = [
    `${result.status ?? 'unknown'} · mode ${result.mode ?? 'unknown'} · ${result.writable ? 'writable' : 'not writable'}`,
    `project: ${result.paths?.project ?? '(none)'}`,
    `user: ${result.paths?.user ?? '(none)'}`,
  ]
  if (Array.isArray(result.warnings) && result.warnings.length > 0) lines.push(`warnings: ${result.warnings.join(' | ')}`)
  if (Array.isArray(result.compatibility) && result.compatibility.length > 0) {
    lines.push(`compatibility: ${result.compatibility.join(', ')}`)
  }
  return lines.join('\n')
}

function describeSearch(query, result) {
  if (!result.ok) return { kind: 'error', text: `memory_search: ${result.code}` }
  if (result.hits.length === 0) {
    return { kind: 'success', text: result.hint ?? `No WorkBuddy memory match for "${query}".` }
  }
  const lines = [`${result.hits.length} match(es) for "${query}":`]
  for (const hit of result.hits) {
    const section = hit.section ? ` [${hit.section}]` : ''
    lines.push(`${hit.file}:${hit.line}${section}  ${hit.text}`)
  }
  if (result.hint) lines.push(result.hint)
  return { kind: 'success', text: lines.join('\n') }
}

function describeRead(result) {
  if (!result.ok) return { kind: 'error', text: `memory_read: ${result.code}` }
  const section = result.section ? ` · ${result.section}` : ''
  const truncated = result.truncated ? ' (truncated)' : ''
  const header = `${result.path} — offsets ${result.offset}–${result.nextOffset}${section}${truncated}`
  return { kind: 'success', text: result.content ? `${header}\n\n${result.content}` : header }
}

/**
 * Register the `/memory` command on a context that carries `commands`.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} deps
 * @param {object} deps.cfg
 * @param {(key: string, vars?: Record<string, string|number>) => string} deps.t
 * @param {(session: object) => object|null} [deps.lastAssembly]
 */
export function registerMemoryCommand(ctx, { cfg, t, lastAssembly }) {
  const handler = (invocation) => {
    try {
      const raw = String(invocation?.rawInput ?? '').trim()
      const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(raw)
      if (!match) return { kind: 'success', text: usage(t) }
      const sub = match[1].toLowerCase()
      const rest = (match[2] ?? '').trim()
      const exec = { agent: invocation?.agent }

      if (sub === 'status') {
        return { kind: 'success', text: describeStatus(runStatus({ cfg, t, ctx, lastAssembly }, exec)) }
      }

      if (sub === 'search') {
        if (!rest) return { kind: 'error', text: usage(t) }
        return describeSearch(rest, runSearch({ cfg, ctx }, { query: rest, scope: 'all' }, exec))
      }

      if (sub === 'read') {
        if (!rest) return { kind: 'error', text: usage(t) }
        const [target, ...sectionParts] = rest.split(/\s+/)
        const section = sectionParts.join(' ').trim()
        return describeRead(runRead({ cfg, t, ctx }, { target, ...(section ? { section } : {}) }, exec))
      }

      return { kind: 'error', text: `Unknown /memory subcommand.\n${usage(t)}` }
    } catch (error) {
      return { kind: 'error', text: `memory command failed: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  ctx.effect(
    () =>
      ctx.commands.register({
        name: 'memory',
        description: t('command.memory.description'),
        input: { hint: t('command.memory.hint') },
        handler,
      }),
    'workbuddy-memory: /memory command',
  )
}
