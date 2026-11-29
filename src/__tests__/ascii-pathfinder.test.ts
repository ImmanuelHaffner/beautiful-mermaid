/**
 * Tests for the A* edge router of the ASCII renderer.
 */
import { describe, it, expect } from 'bun:test'
import { getPath } from '../ascii/pathfinder.ts'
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
