/** `/memory`: read-only human queries through the DSH command registry. */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { registerMemoryCommand } from '../src/commands.js'
import { normalizeConfig } from '../src/config.js'
import { createTranslator } from '../src/locale.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'wbm-commands-'))
  const home = join(root, 'home')
  const cwd = join(root, 'repo')
  const memoryDir = join(cwd, '.workbuddy', 'memory')
  mkdirSync(join(home, 'memory'), { recursive: true })
  mkdirSync(memoryDir, { recursive: true })
  writeFileSync(join(memoryDir, 'MEMORY.md'), '## 偏好\n- 用简体中文\n- 包含 空格 的词\n\n## 常见 问题\n- 多词小节内容\n', 'utf8')
  writeFileSync(join(home, 'MEMORY.md'), '- 用户级标记 unique-user-marker\n', 'utf8')

  const cfg = normalizeConfig({ workbuddyHome: home, stateDir: join(root, 'state') })
  const t = createTranslator('zh')
  let definition
  const ctx = {
    effect(fn) {
      return fn()
    },
    commands: {
      register(next) {
        definition = next
        return () => {}
      },
    },
  }
  registerMemoryCommand(ctx, { cfg, t, lastAssembly: () => null })
  return { root, cwd, memoryDir, definition, agent: { session: { header: { cwd } } } }
}

const run = (f, rawInput) => f.definition.handler({ rawInput, agent: f.agent })

test('registerMemoryCommand registers /memory as a read-only human command', () => {
  const f = fixture()
  assert.equal(f.definition.name, 'memory')
  assert.match(f.definition.description, /记忆/)
  assert.match(f.definition.input.hint, /status/)
  assert.equal(f.definition.input.attachments, undefined)
})

test('/memory status reports the same brief status as the model tool', async () => {
  const f = fixture()
  const result = await run(f, ' status')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /mode layered|mode mixed/)
  assert.match(result.text, new RegExp(f.memoryDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(result.text, /(writable|not writable)/)
})

test('/memory search is a literal search across all memory, spaces included', async () => {
  const f = fixture()
  const projectHit = await run(f, ' search 用简体中文')
  assert.equal(projectHit.kind, 'success')
  assert.match(projectHit.text, /project\/MEMORY\.md:2/)
  assert.match(projectHit.text, /用简体中文/)

  const spaced = await run(f, ' search 包含 空格')
  assert.equal(spaced.kind, 'success')
  assert.match(spaced.text, /包含 空格 的词/)

  const userHit = await run(f, ' search unique-user-marker')
  assert.equal(userHit.kind, 'success')
  assert.match(userHit.text, /user\/MEMORY\.md:1/)

  const none = await run(f, ' search a-string-that-is-not-there')
  assert.equal(none.kind, 'success')
  assert.match(none.text, /No WorkBuddy memory match/)

  const empty = await run(f, ' search')
  assert.equal(empty.kind, 'error')
  assert.match(empty.text, /\/memory status/)
})

test('/memory read reaches a section whose name contains spaces', async () => {
  const f = fixture()
  const project = await run(f, ' read project-memory 常见 问题')
  assert.equal(project.kind, 'success')
  assert.match(project.text, /## 常见 问题/)
  assert.match(project.text, /多词小节内容/)
  assert.match(project.text, /offsets 0–/)

  const user = await run(f, ' read user-memory')
  assert.equal(user.kind, 'success')
  assert.match(user.text, /unique-user-marker/)

  const missingTarget = await run(f, ' read')
  assert.equal(missingTarget.kind, 'error')
  assert.match(missingTarget.text, /\/memory status/)

  const badTarget = await run(f, ' read not-a-target')
  assert.equal(badTarget.kind, 'error')
  assert.match(badTarget.text, /memory_read:/)
})

test('/memory without a known subcommand shows usage and never writes memory', async () => {
  const f = fixture()
  const projectPath = join(f.memoryDir, 'MEMORY.md')
  const before = readFileSync(projectPath, 'utf8')
  const homeBefore = readFileSync(join(f.root, 'home', 'MEMORY.md'), 'utf8')

  const help = await run(f, '')
  assert.equal(help.kind, 'success')
  assert.match(help.text, /\/memory status/)

  const unknown = await run(f, ' rewrite everything')
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.text, /Unknown \/memory subcommand/)

  await run(f, ' status')
  await run(f, ' search 用简体中文')
  await run(f, ' read project-memory 偏好')
  assert.equal(readFileSync(projectPath, 'utf8'), before)
  assert.equal(readFileSync(join(f.root, 'home', 'MEMORY.md'), 'utf8'), homeBefore)
})
