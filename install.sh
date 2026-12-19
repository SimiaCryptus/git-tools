#!/bin/sh
# git-tools united installer
#
# Pipe to a shell:
#   curl -fsSL https://raw.githubusercontent.com/SimiaCryptus/git-tools/main/install.sh | sh
#
# Or source directly in your current shell (also updates PATH immediately):
#   source <(curl -fsSL https://raw.githubusercontent.com/SimiaCryptus/git-tools/main/install.sh)
#
# Environment variables:
#   GIT_TOOLS_VERSION      Pin a specific release tag (e.g. v0.2.0). Defaults to latest.
#   GIT_TOOLS_INSTALL_DIR  Installation directory. Defaults to ${XDG_BIN_HOME:-$HOME/.local/bin}.
#   GIT_TOOLS_REPO         GitHub owner/repo. Defaults to SimiaCryptus/git-tools.
#   GIT_TOOLS_SKIP_VERIFY  Set to 1 to skip SHA-256 checksum verification.
#   GIT_TOOLS_MODIFY_PATH  Set to 1 to append to shell rc file without prompting,
#                          or 0 to skip modifying shell rc files.
#   GIT_TOOLS_LOCAL        Set to 1 to force local build, or 0 to force remote download.
#   GIT_TOOLS_NO_UI        Set to 1 in --local mode to skip building the embedded GitScope UI bundle.
#   GITHUB_TOKEN           Optional GitHub token for API fallback requests.

_gt_log() {
    printf '%s\n' "git-tools: $*"
}

_gt_err() {
    printf '%s\n' "git-tools: error: $*" >&2
}

_gt_have() {
    command -v "$1" >/dev/null 2>&1
}

_gt_usage() {
    cat <<'EOF'
Usage: install.sh [OPTIONS]

Install the unified SimiaCryptus/git-tools suite for this OS and architecture:
  - git-untangle, git-chat, git-mcs, git-review, git-scope (with embedded GitScope UI), git-mcp
  - pgit
  - git-fs-watcher, git-watch (Linux)

Options:
  --local               Build and install from the local umbrella checkout (auto inside repo)
  --remote              Force downloading a prebuilt GitHub release even inside a local checkout
  --no-ui               In --local mode, skip building the embedded GitScope UI bundle
  --version <tag>       Install a specific release tag (e.g. v0.2.0; implies --remote)
  --install-dir <dir>   Target directory for binaries (default: ~/.local/bin)
  --repo <owner/repo>   GitHub repository (default: SimiaCryptus/git-tools)
  --skip-verify         Skip SHA-256 checksum verification
  --modify-path         Append install directory to shell rc file without prompting
  --no-modify-path      Do not modify shell rc files or prompt
  -h, --help            Show this help message

Environment variables:
  GIT_TOOLS_VERSION
  GIT_TOOLS_INSTALL_DIR
  GIT_TOOLS_REPO
  GIT_TOOLS_SKIP_VERIFY
  GIT_TOOLS_MODIFY_PATH
  GIT_TOOLS_LOCAL
  GIT_TOOLS_NO_UI
  GITHUB_TOKEN
EOF
}

_gt_detect_target() {
    _gt_os="$(uname -s 2>/dev/null)" || return 1
    _gt_arch="$(uname -m 2>/dev/null)" || return 1

    if [ "$_gt_os" = "Darwin" ] && [ "$_gt_arch" = "x86_64" ]; then
        if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || printf '0')" = "1" ]; then
            _gt_arch="arm64"
        fi
    fi

    case "$_gt_arch" in
        x86_64|amd64) _gt_arch_norm="x86_64" ;;
        aarch64|arm64) _gt_arch_norm="aarch64" ;;
        *)
            _gt_err "unsupported architecture: ${_gt_arch} (OS: ${_gt_os})"
            return 1
            ;;
    esac

    case "$_gt_os" in
        Linux)
            _gt_target="${_gt_arch_norm}-unknown-linux-gnu"
            _gt_archive_ext="tar.gz"
            _gt_bin_ext=""
            ;;
        Darwin)
            _gt_target="${_gt_arch_norm}-apple-darwin"
            _gt_archive_ext="tar.gz"
            _gt_bin_ext=""
            ;;
        MINGW*|MSYS*|CYGWIN*)
            if [ "$_gt_arch_norm" != "x86_64" ]; then
                _gt_err "unsupported Windows architecture: ${_gt_arch}"
                return 1
            fi
            _gt_target="x86_64-pc-windows-msvc"
            _gt_archive_ext="zip"
            _gt_bin_ext=".exe"
            ;;
        *)
            _gt_err "unsupported operating system: ${_gt_os}"
            return 1
            ;;
    esac
    return 0
}

_gt_download() {
    if _gt_have curl; then
        curl -fsSL --retry 3 "$1" -o "$2"
    elif _gt_have wget; then
        wget -qO "$2" "$1"
    else
        _gt_err "either curl or wget is required to download releases"
        return 1
    fi
}

_gt_resolve_latest_version() {
    _gt_latest_url="https://github.com/${_gt_repo}/releases/latest"
    _gt_tag=""

    if _gt_have curl; then
        _gt_effective="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$_gt_latest_url" 2>/dev/null || true)"
        case "$_gt_effective" in
            */releases/tag/*)
                _gt_tag="${_gt_effective##*/releases/tag/}"
                _gt_tag="${_gt_tag%%\?*}"
                _gt_tag="${_gt_tag%%#*}"
                ;;
        esac
    fi

    if [ -z "$_gt_tag" ]; then
        _gt_api_url="https://api.github.com/repos/${_gt_repo}/releases/latest"
        _gt_api_json=""
        if _gt_have curl; then
            if [ -n "${GITHUB_TOKEN:-}" ]; then
                _gt_api_json="$(curl -fsSL -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/vnd.github+json" "$_gt_api_url" 2>/dev/null || true)"
            else
                _gt_api_json="$(curl -fsSL -H "Accept: application/vnd.github+json" "$_gt_api_url" 2>/dev/null || true)"
            fi
        elif _gt_have wget; then
            if [ -n "${GITHUB_TOKEN:-}" ]; then
                _gt_api_json="$(wget -qO- --header="Authorization: Bearer ${GITHUB_TOKEN}" --header="Accept: application/vnd.github+json" "$_gt_api_url" 2>/dev/null || true)"
            else
                _gt_api_json="$(wget -qO- --header="Accept: application/vnd.github+json" "$_gt_api_url" 2>/dev/null || true)"
            fi
        else
            _gt_err "either curl or wget is required"
            return 1
        fi
        _gt_tag="$(printf '%s\n' "$_gt_api_json" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
    fi

    if [ -z "$_gt_tag" ]; then
        _gt_err "could not determine the latest release for ${_gt_repo}"
        return 1
    fi
    _gt_version="$_gt_tag"
    return 0
}

_gt_sha256() {
    if _gt_have sha256sum; then
        sha256sum "$1" | awk '{print $1}'
    elif _gt_have shasum; then
        shasum -a 256 "$1" | awk '{print $1}'
    elif _gt_have openssl; then
        openssl dgst -sha256 "$1" | awk '{print $NF}'
    else
        return 1
    fi
}

_gt_verify_checksum() {
    _gt_archive_path="$1"
    _gt_archive_name="$2"
    _gt_sums_path="$3"

    if [ "$_gt_skip_verify" = "1" ] || [ ! -f "$_gt_sums_path" ]; then
        return 0
    fi

    _gt_expected="$(awk -v name="$_gt_archive_name" '$2 == name || $2 == "*" name {print $1; exit}' "$_gt_sums_path")"
    if [ -z "$_gt_expected" ]; then
        return 0
    fi

    _gt_actual="$(_gt_sha256 "$_gt_archive_path" 2>/dev/null || true)"
    if [ -z "$_gt_actual" ]; then
        return 0
    fi

    if [ "$_gt_actual" != "$_gt_expected" ]; then
        _gt_err "SHA-256 checksum mismatch for ${_gt_archive_name}"
        return 1
    fi
    _gt_log "verified SHA-256 checksum"
    return 0
}

_gt_extract() {
    case "$_gt_archive_ext" in
        tar.gz) tar -xzf "$1" -C "$2" ;;
        zip)
            if _gt_have unzip; then
                unzip -q "$1" -d "$2"
            elif _gt_have 7z; then
                7z x -y "-o${2}" "$1" >/dev/null
            elif _gt_have tar; then
                tar -xf "$1" -C "$2"
            else
                _gt_err "unzip, 7z, or bsdtar is required to extract $1"
                return 1
            fi
            ;;
        *)
            _gt_err "unsupported archive format: ${_gt_archive_ext}"
            return 1
            ;;
    esac
}

_gt_install_bin() {
    if _gt_have install; then
        install -m 755 "$1" "$2"
    else
        cp "$1" "$2" && chmod 755 "$2"
    fi
}

_gt_detect_rc_file() {
    _gt_shell_name="${SHELL:-}"
    _gt_shell_name="${_gt_shell_name##*/}"

    case "$_gt_shell_name" in
        zsh)
            _gt_rc_file="${ZDOTDIR:-${HOME}}/.zshrc"
            _gt_path_line="export PATH=\"${_gt_install_dir}:\$PATH\""
            ;;
        bash)
            if [ "$_gt_os" = "Darwin" ]; then
                if [ -f "${HOME}/.bash_profile" ] || [ ! -f "${HOME}/.bashrc" ]; then
                    _gt_rc_file="${HOME}/.bash_profile"
                else
                    _gt_rc_file="${HOME}/.bashrc"
                fi
            else
                if [ -f "${HOME}/.bashrc" ] || [ ! -f "${HOME}/.bash_profile" ]; then
                    _gt_rc_file="${HOME}/.bashrc"
                else
                    _gt_rc_file="${HOME}/.bash_profile"
                fi
            fi
            _gt_path_line="export PATH=\"${_gt_install_dir}:\$PATH\""
            ;;
        fish)
            _gt_rc_file="${XDG_CONFIG_HOME:-${HOME}/.config}/fish/config.fish"
            _gt_path_line="set -gx PATH \"${_gt_install_dir}\" \$PATH"
            ;;
        *)
            _gt_rc_file="${HOME}/.profile"
            _gt_path_line="export PATH=\"${_gt_install_dir}:\$PATH\""
            ;;
    esac
}

_gt_append_path_to_rc() {
    _gt_rc_dir="${_gt_rc_file%/*}"
    if [ -n "$_gt_rc_dir" ] && [ "$_gt_rc_dir" != "$_gt_rc_file" ]; then
        mkdir -p "$_gt_rc_dir" || return 1
    fi
    if {
        printf '\n# Added by git-tools installer\n'
        printf '%s\n' "$_gt_path_line"
    } >> "$_gt_rc_file"; then
        _gt_log "added ${_gt_install_dir} to ${_gt_rc_file}"
        _gt_log "restart your shell or run: . \"${_gt_rc_file}\""
        return 0
    fi
    return 1
}

_gt_configure_path() {
    _gt_norm_dir="$_gt_install_dir"
    while [ "$_gt_norm_dir" != "/" ]; do
        case "$_gt_norm_dir" in
            */) _gt_norm_dir="${_gt_norm_dir%/}" ;;
            *) break ;;
        esac
    done
    _gt_install_dir="$_gt_norm_dir"

    case ":${PATH}:" in
        *":${_gt_install_dir}:"*|*":${_gt_install_dir}/:"*) return 0 ;;
    esac

    PATH="${_gt_install_dir}:${PATH}"
    export PATH
    _gt_detect_rc_file

    if [ -f "$_gt_rc_file" ] && grep -Fq "$_gt_path_line" "$_gt_rc_file" 2>/dev/null; then
        _gt_log "${_gt_install_dir} is already configured in ${_gt_rc_file}; restart your shell or run: . \"${_gt_rc_file}\""
        return 0
    fi

    case "$_gt_modify_path" in
        1|yes|true)
            _gt_append_path_to_rc || true
            return 0
            ;;
        0|no|false)
            _gt_log "add ${_gt_install_dir} to ${_gt_rc_file}: ${_gt_path_line}"
            return 0
            ;;
    esac

    _gt_reply=""
    if [ -t 0 ]; then
        printf '%s' "git-tools: append '${_gt_path_line}' to ${_gt_rc_file}? [Y/n] "
        IFS= read -r _gt_reply || _gt_reply="n"
    elif ( : </dev/tty && : >/dev/tty ) 2>/dev/null; then
        printf '%s' "git-tools: append '${_gt_path_line}' to ${_gt_rc_file}? [Y/n] " >/dev/tty
        IFS= read -r _gt_reply </dev/tty || _gt_reply="n"
    else
        _gt_log "add ${_gt_install_dir} to ${_gt_rc_file}: ${_gt_path_line}"
        return 0
    fi

    case "$_gt_reply" in
        ""|[Yy]|[Yy][Ee][Ss]) _gt_append_path_to_rc || true ;;
        *) _gt_log "skipped updating ${_gt_rc_file}" ;;
    esac
    return 0
}

_gt_cleanup() {
    if [ -n "${_gt_tmpdir:-}" ] && [ -d "${_gt_tmpdir}" ]; then
        rm -rf "$_gt_tmpdir"
    fi
    unset _gt_repo _gt_version _gt_install_dir _gt_skip_verify _gt_modify_path \
        _gt_local_mode _gt_no_ui _gt_os _gt_arch _gt_arch_norm _gt_target _gt_archive_ext \
        _gt_bin_ext _gt_tmpdir _gt_base_url _gt_stage_name _gt_archive_name _gt_stage_dir \
        _gt_installed _gt_bin _gt_bin_name _gt_man_dir _gt_man_file _gt_cargo_bin \
        _gt_shadow_name _gt_shell_name _gt_rc_file _gt_path_line _gt_reply _gt_rc_dir \
        _gt_norm_dir _gt_dist_dir \
        2>/dev/null || true
}

git_tools_install() {
    if [ -n "${ZSH_VERSION:-}" ]; then
        setopt local_options null_glob
    fi

    _gt_repo="${GIT_TOOLS_REPO:-SimiaCryptus/git-tools}"
    _gt_version="${GIT_TOOLS_VERSION:-}"
    _gt_install_dir="${GIT_TOOLS_INSTALL_DIR:-${XDG_BIN_HOME:-${HOME}/.local/bin}}"
    _gt_skip_verify="${GIT_TOOLS_SKIP_VERIFY:-0}"
    _gt_modify_path="${GIT_TOOLS_MODIFY_PATH:-}"
    _gt_local_mode="${GIT_TOOLS_LOCAL:-auto}"
    _gt_no_ui="${GIT_TOOLS_NO_UI:-0}"
    _gt_tmpdir=""

    while [ $# -gt 0 ]; do
        case "$1" in
            --local) _gt_local_mode="1"; shift ;;
            --remote) _gt_local_mode="0"; shift ;;
            --no-ui) _gt_no_ui="1"; shift ;;
            --version) _gt_version="$2"; _gt_local_mode="0"; shift 2 ;;
            --install-dir) _gt_install_dir="$2"; shift 2 ;;
            --repo) _gt_repo="$2"; shift 2 ;;
            --skip-verify) _gt_skip_verify="1"; shift ;;
            --modify-path) _gt_modify_path="1"; shift ;;
            --no-modify-path) _gt_modify_path="0"; shift ;;
            -h|--help) _gt_usage; _gt_cleanup; return 0 ;;
            *) _gt_err "unknown option: $1 (use --help for usage)"; _gt_cleanup; return 1 ;;
        esac
    done

    if ! _gt_detect_target; then
        _gt_cleanup
        return 1
    fi

    if [ "$_gt_local_mode" = "auto" ]; then
        if [ -z "$_gt_version" ] && [ -f "./git-untangle/Cargo.toml" ] && _gt_have cargo; then
            _gt_local_mode="1"
        else
            _gt_local_mode="0"
        fi
    fi

    if [ "$_gt_local_mode" = "1" ]; then
        if ! _gt_have cargo; then
            _gt_err "--local requires cargo in PATH"
            _gt_cleanup
            return 1
        fi
        if [ ! -f "./git-untangle/Cargo.toml" ]; then
            _gt_err "--local must be run from the git-tools root with submodules initialized (git submodule update --init --recursive)"
            _gt_cleanup
            return 1
        fi

        _gt_log "building local git-untangle release binaries..."
        if ! cargo build --release --manifest-path ./git-untangle/Cargo.toml --bins; then
            _gt_err "git-untangle cargo build failed"
            _gt_cleanup
            return 1
        fi

        mkdir -p "$_gt_install_dir" || { _gt_cleanup; return 1; }
        _gt_installed=""
        _gt_man_dir="${XDG_DATA_HOME:-${HOME}/.local/share}/man/man1"
        mkdir -p "$_gt_man_dir" 2>/dev/null || true

        for _gt_bin_name in git-untangle git-chat git-mcs git-review git-mcp; do
            _gt_bin="./git-untangle/target/release/${_gt_bin_name}${_gt_bin_ext}"
            if [ ! -f "$_gt_bin" ]; then
                _gt_err "expected binary not found: ${_gt_bin}"
                _gt_cleanup
                return 1
            fi
            if ! _gt_install_bin "$_gt_bin" "${_gt_install_dir}/${_gt_bin_name}${_gt_bin_ext}"; then
                _gt_err "failed to install ${_gt_bin_name}${_gt_bin_ext}"
                _gt_cleanup
                return 1
            fi
            if [ -d "$_gt_man_dir" ] && [ "$_gt_bin_name" != "git-mcp" ]; then
                "$_gt_bin" --generate-manpage > "${_gt_man_dir}/${_gt_bin_name}.1" 2>/dev/null || true
            fi
            _gt_installed="${_gt_installed:+${_gt_installed}, }${_gt_bin_name}${_gt_bin_ext}"
        done

        if [ -f "./gitscope/Cargo.toml" ]; then
            if [ "$_gt_no_ui" != "1" ] && [ -f "./gitscope/package.json" ] && [ ! -f "./gitscope/dist-server/index.html" ]; then
                if _gt_have npm; then
                    _gt_log "building GitScope server UI bundle..."
                    (cd ./gitscope && ([ -d node_modules ] || npm ci) && npm run build:server) || _gt_log "warning: GitScope UI build failed; continuing without embedded UI"
                else
                    _gt_log "note: npm not found; building git-scope without embedded GitScope UI"
                fi
            fi
            _gt_log "building local git-scope release binary..."
            if ! cargo build --release --manifest-path ./gitscope/Cargo.toml --bin git-scope; then
                _gt_err "git-scope cargo build failed"
                _gt_cleanup
                return 1
            fi
            _gt_bin="./gitscope/target/release/git-scope${_gt_bin_ext}"
            if ! _gt_install_bin "$_gt_bin" "${_gt_install_dir}/git-scope${_gt_bin_ext}"; then
                _gt_err "failed to install git-scope${_gt_bin_ext}"
                _gt_cleanup
                return 1
            fi
            if [ -d "$_gt_man_dir" ]; then
                "$_gt_bin" --generate-manpage > "${_gt_man_dir}/git-scope.1" 2>/dev/null || true
            fi
            _gt_installed="${_gt_installed:+${_gt_installed}, }git-scope${_gt_bin_ext}"
        fi

        if [ -f "./pgit/Cargo.toml" ]; then
            _gt_log "building local pgit release binary..."
            if ! cargo build --release --manifest-path ./pgit/Cargo.toml --bins; then
                _gt_err "pgit cargo build failed"
                _gt_cleanup
                return 1
            fi
            _gt_bin="./pgit/target/release/pgit${_gt_bin_ext}"
            if ! _gt_install_bin "$_gt_bin" "${_gt_install_dir}/pgit${_gt_bin_ext}"; then
                _gt_err "failed to install pgit${_gt_bin_ext}"
                _gt_cleanup
                return 1
            fi
            _gt_installed="${_gt_installed:+${_gt_installed}, }pgit${_gt_bin_ext}"
        fi

        if [ "$_gt_os" = "Linux" ] && [ -f "./git-fs-watcher/Cargo.toml" ]; then
            _gt_log "building local git-fs-watcher release binaries (git-fs-watcher, git-watch)..."
            if ! cargo build --release --manifest-path ./git-fs-watcher/Cargo.toml -p git-fs-watcher-cli --bin git-fs-watcher --bin git-watch; then
                _gt_err "git-fs-watcher cargo build failed"
                _gt_cleanup
                return 1
            fi
            for _gt_bin_name in git-fs-watcher git-watch; do
                _gt_bin="./git-fs-watcher/target/release/${_gt_bin_name}"
                if ! _gt_install_bin "$_gt_bin" "${_gt_install_dir}/${_gt_bin_name}"; then
                    _gt_err "failed to install ${_gt_bin_name}"
                    _gt_cleanup
                    return 1
                fi
                _gt_installed="${_gt_installed:+${_gt_installed}, }${_gt_bin_name}"
            done
        fi

        _gt_cargo_bin="${CARGO_HOME:-${HOME}/.cargo}/bin"
        if [ "$_gt_cargo_bin" != "$_gt_install_dir" ] && [ -d "$_gt_cargo_bin" ]; then
            for _gt_shadow_name in git-untangle git-chat git-mcs git-review git-scope git-mcp pgit git-fs-watcher git-watch; do
                if [ -f "${_gt_cargo_bin}/${_gt_shadow_name}${_gt_bin_ext}" ] && [ -f "${_gt_install_dir}/${_gt_shadow_name}${_gt_bin_ext}" ]; then
                    if _gt_install_bin "${_gt_install_dir}/${_gt_shadow_name}${_gt_bin_ext}" "${_gt_cargo_bin}/${_gt_shadow_name}${_gt_bin_ext}" 2>/dev/null; then
                        _gt_log "updated shadowed ${_gt_cargo_bin}/${_gt_shadow_name}${_gt_bin_ext}"
                    fi
                fi
            done
        fi

        _gt_log "installed local build (${_gt_installed}) to ${_gt_install_dir}"
        _gt_configure_path
        _gt_cleanup
        return 0
    fi

    if [ -z "$_gt_version" ]; then
        _gt_log "resolving latest release from ${_gt_repo}..."
        if ! _gt_resolve_latest_version; then
            _gt_cleanup
            return 1
        fi
    else
        case "$_gt_version" in
            v*) ;;
            *) _gt_version="v${_gt_version}" ;;
        esac
    fi

    _gt_stage_name="git-tools-${_gt_version}-${_gt_target}"
    _gt_archive_name="${_gt_stage_name}.${_gt_archive_ext}"
    _gt_base_url="${GIT_TOOLS_DOWNLOAD_BASE_URL:-https://github.com/${_gt_repo}/releases/download/${_gt_version}}"
    _gt_tmpdir="$(mktemp -d 2>/dev/null || mktemp -d -t git-tools)" || { _gt_cleanup; return 1; }

    _gt_log "downloading ${_gt_archive_name}..."
    if ! _gt_download "${_gt_base_url}/${_gt_archive_name}" "${_gt_tmpdir}/${_gt_archive_name}"; then
        _gt_err "failed to download ${_gt_base_url}/${_gt_archive_name}"
        _gt_cleanup
        return 1
    fi

    if [ "$_gt_skip_verify" != "1" ]; then
        _gt_download "${_gt_base_url}/SHA256SUMS.txt" "${_gt_tmpdir}/SHA256SUMS.txt" 2>/dev/null || true
        if ! _gt_verify_checksum "${_gt_tmpdir}/${_gt_archive_name}" "$_gt_archive_name" "${_gt_tmpdir}/SHA256SUMS.txt"; then
            _gt_cleanup
            return 1
        fi
    fi

    mkdir -p "${_gt_tmpdir}/extract" "$_gt_install_dir" || { _gt_cleanup; return 1; }
    if ! _gt_extract "${_gt_tmpdir}/${_gt_archive_name}" "${_gt_tmpdir}/extract"; then
        _gt_cleanup
        return 1
    fi

    _gt_stage_dir="${_gt_tmpdir}/extract/${_gt_stage_name}"
    [ -d "$_gt_stage_dir" ] || _gt_stage_dir="${_gt_tmpdir}/extract"

    _gt_installed=""
    for _gt_bin in "${_gt_stage_dir}"/git-*"${_gt_bin_ext}" "${_gt_stage_dir}/pgit${_gt_bin_ext}"; do
        if [ ! -f "$_gt_bin" ]; then
            continue
        fi
        _gt_bin_name="${_gt_bin##*/}"
        if ! _gt_install_bin "$_gt_bin" "${_gt_install_dir}/${_gt_bin_name}"; then
            _gt_err "failed to install ${_gt_bin_name}"
            _gt_cleanup
            return 1
        fi
        _gt_installed="${_gt_installed:+${_gt_installed}, }${_gt_bin_name}"
    done

    if [ -z "$_gt_installed" ]; then
        _gt_err "no binaries found in ${_gt_archive_name}"
        _gt_cleanup
        return 1
    fi

    if [ -d "${_gt_stage_dir}/man" ]; then
        _gt_man_dir="${XDG_DATA_HOME:-${HOME}/.local/share}/man/man1"
        if mkdir -p "$_gt_man_dir" 2>/dev/null; then
            for _gt_man_file in "${_gt_stage_dir}"/man/*.1; do
                [ -f "$_gt_man_file" ] && cp "$_gt_man_file" "$_gt_man_dir/" 2>/dev/null || true
            done
        fi
    fi

    _gt_log "installed ${_gt_version} (${_gt_installed}) to ${_gt_install_dir}"
    _gt_configure_path
    _gt_cleanup
    return 0
}

git_tools_install "$@"
