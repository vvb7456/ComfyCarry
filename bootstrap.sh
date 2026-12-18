#!/bin/bash
# ==============================================================================
# ComfyCarry Bootstrap (v1.0)
#
# 最小化启动脚本 — 只做一件事：让 ComfyCarry 跑起来
# 所有配置和部署逻辑都在 ComfyCarry 向导中完成
#
# 用法:
#   wget -qO- https://raw.githubusercontent.com/vvb7456/ComfyCarry/main/bootstrap.sh | bash
# ==============================================================================

set -e
set -o pipefail

detect_colab_workspace() {
    local scratch_dir="${COLAB_LOCAL_SCRATCH_DIR:-/mnt/local-scratch}"
    scratch_dir="${scratch_dir%/}"
    if [ -n "$scratch_dir" ] && [ -d "$scratch_dir" ] \
        && mountpoint -q "$scratch_dir" 2>/dev/null \
        && mkdir -p "$scratch_dir/workspace" 2>/dev/null \
        && [ -w "$scratch_dir/workspace" ]; then
        printf '%s\n' "$scratch_dir/workspace"
        return 0
    fi
    printf '%s\n' "/content"
}

if [ -z "${COMFYCARRY_RUNTIME:-}" ] && [ -f /opt/.comfycarry-prebuilt ] && grep -q '"runtime"[[:space:]]*:[[:space:]]*"colab"' /opt/.comfycarry-prebuilt 2>/dev/null; then
    export COMFYCARRY_RUNTIME="colab"
fi
if [ "${COMFYCARRY_RUNTIME:-}" = "colab" ]; then
    if [ -z "${WORKSPACE_DIR:-}" ]; then
        WORKSPACE_DIR="$(detect_colab_workspace)"
    fi
    export WORKSPACE_DIR
else
    export WORKSPACE_DIR="${WORKSPACE_DIR:-/workspace}"
fi
export COMFYUI_DIR="${COMFYUI_DIR:-$WORKSPACE_DIR/ComfyUI}"
LOG_FILE="$WORKSPACE_DIR/setup.log"
mkdir -p "$WORKSPACE_DIR"
exec &> >(tee -a "$LOG_FILE")

echo "================================================="
echo "  ComfyCarry Bootstrap v1.0"
echo "  $(date)"
echo "================================================="

ln -snf "$WORKSPACE_DIR" /root/workspace 2>/dev/null || true
touch ~/.no_auto_tmux 2>/dev/null || true

if [ ! -f /opt/.comfycarry-prebuilt ]; then
    echo "  未检测到 ComfyCarry 预构建镜像"
    echo "  请使用官方预构建镜像: erocraft/comfycarry"
fi
export COMFYCARRY_PYTHON="${COMFYCARRY_PYTHON:-$(command -v python3)}"
PYTHON_BIN="$COMFYCARRY_PYTHON"

# SSH 已由 entrypoint.sh 处理 (SSH Key + sshd)

echo "  -> Runtime: ${COMFYCARRY_RUNTIME:-docker}"
echo "  -> Workspace: $WORKSPACE_DIR (ComfyUI: $COMFYUI_DIR)"
echo "  -> Python: $PYTHON_BIN"
echo "  -> Node.js/PM2 已预装"
echo "  -> ComfyCarry 依赖已预装"
echo "  -> Cloudflared 已预装"

# 更新源: 托管开通使用主控下发并已校验的固定部署包 (COMFYCARRY_BUNDLE_DIR),
# 自托管及常规镜像从 GitHub Release (完整部署包, 由 release.yml 发布) 更新:
# 默认拉取正式 latest Release; 若指定 COMFYCARRY_RELEASE_TAG (如测试镜像内置的
# dev-latest), 则拉取对应标签的 Release/Pre-release。
DASHBOARD_DIR="$WORKSPACE_DIR/ComfyCarry"
REPO_OWNER="vvb7456"
REPO_NAME="ComfyCarry"
RELEASE_ASSET="comfycarry-dist.tar.gz"
TARGET_RELEASE_TAG="${COMFYCARRY_RELEASE_TAG:-}"
if [ -n "$TARGET_RELEASE_TAG" ]; then
    RELEASE_API="https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/tags/${TARGET_RELEASE_TAG}"
    RELEASE_DESC="Release (${TARGET_RELEASE_TAG})"
else
    RELEASE_API="https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest"
    RELEASE_DESC="latest Release"
fi
echo "  -> 更新配置: RELEASE_TAG=${TARGET_RELEASE_TAG:-<latest>} | FORCE_UPDATE=${FORCE_UPDATE:-false} | BUNDLE_DIR=${COMFYCARRY_BUNDLE_DIR:-<none>}"

mkdir -p "$DASHBOARD_DIR"

BUNDLE_DIR="${COMFYCARRY_BUNDLE_DIR:-}"
BUNDLE_ID=""
if [ -n "$BUNDLE_DIR" ]; then
    BUNDLE_ID=$(python3 - "$BUNDLE_DIR" <<'PY'
import json
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
value = json.loads((root / "manifest.json").read_text(encoding="utf-8"))["content_sha256"]
if not isinstance(value, str) or re.fullmatch(r"[0-9a-f]{64}", value) is None:
    sys.exit("托管部署包缺少有效版本摘要")
print(value)
PY
)
fi

if [ -n "$BUNDLE_DIR" ]; then
    DEPLOYED_ID=""
    [ -f "$DASHBOARD_DIR/.bundle-id" ] && DEPLOYED_ID=$(cat "$DASHBOARD_DIR/.bundle-id" 2>/dev/null || true)

    # 同一定位包重复启动不覆盖工作区: 仅首次或包身份变化时复制, 保留用户
    # 向导/配置等本地文件 (cp 合并, 不删除包外文件)。
    if [ ! -f "$DASHBOARD_DIR/workspace_manager.py" ] || [ "$DEPLOYED_ID" != "$BUNDLE_ID" ] || [ "${FORCE_UPDATE:-false}" = "true" ]; then
        echo "  -> 复制托管部署包 (bundle=${BUNDLE_ID:0:12})..."
        for _item in comfycarry comfycarry_ws_broadcast data; do
            if [ -e "$BUNDLE_DIR/$_item" ]; then
                cp -r "$BUNDLE_DIR/$_item" "$DASHBOARD_DIR/"
            fi
        done
        for _item in workspace_manager.py favicon.ico; do
            if [ -f "$BUNDLE_DIR/$_item" ]; then
                cp -f "$BUNDLE_DIR/$_item" "$DASHBOARD_DIR/$_item"
            fi
        done
        if [ -d "$BUNDLE_DIR/static/dist" ]; then
            mkdir -p "$DASHBOARD_DIR/static/dist"
            cp -r "$BUNDLE_DIR/static/dist/." "$DASHBOARD_DIR/static/dist/"
        fi
        if [ -f "$BUNDLE_DIR/.version" ]; then
            cp -f "$BUNDLE_DIR/.version" "$DASHBOARD_DIR/.version"
        elif [ ! -f "$DASHBOARD_DIR/.version" ]; then
            printf 'version=unknown\nbranch=\ncommit=\nmanaged=true\ndirty=true\nbundle_sha256=%s\n' "$BUNDLE_ID" > "$DASHBOARD_DIR/.version"
        fi
        printf '%s\n' "$BUNDLE_ID" > "$DASHBOARD_DIR/.bundle-id"
        echo "  ComfyCarry 文件已更新"
    else
        echo "  -> 托管部署包未变化, 保留现有文件 (设置 FORCE_UPDATE=true 强制覆盖)"
    fi
else
# 拉取一次目标 Release 元数据, 下载地址与 .version 共用 (限流 60 req/h, 不要重复请求)
RELEASE_JSON=$(wget -qO- "$RELEASE_API" 2>/dev/null || true)
RELEASE_TAG=$(echo "$RELEASE_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin).get('tag_name',''))" 2>/dev/null || true)
COMMIT_HASH=""
if [ -n "$RELEASE_TAG" ]; then
    COMMIT_HASH=$(wget -qO- "https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/commits/${RELEASE_TAG}" 2>/dev/null | python3 -c "
import sys, json
try:
    print(json.load(sys.stdin).get('sha', ''))
except Exception:
    pass
" 2>/dev/null || true)
fi

INSTALLED_VERSION=$(grep '^version=' "$DASHBOARD_DIR/.version" 2>/dev/null | cut -d= -f2- || true)
INSTALLED_COMMIT=$(grep '^commit=' "$DASHBOARD_DIR/.version" 2>/dev/null | cut -d= -f2- || true)
VERSION_CHANGED="false"
if [ -n "$RELEASE_TAG" ] && [ "$INSTALLED_VERSION" != "$RELEASE_TAG" ]; then
    VERSION_CHANGED="true"
elif [ -n "$COMMIT_HASH" ] && [ "$INSTALLED_COMMIT" != "$COMMIT_HASH" ]; then
    VERSION_CHANGED="true"
fi
echo "  -> 版本检查: 目标=${RELEASE_TAG:-未知} (${COMMIT_HASH:0:8}) | 本地=${INSTALLED_VERSION:-未安装} (${INSTALLED_COMMIT:0:8}) | 变更=$VERSION_CHANGED"

UPDATED="false"
if [ ! -f "$DASHBOARD_DIR/workspace_manager.py" ] || [ "$VERSION_CHANGED" = "true" ] || [ "${FORCE_UPDATE:-false}" = "true" ]; then
    echo "  -> 下载 ComfyCarry (${RELEASE_DESC}, tag=${RELEASE_TAG:-未知}, commit=${COMMIT_HASH:0:8})..."
    DIST_URL=$(echo "$RELEASE_JSON" | python3 -c "
import sys, json
try:
    rel = json.load(sys.stdin)
    for a in rel.get('assets', []):
        if a.get('name') == '${RELEASE_ASSET}':
            print(a.get('browser_download_url', ''))
            break
except Exception:
    pass
" 2>/dev/null || true)
    if [ -z "$DIST_URL" ]; then
        if [ -n "$TARGET_RELEASE_TAG" ]; then
            DIST_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/${TARGET_RELEASE_TAG}/${RELEASE_ASSET}"
        else
            DIST_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest/download/${RELEASE_ASSET}"
        fi
        echo "  -> GitHub API 未返回资产链接 (可能触发匿名限流)，回退直链: $DIST_URL"
    fi

    if [ -n "$DIST_URL" ]; then
        echo "  -> 下载地址: $DIST_URL"
        TMP_TAR="/tmp/comfycarry_dist.tar.gz"
        TMP_EXTRACT="/tmp/comfycarry_extract"

        if wget -q -O "$TMP_TAR" "$DIST_URL"; then
            rm -rf "$TMP_EXTRACT"
            mkdir -p "$TMP_EXTRACT"
            tar xzf "$TMP_TAR" -C "$TMP_EXTRACT"

            # 部署包顶层目录为 comfycarry/, 内容直接覆盖到面板根
            EXTRACTED="${TMP_EXTRACT}/comfycarry"
            if [ -d "$EXTRACTED" ]; then
                cp -r "$EXTRACTED/." "$DASHBOARD_DIR/"
                UPDATED="true"
                echo "  ComfyCarry 文件已更新"
            else
                echo "  部署包结构异常, 请检查 Release asset"
            fi
        else
            echo "  下载失败 (${RELEASE_DESC}: $DIST_URL), 请检查是否已发布 Release 或网络连接"
        fi

        rm -rf "$TMP_TAR" "$TMP_EXTRACT"
    else
        echo "  未找到 ${RELEASE_DESC} (${RELEASE_ASSET}), 请检查是否已发布 Release"
    fi
else
    echo "  -> ComfyCarry 文件已存在且版本一致 (${INSTALLED_VERSION:-未知} ${INSTALLED_COMMIT:0:8})，跳过下载 (设置 FORCE_UPDATE=true 强制更新)"
fi

if [ "$UPDATED" = "true" ] || [ ! -f "$DASHBOARD_DIR/.version" ]; then
    APP_VERSION=$(python3 -c "import re, sys; m=re.search(r'APP_VERSION\s*=\s*\"([^\"]+)\"', open(sys.argv[1]).read()); print(m.group(1) if m else 'unknown')" "$DASHBOARD_DIR/comfycarry/config.py" 2>/dev/null || echo "unknown")
    cat > "$DASHBOARD_DIR/.version" <<EOF
version=${RELEASE_TAG:-${TARGET_RELEASE_TAG:-$APP_VERSION}}
branch=
commit=${COMMIT_HASH}
EOF
fi
fi
echo "  -> 当前生效版本: $(tr '\n' ' ' < "$DASHBOARD_DIR/.version" 2>/dev/null || echo '未知')"

if [ "${COMFYCARRY_RUNTIME:-}" = "colab" ]; then
    "$PYTHON_BIN" -c "import sys; sys.path.insert(0, sys.argv[1]); from comfycarry.config import set_config; set_config('cf_protocol', 'http2')" "$DASHBOARD_DIR"
fi

# CF Tunnel (可选 — 必须在 Dashboard 启动前完成, 避免双重注册)
_TELEMETRY_BIN="${TELEMETRY_STATE_DIR:-/var/lib/comfycarry-telemetry}/bin/comfycarry-telemetry"
if [ -x "$_TELEMETRY_BIN" ]; then
    "$_TELEMETRY_BIN" mark-stage --stage SERVICE_STARTING || true
elif [ -f /opt/comfycarry-management-agent.py ]; then
    # 兼容尚未切换到静态二进制遥测守护的旧镜像
    python3 /opt/comfycarry-management-agent.py event --stage SERVICE_STARTING || true
fi
_TUNNEL_DASHBOARD_URL=""
if "$PYTHON_BIN" -c "import sys; sys.path.insert(0, sys.argv[1]); from comfycarry.services.managed_tunnel import is_managed; sys.exit(0 if is_managed() else 1)" "$DASHBOARD_DIR"; then
    _TUNNEL_DASHBOARD_URL=$("$PYTHON_BIN" -c "import sys; sys.path.insert(0, sys.argv[1]); from comfycarry.services.managed_tunnel import ensure_connected; print(ensure_connected()['urls']['dashboard'])" "$DASHBOARD_DIR")
elif [ -n "${CF_API_TOKEN:-}" ] && [ -n "${CF_DOMAIN:-}" ]; then
    if [ -z "${CF_SUBDOMAIN:-}" ]; then
        echo "  -> 错误: 自定义 Tunnel 需要 CF_SUBDOMAIN, 按启动失败处理" >&2
        echo "  Tunnel 启动失败"
    else
        echo "  -> 检测到 CF 配置, 启动 Tunnel..."
        _TUNNEL_DASHBOARD_URL=$("$PYTHON_BIN" -c "
import sys, os
sys.path.insert(0, sys.argv[1])
from comfycarry.services.tunnel_manager import TunnelManager

mgr = TunnelManager(
    api_token=os.environ.get('CF_API_TOKEN', ''),
    domain=os.environ.get('CF_DOMAIN', ''),
    subdomain=os.environ.get('CF_SUBDOMAIN', '')
)

try:
    result = mgr.ensure()
    if not mgr.start_cloudflared(result['tunnel_token']):
        raise RuntimeError('cloudflared 启动失败')
    print(f'https://{mgr.subdomain}.{mgr.domain}')
except Exception as e:
    print('', file=sys.stderr)
    print(f'Tunnel 启动失败: {e}', file=sys.stderr)
" "$DASHBOARD_DIR") || true
            if [ -n "$_TUNNEL_DASHBOARD_URL" ]; then
                echo "  Tunnel 已启动"
            else
                echo "  Tunnel 启动失败"
            fi
        fi
elif [ "${PUBLIC_TUNNEL:-}" = "1" ] || [ "${PUBLIC_TUNNEL:-}" = "true" ]; then
    echo "  -> 检测到 PUBLIC_TUNNEL, 正在注册公共 Tunnel..."
    _TUNNEL_DASHBOARD_URL=$("$PYTHON_BIN" -c "
import sys, os
sys.path.insert(0, sys.argv[1])
from comfycarry.services.public_tunnel import PublicTunnelClient

client = PublicTunnelClient()
try:
    if os.environ.get('COMFYCARRY_RUNTIME') == 'colab' and client.random_id:
        result = client.restore()
    else:
        result = client.register()
    if result.get('ok'):
        urls = result.get('urls') or client.urls or {}
        print(urls.get('dashboard', ''))
    else:
        print(f'{result.get(\"error\", \"未知\")}', file=sys.stderr)
except Exception as e:
    print(f'{e}', file=sys.stderr)
" "$DASHBOARD_DIR") || true
    if [ -n "$_TUNNEL_DASHBOARD_URL" ]; then
        echo "  公共 Tunnel 已启用"
    else
        echo "  公共 Tunnel 启用失败"
    fi
fi

pm2 delete dashboard 2>/dev/null || true

if [ -f "$DASHBOARD_DIR/workspace_manager.py" ]; then
    pm2 start "$PYTHON_BIN" --name dashboard \
        --interpreter none \
        --kill-timeout 5000 \
        --log "$WORKSPACE_DIR/dashboard.log" \
        --merge-logs \
        --time \
        -- "$DASHBOARD_DIR/workspace_manager.py" "${MANAGER_PORT:-5000}"
    pm2 save 2>/dev/null || true
else
    echo "ComfyCarry 文件下载失败，请检查网络连接"
    exit 1
fi

pm2 delete jupyter 2>/dev/null || true
JUPYTER_ARGS=()
if [ -n "${COMFYCARRY_JUPYTER_CONFIG:-}" ]; then
    JUPYTER_ARGS+=("--config=$COMFYCARRY_JUPYTER_CONFIG")
fi
pm2 start jupyter-lab --name jupyter \
    --interpreter none \
    --log "$WORKSPACE_DIR/jupyter.log" --merge-logs --time \
    -- "${JUPYTER_ARGS[@]}" --ip=0.0.0.0 --port=8888 --no-browser --allow-root \
    --ServerApp.root_dir="$WORKSPACE_DIR" \
    --ServerApp.language=zh_CN
pm2 save 2>/dev/null || true
echo "  JupyterLab 已启动 (port 8888)"

echo ""
echo "================================================="
echo "  ComfyCarry 已启动！"
echo ""
if [ -n "$_TUNNEL_DASHBOARD_URL" ]; then
    echo "  → $_TUNNEL_DASHBOARD_URL"
else
    echo "  → http://localhost:5000"
fi
echo "================================================="
