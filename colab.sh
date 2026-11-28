#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $(id -u) != 0 || $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
    echo "Colab 安装器需要 Linux x86_64 的 root 环境。" >&2
    exit 1
fi
if ! command -v nvidia-smi >/dev/null || ! nvidia-smi -L >/dev/null; then
    echo "没有可用 NVIDIA GPU，请先在 Colab 中选择 GPU 运行时。" >&2
    exit 1
fi

detect_colab_workspace() {
    local scratch_dir="${COLAB_LOCAL_SCRATCH_DIR:-/mnt/local-scratch}"
    scratch_dir="${scratch_dir%/}"
    if [[ -n "$scratch_dir" && -d "$scratch_dir" ]] \
        && mountpoint -q "$scratch_dir" 2>/dev/null \
        && mkdir -p "$scratch_dir/workspace" 2>/dev/null \
        && [[ -w "$scratch_dir/workspace" ]]; then
        printf '%s\n' "$scratch_dir/workspace"
        return 0
    fi
    printf '%s\n' "/content"
}

if [[ -z "${WORKSPACE_DIR:-}" ]]; then
    WORKSPACE_DIR="$(detect_colab_workspace)"
fi
export WORKSPACE_DIR
export COMFYUI_DIR="${COMFYUI_DIR:-$WORKSPACE_DIR/ComfyUI}"

mkdir -p "$WORKSPACE_DIR"
INSTALLER_DIR="$WORKSPACE_DIR/.comfycarry-installer"
mkdir -p "$INSTALLER_DIR/scripts"

echo "==> 下载安装脚本"
for file in bootstrap.sh scripts/install-colab.sh scripts/colab-requirements.txt; do
    curl --fail --silent --show-error --location --retry 3 --connect-timeout 30 \
        "https://raw.githubusercontent.com/vvb7456/ComfyCarry/main/$file" \
        -o "$INSTALLER_DIR/$file"
done

exec bash "$INSTALLER_DIR/scripts/install-colab.sh"
