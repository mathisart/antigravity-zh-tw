#!/bin/bash
# 以 root 執行時，先把 PATH 換成系統目錄再執行任何指令，避免使用者可寫目錄中的同名程式被以 root 權限執行
if [ "$EUID" -eq 0 ]; then INCOMING_PATH="$PATH"; export PATH="/usr/bin:/bin:/usr/sbin:/sbin"; fi
SCRIPT_PATH="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$0")"

# 補充 macOS 常見 Node.js 環境路徑（相容 Intel 與 Apple Silicon，以及 nvm/fnm/volta/asdf/mise）
if [ "$EUID" -ne 0 ]; then
    REAL_USER="${SUDO_USER:-$USER}"
    REAL_HOME=""
    if [ -n "$REAL_USER" ] && command -v dscl >/dev/null 2>&1; then
        REAL_HOME=$(dscl . -read "/Users/$REAL_USER" NFSHomeDirectory 2>/dev/null | awk '{print $2}')
    fi
    if [ -z "$REAL_HOME" ] || [ ! -d "$REAL_HOME" ]; then
        if [ -n "$REAL_USER" ] && [ -d "/Users/$REAL_USER" ]; then
            REAL_HOME="/Users/$REAL_USER"
        else
            REAL_HOME="$HOME"
        fi
    fi
    export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/opt/local/bin:$PATH"
    for p in "$REAL_HOME/.volta/bin" "$REAL_HOME/.asdf/shims" "$REAL_HOME/.local/share/mise/shims" "$REAL_HOME/.local/bin" "$REAL_HOME/.fnm/current/bin" "$REAL_HOME/.local/share/fnm/aliases/default/bin" "$REAL_HOME/Library/Application Support/fnm/aliases/default/bin"; do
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
        for d in "$REAL_HOME"/.nvm/versions/node/*/bin /opt/homebrew/opt/node@*/bin /usr/local/opt/node@*/bin; do
            [ -d "$d" ] && printf '%s\n' "$d"
        done | awk -F/ '{
            seg = $(NF-1);
            if (match(seg, /[0-9]+(\.[0-9]+)*/)) {
                split(substr(seg, RSTART, RLENGTH), a, ".");
                printf "%06d%06d%06d\t%d\t%s\n", a[1]+0, a[2]+0, a[3]+0, a[1]+0, $0;
            }
        }' | LC_ALL=C sort | cut -f2-
    )
fi

# 檢查管理員權限，若不是 root 則透過 sudo 提權並保留必要環境變數
if [ "$EUID" -ne 0 ]; then
    echo "======================================================"
    echo " 提示：macOS 修改應用程式目錄（/Applications）需要管理員權限"
    echo " 請在下方輸入您的系統登入密碼（輸入時不會顯示字元，按 Enter 送出）："
    echo "======================================================"
    USER_NODE="$(command -v node || true)"
    ROOT_PATH="/usr/bin:/bin:/usr/sbin:/sbin"
    if [ -n "$USER_NODE" ]; then ROOT_PATH="$ROOT_PATH:$(dirname "$USER_NODE")"; fi
    exec /usr/bin/sudo /usr/bin/env "PATH=$ROOT_PATH" "HTTP_PROXY=$HTTP_PROXY" "HTTPS_PROXY=$HTTPS_PROXY" "ALL_PROXY=$ALL_PROXY" "http_proxy=$http_proxy" "https_proxy=$https_proxy" "all_proxy=$all_proxy" "SUDO_USER=$USER" /bin/bash "$SCRIPT_PATH" "$@"
fi

ROOT_NODE="$(export PATH="${INCOMING_PATH:-$PATH}"; command -v node || true)"
if [ -z "$ROOT_NODE" ]; then
    for cand in /usr/local/bin/node /opt/homebrew/bin/node; do
        if [ -x "$cand" ]; then ROOT_NODE="$cand"; break; fi
    done
fi
export PATH="/usr/bin:/bin:/usr/sbin:/sbin${ROOT_NODE:+:$(dirname "$ROOT_NODE")}"

if ! command -v node &> /dev/null; then
    echo ""
    echo "======================================================"
    echo " [錯誤] 未偵測到 Node.js 環境，無法執行繁體中文化。"
    echo " 請前往 https://nodejs.org 下載安裝 Node.js (18 LTS 以上) 後重試。"
    echo "======================================================"
    echo ""
    echo "按任意鍵結束..."
    read -n 1 -s
    exit 1
fi

HAS_CUSTOM_INSTALL_DIR=false
for arg in "$@"; do
    if [[ "$arg" == --install-dir* ]]; then
        HAS_CUSTOM_INSTALL_DIR=true
    fi
done

EXTRA_ARGS=()
if [ -t 0 ]; then
    EXTRA_ARGS+=(--interactive)
fi

if [ "$HAS_CUSTOM_INSTALL_DIR" = false ] && [ -d "/Applications/Antigravity.app" ]; then
    EXTRA_ARGS+=(--install-dir "/Applications/Antigravity.app")
fi

node localization_engine.js "${EXTRA_ARGS[@]}" "$@"

if [ $? -ne 0 ]; then
    echo ""
    echo "執行失敗！請檢查上方錯誤訊息。"
    read -n 1 -s
    exit 1
fi

echo ""
echo "處理完成。視窗將在 5 秒後自動關閉（或按任意鍵立即關閉）..."
read -t 5 -n 1 -s || true
exit 0
