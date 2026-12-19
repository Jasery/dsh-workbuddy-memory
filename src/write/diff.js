/**
 * Presentation-only diff metadata for the two entry-level write tools.
 *
 * A tool card needs the applied change, while the model-facing result renders
 * without this payload. Keeping one small contextual hunk on the store result
 * lets the tool's `presentationMeta` persist it for live and replay rendering.
 */

/**
 * One hunk around the single contiguous change between `before` and `after`,
 * with at most `context` unchanged lines on each side.
 *
 * @param {string} path - the memory file path.
 * @param {string} before - the previous file text.
 * @param {string} after - the file text after the write.
 * @param {number} [context] - unchanged lines kept on each side.
 * @returns {{ path: string, oldText: string|null, newText: string }|null}
 */
export function hunkDiff(path, before, after, context = 3) {
  if (typeof before !== 'string' || typeof after !== 'string' || before === after) return null
  const oldLines = before.split('\n')
  const newLines = after.split('\n')

  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1
  }

  const start = Math.max(0, prefix - context)
  const oldEnd = Math.min(oldLines.length, oldLines.length - suffix + context)
  const newEnd = Math.min(newLines.length, newLines.length - suffix + context)
  const oldText = oldLines.slice(start, oldEnd).join('\n')
  const newText = newLines.slice(start, newEnd).join('\n')
  return { path: String(path), oldText: oldText === '' ? null : oldText, newText }
}
