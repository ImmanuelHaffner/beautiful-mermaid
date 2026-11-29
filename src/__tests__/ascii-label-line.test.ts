/**
 * Tests for determineLabelLine, which picks the segment of an edge to label and
 * widens a column so the label fits.
 */
import { describe, it, expect } from 'bun:test'
import { determineLabelLine } from '../ascii/edge-routing.ts'
import type { AsciiEdge, AsciiGraph, AsciiNode } from '../ascii/types.ts'
import { Left, Right } from '../ascii/types.ts'

describe('determineLabelLine', () => {
  it('widens no border column of a node, which would shift its box', () => {
    // A node in columns 4-6; the labelled segment runs from column 2 to 6, whose middle is 4.
    const node = { name: 'N', gridCoord: { x: 4, y: 0 } } as AsciiNode
    const graph = {
      nodes: [node],
      columnWidth: new Map([[2, 1], [3, 5], [4, 1], [5, 7], [6, 1]]),
      config: { graphDirection: 'TD' },
    } as unknown as AsciiGraph
    const edge = {
      text: 'retry',
      path: [{ x: 2, y: 5 }, { x: 6, y: 5 }],
      startDir: Right,
      endDir: Left,
    } as unknown as AsciiEdge

    determineLabelLine(graph, edge)

    expect(graph.columnWidth.get(4)).toBe(1)
    expect(graph.columnWidth.get(6)).toBe(1)
    expect(edge.labelLine).toEqual([{ x: 2, y: 5 }, { x: 6, y: 5 }])
  })
})
