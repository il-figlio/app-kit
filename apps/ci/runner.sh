#!/usr/bin/env bash
set -euo pipefail
umask 077
home=$(cd "$(dirname "$0")" && pwd -P)
if [[ $(uname -s) == Darwin ]]; then
  lima() { env -i HOME="$home" USER="$(id -un)" PATH=/usr/bin:/bin:/usr/sbin:/sbin LIMA_HOME="$home/vm" "$home/bin/limactl" "$@"; }
  case ${1:-} in
    start) lima start --tty=false ci; exit ;;
    stop) lima stop ci; exit ;;
    status) lima list ci --format '{{.Status}}'; exit ;;
  esac
  run() { lima shell --workdir=/ ci sudo -iu "$(id -un)" bash runner/apps/ci/linux.sh "$@"; }
else
  run() { env -i PATH="$PATH" bash "$home/apps/ci/linux.sh" "$@"; }
fi
case ${1:-} in
  doctor) run doctor ;;
  enqueue)
    [[ $# == 3 && $2 =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$ ]] || { echo 'Usage: runner enqueue NAME CHECKOUT' >&2; exit 2; }
    checkout=$3
    git_at() { env -i PATH="$PATH" HOME=/nonexistent GIT_CONFIG_NOSYSTEM=1 GIT_NO_REPLACE_OBJECTS=1 GIT_NO_LAZY_FETCH=1 git -C "$checkout" -c core.hooksPath=/dev/null "$@"; }
    sha=$(git_at rev-parse --verify 'refs/heads/main^{commit}')
    [[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 2
    # Send just this commit, its tree and regular Git objects, never parent history.
    { printf '%s\n' "$sha"; git_at rev-parse "$sha^{tree}"; git_at ls-tree -rt "$sha" | awk '$2 != "commit" { print $3 }'; } |
      git_at pack-objects --stdout | run receive "$2" "$sha"
    ;;
  once|worker|history|retry|cancel)
    [[ ${2:-} =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$ ]] || exit 2
    if [[ $1 == retry || $1 == cancel ]]; then
      [[ ${3:-} =~ ^[1-9][0-9]*$ ]] || exit 2
      run "$1" "$2" "$3"
    else run "$1" "$2"; fi
    ;;
  *) echo 'Use doctor, enqueue NAME CHECKOUT, once|worker|history NAME, retry|cancel NAME ID, or on Mac: start, stop, status.' >&2; exit 2 ;;
esac
