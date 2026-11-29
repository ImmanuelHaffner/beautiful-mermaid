/**
 * Tests for the A* edge router of the ASCII renderer.
 */
import { describe, it, expect } from 'bun:test'
import { getPath, findPath, heuristic, BEND_COST } from '../ascii/pathfinder.ts'
import type { StepCost } from '../ascii/pathfinder.ts'
import { renderMermaidAscii } from '../ascii/index.ts'
import type { AsciiNode } from '../ascii/types.ts'
import { gridKey } from '../ascii/types.ts'

/** A grid with one 3x3 node at (x, y). */
function gridWithNode(x: number, y: number): Map<string, AsciiNode> {
  const grid = new Map<string, AsciiNode>()
  const node = { name: 'n' } as AsciiNode
  for (let dx = 0; dx < 3; dx++) {
    for (let dy = 0; dy < 3; dy++) grid.set(gridKey({ x: x + dx, y: y + dy }), node)
  }
  return grid
}

describe('getPath', () => {
  it('finds a path around a node', () => {
    const path = getPath(gridWithNode(2, 2), { x: 3, y: 0 }, { x: 3, y: 6 })
    expect(path).not.toBeNull()
    expect(path![0]).toEqual({ x: 3, y: 0 })
    expect(path![path!.length - 1]).toEqual({ x: 3, y: 6 })
  })

  it('gives up on an unreachable target instead of searching forever', () => {
    // Negative coordinates are never free, so (1,-1) cannot be reached.
    expect(getPath(gridWithNode(0, 0), { x: 1, y: 5 }, { x: 1, y: -1 })).toBeNull()
  })

  it('may route beyond the cells a step cost prices', () => {
    // Two earlier edges run down columns 3 and 4, beside the node; running along them costs more than going around.
    const alongEarlierEdges: StepCost = (cell, dir) => (dir.y !== 0 && (cell.x === 3 || cell.x === 4) ? 8 : 0)
    const found = findPath(gridWithNode(0, 2), { x: 1, y: 1 }, { x: 1, y: 5 }, alongEarlierEdges, Infinity, { x: 4, y: 5 })
    expect(found!.path.some(c => c.x === 5)).toBe(true)
    expect(found!.cost).toBe(12 + 2 * BEND_COST)
  })
})

describe('findPath', () => {
  it('costs one per step without a step cost', () => {
    expect(findPath(new Map(), { x: 0, y: 0 }, { x: 3, y: 0 })).toEqual({
      path: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }],
      cost: 3,
    })
  })

  it('detours around expensive cells', () => {
    // Column 1, rows 0-1, is expensive; row 2 is not, so the path dips below.
    const found = findPath(new Map(), { x: 0, y: 0 }, { x: 2, y: 0 }, c => (c.x === 1 && c.y < 2 ? 10 : 0), Infinity,
      { x: 1, y: 1 })
    expect(found!.path.some(c => c.x === 1 && c.y < 2)).toBe(false)
    // Six steps, and two bends: down, then across, then up
    expect(found!.cost).toBe(6 + 2 * BEND_COST)
  })

  it('never charges for entering the target', () => {
    expect(findPath(new Map(), { x: 0, y: 0 }, { x: 1, y: 0 }, () => 10)!.cost).toBe(1)
  })

  it('takes the straightest of the shortest paths', () => {
    const found = findPath(new Map(), { x: 0, y: 0 }, { x: 3, y: 3 })!
    expect(found.path.length).toBe(7)
    expect(found.cost).toBe(6 + BEND_COST)
  })

  it('finds the same path within its budget, and none over it', () => {
    const grid = gridWithNode(2, 2)
    const free = findPath(grid, { x: 0, y: 3 }, { x: 6, y: 4 })!
    expect(findPath(grid, { x: 0, y: 3 }, { x: 6, y: 4 }, undefined, free.cost)).toEqual(free)
    expect(findPath(grid, { x: 0, y: 3 }, { x: 6, y: 4 }, undefined, free.cost - 1)).toBeNull()
  })
})

describe('heuristic', () => {
  const HEADINGS = [undefined, { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]
  const to = { x: 3, y: 3 }

  it('is exact on an empty grid', () => {
    for (let x = 0; x <= 6; x++) {
      for (let y = 0; y <= 6; y++) {
        expect(findPath(new Map(), { x, y }, to)!.cost).toBe(heuristic({ x, y }, to))
      }
    }
  })

  it('drops by no more than a step costs', () => {
    // Consistency: h(a) <= cost(a → b) + h(b) for every move, from every heading.
    for (let x = 0; x <= 6; x++) {
      for (let y = 0; y <= 6; y++) {
        for (const heading of HEADINGS) {
          for (const dir of HEADINGS.slice(1) as { x: number; y: number }[]) {
            const reverse = heading && heading.x === -dir.x && heading.y === -dir.y
            const turn = !heading || (heading.x === dir.x && heading.y === dir.y) ? 0 : reverse ? 2 : 1
            const step = 1 + turn * BEND_COST
            const a = { x, y }
            const b = { x: x + dir.x, y: y + dir.y }
            expect(heuristic(a, to, heading)).toBeLessThanOrEqual(step + heuristic(b, to, dir))
          }
        }
      }
    }
  })
})

describe('edge routing', () => {
  it('terminates on a back edge into a root node', () => {
    // Two edges into the root `I` would form a fan-in bundle whose junction lies above row 0.
    const output = renderMermaidAscii(
      'flowchart TD\n  I --> F\n  F --> P\n  P --> I\n  F --> E\n  E --> I',
      { colorMode: 'none' },
    )
    expect(output).toContain('E')
  })

  it('does not route back edges through the nodes they skip', () => {
    const output = renderMermaidAscii(
      'flowchart TD\n  Idle --> Fetch\n  Fetch --> Write\n  Write --> Idle\n  Fetch --> Error\n  Error --> Idle',
      { colorMode: 'none' },
    )
    // A line drawn through a box splits its label, e.g. `Id│e`.
    for (const label of ['Idle', 'Fetch', 'Write', 'Error']) expect(output).toContain(label)
  })
})
