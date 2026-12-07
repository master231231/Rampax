#!/usr/bin/env bash
# Launch AI Video Studio (Linux / macOS)
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  echo "First run: installing (this takes a few minutes)…"
  python3 install.py || exit 1
fi
exec .venv/bin/python -m ai_video_studio "$@"
