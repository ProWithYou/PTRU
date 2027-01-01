#!/bin/zsh
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
(sleep 1; open http://127.0.0.1:4317/) &
node server.mjs
