# Handoff

Rolling status note between agents (Claude Code and Codex). Replace the "Current state" section at
the end of every session; keep it short. Rules are in [AGENTS.md](AGENTS.md), decisions in
[PLAN.md](PLAN.md).

## Current state (2026-12-23, written by Claude Code)

**Phase:** v1.1.0. All nine phases are built. The repository is public. The owner tests it with real music. MIDI is
untested on hardware. Windows is the sole target.

**Built this session:** scratching reworked on the branch `scratch-feel`, not released. Keys make one shaped stroke and
bring the record back; the mouse turns the record the way it is pulled; fast playback is filtered. Measured in the real
app: both keys reach 3 times speed and return to the same place. Nobody has judged it by ear yet. Tunables:
`strokeLength` and `strokeSpeed` (`stores/platter.ts`), `FULL_VOLUME_SPEED` and `HAND_HZ` (`platter.rs`). v1.1.0 is
published and installed on the owner's computer.

**How to check locally** (prepend `$HOME/.cargo/bin` to PATH until the old Rust MSI is removed)

- `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`
- `cargo test --workspace --all-features`
- `cargo test --release -p lumindeck-engine --test deadline -- --nocapture`
- `npm run fixtures`, then `npm run tauri:dev` (manual smoke test with the allocation guard)
- `cargo run --release -p lumindeck-engine --example soak -- 30` (plays silence). Run the
  full soak for a required phase gate or a change that could affect device dropouts.

**Gotchas**

- Never select a whole engine object in a component that draws controls. Engine updates arrive 60
  times a second and each one would render it, which delays the mouse. Select the value you draw.
- Input that must be fast is handled in the capture phase and sent before any store changes. React
  renders between the capture and bubble phases.
- Restart the dev app before a scripted check if the page was hot-patched: the script and the UI
  would otherwise hold two copies of the same store.
- `tests/formats.rs` needs ffmpeg on PATH. Without it the test is skipped locally and fails in CI.
- Timing tests must run at audio thread priority, or Windows moves them to the slow cores.
- The dev machine's default output reports 8 channels, so outputs 3/4 are offered there although
  nothing is connected to them.
- To drive the real app from a script, start it with
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` and connect over the
  DevTools protocol. Frame rates measured in an embedded browser pane are throttled and mean
  nothing.
- Zustand selectors must not return a new object per call (`?? {...}` fallback caused an infinite
  render loop). Use a module-level constant or `useShallow`. A render test now covers it.
- `assert_no_alloc` compiles out of release builds; allocation tests are debug only.
- The deadline benchmark runs only in release. The initial macOS CI run reported nine deadline
  misses while running it in the debug workspace suite.
- Raise `VERSION` in `crates/analysis` when the analysis gives different results, or files analysed
  before keep their old ones. Schema changes are new steps at the end of `STEPS` in
  `crates/library/src/schema.rs`; never edit a step that has shipped.
- The turntable takes the height the page has left (`--around` in `gear.css`). Adding a row to the
  deck means raising it; check window heights from 700 to 900.
- WASAPI shared mode ignores the requested buffer size (device period is used).
- Testing Library needs an explicit `cleanup()` in `afterEach` (Vitest globals are off).
- The engine stats reset clears dropout diagnostics and peak load. The callback total keeps
  counting from app startup.
- To try the app without touching the owner's library, run `tauri dev` with
  `--config '{"identifier":"com.lumindae.lumindeck.check"}'`. It then keeps its own data folders.
- To regenerate the IPC contract, run `UPDATE_IPC_CONTRACT=1 cargo test -p lumindeck` in bash.

**Test note:** jsdom lacks `ResizeObserver`, which Radix Slider needs. `src/test/setup.ts`
provides an inert stub for every Vitest run.

**Blocked on the owner (do not work around these)**

1. Old Rust 1.94 MSI is ahead of rustup's 1.100.1 on PATH. Uninstall it with admin rights.
2. License approval: React Bits (Commons Clause, phase 8). Unicode-3.0 was approved on 2026-12-20 and
   CC0-1.0 for `notify` only on 2026-12-22. Keep `notify` at 8: 9 brings in `xxhash-rust` (BSL-1.0).

## Next steps

1. Owner, by ear and hand: EQ, kills, filter, scratching, exclusive mode, bend, key lock, and the
   headphones through a splitter cable or a four-output interface. Tunables: `LOW_MID_HZ` and
   `MID_HIGH_HZ` (`eq.rs`), `STAGE_Q` (`filter.rs`), `HAND_HZ`, `MOTOR_TAU_S`,
   `DEFAULT_FEEL` (`scratch.ts`), `NUDGE_SHARE` and `SEARCH_SHARE` (`nudge.ts`), `DEFAULT_PLATTER`
   (`stores/platter.ts`) and `BEND` (`pitch.ts`).
2. Owner: load real tracks and compare BPM, grid and key with what you know. Since 1.0.1 the BPM
   is measured on real songs too, grid and key only on synthetic ones. Tunables are the constants at the top of `grid.rs` and `bars.rs`.
3. Owner, by ear: the effects with real music. Tunables are the constants in `crates/dsp/src/fx.rs`.
4. When there is a MIDI controller (the owner has none): try it, and take the note about it out of the changelog of the next release. Only a simulated one was used so far (open the keys with `/`, then "MIDI
   controller"). Check that it is found, learns, scratches, and comes back after it was unplugged.
5. **Next session starts here:** how the new scratching feels to the owner. v1.1.0 is installed on their computer. How to release is in `docs/RELEASING.md`.
6. Signing: the owner chose SignPath Foundation. What is missing is ticked off in `docs/RELEASING.md`. Lumindeck is MIT.
7. Owner: listen to the app with Narrator (Ctrl+Win+Enter). Only the accessibility tree was checked.

## Session log

| Date       | Agent       | Summary                                                                                                       |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------- |
| 2026-12-20 | Claude Code | Environment check, git and tooling setup, PLAN.md, handoff files.                                             |
| 2026-12-20 | Claude Code | Recorded decision to keep Lumindeck separate from J0SHstudio.                                                 |
| 2026-12-20 | Claude Code | Phase 1 built: engine, Tauri shell, deck UI, fixtures, CI, licenses.                                          |
| 2026-12-20 | Codex       | Passed the full soak and native smoke test, fixed lint and seek slider accessibility.                         |
| 2026-12-20 | Codex       | Created the private GitHub repo, pushed both branches and recorded Unicode-3.0 approval.                      |
| 2026-12-20 | Codex       | Focused release and build CI on Windows at the owner's direction.                                             |
| 2026-12-20 | Codex       | Planned crossfader and jog gestures and reviewed reusable mixer UI code.                                      |
| 2026-12-20 | Codex       | Merged and tagged phase 1, then built and smoke-tested the first Windows mixer slice.                         |
| 2026-12-20 | Claude Code | Codex stopped mid-session; added a ResizeObserver test stub and committed the mixer slice.                    |
| 2026-12-20 | Claude Code | Planned the performance UI with the owner: docs/performance-ui.md.                                            |
| 2026-12-20 | Claude Code | Committed and pushed the Codex mixer slice; planned the performance UI.                                       |
| 2026-12-20 | Claude Code | Built turntable layout, live keys, turntable physics and grab-and-pull scratching.                            |
| 2026-12-22 | Claude Code | Built the photo-real turntable (deck A) and strip (channel A), pitch fader and 33/45.                         |
| 2026-12-22 | Claude Code | Applied the look everywhere; added EQ with kills, filter, limiter and their keys.                             |
| 2026-12-22 | Claude Code | Added exclusive output, bend and fader keys, key lock, headphone cue and format checks.                       |
| 2026-12-22 | Claude Code | Started phase 3: waveforms, then BPM, beat grid, bars and key.                                                |
| 2026-12-22 | Claude Code | Merged phase 2 into main and tagged v0.2.0.                                                                   |
| 2026-12-22 | Claude Code | Finished phase 3: loudness matching and the analysis cache.                                                   |
| 2026-12-22 | Claude Code | Merged v0.3.0. Started phase 4: cue, hot cues, loops, beat jump, sync.                                        |
| 2026-12-22 | Claude Code | Built the rest of phase 4: snap, saved loops, motor effects, CDJ mode, platter settings.                      |
| 2026-12-22 | Claude Code | Released v0.4.0. Started phase 5: folders, track list, search, loading, folder watching, background analysis. |
| 2026-12-22 | Claude Code | Phase 5: mixing hints, filters, rating, crates, prepare, history, moved files, covers.                        |
| 2026-12-22 | Claude Code | Released v0.5.0. Started phase 6: recording to WAV and FLAC, and the effects.                                 |
| 2026-12-22 | Claude Code | Finished phase 6: effect keys and the stress test. Released v0.6.0.                                           |
| 2026-12-22 | Claude Code | Started phase 7: changeable keys, MIDI learn, jog wheels, mapping files, waveform colours, faster CI.         |
| 2026-12-22 | Claude Code | Started phase 8: contrast, targets, empty states, engine stats in view.                                       |
| 2026-12-22 | Claude Code | Finished building phase 8: welcome, splash, motion, settings window, icon, accessibility.                     |
| 2026-12-22 | Claude Code | Released v0.8.0 with phases 7 and 8.                                                                          |
| 2026-12-22 | Claude Code | Built phase 9: installer, release workflow, updater without a key, README, close question, crash log.         |
| 2026-12-22 | Claude Code | Made the repository public with a clean history. Released v0.9.0 and v1.0.0.                                  |
| 2026-12-23 | Claude Code | Fixed songs without a BPM, found with the owner's own library. Released v1.0.1.                               |
| 2026-12-23 | Claude Code | Made Lumindeck open source (MIT) and wrote the code signing policy for SignPath.                              |
| 2026-12-23 | Claude Code | Scratching with the arrow keys, a precise crossfader, Keybindings page. Version 1.1.0.                        |
| 2026-12-23 | Claude Code | Reworked scratching: shaped key strokes, mouse along the record, filter for fast playback.                    |
