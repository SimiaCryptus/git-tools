# `git-tools`

[![CI](https://github.com/SimiaCryptus/git-tools/actions/workflows/ci.yml/badge.svg)](https://github.com/SimiaCryptus/git-tools/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](LICENSE)
[![GitScope Web App](https://img.shields.io/badge/app-git.cognotik.com%2Fscope-0ea5e9.svg)](https://git.cognotik.com/scope/)

Umbrella repository coordinating the **Cognotik Git Tools** suite as independent, zero-submodule peer repositories—with a unified installer, cross-tool CI/releases, E2E integration tests, and narrated demos.

For a non-technical overview and visual walkthrough, see [COGNOTIK.md](COGNOTIK.md) or launch [GitScope](https://git.cognotik.com/scope/).

## Suite Components

| Submodule         | Repository                                                                | Binaries / Artifacts                                              | Purpose                                                                                                              |
| :---------------- | :------------------------------------------------------------------------ | :---------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- |
| `git-untangle/`   | [SimiaCryptus/git-untangle](https://github.com/SimiaCryptus/git-untangle) | `git-untangle`, `git-chat`, `git-mcs`, `git-review`, `git-mcp`    | Atomic commit DAG decomposition, Minimum Change Scripts, Git-native code reviews, AI chat, and MCP server            |
| `gitscope/`       | [SimiaCryptus/gitscope](https://github.com/SimiaCryptus/gitscope)         | `git-scope` binary + Web PWA (`git.cognotik.com/scope/`)          | Local-first React/TypeScript/Vite visual Git workspace & embedded `git-scope` HTTP server                            |
| `pgit/`           | [SimiaCryptus/pgit](https://github.com/SimiaCryptus/pgit)                 | `pgit`                                                            | Central bare-repository cache and hardlink-backed Git acquisition wrapper with branch-local submodule reconciliation |
| `git-fs-watcher/` | [acharneski/git-fs-watcher](https://github.com/acharneski/git-fs-watcher) | `git-fs-watcher`, `git-watch`, `libgit_fs_watcher.{so,a}` (Linux) | Low-overhead Linux filesystem & Git repository watcher daemon + C-ABI library                                        |

Each component repository can also be built and installed independently via its own `install.sh`.

## Installation

### United Suite Installer (Prebuilt Release)

```bash
curl -fsSL https://raw.githubusercontent.com/SimiaCryptus/git-tools/main/install.sh | sh
```

### From Source (Local Umbrella Checkout)

```bash
git clone --recurse-submodules https://github.com/SimiaCryptus/git-tools.git
cd git-tools
./install.sh --local
```

This builds `gitscope`'s embedded server bundle, compiles `git-untangle` with `GITSCOPE_DIST_DIR` wired in, builds `pgit` (plus `git-fs-watcher` and `git-watch` on Linux), and installs all binaries into `~/.local/bin`.

## Development & Quality Gate

```bash
# Run all quality gates across git-untangle, pgit, gitscope, and git-fs-watcher
node scripts/check.mjs

# Deploy GitScope PWA (gitscope.cognotik.com)
./deploy.sh

# Run Playwright E2E integration tests
(cd e2e && npm ci && npm run test:e2e:fast)
```
