#!/usr/bin/env bash
# Backup and restore test for the Route Sales and Cash Reconciliation System.
# 1) dumps a database with mariadb-dump, 2) restores the dump into a scratch database,
# 3) compares the row count and checksum of every table. Exit code 0 = the backup restores exactly.
#
# Usage (development stack from docker-compose.yml):   ./backup-restore-test.sh [database]   (default: route_sales)
# Production stack:  COMPOSE="docker compose --env-file .env.prod -f docker-compose.prod.yml" ROOT_PW=... ./backup-restore-test.sh
set -euo pipefail
DB="${1:-route_sales}"
COMPOSE="${COMPOSE:-docker compose}"
ROOT_PW="${ROOT_PW:-root}"
SCRATCH="${DB}_restore_check"
FILE="backup-${DB}-$(date +%Y%m%d-%H%M%S).sql"
sql() { $COMPOSE exec -T db mariadb -uroot -p"$ROOT_PW" -N -B "$@"; }

echo "1/3 Backing up $DB to $FILE"
$COMPOSE exec -T db mariadb-dump -uroot -p"$ROOT_PW" --single-transaction --routines --triggers --databases "$DB" > "$FILE"

echo "2/3 Restoring into scratch database $SCRATCH"
sql -e "DROP DATABASE IF EXISTS \`$SCRATCH\`; CREATE DATABASE \`$SCRATCH\`"
sed -e "s/\`$DB\`/\`$SCRATCH\`/g" "$FILE" | $COMPOSE exec -T db mariadb -uroot -p"$ROOT_PW"

echo "3/3 Comparing every table (row count + checksum)"
fail=0
for t in $(sql -e "SELECT table_name FROM information_schema.tables WHERE table_schema='$DB' ORDER BY table_name"); do
  a=$(sql -e "SELECT COUNT(*) FROM \`$DB\`.\`$t\`"); b=$(sql -e "SELECT COUNT(*) FROM \`$SCRATCH\`.\`$t\`")
  ca=$(sql -e "CHECKSUM TABLE \`$DB\`.\`$t\`" | awk '{print $2}'); cb=$(sql -e "CHECKSUM TABLE \`$SCRATCH\`.\`$t\`" | awk '{print $2}')
  if [ "$a" = "$b" ] && [ "$ca" = "$cb" ]; then printf "  ok    %-20s %6s rows\n" "$t" "$a"; else printf "  DIFF  %-20s %s vs %s rows\n" "$t" "$a" "$b"; fail=1; fi
done
sql -e "DROP DATABASE \`$SCRATCH\`"
if [ $fail = 0 ]; then echo "PASS: $FILE restores exactly. Keep it somewhere safe (not on the same machine)."; else echo "FAIL: the restored copy differs"; exit 1; fi
