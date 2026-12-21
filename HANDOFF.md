# Handoff

Rolling status note between agents (Claude Code and Codex). Replace the "Current state" section at
the end of every session; keep it short. Rules are in [AGENTS.md](AGENTS.md), decisions in
[PLAN.md](PLAN.md).

## Current state (2026-12-20, written by Claude Code)

**Phase:** Phase 1 is merged into `main` and tagged `v0.1.0`. Phase 2 continues on
`phase-2-mixer`: the mixer slice (Codex) plus the performance slice from
[docs/performance-ui.md](docs/performance-ui.md). Windows is the sole target.

**Built this session (all checks green, not yet pushed)**

- Turntable layout with engine-driven platters and the keyboard focus deck.
- Live keys: Space, Shift+Space, `, D/F cut, G fader mode, Z/X glide, C centre, Esc. Logic is in
`src/lib/performance/`, state in `src/stores/performance.ts`, the window listener in
`src/hooks/use-performance-keys.ts`.
- The crossfader now goes through the performance store (`startCrossfaderSync`), which sends
  every change in order. Do not coalesce it again: a quick cut tap must reach the engine.
- Engine turntable physics in `crates/engine/src/platter.rs`, wired into `renderer.rs`. New
  commands SetPitch, ScratchGrab, ScratchMove, ScratchRelease are covered by the
  allocation-free test. The release deadline benchmark still misses zero blocks.
- Grab-and-pull scratching on the platter (`src/hooks/use-scratch-gesture.ts`), sent through
  `ScratchLink`, which merges movement while a send is in flight.
- Native smoke test: layout, focus ring, top-bar chips and the fader mode toggle work in the
  dev build. Scratching a loaded track by hand has not been tried yet.

**How to check locally** (prepend `$HOME/.cargo/bin` to PATH until the old Rust MSI is removed)

- `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`
- `cargo test --workspace --all-features`
- `cargo test --release -p lumindeck-engine --test deadline -- --nocapture`
- `npm run fixtures`, then `npm run tauri:dev` (manual smoke test with the allocation guard)
- `cargo run --release -p lumindeck-engine --example soak -- 30` (plays silence). Run the
  full soak for a required phase gate or a change that could affect device dropouts.

**Gotchas found this session**

- Zustand selectors must not return a new object per call (`?? {...}` fallback caused an infinite
  render loop). Use a module-level constant or `useShallow`. A render test now covers it.
- `assert_no_alloc` compiles out of release builds; allocation tests are debug only.
- The deadline benchmark runs only in release. The initial macOS CI run reported nine deadline
  misses while running it in the debug workspace suite.
- WASAPI shared mode ignores the requested buffer size (device period is used).
- Testing Library needs an explicit `cleanup()` in `afterEach` (Vitest globals are off).
- The engine stats reset clears dropout diagnostics and peak load. The callback total keeps
  counting from app startup.
- To regenerate the IPC contract, run `UPDATE_IPC_CONTRACT=1 cargo test -p lumindeck` in bash.

**Test note:** jsdom lacks `ResizeObserver`, which Radix Slider needs. `src/test/setup.ts`
provides an inert stub for every Vitest run.

**Blocked on the owner (do not work around these)**

1. Old Rust 1.94 MSI is ahead of rustup's 1.100.1 on PATH. Uninstall it with admin rights.
2. License approvals: CC0-1.0 (`notify`, phase 5) and React Bits (Commons Clause, phase 8).
   Unicode-3.0 was approved on 2026-12-20.

## Next steps

1. **Next session starts here:** the real-gear visual redesign in
   [DESIGN.md](DESIGN.md#visual-direction-real-gear-decided-2026-12-20). Build one photo-real
   top-down turntable and one mixer channel strip in the app, review with the owner, then roll
   it out.
2. Owner: load two fixtures, scratch by hand and report how it feels (sensitivity, smoothness,
   release, backspin). Tune `HAND_HZ`, `MOTOR_TAU_S` and `DEFAULT_DEGREES_PER_100_COUNTS`.
3. Check CI on `phase-2-mixer`: the run for `5899268` was still in progress after 18 minutes,
   which is unusually long.
4. WASAPI exclusive mode, then measure mouse-to-audio latency to close the scratch spike.
5. Phase 2 remaining: pitch fader UI and bend/step keys, EQ with kills, filter, master
   limiter, cue bus, remaining keys (cue, loops, hot cues). Run the phase 2 device gate before
   asking to merge or tag.

## Session log

| Date       | Agent       | Summary                                                                                    |
| ---------- | ----------- | ------------------------------------------------------------------------------------------ |
| 2026-12-20 | Claude Code | Environment check, git and tooling setup, PLAN.md, handoff files.                          |
| 2026-12-20 | Claude Code | Recorded decision to keep Lumindeck separate from J0SHstudio.                              |
| 2026-12-20 | Claude Code | Phase 1 built: engine, Tauri shell, deck UI, fixtures, CI, licenses.                       |
| 2026-12-20 | Codex       | Passed the full soak and native smoke test, fixed lint and seek slider accessibility.      |
| 2026-12-20 | Codex       | Created the private GitHub repo, pushed both branches and recorded Unicode-3.0 approval.   |
| 2026-12-20 | Codex       | Focused release and build CI on Windows at the owner's direction.                          |
| 2026-12-20 | Codex       | Planned crossfader and jog gestures and reviewed reusable mixer UI code.                   |
| 2026-12-20 | Codex       | Merged and tagged phase 1, then built and smoke-tested the first Windows mixer slice.      |
| 2026-12-20 | Claude Code | Codex stopped mid-session; added a ResizeObserver test stub and committed the mixer slice. |
| 2026-12-20 | Claude Code | Planned the performance UI with the owner: docs/performance-ui.md.                         |
| 2026-12-20 | Claude Code | Committed and pushed the Codex mixer slice; planned the performance UI.                    |
| 2026-12-20 | Claude Code | Built turntable layout, live keys, turntable physics and grab-and-pull scratching.         |
