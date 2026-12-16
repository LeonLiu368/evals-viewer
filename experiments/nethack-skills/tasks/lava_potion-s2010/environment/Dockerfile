ARG BASE=python:3.13-slim
FROM ${BASE}

# tmux: Harbor's terminus-2 agent drives the shell through it (skipped if the base has it).
RUN command -v tmux >/dev/null || (apt-get update \
 && apt-get install -y --no-install-recommends tmux && rm -rf /var/lib/apt/lists/*)

# Game stack in a root-only venv: the agent cannot import NLE to rehearse moves.
RUN [ -x /opt/nh/venv/bin/python ] || python -m venv /opt/nh/venv
# minihack's setup.py calls `git` and only tolerates it failing, not missing: stub it.
RUN printf '#!/bin/sh\nexit 1\n' > /usr/local/bin/git && chmod +x /usr/local/bin/git \
 && /opt/nh/venv/bin/pip install --no-cache-dir "nle==1.3.0" "minihack==1.0.2" "setuptools<81" \
 && rm /usr/local/bin/git

COPY nethack_tasks/ /opt/nh/venv/lib/python3.13/site-packages/nethack_tasks/
COPY entrypoint.sh /opt/nh/bin/entrypoint
COPY nh.py /usr/local/bin/nh
RUN useradd -m -s /bin/bash player && mkdir -p /var/lib/nh /run/nh \
 && chmod 755 /opt/nh/bin/entrypoint /usr/local/bin/nh

# Per-task layer last, so all tasks share the layers above.
COPY config.json /opt/nh/config.json
RUN chmod -R go-rwx /opt/nh /var/lib/nh && chmod 711 /opt/nh /opt/nh/bin && chmod 755 /opt/nh/bin/entrypoint

# Starts the root game daemon, then runs Harbor's command. The healthcheck in
# task.toml starts it too, for sandboxes that skip ENTRYPOINT.
ENTRYPOINT ["/opt/nh/bin/entrypoint"]
WORKDIR /home/player
