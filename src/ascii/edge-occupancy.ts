// ============================================================================
// ASCII renderer — edge occupancy for crossing-aware routing
//
// Edges are routed one after another, each by A* on the node grid. On its own
// that search sees only nodes, so a later edge runs along an earlier one as
// readily as through empty space, and where lines merge the drawing no longer
// says which goes where.
//
// Merging is fine, and reads well, when the merged edges are *complete*: every
// source among them connects to every sink among them. Edges with a common
// source or a common sink always are (a fan-out or a fan-in), and so is
// A,B → C,D drawn as one bus when all four edges exist. Merging edges that are
// not complete, such as A → C with B → D, or the chain A → B with B → C,
// suggests connections that do not exist.
//
// EdgeOccupancy records the cells every routed edge runs through and prices
// them for the edges routed after it: running along edges it would not be
// complete with costs much more than crossing them, since a crossing is drawn
// as one line skipping over the other, which shows they do not connect.
// ============================================================================

import type { AsciiNode, Direction, GridCoord } from './types.ts'
import { gridKey } from './types.ts'
import type { StepCost } from './pathfinder.ts'

/** Extra cost of a step along an edge the routed edge is not complete with. */
export const OVERLAP_COST = 8
/** Extra cost of a step across an edge the routed edge is not complete with. */
export const CROSSING_COST = 2
/**
 * Extra cost of leaving a node by a side an edge enters it by, or entering by
 * one an edge leaves by. High enough that any route keeping in and out apart
 * wins, but not infinite: an edge must still be drawn if every side is taken.
 */
export const MIXED_SIDE_COST = 50

/** Whether the graph has an edge `from` → `to`. */
export type Connected = (from: AsciiNode, to: AsciiNode) => boolean

interface CellUse {
  from: AsciiNode
  to: AsciiNode
  horizontal: boolean
  vertical: boolean
  /** The edge turns, starts or ends in this cell rather than passing straight through. */
  bend: boolean
}

/** Which ends of edges a side of a node holds. */
interface SideUse {
  incoming: boolean
  outgoing: boolean
}

export class EdgeOccupancy {
  private readonly cells = new Map<string, CellUse[]>()
  private readonly sides = new Map<AsciiNode, Map<string, SideUse>>()
  private readonly far: GridCoord = { x: 0, y: 0 }

  constructor(private readonly connected: Connected) {}

  /** The farthest corner of the cells recorded edges run through, beyond which no step is priced. */
  extent(): GridCoord {
    return { ...this.far }
  }

  /**
   * Whether `from` → `to` may share a line with `use`: merged, the two edges
   * connect each source to each sink.
   */
  private compatible(from: AsciiNode, to: AsciiNode, use: CellUse): boolean {
    return this.connected(from, use.to) && this.connected(use.from, to)
  }

  private side(node: AsciiNode, dir: Direction): SideUse | undefined {
    return this.sides.get(node)?.get(`${dir.x},${dir.y}`)
  }

  /**
   * Record that an edge leaves `from` by its side `startDir` and enters `to` by
   * its side `endDir`. A side holding both, once an edge leaves where another
   * enters, reads as one edge running through the node.
   */
  recordSides(from: AsciiNode, startDir: Direction, to: AsciiNode, endDir: Direction): void {
    const use = (node: AsciiNode, dir: Direction): SideUse => {
      let bySide = this.sides.get(node)
      if (!bySide) this.sides.set(node, (bySide = new Map()))
      const key = `${dir.x},${dir.y}`
      let u = bySide.get(key)
      if (!u) bySide.set(key, (u = { incoming: false, outgoing: false }))
      return u
    }
    use(from, startDir).outgoing = true
    use(to, endDir).incoming = true
  }

  /**
   * The cost of an edge leaving `from` by `startDir` and entering `to` by
   * `endDir`: `MIXED_SIDE_COST` for each end on a side that holds the other kind.
   */
  sideCost(from: AsciiNode, startDir: Direction, to: AsciiNode, endDir: Direction): number {
    let cost = 0
    if (this.side(from, startDir)?.incoming) cost += MIXED_SIDE_COST
    if (this.side(to, endDir)?.outgoing) cost += MIXED_SIDE_COST
    return cost
  }

  /**
   * Record that the edge `from` → `to` runs along `path`, a list of waypoints
   * joined by straight segments, as getPath and mergePath return them.
   */
  record(from: AsciiNode, to: AsciiNode, path: readonly GridCoord[]): void {
    if (path.length === 0) return
    const uses = new Map<string, CellUse>()
    const use = (c: GridCoord): CellUse => {
      const key = gridKey(c)
      let u = uses.get(key)
      if (!u) {
        u = { from, to, horizontal: false, vertical: false, bend: false }
        uses.set(key, u)
      }
      return u
    }
    use(path[0]!).bend = true
    use(path[path.length - 1]!).bend = true
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!
      const b = path[i]!
      const dx = Math.sign(b.x - a.x)
      const dy = Math.sign(b.y - a.y)
      const orientation = dx !== 0 ? 'horizontal' : 'vertical'
      let x = a.x
      let y = a.y
      // Both ends of a segment take its orientation, so a waypoint holds both.
      use({ x, y })[orientation] = true
      while (x !== b.x || y !== b.y) {
        x += dx
        y += dy
        use({ x, y })[orientation] = true
      }
    }
    for (const c of path) {
      this.far.x = Math.max(this.far.x, c.x)
      this.far.y = Math.max(this.far.y, c.y)
    }
    for (const [key, u] of uses) {
      if (u.horizontal && u.vertical) u.bend = true
      const list = this.cells.get(key)
      if (list) list.push(u)
      else this.cells.set(key, [u])
    }
  }

  /** The step cost for routing `from` → `to` around the edges recorded so far. */
  stepCost(from: AsciiNode, to: AsciiNode): StepCost {
    return (cell, dir) => {
      const list = this.cells.get(gridKey(cell))
      if (!list) return 0
      const horizontal = dir.y === 0
      let cost = 0
      for (const u of list) {
        if (this.compatible(from, to, u)) continue
        const along = u.bend || (horizontal ? u.horizontal : u.vertical)
        cost = Math.max(cost, along ? OVERLAP_COST : CROSSING_COST)
      }
      return cost
    }
  }

  /**
   * Cells where edges cross without connecting: lines pass straight through
   * horizontally and vertically, none of them turns, starts or ends there, and
   * no horizontal one is complete with a vertical one. Lines running the same
   * way may still share the cell.
   */
  crossings(): GridCoord[] {
    const out: GridCoord[] = []
    for (const [key, list] of this.cells) {
      if (list.some(u => u.bend)) continue
      const across = list.filter(u => u.horizontal)
      const down = list.filter(u => u.vertical)
      if (across.length === 0 || down.length === 0) continue
      if (across.some(h => down.some(v => this.compatible(h.from, h.to, v)))) continue
      const comma = key.indexOf(',')
      out.push({ x: Number(key.slice(0, comma)), y: Number(key.slice(comma + 1)) })
    }
    return out
  }
}
