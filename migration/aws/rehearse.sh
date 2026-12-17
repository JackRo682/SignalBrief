#!/usr/bin/env bash
# 실습용 Compose 내부에서만 실행한다. 외부 연결 문자열을 받지 않는다.
set -euo pipefail
docker compose exec -T db bash -se <<'DB'
set -euo pipefail
export PGUSER=signalbrief
export PGDATABASE=signalbrief
pg_dump --format=custom --no-owner --no-acl -f /tmp/source.dump
createdb rehearsal
pg_restore --exit-on-error --single-transaction --no-owner --no-acl -d rehearsal /tmp/source.dump
for database in signalbrief rehearsal; do
  psql -XAtq -v ON_ERROR_STOP=1 -d "$database" > "/tmp/$database.manifest" <<'SQL'
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(md5(row_to_json(t)::text), '''' ORDER BY md5(row_to_json(t)::text)), '''')) FROM %I.%I t',tablename,schemaname,tablename)
FROM pg_tables WHERE schemaname='public' ORDER BY tablename
\gexec
SQL
done
test -s /tmp/signalbrief.manifest
diff -u /tmp/signalbrief.manifest /tmp/rehearsal.manifest
wc -l /tmp/rehearsal.manifest
DB
