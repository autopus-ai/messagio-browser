#!/bin/sh
# Waits until the npm registry serves <package>@<version>, so a package released in the same
# batch as its dependency installs the new version. Fails after ten minutes.
#   sh .github/release/wait-for-npm.sh @messagio/sdk 0.1.0
set -eu
package=$1
version=$2
for _ in $(seq 1 40); do
  if [ "$(npm view "$package@$version" version 2>/dev/null)" = "$version" ]; then
    echo "$package@$version is on npm"
    exit 0
  fi
  sleep 15
done
echo "$package@$version did not appear on npm within ten minutes" >&2
exit 1
