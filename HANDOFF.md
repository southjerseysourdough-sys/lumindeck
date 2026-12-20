# Handoff

Rolling status note between agents (Claude Code and Codex). Replace the "Current state" section at
the end of every session; keep it short. Rules are in [AGENTS.md](AGENTS.md), decisions in
[PLAN.md](PLAN.md).

## Current state (2026-12-20, written by Claude Code)

**Phase:** phase 1 (Foundation) is built and committed on branch `phase-1-foundation`. It is
**not merged or tagged**: the merge rule needs green CI, and CI needs a GitHub repo the owner has
not approved yet.

**What works**

- One deck: load (file dialog or drag and drop), eject, play/pause, return to start, seek by
  click, drag or arrow keys. Click-free gain ramps on every transport change.
- Engine (`crates/engine`): cpal output on the default device, rtrb command queue, chunked track
  buffer that plays while decoding, symphonia decode plus rubato resample on a worker, Arcs freed
  on a gc thread, seqlock deck snapshots, callback timing counters and a health rule
  (`EngineStats::healthy`).
- Tauri shell (`src-tauri`): commands, a 60 Hz state channel, IPC contract
  (`src/lib/ipc-contract.json`, regenerate with `UPDATE_IPC_CONTRACT=1 cargo test -p lumindeck`).
- UI (`src`): React 19, Tailwind v4, shadcn primitives, tokens from DESIGN.md v0, engine status
  dot and stats panel.
- Fixture generator: `npm run fixtures` writes tones, click tracks and chord progressions to
  `fixtures/audio/` (git ignored).
- CI workflow in `.github/workflows/ci.yml` (Windows and macOS, plus cargo-deny). Not run yet.

**How to check locally** (prepend `$HOME/.cargo/bin` to PATH until the old Rust MSI is removed)

- `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`
- `cargo test --workspace --all-features`
- `cargo test --release -p lumindeck-engine --test deadline -- --nocapture`
- `cargo run --release -p lumindeck-engine --example soak -- 30` (device soak, plays silence)
- `npm run tauri:dev` (debug build with the allocation guard)

**Gotchas found this session**

- Zustand selectors must not return a new object per call (`?? {...}` fallback caused an infinite
  render loop). Use a module-level constant or `useShallow`. A render test now covers it.
- `assert_no_alloc` compiles out of release builds; allocation tests are debug only.
- WASAPI shared mode ignores the requested buffer size (device period is used).
- Testing Library needs an explicit `cleanup()` in `afterEach` (Vitest globals are off).

**Blocked on the owner (do not work around these)**

1. Old Rust 1.94 MSI is ahead of rustup's 1.100.1 on PATH. Uninstall it with admin rights.
2. Approval to create a private GitHub repo `lumindeck` and push. Needed for CI, then merge to
   main and tag v0.1.0.
3. License approvals: Unicode-3.0 (already allowed in `deny.toml`, marked pending, Tauri needs
   it), CC0-1.0 (`notify`, phase 5), React Bits (Commons Clause, phase 8).

## Next steps

1. After the repo is approved: push `main` and `phase-1-foundation`, fix anything CI finds, merge,
   tag `v0.1.0`.
2. Phase 2 (`phase-2-mixer`): second deck, `crates/dsp` with EQ and filters, mixer, crossfader,
   headphone cue, WASAPI exclusive mode for low buffers. See PLAN.md section 4.

## Session log

| Date       | Agent       | Summary                                                              |
| ---------- | ----------- | -------------------------------------------------------------------- |
| 2026-12-20 | Claude Code | Environment check, git and tooling setup, PLAN.md, handoff files.    |
| 2026-12-20 | Claude Code | Recorded decision to keep Lumindeck separate from J0SHstudio.        |
| 2026-12-20 | Claude Code | Phase 1 built: engine, Tauri shell, deck UI, fixtures, CI, licenses. |
