# Handoff

Rolling status note between agents (Claude Code and Codex). Replace the "Current state" section at
the end of every session; keep it short. Rules are in [AGENTS.md](AGENTS.md), decisions in
[PLAN.md](PLAN.md).

## Current state (2026-12-20, written by Claude Code)

**Phase:** pre phase 1. Repo setup and planning are done. No app code exists yet.

**Done**

- Environment checked (PLAN.md section 1). Node 24, gh, MSVC Build Tools 2022, Windows SDK and
  WebView2 are all present.
- `git init` on `main` in the project folder (local only, no remote).
- Repo config: `.gitignore`, `.gitattributes`, `.editorconfig`, `rustfmt.toml`, Prettier,
  ESLint flat config (typescript-eslint strict type checked), lefthook pre-commit hook, root
  `package.json` with format/lint scripts and pinned dev tools.
- Commit 1: `chore: project brief and repo setup`.
- PLAN.md written: architecture, dependency licenses (checked on crates.io/npm 2026-12-20),
  phase plan, risks, open questions. AGENTS.md and this file added.
- Decision: Lumindeck stays separate from J0SHstudio and is built fresh; no code is copied
  from J0SHstudio (AGPL). Reasons and reusable patterns are in PLAN.md section 2.6.

**Blocked on the owner (do not work around these)**

1. Old Rust 1.94 MSI is ahead of rustup's 1.100.1 on PATH. The owner needs to uninstall it with
   admin rights (PLAN.md section 1). Check `rustc --version` before building.
2. Approval to create a private GitHub repo `lumindeck` and push. Nothing has been pushed.
3. License approvals: CC0-1.0 (`notify`), transitive Unicode-3.0 / BSL-1.0 /
   CDLA-Permissive-2.0 / 0BSD, and React Bits (Commons Clause).

**Stopped here on purpose:** the brief says to stop after PLAN.md is committed so the owner can
review it. Do not start phase 1 until the owner says go.

## Next steps (once approved)

Phase 1 on branch `phase-1-foundation`, in the order listed in PLAN.md section 4:

1. Tauri 2 + React + Vite + Tailwind v4 + shadcn scaffold at the repo root; `APP_NAME` constant.
2. Cargo workspace (`src-tauri`, `crates/engine`, `crates/dsp`, `tools/fixtures`) and
   `rust-toolchain.toml`.
3. Engine skeleton: cpal output, rtrb queues, `assert_no_alloc` guard, underrun counters.
4. Decode and resample on a worker; one deck that loads, plays, pauses and seeks.
5. Fixture generator.
6. DESIGN.md v0.
7. CI workflow (Windows + macOS) with cargo-deny.
8. Dropout test and a manual 30 minute run.
9. CHANGELOG.md, THIRD_PARTY_LICENSES.md (cargo-about + generate-license-file), merge, tag v0.1.0.

## Session log

| Date       | Agent       | Summary                                                           |
| ---------- | ----------- | ----------------------------------------------------------------- |
| 2026-12-20 | Claude Code | Environment check, git and tooling setup, PLAN.md, handoff files. |
| 2026-12-20 | Claude Code | Recorded decision to keep Lumindeck separate from J0SHstudio.     |
