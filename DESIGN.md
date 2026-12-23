# Lumindeck design system (v0)

The deck and mixer share these tokens. The full pass, with motion and the splash and onboarding
work, is phase 8. Lumindeck uses its own layout and styling, informed by common DJ control
positions and dark desktop software. See the [mixer references](docs/design-refs/mixer.md). The main screen layout, mouse gestures and
keyboard map are in [docs/performance-ui.md](docs/performance-ui.md).

## Principles

1. **Light in a dark room.** Deep warm near-black surfaces, one luminous warm accent.
2. **Glow means something.** Glow only on: playing state, playheads, meters, focus rings.
   Never decorative.
3. **Readable at arm's length in the dark.** High contrast text, large tabular numbers for time,
   BPM and key.
4. **Big targets.** A hit area is 36 px high, or 34 px in a window under 820 px, where the rows of keys
   touch. Slim keys get there with an invisible edge (`.hit`, or the list in `gear.css`), never by
   overlapping a neighbour in the gear. Known exceptions: the effect menus (26 px), the zoom keys in a low
   window (30 px), and key widths in the narrowest windows (from 23 px).
5. **The performance screen is quiet.** No decorative effects or WebGL there; the GPU budget goes
   to waveforms.

## Visual direction: real gear (decided 2026-12-20)

The owner wants Lumindeck to look and feel like professional hardware, photo real rather than
cartoonish, because it is meant for making real music.

- **Layout:** a booth seen from above. Two top-down turntables either side of a two channel
  mixer, with both scrolling waveforms in a band above them. The band takes the height that is
  left, from 60 to 168 px.
- **Turntable:** platter with strobe dots on the rim, slipmat, vinyl with track gaps, chrome
  tonearm with a soft shadow, start/stop and 33/45 buttons, long pitch fader with scale marks.
- **Mixer:** gain, hi/mid/low EQ and filter knobs, segmented LED meters, long channel faders,
  cue buttons, crossfader at the bottom.
- **Realism through fixed lighting:** highlights, sheen and shadows stay still while parts move.
  Knob caps and the record's sheen are static layers; only the indicator, knurling and grooves
  rotate. Brushed and anodised metal come from conic gradients plus fine noise, drawn in 2D and
  cached. No WebGL or heavy effects (standing rule); scratching needs a steady frame rate.
- **Keyboard hints** are printed beside each control like hardware legends.
- **Original design:** inspired by the genre, never a copy of a specific brand's product,
  name, logo or trade dress.
- **Honest controls:** a control appears only when the engine behind it works.
- **Process:** build one turntable and one mixer channel strip at full quality in the real app,
  review with the owner, tune, then roll the look out to the whole screen. Photo texture image
  layers (owned renders or generated images) can be added later if code-drawn materials are not
  enough.
- **Built so far:** approved by the owner on 2026-12-22 and applied to both decks and the whole
  mixer. The mixer is one faceplate: channel strips either side of a master column that holds all
  three meters, with the headphone row and the crossfader across the bottom. Light comes from the upper left.
  Turntable parts are painted in `src/lib/gear/paint.ts` from the layout in `geometry.ts`; panels,
  keys, faders, knobs and LEDs are CSS in `src/styles/gear.css`. Slim keys keep a 36 px target.

## Colour tokens

Defined in `src/index.css` as CSS variables and mapped to Tailwind and shadcn names.

| Token            | Value     | Use                                      |
| ---------------- | --------- | ---------------------------------------- |
| `--bg`           | `#0c0b0a` | App background                           |
| `--surface-1`    | `#141210` | Panels (decks, mixer)                    |
| `--surface-2`    | `#1c1915` | Raised controls, inputs                  |
| `--surface-3`    | `#26221d` | Hover, pressed                           |
| `--line`         | `#2e2924` | Hairlines, panel borders                 |
| `--line-strong`  | `#423a32` | Control outlines                         |
| `--fg`           | `#f4ede4` | Primary text (17:1 on `--bg`)            |
| `--fg-muted`     | `#b0a597` | Secondary text (8:1)                     |
| `--fg-subtle`    | `#948a7e` | Tertiary labels (4.6:1 on every surface) |
| `--lumen`        | `#ffb347` | Brand accent, deck A, playing state      |
| `--lumen-bright` | `#ffd38a` | Accent highlights, playhead core         |
| `--lumen-deep`   | `#ff8a3d` | Accent gradients, pressed accent         |
| `--deck-b`       | `#5cc8ff` | Deck B identity (phase 2)                |
| `--ok`           | `#6fdc8c` | Healthy status                           |
| `--warn`         | `#ffcc4d` | Attention                                |
| `--danger`       | `#ff6464` | Errors, dropouts, clipping               |

Glow: `0 0 0 1px color-mix(in oklab, var(--lumen) 60%, transparent), 0 0 18px
color-mix(in oklab, var(--lumen) 35%, transparent)`, exposed as the `shadow-glow` utility.

## Type

Use Segoe UI Variable with Segoe UI as a fallback. Numbers that change while playing use
`tabular-nums`. Time readouts use Cascadia Mono with the system monospace fallback.

| Step        | Size / line height | Use                 |
| ----------- | ------------------ | ------------------- |
| `text-2xs`  | 11 / 14            | Dense labels, units |
| `text-xs`   | 12 / 16            | Labels, captions    |
| `text-sm`   | 13 / 18            | Default UI text     |
| `text-base` | 15 / 22            | Track titles        |
| `text-lg`   | 18 / 24            | Panel headings      |
| `text-2xl`  | 24 / 30            | Secondary readouts  |
| `text-4xl`  | 36 / 40            | Time readouts       |

Labels are uppercase with `tracking-wider` only at 11 to 12 px.

## Spacing and shape

- 4 px grid. Panel padding 16 px, gaps 12 px, dense groups 8 px.
- Radius: 6 px controls, 10 px panels, full for pills and round transport buttons.
- Borders are 1 px `--line`; raised controls add a 1 px top highlight instead of shadows.

## Components

- Standard controls come from shadcn/ui (Radix), themed only through the tokens above.
- Transport buttons: 56 px round, `--surface-2` at rest; when active (playing), filled
  `--lumen` with dark text and the glow.
- Knobs: brushed metal caps with a printed scale. A centred knob (trim, EQ, filter) stands upright
  at neutral and has a detent. Its printed name gives way to the value while it is in use; an
  engaged filter keeps showing its cutoff. Hit area at least 36 px.
- Kill keys sit beside their EQ knob, carry the shortcut letter and light red while the band is
  killed.
- Crossfader: a shallow inset track, wide raised grip and visible center mark. Label the left
  and right stops A and B and color them with the deck accents. Keep the rail legible in a
  dim room and the entire strip easy to grab. Use the same grip and rail in Blend and Cut modes.
- The decks sit either side of the mixer. The master column separates the channel strips.
  Use a short-height layout to keep the crossfader in reach on smaller Windows displays.
- Jog platter: a matte face with a position mark and a distinct rim. Use the marker to give
  immediate feedback while grabbing or nudging. Show the Vinyl/CDJ mode next to the platter.
  See the gesture and reuse decisions in [PLAN.md](PLAN.md#4-phase-plan).
- Status pills: 24 px tall, `--surface-2`, coloured dot for state.
- Every control has a visible focus ring (`--lumen`, 2 px, offset 2 px) and an accessible name.

## Motion

- UI state changes: 120 ms ease-out (colour, opacity). Panels, dialogs and the title of a loaded track: 180 ms, by
  `rise` and `slideIn` in `src/lib/motion.ts`. A pad that takes a hot cue: 260 ms, by `pulse`.
- The splash lasts about a second, or until the engine is ready. A key or click ends it.
- Nothing that represents audio animates with CSS or Anime.js; audio-synced visuals are drawn
  with `requestAnimationFrame` from interpolated engine time.
- `prefers-reduced-motion`: disable non-essential transitions.
