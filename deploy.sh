#!/usr/bin/env bash
# GLOBAL IP TRACKER -> GitHub Pages 재시도 배포 스크립트
# 사용법: bash deploy-gip/deploy.sh [owner/repo]   (기본값: secsecii/Hosting)
# 하는 일: 1) main 푸시  2) Pages 활성화(main, /)  3) https://<owner>.github.io/<repo>/ 가 200이 될 때까지 폴링
set -uo pipefail
cd "$(dirname "$0")"

REPO="${1:-secsecii/Hosting}"
OWNER="${REPO%%/*}"
NAME="${REPO##*/}"
URL="https://${OWNER}.github.io/${NAME}/"

echo "== 1) git push origin main -> ${REPO} =="
if ! GIT_TERMINAL_PROMPT=0 git push origin main 2>&1 | tail -5; then
  echo "!! push 실패"
fi
PUSHED=$?
# pipefail 없이 tail을 쓰므로 실제 성공 여부는 원격 커밋으로 확인
LOCAL_SHA=$(git rev-parse main)
REMOTE_SHA=$(gh api "repos/${REPO}/commits/main" --jq .sha 2>/dev/null || echo none)
echo "local=${LOCAL_SHA:0:7} remote=${REMOTE_SHA:0:7}"
if [ "$LOCAL_SHA" != "$REMOTE_SHA" ]; then
  echo "!! 원격에 커밋이 올라가지 않았습니다 — GitHub 쓰기 권한이 아직 없습니다. 여기서 중단."
  exit 1
fi

echo "== 2) Pages 활성화 (main, /) =="
gh api -X POST "repos/${REPO}/pages" \
  -f build_type=legacy \
  -f 'source[branch]=main' \
  -f 'source[path]=/' 2>&1 | head -5

echo "== 3) 사이트 응답 확인: ${URL} =="
for i in $(seq 1 18); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "$URL")
  echo "  시도 ${i}: HTTP ${CODE}"
  [ "$CODE" = "200" ] && break
  sleep 10
done

echo "== Pages 최신 빌드 상태 =="
gh api "repos/${REPO}/pages/builds/latest" --jq '{status:.status, error:.error.message, updated:.updated_at}' 2>&1 | head -5
echo "사이트: ${URL}"
