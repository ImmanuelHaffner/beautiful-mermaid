// ============================================================================
// ASCII renderer — layers, node order and long-edge lanes from ELK
//
// The grid places a node one level below the first placed parent that reaches
// it, and beside the last node placed on that level. Both depend on the order
// the grid happens to visit nodes in: a node may land on its parent's level or
// above it, and children end up side by side whose edges must cross. And an
// edge spanning several levels finds the boxes on the levels between packed
// edge to edge, so it can only squeeze between them, over other edges' lines.
//
// ELK's layered layout answers all three: layers in which every edge points
// down, an order within each layer that keeps crossings few, and for every
// edge spanning layers a place on each layer it passes, kept free of boxes.
// planLayers reads them off an ELK layout, as levels, an order of nodes and
// lanes on each level, so the grid can place nodes and route long edges along
// the lanes.
// ============================================================================

import type { MermaidGraph } from '../types.ts'
import type { AsciiEdge, AsciiGraph, AsciiNode, GridCoord } from './types.ts'
import type { ElkNode } from 'elkjs'
import type { StepCost } from './pathfinder.ts'
import { convertToElkFormat } from '../layout-engine.ts'
import { elkLayoutSync } from '../elk-instance.ts'
import { reserveSpotInGrid } from './grid.ts'

/** A place on a level, for a node or for the long edges passing the level there. */
export type LevelItem =
  | { kind: 'node'; node: AsciiNode }
  | { kind: 'lane'; edges: AsciiEdge[] }

export interface LayerPlan {
  /** Each level's nodes and lanes, in order across the flow. */
  levels: LevelItem[][]
}

/** Where each long edge is to pass the levels between its ends. */
export interface Lanes {
  /** The grid line across the flow each long edge passes its levels on. */
  line: Map<AsciiEdge, number>
  /** The levels it passes, by the first grid line along the flow each takes. */
  levels: Map<AsciiEdge, Set<number>>
}

/** Extra cost of a step by a long edge onto a level it passes, anywhere but on its lane. */
export const LANE_COST = 4

/**
 * Place every node at its planned level and position, and give each long edge
 * one grid line across the flow to pass all its levels on. Positions across
 * the flow are packed in plan order, nodes on multiples of 4 as the grid places
 * them, so a box's three columns (rows, in LR) line up with every other box's,
 * and lanes on the odd lines between. A lane keeps to the furthest line any of
 * its levels needs, pushing the items after it along, so the edge runs straight.
 */
export function placePlan(graph: AsciiGraph, plan: LayerPlan): Lanes {
  const lr = graph.config.graphDirection === 'LR'
  const at = (flow: number, cross: number): GridCoord => (lr ? { x: flow, y: cross } : { x: cross, y: flow })
  const line = new Map<AsciiEdge, number>()
  const pack = () => {
    const nodes: { node: AsciiNode; pos: number; level: number }[] = []
    let moved = false
    plan.levels.forEach((items, level) => {
      let cursor = 0
      for (const item of items) {
        if (item.kind === 'node') {
          const pos = Math.ceil(cursor / 4) * 4
          nodes.push({ node: item.node, pos, level })
          cursor = pos + 3
          continue
        }
        let at = cursor % 2 === 1 ? cursor : cursor + 1
        for (const e of item.edges) at = Math.max(at, line.get(e) ?? 0)
        for (const e of item.edges) {
          if ((line.get(e) ?? -1) < at) { line.set(e, at); moved = true }
        }
        cursor = at + 1
      }
    })
    return { nodes, moved }
  }
  // Lines only grow, and each by at most the plan's width, so this settles.
  let packed = pack()
  for (let i = 0; packed.moved && i < 50; i++) packed = pack()

  for (const { node, pos, level } of packed.nodes) {
    reserveSpotInGrid(graph, node, at(level * 4, pos), graph.config.graphDirection)
  }
  const levels = new Map<AsciiEdge, Set<number>>()
  plan.levels.forEach((items, level) => {
    for (const item of items) {
      if (item.kind !== 'lane') continue
      for (const e of item.edges) levels.set(e, (levels.get(e) ?? new Set()).add(level * 4))
    }
  })
  return { line, levels }
}

/** The step cost keeping a long edge on its lane where it passes a level. */
export function laneStepCost(graph: AsciiGraph, lanes: Lanes, edge: AsciiEdge): StepCost | undefined {
  const line = lanes.line.get(edge)
  const levels = lanes.levels.get(edge)
  if (line === undefined || !levels) return undefined
  const lr = graph.config.graphDirection === 'LR'
  return cell => {
    const flow = lr ? cell.x : cell.y
    const cross = lr ? cell.y : cell.x
    return flow % 4 < 3 && levels.has(flow - (flow % 4)) && cross !== line ? LANE_COST : 0
  }
}

/**
 * The edges a depth-first search finds closing a cycle, visiting nodes and
 * edges in source order, the same order the grid picks its roots in. These
 * are the edges drawn against the flow; ELK is given them reversed, so that
 * it breaks cycles where the grid does.
 */
export function backEdges(graph: AsciiGraph): Set<AsciiEdge> {
  const out = new Set<AsciiEdge>()
  const state = new Map<AsciiNode, 'open' | 'done'>()
  const visit = (node: AsciiNode) => {
    state.set(node, 'open')
    for (const edge of graph.edges) {
      if (edge.from !== node) continue
      const s = state.get(edge.to)
      if (s === 'open') out.add(edge)
      else if (s === undefined) visit(edge.to)
    }
    state.set(node, 'done')
  }
  for (const node of graph.nodes) if (!state.has(node)) visit(node)
  return out
}

/**
 * Plan levels, node order and lanes from an ELK layout of the graph, or return
 * null where the plan would not fit the grid: subgraphs with their own
 * direction are laid out separately by ELK, so their layers do not line up.
 */
export function planLayers(graph: AsciiGraph, parsed: MermaidGraph): LayerPlan | null {
  if (graph.edges.length === 0 || graph.subgraphs.some(sg => sg.direction)) return null

  const back = backEdges(graph)
  const routed = graph.edges.filter(e => e.from !== e.to)
  const ends = (e: AsciiEdge) => (back.has(e) ? [e.to, e.from] : [e.from, e.to])
  const acyclic: MermaidGraph = {
    ...parsed,
    direction: graph.config.graphDirection,
    edges: routed.map(e => {
      const [source, target] = ends(e)
      // No labels: ELK would give each its own layer, which the grid does not.
      return { source: source!.name, target: target!.name, style: e.style, hasArrowStart: false, hasArrowEnd: true }
    }),
  }
  // ELK's own result, not layoutGraphSync's: that bundles fan-outs into trunks
  // and re-aligns layers, which moves the routes the lanes are read from.
  const elkGraph = convertToElkFormat(acyclic)
  elkGraph.layoutOptions = { ...elkGraph.layoutOptions, 'elk.json.shapeCoords': 'ROOT', 'elk.json.edgeCoords': 'ROOT' }
  const result = elkLayoutSync(elkGraph)
  const horizontal = graph.config.graphDirection === 'LR'
  const flowOf = (p: { x: number; y: number }) => (horizontal ? p.x : p.y)
  const crossOf = (p: { x: number; y: number }) => (horizontal ? p.y : p.x)

  const nodes = new Map(graph.nodes.map(n => [n.name, n]))
  const boxes: Required<Pick<ElkNode, 'id' | 'x' | 'y' | 'width' | 'height'>>[] = []
  const routes: { source: string; target: string; points: { x: number; y: number }[] }[] = []
  const walk = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      if (nodes.has(c.id)) boxes.push({ id: c.id, x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 })
      walk(c)
    }
    for (const e of n.edges ?? []) {
      for (const s of e.sections ?? []) {
        routes.push({ source: e.sources[0]!, target: e.targets[0]!, points: [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] })
      }
    }
  }
  walk(result)
  if (boxes.length !== graph.nodes.length) return null

  // Layers: ELK staggers the nodes of a layer a little, but never past the next one.
  const placed = boxes
    .map(b => ({
      node: nodes.get(b.id)!,
      start: flowOf(b),
      end: flowOf(b) + (horizontal ? b.width : b.height),
      cross: crossOf({ x: b.x + b.width / 2, y: b.y + b.height / 2 }),
    }))
    .sort((a, b) => a.start - b.start)
  const layers: (typeof placed)[] = []
  for (const p of placed) {
    const last = layers.at(-1)
    if (last && p.start < Math.max(...last.map(q => q.end))) last.push(p)
    else layers.push([p])
  }
  const layerOf = new Map<AsciiNode, number>()
  layers.forEach((l, i) => l.forEach(p => layerOf.set(p.node, i)))
  const middle = layers.map(l => (Math.min(...l.map(p => p.start)) + Math.max(...l.map(p => p.end))) / 2)

  // Lanes: where each edge spanning layers passes the middle of each layer between.
  const lanes: { layer: number; cross: number; edge: AsciiEdge }[] = []
  const pending = matchEdges(routes, routed, ends)
  for (const edge of routed) {
    const [source, target] = ends(edge)
    const a = layerOf.get(source!)!
    const b = layerOf.get(target!)!
    const points = pending.get(edge) ?? []
    for (let layer = a + 1; layer < b; layer++) {
      lanes.push({ layer, cross: crossingAt(points, middle[layer]!, flowOf, crossOf), edge })
    }
  }

  const levels: LevelItem[][] = layers.map((l, layer) => {
    const items: { cross: number; item: LevelItem }[] = l.map(p => ({
      cross: p.cross, item: { kind: 'node', node: p.node },
    }))
    for (const lane of lanes.filter(x => x.layer === layer)) {
      items.push({ cross: lane.cross, item: { kind: 'lane', edges: [lane.edge] } })
    }
    items.sort((x, y) => x.cross - y.cross)
    // Neighbouring lanes of edges with a common end would be drawn as one line anyway.
    const merged: LevelItem[] = []
    for (const { item } of items) {
      const prev = merged.at(-1)
      if (item.kind === 'lane' && prev?.kind === 'lane' && prev.edges.some(e => shareEnd(e, item.edges[0]!))) {
        prev.edges.push(...item.edges)
      } else {
        merged.push(item)
      }
    }
    return merged
  })
  return { levels }
}

function shareEnd(a: AsciiEdge, b: AsciiEdge): boolean {
  return a.from === b.from || a.to === b.to
}

/** Pair each edge with the route ELK drew for it, by its ends in the acyclic graph. */
function matchEdges(
  routes: { source: string; target: string; points: { x: number; y: number }[] }[],
  edges: AsciiEdge[],
  ends: (e: AsciiEdge) => AsciiNode[],
): Map<AsciiEdge, { x: number; y: number }[]> {
  const byEnds = new Map<string, { x: number; y: number }[][]>()
  for (const e of routes) {
    const key = `${e.source}\u0000${e.target}`
    const list = byEnds.get(key)
    if (list) list.push(e.points)
    else byEnds.set(key, [e.points])
  }
  const out = new Map<AsciiEdge, { x: number; y: number }[]>()
  for (const edge of edges) {
    const [source, target] = ends(edge)
    const points = byEnds.get(`${source!.name}\u0000${target!.name}`)?.shift()
    if (points) out.set(edge, points)
  }
  return out
}

/**
 * Where a route crosses `flow` across the flow: on the first segment reaching
 * it, or, for a route without points, nowhere in particular.
 */
function crossingAt(
  points: { x: number; y: number }[],
  flow: number,
  flowOf: (p: { x: number; y: number }) => number,
  crossOf: (p: { x: number; y: number }) => number,
): number {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const fa = flowOf(a)
    const fb = flowOf(b)
    if ((fa - flow) * (fb - flow) > 0 || fa === fb) continue
    return crossOf(a) + ((flow - fa) / (fb - fa)) * (crossOf(b) - crossOf(a))
  }
  return points.length > 0 ? crossOf(points[0]!) : 0
}
