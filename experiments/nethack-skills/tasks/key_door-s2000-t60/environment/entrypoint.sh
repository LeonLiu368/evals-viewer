#!/bin/sh
/opt/nh/venv/bin/python -I -m nethack_tasks.daemon ensure >/dev/null 2>&1
exec "$@"
