#!/usr/bin/env bash
# Cài / cập nhật ECC bản tiếng Việt (wecat-team/ECC) cho Claude Code và Codex trên máy hiện tại.
#
#   curl -fsSL https://raw.githubusercontent.com/wecat-team/ECC/vi-lean/scripts/wecat-install.sh | bash
#   bash scripts/wecat-install.sh [--update] [--claude-only|--codex-only] [--no-vi-rule]
#
# Chạy lại nhiều lần đều an toàn: giữ nhánh đang cài, giữ quy tắc tiếng Việt đã có trong
# CLAUDE.md / AGENTS.md, và cài thư viện mà hook của ECC cần.
# Biến môi trường: ECC_REPO (mặc định wecat-team/ECC), ECC_REF (mặc định: nhánh đang cài,
# máy mới thì vi-lean; đặt ECC_REF để đổi nhánh),
# ECC_HOOKS (true|false, mặc định true), ECC_HOOK_PROFILE (minimal|standard|strict, mặc định standard),
# ECC_SOURCE (đường dẫn checkout cục bộ, chỉ dùng khi thử bản chưa push).
set -euo pipefail

REPO="${ECC_REPO:-wecat-team/ECC}"
# Each branch ships its own default, so the curl command of a branch installs that branch.
DEFAULT_REF="vi-lean"
# What a marketplace added without a ref follows: the default branch of the fork on GitHub.
REPO_BRANCH="vi"
HOOKS="${ECC_HOOKS:-true}"
HOOK_PROFILE="${ECC_HOOK_PROFILE:-standard}"
SOURCE="${ECC_SOURCE:-}"
MATCH="${SOURCE:-$REPO}"
MODE=install
DO_CLAUDE=1
DO_CODEX=1
VI_RULE=1

for arg in "$@"; do
  case "$arg" in
    --update) MODE=update ;;
    --claude-only) DO_CODEX=0 ;;
    --codex-only) DO_CLAUDE=0 ;;
    --no-vi-rule) VI_RULE=0 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Tham số không hợp lệ: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*" >&2; }

# Claude Desktop ships its own CLI; fall back to it when `claude` is not on PATH.
find_claude() {
  if command -v claude >/dev/null 2>&1; then command -v claude; return; fi
  local c
  for c in "$HOME"/.config/Claude/claude-code/*/*/claude \
           "$HOME/Library/Application Support/Claude/claude-code"/*/*/claude; do
    [ -x "$c" ] && echo "$c"
  done | sort -V | tail -1
}

# Print the ref Claude Code installed the fork from; empty when unknown or from another source.
claude_ref() {
  command -v node >/dev/null 2>&1 || return 0
  node -e '
    const fs = require("fs"); const [p, repo, branch] = process.argv.slice(1);
    let s = {};
    try { s = JSON.parse(fs.readFileSync(p, "utf8")).ecc.source; } catch { /* not installed yet */ }
    if (String(s.repo).toLowerCase() === repo.toLowerCase()) console.log(s.ref || branch);
  ' "$HOME/.claude/plugins/known_marketplaces.json" "$REPO" "$REPO_BRANCH"
}

# Same for Codex, read from the [marketplaces.ecc] table of config.toml.
codex_ref() {
  [ -f "$1/config.toml" ] || return 0
  awk -v repo="$REPO" -v branch="$REPO_BRANCH" '
    /^\[/ { on = ($0 == "[marketplaces.ecc]") }
    on && /^source[ \t]*=/ { ours = index(tolower($0), tolower(repo)) > 0 }
    on && /^ref[ \t]*=/ { gsub(/^ref[ \t]*=[ \t]*"|"[ \t]*$/, ""); ref = $0 }
    END { if (ours) print (ref == "" ? branch : ref) }
  ' "$1/config.toml"
}

# Switching branches removes the working install first, so make sure the new branch is there.
require_ref() {
  if ! git ls-remote --exit-code --heads "https://github.com/$REPO.git" "refs/heads/$1" >/dev/null; then
    warn "Không đọc được nhánh $1 của $REPO; giữ nguyên bản đang cài."
    exit 1
  fi
}

# The hooks require npm packages, but Claude Code does not install them for this plugin
# (its package.json sets overrides). Install the locked versions, without lifecycle scripts.
install_plugin_deps() {
  local dir
  command -v node >/dev/null 2>&1 || { warn "Không có node: hook của ECC sẽ không chạy."; return 0; }
  dir="$(node -e '
    const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).plugins["ecc@ecc"] || [];
    const user = p.find(e => e.scope === "user") || p[0];
    if (user) console.log(user.installPath);
  ' "$HOME/.claude/plugins/installed_plugins.json" 2>/dev/null || true)"
  if [ -z "$dir" ] || [ ! -f "$dir/package-lock.json" ]; then
    warn "Không tìm thấy thư mục cài ECC, bỏ qua bước cài thư viện cho hook."
    return 0
  fi
  if node -e '
    const fs = require("fs"), path = require("path"), dir = process.argv[1];
    const deps = Object.keys(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).dependencies || {});
    process.exit(deps.every(d => fs.existsSync(path.join(dir, "node_modules", d, "package.json"))) ? 0 : 1);
  ' "$dir"; then
    return 0
  fi
  say "Cài thư viện cho hook của ECC"
  if ! command -v npm >/dev/null 2>&1 \
    || ! (cd "$dir" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error); then
    warn "Chưa cài được thư viện, một số hook sẽ lỗi. Chạy tay: cd \"$dir\" && npm ci --omit=dev --ignore-scripts"
  fi
}

VI_RULE_BEGIN='<!-- wecat-ecc:vi-rule:begin -->'
VI_RULE_END='<!-- wecat-ecc:vi-rule:end -->'
VI_RULE_TEXT='# Ngôn ngữ giao tiếp (WeCat)

- LUÔN LUÔN trả lời người dùng bằng tiếng Việt, kể cả khi agent, skill hoặc rule được viết bằng tiếng Anh.
- Giữ nguyên tiếng Anh cho code, tên biến, tên file, lệnh terminal, log/lỗi trích nguyên văn và thuật ngữ kỹ thuật quen dùng (commit, branch, PR, deploy, test, refactor...).
- Commit message, tên branch và comment trong code: theo quy ước có sẵn của repo; nếu repo chưa có quy ước, dùng tiếng Anh.
- Báo cáo review, kế hoạch và tóm tắt: viết tiếng Việt, ngắn gọn, đi thẳng vào vấn đề.'

# Append the language rule in a marked block. A block that is already there may have been
# edited by its owner, so it is left alone.
install_vi_rule() {
  local file="$1"
  if [ -f "$file" ] && grep -qF "$VI_RULE_BEGIN" "$file"; then
    say "Giữ nguyên quy tắc tiếng Việt đang có trong $file"
    return
  fi
  mkdir -p "$(dirname "$file")"
  {
    if [ -s "$file" ]; then printf '\n'; fi
    printf '%s\n%s\n%s\n' "$VI_RULE_BEGIN" "$VI_RULE_TEXT" "$VI_RULE_END"
  } >> "$file"
  say "Đã ghi quy tắc trả lời tiếng Việt vào $file"
}

setup_claude() {
  local claude settings="$HOME/.claude/settings.json" current installed_ref ref
  claude="$(find_claude)"
  if [ -z "$claude" ]; then
    warn "Không tìm thấy Claude Code CLI, bỏ qua Claude Code."
    return
  fi
  installed_ref="$(claude_ref)"
  ref="${ECC_REF:-${installed_ref:-$DEFAULT_REF}}"
  say "Claude Code: $claude (nhánh ${SOURCE:-$ref})"

  local cfg=(--config "hooks_enabled=$HOOKS" --config "hook_profile=$HOOK_PROFILE")
  current="$("$claude" plugin marketplace list 2>/dev/null | grep -A1 -E '^[[:space:]]*(❯[[:space:]]*)?ecc$' || true)"
  # An `ecc` marketplace from another source (e.g. upstream affaan-m/ECC) or branch must go first.
  if [ -n "$current" ] && { ! grep -qiF "$MATCH" <<<"$current" \
    || { [ -z "$SOURCE" ] && [ -n "$installed_ref" ] && [ "$installed_ref" != "$ref" ]; }; }; then
    [ -n "$SOURCE" ] || require_ref "$ref"
    say "Gỡ bản ECC cài từ nguồn hoặc nhánh khác"
    "$claude" plugin uninstall ecc@ecc --scope user 2>/dev/null || true
    "$claude" plugin marketplace remove ecc
    current=""
  fi
  if [ -z "$current" ]; then
    "$claude" plugin marketplace add "${SOURCE:-$REPO@$ref}"
  elif [ "$MODE" = update ]; then
    # The fork keeps upstream's version number, so `plugin update` would report "already at the
    # latest version". Refresh the marketplace and reinstall to pick up new commits.
    "$claude" plugin marketplace update ecc
    "$claude" plugin uninstall ecc@ecc --scope user 2>/dev/null || true
  fi
  # Re-applying install with --config keeps the hook settings identical on every machine.
  "$claude" plugin install ecc@ecc --scope user "${cfg[@]}"

  # Pin the fork as the marketplace source (so Claude never re-adds upstream) and write the
  # hook options directly: `plugin install` skips --config when the plugin is already installed.
  if [ -f "$settings" ] && command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs"); const [p, repo, ref, source, hooks, profile] = process.argv.slice(1);
      const s = JSON.parse(fs.readFileSync(p, "utf8"));
      if (!source) {
        s.extraKnownMarketplaces = s.extraKnownMarketplaces || {};
        s.extraKnownMarketplaces.ecc = { source: { source: "github", repo, ref } };
      }
      s.enabledPlugins = s.enabledPlugins || {};
      s.enabledPlugins["ecc@ecc"] = true;
      s.pluginConfigs = s.pluginConfigs || {};
      s.pluginConfigs["ecc@ecc"] = { options: { hooks_enabled: hooks === "true", hook_profile: profile } };
      fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n");
    ' "$settings" "$REPO" "$ref" "$SOURCE" "$HOOKS" "$HOOK_PROFILE"
  else
    warn "Không có node hoặc settings.json; cấu hình hook chỉ áp dụng ở lần cài đầu."
  fi

  install_plugin_deps
  if [ "$VI_RULE" = 1 ]; then install_vi_rule "$HOME/.claude/CLAUDE.md"; fi
  say "Claude Code xong. Mở phiên mới (hoặc khởi động lại app Claude) để thấy menu / tiếng Việt."
}

setup_codex() {
  if ! command -v codex >/dev/null 2>&1; then
    warn "Không tìm thấy Codex CLI, bỏ qua Codex."
    return
  fi
  local codex_home="${CODEX_HOME:-$HOME/.codex}" current installed_ref ref
  mkdir -p "$codex_home"
  installed_ref="$(codex_ref "$codex_home")"
  ref="${ECC_REF:-${installed_ref:-$DEFAULT_REF}}"
  say "Codex: $(codex --version 2>/dev/null) (nhánh ${SOURCE:-$ref})"

  current="$(codex plugin marketplace list 2>/dev/null | awk '$1 == "ecc"' || true)"
  # Replace an `ecc` marketplace that points at another source or branch.
  if [ -n "$current" ] && { ! grep -qisF "$MATCH" "$codex_home/config.toml" \
    || { [ -z "$SOURCE" ] && [ -n "$installed_ref" ] && [ "$installed_ref" != "$ref" ]; }; }; then
    [ -n "$SOURCE" ] || require_ref "$ref"
    say "Gỡ bản ECC cài từ nguồn hoặc nhánh khác"
    codex plugin remove ecc@ecc 2>/dev/null || true
    codex plugin marketplace remove ecc
    current=""
  fi
  if [ -z "$current" ]; then
    if [ -n "$SOURCE" ]; then codex plugin marketplace add "$SOURCE"; else codex plugin marketplace add "$REPO" --ref "$ref"; fi
  elif [ "$MODE" = update ]; then
    # Local-path marketplaces have nothing to upgrade; Git ones fetch the latest commit of the ref.
    codex plugin marketplace upgrade ecc 2>/dev/null || [ -n "$SOURCE" ] || warn "Không upgrade được marketplace ecc của Codex."
    codex plugin remove ecc@ecc 2>/dev/null || true
  fi
  codex plugin add ecc@ecc

  if [ "$VI_RULE" = 1 ]; then install_vi_rule "$codex_home/AGENTS.md"; fi
  say "Codex xong. Mở phiên Codex mới; vào /hooks để review và trust hook của ECC nếu muốn dùng hook."
}

if [ "$DO_CLAUDE" = 1 ]; then setup_claude; fi
if [ "$DO_CODEX" = 1 ]; then setup_codex; fi
say "Hoàn tất (${SOURCE:-$REPO})."
