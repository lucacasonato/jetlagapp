#!/bin/sh
# SPIKE S6 (throwaway). Shorthand for `deno run -A spikes/s6/publish.ts ...`.
exec deno run --no-lock -A "$(dirname "$0")/publish.ts" "$@"
