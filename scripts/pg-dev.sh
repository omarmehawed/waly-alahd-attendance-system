#!/usr/bin/env bash
set -euo pipefail

PG_BIN="/usr/lib/postgresql/18/bin"
PGDATA="${WALY_PGDATA:-/tmp/waly-pg18}"
PGPORT="${WALY_PGPORT:-5433}"
PGLOG="${PGDATA}/postgres.log"

case "${1:-start}" in
  start)
    if [ ! -f "${PGDATA}/PG_VERSION" ]; then
      mkdir -p "${PGDATA}"
      chmod 700 "${PGDATA}"
      "${PG_BIN}/initdb" -D "${PGDATA}" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
      cat >> "${PGDATA}/postgresql.conf" <<EOF
port = ${PGPORT}
listen_addresses = '127.0.0.1'
unix_socket_directories = '${PGDATA}'
max_connections = 60
shared_buffers = 128MB
fsync = on
synchronous_commit = on
log_min_messages = warning
EOF
    fi

    if ! "${PG_BIN}/pg_isready" -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then
      "${PG_BIN}/pg_ctl" -D "${PGDATA}" -l "${PGLOG}" -o "-p ${PGPORT}" start >/dev/null
    fi

    psql -h 127.0.0.1 -p "${PGPORT}" -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'waly') THEN
    CREATE ROLE waly WITH LOGIN PASSWORD 'waly_dev_pass' CREATEDB SUPERUSER;
  END IF;
END $$;
SELECT 'CREATE DATABASE waly_workforce OWNER waly'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'waly_workforce')\gexec
SELECT 'CREATE DATABASE waly_workforce_test OWNER waly'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'waly_workforce_test')\gexec
SQL
    psql -h 127.0.0.1 -p "${PGPORT}" -U waly -d waly_workforce -c "CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE EXTENSION IF NOT EXISTS pgcrypto;" >/dev/null
    psql -h 127.0.0.1 -p "${PGPORT}" -U waly -d waly_workforce_test -c "CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE EXTENSION IF NOT EXISTS pgcrypto;" >/dev/null
    echo "PostgreSQL 18 ready on 127.0.0.1:${PGPORT} (waly_workforce, waly_workforce_test)"
    ;;
  stop)
    if [ -f "${PGDATA}/PG_VERSION" ] && "${PG_BIN}/pg_isready" -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then
      "${PG_BIN}/pg_ctl" -D "${PGDATA}" stop -m fast
    fi
    ;;
  status)
    "${PG_BIN}/pg_isready" -h 127.0.0.1 -p "${PGPORT}"
    ;;
  *)
    echo "Usage: $0 {start|stop|status}"
    exit 1
    ;;
esac
