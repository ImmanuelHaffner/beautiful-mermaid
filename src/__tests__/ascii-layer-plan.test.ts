/**
 * Tests for the layer plan, which places flowchart nodes on the layers of
 * ELK's layered layout and gives edges spanning layers lanes (elkLayers).
 */
import { describe, it, expect } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { convertToAsciiGraph } from '../ascii/converter.ts'
import { createMapping } from '../ascii/grid.ts'
import { backEdges, laneStepCost, LANE_COST } from '../ascii/layer-plan.ts'
import type { AsciiConfig, AsciiEdge, AsciiGraph } from '../ascii/types.ts'

function graphOf(source: string, elkLayers = true): AsciiGraph {
  const parsed = parseMermaid(source)
  const config: AsciiConfig = {
    useAscii: false, paddingX: 5, paddingY: 5, boxBorderPadding: 1, elkLayers,
    graphDirection: parsed.direction === 'LR' || parsed.direction === 'RL' ? 'LR' : 'TD',
  }
  return convertToAsciiGraph(parsed, config)
}

const names = (edges: Iterable<AsciiEdge>) => [...edges].map(e => `${e.from.name}>${e.to.name}`)
const edgeOf = (graph: AsciiGraph, from: string, to: string) =>
  graph.edges.find(e => e.from.name === from && e.to.name === to)!
const row = (graph: AsciiGraph, name: string) => graph.nodes.find(n => n.name === name)!.gridCoord!.y

const PIPELINE = `flowchart TD
  P[Parse] --> V{Valid?}
  V -->|yes| PL[Plan]
  V -->|no| R[Reject]
  PL --> O[Optimize]
  O --> X[Execute]
  X --> RS[Results]
  R --> RS
  PL --> C[Cache]
  C --> X`

const LAYERS = `flowchart TD
  UI[Web UI] --> GW[Gateway]
  CLI[CLI] --> GW
  GW --> S1[Users svc]
  GW --> S2[Orders svc]
  GW --> S3[Billing svc]
  S1 --> DB1[(Users DB)]
  S2 --> DB2[(Orders DB)]
  S3 --> DB2
  S2 --> Q[Queue]
  Q --> S3
  S1 --> Q`

describe('backEdges', () => {
  it('finds the edges closing a cycle, searching from the first node declared', () => {
    expect(names(backEdges(graphOf('graph TD\nA --> B\nB --> C\nC --> A\nC --> D')))).toEqual(['C>A'])
    // The cycle is entered from S, but W is declared first, so R → W closes it.
    expect(names(backEdges(graphOf('graph TD\nW --> R\nR --> W\nR --> D\nS --> W')))).toEqual(['R>W'])
  })

  it('finds none in an acyclic graph', () => {
    expect(backEdges(graphOf(PIPELINE)).size).toBe(0)
  })
})

describe('planLayers', () => {
  it('is only made with elkLayers', () => {
    expect(graphOf(PIPELINE, false).layerPlan).toBeUndefined()
    expect(graphOf(PIPELINE).layerPlan).not.toBeNull()
  })

  it('is not made for a subgraph with a direction of its own', () => {
    const graph = graphOf('graph TD\nsubgraph S\ndirection LR\nA --> B\nend\nB --> C')
    expect(graph.layerPlan).toBeNull()
    createMapping(graph)
    expect(graph.nodes.every(n => n.gridCoord !== null)).toBe(true)
  })

  it('places the target of every edge not closing a cycle on a later level', () => {
    const graph = graphOf(PIPELINE)
    createMapping(graph)
    for (const e of graph.edges) expect(row(graph, e.to.name)).toBeGreaterThan(row(graph, e.from.name))
    // Reject feeds Results only, so it sits beside Execute rather than below Valid?.
    expect(row(graph, 'R')).toBe(row(graph, 'X'))
  })

  it('keeps the lane of an edge spanning levels free of boxes on every level it passes', () => {
    const graph = graphOf(LAYERS)
    createMapping(graph)
    const edge = edgeOf(graph, 'GW', 'S3')
    const line = graph.lanes!.line.get(edge)!
    expect(line).toBeDefined()
    for (let y = row(graph, 'GW') + 3; y < row(graph, 'S3'); y++) expect(graph.grid.has(`${line},${y}`)).toBe(false)
  })

  it('leaves edges with lanes out of bundles', () => {
    const graph = graphOf(LAYERS)
    createMapping(graph)
    expect(edgeOf(graph, 'GW', 'S3').bundle).toBeUndefined()
  })
})

describe('laneStepCost', () => {
  it('charges a long edge for leaving its lane on a level it passes, and nothing elsewhere', () => {
    const graph = graphOf(LAYERS)
    createMapping(graph)
    const edge = edgeOf(graph, 'GW', 'S3')
    const cost = laneStepCost(graph, graph.lanes!, edge)!
    const line = graph.lanes!.line.get(edge)!
    const level = row(graph, 'GW') + 4
    const down = { x: 0, y: 1 }
    expect(cost({ x: line, y: level + 1 }, down)).toBe(0)
    expect(cost({ x: line + 2, y: level + 1 }, down)).toBe(LANE_COST)
    // The row between two levels belongs to neither.
    expect(cost({ x: line + 2, y: level + 3 }, down)).toBe(0)
  })

  it('charges nothing to an edge without a lane', () => {
    const graph = graphOf(LAYERS)
    createMapping(graph)
    expect(laneStepCost(graph, graph.lanes!, edgeOf(graph, 'GW', 'S1'))).toBeUndefined()
  })
})
