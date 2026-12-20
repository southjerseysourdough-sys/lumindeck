# Handoff

Rolling status note between agents (Claude Code and Codex). Replace the "Current state" section at
the end of every session; keep it short. Rules are in [AGENTS.md](AGENTS.md), decisions in
[PLAN.md](PLAN.md).

## Current state (2026-12-20, written by Codex)

**Phase:** Phase 1 (Foundation) is verified locally on `phase-1-foundation`. The private
GitHub repo hosts `main` and `phase-1-foundation`. Green CI and owner approval are required for
merge and tag. Windows is the release target and the app build job in CI.
[Phase 1 CI runs](https://github.com/southjerseysourdough-sys/lumindeck/actions?query=branch%3Aphase-1-foundation)

**Verified on Windows with Rust 1.100.1**

- Formatting, lint, typecheck, frontend tests, workspace Rust tests, clippy and release
  deadline test passed.
- The 30-minute default-device soak passed with zero overruns, xruns, errors and late callbacks.
  Worst gap was 13.9 ms against 31.4 ms queued. The final line is in [CHANGELOG.md](CHANGELOG.md).
- `npm run tauri:dev` with `fixtures/audio/click_120bpm.wav` verified native file pick, play,
  pause, seek, eject and live stats, including resetting the dropout diagnostics.
- Fixed ESLint traversing Cargo output and the accessible seek slider keeping a stale value after
  eject. The seek slider regression test also covers track replacement.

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

**Blocked on the owner (do not work around these)**

1. Old Rust 1.94 MSI is ahead of rustup's 1.100.1 on PATH. Uninstall it with admin rights.
2. Approvals to merge, tag v0.1.0 and begin phase 2.
3. License approvals: CC0-1.0 (`notify`, phase 5) and React Bits (Commons Clause, phase 8).
   Unicode-3.0 was approved on 2026-12-20.

## Next steps

1. Verify the phase branch's latest CI run is green and get owner approval before merging or
   tagging `v0.1.0`.
2. Wait for owner approval to start phase 2 (`phase-2-mixer`). See PLAN.md section 4.
   The crossfader and scratch proposals and source candidates are in PLAN.md sections 3.2 and 4.

## Session log

| Date       | Agent       | Summary                                                                                  |
| ---------- | ----------- | ---------------------------------------------------------------------------------------- |
| 2026-12-20 | Claude Code | Environment check, git and tooling setup, PLAN.md, handoff files.                        |
| 2026-12-20 | Claude Code | Recorded decision to keep Lumindeck separate from J0SHstudio.                            |
| 2026-12-20 | Claude Code | Phase 1 built: engine, Tauri shell, deck UI, fixtures, CI, licenses.                     |
| 2026-12-20 | Codex       | Passed the full soak and native smoke test, fixed lint and seek slider accessibility.    |
| 2026-12-20 | Codex       | Created the private GitHub repo, pushed both branches and recorded Unicode-3.0 approval. |
| 2026-12-20 | Codex       | Focused release and build CI on Windows at the owner's direction.                        |
| 2026-12-20 | Codex       | Planned crossfader and jog gestures and reviewed reusable mixer UI code.                 |
