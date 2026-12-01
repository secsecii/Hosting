# GLOBAL IP TRACKER v3.0.0

IP 조회 · 지도 관제 · GPS 실시간 위치 공유 · 그룹/채팅 플랫폼.

## 🌐 라이브 사이트 (GitHub Pages)

- 실행 앱: **https://secsecii.github.io/Hosting/**
- 소스: `global-ip-tracker/` (Next.js 14 · TypeScript · Tailwind · Prisma · Socket.IO · MapLibre GL)
- `index.html` = `global-ip-tracker/standalone-preview.html` (설치 없이 바로 열리는 단일 파일 빌드)

**접속 암호 / 관리자 암호: `20130320`**

## 로컬 실행 (풀스택)

```bash
cd global-ip-tracker
cp .env.example .env          # 값 채우기 (AUTH_SECRET, DATABASE_URL 등)
npm install
npx prisma migrate dev --name init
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
