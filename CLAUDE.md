# Lumindeck

Professional desktop DJ app: Tauri 2, a Rust real time audio engine, and a React 19 + TypeScript + Tailwind v4 + shadcn/ui frontend. The full spec is in BRIEF.md. The current plan and decisions are in PLAN.md. Read both at the start of every session.

## Standing rules (apply every session)

* Quality over speed. No placeholder features, no fake UI, no buttons that do nothing.
* License rule: only MIT, Apache 2.0, BSD, ISC, Zlib or MPL 2.0 dependencies. No GPL, LGPL or AGPL code, and no code copied from GPL projects (Mixxx, aubio, Essentia, libKeyFinder, Rubber Band). Record every new dependency and its license in PLAN.md and keep THIRD_PARTY_LICENSES.md current.
* Audio thread: no allocation, no locks, no I/O, no logging, no unwrap. Talk to it only through lock free queues.
* The webview never touches audio samples. Audio synced visuals interpolate from engine position, rate and timestamp.
* No decorative WebGL or heavy effects on the main mixing screen.
* Never commit copyrighted music. Test audio comes from the fixture generator script.

## Git workflow

* Branch per phase (`phase-N-name`), small Conventional Commits, merge into main only when tests pass and CI is green, then tag the version.
* Ask before creating a GitHub repo, pushing, force pushing, rewriting history or deleting branches. The GitHub repo is public since 2026-12-22 (owner's decision): never commit an email address, a personal path or a key. Commits use GitHub's no-reply address.

## Environment

Windows is the sole target for development, testing, and releases. The platform decision in
[PLAN.md](PLAN.md) supersedes the original brief's macOS target.

## Before ending a work session

Run formatting, lint, typecheck and tests. Update CHANGELOG.md and PLAN.md if anything changed, commit, and tell me what is done and what is next.
