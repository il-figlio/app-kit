#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
export KIT_CI_IMAGE=node@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG
export HOME=/nonexistent
case $1 in
  install|doctor)
    command -v git >/dev/null && command -v docker >/dev/null && command -v node >/dev/null || { echo 'Install Git, Docker and Node 24.12+ first.' >&2; exit 1; }
    node -e 'const [a,b]=process.versions.node.split(".").map(Number);if(a<24||a===24&&b<12)process.exit(1)' || { echo 'Node 24.12+ required.' >&2; exit 1; }
    docker info --format '{{.ServerVersion}}' >/dev/null
    if [[ $1 == install ]] && ! docker image inspect "$KIT_CI_IMAGE" >/dev/null 2>&1; then docker pull "$KIT_CI_IMAGE"; fi
    node apps/ci/doctor.mjs
    exit ;;
esac
export KIT_CI_REPO=$2 KIT_CI_CHECKOUT="$PWD/repos/$2.git" KIT_CI_HOME="$PWD/state/$2"
if [[ $1 == receive ]]; then
  mkdir -p repos
  [[ -d $KIT_CI_CHECKOUT ]] || git init --quiet --bare --initial-branch=main "$KIT_CI_CHECKOUT"
  exec 9>"$KIT_CI_CHECKOUT/receive.lock"
  flock 9
  git -C "$KIT_CI_CHECKOUT" unpack-objects -q
  git -C "$KIT_CI_CHECKOUT" update-ref refs/heads/main "$3"
  exec node apps/ci/service.ts enqueue
fi
[[ -d $KIT_CI_CHECKOUT ]] || { echo 'Enqueue a repository first.' >&2; exit 1; }
exec node apps/ci/service.ts "$1" "${3:-}"
