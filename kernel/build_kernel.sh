#!/bin/sh
# Compile le noyau WebAssembly et l'insère (en base64) dans src/wasm-kernel.html.
# Il faut clang et wasm-ld (paquets clang et lld sous Debian/Ubuntu, ou LLVM sous macOS/Windows).
set -e
cd "$(dirname "$0")"
clang --target=wasm32 -O3 -msimd128 -nostdlib -fno-builtin \
  -Wl,--no-entry -Wl,--export-dynamic -Wl,--initial-memory=52428800 -Wl,--strip-all \
  -o lbm_kernel.wasm lbm_kernel.c
python3 - <<'PY'
import base64
b = base64.b64encode(open('lbm_kernel.wasm', 'rb').read()).decode()
open('../src/wasm-kernel.html', 'w').write('<script>\nconst WASM_B64 = "' + b + '";\n</script>')
print('noyau : %d octets' % (len(b) * 3 // 4))
PY
