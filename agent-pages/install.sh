#!/usr/bin/env bash
set -euo pipefail

# Updates the packages and builds the pages together.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

source "$here/node.sh"

exit_unless_missing() {
  local said status=0
  said="$("$node" "$here/guard.ts" 2>&1)" || status=$?
  if [ "$status" = 78 ]; then return; fi
  if [ "$status" != 0 ]; then echo "$said" >&2; fi
  exit "$status"
}

exit_unless_missing
cd "$here/.."
PATH="$(dirname "$(command -v "$node")"):$PATH"

# One install at a time. The lock is on the open folder, which pnpm inherits, so
# it also holds while a pnpm lives on after a kill of this script, and no longer.
exec 9< "$here"
perl -MFcntl=:flock -e '
  exit if flock(STDIN, LOCK_EX | LOCK_NB);
  print STDERR "Waiting for another install in this checkout\n";
  flock(STDIN, LOCK_EX) or die "cannot lock: $!\n";
' <&9
exit_unless_missing

status=0
"$node" "$here/build.ts" --reuse || status=$?
if [ "$status" != 78 ]; then exit "$status"; fi

# pnpm changes node_modules while it installs, so it always starts in an empty
# folder, and only a complete result takes the place of the old one.
stage=node_modules.new
trap 'rm -rf "$stage"' EXIT
rm -rf "$stage"
mkdir "$stage"

# The npm of that Node gets the exact pnpm, because a machine can have none. Its
# cache is in the stage too: a fetch that is cut off breaks the cache for every later one.
echo "Fetching pnpm with npm" >&2
pnpm="$(npm exec --yes --ignore-scripts --min-release-age=7 --no-update-notifier --cache="$PWD/$stage/npm" \
  --package="$("$node" -p 'require("./package.json").packageManager')" -- sh -c 'command -v pnpm')"

cp package.json pnpm-lock.yaml pnpm-workspace.yaml "$stage"
mkdir -p "$stage/agent-pages/ea"
cp -R "$here/web" "$stage/agent-pages/"
cp "$here/"*.mjs "$here/"{build,installed,guard}.ts "$stage/agent-pages/"
cp "$here/ea/ticket-state.mjs" "$stage/agent-pages/ea/"
(
  cd "$stage"
  "$pnpm" install --frozen-lockfile
  "$node" agent-pages/build.ts
  "$node" agent-pages/guard.ts
)
if [ -e node_modules ]; then mv node_modules "$stage/old"; fi
if mv "$stage/node_modules" node_modules && "$node" "$here/build.ts" --publish "$stage/dist"; then
  exit 0
fi
if [ -e node_modules ]; then mv node_modules "$stage/node_modules"; fi
if [ -e "$stage/old" ]; then mv "$stage/old" node_modules; fi
exit 1
