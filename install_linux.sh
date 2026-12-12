#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

REAL_USER="${SUDO_USER:-${USER:-}}"
REAL_HOME=""
if [ -n "$REAL_USER" ] && command -v getent >/dev/null 2>&1; then
    REAL_HOME="$(getent passwd "$REAL_USER" 2>/dev/null | cut -d: -f6)"
fi
if [ -z "$REAL_HOME" ] || [ ! -d "$REAL_HOME" ]; then
    if [ -n "$REAL_USER" ] && [ -d "/home/$REAL_USER" ]; then
        REAL_HOME="/home/$REAL_USER"
    else
        REAL_HOME="${HOME:-}"
    fi
fi

export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"
for p in \
    "$REAL_HOME/.volta/bin" \
    "$REAL_HOME/.asdf/shims" \
    "$REAL_HOME/.local/share/mise/shims" \
    "$REAL_HOME/.local/bin" \
    "$REAL_HOME/.fnm/current/bin" \
    "$REAL_HOME/.local/share/fnm/aliases/default/bin"
do
    [ -d "$p" ] && export PATH="$p:$PATH"
done

CURR_NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
    CURR_NODE_MAJOR=$(node -v 2>/dev/null | sed -n 's/^v\([0-9]*\).*/\1/p')
    CURR_NODE_MAJOR=${CURR_NODE_MAJOR:-0}
fi
while IFS=$'\t' read -r cand_major p; do
    if [ -d "$p" ] && [ "${cand_major:-0}" -ge "$CURR_NODE_MAJOR" ]; then
        export PATH="$p:$PATH"
        CURR_NODE_MAJOR=$cand_major
    fi
done < <(
    for d in "$REAL_HOME"/.nvm/versions/node/*/bin; do
        [ -d "$d" ] && printf '%s\n' "$d"
    done | awk -F/ '{
        seg = $(NF-1);
        if (match(seg, /[0-9]+(\.[0-9]+)*/)) {
            split(substr(seg, RSTART, RLENGTH), a, ".");
            printf "%06d%06d%06d\t%d\t%s\n", a[1]+0, a[2]+0, a[3]+0, a[1]+0, $0;
        }
    }' | LC_ALL=C sort | cut -f2-
)

if ! command -v node >/dev/null 2>&1; then
    echo ""
    echo "======================================================"
    echo " [錯誤] 未偵測到 Node.js 環境，無法執行繁體中文化。"
    echo " 請前往 https://nodejs.org 或透過套件管理員安裝 Node.js 18 LTS 以上版本後重試。"
    echo "======================================================"
    echo ""
    exit 1
fi

EXTRA_ARGS=()
if [ -t 0 ]; then
    EXTRA_ARGS+=(--interactive)
fi

node localization_engine.js "${EXTRA_ARGS[@]}" "$@"
EXIT_CODE=$?

if [ "$EXIT_CODE" -ne 0 ]; then
    echo ""
    echo "執行失敗！請檢查上方錯誤訊息。"
    exit "$EXIT_CODE"
fi

echo ""
echo "處理完成！重新啟動 Antigravity 即可套用繁體中文介面。"
exit 0
