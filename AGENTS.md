# Agent Instructions

## Git & GitHub Authentication
- When pushing to GitHub (`origin`) or running authenticated git operations, use the `GITHUB_TOKEN` environment variable (falling back to `GITHUB_TOKEN` in `.env` if not set in the shell).
- Never trigger the interactive Git Credential Manager dialog, never write tokens into `.git/config` or remote URLs, and never print token values in logs or output.
- In PowerShell, authenticate a single `git` command with:
  ```powershell
  $token = $env:GITHUB_TOKEN
  $basic = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("x-access-token:$token"))
  git -c safe.directory='E:/Reiya Account Manager' -c credential.helper= -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $basic" push origin main
  ```

## Releases
- Releases are built, signed, and published by `.github/workflows/release.yml` whenever a `v*` tag (e.g. `v1.5.2`) is pushed.
- Before tagging, bump the version in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`, and add release notes to `CHANGELOG.md` and `src/data/changelog.ts`.
- Run `npm run check:i18n`, `npm run build`, `cargo clippy --lib --all-targets -- -D warnings`, and `cargo test --lib` before pushing.
