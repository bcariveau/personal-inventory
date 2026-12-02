#!/usr/bin/env bash
# Runs the RLS tests against a scratch database on a local Postgres.
# Usage: PGHOST=127.0.0.1 PGPORT=5433 PGUSER=postgres supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
psql -q -c "drop database if exists hv_rls_test" -c "create database hv_rls_test"
psql -q -d hv_rls_test -v ON_ERROR_STOP=1 -f tests/supabase-stubs.sql -f schema.sql >/dev/null 2>&1
out=$(psql -q -d hv_rls_test -v ON_ERROR_STOP=1 -f tests/rls-test.sql 2>&1) || { echo "$out"; exit 1; }
echo "$out" | grep -E "ok:|FAILED|ERROR|PASSED"
echo "$out" | grep -q "ALL RLS CHECKS PASSED"
psql -q -c "drop database hv_rls_test"
