# Handoff

Rolling status note between agents (Claude Code and Codex). Replace the "Current state" section at
the end of every session; keep it short. Rules are in [AGENTS.md](AGENTS.md), decisions in
[PLAN.md](PLAN.md).

## Current state (2026-12-20, written by Codex)

**Phase:** Phase 1 is merged into `main` and tagged `v0.1.0` at `5e58553` in the private
repo. The first phase 2 mixer slice is on the local `phase-2-mixer` branch. Windows is the sole
target. [Phase 1 release CI](https://github.com/southjerseysourdough-sys/lumindeck/actions/runs/50699372451)

**Verified on Windows with Rust 1.100.1**

- Formatting, lint, typecheck, frontend tests, workspace Rust tests, clippy and release
  deadline test passed.
- The phase 1 30-minute default-device soak passed with zero overruns, xruns, errors and late callbacks.
  Worst gap was 13.9 ms against 31.4 ms queued. The final line is in [CHANGELOG.md](CHANGELOG.md).
- On phase 2, the Windows app loaded the generated 90 and 174 BPM click tracks into
  separate decks. Both played and drove their meters. Trim responded to keyboard and drag.
  With the crossfader fully B, lowering B's channel fader silenced the master meter while
  channel A continued playing. The release deadline benchmark missed zero blocks.
- The initial mixer has trim, channel faders, routing, Blend and Cut curves, master level and
  peak meters. It reuses Radix and adapts MixCN's Apache-2.0 knob interaction.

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

1. Read [docs/performance-ui.md](docs/performance-ui.md): the owner-approved plan for mixing and
   scratching with keyboard and mouse (grab-and-pull scratching, left-hand live keys, focus deck,
   live fader mode toggle). Build phase 2 against it.
2. Phase 2 remaining: turntable layout with engine-driven platters, focus deck, first live keys,
   EQ, filter, master limiter, pitch and tempo, WASAPI exclusive mode, then the scratch spike.
   Run the phase 2 device gate before asking to merge or tag.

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
