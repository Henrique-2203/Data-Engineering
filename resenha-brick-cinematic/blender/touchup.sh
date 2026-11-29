#!/usr/bin/env bash
cd "$(dirname "$0")/scenes"
for s in concept_04_sozinho concept_06_assinatura concept_01_quarto concept_02_conectados lineup; do
  t0=$(date +%s); /opt/bpyenv/bin/python $s.py --samples 128 2>&1 | grep -E "WROTE|Error|Traceback" || true; echo "$s $(( $(date +%s) - t0 ))s"
done
echo DONE
