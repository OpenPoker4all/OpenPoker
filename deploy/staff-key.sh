#!/usr/bin/env bash
# Separate private-connection keys for support helpers (see "Support helpers" in README.md).
#
#   deploy/staff-key.sh create <user-id> [<directory>]        # on the helper's own computer
#   deploy/staff-key.sh add <ssh-host> <user-id> <file.pem>   # the owner: accept the helper's key
#   deploy/staff-key.sh list <ssh-host>
#   deploy/staff-key.sh cancel <ssh-host> <user-id>
#
# The private key stays with the helper. Only the public .pem certificate reaches the server,
# in /etc/dangg/operator-tls/staff/<user-id>.pem.
set -euo pipefail

VALID_DAYS=365

fail() { echo "staff-key: $1" >&2; exit 1; }
usage() { sed -n '4,7s/^# *//p' "$0" >&2; exit 2; }
need_id() { [[ "$1" =~ ^[1-9][0-9]{0,14}$ ]] || fail "the user ID must be a number, as shown in Admin → Users"; }
need_host() { [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9@._-]*$ ]] || fail "not an SSH host: $1"; }

# The random part keeps every certificate name different, including a replacement for the same helper.
certificate_config() {
  cat <<CONFIG
[req]
distinguished_name = name
x509_extensions = client
prompt = no
[name]
CN = OpenPlayers support $1 $(openssl rand -hex 6)
[client]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = clientAuth
subjectKeyIdentifier = hash
CONFIG
}

create() {
  local id=$1 dir=${2:-.} base
  need_id "$id"
  [[ -d "$dir" ]] || fail "no such directory: $dir"
  base="$dir/openplayers-support-$id"
  [[ ! -e "$base.key" && ! -e "$base.pem" && ! -e "$base.p12" ]] || fail "$base already exists; move it away first"
  umask 077
  openssl req -x509 -newkey rsa:3072 -nodes -sha256 -days "$VALID_DAYS" -config <(certificate_config "$id") \
    -keyout "$base.key" -out "$base.pem" 2>/dev/null || fail "openssl could not create the key"
  echo "Choose a password for the key file. You will type it again when importing it."
  # Keychain Access cannot open the newer default encryption of OpenSSL 3.
  local options=()
  if [[ "$(openssl pkcs12 -help 2>&1)" == *-legacy* ]]; then options+=(-legacy); fi
  if [[ -n "${STAFF_KEY_PASSOUT:-}" ]]; then options+=(-passout "$STAFF_KEY_PASSOUT"); fi
  openssl pkcs12 -export ${options[@]+"${options[@]}"} -name "OpenPlayers support" \
    -inkey "$base.key" -in "$base.pem" -out "$base.p12"
  openssl x509 -in "$base.pem" -noout -fingerprint -sha256 -enddate
  echo "Import $base.p12 into your keychain, then delete the .p12 and .key files."
  echo "Send only $base.pem to the owner, and read them the fingerprint above."
}

add() {
  local host=$1 id=$2 file=$3 certificate
  need_host "$host"; need_id "$id"
  [[ -f "$file" ]] || fail "no such file: $file"
  if grep -q 'PRIVATE KEY' "$file"; then
    fail "$file contains a private key, so that key is no longer private. Ask the helper to create a new one and send only the .pem"
  fi
  certificate=$(openssl x509 -in "$file" 2>/dev/null) || fail "$file is not a certificate"
  openssl x509 -in "$file" -noout -subject -nameopt RFC2253 | grep -qE "^subject= ?CN=OpenPlayers support $id [0-9a-f]{12}\$" ||
    fail "$file was not made with: staff-key.sh create $id"
  openssl x509 -in "$file" -noout -checkend 0 >/dev/null || fail "$file has expired"
  openssl x509 -in "$file" -noout -subject -fingerprint -sha256 -enddate
  # Written beside the target and renamed, so the server never reads half a file.
  ssh "$host" "sudo sh -c 'umask 022 && mkdir -p /etc/dangg/operator-tls/staff && cd /etc/dangg/operator-tls/staff && cat > .$id.new && mv .$id.new $id.pem'" <<<"$certificate"
  echo "Accepted for user $id. The server uses it within a few seconds."
}

list() {
  need_host "$1"
  ssh "$1" "sudo sh -c 'for f in /etc/dangg/operator-tls/staff/*.pem; do
    [ -e \"\$f\" ] || { echo No support keys.; break; }
    echo user \$(basename \"\$f\" .pem); openssl x509 -in \"\$f\" -noout -fingerprint -sha256 -enddate
  done'"
}

cancel() {
  local host=$1 id=$2
  need_host "$host"; need_id "$id"
  ssh "$host" "sudo rm -- /etc/dangg/operator-tls/staff/${id:?}.pem" || fail "user $id has no key on $host, or it could not be removed"
  echo "Cancelled for user $id. Their connections close within a few seconds."
}

case "${1:-}:$#" in
  create:2|create:3) create "${@:2}" ;;
  add:4) add "${@:2}" ;;
  list:2) list "$2" ;;
  cancel:3) cancel "${@:2}" ;;
  *) usage ;;
esac
