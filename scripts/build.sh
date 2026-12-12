#!/usr/bin/env bash
# Rebuild the runtime modules shipped in web/runtime. Requires Emscripten 7.0.0.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(pwd -P)
src="$root/.build/speech.cpp"
rev=88790e3c3e4b7879bbc090d9d524b5a499ddf9a3
emcc --version | head -n 1
if [[ ! -d "$src/.git" ]]; then
  git init -q "$src"
  git -C "$src" remote add origin https://github.com/nyosegawa/speech.cpp.git
fi
if ! git -C "$src" cat-file -e "$rev^{commit}" 2>/dev/null; then
  git -C "$src" fetch --depth 1 origin "$rev"
fi
git -C "$src" checkout --detach "$rev"
git -C "$src" submodule update --init --depth 1 ggml
for patch in "$root/scripts/web.patch" "$root/scripts/webgpu.patch"; do
  if ! git -C "$src" apply --reverse --check "$patch" 2>/dev/null; then
    git -C "$src" apply "$patch"
  fi
done
mkdir -p web/runtime
for mode in ON OFF gpu; do
  dir="$root/.build/wasm-$mode"
  options=("-DSPEECH_WASM_THREADS=$mode")
  if [[ "$mode" = gpu ]]; then
    options=(-DSPEECH_WASM_THREADS=OFF -DGGML_WEBGPU=ON -DGGML_WEBGPU_JSPI=ON)
  fi
  emcmake cmake -S "$src" -B "$dir" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_C_FLAGS="-ffile-prefix-map=$src=speech.cpp" \
    -DCMAKE_CXX_FLAGS="-ffile-prefix-map=$src=speech.cpp" \
    -DSPEECH_WASM_FAMILIES=irodori-tts "${options[@]}"
  cmake --build "$dir" --target speech-wasm --parallel "${JOBS:-4}"
  cp "$dir"/libspeech*.{js,wasm} web/runtime/
done
chmod 644 web/runtime/*
