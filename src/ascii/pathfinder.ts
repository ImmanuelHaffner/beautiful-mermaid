// ============================================================================
// ASCII renderer — A* pathfinding for edge routing
//
// Ported from AlexanderGrooff/mermaid-ascii cmd/arrow.go.
// Uses A* search with a corner-penalizing heuristic to find clean
// paths between nodes on the grid. Prefers straight lines over zigzags.
// ============================================================================

import type { GridCoord, AsciiNode } from './types.ts'
import { gridKey, gridCoordEquals } from './types.ts'

// ============================================================================
// Priority queue (min-heap) for A* open set
// ============================================================================

interface PQItem {
  coord: GridCoord
  /** The move that entered `coord`, an index into MOVE_DIRS, or -1 for none. */
  heading: number
  priority: number
}

/**
 * Simple min-heap priority queue.
 * For the grid sizes we handle (~100s of cells), this is more than fast enough.
 */
class MinHeap {
  private items: PQItem[] = []

  get length(): number {
    return this.items.length
  }

  push(item: PQItem): void {
    this.items.push(item)
    this.bubbleUp(this.items.length - 1)
  }

  pop(): PQItem | undefined {
    if (this.items.length === 0) return undefined
    const top = this.items[0]!
    const last = this.items.pop()!
    if (this.items.length > 0) {
      this.items[0] = last
      this.sinkDown(0)
    }
    return top
  }

  private bubbleUp(i: number): void {
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (this.items[i]!.priority < this.items[parent]!.priority) {
        ;[this.items[i], this.items[parent]] = [this.items[parent]!, this.items[i]!]
        i = parent
      } else {
        break
      }
    }
  }

  private sinkDown(i: number): void {
    const n = this.items.length
    while (true) {
      let smallest = i
      const left = 2 * i + 1
      const right = 2 * i + 2
      if (left < n && this.items[left]!.priority < this.items[smallest]!.priority) {
        smallest = left
      }
      if (right < n && this.items[right]!.priority < this.items[smallest]!.priority) {
        smallest = right
      }
      if (smallest !== i) {
        ;[this.items[i], this.items[smallest]] = [this.items[smallest]!, this.items[i]!]
        i = smallest
      } else {
        break
      }
    }
  }
}

// ============================================================================
// A* heuristic
// ============================================================================

/** Cost of a bend, a step that leaves a cell in another direction than it entered. */
export const BEND_COST = 1

/**
 * A lower bound on the cost from `a`, heading in `heading` (or nowhere yet),
 * to `b`: the Manhattan distance, plus a bend for each turn any path must take.
 * A target in neither the row nor the column of `a` needs one turn; so does one
 * straight ahead on the other axis; one behind, or off-axis with the heading
 * pointing away on both axes, needs two. The bound never overestimates, and
 * drops by at most a step's cost per step, so A* returns a cheapest path.
 */
export function heuristic(a: GridCoord, b: GridCoord, heading?: GridCoord): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const distance = Math.abs(dx) + Math.abs(dy)
  if (distance === 0) return 0
  let turns: number
  if (!heading) {
    turns = dx !== 0 && dy !== 0 ? 1 : 0
  } else {
    // Whether the heading already makes progress along x, or along y
    const alongX = heading.x !== 0 && Math.sign(dx) === heading.x
    const alongY = heading.y !== 0 && Math.sign(dy) === heading.y
    if (dx === 0 || dy === 0) {
      turns = alongX || alongY ? 0 : heading.x !== 0 ? (dx === 0 ? 1 : 2) : dy === 0 ? 1 : 2
    } else {
      turns = alongX || alongY ? 1 : 2
    }
  }
  return distance + turns * BEND_COST
}

// ============================================================================
// A* pathfinding
// ============================================================================

/** 4-directional movement (no diagonals in grid pathfinding). */
const MOVE_DIRS: GridCoord[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
]

/** Check if a grid cell is unoccupied and has non-negative coordinates. */
function isFreeInGrid(grid: Map<string, AsciiNode>, c: GridCoord): boolean {
  if (c.x < 0 || c.y < 0) return false
  return !grid.has(gridKey(c))
}

/**
 * How far beyond the cells that shape the search a path may stray. Beyond them
 * every cell is free and every step costs what the step it would be pulled back
 * onto costs, so a path straying farther can be pulled back onto the ring one
 * cell outside them: that drops steps and never adds a bend. One cell loses no
 * cheapest path.
 */
const SEARCH_MARGIN = 1

/**
 * Extra cost, beyond the one every step costs, of stepping into `cell` while
 * moving in `dir`. It must never be negative, so the heuristic stays a lower bound.
 */
export type StepCost = (cell: GridCoord, dir: GridCoord) => number

/** A path found by `findPath`, and what it cost: steps, bends and extra costs together. */
export interface FoundPath {
  path: GridCoord[]
  cost: number
}

/**
 * Find a path from `from` to `to` on the grid using A*.
 * Returns the path as an array of GridCoords, or null if no path exists.
 */
export function getPath(
  grid: Map<string, AsciiNode>,
  from: GridCoord,
  to: GridCoord,
): GridCoord[] | null {
  return findPath(grid, from, to)?.path ?? null
}

/** Search state: a cell, and the move that entered it (an index into MOVE_DIRS, -1 for none). */
function stateKey(c: GridCoord, heading: number): string {
  return `${c.x},${c.y},${heading}`
}

/**
 * Find the cheapest path from `from` to `to` on the grid using A*, where each
 * step costs 1, plus `BEND_COST` if it turns (twice that if it reverses), plus
 * `stepCost`, if given, of the cell it enters (never of `to`). The first step
 * is free to go any way. Counting bends as cost makes the straightest of the
 * shortest paths the cheapest, so the heuristic can be a true lower bound.
 *
 * The search is confined to the bounding box of the occupied grid, both
 * endpoints and `priced`, widened by `SEARCH_MARGIN`. The grid is otherwise
 * unbounded, so an unreachable target (e.g. a cell above a node on row 0,
 * enclosed by the node and the grid's edge) would make A* expand cells until
 * memory runs out. `priced` is the farthest corner of the cells `stepCost`
 * charges differently from the cells beyond them in their row or column, such
 * as those of edges routed before: a box that left them out would cut off the
 * paths around them.
 *
 * With `maxCost`, paths costing more are not searched, and null is returned
 * when every path does. Since the heuristic is consistent, no cell costing more
 * than that is ever expanded, so the search stops as soon as one would be.
 */
export function findPath(
  grid: Map<string, AsciiNode>,
  from: GridCoord,
  to: GridCoord,
  stepCost?: StepCost,
  maxCost = Infinity,
  priced?: GridCoord,
): FoundPath | null {
  let maxX = Math.max(from.x, to.x, priced?.x ?? 0)
  let maxY = Math.max(from.y, to.y, priced?.y ?? 0)
  for (const key of grid.keys()) {
    const comma = key.indexOf(',')
    maxX = Math.max(maxX, Number(key.slice(0, comma)))
    maxY = Math.max(maxY, Number(key.slice(comma + 1)))
  }
  maxX += SEARCH_MARGIN
  maxY += SEARCH_MARGIN

  const pq = new MinHeap()
  if (heuristic(from, to) > maxCost) return null
  pq.push({ coord: from, heading: -1, priority: heuristic(from, to) })

  const startKey = stateKey(from, -1)
  const costSoFar = new Map<string, number>([[startKey, 0]])
  const cameFrom = new Map<string, string | null>([[startKey, null]])
  const cellOf = new Map<string, GridCoord>([[startKey, from]])
  const closed = new Set<string>()

  while (pq.length > 0) {
    const { coord: current, heading } = pq.pop()!
    const currentKey = stateKey(current, heading)
    if (closed.has(currentKey)) continue
    closed.add(currentKey)

    if (gridCoordEquals(current, to)) {
      // Reconstruct path by walking backwards through cameFrom
      const path: GridCoord[] = []
      let k: string | null = currentKey
      while (k !== null) {
        path.unshift(cellOf.get(k)!)
        k = cameFrom.get(k) ?? null
      }
      return { path, cost: costSoFar.get(currentKey)! }
    }

    const currentCost = costSoFar.get(currentKey)!

    for (let d = 0; d < MOVE_DIRS.length; d++) {
      const dir = MOVE_DIRS[d]!
      const next: GridCoord = { x: current.x + dir.x, y: current.y + dir.y }

      // Allow moving to the destination even if it's occupied (it's a node boundary)
      if (!isFreeInGrid(grid, next) && !gridCoordEquals(next, to)) {
        continue
      }
      if (next.x > maxX || next.y > maxY) {
        continue
      }

      let turn = 0
      if (heading >= 0 && d !== heading) {
        const h = MOVE_DIRS[heading]!
        turn = h.x === -dir.x && h.y === -dir.y ? 2 * BEND_COST : BEND_COST
      }
      const extra = stepCost && !gridCoordEquals(next, to) ? stepCost(next, dir) : 0
      const newCost = currentCost + 1 + turn + extra
      const nextKey = stateKey(next, d)
      const existingCost = costSoFar.get(nextKey)

      const priority = newCost + heuristic(next, to, dir)
      if (priority > maxCost) continue

      if (existingCost === undefined || newCost < existingCost) {
        costSoFar.set(nextKey, newCost)
        cameFrom.set(nextKey, currentKey)
        cellOf.set(nextKey, next)
        pq.push({ coord: next, heading: d, priority })
      }
    }
  }

  return null // No path found
}

/**
 * Simplify a path by removing intermediate waypoints on straight segments.
 * E.g., [(0,0), (1,0), (2,0), (2,1)] becomes [(0,0), (2,0), (2,1)].
 * This reduces the number of line-drawing operations.
 */
export function mergePath(path: GridCoord[]): GridCoord[] {
  if (path.length <= 2) return path

  const toRemove = new Set<number>()
  let step0 = path[0]!
  let step1 = path[1]!

  for (let idx = 2; idx < path.length; idx++) {
    const step2 = path[idx]!
    const prevDx = step1.x - step0.x
    const prevDy = step1.y - step0.y
    const dx = step2.x - step1.x
    const dy = step2.y - step1.y

    // Same direction — the middle point is redundant
    if (prevDx === dx && prevDy === dy) {
      // In Go: indexToRemove = append(indexToRemove, idx+1) but idx is 0-based from path[2:]
      // which corresponds to index idx in the full path. Go uses idx+1 because idx iterates
      // from 0 in the [2:] slice, mapping to full-array index idx+1.
      // Actually re-checking Go code: the loop is `for idx, step2 := range path[2:]`
      // so idx=0 → path[2], and it removes idx+1 which is index 1 in the full array.
      // Wait, that doesn't look right. Let me re-read:
      //   step0 = path[0], step1 = path[1]
      //   for idx, step2 := range path[2:] { ... indexToRemove = append(indexToRemove, idx+1) ... }
      //   When idx=0, step2=path[2], and it removes index 1 (step1 = path[1]) if directions match
      // So it removes the middle point (step1) which is at index idx+1 in the original array
      // when counting from the 2-ahead loop. Let me just track which middle indices to remove.
      toRemove.add(idx - 1) // Remove the middle point (step1's position)
    }

    step0 = step1
    step1 = step2
  }

  return path.filter((_, i) => !toRemove.has(i))
}
