# Lumindeck: agent instructions

This file is for any coding agent working in this repo (Codex reads it automatically; Claude Code
reads CLAUDE.md, which carries the same rules). Keep the two in sync: if you change a rule in one,
change it in the other.

Lumindeck is a professional desktop DJ app: Tauri 2, a Rust real time audio engine, and a
React 19 + TypeScript + Tailwind v4 + shadcn/ui frontend.

## Read first, every session

1. [BRIEF.md](BRIEF.md): the full product spec. Do not edit it.
2. [PLAN.md](PLAN.md): architecture, dependency list with licenses, phase plan, risks, open
   questions. This is the source of truth for decisions.
3. [HANDOFF.md](HANDOFF.md): where the last agent stopped and what is next.

## Standing rules

- Quality over speed. No placeholder features, no fake UI, no buttons that do nothing. If a
  feature is not done, it is not in the UI.
- **License rule:** only MIT, Apache 2.0, BSD, ISC, Zlib or MPL 2.0 dependencies. No GPL, LGPL or
  AGPL code, and no code copied from GPL projects (Mixxx, aubio, Essentia, libKeyFinder,
  Rubber Band, Tracktion Engine, JUCE). Before adding any dependency, check its license and recent
  maintenance, record both in PLAN.md section 3, and keep THIRD_PARTY_LICENSES.md current.
  Anything else (CC0, Unicode-3.0, Commons Clause, etc.) needs the owner's approval first; see
  PLAN.md section 6.
- **Audio thread:** no allocation, no locks, no I/O, no logging, no `unwrap`/`expect`/panics.
  Talk to it only through lock free queues (rtrb). Deallocate off the audio thread.
- The webview never touches audio samples. Audio synced visuals interpolate from engine position,
  rate and timestamp.
- No decorative WebGL or heavy effects on the main mixing screen.
- Never commit copyrighted music or any audio file. Test audio comes from the fixture generator
  (`tools/fixtures`, output in the git ignored `fixtures/audio/`).
- TypeScript strict, no `any`, ESLint clean. Rust: clippy `-D warnings` clean, rustfmt.
- When there is a real choice between two good approaches, pick one, write the reason in PLAN.md
  section 2.5, and move on. Stop and ask only for things that are hard to undo.

## Git workflow

- Branch per phase: `phase-1-foundation`, `phase-2-mixer`, ... Small Conventional Commits
  (`feat`, `fix`, `chore`, `refactor`, `test`, `docs`, `perf`).
- Merge into `main` only when the phase is complete, tests pass and CI is green; then tag
  `v0.N.0`.
- Ask the owner before creating a GitHub repo, pushing, force pushing, rewriting history or
  deleting branches. The GitHub repo is public since 2026-12-22 (owner's
  decision): never commit an email address, a personal path or a key. Commits use GitHub's no-reply address.
- A lefthook pre-commit hook runs Prettier, ESLint and rustfmt on staged files. Do not bypass it
  with `--no-verify`.

## Environment notes (Windows)

- Windows is the sole target for development, testing, and releases. The platform decision in
  [PLAN.md](PLAN.md) supersedes the original brief's macOS target.
- Use rustup's toolchain (stable, pinned by `rust-toolchain.toml` from phase 1). An old Rust MSI
  may still shadow it on PATH; run `rustc --version` and expect 1.100 or newer.
- TypeScript is pinned to 6.0.x because typescript-eslint does not support 7 yet.
- npm 11 blocks dependency install scripts by default; the root `prepare` script installs the
  lefthook hook.

## Before ending a work session

Run formatting, lint, typecheck and tests (`npm run format:check`, `npm run lint`, typecheck,
`cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`, frontend tests once they exist).
Update CHANGELOG.md and PLAN.md if anything changed, update HANDOFF.md with where you stopped and
what is next, commit, and report what is done and what is next.
