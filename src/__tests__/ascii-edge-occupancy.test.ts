/**
 * Tests for EdgeOccupancy, which prices cells other edges run through so edge
 * routing avoids merging lines that would suggest connections that do not exist.
 */
import { describe, it, expect } from 'bun:test'
import { EdgeOccupancy, OVERLAP_COST, CROSSING_COST, MIXED_SIDE_COST } from '../ascii/edge-occupancy.ts'
import { renderMermaidAscii } from '../ascii/index.ts'
import type { AsciiNode } from '../ascii/types.ts'
import { Up, Down, Left, Right } from '../ascii/types.ts'

const node = (name: string) => ({ name }) as AsciiNode
const [A, B, C, D] = ['A', 'B', 'C', 'D'].map(node) as [AsciiNode, AsciiNode, AsciiNode, AsciiNode]

/** An occupancy over the edges `pairs`, e.g. ['AC', 'BD'], with `first` routed along row 0. */
function occupancy(pairs: string[], first: [AsciiNode, AsciiNode]): EdgeOccupancy {
  const edges = new Set(pairs)
  const occ = new EdgeOccupancy((f, t) => edges.has(f.name + t.name))
  occ.record(first[0], first[1], [{ x: 0, y: 0 }, { x: 4, y: 0 }])
  return occ
}

const ALONG = { x: 1, y: 0 }
const ACROSS = { x: 0, y: 1 }
const cell = { x: 2, y: 0 }

describe('EdgeOccupancy', () => {
  it('lets edges with a common source or sink share a line', () => {
    expect(occupancy(['AC', 'AD'], [A, C]).stepCost(A, D)(cell, ALONG)).toBe(0)
    expect(occupancy(['AC', 'BC'], [A, C]).stepCost(B, C)(cell, ALONG)).toBe(0)
  })

  it('lets complete edges share a line, as a bus', () => {
    expect(occupancy(['AC', 'AD', 'BC', 'BD'], [A, C]).stepCost(B, D)(cell, ALONG)).toBe(0)
  })

  it('charges for running along an edge with neither end in common', () => {
    expect(occupancy(['AC', 'BD'], [A, C]).stepCost(B, D)(cell, ALONG)).toBe(OVERLAP_COST)
  })

  it('charges for running along the edge before it in a chain', () => {
    // A → B and B → C meet in B, but merged they read as A → C.
    expect(occupancy(['AB', 'BC'], [A, B]).stepCost(B, C)(cell, ALONG)).toBe(OVERLAP_COST)
  })

  it('charges less for crossing such an edge than for running along it', () => {
    expect(occupancy(['AC', 'BD'], [A, C]).stepCost(B, D)(cell, ACROSS)).toBe(CROSSING_COST)
  })

  it('counts a bend as running along', () => {
    const occ = occupancy(['AC', 'BD'], [A, C])
    expect(occ.stepCost(B, D)({ x: 4, y: 0 }, ACROSS)).toBe(OVERLAP_COST)
  })

  it('leaves free cells free', () => {
    expect(occupancy(['AC', 'BD'], [A, C]).stepCost(B, D)({ x: 2, y: 3 }, ALONG)).toBe(0)
  })
})

describe('EdgeOccupancy.crossings', () => {
  // A → C along row 2, and B → D down column 2, crossing at (2,2).
  const across = [{ x: 0, y: 2 }, { x: 4, y: 2 }]
  const down = [{ x: 2, y: 0 }, { x: 2, y: 4 }]

  function crossings(pairs: string[], downPath = down): { x: number; y: number }[] {
    const edges = new Set(pairs)
    const occ = new EdgeOccupancy((f, t) => edges.has(f.name + t.name))
    occ.record(A, C, across)
    occ.record(B, D, downPath)
    return occ.crossings()
  }

  it('finds where unrelated edges cross', () => {
    expect(crossings(['AC', 'BD'])).toEqual([{ x: 2, y: 2 }])
  })

  it('leaves crossings of complete edges alone', () => {
    expect(crossings(['AC', 'AD', 'BC', 'BD'])).toEqual([])
  })

  it('leaves cells where a line turns alone', () => {
    expect(crossings(['AC', 'BD'], [{ x: 2, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 2 }])).toEqual([])
  })
})

describe('EdgeOccupancy side costs', () => {
  // B → A enters A from the east.
  const occ = new EdgeOccupancy(() => true)
  occ.recordSides(B, Left, A, Right)

  it('charges for leaving by a side an edge enters by', () => {
    expect(occ.sideCost(A, Right, C, Left)).toBe(MIXED_SIDE_COST)
  })

  it('charges for entering by a side an edge leaves by', () => {
    expect(occ.sideCost(C, Right, B, Left)).toBe(MIXED_SIDE_COST)
  })

  it('charges for both ends', () => {
    expect(occ.sideCost(A, Right, B, Left)).toBe(2 * MIXED_SIDE_COST)
  })

  it('lets edges share a side the same way', () => {
    expect(occ.sideCost(C, Up, A, Right)).toBe(0)
    expect(occ.sideCost(B, Left, C, Down)).toBe(0)
  })

  it('leaves other sides free', () => {
    expect(occ.sideCost(A, Down, B, Up)).toBe(0)
  })
})


describe('crossing-aware routing', () => {
  it('draws an edge back into a chain on a line of its own', () => {
    // D → C used to run back along B → D, so the drawing showed four edges, not five.
    const output = renderMermaidAscii('graph LR\nA --> B\nB --> C\nA --> C\nB --> D\nD --> C', {
      colorMode: 'none',
      useAscii: true,
      paddingY: 3,
    })
    const arrowheads = [...output].filter(ch => ch === '>' || ch === '<' || ch === '^' || ch === 'v').length
    expect(arrowheads).toBe(5)
  })

  it('draws unrelated edges crossing as one skipping over the other', () => {
    // Queue → Billing svc runs up through the line the services take down to their stores.
    const output = renderMermaidAscii(
      'flowchart TD\n  UI[Web UI] --> GW[Gateway]\n  CLI[CLI] --> GW\n  GW --> S1[Users svc]\n' +
        '  GW --> S2[Orders svc]\n  GW --> S3[Billing svc]\n  S1 --> DB1[(Users DB)]\n' +
        '  S2 --> DB2[(Orders DB)]\n  S3 --> DB2\n  S2 --> Q[Queue]\n  Q --> S3\n  S1 --> Q',
      { colorMode: 'none' },
    )
    expect(output).toContain('─│─')
  })

  it('enters a node by the side nearest the edge, not the preferred one', () => {
    // D → C runs back from the right of C: straight into its east side, not around below it.
    const output = renderMermaidAscii('graph LR\nA --> B\nB --> C\nA --> C\nB --> D\nD --> C', {
      colorMode: 'none',
      useAscii: true,
    })
    expect(output).toContain('| C |<------+')
  })
})
