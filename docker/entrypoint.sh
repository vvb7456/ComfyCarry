#!/bin/bash
# ==============================================================================
# ComfyUI Docker 入口脚本 (v4.1)
#
# 最小化入口 — 托管代理后台退避引导与环境隔离 + SSH + bootstrap.sh + 保活
# ==============================================================================

export WORKSPACE_DIR="${WORKSPACE_DIR:-/workspace}"
export COMFYUI_DIR="${COMFYUI_DIR:-$WORKSPACE_DIR/ComfyUI}"
mkdir -p "$WORKSPACE_DIR"

COMFYCARRY_BUNDLE_DIR="${COMFYCARRY_BUNDLE_DIR:-}"
if [ -n "$COMFYCARRY_BUNDLE_DIR" ]; then
    [ -d "$COMFYCARRY_BUNDLE_DIR" ] || { echo "托管部署包目录不存在" >&2; exit 1; }
    if [ -f "$COMFYCARRY_BUNDLE_DIR/comfycarry/services/system_monitor.py" ]; then
        install -m 0644 "$COMFYCARRY_BUNDLE_DIR/comfycarry/services/system_monitor.py" /opt/system_monitor.py || exit 1
    fi
fi

# ── 托管平台独立遥测守护进程引导 (先隔离凭证并拉起后台退避守护循环, 随后立刻擦除引导环境变量) ──
TELEMETRY_STATE_DIR="${TELEMETRY_STATE_DIR:-/var/lib/comfycarry-telemetry}"
TELEMETRY_RUNTIME_DIR="${TELEMETRY_RUNTIME_DIR:-/run/comfycarry-telemetry}"
TELEMETRY_BIN="$TELEMETRY_STATE_DIR/bin/comfycarry-telemetry"

_bootstrap_managed_telemetry() {
    local instance_id="${PROVISIONING_INSTANCE_ID:-}"
    local api_url="${MANAGEMENT_API_URL:-}"
    local boot_token="${TELEMETRY_BOOTSTRAP_TOKEN:-}"
    local base_url="${TELEMETRY_BINARY_BASE_URL:-${api_url%/}/api/v1/telemetry/binary}"
    if [ -z "$instance_id" ] || [ -z "$api_url" ]; then
        return 0
    fi
    if [ -z "$boot_token" ] && [ ! -f "$TELEMETRY_STATE_DIR/identity.key" ]; then
        return 0
    fi

    local arch=""
    local expected_sha=""
    case "$(uname -m)" in
        x86_64|amd64)
            arch="amd64"
            expected_sha="${TELEMETRY_BINARY_SHA256_AMD64:-}"
            ;;
        aarch64|arm64)
            arch="arm64"
            expected_sha="${TELEMETRY_BINARY_SHA256_ARM64:-}"
            ;;
        *)
            echo "不支持的遥测守护架构: $(uname -m)" >> "$WORKSPACE_DIR/setup.log"
            return 0
            ;;
    esac

    (umask 077 && mkdir -p "$TELEMETRY_STATE_DIR/bin" "$TELEMETRY_RUNTIME_DIR")
    if [ -n "$boot_token" ] && [ ! -f "$TELEMETRY_STATE_DIR/identity.key" ]; then
        (umask 077 && printf '%s\n' "$boot_token" > "$TELEMETRY_RUNTIME_DIR/.bootstrap_token")
    else
        rm -f "$TELEMETRY_RUNTIME_DIR/.bootstrap_token"
    fi

    local bin_url="${base_url%/}/${arch}"
    if [ -n "$expected_sha" ]; then
        bin_url="${bin_url}?sha=${expected_sha}"
    fi

    (
        unset TELEMETRY_BOOTSTRAP_TOKEN TELEMETRY_BINARY_BASE_URL TELEMETRY_BINARY_SHA256_AMD64 TELEMETRY_BINARY_SHA256_ARM64 \
              MANAGED_BACKUP_TOKEN MANAGEMENT_API_KEY MANAGED_TUNNEL_TOKEN

        _ensure_telemetry_binary() {
            if [ -x "$TELEMETRY_BIN" ]; then
                if [ -z "$expected_sha" ]; then
                    return 0
                fi
                local current_sha
                current_sha="$(sha256sum "$TELEMETRY_BIN" 2>/dev/null | awk '{print $1}')"
                if [ "$current_sha" = "$expected_sha" ]; then
                    return 0
                fi
            fi

            local tmp_bin="$TELEMETRY_STATE_DIR/bin/.comfycarry-telemetry.tmp"
            local delay=2
            while true; do
                rm -f "$tmp_bin"
                if wget -q --timeout=15 --tries=1 -O "$tmp_bin" "$bin_url" 2>> "$WORKSPACE_DIR/setup.log"; then
                    if [ -n "$expected_sha" ]; then
                        local dl_sha
                        dl_sha="$(sha256sum "$tmp_bin" 2>/dev/null | awk '{print $1}')"
                        if [ "$dl_sha" != "$expected_sha" ]; then
                            echo "托管遥测守护二进制摘要校验不匹配，${delay}s 后重试" >> "$WORKSPACE_DIR/setup.log"
                            rm -f "$tmp_bin"
                            sleep "$delay"
                            delay=$(( delay < 30 ? delay * 2 : 30 ))
                            continue
                        fi
                    fi
                    if install -m 0700 "$tmp_bin" "$TELEMETRY_BIN"; then
                        rm -f "$tmp_bin"
                        return 0
                    fi
                fi
                rm -f "$tmp_bin"
                if [ -x "$TELEMETRY_BIN" ] && [ -z "$expected_sha" ]; then
                    return 0
                fi
                sleep "$delay"
                delay=$(( delay < 30 ? delay * 2 : 30 ))
            done
        }

        _ensure_telemetry_binary
        while true; do
            "$TELEMETRY_BIN" run >> "$TELEMETRY_STATE_DIR/telemetry.log" 2>&1
            _rc=$?
            [ "$_rc" -eq 0 ] && break
            sleep 3
        done
    ) &
}

_bootstrap_managed_telemetry
unset TELEMETRY_BOOTSTRAP_TOKEN TELEMETRY_BINARY_BASE_URL TELEMETRY_BINARY_SHA256_AMD64 TELEMETRY_BINARY_SHA256_ARM64
unset -f _bootstrap_managed_telemetry

# Vast.ai: SSH_PUBLIC_KEY / RunPod: PUBLIC_KEY
SSH_KEY="${SSH_PUBLIC_KEY:-${PUBLIC_KEY:-}}"
if [ -n "$SSH_KEY" ]; then
    mkdir -p /root/.ssh
    chmod 700 /root/.ssh
    echo "$SSH_KEY" > /root/.ssh/authorized_keys
    chmod 600 /root/.ssh/authorized_keys
    chown root:root /root/.ssh/authorized_keys
fi

mkdir -p /run/sshd
[ ! -f /etc/ssh/ssh_host_rsa_key ] && ssh-keygen -A 2>/dev/null || true
: > /etc/banner 2>/dev/null || true
/usr/sbin/sshd -E "$WORKSPACE_DIR/sshd.log" 2>/dev/null || true

# ── 环境变量持久化 (仅保留非平台私密的用户变量供 SSH 会话使用) ──
env | grep -Ev '^(TELEMETRY_BOOTSTRAP_TOKEN|TELEMETRY_BINARY_BASE_URL|TELEMETRY_BINARY_SHA256_AMD64|TELEMETRY_BINARY_SHA256_ARM64|MANAGED_BACKUP_TOKEN|MANAGEMENT_API_KEY|MANAGED_TUNNEL_TOKEN|PROVISIONING_TOKEN)=' >> /etc/environment 2>/dev/null || true

report_failure() {
    echo "启动失败: $1" >> "$WORKSPACE_DIR/setup.log"
    mkdir -p "$TELEMETRY_RUNTIME_DIR"
    if [ -x "$TELEMETRY_BIN" ]; then
        "$TELEMETRY_BIN" mark-stage --stage FAILED --error-code "$1" --log-file "$WORKSPACE_DIR/setup.log" || true
    else
        python3 - "$TELEMETRY_RUNTIME_DIR/boot-status.json" "$1" "$WORKSPACE_DIR/setup.log" <<'PY' 2>/dev/null || true
import json, os, sys
from datetime import datetime, timezone
path, code, log_file = sys.argv[1], sys.argv[2], sys.argv[3]
tmp = path + ".tmp"
with open(tmp, "w", encoding="utf-8") as f:
    json.dump({"stage": "FAILED", "error_code": code, "log_file": log_file, "updated_at": datetime.now(timezone.utc).isoformat()}, f)
os.chmod(tmp, 0o600)
os.replace(tmp, path)
PY
    fi
}

# ── Bootstrap (托管模式用包内脚本; 自托管可通过 -v 覆盖 /tmp/bootstrap.sh) ──
BOOTSTRAP_ERROR=BOOTSTRAP_UNAVAILABLE
BOOTSTRAP_SCRIPT=/tmp/bootstrap.sh
if [ -n "$COMFYCARRY_BUNDLE_DIR" ]; then
    BOOTSTRAP_SCRIPT="$COMFYCARRY_BUNDLE_DIR/bootstrap.sh"
    if [ ! -s "$BOOTSTRAP_SCRIPT" ]; then
        report_failure "$BOOTSTRAP_ERROR"
        echo "托管部署包缺少 bootstrap.sh: $BOOTSTRAP_SCRIPT"
    fi
elif [ ! -f /tmp/bootstrap.sh ]; then
    echo "==> 下载 bootstrap.sh..."
    if ! wget -q --timeout=30 --tries=2 -O /tmp/bootstrap.sh \
        https://raw.githubusercontent.com/vvb7456/ComfyCarry/main/bootstrap.sh 2>> "$WORKSPACE_DIR/setup.log"; then
        rm -f /tmp/bootstrap.sh
        BOOTSTRAP_ERROR=BOOTSTRAP_DOWNLOAD_FAILED
    fi
fi

if [ -s "$BOOTSTRAP_SCRIPT" ]; then
    bash "$BOOTSTRAP_SCRIPT"
    if [ "$?" -ne 0 ]; then
        report_failure BOOTSTRAP_FAILED
    fi
else
    report_failure "$BOOTSTRAP_ERROR"
    echo "bootstrap.sh 不可用, 请手动运行:"
    echo "  wget -qO- https://raw.githubusercontent.com/vvb7456/ComfyCarry/main/bootstrap.sh | bash"
fi

exec sleep infinity
