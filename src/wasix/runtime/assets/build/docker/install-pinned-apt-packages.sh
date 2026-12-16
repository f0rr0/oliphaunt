#!/usr/bin/env sh
set -eu

export LC_ALL=C
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
acquisition_helper="$script_dir/acquisition.sh"
[ -f "$acquisition_helper" ] || acquisition_helper="$script_dir/../../../../../../tools/dev/acquisition.sh"
. "$acquisition_helper"

fail() {
	echo "install-pinned-apt-packages: $*" >&2
	exit 1
}

usage() {
	cat >&2 <<'USAGE'
usage: install-pinned-apt-packages.sh --snapshot YYYYMMDDTHHMMSSZ -- PACKAGE...

Installs the WASIX builder dependencies from one immutable Ubuntu snapshot.
Every APT update is fail-closed and the complete update/install transaction is
retried without falling back to a mutable package source.
USAGE
	exit "${1:-2}"
}

snapshot=""
while [ "$#" -gt 0 ]; do
	case "$1" in
	--snapshot)
		[ "$#" -ge 2 ] || usage
		snapshot="$2"
		shift 2
		;;
	--)
		shift
		break
		;;
	--help | -h)
		usage 0
		;;
	*)
		usage
		;;
	esac
done

case "$snapshot" in
[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z) ;;
*) fail "--snapshot must be a fixed YYYYMMDDTHHMMSSZ timestamp" ;;
esac
[ "$#" -gt 0 ] || fail "at least one package is required"
for package in "$@"; do
	case "$package" in
	"" | [!a-z0-9]* | *[!a-z0-9+.-]*) fail "invalid package name: ${package:-<empty>}" ;;
	esac
done

apt_get="${OLIPHAUNT_APT_GET:-apt-get}"
sources_file="${OLIPHAUNT_APT_SOURCES_FILE:-/etc/apt/sources.list.d/ubuntu.sources}"
lists_dir="${OLIPHAUNT_APT_LISTS_DIR:-/var/lib/apt/lists}"
ca_bundle="${OLIPHAUNT_CA_BUNDLE:-/etc/ssl/certs/ca-certificates.crt}"
max_attempts="${OLIPHAUNT_APT_MAX_ATTEMPTS:-4}"
retry_delay="${OLIPHAUNT_APT_RETRY_DELAY_SECONDS:-5}"

case "$max_attempts" in
"" | *[!0-9]*) fail "OLIPHAUNT_APT_MAX_ATTEMPTS must be an integer from 1 to 10" ;;
esac
if [ "$max_attempts" -lt 1 ] || [ "$max_attempts" -gt 10 ]; then
	fail "OLIPHAUNT_APT_MAX_ATTEMPTS must be an integer from 1 to 10"
fi
case "$retry_delay" in
"" | *[!0-9]*) fail "OLIPHAUNT_APT_RETRY_DELAY_SECONDS must be an integer from 0 to 60" ;;
esac
[ "$retry_delay" -le 60 ] ||
	fail "OLIPHAUNT_APT_RETRY_DELAY_SECONDS must be an integer from 0 to 60"
for required_path in "$sources_file" "$lists_dir" "$ca_bundle"; do
	case "$required_path" in
	/*) ;;
	*) fail "APT bootstrap paths must be absolute: $required_path" ;;
	esac
done
[ "$lists_dir" != "/" ] || fail "refusing to use / as the APT lists directory"
command -v "$apt_get" >/dev/null 2>&1 || fail "missing APT command: $apt_get"
apt_helper="${OLIPHAUNT_APT_HELPER:-/usr/lib/apt/apt-helper}"
command -v "$apt_helper" >/dev/null 2>&1 || fail "missing APT helper: $apt_helper"
oliphaunt_acquisition_start 'WASIX builder APT update/install' 1800
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/archives/partial" "$work/empty/partial"
if [ "$(id -u)" = 0 ] && id _apt >/dev/null 2>&1; then
	chmod 0711 "$work"
	chown _apt "$work/archives"
fi

mkdir -p "$(dirname "$sources_file")"
cat >"$sources_file" <<SOURCES
Types: deb
URIs: https://snapshot.ubuntu.com/ubuntu/$snapshot
Suites: noble noble-updates noble-security
Components: main universe
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
SOURCES

reset_lists() {
	mkdir -p "$lists_dir"
	rm -rf "${lists_dir:?}"/* "${lists_dir:?}"/.[!.]* "${lists_dir:?}"/..?*
	mkdir -p "$lists_dir/partial"
}

apt_update() {
	oliphaunt_acquisition_run 300 "$apt_get" \
		-o Dir::Etc::sourcelist="$sources_file" \
		-o Dir::Etc::sourceparts=- \
		-o Dir::State::lists="$lists_dir" \
		-o Acquire::https::CaInfo="$ca_bundle" \
		-o APT::Update::Error-Mode=any \
		-o Acquire::Languages=none \
		-o Acquire::Retries=4 \
		-o Acquire::http::Timeout=30 \
		-o Acquire::https::Timeout=30 \
		update
}

# Ask APT for the complete transaction from authenticated indices. Its default
# single-host queue serializes every snapshot round trip. Download the same
# archives concurrently with libapt, then install offline from a private cache.
apt_packages() {
	cap="$1"
	shift
	oliphaunt_acquisition_run "$cap" "$apt_get" \
		-o Dir::Etc::sourcelist="$sources_file" \
		-o Dir::Etc::sourceparts=- \
		-o Dir::State::lists="$lists_dir" \
		-o Acquire::https::CaInfo="$ca_bundle" \
		-o Acquire::Languages=none \
		"$@"
}

apt_install() {
	# Always plan against an empty cache so even a same-size cached file
	# has to match the current transaction's authenticated SHA-256.
	apt_packages 60 -o Dir::Cache::archives="$work/empty" \
		-o Acquire::ForceHash=SHA256 --print-uris install -y --no-install-recommends "$@" \
		>"$work/plan" || return $?
	: >"$work/checksums"
	while read -r uri file _size hash extra; do
		case "$uri" in
		"'"https://snapshot.ubuntu.com/ubuntu/"$snapshot"/pool/*.deb"'") ;;
		"'"*) fail "unexpected APT download origin: $uri" ;;
		*) continue ;;
		esac
		case "$file" in
		"" | -* | *[!a-zA-Z0-9%+~._-]*) fail "invalid APT archive name: $file" ;;
		esac
		digest="${hash#SHA256:}"
		case "$digest" in
		*[!a-f0-9]*) fail "invalid APT SHA256 for $file" ;;
		esac
		[ "$hash" != "$digest" ] && [ "${#digest}" = 64 ] && [ -z "$extra" ] ||
			fail "expected SHA256 for $file"
		archive="$work/archives/$file"
		printf '%s  %s\n' "$digest" "$archive" >>"$work/checksums" || return $?
		if [ -f "$archive" ]; then
			if printf '%s  %s\n' "$digest" "$archive" | sha256sum --check --status -; then
				continue
			fi
			rm -f "$archive" || return $?
		fi
		uri="${uri#?}"
		printf '%s\0%s\0%s\0' "${uri%?}" "$archive" "$hash" || return $?
	done <"$work/plan" >"$work/queue"
	if [ -s "$work/queue" ]; then
		oliphaunt_acquisition_run 540 xargs -0 -P 6 -n 3 "$apt_helper" \
			-o Acquire::https::CaInfo="$ca_bundle" \
			-o Acquire::https::Timeout=30 -o Acquire::Retries=2 download-file \
			<"$work/queue" || return $?
	fi
	if [ -s "$work/checksums" ]; then
		sha256sum --check --strict "$work/checksums" >/dev/null || return $?
	fi
	# Once dpkg is unpacking, a short network timeout can leave the image
	# half configured. Let the offline phase use the remaining shared budget.
	apt_packages "$oliphaunt_acquisition_seconds" -o Dir::Cache::archives="$work/archives" --no-download \
		install -y --no-install-recommends "$@"
}

install_transaction() {
	label="$1"
	shift
	attempt=1
	while [ "$attempt" -le "$max_attempts" ]; do
		reset_lists
		if apt_update && apt_install "$@"; then
			return 0
		fi
		if [ "$attempt" -eq "$max_attempts" ]; then
			break
		fi
		delay=$((retry_delay * attempt))
		echo "install-pinned-apt-packages: retrying $label transaction after attempt $attempt/$max_attempts" >&2
		oliphaunt_acquisition_sleep "$delay" || exit $?
		attempt=$((attempt + 1))
	done
	fail "$label transaction failed after $max_attempts attempts"
}

# The pinned builder copies and verifies the snapshot service's root CA before
# invoking this helper. Install Ubuntu's full CA package in the same immutable
# transaction as the builder dependencies; every network request verifies TLS.
[ -s "$ca_bundle" ] || fail "pinned snapshot TLS root is missing: $ca_bundle"
install_transaction "builder package" ca-certificates "$@"
reset_lists
