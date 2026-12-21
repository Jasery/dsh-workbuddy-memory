/** `memory_status`: everything needed to answer "why is my memory not showing up". */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { probeEnvironment } from '../env.js'
import { readTextSafe } from '../fsx.js'
import { resolveCwd } from '../inject.js'
import { isAbnormalState } from '../render.js'

/** Characters in the user memory file; 0 when absent or unreadable. */
function userMemoryChars(probe) {
  if (!probe.user.memoryExists || !probe.user.memoryPath) return 0
  const file = readTextSafe(probe.user.memoryPath, { maxBytes: 4 * 1024 * 1024 })
  return file.ok ? file.text.length : 0
}

/**
 * @param {object} deps
 * @param {object} deps.cfg
 * @param {(key: string, vars?: Record<string, string|number>) => string} deps.t
 * @returns {object} a tool definition.
 */
export function statusTool({ cfg, t, ctx, lastAssembly }) {
  return defineTool({
    name: 'memory_status',
    description:
      'Report concise memory status for this session: path sources, active mode and compatibility, writability, and the latest plugin contribution when assembled. Does not estimate tokens or injected characters. Read-only.',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      presentationMeta: (_args, value) => ({
        status: typeof value?.status === 'string' ? value.status : null,
        mode: typeof value?.mode === 'string' ? value.mode : null,
        writable: value?.writable === true,
        project: typeof value?.paths?.project === 'string' ? value.paths.project : null,
        user: typeof value?.paths?.user === 'string' ? value.paths.user : null,
        warnings: Array.isArray(value?.warnings) ? value.warnings.filter((line) => typeof line === 'string').slice(0, 4) : [],
        compatibility: Array.isArray(value?.compatibility)
          ? value.compatibility.filter((line) => typeof line === 'string').slice(0, 20)
          : [],
      }),
    },
    presentCall: () => ({ card: 'generic', title: 'Check WorkBuddy memory status', kind: 'read' }),
    presentResult: (_args, result) => {
      if (result.isError) return undefined
      const meta = result.meta
      if (!meta || typeof meta !== 'object') return undefined
      const lines = [
        `Status: ${meta.status ?? 'unknown'}`,
        `Mode: ${meta.mode ?? 'unknown'}`,
        `Writable: ${meta.writable === true ? 'yes' : 'no'}`,
        `Project: ${typeof meta.project === 'string' ? meta.project : '(none)'}`,
        `User: ${typeof meta.user === 'string' ? meta.user : '(none)'}`,
      ]
      if (Array.isArray(meta.warnings) && meta.warnings.length > 0) lines.push(`Warnings: ${meta.warnings.join('; ')}`)
      if (Array.isArray(meta.compatibility) && meta.compatibility.length > 0) {
        lines.push(`Compatibility: ${meta.compatibility.join(', ')}`)
      }
      return { card: 'generic', title: 'WorkBuddy memory status', content: [{ type: 'text', text: lines.join('\n') }] }
    },
    isConcurrencySafe: () => true,
    async execute(_args, exec) {
      return runStatus({ cfg, t, ctx, lastAssembly }, exec)
    },
  })
}

/** Shared by the model tool and the `/memory status` human command. */
export function runStatus({ cfg, t, ctx, lastAssembly }, exec) {
  const cwd = resolveCwd({ agent: exec?.agent }, ctx) ?? null
  const probe = probeEnvironment({ cfg, cwd, detail: false })
  const session = exec?.agent?.session
  return describeBrief(probe, cfg, lastAssembly?.(session) ?? null, t)
}

/**
 * Report one line per source whose injected text is not the whole story.
 *
 * Filtering on `legacy:` alone hid the other ways a block can be a subset: an
 * over-budget core and a truncated topic list both leave the model reading a
 * prefix while every field said the source was fine.
 */
export function describeBrief(probe, cfg, lastAssembly, t) {
  const warnings = []
  if (cfg.readOnly) warnings.push(t('status.readOnly'))
  if (!probe.hasAnyMemory) warnings.push(t('noProject'))
  if (
    probe.project.memoryPath
    && !probe.project.memoryExists
    && !cfg.readOnly
    && cfg.write?.enabled !== false
    && cfg.write?.ensureLayout !== false
  ) {
    warnings.push(t('status.projectMissing'))
  }
  if (probe.profile.ambiguous) warnings.push(t('ambiguousProfile'))
  const mode = lastAssembly?.mode ?? cfg.inject.mode
  const compatibility = Object.entries(lastAssembly?.states ?? {})
    .filter(([, state]) => isAbnormalState(state))
    .map(([key, state]) => `${key}:${state}`)
  return {
    ok: probe.hasAnyMemory,
    status: probe.status,
    paths: { source: probe.home.source, project: probe.project.memoryPath, user: probe.user.memoryPath },
    mode,
    compatibility,
    writable: probe.writable,
    lastAssembly,
    warnings: warnings.slice(0, 4),
  }
}

/** Detailed probe retained for the panel. */
export function describe(probe, cfg, t) {
  const warnings = []
  if (cfg.readOnly) warnings.push(t('status.readOnly'))
  if (!probe.hasAnyMemory) warnings.push(t('noProject'))
  if (probe.profile.ambiguous) warnings.push(t('ambiguousProfile'))
  if (probe.project.exists && !probe.project.writable) warnings.push('project memory is not writable')

  // The injected block is truncated at `limits.user`, so a bigger file means
  // content nobody reads. Report both numbers: the size alone does not say
  // whether it is a problem, and the limit alone does not say whether the file
  // has outgrown it.
  const userChars = userMemoryChars(probe)
  const userOverLimit = cfg.inject.user && userChars > cfg.inject.limits.user
  const distillDue = cfg.inject.distillAbove > 0 && userChars > cfg.inject.distillAbove
  if (userOverLimit) {
    warnings.push(
      t('status.userOverLimit', {
        chars: userChars,
        limit: cfg.inject.limits.user,
        above: cfg.inject.distillAbove,
      }),
    )
  }

  return {
    ok: probe.hasAnyMemory,
    status: probe.status,
    readOnly: cfg.readOnly,
    home: probe.home,
    dataFolderName: probe.dataFolderName,
    state: probe.state,
    stores: {
      project: {
        dir: probe.project.dir,
        memory: probe.project.memoryPath,
        exists: probe.project.exists,
        memoryExists: probe.project.memoryExists,
        bytes: probe.project.memoryBytes,
        writable: probe.project.writable,
        dailyFiles: probe.project.dailyFiles.map((file) => file.name),
      },
      user: {
        memory: probe.user.memoryPath,
        exists: probe.user.memoryExists,
        bytes: probe.user.memoryBytes,
        chars: userChars,
        injected: Math.min(userChars, cfg.inject.limits.user),
        overLimit: Boolean(userOverLimit),
        distillDue: Boolean(distillDue),
        profile: probe.user.profilePath,
        profileExists: probe.user.profileExists,
        writable: probe.user.writable,
      },
      profile: {
        path: probe.profile.path,
        source: probe.profile.source,
        ambiguous: probe.profile.ambiguous,
        candidates: probe.profile.candidates ?? [],
      },
    },
    config: {
      inject: cfg.inject,
      write: cfg.write,
      search: cfg.search,
    },
    warnings,
  }
}
