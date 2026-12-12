#!/bin/zsh
cd -- "${0:A:h}/.."
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  print "Pigeon Patrol multiplayer requires Node.js 20 or later."
  exit 1
fi
if [[ ! -d node_modules/ws || ! -d node_modules/three ]]; then
  npm ci --ignore-scripts || exit 1
fi
exec node multiplayer/server.js "$@"
