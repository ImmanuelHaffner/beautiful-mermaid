# To-do

Gaps in the ASCII/Unicode renderer (`renderMermaidASCII`), found while writing the syntax guide of the `render_mermaid` tool in `ImmanuelHaffner/mcphub.nvim`.
That guide warns the model away from each of them in the `source` description of `lua/mcphub/native/neovim/mermaid/init.lua`; drop the matching line there once an item is fixed.

## ER: a left-hand zero-or-more end drops the relationship

```
erDiagram
  CHAT }o--o{ SERVER : attaches
```

draws nothing; so does `CHAT }o--|| SERVER : attaches`, while `CHAT ||--o{ SERVER` draws.
`parseCardinality` in `src/er/parser.ts` sorts the characters before matching, and accepts `{o`/`o{` but not `o}`, which `}o` sorts to.
The whole relationship is then rejected, and an entity no other line names vanishes with it.

## ER: relationship labels are cut to the gap between the boxes

`SERVER ||--o{ TOOL : exposes` labels the edge `expose`, and `"is attached to"` becomes `is att`.

## State: composite states draw garbled

```
stateDiagram-v2
  [*] --> Disabled
  state Running {
    [*] --> Idle
    Idle --> Busy: call
  }
  Disabled --> Running
```

The nested start and end markers land on the outer frame, the inner states escape it, and edges cut through labels (`Bu┴y`).

## Class: cardinalities and method parameters are not shown

`Hub "1" *-- "many" Server : owns` drops both cardinalities, and `+start(name, opts) bool` is drawn as `+start: bool`.

## Sequence: a self-message inside a block overflows the block's frame

```
sequenceDiagram
  participant C as Chat
  loop every resize
    C->>C: re-pick variant
  end
```

The frame is sized without the self-message's loop-back and label, so the header is clipped (`loop [e`) and the label runs out past the frame.
A self-message outside a block draws correctly.

## Sequence: activations are ignored

`A->>+B` and `B-->>-A` draw as plain messages, with no activation bar.

## Edge labels overlap box borders

Flowchart and state labels next to a box are written over its border (`└──label─┘`, `╰─call─╯`, `│ Busy done┘`), and a class relationship label collides with its edge (`owns ┐`).
