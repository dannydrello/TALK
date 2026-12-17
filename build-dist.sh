#!/bin/sh
# Builds dist/ and dist.zip for Hostinger. Needs Node.js (https://nodejs.org).
cd "$(dirname "$0")" && node _tools/build-dist.mjs
