# Puts the project-local BLOOD and LLVM on PATH. Usage: source tools/env.sh
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$ROOT/.toolchain/blood/blood/bin:$ROOT/.toolchain/blood/bin:$ROOT/.toolchain/llvm/bin:$PATH"
