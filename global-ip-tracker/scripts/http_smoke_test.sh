#!/usr/bin/env bash
# HTTP smoke test for GLOBAL IP TRACKER v3.1.0 (no PostgreSQL required).
#
#   접속코드 → 접속 대기열 → 관리자 수락(프리미엄 포함) → 일일 IP 추적 10/30
#
# The passcodes are never written here in plaintext: they come from the environment
# (SITE_ACCESS_CODE / ADMIN_PASSCODE) or from the base64 defaults below.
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

SITE_CODE="${SITE_ACCESS_CODE:-$(printf '%s' 'MjAxMzAzMjBzZWNfZWk=' | base64 -d)}"
ADMIN_CODE="${ADMIN_PASSCODE:-$(printf '%s' 'MjAxMzAzMjA=' | base64 -d)}"
BASE="http://127.0.0.1:3011"

rm -f /workspace/.build/server.log
npx tsx server.ts > /workspace/.build/server.log 2>&1 &
SERVER_PID=$!
cleanup() { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; }
trap cleanup EXIT

for i in $(seq 1 40); do
  if curl -sf -o /dev/null "$BASE/api/settings"; then break; fi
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
json_check() { # name body python expression
  local name="$1"; local body="$2"; local expr="$3"
  if printf '%s' "$body" | python3 -c "import sys,json;d=json.load(sys.stdin);assert $expr" 2>/dev/null; then
    PASS=$((PASS+1)); echo "PASS [json] $name"
  else
    FAIL=$((FAIL+1)); echo "FAIL [json] $name :: $(printf '%s' "$body" | head -c 300)"
  fi
}
has_cookie() {
  if grep -q "$3" "$2" 2>/dev/null; then PASS=$((PASS+1)); echo "PASS [cookie] $1"; else FAIL=$((FAIL+1)); echo "FAIL [cookie] $1 (no $3)"; fi
}
lacks_cookie() {
  if grep -q "$3" "$2" 2>/dev/null; then FAIL=$((FAIL+1)); echo "FAIL [cookie] $1 ($3 present)"; else PASS=$((PASS+1)); echo "PASS [cookie] $1"; fi
}
jget() { # body python expression
  printf '%s' "$1" | python3 -c "import sys,json;d=json.load(sys.stdin);print($2)" 2>/dev/null
}

# ---------------------------------------------------------------- baseline
check "GET /api/settings" 200 "$BASE/api/settings"
json_check "settings 3.1.0 + accessQueue/dailyIpQuota" "$LAST_BODY" \
  "d['data']['version']=='3.1.0' and d['data']['features']['accessQueue'] is True and d['data']['features']['dailyIpQuota'] is True and d['data']['features']['billing'] is True"

check "GET /api/ip/me" 200 "$BASE/api/ip/me"
json_check "ip/me envelope + address" "$LAST_BODY" "d['ok'] is True and 'primary' in d['data'] and 'source' in d['data']"

check "GET /api/ip/quota (visitor)" 200 "$BASE/api/ip/quota"
json_check "visitor quota is FREE 10 / day" "$LAST_BODY" \
  "d['data']['dailyLimit']==10 and d['data']['premium'] is False and '오늘 IP 추적' in d['data']['label']"

check "POST /api/ip/analyze + quota" 200 -X POST -H 'content-type: application/json' -d '{"ip":"8.8.8.8"}' "$BASE/api/ip/analyze"
json_check "analyze result + daily quota" "$LAST_BODY" \
  "d['ok'] is True and d['data']['ip']=='8.8.8.8' and d['data']['quota']['dailyLimit']==10 and d['data']['quota']['usedToday']>=1 and 'geo' in d['data']"

check "GET /api/ip/intel (detail view)" 200 "$BASE/api/ip/intel?ip=8.8.8.8"
json_check "intel payload + quota, detail view not charged" "$LAST_BODY" \
  "d['ok'] is True and d['data']['intel']['ip']=='8.8.8.8' and d['data']['quota']['usedToday']==1"

check "GET /api/ip/intel?mode=lookup (charged)" 200 "$BASE/api/ip/intel?ip=8.8.8.8&mode=lookup"
json_check "explicit intel lookup spends a quota" "$LAST_BODY" "d['data']['quota']['usedToday']==2"
check "GET /api/ip/intel invalid -> 422" 422 "$BASE/api/ip/intel?ip=not-an-ip"

check "GET /api/geocode/reverse (Busan)" 200 "$BASE/api/geocode/reverse?lat=35.1681&lng=129.105"
check "GET /api/geocode/reverse invalid -> 422" 422 "$BASE/api/geocode/reverse?lat=999&lng=0"
check "GET /api/system/announcement" 200 "$BASE/api/system/announcement"

# ------------------------------------------------------- site gate + queue
check "GET / locked -> redirect /unlock" 307 "$BASE/"
check "GET /pricing locked -> redirect" 307 "$BASE/pricing"
check "GET /unlock page" 200 "$BASE/unlock"

GATE_JAR=/workspace/.build/gate-cookies.txt
rm -f "$GATE_JAR"
check "GET /api/access-gate (locked)" 200 "$BASE/api/access-gate"
json_check "gate reports queue required" "$LAST_BODY" \
  "d['data']['unlocked'] is False and d['data']['approved'] is False and d['data']['queueRequired'] is True"

check "POST /api/access-gate wrong -> 401" 401 -X POST -H 'content-type: application/json' -d '{"code":"00000000"}' "$BASE/api/access-gate"
json_check "wrong site code" "$LAST_BODY" "d['ok'] is False and d['error']['code']=='INVALID_ACCESS_CODE'"

check "POST /api/access-gate admin code is NOT the site code -> 401" 401 -X POST -H 'content-type: application/json' --data "{\"code\":\"$ADMIN_CODE\"}" "$BASE/api/access-gate"

check "POST /api/access-gate site code -> queue required" 200 -c "$GATE_JAR" -X POST -H 'content-type: application/json' --data "{\"code\":\"$SITE_CODE\"}" "$BASE/api/access-gate"
json_check "site code only queues the visitor" "$LAST_BODY" \
  "d['ok'] is True and d['data']['queueRequired'] is True and d['data']['unlocked'] is False"
lacks_cookie "site code issues no gip_access cookie" "$GATE_JAR" "gip_access"

check "POST /api/access-queue wrong code -> 401" 401 -X POST -H 'content-type: application/json' -d '{"code":"00000000"}' "$BASE/api/access-queue"
json_check "queue rejects wrong code" "$LAST_BODY" "d['error']['code']=='INVALID_ACCESS_CODE'"

FREE_JAR=/workspace/.build/queue-free.txt
rm -f "$FREE_JAR"
check "POST /api/access-queue (site code) -> ticket" 200 -c "$FREE_JAR" -X POST -H 'content-type: application/json' --data "{\"code\":\"$SITE_CODE\",\"label\":\"KEYUM\"}" "$BASE/api/access-queue"
json_check "ticket id/position/status" "$LAST_BODY" \
  "d['data']['ticket']['id'].startswith('GIP-Q-') and d['data']['ticket']['status']=='PENDING' and d['data']['ticket']['position']==1 and d['data']['queueRequired'] is True"
TICKET_FREE=$(jget "$LAST_BODY" "d['data']['ticket']['id']")
has_cookie "gip_queue cookie set" "$FREE_JAR" "gip_queue"

check "GET /api/access-queue (pending poll)" 200 -b "$FREE_JAR" "$BASE/api/access-queue?ticket=$TICKET_FREE"
json_check "poll shows 대기 중" "$LAST_BODY" \
  "d['data']['pending'] is True and d['data']['approved'] is False and d['data']['ticket']['id']=='$TICKET_FREE' and d['data']['pollAfterMs']>0"
check "GET / still locked while pending" 307 -b "$FREE_JAR" "$BASE/"

# ------------------------------------------------------------------- admin
check "GET /api/admin/access-queue unauth -> 401" 401 "$BASE/api/admin/access-queue"
check "POST /api/admin/access-queue unauth -> 401" 401 -X POST -H 'content-type: application/json' --data "{\"id\":\"$TICKET_FREE\",\"action\":\"approve\"}" "$BASE/api/admin/access-queue"

AJAR=/workspace/.build/admin-cookies.txt
rm -f "$AJAR"
check "POST /api/admin/auth wrong -> 401" 401 -X POST -H 'content-type: application/json' -d '{"passcode":"00000000"}' "$BASE/api/admin/auth"
json_check "wrong admin passcode" "$LAST_BODY" "d['error']['code']=='INVALID_ADMIN_PASSCODE'"
check "POST /api/admin/auth correct -> 200" 200 -c "$AJAR" -X POST -H 'content-type: application/json' --data "{\"passcode\":\"$ADMIN_CODE\"}" "$BASE/api/admin/auth"
json_check "admin passcode accepted" "$LAST_BODY" "d['data']['authenticated'] is True and d['data']['via']=='passcode'"
has_cookie "gip_admin cookie set" "$AJAR" "gip_admin"
check "GET /admin page with admin cookie" 200 -b "$AJAR" "$BASE/admin"

check "GET /api/admin/access-queue (admin)" 200 -b "$AJAR" "$BASE/api/admin/access-queue?status=PENDING"
json_check "queue lists the ticket with counts" "$LAST_BODY" \
  "d['ok'] is True and d['data']['pendingCount']>=1 and any(e['id']=='$TICKET_FREE' for e in d['data']['entries']) and d['data']['storage'] in ('memory','database')"

check "POST /api/admin/access-queue approve" 200 -b "$AJAR" -X POST -H 'content-type: application/json' --data "{\"id\":\"$TICKET_FREE\",\"action\":\"approve\"}" "$BASE/api/admin/access-queue"
json_check "plain approval keeps FREE (no premium)" "$LAST_BODY" \
  "d['data']['decided'][0]['status']=='APPROVED' and d['data']['decided'][0]['premium'] is False"

check "GET /api/access-queue approved -> gip_approved" 200 -b "$FREE_JAR" -c "$FREE_JAR" "$BASE/api/access-queue?ticket=$TICKET_FREE"
json_check "poll reports 관리자 수락 완료" "$LAST_BODY" \
  "d['data']['approved'] is True and d['data']['pending'] is False and d['data']['premium'] is False"
has_cookie "approval issues gip_approved" "$FREE_JAR" "gip_approved"

check "GET / after approval -> 200" 200 -b "$FREE_JAR" "$BASE/"
check "GET /pricing after approval -> 200" 200 -b "$FREE_JAR" "$BASE/pricing"
check "GET /api/access-gate after approval" 200 -b "$FREE_JAR" "$BASE/api/access-gate"
json_check "gate reports approved visitor" "$LAST_BODY" "d['data']['approved'] is True and d['data']['unlocked'] is False"
check "GET /standalone-preview.html" 200 "$BASE/standalone-preview.html"

# ------------------------------------------- premium approval (30/day)
PREMIUM_JAR=/workspace/.build/queue-premium.txt
rm -f "$PREMIUM_JAR"
check "POST /api/access-queue (premium applicant)" 200 -c "$PREMIUM_JAR" -X POST -H 'content-type: application/json' --data "{\"code\":\"$SITE_CODE\",\"label\":\"VIP\"}" "$BASE/api/access-queue"
TICKET_PREMIUM=$(jget "$LAST_BODY" "d['data']['ticket']['id']")
check "POST /api/admin/access-queue approve_premium" 200 -b "$AJAR" -X POST -H 'content-type: application/json' --data "{\"id\":\"$TICKET_PREMIUM\",\"action\":\"approve_premium\"}" "$BASE/api/admin/access-queue"
json_check "premium approval marks premium" "$LAST_BODY" "d['data']['decided'][0]['status']=='APPROVED' and d['data']['decided'][0]['premium'] is True"
check "GET /api/access-queue premium -> approved" 200 -b "$PREMIUM_JAR" -c "$PREMIUM_JAR" "$BASE/api/access-queue?ticket=$TICKET_PREMIUM"
json_check "premium ticket approved" "$LAST_BODY" "d['data']['approved'] is True and d['data']['premium'] is True"
check "GET /api/ip/quota (premium visitor)" 200 -b "$PREMIUM_JAR" "$BASE/api/ip/quota"
json_check "premium visitor quota is 30 / day" "$LAST_BODY" \
  "d['data']['dailyLimit']==30 and d['data']['premium'] is True and '프리미엄' in d['data']['label']"
check "GET / with premium approval" 200 -b "$PREMIUM_JAR" "$BASE/"

# ------------------------------------------------------- rejection flow
REJECT_JAR=/workspace/.build/queue-reject.txt
rm -f "$REJECT_JAR"
check "POST /api/access-queue (rejected applicant)" 200 -c "$REJECT_JAR" -X POST -H 'content-type: application/json' --data "{\"code\":\"$SITE_CODE\"}" "$BASE/api/access-queue"
TICKET_REJECT=$(jget "$LAST_BODY" "d['data']['ticket']['id']")
check "POST /api/admin/access-queue reject" 200 -b "$AJAR" -X POST -H 'content-type: application/json' --data "{\"id\":\"$TICKET_REJECT\",\"action\":\"reject\"}" "$BASE/api/admin/access-queue"
json_check "rejection recorded" "$LAST_BODY" "d['data']['decided'][0]['status']=='REJECTED'"
check "GET /api/access-queue rejected" 200 -b "$REJECT_JAR" "$BASE/api/access-queue?ticket=$TICKET_REJECT"
json_check "poll reports rejected" "$LAST_BODY" "d['data']['rejected'] is True and d['data']['approved'] is False"
lacks_cookie "rejected visitor gets no approval" "$REJECT_JAR" "gip_approved"
check "GET / rejected visitor still locked -> 307" 307 -b "$REJECT_JAR" "$BASE/"

# --------------------------------------------- FREE daily quota stops at 10
# The approved FREE visitor already owns the ticket key, so its counter starts at 0.
USED=0
while [ "$USED" -lt 9 ]; do
  check "intel lookup $((USED+1))/9 (charged)" 200 -b "$FREE_JAR" "$BASE/api/ip/intel?ip=8.8.8.8&mode=lookup"
  USED=$((USED+1))
done
check "analyze brings the free visitor to 10/10" 200 -b "$FREE_JAR" -X POST -H 'content-type: application/json' -d '{"ip":"1.1.1.1"}' "$BASE/api/ip/analyze"
json_check "free counter reached the limit" "$LAST_BODY" "d['data']['quota']['usedToday']==10 and d['data']['quota']['dailyLimit']==10"

check "11th FREE lookup -> 429" 429 -b "$FREE_JAR" -X POST -H 'content-type: application/json' -d '{"ip":"9.9.9.9"}' "$BASE/api/ip/analyze"
json_check "quota block message (FREE 10)" "$LAST_BODY" \
  "d['ok'] is False and d['error']['code']=='DAILY_LIMIT' and '10회' in d['error']['message'] and '프리미엄' in d['error']['message']"
check "GET /api/ip/quota shows exhausted" 200 -b "$FREE_JAR" "$BASE/api/ip/quota"
json_check "quota endpoint reports 0 remaining" "$LAST_BODY" \
  "d['data']['usedToday']==10 and d['data']['remainingToday']==0 and d['data']['upgradeHint'] is not None"

# premium visitor is still allowed after the FREE visitor was blocked
check "premium visitor lookup still allowed" 200 -b "$PREMIUM_JAR" -X POST -H 'content-type: application/json' -d '{"ip":"9.9.9.9"}' "$BASE/api/ip/analyze"
json_check "premium counter under 30" "$LAST_BODY" \
  "d['data']['quota']['dailyLimit']==30 and d['data']['quota']['usedToday']==1 and d['data']['quota']['premium'] is True"

# ------------------------------------------------------------ admin lock
check "DELETE /api/admin/auth (lock)" 200 -b "$AJAR" -c "$AJAR" -X DELETE "$BASE/api/admin/auth"
check "GET /api/admin/access-queue after lock -> 401" 401 -b "$AJAR" "$BASE/api/admin/access-queue"

echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
