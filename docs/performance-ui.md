# Performance UI: mixing and scratching with keyboard and mouse

Decided with the owner on 2026-12-20. This is the target for the main mixing screen. Phases are in
[PLAN.md](../PLAN.md) section 4; tokens and visual rules are in [DESIGN.md](../DESIGN.md).

**Goal:** play two decks like a pair of turntables and a mixer with only a keyboard and a mouse.
The right hand holds the mouse and moves the record. The left hand works the crossfader, transport
and cues on the left side of the keyboard. Everything also works with both hands on the keyboard
for mixing, and with a laptop trackpad.

## Owner decisions

| Question                 | Decision                                                                    |
| ------------------------ | --------------------------------------------------------------------------- |
| Primary hardware         | Desktop keyboard and mouse. Laptop and trackpad must still work.            |
| Mouse hand               | Right. All live keys sit under the left hand.                               |
| How the mouse scratches  | Grab and pull: hold the button on a deck and pull the mouse like vinyl.     |
| Scratching with keys     | The arrows scratch, one stroke a key; the mouse is free for the crossfader. |
| Crossfader rest position | Both, switched live with one key (rest open for mixing, closed for cuts).   |

## 1. Screen layout

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ Top bar: name · engine health · output · focus deck · fader mode · ? for shortcuts    │
├──────────────────────────────────────────────────────────────────────────────────────┤
│ Deck A scrolling waveform (beat grid, centre playhead)                                │
│ Deck B scrolling waveform                                                             │
├────────────────────────────┬──────────────────────────┬──────────────────────────────┤
│ DECK A                     │  MIXER                   │                     DECK B   │
│ title · artist · BPM · key │  trim      trim          │ title · artist · BPM · key   │
│ elapsed / remaining        │  hi  mid  lo  (kills)    │ elapsed / remaining          │
│      ╭──────────╮   pitch  │  filter    filter        │ pitch   ╭──────────╮         │
│     │  PLATTER  │   fader  │  cue       cue           │ fader  │  PLATTER  │         │
│     │  (grab)   │    ▮     │  ▮ fader   ▮ fader  ▌▌    │   ▮    │  (grab)   │         │
│      ╰──────────╯          │       meters             │         ╰──────────╯         │
│ CUE  PLAY  SYNC  overview  │  ◀═══ crossfader ═══▶    │ overview  SYNC  PLAY  CUE    │
│ hot cues 1–8 · loops       │  curve · mode · master   │ hot cues 1–8 · loops         │
├────────────────────────────┴──────────────────────────┴──────────────────────────────┤
│ Library (phase 5, collapsible)                                                        │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

- Decks mirror each other around the mixer, like two turntables either side of a mixer. Pitch
  faders sit on the outer edge, as on a real turntable.
- The **focused deck** has a lumen outline and its letter is lit in the top bar. Keys act on it
  (section 3). Grabbing a platter or clicking a deck focuses it.
- The platter is the largest target on each deck (at least 260 px). It shows a position marker
  and label that rotate from the engine position (33⅓ rpm look), so it is a real readout before
  scratching exists, not decoration. When grabbed it shows a hand state and the stroke direction.
- The **fader mode** (rest open / rest closed) is shown large beside the crossfader and in the top
  bar, because pressing a cut key in the wrong mode is the costliest mistake.
- Window minimum stays 1100 × 700. Below about 1300 px wide the platters shrink before anything
  else does.

## 2. Mouse

### Scratching: grab and pull (vinyl mode)

1. Press and hold the left button on a deck's platter. The deck takes focus, the pointer locks
   (cursor hidden, `requestPointerLock` with `unadjustedMovement: true` so OS acceleration does
   not bend strokes), and the record stops under your hand.
2. Pull the way the record should turn. The side you took hold of decides: on the right of the record down is
   forward, on the left up is, at the top right is. Too close to the middle to tell, up is forward.
   Record travel follows mouse travel 1:1 in time, so a fast stroke is a fast scratch. A
   still mouse is a held record.
3. Let go. The record picks up its momentum and the motor brings it back to play speed. Let go
   during a fast back stroke and it carries on as a backspin, then the motor pulls it round.
4. Any of these release the record safely: button up, Esc, pointer lock lost, window blur, or
   the app losing focus. The deck returns to the play or pause state it had before the grab.

Settings (the record button in the top bar): direction (with the record by default, up and down or left and right as options), sensitivity as "platter
degrees per 100 counts" with a test pad, and motor start time. Starting value: 100 counts is
45° of platter, about 0.23 s of audio at 33⅓ rpm. Tuned in listening tests.

A trackpad works the same way: press, drag, release. Pointer lock still applies.

### Other mouse actions

| Action                             | Result                                                      |
| ---------------------------------- | ----------------------------------------------------------- |
| Wheel over a deck                  | Nudge (4 percent) while scrolling; 20 ms steps when paused. |
| Drag a knob vertically             | Adjust. Shift+drag for fine. Double-click resets.           |
| Wheel over the crossfader          | Steps of 2 percent of its travel; Shift for a quarter.      |
| Drag a fader or pitch              | Adjust (Radix Slider).                                      |
| Drag the crossfader                | Follows from where it was taken. Shift+drag for fine.       |
| Double-click the crossfader's cap  | To the center.                                              |
| Click overview waveform            | Seek (existing position bar behaviour).                     |
| Wheel over the scrolling waveforms | Zoom both decks, 2 to 32 seconds across.                    |
| Hold a cue pad                     | Same as its key. Right-click clears it.                     |
| Click a deck's trim                | Set the channel trim so the track matches others.           |
| Click a deck's key                 | Switch both decks between Camelot and note names.           |

CDJ mode (per deck, on the switch beside the platter): the platter face nudges instead of grabbing,
for mixers who never scratch. In vinyl mode the rim nudges. A nudge follows how fast the hand moves
and ends when it rests; on a stopped deck the pull moves the track in fine steps. It uses the same
stroke direction and sensitivity as scratching.

## 3. Keyboard

Keys use `KeyboardEvent.code` (physical position), so the layout stays put on AZERTY and other
layouts. Auto-repeat events are ignored. Held keys are released when the window loses focus.

**The focus rule:** a plain key acts on the focused deck. **Shift + the same key acts on the
other deck.** One map to learn, both decks in reach of the left hand.

### Left hand: live keys

| Key      | Action                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `F`, `D` | **Cut** (held): flips whether the focused deck is heard. Two keys so two fingers can alternate for fast transforms and flares. |
| `G`      | **Fader mode** toggle: rest open (hold cut to silence) / rest closed (hold to open).                                           |
| `Space`  | Play / pause.                                                                                                                  |
| `A`      | Cue (CDJ behaviour: paused sets cue, held previews, playing returns to cue).                                                   |
| `S`      | Sync on/off: follow the tempo and beat of the leading deck.                                                                    |
| `Z`, `X` | Crossfader glides toward A / toward B while held.                                                                              |
| `C`      | Crossfader to centre.                                                                                                          |
| `V`, `B` | Spinback / brake. Again before the record stands still: pick it up.                                                            |
| `Y`      | Reverse on/off.                                                                                                                |
| `Q`      | Loop on/off, 4 beats unless changed. `W`, `E`: halve / double. `R`: back into the last loop, or out of it.                     |
| `T`      | Roll: loops while held, then carries on where the track would be.                                                              |
| `1`–`4`  | Hot cues 1–4 (Ctrl+key clears). An empty one saves the loop that is on, or the place.                                          |
| `` ` ``  | Swap focus to the other deck.                                                                                                  |
| `L`      | Library in place of the mixer and turntables. In its list, up, down and Enter browse and load.                                 |
| `Esc`    | Release everything: grabbed record, held cuts, pointer lock.                                                                   |

**In the track list:** `Alt+0` to `Alt+5` rate the selected track, `Alt+P` puts it in Prepare or takes it
out. In a crate `Alt+↑` and `Alt+↓` move it and `Delete` takes it out. Every other key plays on.

**How cuts work.** The crossfader has a resting position you set with the mouse or `Z X C`. In
rest open, holding a cut key moves the fader to the far end, silencing the focused deck; release
goes back to rest. In rest closed, the fader rests silenced and holding a cut key opens the
focused deck. The engine applies the move with its short gain ramp (2 ms), so cuts are instant
but never click.

### Right hand: mixing posture (when it leaves the mouse)

| Key                  | Action                                                                      |
| -------------------- | --------------------------------------------------------------------------- |
| `5`–`8`              | Hot cues 5–8                                                                |
| `I`, `O`             | Loop in / loop out                                                          |
| `P`                  | Snap on/off: cues, loops and hot cue jumps stay on the beat                 |
| `←` `↓`, Num `4` `2` | Scratch: pull the record back, let go: back                                 |
| `→` `↑`, Num `6` `8` | Scratch: push it ahead, let go: back                                        |
| `;` / `'`            | Jump back / ahead by the loop length                                        |
| `PgUp` / `PgDn`      | Channel fader up / down (Shift: other deck)                                 |
| `[` / `]`            | Pitch bend down / up while held (4 percent)                                 |
| `-` / `=`            | Pitch fader step down / up; hold to run                                     |
| `H`, `J`, `K`        | Low, mid, high kill (toggle)                                                |
| `N` / `M`            | Filter toward low pass / high pass while held; stops at off on the way back |
| `,` / `.`            | Effect unit 1 / 2 on or off                                                 |
| `/`                  | All keys: see what each one does, and change it                             |

**How the scratch keys work.** A key moves the record one stroke away from where it was taken and holds it there; the
latest key decides. When the last key comes up, the record goes back to that place and the hand lets go, so one key
makes both halves of a scratch and nothing drifts. The engine makes the movement (`ScratchStroke`, `stroke.rs`): the
speed swells and fades along a cubic, and a stroke that is cut short turns round from the speed it has. On the way
back into a playing deck it ends at the speed of the motor. Length (0.25 s of music) and top speed (3 times normal) are
in the platter settings. Keys do not move the focus. While the mouse is held on a control, the arrows scratch and do
not move it.

**How a fast record sounds.** Above 1.1 times normal speed `stylus.rs` filters out what would end up above the range of
the sound card. Below half speed the record gets quieter.

This is the map as delivered. Every key except `Esc` can be changed in the overlay; the table is
`COMMANDS` in `src/lib/performance/keymap.ts`. `Enter`, `Tab` and the modifier keys stay with the screen.

## 4. Engine and timing requirements

- **Latency budget.** Scratching needs about 10 ms or less from hand to ear. WASAPI shared mode
  measured about 31 ms on the dev machine, so **scratch tuning waits on WASAPI exclusive mode**
  (phase 2). Measured there: 8 ms at a 3 ms buffer, 11 ms at 5 ms, 42 ms in shared mode. Shared mode
  still works, it just feels late.
- **Scratch input path.** `pointerrawupdate` deltas with their timestamps go to Rust as
  `ScratchMove { deck, delta_turns, at }`. If 1000 Hz mice flood IPC, batch every 2 to 4 ms;
  measure first (risk R2). The engine keeps a target record position, follows it with a
  critically damped filter, and reads the track at the resulting signed rate with cubic
  (later windowed sinc) interpolation.
- **Motor model.** Grab disengages the motor (slipmat: the platter spins under a held record).
  Release keeps the record's velocity, and slip friction pulls it toward play speed. Backspins
  and quick release-to-play both fall out of the same physics. Spinback and brake are scripted
  uses of the same model.
- **Cuts.** `Crossfader { position }` already exists. Cut keys send a target position, never a
  sequence of steps. The mixer's 96-frame ramp (2 ms at 48 kHz) stays the cut time.
- **Keyboard rollover.** Cheap keyboards drop some 3 to 4 key combinations. Check D+F+Space+Shift
  on real keyboards; the overlay shows which keys the app sees.

## 5. Build order

| When                       | Work                                                                                                                                                                                                      |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 2 (now)              | Turntable layout. Engine-driven platter readout. Focus deck. Keys: play, focus swap, crossfader `Z X C`, cuts `D F`, fader mode `G`, `Esc`. Pitch fader and bend with pitch/tempo. WASAPI exclusive mode. |
| Phase 2 end: scratch spike | Grab and pull, pointer lock, motor model, release, backspin. Measure input to audio latency. Proves the feel early; tuning continues in phase 4.                                                          |
| Phase 3                    | Waveforms fill the top band.                                                                                                                                                                              |
| Phase 4                    | Scratch tuning and settings, cue, spinback, brake, hot cues, loops, sync keys, CDJ mode.                                                                                                                  |
| Phase 7                    | Remapping, profiles, MIDI learn, full overlay.                                                                                                                                                            |

## 6. How we know it works

- Unit tests: key map dispatch (focus rule, Shift for the other deck, repeat ignored, release on
  blur), cut logic in both fader modes, gesture release on every exit path.
- Engine tests with fixtures: a scripted forward and back stroke returns to the same track
  position; release-to-play reaches play speed; a backspin decays and recovers; cuts are click
  free (no sample step above a threshold).
- Measured: input to audio latency for a cut and a stroke, on shared and exclusive output.
- Listening tests recorded in CHANGELOG: baby scratch, forward, chirp, transform, flare, backspin.
