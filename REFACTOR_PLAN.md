# `git-tools` Umbrella Refactor Plan

> **Goal:** Establish `SimiaCryptus/git-tools` as the overarching umbrella repository that coordinates `git-untangle`, `gitscope`, and `git-fs-watcher` as peer submodules—so that `SimiaCryptus/git-untangle` has **zero submodules** and stands cleanly on its own as a pure-Rust workspace.

---

## 1. Motivation & Target Invariants

Currently, `tools/git-untangle` (`SimiaCryptus/git-untangle`) wears two conflicting hats:

1. **Core Rust workspace** (`commit-untangle-{core,git,llm,cli}` + `pgit`).
2. **Umbrella superproject** holding `gitscope` and `git-fs-watcher` as nested Git submodules, plus the combined installer (`install.sh`), cross-repo CI/release packaging, GitScope deployment wrapper (`deploy.sh`), Playwright E2E integration suite (`e2e/`), narrated demo pipeline (`demo/`), and Cognotik Tools portal metadata (`entry.json`, `COGNOTIK.md`, `logo.svg`, `model.js`).

This creates awkward circular ownership (a CLI repo owning a React PWA and an unrelated Linux `inotify` watcher as submodules, plus nested submodules inside `cognotik-sites/Tools`).

### Target Invariants

- **`git-untangle` has zero submodules** (no `.gitmodules`, no `gitscope/` or `git-fs-watcher/` entries, no Node.js requirement in its own CI).
- **`git-tools` is the single umbrella superproject** containing `git-untangle`, `gitscope`, and `git-fs-watcher` as peer submodules.
- **`git-untangle` remains independently buildable and testable** with `cargo test --workspace` and `cargo build --release --bins` (with `git-scope` gracefully supporting `--assets-dir` at runtime or `GITSCOPE_DIST_DIR` at compile time).
- **`git-tools` owns cross-component integration**: unified build/release archives (embedding `gitscope`'s server UI into `git-scope`), unified `install.sh`, `deploy.sh`, quality gate `scripts/check.mjs`, Playwright `e2e/` suite, `demo/` videos, and Cognotik Tools portal integration.

---

## 2. Repository Topology: Before vs. After

### Before (Current)

```mermaid
flowchart TD
    Tools["cognotik-sites/Tools"]
    GU["tools/git-untangle<br/>(Rust workspace + pgit + umbrella)"]
    GT["tools/git-tools<br/>(empty)"]
    GS["gitscope (submodule)"]
    GFW["git-fs-watcher (submodule)"]

    Tools --> GU
    Tools --> GT
    GU --> GS
    GU --> GFW
```

### After (Target)

```mermaid
flowchart TD
    Tools["cognotik-sites/Tools"]
    GT["tools/git-tools<br/>(Umbrella: install.sh, deploy.sh, CI/release,<br/>scripts/check.mjs, e2e/, demo/, entry.json)"]
    GU["git-untangle (submodule)<br/>Pure Rust workspace, ZERO submodules"]
    GS["gitscope (submodule)<br/>React/TS/Vite PWA + server UI"]
    GFW["git-fs-watcher (submodule)<br/>Linux Rust watcher + C-ABI FFI"]

    Tools --> GT
    GT --> GU
    GT --> GS
    GT --> GFW
```

> **Note on `Tools/.gitmodules`:** Once `git-tools` owns `git-untangle` as a submodule and takes over the Cognotik Tools portal entry, `tools/git-untangle` can be removed as a direct submodule of `Tools` (leaving only `tools/git-tools`)—unless you want both checked out side-by-side in `Tools/tools/` during transition. See [Section 6: Open Decisions](#6-open-decisions-to-confirm).

---

## 3. Component & File Ownership Matrix

| Asset / Responsibility                                                            | Current Location                             | Target Location                                                                    | Notes                                                                                                                                        |
| :-------------------------------------------------------------------------------- | :------------------------------------------- | :--------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust crates (`commit-untangle-*`)                                                 | `git-untangle/crates/`                       | `git-tools/git-untangle/crates/`                                                   | Stays in `git-untangle`                                                                                                                      |
| `pgit` crates (`pgit-core`, `pgit-cli`)                                           | `git-untangle/pgit/`                         | `git-tools/git-untangle/pgit/` _(Phase 1–5)_                                       | Optional Phase 6 extraction to its own repo/submodule                                                                                        |
| GitScope PWA & server UI                                                          | `git-untangle/gitscope/` (submodule)         | `git-tools/gitscope/` (submodule)                                                  | Promoted to peer submodule of `git-tools`                                                                                                    |
| `git-fs-watcher` + `git-watch` + C-ABI                                            | `git-untangle/git-fs-watcher/` (submodule)   | `git-tools/git-fs-watcher/` (submodule)                                            | Promoted to peer submodule of `git-tools`                                                                                                    |
| Umbrella installer (`install.sh`)                                                 | `git-untangle/install.sh`                    | `git-tools/install.sh`                                                             | Installs full suite (`git-*`, `pgit`, Linux `git-fs-watcher`/`git-watch`). `git-untangle/install.sh` slimmed to `git-untangle`-only binaries |
| GitScope deploy entrypoint (`deploy.sh`)                                          | `git-untangle/deploy.sh`                     | `git-tools/deploy.sh`                                                              | Delegates to `gitscope/scripts/deploy.sh`; remove from `git-untangle`                                                                        |
| Unified quality gate (`scripts/check.mjs`)                                        | `git-untangle/scripts/check.mjs`             | Split: `git-tools/scripts/check.mjs` + `git-untangle/scripts/check.mjs`            | `git-untangle` runs Rust gates only; `git-tools` runs all submodules                                                                         |
| CI workflow (`.github/workflows/ci.yml`)                                          | `git-untangle/.github/workflows/ci.yml`      | Split: `git-tools` (full suite) + `git-untangle` (Rust only)                       | `git-untangle` drops `submodules: recursive`, Node/Vite, and `git-fs-watcher`                                                                |
| Release workflow (`.github/workflows/release.yml`)                                | `git-untangle/.github/workflows/release.yml` | Split: `git-tools` (unified suite + embedded UI) + `git-untangle` (standalone CLI) | `git-tools` passes `GITSCOPE_DIST_DIR` when building `git-untangle`                                                                          |
| Playwright E2E integration tests (`e2e/`)                                         | `git-untangle/e2e/`                          | `git-tools/e2e/`                                                                   | Exercises `git-scope` + `gitscope` UI + `git-*` CLIs together                                                                                |
| Demo series & main video (`demo/`)                                                | `git-untangle/demo/`                         | `git-tools/demo/`                                                                  | Showcases the full suite (`GitScope`, `git untangle`, `mcs`, `review`, `chat`, `mcp`)                                                        |
| Cognotik Tools portal files (`entry.json`, `COGNOTIK.md`, `logo.svg`, `model.js`) | `git-untangle/`                              | `git-tools/`                                                                       | Registered in `Tools/manifest.json` and `Tools/deploy-all.sh`                                                                                |
| Core CLI docs (`docs/`, `design.md`, `algorithm.md`, `MCS-plan.md`)               | `git-untangle/`                              | `git-tools/git-untangle/`                                                          | Stays with `git-untangle`; `git-tools/README.md` links into each submodule                                                                   |

---

## 4. Technical Coupling Audit & Decoupling Strategy

An audit of `git-untangle`, `gitscope`, `git-fs-watcher`, and `Tools` identified **seven concrete coupling points** that must be updated cleanly:

### 4.1 `git-scope` Embedded UI Asset Bundling (`build.rs` & `scope.rs`)

- **Current:** `crates/commit-untangle-cli/build.rs` already checks `env::var_os("GITSCOPE_DIST_DIR")` first and only falls back to `manifest_dir.join("../../gitscope/dist-server")`.
- **Change in `git-untangle`:**
  - Keep `GITSCOPE_DIST_DIR` as the primary build-time hook.
  - Optionally update the fallback in `build.rs` to check `../../../gitscope/dist-server` (sibling layout inside `git-tools`) _or_ keep it purely opt-in via `GITSCOPE_DIST_DIR` so standalone builds never accidentally read outside the repo. (Explicit `GITSCOPE_DIST_DIR` is cleaner and more reproducible.)
  - Update the warning message in `crates/commit-untangle-cli/src/scope.rs:175` from:
    `run \`cd gitscope && npm run build:server\` and rebuild \`git-scope\``to:`pass --assets-dir <path> at runtime, or rebuild with GITSCOPE_DIST_DIR=<gitscope/dist-server> (or install via SimiaCryptus/git-tools)`.

### 4.2 Local & Release Builds of `git-fs-watcher`

- **Current:** `git-untangle/install.sh` (lines 580–605), `.github/workflows/ci.yml` (lines 47–56), and `.github/workflows/release.yml` (lines 52–58, 73–81) build `git-fs-watcher` on Linux and bundle `git-fs-watcher`, `git-watch`, `libgit_fs_watcher.{so,a}`, and `include/git_fs_watcher.h`.
- **Change:**
  - Remove all `git-fs-watcher` build/install/package logic from `git-untangle`.
  - Move that logic into `git-tools/install.sh`, `git-tools/.github/workflows/ci.yml`, and `git-tools/.github/workflows/release.yml`.
  - Note: `git-fs-watcher` already has its own independent CI/release workflows and `install.sh`; `git-tools` simply builds and bundles it alongside `git-untangle` and `gitscope`.

### 4.3 `deploy.sh` & `Tools/deploy-all.sh`

- **Current:**
  - `git-untangle/deploy.sh` delegates directly to `gitscope/scripts/deploy.sh`.
  - `Tools/deploy-all.sh` has:
    - Line 167: `gitscope) echo "${ROOT_DIR}/tools/git-untangle/gitscope/src/theme.themecad.js" ;;`
    - Line 220: `run_cmd "${ROOT_DIR}/tools/git-untangle" bash ./deploy.sh`
- **Change:**
  - Create `git-tools/deploy.sh` delegating to `gitscope/scripts/deploy.sh`.
  - Remove `git-untangle/deploy.sh`.
  - Update `Tools/deploy-all.sh` lines 13, 167, and 220 to point to `tools/git-tools/deploy.sh` and `tools/git-tools/gitscope/src/theme.themecad.js`.

### 4.4 Quality Gate (`scripts/check.mjs`)

- **Current:** `git-untangle/scripts/check.mjs` runs `fmt`, `clippy`, `test`, `gitscope:typecheck`, `gitscope:test`.
- **Change:**
  - `git-untangle/scripts/check.mjs`: keep only Rust gates (`fmt`, `clippy`, `test`).
  - `git-tools/scripts/check.mjs`: orchestrate gates across all three submodules:
    - `git-untangle:fmt`, `git-untangle:clippy`, `git-untangle:test`
    - `gitscope:typecheck`, `gitscope:test`
    - `git-fs-watcher:test` (Linux only, auto-skipped on non-Linux)

### 4.5 Playwright E2E Suite (`e2e/`)

- **Current:** `git-untangle/e2e/` references:
  - `e2e/worktreeDemo.ts`: `REPO_ROOT = path.resolve(import.meta.dirname, "..")`, searches `REPO_ROOT/target/{debug,release}` for `git-scope`, `git-untangle`, `git-mcs`, `git-review`, and clones `REPO_ROOT` to build the demo worktree (relying on `README.md`, `design.md`, `MCS-plan.md`, `docs/commands/*.md` existing in the cloned repo).
  - `e2e/fixtures/demoHarness.ts`: `TOKENS_CSS_PATH = path.join(REPO_ROOT, "gitscope", "src", "tokens.css")`, `repoUrl`, `installCmd`.
  - `e2e/package.json`: `"@cognotik/e2e-demo-kit": "file:../../../packages/e2e-demo-kit"` (relative depth is identical when moved from `Tools/tools/git-untangle/e2e` to `Tools/tools/git-tools/e2e`!).
- **Change when moving `e2e/` to `git-tools/e2e/`:**
  - Define two explicit roots in `worktreeDemo.ts`:
    - `UMBRELLA_ROOT = path.resolve(import.meta.dirname, "..")` (`git-tools/`)
    - `UNTANGLE_ROOT = path.join(UMBRELLA_ROOT, "git-untangle")`
  - `resolveBinDir()` checks `GIT_UNTANGLE_BIN_DIR`, then `UNTANGLE_ROOT/target/{debug,release}`.
  - `prepareDemoWorktree()` clones from `UNTANGLE_ROOT` (so `SED_TARGET_FILES` like `design.md`, `MCS-plan.md`, `docs/commands/*.md` still exist in the worktree!).
  - `TOKENS_CSS_PATH` resolves to `path.join(UMBRELLA_ROOT, "gitscope", "src", "tokens.css")`.
  - `DEMO_ROOT` / `SERIES_DIR` point to `UMBRELLA_ROOT/demo/`.
  - Update `repoUrl` and `installCmd` in `demoHarness.ts` to `SimiaCryptus/git-tools`.

### 4.6 Demo Showcase & Main Video (`demo/` & `demo/main-video/`)

- **Current:** `git-untangle/demo/` holds `demo.mp4`, `index.html`, `series/`, and `main-video/` (HyperFrames project).
- **Change:**
  - Move `demo/` to `git-tools/demo/`.
  - Update `demo/main-video/trailer.config.json` (brand/title/repo metadata as desired) and verify `render.sh` paths resolve relative to `git-tools/demo/main-video/`.
  - Note: `demo/main-video/.hyperframes/video-state.json` contains cached absolute paths to `git-untangle/demo/...`; re-run `npm run demo:main-video` (or clean `.hyperframes` cache) after the move so paths regenerate cleanly.

### 4.7 Cognotik Tools Portal (`Tools/`)

- **Current:** `Tools/manifest.json` points to `tools/git-untangle/entry.json`, generating `Tools/companion/git-untangle/` and `Tools/sitemap.xml` entries.
- **Change:**
  - Move `entry.json`, `COGNOTIK.md`, `logo.svg`, and `model.js` to `git-tools/`.
  - Regenerate `Tools/manifest.json`, `Tools/companion/`, and `Tools/sitemap.xml` using `Tools`'s existing build/sync scripts.
  - Decide whether `entry.json`'s `"id"` stays `"git-untangle"` (preserving existing `/companion/git-untangle/` URLs) or changes to `"git-tools"` (see Section 6).

---

## 5. Phased Execution Plan

Execute in order so the build and release pipelines remain green at every checkpoint.

### Phase 0: Pre-Flight & Decisions

1. Confirm the open decisions in [Section 6](#6-open-decisions-to-confirm) (`entry.json` ID, `Tools/.gitmodules` cleanup, `pgit` scope, `git-untangle` installer backward compatibility).
2. Ensure clean working trees and pushed commits across `git-untangle`, `gitscope`, `git-fs-watcher`, and `git-tools`.
3. Record current submodule SHAs from `git-untangle`:
   - `gitscope`: `e218b824243c12d64b7ba1d40ce7550e3dca7f35`
   - `git-fs-watcher`: `aa5fe6c0197386c70a946068c9106983609619a0`

### Phase 1: Bootstrap `git-tools` Umbrella Repo

Run inside `/home/andrew/code/cognotik-sites/Tools/tools/git-tools`:

1. Add the three peer submodules:
   ```bash
   git submodule add https://github.com/SimiaCryptus/git-untangle.git git-untangle
   git submodule add https://github.com/SimiaCryptus/gitscope.git gitscope
   git submodule add https://github.com/acharneski/git-fs-watcher.git git-fs-watcher
   ```
2. Pin `gitscope` and `git-fs-watcher` to the exact SHAs previously tracked by `git-untangle`.
3. Add umbrella root files to `git-tools/`:
   - `README.md` — Suite overview, architecture table, install one-liner (`SimiaCryptus/git-tools/main/install.sh`), local build instructions (`git submodule update --init --recursive`, `./install.sh --local`), and links to each submodule's docs.
   - `CONTRIBUTING.md` — Umbrella contributor workflow and quality gate documentation.
   - `deploy.sh` — Delegates to `gitscope/scripts/deploy.sh`.
   - `install.sh` — Ported from `git-untangle/install.sh` with:
     - Default repo `SimiaCryptus/git-tools`, env prefix `GIT_TOOLS_*` (optionally honoring `GIT_UNTANGLE_*` fallbacks for smooth transition).
     - `--local` mode that:
       1. Optionally builds `gitscope` server bundle if `npm` + `gitscope/package.json` are present (or accepts `--no-ui`), then exports `GITSCOPE_DIST_DIR="$PWD/gitscope/dist-server"`.
       2. Builds `git-untangle` workspace (`cargo build --release --manifest-path ./git-untangle/Cargo.toml --bins`).
       3. On Linux, builds `git-fs-watcher` (`cargo build --release --manifest-path ./git-fs-watcher/Cargo.toml -p git-fs-watcher-cli --bin git-fs-watcher --bin git-watch`).
       4. Installs all binaries + manpages into `~/.local/bin` and `~/.local/share/man/man1`.
   - `scripts/check.mjs` — Unified fail-at-end quality gate across `git-untangle`, `gitscope`, and `git-fs-watcher` (Linux).
4. Commit and push Phase 1 to `SimiaCryptus/git-tools`.

### Phase 2: Decouple `git-untangle` (Remove All Submodules)

Run inside `git-untangle` (either in `git-tools/git-untangle` or the existing checkout, then sync):

1. Remove submodules cleanly:
   ```bash
   git submodule deinit -f gitscope git-fs-watcher
   git rm -f gitscope git-fs-watcher
   rm -rf .git/modules/gitscope .git/modules/git-fs-watcher
   git rm -f .gitmodules
   ```
   _(Verify `git submodule status` outputs nothing and `.gitmodules` is gone.)_
2. Update Rust code:
   - `crates/commit-untangle-cli/build.rs`: keep `GITSCOPE_DIST_DIR`; remove hardcoded `../../gitscope/dist-server` assumption (or gate it safely without failing when absent).
   - `crates/commit-untangle-cli/src/scope.rs`: update missing-UI warning to reference `--assets-dir`, `GITSCOPE_DIST_DIR`, and `SimiaCryptus/git-tools`.
3. Update `git-untangle` scripts & workflows:
   - Delete `deploy.sh` (now owned by `git-tools`).
   - Update `scripts/check.mjs`: remove `gitscope:typecheck` and `gitscope:test` steps.
   - Update `.github/workflows/ci.yml`:
     - Remove `submodules: recursive`.
     - Remove `Test and build git-fs-watcher (Linux)` step.
     - Remove the entire `gitscope` job.
   - Update `.github/workflows/release.yml`:
     - Remove `submodules: recursive`, Node setup, `Build GitScope UI bundle`, and `Build git-fs-watcher` steps.
     - Package only `git-untangle` workspace binaries (`git-untangle`, `git-chat`, `git-mcs`, `git-review`, `git-scope`, `git-mcp`, `pgit`), completions, and manpages.
   - Update `install.sh`:
     - Remove `git-fs-watcher` local build block and `git-fs-watcher`/`git-watch` shadow-check entries.
     - Update help text to reflect `git-untangle` standalone binaries (noting `SimiaCryptus/git-tools` for the full suite with embedded GitScope UI + `git-fs-watcher`).
4. Update `git-untangle/README.md` and `git-untangle/CONTRIBUTING.md`:
   - Remove `git submodule update --init --recursive` and `cd gitscope` instructions.
   - Point users looking for the full suite (embedded GitScope UI + `git-fs-watcher`) to `https://github.com/SimiaCryptus/git-tools`.
5. Run `node scripts/check.mjs` and `sh -n install.sh` in `git-untangle`.
6. Commit and push `git-untangle`, then advance the `git-untangle` submodule pointer in `git-tools`.

### Phase 3: Migrate `e2e/` and `demo/` to `git-tools`

1. Copy `e2e/` (excluding `node_modules/`, `test-results/`) and `demo/` (excluding stale `.hyperframes/` cache) from `git-untangle` into `git-tools/`.
2. Update `git-tools/e2e/`:
   - `package.json`: rename `"name"` to `"git-tools-e2e"`; verify `"@cognotik/e2e-demo-kit": "file:../../../packages/e2e-demo-kit"`.
   - `worktreeDemo.ts`: introduce `UMBRELLA_ROOT` (`..`) and `UNTANGLE_ROOT` (`../git-untangle`); update `resolveBinDir()` and `prepareDemoWorktree()` clone source.
   - `fixtures/demoHarness.ts`: update `TOKENS_CSS_PATH`, `projectName`, `repoUrl`, and `installCmd`.
   - `scope.spec.ts` and `demos/*.spec.ts`: verify no hardcoded relative paths assume `e2e/` is inside `git-untangle/`.
3. Update `git-tools/demo/main-video/trailer.config.json` as needed.
4. Verify in `git-tools`:
   ```bash
   (cd gitscope && npm ci && npm run build:server)
   GITSCOPE_DIST_DIR="$PWD/gitscope/dist-server" cargo build --manifest-path git-untangle/Cargo.toml --bins
   (cd e2e && npm ci && npm run test:e2e:fast)
   ```
5. Once `git-tools/e2e` passes, remove `e2e/` and `demo/` from `git-untangle/` (and remove `entry.json`, `COGNOTIK.md`, `logo.svg`, `model.js` once migrated in Phase 5).

### Phase 4: Establish `git-tools` CI & Unified Release Pipeline

1. Create `git-tools/.github/workflows/ci.yml`:
   - Checks out with `submodules: recursive`.
   - Runs `git-untangle` Rust checks (`fmt`, `clippy`, `test`), `git-fs-watcher` Linux test/build + C-ABI link check, and `gitscope` (`npm ci`, `typecheck`, `test`, `build`, `build:server`).
   - Integration smoke test: builds `git-scope` with `GITSCOPE_DIST_DIR=$PWD/gitscope/dist-server` and verifies embedded UI assets are compiled in.
   - Validates `git-tools/install.sh` (`sh -n install.sh && sh install.sh --help`).
2. Create `git-tools/.github/workflows/release.yml` (triggered on `v*` tags):
   - Builds `gitscope` server bundle (`VITE_GITSCOPE_MODE=server npm run build` / `npm run build:server`).
   - Builds `git-untangle` release binaries with `GITSCOPE_DIST_DIR="$PWD/gitscope/dist-server"` across the 4-target matrix (`x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`, `aarch64-apple-darwin`, `x86_64-pc-windows-msvc`).
   - On Linux, builds `git-fs-watcher` release binaries + `libgit_fs_watcher.{so,a}` + `include/git_fs_watcher.h`.
   - Stages `git-tools-${GITHUB_REF_NAME}-${target}.{tar.gz,zip}`, generates `SHA256SUMS.txt`, and publishes a GitHub Release on `SimiaCryptus/git-tools`.
3. Tag an initial umbrella release (e.g., `v0.2.0` or `v0.1.6`) and smoke-test `curl -fsSL https://raw.githubusercontent.com/SimiaCryptus/git-tools/main/install.sh | sh`.

### Phase 5: Update `cognotik-sites/Tools` Parent Repo

1. Copy `entry.json`, `COGNOTIK.md`, `logo.svg`, and `model.js` into `Tools/tools/git-tools/` and update their metadata/links as needed.
2. Update `Tools/deploy-all.sh`:
   - Point `gitscope` theme source to `tools/git-tools/gitscope/src/theme.themecad.js`.
   - Point `gitscope` deploy command to `tools/git-tools` (`bash ./deploy.sh`).
3. Remove `tools/git-untangle` from `Tools/.gitmodules` (if not keeping both) and remove `entry.json` / `COGNOTIK.md` / `model.js` from `git-untangle` so `Tools`'s manifest generator doesn't emit duplicate entries.
4. Regenerate `Tools/manifest.json`, `Tools/companion/`, and `Tools/sitemap.xml` using `Tools`'s scripts, and verify no broken links or missing assets.
5. Update any references in `Tools/.agents/skills/` (e.g., `tools/git-untangle/e2e/fixtures/mockLlm.ts`, `git-untangle/gitscope/`) to `tools/git-tools/...`.

### Phase 6: Optional Follow-Up — Extracting `pgit`

Currently `pgit/` lives in-tree inside `git-untangle/pgit/` as a Cargo workspace member (`pgit-core`, `pgit-cli`), not as a submodule.

- **Recommendation:** Leave `pgit` inside `git-untangle` during Phases 1–5 so this refactor stays focused on eliminating submodules from `git-untangle`.
- **Later (if desired):** Extract `pgit/` into its own repository (`SimiaCryptus/pgit`) using `git subtree split` or `git filter-repo`, add it as a 4th peer submodule under `git-tools/pgit`, and remove `pgit/` from `git-untangle/Cargo.toml`.

---

## 6. Confirmed Decisions

1. **Cognotik Tools Portal ID & URL (`entry.json`):** Use `"id": "git-tools"` (clean break to `git-tools`).
2. **`Tools/.gitmodules` Cleanup:** Remove `tools/git-untangle` from `Tools/.gitmodules` so `git-untangle` lives solely under `Tools/tools/git-tools/git-untangle`.
3. **Installers:** Maintain both **individual standalone installers** (each repository has its own `install.sh` for its own binaries) and a **united installer** (`git-tools/install.sh`) that builds/installs the full suite.
4. **`pgit` Extraction:** Extract `pgit/` into its own repository (`SimiaCryptus/pgit`) as part of this refactor and attach it as a 4th peer submodule under `git-tools/pgit`.

---

## 7. Verification Checklist

- [ ] `git -C git-tools/git-untangle submodule status` is empty and `.gitmodules` does not exist.
- [ ] In a fresh clone of `git-untangle` (without `--recurse-submodules`), `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --workspace`, and `node scripts/check.mjs` all pass.
- [ ] In `git-tools`, `git submodule status` shows clean pinned commits for `git-untangle`, `gitscope`, and `git-fs-watcher`.
- [ ] In `git-tools`, `node scripts/check.mjs` passes all gates (`git-untangle`, `gitscope`, and `git-fs-watcher` on Linux).
- [ ] In `git-tools`, `./install.sh --local --install-dir /tmp/git-tools-test-bin --no-modify-path` installs `git-untangle`, `git-chat`, `git-mcs`, `git-review`, `git-scope` (with embedded GitScope UI), `pgit`, and (on Linux) `git-fs-watcher` + `git-watch`.
- [ ] In `git-tools/e2e`, `npm run test:e2e:fast` passes against the `git-scope` binary built with `GITSCOPE_DIST_DIR`.
- [ ] `Tools/deploy-all.sh` resolves `gitscope` via `tools/git-tools/deploy.sh` and `tools/git-tools/gitscope/src/theme.themecad.js`.
- [ ] `Tools/manifest.json`, `Tools/companion/`, and `Tools/sitemap.xml` are cleanly regenerated with no duplicate or broken references.
