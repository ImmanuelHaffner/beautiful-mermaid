/**
 * Tests for the optional markers of the ASCII renderer, which make the
 * direction of edges readable where lines leave a box or merge.
 */
import { describe, it, expect } from 'bun:test'
import { renderMermaidAscii } from '../ascii/index.ts'
import { flipCanvasVertically } from '../ascii/canvas.ts'

const render = (source: string, options: Parameters<typeof renderMermaidAscii>[1] = {}) =>
  renderMermaidAscii(source, { colorMode: 'none', ...options })

describe('sourceMarks', () => {
  it('marks where a directed edge leaves its source', () => {
    expect(render('graph LR\nA --> B', { sourceMarks: true })).toContain('├╾───►')
    expect(render('graph TD\nA --> B', { sourceMarks: true })).toContain('╿')
  })

  it('marks an edge going left or up by its heavy end at the box', () => {
    // C → A leaves C to the west, and B → A leaves B upwards.
    const output = render('graph LR\nA\nB\nB --> A\nA --> A\nB --> C\nC --> A', { sourceMarks: true })
    expect(output).toContain('╼┤ C')
    expect(output).toContain('╽')
  })

  it('leaves undirected and bidirectional edges unmarked', () => {
    for (const source of ['graph LR\nA --- B', 'graph LR\nA <--> B']) {
      expect(render(source, { sourceMarks: true })).not.toMatch(/[╾╼╿╽]/)
    }
  })

  it('flips with a bottom-to-top flowchart', () => {
    const output = render('graph BT\nA --> B', { sourceMarks: true })
    expect(output).toContain('╽')
    expect(output).not.toContain('╿')
  })

  it('is off by default, and in ASCII mode', () => {
    expect(render('graph LR\nA --> B')).not.toContain('╾')
    expect(render('graph LR\nA --> B', { sourceMarks: true, useAscii: true })).toContain('|---->')
  })
})

describe('mergeMarks', () => {
  // A's self-loop and C → A meet head-on between A and C, and continue down together.
  const SELF_LOOP_MERGE = 'graph LR\nA\nB\nB --> A\nA --> A\nB --> C\nC --> A'

  it('points a head-on merge the way the merged line leaves', () => {
    expect(render(SELF_LOOP_MERGE, { mergeMarks: true })).toContain('│ A ├──🮦──┤ C │')
    // A,B → C,D: A → D comes down, B → C up, and both continue right.
    expect(render('graph LR\nA & B --> C & D', { mergeMarks: true })).toContain('🮥────┤')
  })

  it('leaves splits, and merges where one line runs straight on, as they are', () => {
    for (const source of ['graph TD\nA --> B & C', 'graph TD\nA & C --> B', 'graph LR\nA --> B & C']) {
      expect(render(source, { mergeMarks: true })).not.toMatch(/[🮤-🮧]/u)
    }
  })

  it('flips with a bottom-to-top flowchart', () => {
    // BT is drawn top-down and flipped, so a merge leaving down must end up leaving up.
    expect(flipCanvasVertically([['🮦'], ['🮧']])).toEqual([['🮧'], ['🮦']])
  })

  it('falls back to an arrowhead character in ASCII mode', () => {
    expect(render(SELF_LOOP_MERGE, { mergeMarks: true, useAscii: true })).toContain('| A |--v--| C |')
  })

  it('is off by default', () => {
    expect(render(SELF_LOOP_MERGE)).toContain('│ A ├──┬──┤ C │')
  })
})

describe('borderArrowheads', () => {
  it('draws a vertical arrowhead on the border, with the line running into its cell', () => {
    const lines = render('graph TD\nA --> B', { borderArrowheads: true }).split('\n').map(l => l.trimEnd())
    const border = lines.indexOf('┌─🭭─┐')
    expect(border).toBeGreaterThan(0)
    expect(lines[border - 1]).toBe('  │')
    expect(render('graph TD\nA --> B', { borderArrowheads: true })).not.toContain('▼')
  })

  it('points up into a box from below', () => {
    expect(render('graph BT\nA --> B', { borderArrowheads: true })).toContain('└─🭯─┘')
  })

  it('keeps the style of a dotted line', () => {
    const lines = render('graph TD\nA -.-> B', { borderArrowheads: true }).split('\n').map(l => l.trimEnd())
    expect(lines[lines.indexOf('┌─🭭─┐') - 1]).toBe('  ┆')
  })

  it('leaves horizontal arrowheads, ASCII mode and the default as they are', () => {
    expect(render('graph LR\nA --> B', { borderArrowheads: true })).toContain('─►│ B')
    expect(render('graph TD\nA --> B', { borderArrowheads: true, useAscii: true })).toContain('v')
    expect(render('graph TD\nA --> B')).toContain('▼')
  })
})
