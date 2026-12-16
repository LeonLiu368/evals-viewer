#!/bin/bash
# Separate verifier container: replay the collected key log from the seed.
mkdir -p /logs/verifier
/opt/nh/venv/bin/python -I -m nethack_tasks.verify \
  --config /tests/config.json --keys /var/lib/nh/keys.jsonl --out /logs/verifier
