#!/usr/bin/env bash
set -euo pipefail
umask 077
src=$(cd "$(dirname "$0")/../.." && pwd -P)
home=${KIT_RUNNER_HOME:-$HOME/.local/share/app-kit-runner}
die() { echo "$*" >&2; exit 1; }
[[ $# == 0 && $home == /* && $home != / && $home != *$'\n'* ]] || die 'Set KIT_RUNNER_HOME to a dedicated absolute directory.'
[[ $EUID != 0 ]] || die 'Install as a regular user, not root.'
[[ ! -L $home ]] || die 'Refusing a symlinked installation.'
if [[ ! -e $home ]]; then
  mkdir -p "$(dirname "$home")"
  mkdir "$home"
  printf 'app-kit-runner-v1\n' > "$home/.owner"
fi
[[ -O $home && -f $home/.owner && $(cat "$home/.owner") == app-kit-runner-v1 ]] || die 'Installation directory belongs to something else.'
home=$(cd "$home" && pwd -P)
mkdir "$home/.installing" || die 'Another installation is in progress. Check the runner directory.'
trap 'rmdir "$home/.installing"' EXIT
files=(apps/ci/{service.ts,doctor.mjs,isolation.fixture.mjs,linux.sh} packages/ci/{queue,model,worker,github,evidence,xcode}.ts)
bundle() { (cd "$src" && COPYFILE_DISABLE=1 tar --format=ustar -cf - "${files[@]}"); }
download() {
  local file=$home/$1
  if [[ ! -f $file ]]; then
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 "$2" -o "$file.part"
    mv "$file.part" "$file"
  fi
  [[ $(shasum -a 256 "$file" | cut -d' ' -f1) == "$3" ]] || die "Invalid checksum for $1. Discard the damaged download before retrying."
}
case $(uname -s) in
  Darwin)
    [[ $(uname -m) == arm64 ]] || die 'The Mac installer needs Apple Silicon.'
    [[ ${#home} -lt 68 ]] || die 'Use a shorter KIT_RUNNER_HOME for VM sockets.'
    [[ $(sysctl -n kern.memorystatus_vm_pressure_level) == 1 && $(sysctl -n vm.compressor_bytes_used) -le $(($(sysctl -n hw.memsize)/4)) ]] || die 'Memory pressure too high.'
    [[ $(df -Pk "$home" | awk 'END {print $4}') -ge 15728640 ]] || die 'The VM needs 15 GiB free on the host.'
    download lima.tgz https://github.com/lima-vm/lima/releases/download/v2.3.1/lima-2.3.1-Darwin-arm64.tar.gz 79d2b6c357cfd1c4a93ead440d7f545c5b5e159d1c2090c4a2b418cfa4198bc1
    download node.tar.xz https://nodejs.org/dist/v26.13.0/node-v26.13.0-linux-arm64.tar.xz 406fe3fbde1c054adff8b297c16fdb5af6659db327c1ac8acd46b56ef1af9a92
    if [[ ! -f $home/.lima-ready ]]; then
      tar -xzf "$home/lima.tgz" -C "$home"
      touch "$home/.lima-ready"
    fi
    # Only the pinned ARM image in Lima's Debian template. No unverified fallback.
    lima() { env -i HOME="$home" USER="$(id -un)" PATH=/usr/bin:/bin:/usr/sbin:/sbin LIMA_HOME="$home/vm" "$home/bin/limactl" "$@"; }
    if [[ ! -f $home/vm/ci/lima.yaml ]]; then
      lima create --name=ci --tty=false --mount-none --cpus=2 --memory=4 --disk=22 --vm-type=vz \
        --set='.containerd.user = false | .containerd.system = false | .ssh.loadDotSSHPubKeys = false | .ssh.forwardAgent = false | .portForwards = [{"guestIP":"0.0.0.0","proto":"any","ignore":true}] | .images = [.images[1]]' template:debian-13
    fi
    if [[ $(lima list ci --format '{{.Status}}') != Running ]]; then lima start --tty=false ci; fi
    guest() { lima shell --workdir=/ ci "$@"; }
    guest bash -ec '
      awk '\''$3 == "virtiofs" || $3 == "9p" {exit 1}'\'' /proc/mounts
      test -z "${SSH_AUTH_SOCK:-}"
      if ! command -v docker >/dev/null || ! command -v git >/dev/null || ! command -v xz >/dev/null; then
        sudo apt-get -qq update
        sudo DEBIAN_FRONTEND=noninteractive apt-get -y -qq --no-install-recommends install docker.io docker-cli git xz-utils ca-certificates
      fi
      sudo systemctl enable --now docker
      sudo usermod -aG docker "$(id -un)"
      mkdir -p -m 700 "$HOME/runner"
    ' </dev/null
    if [[ $(guest node -v 2>/dev/null || :) != v26.13.0 ]]; then
      guest sudo tar -xJ --strip-components=1 -C /usr/local --wildcards '*/bin/node' < "$home/node.tar.xz"
    fi
    bundle | guest bash -ec 'tar -xf - -C "$HOME/runner"'
    guest sudo -iu "$(id -un)" bash runner/apps/ci/linux.sh install
    ;;
  Linux)
    bundle | tar -xf - -C "$home"
    env -i PATH="$PATH" bash "$home/apps/ci/linux.sh" install
    ;;
  *) die 'Use Linux or an Apple Silicon Mac.' ;;
esac
install -m 700 "$src/apps/ci/runner.sh" "$home/runner"
printf 'Runner ready. Try: %q doctor\n' "$home/runner"
