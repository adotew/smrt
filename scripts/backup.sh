#!/usr/bin/env bash
# Backs up the web app's library on the server, encrypted, with restic (see README.md, "Back it up"). It lives beside
# restic in ~/.local/share/smrt-backup.
#   backup.sh setup <repository>   asks for the storage's keys, makes the repository and backs up every night
#   backup.sh run                  backs up now
#   backup.sh test                 restores the latest backup to a temporary folder and compares it with the library
# Nothing is ever pruned: the library is small, and it lets the storage refuse all deletions.
set -euo pipefail
umask 077

here="$(cd "$(dirname "$0")" && pwd)"
restic="$here/restic"
data="${SMRT_USER_DATA:-${XDG_CONFIG_HOME:-$HOME/.config}/Smrt}"
config="${SMRT_BACKUP_CONFIG:-$HOME/.config/smrt-backup}"

load() {
  [ -f "$config/env" ] || { echo "Run \"$0 setup <repository>\" first." >&2; exit 1; }
  set -a
  . "$config/env"
  set +a
  export RESTIC_PASSWORD_FILE="$config/password"
}

run() {
  load
  # Undo versions last a week and are copies of PDFs; the rest is worth keeping, the trash included.
  "$restic" backup --quiet --host smrt --tag smrt --exclude "$data/Versions" --exclude "*.tmp" "$data"
  # Reads back a part of what is stored, so damage doesn't go unnoticed until a restore.
  "$restic" check --quiet --read-data-subset=5%
  date -u +%Y-%m-%dT%H:%M:%SZ > "$config/last-success"
  echo "Backed up $data."
}

# In a subshell, so its clean-up runs however it ends.
test_restore() (
  load
  target="$(mktemp -d)"
  trap 'rm -rf "$target"' EXIT
  "$restic" restore latest --quiet --host smrt --target "$target"
  diff -rq --exclude Versions --exclude "*.tmp" "$data" "$target$data"
  echo "The latest backup restores, and $(find "$target$data/Library" -type f | wc -l) library files match."
)

setup() {
  local repository="${1:?Give the repository, such as s3:https://<account>.r2.cloudflarestorage.com/<bucket>}"
  mkdir -p "$config"
  local id="" secret=""
  if [[ "$repository" == s3:* ]]; then
    read -rp "Access Key ID: " id
    read -rsp "Secret Access Key (not shown): " secret
    echo
  fi
  printf 'RESTIC_REPOSITORY=%q\nAWS_ACCESS_KEY_ID=%q\nAWS_SECRET_ACCESS_KEY=%q\nAWS_DEFAULT_REGION=auto\n' "$repository" "$id" "$secret" > "$config/env"
  # Kept when setup runs again, as the backups can't be read without it.
  [ -s "$config/password" ] || head -c 32 /dev/urandom | base64 > "$config/password"
  load
  # restic leaves 10 when there is no repository yet; anything else, such as a wrong key, is a real problem.
  local code=0
  "$restic" cat config --quiet > /dev/null 2> "$config/error" || code=$?
  if [ "$code" = 10 ]; then
    "$restic" init --quiet
  elif [ "$code" != 0 ]; then
    cat "$config/error" >&2
    exit 1
  fi
  rm -f "$config/error"
  run
  test_restore
  [ -n "${SMRT_BACKUP_NO_TIMER:-}" ] && return
  mkdir -p ~/.config/systemd/user
  cat > ~/.config/systemd/user/smrt-backup.service <<UNIT
[Unit]
Description=Back up Smrt's library

[Service]
Type=oneshot
ExecStart="$here/backup.sh" run
UNIT
  cat > ~/.config/systemd/user/smrt-backup.timer <<UNIT
[Unit]
Description=Back up Smrt's library every night

[Timer]
OnCalendar=*-*-* 03:30
Persistent=true

[Install]
WantedBy=timers.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now --quiet smrt-backup.timer
  echo "Smrt is backed up every night at 03:30."
  echo "Save the backup's password somewhere other than this server; without it the backups can't be read. To see it:"
  echo "  cat $config/password"
}

case "${1:-}" in
  setup) setup "${2:-}" ;;
  run) run ;;
  test) test_restore ;;
  *) sed -n '2,7s/^# \{0,1\}//p' "$0"; exit 1 ;;
esac
