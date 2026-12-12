import type { Dimension, SourceColumn, Transaction } from '../types'

type Mapping = Transaction['definition']['keyMappings'][number]

function words(name: string): string[] {
  return name
    .normalize('NFKC')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/** Edit distance includes adjacent transpositions, such as prodcut/product. */
function distance(left: string, right: string): number {
  const rows: number[][] = Array.from({ length: left.length + 1 }, (_, i) => [i])
  for (let j = 0; j <= right.length; j++) rows[0][j] = j
  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j <= right.length; j++) {
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1),
      )
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1])
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1)
    }
  }
  return rows[left.length][right.length]
}

function similarity(target: string, candidate: string): number {
  if (target === candidate) return 1
  const targetWords = words(target)
  const sourceWords = words(candidate)
  const left = targetWords.join('')
  const right = sourceWords.join('')
  if (!left || !right) return 0
  if (left === right) return 0.99
  // A table-qualified name can end in the complete key name. Bare "id" is ambiguous.
  if (
    left.length >= 4 &&
    sourceWords.length > targetWords.length &&
    sourceWords.slice(-targetWords.length).join('') === left
  )
    return 0.94
  if (Math.min(left.length, right.length) < 5) return 0
  if (JSON.stringify(left.match(/\d+/g)) !== JSON.stringify(right.match(/\d+/g))) return 0
  if (Math.abs(left.length - right.length) / Math.max(left.length, right.length) > 0.14) return 0
  return 1 - distance(left, right) / Math.max(left.length, right.length)
}

/** Fill only unassigned keys, abstaining from ambiguous or competing matches. */
export function suggestTransactionKeys(
  dimension: Dimension,
  columns: SourceColumn[],
  current: Mapping[],
  manuallyChanged: ReadonlySet<string> = new Set(),
): Mapping[] {
  const result = current.map((mapping) => ({ ...mapping }))
  const used = new Set(result.map((mapping) => mapping.sourceColumnId).filter(Boolean))
  const proposals = result
    .filter((mapping) => !mapping.sourceColumnId && !manuallyChanged.has(mapping.grainColumnId))
    .map((mapping) => {
      const name = dimension.definition.grain.columns.find(
        (column) => column.grainColumnId === mapping.grainColumnId,
      )?.name
      const ranked = name
        ? columns
            .map((column) => ({ column, score: similarity(name, column.name) }))
            .sort((a, b) => b.score - a.score)
        : []
      const best = ranked[0]
      const runnerUp = ranked[1]
      return {
        mapping,
        best:
          best &&
          best.score >= 0.86 &&
          (best.score === 1 || !runnerUp || best.score - runnerUp.score >= 0.08)
            ? best
            : undefined,
      }
    })
  // Stronger matches claim their columns before fuzzy suggestions.
  proposals.sort((a, b) => (b.best?.score ?? 0) - (a.best?.score ?? 0))
  for (const proposal of proposals) {
    if (!proposal.best || used.has(proposal.best.column.columnId)) continue
    // Equally strong claims from different keys require the user's decision.
    if (
      proposals.some(
        (other) =>
          other !== proposal &&
          other.best?.column.columnId === proposal.best?.column.columnId &&
          Math.abs(other.best!.score - proposal.best!.score) < 0.08,
      )
    )
      continue
    proposal.mapping.sourceColumnId = proposal.best.column.columnId
    used.add(proposal.mapping.sourceColumnId)
  }
  return result
}
