#!/usr/bin/env bash
set -euo pipefail

# Installs the packages that the agent pages need when they run, unless they are all there.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

source "$here/node.sh"

exit_unless_missing() {
  local said status=0
  said="$("$node" "$here/guard.mts" 2>&1)" || status=$?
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
(cd "$stage" && "$pnpm" install --prod --frozen-lockfile)
if [ -e node_modules ]; then mv node_modules "$stage/old"; fi
mv "$stage/node_modules" node_modules
"$node" "$here/guard.mts"
