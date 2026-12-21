#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

version=0.2.130
bindgen=${WASM_BINDGEN:-wasm-bindgen}
if [[ -z ${WASM_BINDGEN:-} ]] && ! command -v wasm-bindgen >/dev/null; then
  # worker-build also installs this exact CLI in the per-user tool cache.
  bindgen="${XDG_CACHE_HOME:-$HOME/.cache}/worker-build/wasm-bindgen-$(rustc -vV | awk '/^host:/ {print $2}')-$version/wasm-bindgen"
  if [[ ! -x $bindgen && $(uname -s)-$(uname -m) == Linux-x86_64 ]]; then
    bindgen="${XDG_CACHE_HOME:-$HOME/.cache}/worker-build/wasm-bindgen-x86_64-unknown-linux-musl-$version/wasm-bindgen"
  fi
fi
if [[ $("$bindgen" --version 2>/dev/null) != "wasm-bindgen $version" ]]; then
  echo "Install the matching CLI with cargo install --locked wasm-bindgen-cli --version $version" >&2
  exit 1
fi

export CARGO_TARGET_DIR="$PWD/target"
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry=/registry"$'\x1f'"--remap-path-prefix=$PWD=/src"
cargo build --locked --release --target wasm32-unknown-unknown
"$bindgen" --target web --no-typescript --remove-name-section --remove-producers-section \
  --out-dir pkg --out-name rind target/wasm32-unknown-unknown/release/night_shift_audio.wasm
node check.mjs
