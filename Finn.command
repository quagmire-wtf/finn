#!/bin/bash
cd "$(dirname "$0")"
if [[ ! -d node_modules ]]; then
  echo "node_modules missing: run: npm install"
  exit 1
fi
echo "Finn → http://127.0.0.1:1688"
exec npm run dev
