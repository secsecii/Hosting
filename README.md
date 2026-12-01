# GLOBAL IP TRACKER v3.1.0

IP 조회 · 지도 관제 · GPS 실시간 위치 공유 · 그룹/채팅 플랫폼.

## 🌐 라이브 사이트 (GitHub Pages)

- 실행 앱: **https://secsecii.github.io/Hosting/**
- 소스: `global-ip-tracker/` (Next.js 14 · TypeScript · Tailwind · Prisma · Socket.IO · MapLibre GL)
- `index.html` = `global-ip-tracker/standalone-preview.html` (설치 없이 바로 열리는 단일 파일 빌드)

## 접속 방법 (v3.1.0)

1. 첫 화면에서 **접속코드**를 입력합니다. (코드는 저장소에 적지 않습니다 — 배포 환경의 `SITE_ACCESS_CODE`)
2. 접속코드가 맞으면 **접속 대기열** 화면에 티켓 번호·순번이 표시됩니다.
3. **05 · ADMIN** 탭에서 관리자 암호로 로그인한 뒤 대기열에서 **수락**(또는 **프리미엄으로 수락**)을 누르면
   대기 화면이 자동으로 열리고 입장합니다.
4. 관리자 암호는 `/unlock` 화면의 **관리자 바로 로그인**으로도 들어갈 수 있습니다(대기열 우회, `ADMIN_PASSCODE`).
   화면에는 암호 숫자를 표시하지 않습니다 — 버튼 라벨은 **관리자 바로 로그인**뿐입니다.

일일 IP 추적 한도는 **FREE 10회 · 프리미엄(PRO/PREMIUM+) 30회**이며, 한도를 다 쓰면
`오늘 IP 추적 한도(10회)를 모두 사용했어요. 프리미엄(30회) 또는 관리자 승인이 필요해요.`로 안내합니다.

> 정적 미리보기의 잠금·대기열은 화면 가림용입니다(소스를 읽으면 우회 가능). 실제 접근 제어는
> 서버 버전의 `/api/access-gate` · `/api/access-queue` + 미들웨어가 담당합니다.
> 접속코드·관리자 암호 원문은 이 문서에 적지 않습니다.

## 로컬 실행 (풀스택)

```bash
cd global-ip-tracker
cp .env.example .env          # 값 채우기 (AUTH_SECRET, DATABASE_URL, SITE_ACCESS_CODE, ADMIN_PASSCODE)
npm install
npx prisma migrate dev --name v310_access_queue_daily_quota
npm run db:seed               # 데모 계정·프로모 코드 생성
npm run dev                   # http://localhost:3000
```

데모 계정(시드): `admin@globaliptracker.app` / `Admin1234!`,
`demo@globaliptracker.app` / `Demo1234!`, `agent@globaliptracker.app` / `Agent1234!`

## Vercel / Render 배포

Root Directory 를 `global-ip-tracker` 로 지정하고, 환경 변수는 `global-ip-tracker/.env.example`
목록을 그대로 등록하면 됩니다. PostgreSQL(Supabase · Neon · Render Postgres) 연결 후
`npx prisma migrate deploy` 를 실행하세요.

> ⚠️ 배포 전 `SITE_ACCESS_CODE`, `ADMIN_PASSCODE`, `AUTH_SECRET`, 시드 비밀번호를 반드시 교체하세요.
