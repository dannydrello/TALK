#!/bin/sh
# Builds dist/ for Hostinger. Needs Node.js (https://nodejs.org).
cd "$(dirname "$0")" && node _tools/build-dist.mjs
