#!/bin/sh
# Runs once, on first start of the Postgres container (empty data volume).
set -eu
psql -v ON_ERROR_STOP=1 \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
     -v owner_password="$RIVECORE_OWNER_PASSWORD" \
     -v app_password="$RIVECORE_APP_PASSWORD" \
     -f /rivecore/bootstrap/00_roles.sql
