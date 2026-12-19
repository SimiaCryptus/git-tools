# Contributing to Git Tools

`git-tools` is the umbrella integration repository for four independent peer repositories (`git-untangle`, `gitscope`, `pgit`, `git-fs-watcher`).

## Prerequisites

- **Rust (stable)** with `rustfmt` and `clippy`
- **Node.js `>= 22.0.0`** and **npm `>= 10`** (for `gitscope/`, `scripts/check.mjs`, and `e2e/`)

## Local Workflow

```bash
git submodule update --init --recursive
node scripts/check.mjs                           # Fail-at-end quality gate across all submodules
./install.sh --local                             # Build & install full suite locally
(cd e2e && npm ci && npm run test:e2e:fast)      # Cross-component E2E tests
```

## Conventions

- Keep component-specific changes inside their respective repositories (`git-untangle`, `gitscope`, `pgit`, `git-fs-watcher`), then advance the submodule pointers in `git-tools`.
- Ensure `git-untangle`, `pgit`, `gitscope`, and `git-fs-watcher` each remain independently buildable with zero nested submodules.
