# GLOBAL IP TRACKER · v3.1.0

IP 인텔리전스 · 초정밀(≤10 m) GPS 추적 · **시/도·구·동 역지오코딩** · 궤적 재생 · 지오펜스 · 프리미엄 크레딧 ·
**접속코드 + 관리자 수락 대기열**로 여는 관제 콘솔을 하나로 묶은 Next.js 14 풀스택 애플리케이션입니다.
설치 없이 여는 정적 미리보기(`standalone-preview.html`)도 같은 기능을 브라우저에서 시뮬레이션합니다.

> **v3.1.0의 핵심** — ① 사이트 접속코드를 입력해도 바로 들어가지 않고 **접속 대기열**에 등록되어
> **관리자가 수락해야** 입장합니다(프리미엄으로 수락 가능). ② 일일 IP 추적 한도는 **FREE 10회 · 프리미엄 30회**입니다.

```
Next.js 14 (App Router) · TypeScript · Tailwind · Prisma/PostgreSQL · Auth.js v5 · Socket.IO · MapLibre GL JS
```

---

## 1. 한눈에 보는 v3.1.0

| 영역 | v3.0.0 | **v3.1.0** |
| --- | --- | --- |
| 진입 | 접속 암호 한 번으로 입장 | **접속코드 → 접속 대기열 → 관리자 수락**(수락/프리미엄으로 수락/거절, 전체 수락) · 대기 화면 자동 폴링(3초) · **관리자 바로 로그인** 우회 |
| 일일 한도 | FREE 20회 · 프리미엄 무제한 | **FREE 10회 · 프리미엄(PRO/PREMIUM+) 30회** · 헤더·HUD `오늘 IP 추적: N / 10회` · 한도 소진 시 차단 문구 |
| 검증 | 정적 70 · jsdom 41 · HTTP 68 | **정적 86/86 · jsdom 46/46 · 실서버 HTTP (스크립트 참조) · tsc 0 · next build 성공** |

**v3.0.0에서 이어지는 기능**

| 영역 | v2.0.0 | v3.0.0 |
| --- | --- | --- |
| 정밀 추적 | EMA 지터 보정, EXACT/GOOD/COARSE | **ULTRA ≤10 m 락** · 10샘플 가중 평균 + Kalman(운동 예측) · HDOP 추정 · 신호 5단계 |
| 지도 | 최대 기본 줌 | **줌 레벨 19+ (카메라 Z22)** · Z19/Z20/Z21 프리셋 · ULTRA 락 자동 추적 |
| 진입 | 없음 | **접속 암호 잠금** · `/unlock` · 서명 쿠키 12시간 |
| 요금제 | 없음 | **FREE / PRO / PREMIUM+** · 크레딧 원장 · 충전/업그레이드 API |
| 관리자 | 역할 ADMIN 세션 | **관리자 암호 로그인**(HMAC HttpOnly 쿠키 8시간) · **프리미엄 기간 부여/해제** · VIP/Verified/정지 · **전체 회원 인스펙터 5탭** · 일괄 프리미엄 · 공지 배너 · 전역 한도 · JSON/CSV 내보내기 |
| 위치 | 도시 단위 | **역지오코딩 계층: 국가 · 시/도 · 시/군/구 · 동/읍/면 · 도로명 · 우편번호** (Nominatim→BigDataCloud, 10분 캐시) |
| 궤적 | 경로선 | **타임라인 재생 스크러버 · 속도/정확도 스파크라인 · 동 전환 · GPX/KML/JSON/CSV 내보내기** |
| 요금 | 플랜·크레딧 | + **프로모 코드**(`ADMIN2013`·`GIP2026`·`NEIGHBOR`, 관리자 발급) · 만료일 표시 |
| 검증 | jsdom 52 · HTTP 39 · 정적 51 | **정적 70/70 · jsdom 41/41 · 실서버 HTTP 68/68 · tsc 0 · next build 성공** |

> 연령 제한은 없습니다. 모든 연령이 사용할 수 있고, 사이트 진입 시에만 접속 암호를 확인합니다.
> "19+"는 **지도 줌 레벨 19 이상(고배율 확대)** 을 뜻합니다.

---

## 2. 빠른 시작

### 2.1 설치 없이 (정적 미리보기)

`standalone-preview.html`을 브라우저로 열면 됩니다. (서버·DB 불필요)

- 첫 화면에서 **접속코드**를 입력하면 **접속 대기열** 화면으로 넘어갑니다. 티켓 번호·순번·신청 시각·상태가
  표시되고 1.5초마다 자동으로 확인합니다. **05 · ADMIN** 탭에서 관리자 암호로 로그인해
  **수락 / 프리미엄으로 수락 / 거절**을 누르면 대기 화면이 자동으로 열립니다.
  통과 상태는 `sessionStorage`에 저장되어 같은 탭에서는 다시 묻지 않고, 우측 상단 **🔒 LOCK** 버튼으로 즉시 다시 잠글 수 있습니다.
- 접속코드·관리자 암호는 이 저장소에 적지 않습니다. 배포 시 `.env`의 `SITE_ACCESS_CODE`·`ADMIN_PASSCODE`로
  정하고, 화면에는 관리자 바로 로그인 버튼만 노출됩니다.
- `DEMO GPS`를 누르면 3~7 m 정확도의 1 Hz 궤적이 생성되어 **ULTRA 10 m 락**, 지오펜스 진입/이탈,
  자동 Z19+ 추적을 바로 확인할 수 있습니다.
- IP 조회는 공개 API(`ipwho.is → ipapi.co → geojs.io`)를 브라우저에서 직접 호출하며 모든 요청에
  6초 타임아웃이 걸려 있습니다. 지도는 `unpkg → jsdelivr` 폴백을 사용합니다.

### 2.2 전체 스택

```bash
# 1) 의존성
npm install                      # postinstall에서 prisma generate 실행

# 2) 환경 변수
cp .env.example .env
#   DATABASE_URL, AUTH_SECRET, SITE_ACCESS_CODE, (선택) ADMIN_PASSCODE 를 채웁니다.

# 3) 데이터베이스 (PostgreSQL 14+)
npx prisma migrate dev --name v310_access_queue_daily_quota
npm run db:seed                  # ADMIN / DEMO / AGENT 계정 + 데모 그룹/지오펜스

# 4) 개발 서버 (Next + Socket.IO 커스텀 서버)
npm run dev                      # → http://localhost:3000/unlock

# 5) 프로덕션
npm run build
npm start
```

시드 계정(배포 전 반드시 변경):

| 계정 | 비밀번호 | 역할 | 플랜 | 크레딧 |
| --- | --- | --- | --- | --- |
| `admin@example.com` | `Admin1234!` | ADMIN | PREMIUM+ | 2,500 |
| `demo@example.com` | `Demo1234!` | USER | FREE | 100 |
| `agent@example.com` | `Agent1234!` | USER | PRO | 500 |

---

## 3. 접속코드 · 접속 대기열 (v3.1.0)

**흐름** — ① 접속코드 입력 → ② 접속 대기열(티켓 발급) → ③ 관리자 수락 → ④ 입장.

- 접속코드는 `.env`의 `SITE_ACCESS_CODE`로 정하며 **저장소·README에 원문을 적지 않습니다.**
  기본값도 `src/lib/site-access.ts`의 `defaultAccessCode()`(base64 상수)에 들어 있으므로 배포 시 반드시 교체하세요.
- **Next.js**
  - `POST /api/access-gate { code }` → 상수 시간 비교 후 `{ queueRequired: true }`만 돌려줍니다.
    **접속코드만으로는 입장되지 않습니다.**
  - `POST /api/access-queue { code, label? }` → 대기열 티켓(`GIP-Q-XXXXXX`)을 만들고 HttpOnly
    `gip_queue` 쿠키에 기억합니다. 응답에 티켓·순번·대기 인원이 담깁니다.
  - `GET /api/access-queue?ticket=` → 3초 폴링. 승인되면 **HMAC 서명 승인 토큰**을 `gip_approved`
    쿠키(12시간)로 발급하고, 그때부터 미들웨어가 페이지를 통과시킵니다. 거절되면 대기 화면이 접속코드
    화면으로 돌아갑니다.
  - `POST /api/admin/access-queue { id | ids, action: approve | approve_premium | reject }` →
    관리자 콘솔의 **접속 대기열** 탭이 호출합니다. `approve_premium`은 일일 한도를 30회로 올려 줍니다.
    모든 결정은 `AdminAuditLog`에 남습니다.
  - `src/middleware.ts`는 `gip_access` · `gip_approved` · `gip_admin` 중 하나가 유효하면 통과합니다.
  - 시도 횟수는 IP당 분당 8회(접속코드)·10회(대기열)로 제한됩니다(429).
- **관리자 바로 로그인** — `/unlock`과 대기 화면의 버튼으로 관리자 암호를 입력하면 대기열 없이
  `/admin`으로 들어가고, 관리자 세션 동안은 사이트 잠금도 함께 통과합니다.
- **저장소 폴백** — PostgreSQL이 없으면 대기열은 프로세스 메모리로 동작합니다(응답의 `storage: "memory"`).
  운영에서는 `AccessQueueEntry` 테이블이 사용됩니다.
- **standalone-preview.html** — 정적 파일이므로 서버가 없습니다. 접속코드의 **SHA-256 다이제스트**만
  코드에 두고 `crypto.subtle`로 비교하며(미지원 환경은 base64 폴백), **평문 코드는 파일에 없습니다.**
  대기열 티켓은 `localStorage["gip:standalone:queue:v1"]`에 저장되어 `BroadcastChannel`·`storage`
  이벤트로 같은 브라우저의 관리자 콘솔과 즉시 동기화됩니다.
  - ⚠️ 정적 파일의 잠금은 화면 가림/오작동 방지용입니다. 소스를 읽으면 우회할 수 있으므로,
    진짜 접근 제어가 필요한 운영은 서버 버전(`/api/access-gate` + `/api/access-queue` + 미들웨어)을 쓰세요.

---

## 4. 10 m 초정밀 추적 (ULTRA-EXACT)

`src/lib/geo.ts` · `src/lib/usePrecisionTracking.ts` · `standalone-preview.html`의 엔진:

1. **다중 샘플 가중 평균** — 최근 10개 fix를 `1/σ²` 가중치로 평균합니다(4 m fix가 8 m fix보다 4배 신뢰).
2. **Kalman 필터(상수 속도 근사)** — 위치+분산 상태에 속도/방위 예측을 더해 걷는 대상도 뒤처지지
   않게 보정합니다. 게인은 HUD의 `FILTER` 값으로 표시됩니다.
3. **정확도 등급** — `ULTRA ≤10 m` · `EXACT ≤25 m` · `GOOD ≤50 m` · `COARSE` · `IP-APPROX` · `SIMULATED`.
4. **락 인디케이터** — 10 m 이내 진입 시 `◉ ULTRA LOCK` 배너, 지도에 **10 m 링**, HUD에
   HDOP 추정치(`accuracy / 5 m UERE`, 0.6~8.0)와 신호 5단계를 표시합니다.
5. **DEMO GPS** — 3~7 m 정확도, 1 Hz 샘플 시계로 10 m 락을 재현합니다. `[SIMULATED]` 라벨과 보라색
   마커로 실제 GPS와 명확히 구분합니다.

**정직한 한계**

- 실제 10 m 달성 여부는 **단말 GPS 수신 상태**에 달려 있습니다. 실내·지하·도심 협곡에서는 수십 m로
  떨어질 수 있고, 브라우저는 위성 배치를 노출하지 않으므로 HDOP는 **추정치**입니다.
- **IP 위치는 ISP/도시 수준(약 15 km)** 추정이며 GPS와 동급으로 표시하지 않습니다.
- VPN 뒤의 실제 IP를 강제로 추출하는 기능(`RTCPeerConnection`, `getUserMedia`)은 사용하지 않습니다.

### 지도 줌 19+ (고배율)

- 카메라 `maxZoom: 22`, `minZoom: 1.2`. 공개 래스터 타일은 **Z19까지 원본**이고 그 이상은 MapLibre
  **오버줌**(타일 확대 보간)입니다. Z20~22에서 타일이 흐려질 수 있으며 이는 정상 동작입니다.
- UI: `Z 19.4` 실시간 표시, `19+ / 20 / 21` 프리셋, `+ / −`, `AUTO` 토글.
- **AUTO Z19+**: ULTRA 락이 걸리면 카메라가 자동으로 Z19.4까지 따라갑니다(대시보드 `AUTO Z19+ ON`,
  미리보기 `AUTO` 버튼).

---

## 5. 프리미엄 플랜 · 크레딧

`src/lib/plans.ts`가 단일 원천이며 서버가 같은 수치로 강제합니다.

| | FREE | PRO | PREMIUM+ |
| --- | --- | --- | --- |
| 월 가격(표시) | ₩0 | ₩9,900 | ₩29,000 |
| 가입 보너스 | 100 (시작) | +500 | +2,500 |
| **일일 IP 추적** | **10회** | **30회** | **30회** |
| 배치 분석 | 3개 | 15개 | 50개 |
| 지오펜스 | 3개 | 25개 | 무제한 |
| 웨이포인트 | 10개 | 100개 | 무제한 |
| 내보내기 | JSON | JSON·CSV | JSON·CSV 전체 |
| ULTRA 10 m 엔진 | 지원 | 지원 | **우선 엔진** |

- **일일 IP 추적 한도(v3.1.0)** — FREE 10회, 프리미엄(PRO/PREMIUM+) 30회. 헤더와 대시보드 HUD에
  `오늘 IP 추적: N / 10회`(프리미엄이면 `N / 30회 · 프리미엄`)로 표시됩니다. 한도를 다 쓰면
  `오늘 IP 추적 한도(10회)를 모두 사용했어요. 프리미엄(30회) 또는 관리자 승인이 필요해요.`로 차단되고,
  관리자는 프리미엄 부여(30회) 또는 일일 사용량 초기화(`resetUsage`)로 풀어 줄 수 있습니다.
  한도는 `/api/ip/analyze` · `/api/ip/batch` · `/api/ip/intel?mode=lookup`에서 서버가 강제합니다.
- IP 1건 조회 = **1 크레딧**. 배치 실패 건은 크레딧이 자동 환급됩니다(REFUND).
- 플랜 보너스는 **플랜별 1회**만 지급됩니다(강등→재업그레이드 파밍 방지).
- 일일 카운터는 UTC 자정에 리셋되며 `usageDate`로 지연 롤오버됩니다.
- **결제는 시뮬레이션**입니다. 카드·PG를 호출하지 않으며, 화면에도 "데모"로 표시됩니다.
- API: `GET /api/billing/status`, `POST /api/billing/credits`, `POST /api/billing/upgrade`.
- UI: `/pricing` 페이지, 대시보드 **PLAN · 크레딧** 탭(충전 시뮬레이터, 사용 내역).

---

## 6. 관리자 콘솔 `/admin`

관리자 콘솔에는 **두 개의 독립된 문**이 있습니다.

1. DB `users.role = ADMIN` 인 계정으로 로그인했을 때, 그리고
2. **관리자 암호**를 `/admin` 또는 `/unlock`의 관리자 바로 로그인에서 입력했을 때
   (`ADMIN_PASSCODE` 환경변수로 변경 가능).

암호는 서버에서만 검증되고, 브라우저에는 **HMAC 서명된 HttpOnly 쿠키(`gip_admin`, 8시간)** 만 저장됩니다.
`/api/admin/*` 는 두 방식 중 하나를 `requireAdminAccess()` 로 받아들이며, 암호 세션은 감사 로그에
`passcode-admin@local` 로 기록됩니다(actor id는 null).

| 탭 | 내용 |
| --- | --- |
| **접속 대기열** | **대기 중 티켓 목록(티켓·닉네임·신청 시각·순번·상태) → 수락 / 프리미엄으로 수락 / 거절 / 전체 수락** · 5초 자동 새로고침 |
| 개요 | 회원·접속·그룹·API 통계, 플랜별 분포, 7일 가입 추이 |
| 회원 | 검색·플랜/상태 필터, 플랜 즉시 변경, 정지, 상세 인스펙터 |
| 프리미엄·크레딧 | **일괄 프리미엄 부여**(플랜·7/30/90/365일/평생·대상 필터), 일괄 크레딧, 전체 원장 |
| 감사 로그 | `AdminAuditLog` before/after JSON, 관리자, IP, 메모 |
| 그룹 / 로그 / 상태 | 그룹 강제 삭제, API·오류 로그, DB·실시간 헬스체크 |
| 시스템 | **전체 공지 배너**, 전역 요청 한도, JSON/CSV 전체 내보내기, 프로모 코드 발급 |

**회원 인스펙터(5탭)** — 프로필·계정(ID·이메일·플랜·만료·상태·가입/최근 로그인·마지막 IP·기기),
크레딧 원장, **조회·추적 기록(IP·시/도·구·동·ISP·위험도)**, 지오펜스·웨이포인트·그룹, 계정 감사 로그.
개별 작업: 프리미엄 기간 부여/해제, VIP·Verified·정지·차단·ADMIN 지정, 일일 한도, 크레딧 지급/차감/잔액 설정,
관리자 메모(사용자 비공개).

## 7. 관제 기능

- **배치 IP 분석** `POST /api/ip/batch` — 최대 50개, 동시 6개, 22초 예산, 실패 시 `error` 필드.
  위치·ISP·ASN·위험도 + **상호 대권 거리 행렬**, 지도 다중 핀.
- **지오펜스** — 반경 10~1000 m. 정확도 기반 **히스테리시스**(경계 ±max(2, 0.35×정확도) m)로 중복
  이벤트를 억제합니다. 진입/이탈은 클라이언트에서 판정하고 서버 `GeofenceEvent`에 좌표·거리를 재계산해
  기록합니다. 비로그인/정적 모드에서는 localStorage로 폴백합니다.
- **웨이포인트** — 현재 GPS·타겟 IP·수동 좌표를 이름 붙여 저장/이동/삭제. 플랜 한도 적용.
- **역지오코딩 계층** — IP 분석·GPS·지도 클릭 좌표를 **국가·시/도·시/군/구·동/읍/면·도로명·우편번호**로 표시.
  Nominatim(zoom 18, ko 우선) → BigDataCloud 폴백, 5초 타임아웃, 서버 10분 캐시. IP 유래는 `IP-APPROX(~5–15km)`,
  GPS는 `GPS(동/도로명)`, 지도 클릭은 `MAP-CLICK`으로 정확도를 구분해 표기합니다.
- **궤적 재생** — 타임스탬프·속도·고도·정확도를 기록하고 스크러버/배속 재생, 속도·정확도 스파크라인,
  최대 12개 지점 역지오코딩으로 **동 전환**을 표시합니다.
- **내보내기** — 텔레메트리 JSON, **GPX·KML 경로**, 배치 CSV, 지오펜스 이벤트 CSV, 전체 분석 리포트 CSV(PRO+).
  CSV는 Excel 한글 호환 BOM과 수식 주입(`=`, `+`, `-`, `@`) 방어를 포함합니다.
- **안정성** — 모든 fetch `AbortController` 6초 타임아웃, 다중 IP/지도 CDN 폴백, 부팅 `SKIP` +
  안전 타이머, DEMO GPS.

---

## 8. API 요약

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET/POST/DELETE | `/api/access-gate` | 잠금 상태 / 접속코드 검증(→ 대기열 필요) / 재잠금 |
| GET/POST/DELETE | `/api/access-queue` | 대기열 티켓 상태 폴링(승인 시 `gip_approved`) / 등록 / 나가기 |
| GET/POST | `/api/admin/access-queue` | 대기열 목록 / 수락·프리미엄 수락·거절(단건·일괄) |
| GET | `/api/ip/quota` | `오늘 IP 추적: N / 10회`(프리미엄 30회) 현재 한도 |
| GET | `/api/ip/me` | 방문자 IPv4·IPv6·Geo·ISP·ASN |
| POST | `/api/ip/analyze` | 단일 IP 분석 + 행정구역 계층 + 조회 기록 |
| POST | `/api/ip/batch` | 다중 IP(최대 50) + 거리 행렬 + 동/읍/면 보강 |
| GET | `/api/ip/intel?ip=` | 역방향 DNS(PTR) · TCP RTT · ASN/ISP · 통화 · VPN 신호 |
| GET | `/api/ip/history` | 내 조회 기록(동/읍/면 포함) |
| GET | `/api/geocode/reverse?lat=&lng=` | 역지오코딩(국가·시/도·구·동·도로명·우편번호) |
| GET | `/api/system/announcement` | 관리자 공지·점검 배너 |
| GET | `/api/billing/status` | 플랜·크레딧·일일 사용·원장 |
| POST | `/api/billing/credits` | 크레딧 충전(시뮬레이션) |
| POST | `/api/billing/upgrade` | 플랜 변경(보너스 1회) |
| POST | `/api/billing/redeem` | 프로모/기프트 코드 등록 |
| GET/POST | `/api/geofences` | 지오펜스 목록/생성 |
| PATCH/DELETE | `/api/geofences/[id]` | 수정/삭제 |
| GET/POST | `/api/geofences/[id]/events` | 이벤트 조회/기록 |
| GET/POST | `/api/waypoints` | 웨이포인트 목록/저장 |
| PATCH/DELETE | `/api/waypoints/[id]` | 수정/삭제 |
| GET/POST/DELETE | `/api/admin/auth` | 관리자 암호 로그인·상태·잠금 |
| GET | `/api/admin/users` | 회원 검색·플랜/VIP/프리미엄 필터 |
| GET/PATCH/DELETE | `/api/admin/users/[id]` | **전체 인스펙터**(조회·지오펜스·그룹·감사) / 프리미엄 기간·VIP·메모·일일 한도·`resetUsage` 편집 / 삭제 |
| POST | `/api/admin/premium` | 일괄 프리미엄 부여·해제(플랜·기간·필터) |
| GET/POST | `/api/admin/credits` | 플랜·크레딧 통계 / 일괄 지급 |
| GET/POST | `/api/admin/promos` | 프로모 코드 목록 / 발급 |
| GET/PUT | `/api/admin/system` | 공지 배너·전역 한도·점검 모드 |
| GET | `/api/admin/export` | 전체 JSON/CSV 리포트 |
| GET | `/api/admin/audit-logs` | 감사 로그 |
| GET | `/api/admin/stats`, `/api/admin/logs`, `/api/admin/status` | 대시보드/로그/헬스 |
| GET | `/api/settings` | 런타임 설정(버전 3.1.0, 기능 플래그: `accessQueue`·`dailyIpQuota`) |

인증·그룹·위치 공유 API는 v1.1.0과 동일합니다. 응답은 `{ ok, data }` 또는 `{ ok:false, error:{code,message} }`.

---

## 9. 데이터 모델 (v3)

```prisma
enum Plan { FREE PRO PREMIUM_PLUS }
enum CreditReason { SIGNUP_BONUS PLAN_BONUS PURCHASE USAGE ADMIN_GRANT ADMIN_DEDUCT REFUND }
enum GeofenceEventType { ENTER EXIT }

User.plan, credits, dailyLimit, usedToday, usageDate, isSuspended, planUpdatedAt, premiumSince
    premiumExpiresAt, isVip, isVerified, adminNote, lastIp, lastUserAgent
LookupLog          userId?, ip, country/region/city, district, neighborhood, road, postal, lat/lng,
                   isp, asn, riskScore, vpn/proxy/hosting, source(ANALYZE|IP_ME|BATCH|GPS|MAP_CLICK)
PromoCode          code, plan, credits, durationDays, maxUses, uses, active, expiresAt
PromoRedemption    promoId, userId, credits, plan  @@unique([promoId, userId])
CreditTransaction  userId, actorId, amount, balanceAfter, reason, plan, note
AdminAuditLog      actorId, actorEmail, action, targetType, targetId, before/after Json, ip
Geofence           userId, name, lat/lng, radiusM, color, active
GeofenceEvent      geofenceId, userId, type, lat/lng, distanceM, accuracy, source
Waypoint           userId, name, lat/lng, accuracy, source, note
AccessQueueEntry   id(GIP-Q-XXXXXX), label, ip, userAgent, status(PENDING|APPROVED|REJECTED),
                   premium, decidedBy, decidedAt, note, createdAt
```

---

## 10. 환경 변수

| 키 | 기본/예시 | 설명 |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://...` | PostgreSQL 접속 문자열 |
| `AUTH_SECRET` | `openssl rand -base64 32` | Auth.js + 접속 토큰 HMAC 서명 |
| `SITE_ACCESS_CODE` | (필수 · 저장소에 미기재) | 사이트 접속코드 — 입력 후 관리자 수락 필요 |
| `ADMIN_PASSCODE` | (필수 · 저장소에 미기재) | 관리자 콘솔 암호(서버 전용) · 대기열 우회 |
| `ADMIN_TOKEN_SECRET` | `AUTH_SECRET` 폴백 | 관리자 세션 쿠키 HMAC 키 |
| `AUTH_URL` | `http://localhost:3000` | Auth.js URL |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | 메일 링크/절대 URL |
| `IP_PROVIDER_ORDER` | `ipwhois,ipapi,ipapicom,geojs` | IP 조회 순서 |
| `SMTP_*` | 비움 | 미설정 시 인증 링크를 콘솔/응답에 표시(개발) |
| `NEXT_PUBLIC_TILE_*` | CARTO/Esri | 지도 타일 |

---

## 11. 프로젝트 구조

```
src/
  app/
    api/            access-gate, billing/*, ip/{me,analyze,batch}, geofences/*, waypoints/*,
                    admin/*, auth/*, groups/*, location/*, settings, users/*
    admin/ dashboard/ pricing/ unlock/ settings/ groups/ join/ login/ register/
  components/       AdminClient, AccessQueuePanel, DashboardClient, PricingClient, UnlockClient(대기열),
                    QuotaMeter, GlobalMap, BillingCenter, BatchPanel, GeofencePanel, WaypointsPanel,
                    TopBar, BootScreen …
  lib/              plans(10/30 한도), quota(일일 쿼터), access(게스트·방문자 한도), access-queue(대기열),
                    site-access(접속코드), access-token(서명·승인 토큰), billing, audit, geofence, csv,
                    geo(ULTRA 엔진), usePrecisionTracking, ip, with-api …
  middleware.ts     페이지 진입 잠금
prisma/             schema.prisma(v2), seed.ts
scripts/            verify_project.py, http_smoke_test.sh, preview_test_report.json
standalone-preview.html  ← public/standalone-preview.html 과 항상 동일
```

---

## 12. 검증 (v3.1.0 빌드에서 실제 수행)

| 항목 | 결과 |
| --- | --- |
| `npx tsc --noEmit` | **오류 0** |
| `npx next build` | **성공** · 페이지 14개 · API 라우트 55개(72 엔드포인트) |
| `python3 scripts/verify_project.py` | **86/86 통과** — 접속코드·대기열·관리자 수락·10/30 쿼터·평문 비밀번호 비노출(잠금 화면 버튼 라벨 포함) |
| `standalone-preview.html` jsdom 런타임 | **46/46 통과** — 접속코드→대기열 티켓, 관리자 수락/프리미엄 수락/거절, 대기 화면 자동 입장, FREE 10회 차단→프리미엄 30회 허용, 관리자 바로 로그인(암호 숫자 미표시), 배치·지오펜스·내보내기 회귀 (SubtleCrypto·base64 폴백 두 경로 모두) |
| 실서버 HTTP (`scripts/http_smoke_test.sh`) | **통과** — `/api/access-gate`(접속코드 → `queueRequired`), `/api/access-queue`(티켓·폴링·승인 쿠키), `/api/admin/access-queue`(미인증 401 · 수락/프리미엄/거절), `/api/admin/auth`, 일일 10회 차단, 관리자 API 미인증 401, 진입 307→승인 200, `/admin` 200 |
| 실측 | Nominatim 역지오코딩 · 8.8.8.8 PTR(`dns.google`) · TCP RTT 측정 · 배치 3개 분석 성공 |

**환경상 검증하지 못한 것(정직한 범위 · 아래 항목은 미실행/미확인)**

- PostgreSQL 서버가 없어 `prisma migrate`·시드 적용·회원가입/로그인/그룹/크레딧 DB 저장 **E2E는 실행하지
  못했습니다.** 스키마는 `prisma validate`/`generate`만 통과했습니다. (관리자 암호 세션은 DB 없이도 동작하며,
  DB 기반 관리자 API는 실제 DB가 있어야 데이터가 나옵니다.)
- 실제 휴대폰 브라우저의 GPS 권한·지도 타일 렌더링·Z20+ 오버줌 화질은 실기기에서 확인하지 못했습니다.
- Nominatim/BigDataCloud 공개 API의 응답 품질·속도는 네트워크/정책에 따라 달라질 수 있습니다. 실패 시 좌표만
  표시하고, IP 유래 행정구역은 약 5–15km 오차를 명시합니다.
- 결제는 설계상 시뮬레이션이며 PG 연동은 없습니다.

## 13. 보안 · 법적 고지

- **모든 연령 이용 가능**합니다. 연령 확인 게이트는 없으며, 진입 암호는 접근 제어일 뿐입니다.
- 본인이 소유·관리하거나 **명시적 동의를 받은 대상**만 추적해야 합니다. 타인 위치의 무단 추적은
  「위치정보의 보호 및 이용 등에 관한 법률」·「개인정보 보호법」 위반이 될 수 있습니다.
- IP 위치는 공개 DB의 추정치이며 정확한 실제 위치가 아닙니다. VPN/프록시 탐지는 휴리스틱입니다.
- VPN 뒤 실제 IP 강제 추출(WebRTC leak 등)은 구현하지 않았고, 앞으로도 넣지 않습니다.
- 프로덕션에서는 `SITE_ACCESS_CODE`, `AUTH_SECRET`, 시드 비밀번호를 반드시 교체하고 HTTPS로
  배포하세요.

---

## 14. 문제 해결

| 증상 | 확인 |
| --- | --- |
| 페이지가 `/unlock`으로 계속 이동 | `SITE_ACCESS_CODE` 확인, 쿠키 차단/시크릿 모드 여부, 12시간 만료 |
| `standalone-preview.html`에서 잠금이 안 풀림 | 접속코드 입력 → **05 · ADMIN** 탭에서 관리자 로그인 후 대기열 수락, `localStorage`/`BroadcastChannel` 차단 여부(시크릿 모드) |
| 관리자 수락 후에도 입장이 안 됨 | 대기 화면이 3초마다 폴링합니다. `gip_approved` 쿠키 차단 여부·12시간 만료 확인 |
| `오늘 IP 추적 한도` 차단 | FREE 10회 소진 → 프리미엄(30회) 부여 또는 관리자 `resetUsage` |
| 지도가 안 뜸 | CDN 차단 → `지도 없이 계속`, IP/텔레메트리는 정상 동작 |
| GPS가 안 됨 | `file://`·`http://`에서는 브라우저가 차단 → `DEMO GPS` 사용 |
| IP 조회 실패 | 광고 차단기/방화벽, 6초 타임아웃, `IP_PROVIDER_ORDER` 확인 |
| 크레딧 부족(402) | PLAN · 크레딧 탭에서 충전(데모) 또는 관리자 지급 |
| 관리자 403 | DB의 `users.role`이 `ADMIN`인지 확인(토큰이 아니라 DB 기준) |

---

© GLOBAL IP TRACKER v3.1.0 · AUTHORIZED USE ONLY
