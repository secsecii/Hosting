#!/usr/bin/env bash
# HTTP smoke test for GLOBAL IP TRACKER v3.0.0 (no PostgreSQL required).
set -u
cd /workspace/global-ip-tracker
export PATH=/workspace/.toolchain/node20x/bin:$PATH
export NODE_ENV=production
export PORT=3011
export HOSTNAME=127.0.0.1
export AUTH_SECRET="test-secret-for-http-smoke-0123456789abcdef"
export AUTH_URL="http://127.0.0.1:3011"
export NEXT_PUBLIC_APP_URL="http://127.0.0.1:3011"
export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/global_ip_tracker?schema=public&connect_timeout=2"
export NEXT_TELEMETRY_DISABLED=1

rm -f /workspace/.build/server.log
npx tsx server.ts > /workspace/.build/server.log 2>&1 &
SERVER_PID=$!
cleanup() { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; }
trap cleanup EXIT

for i in $(seq 1 40); do
  if curl -sf -o /dev/null "http://127.0.0.1:3011/api/settings"; then break; fi
  sleep 1
done

PASS=0; FAIL=0
check() { # name expected_status curl args...
  local name="$1"; local expected="$2"; shift 2
  local out status body
  out=$(curl -sS -m 40 -w '\n%{http_code}' "$@" 2>/dev/null)
  status=$(printf '%s' "$out" | tail -n1)
  body=$(printf '%s' "$out" | sed '$d')
  if [ "$status" = "$expected" ]; then
    PASS=$((PASS+1)); echo "PASS [$status] $name"
  else
    FAIL=$((FAIL+1)); echo "FAIL [$status != $expected] $name :: $(printf '%s' "$body" | head -c 300)"
  fi
  LAST_BODY="$body"
}
json_check() { # name body jq-like python expression
  local name="$1"; local body="$2"; local expr="$3"
  if printf '%s' "$body" | python3 -c "import sys,json;d=json.load(sys.stdin);assert $expr" 2>/dev/null; then
    PASS=$((PASS+1)); echo "PASS [json] $name"
  else
    FAIL=$((FAIL+1)); echo "FAIL [json] $name :: $(printf '%s' "$body" | head -c 300)"
  fi
}

check "GET /api/settings" 200 "http://127.0.0.1:3011/api/settings"
json_check "settings version 3.0.0 + features" "$LAST_BODY" "d['data']['version']=='3.0.0' and d['data']['features']['batchAnalysis'] is True and d['data']['features']['billing'] is True"

check "GET /api/ip/me" 200 "http://127.0.0.1:3011/api/ip/me"
json_check "ip/me envelope + address" "$LAST_BODY" "d['ok'] is True and 'primary' in d['data'] and 'source' in d['data']"

check "POST /api/ip/analyze" 200 -X POST -H 'content-type: application/json' -d '{"ip":"8.8.8.8"}' "http://127.0.0.1:3011/api/ip/analyze"
json_check "analyze result + geo hierarchy" "$LAST_BODY" "d['ok'] is True and d['data']['ip']=='8.8.8.8' and 'riskScore' in d['data'] and 'geo' in d['data']"

check "POST /api/ip/batch (3 IP, guest FREE limit)" 200 -X POST -H 'content-type: application/json' -d '{"ips":["8.8.8.8","1.1.1.1","210.220.163.82"]}' "http://127.0.0.1:3011/api/ip/batch"
json_check "batch targets + distances + limit" "$LAST_BODY" "d['ok'] is True and len(d['data']['targets'])==3 and d['data']['batchLimit']==3 and isinstance(d['data']['distances'],list)"

check "POST /api/ip/batch over FREE limit -> 422" 422 -X POST -H 'content-type: application/json' -d '{"ips":["8.8.8.8","1.1.1.1","1.0.0.1","9.9.9.9"]}' "http://127.0.0.1:3011/api/ip/batch"
json_check "batch limit error code" "$LAST_BODY" "d['ok'] is False and d['error']['code']=='BATCH_LIMIT'"

check "POST /api/ip/batch invalid JSON -> 400" 400 -X POST -H 'content-type: application/json' -d '{bad' "http://127.0.0.1:3011/api/ip/batch"

check "GET /api/admin/auth (no passcode)" 200 "http://127.0.0.1:3011/api/admin/auth"
json_check "admin auth reports locked" "$LAST_BODY" "d['ok'] is True and d['data']['authenticated'] is False"

check "GET /api/admin/users unauth -> 401" 401 "http://127.0.0.1:3011/api/admin/users"
check "GET /api/admin/stats unauth -> 401" 401 "http://127.0.0.1:3011/api/admin/stats"
check "GET /api/admin/credits unauth -> 401" 401 "http://127.0.0.1:3011/api/admin/credits"
check "GET /api/admin/audit-logs unauth -> 401" 401 "http://127.0.0.1:3011/api/admin/audit-logs"
check "POST /api/admin/credits unauth -> 401" 401 -X POST -H 'content-type: application/json' -d '{"amount":100}' "http://127.0.0.1:3011/api/admin/credits"
check "PATCH /api/admin/users/x unauth -> 401" 401 -X PATCH -H 'content-type: application/json' -d '{"plan":"PRO"}' "http://127.0.0.1:3011/api/admin/users/does-not-exist"
check "POST /api/admin/premium unauth -> 401" 401 -X POST -H 'content-type: application/json' -d '{"plan":"PRO","durationDays":30}' "http://127.0.0.1:3011/api/admin/premium"
check "GET /api/admin/export unauth -> 401" 401 "http://127.0.0.1:3011/api/admin/export?format=json"
check "GET /api/admin/promos unauth -> 401" 401 "http://127.0.0.1:3011/api/admin/promos"
check "GET /api/admin/system unauth -> 401" 401 "http://127.0.0.1:3011/api/admin/system"
check "POST /api/billing/redeem unauth -> 401" 401 -X POST -H 'content-type: application/json' -d '{"code":"ADMIN2013"}' "http://127.0.0.1:3011/api/billing/redeem"

check "GET /api/billing/status unauth -> 401" 401 "http://127.0.0.1:3011/api/billing/status"
check "POST /api/billing/upgrade unauth -> 401" 401 -X POST -H 'content-type: application/json' -d '{"plan":"PRO"}' "http://127.0.0.1:3011/api/billing/upgrade"
check "POST /api/billing/credits unauth -> 401" 401 -X POST -H 'content-type: application/json' -d '{"packId":"pack-500"}' "http://127.0.0.1:3011/api/billing/credits"

check "GET /api/geofences unauth -> 401" 401 "http://127.0.0.1:3011/api/geofences"
check "POST /api/geofences unauth -> 401" 401 -X POST -H 'content-type: application/json' -d '{"name":"x","latitude":35,"longitude":129,"radiusM":50}' "http://127.0.0.1:3011/api/geofences"
check "GET /api/waypoints unauth -> 401" 401 "http://127.0.0.1:3011/api/waypoints"


# --- v3.0.0 public endpoints -------------------------------------------------
check "GET /api/geocode/reverse (Busan)" 200 "http://127.0.0.1:3011/api/geocode/reverse?lat=35.1681&lng=129.105"
json_check "reverse geocode envelope" "$LAST_BODY" "d['ok'] is True and 'result' in d['data'] and 'cached' in d['data']"
check "GET /api/geocode/reverse invalid -> 422" 422 "http://127.0.0.1:3011/api/geocode/reverse?lat=999&lng=0"
check "GET /api/geocode/reverse precision=IP-APPROX" 200 "http://127.0.0.1:3011/api/geocode/reverse?lat=37.4056&lng=-122.0775&precision=IP-APPROX"
check "GET /api/ip/intel (8.8.8.8)" 200 "http://127.0.0.1:3011/api/ip/intel?ip=8.8.8.8"
json_check "network intel payload" "$LAST_BODY" "d['ok'] is True and d['data']['intel']['ip']=='8.8.8.8' and 'reverseDns' in d['data']['intel'] and 'latencyMs' in d['data']['intel']"
check "GET /api/ip/intel invalid -> 422" 422 "http://127.0.0.1:3011/api/ip/intel?ip=not-an-ip"
check "GET /api/ip/history (guest)" 200 "http://127.0.0.1:3011/api/ip/history"
json_check "history guest empty" "$LAST_BODY" "d['ok'] is True and d['data']['guest'] is True"
check "GET /api/system/announcement" 200 "http://127.0.0.1:3011/api/system/announcement"
json_check "announcement payload" "$LAST_BODY" "d['ok'] is True and 'announcement' in d['data'] and 'maintenance' in d['data']"

# --- site entry passcode -----------------------------------------------------
JAR=/workspace/.build/cookies.txt
rm -f "$JAR"

check "GET / locked -> redirect /unlock" 307 "http://127.0.0.1:3011/"
check "GET /pricing locked -> redirect" 307 "http://127.0.0.1:3011/pricing"
check "GET /unlock page" 200 "http://127.0.0.1:3011/unlock"
check "GET /api/access-gate (locked)" 200 "http://127.0.0.1:3011/api/access-gate"
json_check "access gate reports locked" "$LAST_BODY" "d['data']['unlocked'] is False"

check "POST /api/access-gate wrong -> 401" 401 -X POST -H 'content-type: application/json' -d '{"code":"00000000"}' "http://127.0.0.1:3011/api/access-gate"
json_check "wrong passcode code" "$LAST_BODY" "d['ok'] is False and d['error']['code']=='INVALID_ACCESS_CODE'"

check "POST /api/access-gate correct (20130320)" 200 -c "$JAR" -X POST -H 'content-type: application/json' -d '{"code":"20130320"}' "http://127.0.0.1:3011/api/access-gate"
json_check "passcode unlocked payload" "$LAST_BODY" "d['data']['unlocked'] is True"
grep -q "gip_access" "$JAR" && echo "PASS [cookie] gip_access cookie set" && PASS=$((PASS+1)) || { echo "FAIL [cookie] gip_access cookie missing"; FAIL=$((FAIL+1)); }

check "GET / after unlock" 200 -b "$JAR" "http://127.0.0.1:3011/"
check "GET /pricing after unlock" 200 -b "$JAR" "http://127.0.0.1:3011/pricing"
check "GET /dashboard after unlock -> login" 307 -b "$JAR" "http://127.0.0.1:3011/dashboard"
check "DELETE /api/access-gate (lock again)" 200 -b "$JAR" -c "$JAR" -X DELETE "http://127.0.0.1:3011/api/access-gate"
check "GET / after re-lock -> redirect" 307 -b "$JAR" "http://127.0.0.1:3011/"

# --- admin passcode session (site unlocked above) ----------------------------
AJAR=/workspace/.build/admin-cookies.txt
rm -f "$AJAR"
check "POST /api/admin/auth with site cookie, wrong passcode -> 401" 401 -b "$JAR" -X POST -H 'content-type: application/json' -d '{"passcode":"00000000"}' "http://127.0.0.1:3011/api/admin/auth"
json_check "wrong admin passcode code" "$LAST_BODY" "d['ok'] is False and d['error']['code']=='INVALID_ADMIN_PASSCODE'"

# site cookie was cleared by the earlier re-lock test, so unlock again first
check "POST /api/access-gate correct (re-unlock)" 200 -c "$JAR" -X POST -H 'content-type: application/json' -d '{"code":"20130320"}' "http://127.0.0.1:3011/api/access-gate"
check "POST /api/admin/auth correct (20130320)" 200 -b "$JAR" -c "$AJAR" -X POST -H 'content-type: application/json' -d '{"passcode":"20130320"}' "http://127.0.0.1:3011/api/admin/auth"
json_check "admin passcode accepted" "$LAST_BODY" "d['data']['authenticated'] is True and d['data']['via']=='passcode'"
grep -q "gip_admin" "$AJAR" && echo "PASS [cookie] gip_admin cookie set" && PASS=$((PASS+1)) || { echo "FAIL [cookie] gip_admin cookie missing"; FAIL=$((FAIL+1)); }
check "GET /api/admin/auth with admin cookie" 200 -b "$AJAR" "http://127.0.0.1:3011/api/admin/auth"
json_check "admin auth reports authenticated" "$LAST_BODY" "d['data']['authenticated'] is True"
check "GET /admin page with admin cookie" 200 -b "$AJAR" "http://127.0.0.1:3011/admin"
check "DELETE /api/admin/auth (lock)" 200 -b "$AJAR" -c "$AJAR" -X DELETE "http://127.0.0.1:3011/api/admin/auth"
check "GET /api/admin/users after lock -> 401" 401 -b "$AJAR" "http://127.0.0.1:3011/api/admin/users"

check "GET /standalone-preview.html" 200 "http://127.0.0.1:3011/standalone-preview.html"

echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
