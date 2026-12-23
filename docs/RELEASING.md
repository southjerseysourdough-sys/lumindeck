# Releasing

## A release

1. Set the version in `package.json` and `Cargo.toml`, run `npm install --package-lock-only` and
   `cargo update --workspace --offline`.
2. Give it a section in `CHANGELOG.md`: `## [1.2.3] - 2027-01-31`.
3. Push the branch and wait until CI has passed on that commit. Then move `main` to it without a merge commit.
4. Tag that same commit `v1.2.3` and push the tag.

The tag starts `.github/workflows/release.yml`. It stops if the versions do not agree or if CI has not passed on
the commit. It builds the installer, installs it, starts the app, uninstalls it, and then publishes the installer
and its checksum with the changelog as notes. If a step fails, nothing is published.

## Signing the app

Not done yet, because it needs a certificate. Without one, Windows warns before the installer runs.

There are two separate signatures. This one tells Windows who made the app. The one for updates, below, tells the
app that an update is from you. One does not replace the other.

**Chosen on 2026-12-23: SignPath Foundation**, free for open source. Its
[conditions](https://signpath.org/terms) and where Lumindeck stands:

- [x] An open source license for everything, and no paid second license: MIT since 2026-12-23.
- [x] Built automatically from the public source, with an uninstaller.
- [x] A page called [code signing policy](CODE_SIGNING.md), linked from the README.
- [ ] Two-step login for everybody with write access to the repository.
- [ ] A reputation they can check. A new project is probably turned down, so apply once others use it.
- [ ] Ask them about `notify`: CC0-1.0 is free to use but not on the list of approved open source licenses.

Once accepted, and not before: put their sentence "Free code signing provided by SignPath.io, certificate by SignPath
Foundation" into the policy and link the policy from the release notes. Windows then names SignPath Foundation as the
publisher. If it does not work out, these are left:

- **A signing service**, such as Azure Artifact Signing: the key stays with the service. Set
  `bundle.windows.signCommand` in `src-tauri/tauri.conf.json` to its command line tool, with `%1` for the file, and
  put the login in GitHub secrets. Check first who may sign up and what it costs: it is billed by the month.
- **A certificate** from a certificate authority: the key comes on a hardware token or in the authority's cloud.
  With a token, builds are signed on the computer it is plugged into and not on GitHub.

A new certificate may still get a warning for a while, until enough people have installed the app. See
[Tauri's guide](https://v2.tauri.app/distribute/sign/windows/).

Never commit a certificate or key. `.gitignore` leaves out the usual endings.

## Updates from inside the app

Built and switched off. As long as `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` is empty, the app asks no
server for anything and shows nothing about updates. To switch it on:

1. Make a key pair, outside of the repository, and keep a copy of the private key and its password in a safe place.
   Without them, installed apps can never be updated again.

   ```powershell
   npx tauri signer generate -w $HOME\.tauri\lumindeck.key
   ```

2. Put the **public** key, as text, in `plugins.updater.pubkey`, and set `bundle.createUpdaterArtifacts` to `true`.
3. Decide where updates are kept, and put the address of `latest.json` in `plugins.updater.endpoints`. It has to be
   `https` and open to everybody. The release page is, as long as the repository is public:
   `https://github.com/southjerseysourdough-sys/lumindeck/releases/latest/download/latest.json`.
4. Add the private key and its password as the GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and give them to the step "Build the installer" as `env`.
5. With each release, publish the installer there together with a `latest.json`:

   ```json
   {
     "version": "1.2.3",
     "platforms": {
       "windows-x86_64": {
         "signature": "the text in the .sig file",
         "url": "https://example.com/Lumindeck_1.2.3_x64-setup.exe"
       }
     }
   }
   ```

6. The test `the_app_asks_nobody_while_there_is_no_key` in `src-tauri/src/updates.rs` then fails, and has done its
   duty: take it out.

Settings > Display then has "Look for updates". An update is not installed while a deck plays or a recording runs.
The versions that are out before this is switched on have to be updated by hand once.
