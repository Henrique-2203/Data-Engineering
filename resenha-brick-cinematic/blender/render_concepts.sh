#!/usr/bin/env bash
# Renders the six concept frames + the character line-up at final resolution (Phase 03).
# Usage: blender/render_concepts.sh [samples]   (default 128, adaptive + OpenImageDenoise)
set -e
cd "$(dirname "$0")/scenes"
PY=${BPY:-/opt/bpyenv/bin/python}
S=${1:-128}
mkdir -p ../../renders/concepts
for s in lineup concept_01_quarto concept_02_conectados concept_03_vida concept_04_sozinho concept_05_reconstrucao concept_06_assinatura; do
  t0=$(date +%s)
  $PY $s.py --samples $S 2>&1 | grep -E "WROTE|Error|Traceback" || true
  echo "$s $(( $(date +%s) - t0 ))s"
done
