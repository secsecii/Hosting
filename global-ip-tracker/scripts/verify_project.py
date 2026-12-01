#!/usr/bin/env python3
"""
GLOBAL IP TRACKER — 정적 프로젝트 검증기
=========================================

Node.js/PostgreSQL 없이도 프로젝트 구조와 소스 정합성을 검증합니다.
(실제 빌드/타입체크는 `npm install && npx tsc --noEmit && npm run build`로 수행하세요.)

검사 항목
  1. 필수 파일/디렉터리 존재
  2. package.json 의존성·스크립트
  3. Prisma 스키마 (모델, enum, 관계, 초대 코드 unique)
  4. 스펙에 정의된 모든 API 라우트와 HTTP 메서드
  5. TypeScript/TSX 소스의 괄호 균형 (문자열·주석·템플릿·정규식 제거 후)
  6. 로컬 임포트(@/ 별칭, 상대 경로) 해석
  7. 클라이언트 컴포넌트의 "use client" 지시문
  8. .env.example / README / standalone-preview.html 필수 요소

사용법:
  python3 scripts/verify_project.py            # 요약 출력
  python3 scripts/verify_project.py --json     # JSON만 출력
  python3 scripts/verify_project.py --strict   # 경고도 실패로 처리
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

GREEN = "\033[92m"
RED = "\033[91m"
YELLOW = "\033[93m"
DIM = "\033[2m"
BOLD = "\033[1m"
RESET = "\033[0m"


# ---------------------------------------------------------------------------
# 결과 모델
# ---------------------------------------------------------------------------
@dataclass
class Check:
    name: str
    ok: bool
    detail: str = ""
    level: str = "error"  # error | warning


@dataclass
class Report:
    checks: list[Check] = field(default_factory=list)
    counts: dict[str, int] = field(default_factory=dict)

    def add(self, name: str, ok: bool, detail: str = "", level: str = "error") -> None:
        self.checks.append(Check(name=name, ok=ok, detail=detail, level=level))

    @property
    def errors(self) -> list[Check]:
        return [c for c in self.checks if not c.ok and c.level == "error"]

    @property
    def warnings(self) -> list[Check]:
        return [c for c in self.checks if not c.ok and c.level == "warning"]


# ---------------------------------------------------------------------------
# 소스 스캐너: 문자열/주석/템플릿/정규식을 제거해 괄호만 남긴다
# ---------------------------------------------------------------------------
REGEX_PRECEDING = set("(,=:[!&|?{};+-*%<>~^")


def strip_source(source: str) -> str:
    """문자열·주석·템플릿 리터럴·정규식 리터럴을 공백으로 치환한다(줄바꿈 유지)."""
    out: list[str] = []
    i = 0
    n = len(source)
    last_significant = ""

    while i < n:
        ch = source[i]
        nxt = source[i + 1] if i + 1 < n else ""

        # line comment
        if ch == "/" and nxt == "/":
            while i < n and source[i] != "\n":
                out.append(" ")
                i += 1
            continue

        # block comment
        if ch == "/" and nxt == "*":
            out.append("  ")
            i += 2
            while i < n and not (source[i] == "*" and i + 1 < n and source[i + 1] == "/"):
                out.append("\n" if source[i] == "\n" else " ")
                i += 1
            out.append("  ")
            i += 2
            continue

        # strings
        if ch in "\"'":
            quote = ch
            out.append(" ")
            i += 1
            while i < n:
                if source[i] == "\\":
                    out.append("  ")
                    i += 2
                    continue
                if source[i] == quote:
                    out.append(" ")
                    i += 1
                    break
                if source[i] == "\n":  # unterminated — bail out at newline
                    out.append(" ")
                    break
                out.append(" ")
                i += 1
            last_significant = quote
            continue

        # template literal (handles ${ ... } with nesting)
        if ch == "`":
            out.append(" ")
            i += 1
            depth = 0
            while i < n:
                if source[i] == "\\":
                    out.append("  ")
                    i += 2
                    continue
                if source[i] == "$" and i + 1 < n and source[i + 1] == "{":
                    depth += 1
                    out.append("  ")
                    i += 2
                    continue
                if source[i] == "}" and depth > 0:
                    depth -= 1
                    out.append(" ")
                    i += 1
                    continue
                if source[i] == "`" and depth == 0:
                    out.append(" ")
                    i += 1
                    break
                if source[i] == "\n":
                    out.append("\n")
                else:
                    out.append(" ")
                i += 1
            last_significant = "`"
            continue

        # regex literal
        if ch == "/" and (last_significant == "" or last_significant in REGEX_PRECEDING):
            # look ahead: a regex must terminate on the same line
            j = i + 1
            in_class = False
            terminated = False
            while j < n and source[j] != "\n":
                if source[j] == "\\":
                    j += 2
                    continue
                if source[j] == "[":
                    in_class = True
                elif source[j] == "]":
                    in_class = False
                elif source[j] == "/" and not in_class:
                    terminated = True
                    break
                j += 1
            if terminated:
                while i <= j:
                    out.append(" ")
                    i += 1
                # flags
                while i < n and source[i].isalpha():
                    out.append(" ")
                    i += 1
                last_significant = "/"
                continue

        out.append(ch)
        if not ch.isspace():
            last_significant = ch
        i += 1

    return "".join(out)


BRACKETS = {")": "(", "]": "[", "}": "{"}


def check_brackets(source: str) -> tuple[bool, str]:
    stripped = strip_source(source)
    stack: list[tuple[str, int]] = []
    line = 1
    for ch in stripped:
        if ch == "\n":
            line += 1
            continue
        if ch in "([{":
            stack.append((ch, line))
        elif ch in ")]}":
            if not stack:
                return False, f"{line}번째 줄: 닫는 괄호 '{ch}'에 대응하는 여는 괄호가 없습니다"
            opener, opened_line = stack.pop()
            if opener != BRACKETS[ch]:
                return False, f"{line}번째 줄: '{ch}'가 {opened_line}번째 줄의 '{opener}'와 짝이 맞지 않습니다"
    if stack:
        opener, opened_line = stack[-1]
        return False, f"{opened_line}번째 줄의 '{opener}'가 닫히지 않았습니다"
    return True, "balanced"


IMPORT_RE = re.compile(
    r"""(?:import\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']"""
)


def resolve_import(spec: str, origin: Path) -> Path | None:
    if spec.startswith("@/"):
        base = ROOT / "src" / spec[2:]
    elif spec.startswith("."):
        base = (origin.parent / spec).resolve()
    else:
        return None

    candidates = [
        base,
        base.with_suffix(".ts"),
        base.with_suffix(".tsx"),
        base.with_suffix(".js"),
        base.with_suffix(".mjs"),
        base.with_suffix(".json"),
        base / "index.ts",
        base / "index.tsx",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def iter_sources() -> list[Path]:
    files: list[Path] = []
    for directory in ("src", "prisma"):
        base = ROOT / directory
        if not base.exists():
            continue
        for path in base.rglob("*"):
            if path.suffix in {".ts", ".tsx"} and "node_modules" not in path.parts:
                files.append(path)
    for name in ("server.ts",):
        path = ROOT / name
        if path.exists():
            files.append(path)
    return sorted(files)


# ---------------------------------------------------------------------------
# 검사들
# ---------------------------------------------------------------------------
REQUIRED_FILES = [
    "package.json",
    "tsconfig.json",
    "next.config.mjs",
    "tailwind.config.ts",
    "postcss.config.mjs",
    "server.ts",
    "prisma/schema.prisma",
    "prisma/seed.ts",
    "README.md",
    ".env.example",
    "standalone-preview.html",
    "src/app/layout.tsx",
    "src/app/page.tsx",
    "src/app/dashboard/page.tsx",
    "src/app/admin/page.tsx",
    "src/app/pricing/page.tsx",
    "src/lib/auth.ts",
    "src/lib/prisma.ts",
    "src/lib/ip.ts",
    # v2.0.0 engines and libraries
    "src/lib/plans.ts",
    "src/lib/billing.ts",
    "src/lib/access.ts",
    "src/lib/audit.ts",
    "src/lib/geofence.ts",
    "src/lib/csv.ts",
    "src/lib/site-access.ts",
    "src/lib/access-token.ts",
    "src/middleware.ts",
    "src/components/GlobalMap.tsx",
    "src/components/UnlockClient.tsx",
    "src/app/unlock/page.tsx",
    "src/components/BillingCenter.tsx",
    "src/components/BatchPanel.tsx",
    "src/components/GeofencePanel.tsx",
    "src/components/WaypointsPanel.tsx",
    "src/components/PricingClient.tsx",
]

REQUIRED_DEPS = [
    "next",
    "react",
    "react-dom",
    "typescript",
    "tailwindcss",
    "next-auth",
    "@auth/prisma-adapter",
    "prisma",
    "@prisma/client",
    "socket.io",
    "socket.io-client",
    "maplibre-gl",
    "bcryptjs",
    "zod",
    "nodemailer",
]

REQUIRED_SCRIPTS = ["dev", "build", "start", "typecheck", "db:generate", "db:migrate", "db:seed"]

REQUIRED_ROUTES: dict[str, list[str]] = {
    # 스펙에 명시된 필수 API
    "src/app/api/ip/me/route.ts": ["GET"],
    "src/app/api/ip/analyze/route.ts": ["POST"],
    "src/app/api/location/start/route.ts": ["POST"],
    "src/app/api/location/update/route.ts": ["POST"],
    "src/app/api/location/stop/route.ts": ["POST"],
    "src/app/api/location/group/[id]/route.ts": ["GET"],
    "src/app/api/groups/route.ts": ["GET", "POST"],
    "src/app/api/groups/[id]/join/route.ts": ["POST"],
    "src/app/api/groups/[id]/invite/route.ts": ["GET", "POST"],
    "src/app/api/settings/route.ts": ["GET"],
    # 인증 / 계정
    "src/app/api/auth/[...nextauth]/route.ts": ["GET", "POST"],
    "src/app/api/auth/register/route.ts": ["POST"],
    "src/app/api/auth/verify-email/route.ts": ["GET", "POST"],
    "src/app/api/auth/resend-verification/route.ts": ["POST"],
    "src/app/api/users/me/route.ts": ["GET", "PATCH", "DELETE"],
    "src/app/api/users/me/password/route.ts": ["POST"],
    # 그룹 관리
    "src/app/api/groups/[id]/route.ts": ["GET", "PATCH", "DELETE"],
    "src/app/api/groups/[id]/leave/route.ts": ["POST"],
    "src/app/api/groups/[id]/messages/route.ts": ["GET", "POST"],
    "src/app/api/groups/[id]/members/[userId]/route.ts": ["PATCH", "DELETE"],
    "src/app/api/groups/join/route.ts": ["POST"],
    # 관리자
    "src/app/api/admin/stats/route.ts": ["GET"],
    "src/app/api/admin/users/route.ts": ["GET"],
    "src/app/api/admin/users/[id]/route.ts": ["PATCH", "DELETE"],
    "src/app/api/admin/groups/route.ts": ["GET"],
    "src/app/api/admin/groups/[id]/route.ts": ["DELETE"],
    "src/app/api/admin/logs/route.ts": ["GET"],
    "src/app/api/admin/status/route.ts": ["GET"],
    # 지도 검색 프록시
    "src/app/api/geocode/route.ts": ["GET"],
    # v2.0.0 — 진입 암호 · 요금제 · 크레딧 · 배치 · 지오펜스 · 웨이포인트
    "src/app/api/billing/status/route.ts": ["GET"],
    "src/app/api/billing/credits/route.ts": ["POST"],
    "src/app/api/billing/upgrade/route.ts": ["POST"],
    "src/app/api/ip/batch/route.ts": ["POST"],
    "src/app/api/geofences/route.ts": ["GET", "POST"],
    "src/app/api/geofences/[id]/route.ts": ["PATCH", "DELETE"],
    "src/app/api/geofences/[id]/events/route.ts": ["GET", "POST"],
    "src/app/api/waypoints/route.ts": ["GET", "POST"],
    "src/app/api/waypoints/[id]/route.ts": ["PATCH", "DELETE"],
    "src/app/api/access-gate/route.ts": ["GET", "POST", "DELETE"],
    "src/app/api/admin/credits/route.ts": ["GET", "POST"],
    "src/app/api/admin/audit-logs/route.ts": ["GET"],
    # v3.1.0 — 접속 대기열 · 관리자 수락 · 일일 IP 추적 쿼터
    "src/app/api/access-queue/route.ts": ["GET", "POST", "DELETE"],
    "src/app/api/admin/access-queue/route.ts": ["GET", "POST"],
    "src/app/api/ip/quota/route.ts": ["GET"],
}

REQUIRED_MODELS = {
    "User": [
        "id",
        "email",
        "nickname",
        "passwordHash",
        "role",
        "emailVerified",
        "createdAt",
        # v2
        "plan",
        "credits",
        "dailyLimit",
        "usedToday",
        "usageDate",
        "isSuspended",
    ],
    "Account": ["userId", "provider", "providerAccountId"],
    "Session": ["sessionToken", "userId", "expires"],
    "VerificationToken": ["identifier", "token", "expires"],
    "Group": ["id", "name", "inviteCode", "ownerId", "createdAt"],
    "GroupMember": ["groupId", "userId", "role", "joinedAt"],
    "GroupLocation": ["groupId", "userId", "latitude", "longitude", "accuracy", "sharing", "updatedAt"],
    "Message": ["groupId", "userId", "content", "kind", "createdAt"],
    "ApiLog": ["endpoint", "method", "status", "latencyMs", "createdAt"],
    "ErrorLog": ["message", "path", "method", "createdAt"],
    "Setting": ["key", "value"],
    # v2.0.0
    "CreditTransaction": ["userId", "amount", "balanceAfter", "reason", "createdAt"],
    "AdminAuditLog": ["actorEmail", "action", "targetType", "before", "after", "createdAt"],
    "Geofence": ["userId", "name", "latitude", "longitude", "radiusM", "active"],
    "GeofenceEvent": ["geofenceId", "userId", "type", "latitude", "longitude", "occurredAt"],
    "Waypoint": ["userId", "name", "latitude", "longitude", "source", "createdAt"],
}

REQUIRED_PLAN_ENUM = {"FREE", "PRO", "PREMIUM_PLUS"}
REQUIRED_CREDIT_REASONS = {"SIGNUP_BONUS", "PLAN_BONUS", "PURCHASE", "USAGE", "ADMIN_GRANT", "ADMIN_DEDUCT", "REFUND"}
REQUIRED_GEOFENCE_EVENTS = {"ENTER", "EXIT"}

REQUIRED_ENV_KEYS = [
    "DATABASE_URL",
    "SITE_ACCESS_CODE",
    "AUTH_SECRET",
    "AUTH_URL",
    "NEXT_PUBLIC_APP_URL",
    "SMTP_HOST",
    "NEXT_PUBLIC_TILE_DARK",
    "IP_PROVIDER_ORDER",
    "ONLINE_WINDOW_SECONDS",
]

REQUIRED_README_TOKENS = [
    "npm install",
    "npx prisma migrate dev",
    "npm run dev",
    "standalone-preview.html",
    "DATABASE_URL",
    "AUTH_SECRET",
]


def check_required_files(report: Report) -> None:
    missing = [name for name in REQUIRED_FILES if not (ROOT / name).is_file()]
    report.add(
        "필수 파일",
        not missing,
        "모두 존재" if not missing else f"누락: {', '.join(missing)}",
    )


def check_package_json(report: Report) -> None:
    path = ROOT / "package.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as error:  # noqa: BLE001
        report.add("package.json 파싱", False, str(error))
        return
    report.add("package.json 파싱", True, "valid JSON")

    deps = {**data.get("dependencies", {}), **data.get("devDependencies", {})}
    missing = [name for name in REQUIRED_DEPS if name not in deps]
    report.add("의존성", not missing, "모두 선언됨" if not missing else f"누락: {', '.join(missing)}")

    scripts = data.get("scripts", {})
    missing_scripts = [name for name in REQUIRED_SCRIPTS if name not in scripts]
    report.add(
        "npm 스크립트",
        not missing_scripts,
        "모두 정의됨" if not missing_scripts else f"누락: {', '.join(missing_scripts)}",
    )


def parse_prisma_models(schema: str) -> dict[str, dict]:
    models: dict[str, dict] = {}
    for match in re.finditer(r"model\s+(\w+)\s*\{(.*?)\n\}", schema, re.S):
        name, body = match.group(1), match.group(2)
        fields = {}
        for line in body.splitlines():
            line = line.strip()
            if not line or line.startswith("//") or line.startswith("@@"):
                continue
            parts = line.split()
            if len(parts) >= 2 and re.match(r"^[A-Za-z_]\w*$", parts[0]):
                fields[parts[0]] = parts[1]
        unique_attrs = re.findall(r"@@unique\(([^)]*)\)", body)
        models[name] = {"fields": fields, "unique": unique_attrs, "body": body}
    return models


def check_prisma(report: Report) -> None:
    path = ROOT / "prisma/schema.prisma"
    schema = path.read_text(encoding="utf-8")

    if 'provider = "postgresql"' not in schema:
        report.add("Prisma provider", False, "datasource provider가 postgresql이 아닙니다")
    else:
        report.add("Prisma provider", True, "postgresql")

    models = parse_prisma_models(schema)
    missing_models = [name for name in REQUIRED_MODELS if name not in models]
    report.add(
        "Prisma 모델",
        not missing_models,
        f"{len(models)}개 모델" if not missing_models else f"누락: {', '.join(missing_models)}",
    )

    missing_fields: list[str] = []
    for name, fields in REQUIRED_MODELS.items():
        if name not in models:
            continue
        for field_name in fields:
            if field_name not in models[name]["fields"]:
                missing_fields.append(f"{name}.{field_name}")
    report.add(
        "Prisma 필드",
        not missing_fields,
        "필수 필드 존재" if not missing_fields else f"누락: {', '.join(missing_fields)}",
    )

    group = models.get("Group", {})
    invite_unique = any("inviteCode" in attr for attr in group.get("unique", [])) or "@unique" in group.get(
        "body", ""
    )
    report.add("초대 코드 유일성", invite_unique, "Group.inviteCode unique" if invite_unique else "unique 제약 없음")

    enums = re.findall(r"enum\s+(\w+)\s*\{([^}]*)\}", schema, re.S)
    enum_map = {name: body.split() for name, body in enums}
    role_ok = "ADMIN" in enum_map.get("Role", []) and "USER" in enum_map.get("Role", [])
    report.add("Role enum", role_ok, "USER/ADMIN" if role_ok else "Role enum에 ADMIN이 없습니다")

    member_ok = {"OWNER", "ADMIN", "MEMBER"}.issubset(set(enum_map.get("MemberRole", [])))
    report.add("MemberRole enum", member_ok, "OWNER/ADMIN/MEMBER" if member_ok else "MemberRole enum 불완전")

    # v2 enums
    plan_ok = REQUIRED_PLAN_ENUM.issubset(set(enum_map.get("Plan", [])))
    report.add("Plan enum", plan_ok, "FREE/PRO/PREMIUM_PLUS" if plan_ok else "Plan enum 불완전")
    reasons_ok = REQUIRED_CREDIT_REASONS.issubset(set(enum_map.get("CreditReason", [])))
    report.add(
        "CreditReason enum",
        reasons_ok,
        f"{len(REQUIRED_CREDIT_REASONS)}개 사유" if reasons_ok else f"누락: {', '.join(sorted(REQUIRED_CREDIT_REASONS - set(enum_map.get('CreditReason', []))))}",
    )
    fence_event_ok = REQUIRED_GEOFENCE_EVENTS.issubset(set(enum_map.get("GeofenceEventType", [])))
    report.add("GeofenceEventType enum", fence_event_ok, "ENTER/EXIT" if fence_event_ok else "GeofenceEventType 불완전")


def route_exports(source: str) -> set[str]:
    methods: set[str] = set()
    for verb in ("GET", "POST", "PATCH", "PUT", "DELETE"):
        patterns = [
            rf"export\s+(?:const|async\s+function|function)\s+{verb}\b",
            rf"export\s+const\s+\{{[^}}]*\b{verb}\b[^}}]*\}}\s*=",
        ]
        if any(re.search(pattern, source) for pattern in patterns):
            methods.add(verb)
    if "handlers" in source and "export const { GET, POST }" in source:
        methods.update({"GET", "POST"})
    return methods


def check_routes(report: Report) -> None:
    missing_files: list[str] = []
    missing_methods: list[str] = []
    for relative, methods in REQUIRED_ROUTES.items():
        path = ROOT / relative
        if not path.is_file():
            missing_files.append(relative)
            continue
        exported = route_exports(path.read_text(encoding="utf-8"))
        for method in methods:
            if method not in exported:
                missing_methods.append(f"{relative} → {method}")

    total = sum(len(methods) for methods in REQUIRED_ROUTES.values())
    report.add(
        "API 라우트 파일",
        not missing_files,
        f"{len(REQUIRED_ROUTES)}개 라우트"
        if not missing_files
        else f"누락: {', '.join(missing_files)}",
    )
    report.add(
        "API HTTP 메서드",
        not missing_methods,
        f"{total}개 엔드포인트 확인"
        if not missing_methods
        else f"누락: {', '.join(missing_methods)}",
    )


def check_sources(report: Report) -> None:
    files = iter_sources()
    bracket_failures: list[str] = []
    import_failures: list[str] = []
    client_failures: list[str] = []
    scanned = 0

    for path in files:
        try:
            source = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            import_failures.append(f"{path.relative_to(ROOT)} (인코딩 오류)")
            continue
        scanned += 1
        relative = path.relative_to(ROOT).as_posix()

        ok, detail = check_brackets(source)
        if not ok:
            bracket_failures.append(f"{relative}: {detail}")

        for spec in IMPORT_RE.findall(source):
            if spec.startswith("@/") or spec.startswith("."):
                if resolve_import(spec, path) is None:
                    import_failures.append(f"{relative}: '{spec}'")

        if path.suffix == ".tsx" and "src/components/" in relative:
            uses_hooks = re.search(r"\b(useState|useEffect|useRef|useCallback|useMemo|useRouter)\b", source)
            if uses_hooks and not source.lstrip().startswith('"use client"'):
                client_failures.append(relative)

    report.counts["scanned_files"] = scanned
    report.add(
        "괄호 균형",
        not bracket_failures,
        f"{scanned}개 파일 검사" if not bracket_failures else "; ".join(bracket_failures[:8]),
    )
    report.add(
        "로컬 임포트 해석",
        not import_failures,
        "모든 @/ 및 상대 임포트 존재" if not import_failures else "; ".join(import_failures[:8]),
    )
    report.add(
        '클라이언트 지시문("use client")',
        not client_failures,
        "컴포넌트 지시문 확인" if not client_failures else f"누락: {', '.join(client_failures)}",
    )


def check_env(report: Report) -> None:
    text = (ROOT / ".env.example").read_text(encoding="utf-8")
    lines = {line.split("=")[0].strip() for line in text.splitlines() if "=" in line and not line.strip().startswith("#")}
    missing = [key for key in REQUIRED_ENV_KEYS if key not in lines]
    report.add(
        ".env.example",
        not missing,
        "필수 키 존재" if not missing else f"누락: {', '.join(missing)}",
    )


def check_readme(report: Report) -> None:
    text = (ROOT / "README.md").read_text(encoding="utf-8")
    missing = [token for token in REQUIRED_README_TOKENS if token not in text]
    report.add(
        "README 실행 안내",
        not missing,
        "실행 명령 포함" if not missing else f"누락: {', '.join(missing)}",
    )
    honest = "실행하지 못한" in text or "미실행" in text or "테스트하지 못" in text
    report.add(
        "README 검증 범위 명시",
        honest,
        "미검증 범위 기술" if honest else "검증 범위 설명 없음",
        level="warning",
    )


def check_precision_features(report: Report) -> None:
    """로딩 안전장치 + 고정밀 추적 기능이 두 클라이언트 모두에 있는지 확인한다."""
    preview = (ROOT / "standalone-preview.html").read_text(encoding="utf-8")
    map_src = (ROOT / "src/components/GlobalMap.tsx").read_text(encoding="utf-8")
    hook_src = (ROOT / "src/lib/usePrecisionTracking.ts").read_text(encoding="utf-8")
    client_src = (ROOT / "src/lib/client.ts").read_text(encoding="utf-8")
    boot_src = (ROOT / "src/components/BootScreen.tsx").read_text(encoding="utf-8")

    preview_tokens = [
        "AbortController",
        "REQUEST_TIMEOUT_MS",
        "cdn.jsdelivr.net",
        "bootSkip",
        "enableHighAccuracy",
        "maximumAge: 0",
        "SIMULATED",
        "gip-rings",
        "gip-trails",
        "gip-arcs",
        "api4.ipify.org",
        "api64.ipify.org",
        "geodesicArc",
        "circlePolygon",
    ]
    missing_preview = [token for token in preview_tokens if token not in preview]
    report.add(
        "미리보기 정밀추적 요소",
        not missing_preview,
        "타임아웃·CDN폴백·SKIP·정확도원·경로·대권항로 확인"
        if not missing_preview
        else f"누락: {', '.join(missing_preview)}",
    )

    app_checks = {
        "GlobalMap 정확도원/경로/대권": all(
            token in map_src for token in ("gip-rings", "gip-trails", "gip-arcs", "geodesicArc", "circlePolygon")
        ),
        "정밀 추적 훅 watchPosition": all(
            token in hook_src
            for token in ("watchPosition", "enableHighAccuracy", "maximumAge: 0", "timeout: 10_000", "smoothSample")
        ),
        "apiFetch 타임아웃": "AbortController" in client_src and "TIMEOUT" in client_src,
        "BootScreen SKIP/안전타이머": "SKIP" in boot_src and "hardTimeoutMs" in boot_src,
    }
    failed = [name for name, ok in app_checks.items() if not ok]
    report.add(
        "Next.js 정밀추적 요소",
        not failed,
        "HUD·정확도원·경로·대권·타임아웃·SKIP 확인" if not failed else f"누락: {', '.join(failed)}",
    )

    # 원칙 유지: VPN 실제 IP 강제 추출(WebRTC leak 등) 코드는 존재하면 안 된다.
    forbidden = [token for token in ("RTCPeerConnection", "getUserMedia") if token in preview or token in map_src]
    report.add(
        "VPN 실제IP 추출 금지",
        not forbidden,
        "WebRTC 강제 추출 코드 없음" if not forbidden else f"금지된 API 사용: {', '.join(forbidden)}",
    )


def check_version_and_preview_sync(report: Report) -> None:
    """package.json, settings catalogue and the two preview copies must agree."""
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    version = package.get("version")
    report.add("버전 3.1.0", version == "3.1.0", f"package.json version={version}")

    settings_src = (ROOT / "src/lib/settings.ts").read_text(encoding="utf-8")
    report.add(
        "설정 버전",
        'version: "3.1.0"' in settings_src,
        "DEFAULT_SETTINGS.version=3.1.0" if 'version: "3.1.0"' in settings_src else "settings.ts 버전 미갱신",
    )

    root_preview = (ROOT / "standalone-preview.html").read_text(encoding="utf-8")
    public_preview_path = ROOT / "public/standalone-preview.html"
    if public_preview_path.is_file():
        same = public_preview_path.read_text(encoding="utf-8") == root_preview
        report.add(
            "미리보기 사본 일치",
            same,
            "standalone-preview.html == public/standalone-preview.html" if same else "두 파일이 다릅니다",
        )
    else:
        report.add("미리보기 사본 일치", False, "public/standalone-preview.html 없음")

    report.add(
        "미리보기 버전 표기",
        "v3.1.0" in root_preview,
        "v3.1.0 표기 확인" if "v3.1.0" in root_preview else "v3.1.0 표기 없음",
    )


def check_billing_engine(report: Report) -> None:
    """Plan catalogue + billing engine + API guard wiring."""
    plans = (ROOT / "src/lib/plans.ts").read_text(encoding="utf-8")
    required_plans = {
        "FREE": ["dailyLimit: 10", "batchLimit: 3", "startingCredits: 100"],
        "PRO": ["bonusCredits: 500", "batchLimit: 15", "dailyLimit: 30"],
        "PREMIUM_PLUS": ["bonusCredits: 2_500", "batchLimit: 50", "dailyLimit: 30"],
    }
    problems = []
    for name, tokens in required_plans.items():
        block_start = plans.find(f"{name}: {{")
        if block_start == -1:
            problems.append(f"{name} 정의 없음")
            continue
        block_end = plans.find("\n  },", block_start)
        block = plans[block_start:block_end if block_end != -1 else len(plans)]
        for token in tokens:
            if token not in block:
                problems.append(f"{name}.{token}")
    report.add(
        "플랜 카탈로그",
        not problems,
        "FREE/PRO/PREMIUM+ 한도 확인" if not problems else f"누락: {', '.join(problems)}",
    )

    billing = (ROOT / "src/lib/billing.ts").read_text(encoding="utf-8")
    billing_tokens = ["consumeLookups", "grantCredits", "changePlan", "CreditTransaction", "PLAN_BONUS", "prisma.$transaction"]
    missing = [token for token in billing_tokens if token not in billing]
    report.add(
        "크레딧 엔진",
        not missing,
        "차감/지급/플랜변경 트랜잭션 확인" if not missing else f"누락: {', '.join(missing)}",
    )

    bonus_guard = "alreadyGranted" in billing and "PLAN_BONUS" in billing
    report.add("플랜 보너스 중복 방지", bonus_guard, "플랜별 1회 지급 가드" if bonus_guard else "보너스 파밍 가드 없음")

    batch = (ROOT / "src/app/api/ip/batch/route.ts").read_text(encoding="utf-8")
    batch_tokens = ["batchLimit", "consumeQuota", "haversineMeters", "CONCURRENCY", "BATCH_BUDGET_MS"]
    missing_batch = [token for token in batch_tokens if token not in batch]
    report.add(
        "배치 분석 API",
        not missing_batch,
        "한도·크레딧·거리행렬·동시성 확인" if not missing_batch else f"누락: {', '.join(missing_batch)}",
    )

    audit = (ROOT / "src/lib/audit.ts").read_text(encoding="utf-8")
    report.add(
        "관리자 감사 로그",
        "adminAuditLog" in audit and "writeAuditLog" in audit,
        "AdminAuditLog 기록 함수 확인" if "adminAuditLog" in audit else "감사 로그 함수 없음",
    )


def check_admin_security(report: Report) -> None:
    """Every /api/admin route must call requireAdmin (session + role check)."""
    admin_dir = ROOT / "src/app/api/admin"
    offenders: list[str] = []
    checked = 0
    for path in sorted(admin_dir.rglob("route.ts")):
        # /api/admin/auth is the login endpoint itself — it must stay reachable.
        if path.parent.name == "auth":
            continue
        checked += 1
        source = path.read_text(encoding="utf-8")
        if "requireAdminAccess(" not in source and "requireAdmin(" not in source:
            offenders.append(path.relative_to(ROOT).as_posix())
    report.add(
        "관리자 API 권한 가드",
        checked > 0 and not offenders,
        f"{checked}개 라우트 requireAdminAccess 확인" if not offenders else f"가드 누락: {', '.join(offenders)}",
    )

    session = (ROOT / "src/lib/session.ts").read_text(encoding="utf-8")
    report.add(
        "역할 DB 재검증",
        "role: true" in session and "dbUser?.role !== \"ADMIN\"" in session,
        "권한 변경 즉시 반영" if "dbUser?.role" in session else "DB 역할 재검증 없음",
    )

    admin_client = (ROOT / "src/components/AdminClient.tsx").read_text(encoding="utf-8")
    ui_tokens = ["creditDelta", "dailyLimit", "isSuspended", "BULK PREMIUM GRANT", "BULK CREDIT BONUS", "ADMIN AUDIT LOG", "USER INSPECTOR", "isVip", "premiumDays"]
    missing = [token for token in ui_tokens if token not in admin_client]
    report.add(
        "관리자 콘솔 UI",
        not missing,
        "유저·프리미엄·인스펙터·감사 UI 확인" if not missing else f"누락: {', '.join(missing)}",
    )


def check_v2_precision(report: Report) -> None:
    """ULTRA-EXACT engine (10 m lock) in both clients."""
    geo = (ROOT / "src/lib/geo.ts").read_text(encoding="utf-8")
    geo_tokens = ["ULTRA", "ACCURACY_BANDS", "estimateHdop", "signalQuality", "lockState", "GeoKalmanFilter", "SampleWindow", "weightedAverage"]
    missing_geo = [token for token in geo_tokens if token not in geo]
    report.add(
        "10m 정밀 엔진",
        not missing_geo,
        "ULTRA 등급·HDOP·Kalman·가중평균 확인" if not missing_geo else f"누락: {', '.join(missing_geo)}",
    )

    map_src = (ROOT / "src/components/GlobalMap.tsx").read_text(encoding="utf-8")
    map_tokens = ["MAP_MAX_ZOOM", "maxZoom", "ZOOM_PRESETS", "autoFollowLock", "zoomRequest", "getCenter"]
    missing_map = [token for token in map_tokens if token not in map_src]
    report.add(
        "19+ 고배율 줌",
        not missing_map,
        "Z22 카메라·프리셋·자동추적 확인" if not missing_map else f"누락: {', '.join(missing_map)}",
    )

    hook = (ROOT / "src/lib/usePrecisionTracking.ts").read_text(encoding="utf-8")
    hook_tokens = ["GeoKalmanFilter", "SampleWindow", "hdop", "locked", "windowSize", "filterGain"]
    missing_hook = [token for token in hook_tokens if token not in hook]
    report.add(
        "정밀 추적 훅 v2",
        not missing_hook,
        "가중 윈도우·Kalman·락 상태 확인" if not missing_hook else f"누락: {', '.join(missing_hook)}",
    )

    geofence = (ROOT / "src/lib/geofence.ts").read_text(encoding="utf-8")
    fence_tokens = ["evaluateFence", "GEOFENCE_MIN_RADIUS_M", "GEOFENCE_MAX_RADIUS_M", "marginM"]
    missing_fence = [token for token in fence_tokens if token not in geofence]
    report.add(
        "지오펜스 엔진",
        not missing_fence,
        "10~1000m·히스테리시스 판정 확인" if not missing_fence else f"누락: {', '.join(missing_fence)}",
    )

    preview = (ROOT / "standalone-preview.html").read_text(encoding="utf-8")
    preview_tokens = [
        "ULTRA",
        "ULTRA_BAND_M",
        "KalmanFilter",
        "estimateHdop",
        "signalOf",
        "weightedAverage",
        "evaluateFences",
        "ACCESS PASSCODE",
        "accessGate",
        "map-zoom",
        "MAX_ZOOM",
        "LOCK_FOLLOW_ZOOM",
        "DEMO ADMIN MODE",
        "CREDITS",
        "BATCH MULTI-IP ANALYSIS",
        "GEOFENCE MONITOR",
        "WAYPOINT BOOKMARKS",
        "REPORT CSV",
    ]
    missing_preview = [token for token in preview_tokens if token not in preview]
    report.add(
        "미리보기 v2 기능",
        not missing_preview,
        "ULTRA·지오펜스·크레딧·관리자·진입암호·줌 확인" if not missing_preview else f"누락: {', '.join(missing_preview)}",
    )

    # The 10-minute demo track must actually reach the ULTRA band.
    demo_ultra = "accuracy: 3 + Math.abs(Math.sin(stepIndex / 4)) * 4" in preview
    report.add("DEMO GPS ULTRA 시뮬레이션", demo_ultra, "3~7m 정확도 데모" if demo_ultra else "데모 정확도가 10m 밴드 밖")


def check_access_gate(report: Report) -> None:
    """Site entry passcode (v3.1.0) on the server, UI and static preview.

    The expected passcode is never written here in plaintext: the configured
    default is hashed and compared with the digest of the product passcode.
    """
    site = (ROOT / "src/lib/site-access.ts").read_text(encoding="utf-8")
    match = re.search(r'DEFAULT_ACCESS_CODE_B64 = "([^"]+)"', site)
    configured = ""
    if match:
        try:
            configured = base64.b64decode(match.group(1)).decode("utf-8")
        except Exception:  # noqa: BLE001
            configured = ""
    digest = hashlib.sha256(configured.encode("utf-8")).hexdigest() if configured else ""
    server_ok = (
        digest == V310_SITE_CODE_SHA256
        and "SITE_ACCESS_CODE" in site
        and "isValidAccessCode" in site
    )
    report.add(
        "진입 암호 서버 검증",
        server_ok,
        "v3.1.0 접속코드(환경변수 재정의) · SHA-256 일치" if server_ok else "접속 암호 불일치 또는 검증 로직 누락",
    )

    token = (ROOT / "src/lib/access-token.ts").read_text(encoding="utf-8")
    token_ok = all(key in token for key in ("ACCESS_COOKIE", "HMAC", "SHA-256", "verifyAccessToken", "exp"))
    report.add("서명 쿠키 토큰", token_ok, "HMAC 서명·만료 검증" if token_ok else "토큰 서명 로직 누락")

    route = (ROOT / "src/app/api/access-gate/route.ts").read_text(encoding="utf-8")
    route_ok = all(
        key in route
        for key in ("isValidAccessCode", "INVALID_ACCESS_CODE", "queueRequired", "DELETE")
    )
    report.add(
        "진입 암호 API (대기열 전환)",
        route_ok,
        "암호 통과 → 대기열 등록 · 잠금 해제" if route_ok else "API 검증/대기열 전환 누락",
    )

    middleware = (ROOT / "src/middleware.ts").read_text(encoding="utf-8")
    middleware_ok = all(
        key in middleware
        for key in ('"/unlock"', "verifyAccessToken", "verifyApprovalToken", "verifyAdminToken", "matcher")
    )
    report.add(
        "미들웨어 페이지 잠금",
        middleware_ok,
        "/unlock 리다이렉트 · 승인/관리자 통과" if middleware_ok else "미들웨어 잠금/승인 통과 누락",
    )

    unlock = (ROOT / "src/components/UnlockClient.tsx").read_text(encoding="utf-8")
    unlock_ok = all(
        key in unlock
        for key in ("/api/access-gate", "/api/access-queue", "접속 대기열", "관리자 바로 로그인", "POLL_MS")
    )
    report.add(
        "잠금 해제 · 대기열 화면",
        unlock_ok,
        "암호 입력 → 대기열 폴링 · 관리자 바로 로그인" if unlock_ok else "대기열 화면 미완성",
    )

    # The unlock screen may label the shortcut, never print the admin digits.
    admin_code_plain = base64.b64decode("MjAxMzAzMjA=").decode("utf-8")
    report.add(
        "잠금 화면 관리자 암호 비노출",
        admin_code_plain not in unlock,
        "관리자 바로 로그인 버튼에 암호 숫자 없음"
        if admin_code_plain not in unlock
        else "UnlockClient.tsx에 관리자 암호 평문 노출",
    )

    preview = (ROOT / "standalone-preview.html").read_text(encoding="utf-8")
    preview_ok = (
        V310_SITE_CODE_SHA256 in preview
        and "gip:access:unlocked" in preview
        and "sessionStorage" in preview
        and 'id="accessGate"' in preview
        and 'id="lockBtn"' in preview
    )
    report.add("미리보기 진입 암호", preview_ok, "SHA-256 대조 · sessionStorage · 재잠금" if preview_ok else "미리보기 잠금 요소 누락")

    # No age gate may remain anywhere: the site is for all ages.
    remnants: list[str] = []
    for path in list((ROOT / "src").rglob("*.ts*")) + [ROOT / "standalone-preview.html"]:
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        if any(term in text for term in ("ageVerifiedAt", "AGE_GATE", "AgeGate")):
            remnants.append(path.relative_to(ROOT).as_posix())
    report.add("연령 제한 없음", not remnants, "전 연령 이용 가능" if not remnants else f"연령 게이트 잔재: {', '.join(remnants)}")


def check_preview(report: Report) -> None:
    path = ROOT / "standalone-preview.html"
    text = path.read_text(encoding="utf-8")
    tokens = [
        "maplibre-gl",
        "ipwho.is",
        "nominatim.openstreetmap.org",
        "GLOBAL NETWORK INITIALIZATION",
        "CONNECTING...",
        "LOADING MAP DATA...",
        "GIP-",
    ]
    missing = [token for token in tokens if token not in text]
    report.add(
        "standalone-preview.html",
        not missing,
        "미리보기 요소 확인" if not missing else f"누락: {', '.join(missing)}",
    )

    public_copy = ROOT / "public/standalone-preview.html"
    report.add(
        "public 미리보기 사본",
        public_copy.is_file(),
        "public/standalone-preview.html" if public_copy.is_file() else "사본 없음 (/standalone-preview.html 미제공)",
        level="warning",
    )




# ---------------------------------------------------------------------------
# v3.1.0 — 접속코드 · 대기열 · 관리자 수락 · 일일 IP 추적 10/30
# ---------------------------------------------------------------------------
V310_SITE_CODE_SHA256 = "aec5eed692655a991f9c8dfc9578495831fd4c988ad2a64931bff85ae596d783"


def check_v31_features(report: Report) -> None:
    """Waiting queue, admin approval, premium approval and the 10/30 daily quota."""

    # 1) queue engine ------------------------------------------------------
    queue_lib = (ROOT / "src/lib/access-queue.ts").read_text(encoding="utf-8")
    queue_tokens = ["submitQueueEntry", "getQueueEntry", "listQueueEntries", "decideQueueEntry", "approve_premium", "gipQueue"]
    missing = [token for token in queue_tokens if token not in queue_lib]
    report.add("대기열 저장소", not missing, "티켓 생성 · 조회 · 결정 · 메모리 폴백" if not missing else f"누락: {', '.join(missing)}")

    schema = (ROOT / "prisma/schema.prisma").read_text(encoding="utf-8")
    model_ok = "model AccessQueueEntry" in schema and "enum AccessQueueStatus" in schema and "access_queue_entries" in schema
    report.add("Prisma 대기열 모델", model_ok, "AccessQueueEntry · AccessQueueStatus" if model_ok else "스키마 모델 누락")

    # 2) queue APIs --------------------------------------------------------
    public_queue = (ROOT / "src/app/api/access-queue/route.ts").read_text(encoding="utf-8")
    public_ok = all(
        token in public_queue
        for token in ("isValidAccessCode", "submitQueueEntry", "getQueueEntry", "signApprovalToken", "APPROVED_COOKIE")
    )
    report.add("대기열 API", public_ok, "암호 검증 → 티켓 · 승인 쿠키 발급" if public_ok else "대기열 API 누락")

    admin_queue = (ROOT / "src/app/api/admin/access-queue/route.ts").read_text(encoding="utf-8")
    admin_ok = all(
        token in admin_queue
        for token in ("requireAdminAccess", "decideQueueEntry", "approve_premium", "reject", "writeAuditLog")
    )
    report.add("관리자 대기열 API", admin_ok, "수락 · 프리미엄 수락 · 거절 + 감사 로그" if admin_ok else "관리자 대기열 API 누락")

    token_lib = (ROOT / "src/lib/access-token.ts").read_text(encoding="utf-8")
    approval_ok = all(
        token in token_lib for token in ("APPROVED_COOKIE", "signApprovalToken", "verifyApprovalToken", "premium")
    )
    report.add("승인 토큰", approval_ok, "HMAC 승인 토큰(프리미엄 플래그 포함)" if approval_ok else "승인 토큰 누락")

    # 3) admin UI ----------------------------------------------------------
    admin_panel = (ROOT / "src/components/AccessQueuePanel.tsx").read_text(encoding="utf-8")
    panel_ok = all(token in admin_panel for token in ("수락", "프리미엄으로 수락", "거절", "전체 수락"))
    report.add("관리자 대기열 화면", panel_ok, "수락 · 프리미엄 · 거절 · 전체 수락" if panel_ok else "대기열 화면 버튼 누락")

    admin_client = (ROOT / "src/components/AdminClient.tsx").read_text(encoding="utf-8")
    client_ok = "AccessQueuePanel" in admin_client and "queue" in admin_client and "접속 대기열" in admin_client
    report.add("관리자 탭 연결", client_ok, "접속 대기열 탭" if client_ok else "관리자 탭 미연결")

    # 4) daily quota -------------------------------------------------------
    quota_lib = (ROOT / "src/lib/quota.ts").read_text(encoding="utf-8")
    quota_tokens = ["consumeQuota", "readQuota", "DAILY_LIMIT", "visitorUsedToday", "quotaBlockedMessage"]
    missing_quota = [token for token in quota_tokens if token not in quota_lib]
    report.add("일일 쿼터 엔진", not missing_quota, "FREE 10 · 프리미엄 30 차감/차단" if not missing_quota else f"누락: {', '.join(missing_quota)}")

    plans = (ROOT / "src/lib/plans.ts").read_text(encoding="utf-8")
    limits_ok = all(
        token in plans for token in ("DAILY_IP_QUOTA", "FREE: 10", "PREMIUM: 30", "quotaLabel", "quotaBlockedMessage")
    )
    report.add("일일 한도 상수", limits_ok, "10 / 30 · HUD 문구 · 차단 문구" if limits_ok else "일일 한도 상수 누락")

    analyze = (ROOT / "src/app/api/ip/analyze/route.ts").read_text(encoding="utf-8")
    intel = (ROOT / "src/app/api/ip/intel/route.ts").read_text(encoding="utf-8")
    batch = (ROOT / "src/app/api/ip/batch/route.ts").read_text(encoding="utf-8")
    enforced = all("consumeQuota" in source for source in (analyze, intel, batch))
    report.add("조회 API 쿼터 적용", enforced, "analyze · intel · batch" if enforced else "일부 조회 API 미적용")

    billing_status = (ROOT / "src/app/api/billing/status/route.ts").read_text(encoding="utf-8")
    report.add(
        "요금제 API 쿼터 노출",
        "quota" in billing_status and "quotaLabel" in billing_status,
        "billing/status.quota" if "quota" in billing_status else "quota 미노출",
    )

    header = (ROOT / "src/components/TopBar.tsx").read_text(encoding="utf-8")
    hud = (ROOT / "src/components/DashboardClient.tsx").read_text(encoding="utf-8")
    display_ok = "QuotaMeter" in header and "QuotaMeter" in hud
    report.add("헤더 · HUD 쿼터 표시", display_ok, "오늘 IP 추적 N / 10회" if display_ok else "쿼터 표시 누락")

    # 5) static preview ----------------------------------------------------
    preview = (ROOT / "standalone-preview.html").read_text(encoding="utf-8")
    preview_tokens = [
        'id="queueGate"',
        'id="adminQueueBody"',
        "gip:standalone:queue:v1",
        "joinQueue",
        "decideQueueTicket",
        "프리미엄으로 수락",
        "BroadcastChannel",
        "DAILY_IP_QUOTA",
        "를 모두 사용했어요. 프리미엄(30회) 또는 관리자 승인이 필요해요",
        "관리자 바로 로그인",
    ]
    missing_preview = [token for token in preview_tokens if token not in preview]
    report.add(
        "미리보기 대기열 · 쿼터",
        not missing_preview,
        "대기열 게이트 · 관리자 수락 · 10/30 · 관리자 바로 로그인"
        if not missing_preview
        else f"누락: {', '.join(missing_preview)}",
    )

    preview_30 = "dailyLimit: 30" in preview and "dailyLimit: 10" in preview
    report.add("미리보기 플랜 한도", preview_30, "FREE 10 · PRO/PREMIUM+ 30" if preview_30 else "미리보기 플랜 한도 미갱신")

    # 6) security hygiene: no plaintext passcodes in public documents ------
    plain_codes = [
        base64.b64decode("MjAxMzAzMjBzZWNfZWk=").decode("utf-8"),
        base64.b64decode("MjAxMzAzMjA=").decode("utf-8"),
    ]
    leaks: list[str] = []
    for relative in ("README.md", "deploy-gip/README.md", "standalone-preview.html", "public/standalone-preview.html"):
        path = ROOT / relative if not relative.startswith("deploy-gip") else ROOT.parent / relative
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        # v3.1.1 — neither passcode may appear in plain text on a public document
        # or in the shipped preview; the unlock screen only labels the shortcut
        # "관리자 바로 로그인" and keeps the digits in the server/Base64 defaults.
        if any(code in text for code in plain_codes):
            leaks.append(relative)
    report.add(
        "공개 문서 비밀번호 비노출",
        not leaks,
        "README·미리보기에 평문 접속코드·관리자 암호 없음" if not leaks else f"평문 노출: {', '.join(leaks)}",
    )


# ---------------------------------------------------------------------------
# 실행
# ---------------------------------------------------------------------------
def check_v3_features(report: Report) -> None:
    """v3.0.0 — admin passcode, premium grants, full inspector, city/dong
    reverse geocoding, Z19+/Z22, trajectory playback, GPX/KML export, promos."""

    # --- admin passcode (server) -------------------------------------------
    admin_auth_path = ROOT / "src/lib/admin-auth.ts"
    admin_auth = admin_auth_path.read_text(encoding="utf-8") if admin_auth_path.is_file() else ""
    default_admin_token = 'DEFAULT_ADMIN_PASSCODE = "' + base64.b64decode("MjAxMzAzMjA=").decode("utf-8") + '"'
    tokens = ["ADMIN_COOKIE", default_admin_token, "isValidAdminPasscode", "verifyAdminToken", "requireAdminAccess", "HMAC"]
    missing = [token for token in tokens if token not in admin_auth]
    report.add("관리자 암호 인증 라이브러리", not missing, "HMAC 쿠키 · 기본 관리자 암호 · 이중 인증" if not missing else f"누락: {', '.join(missing)}")

    auth_route = ROOT / "src/app/api/admin/auth/route.ts"
    auth_src = auth_route.read_text(encoding="utf-8") if auth_route.is_file() else ""
    route_tokens = ["isValidAdminPasscode", "signAdminToken", "httpOnly", "INVALID_ADMIN_PASSCODE"]
    missing_route = [token for token in route_tokens if token not in auth_src]
    report.add("/api/admin/auth 라우트", not missing_route, "암호 검증 · HttpOnly 쿠키 발급" if not missing_route else f"누락: {', '.join(missing_route)}")

    admin_page = (ROOT / "src/app/admin/page.tsx").read_text(encoding="utf-8")
    report.add(
        "관리자 페이지 암호 게이트",
        "AdminGate" in admin_page and "hasAdminPasscode" in admin_page,
        "역할 ADMIN 또는 암호 세션",
    )

    gate_path = ROOT / "src/components/AdminGate.tsx"
    gate = gate_path.read_text(encoding="utf-8") if gate_path.is_file() else ""
    report.add("관리자 로그인 화면", "ADMIN PASSCODE" in gate and "/api/admin/auth" in gate, "암호 입력 · 세션 발급")

    # --- premium grants + inspector ---------------------------------------
    patch_route = (ROOT / "src/app/api/admin/users/[id]/route.ts").read_text(encoding="utf-8")
    grant_tokens = ["premiumDays", "premiumExpiresAt", "isVip", "isVerified", "adminNote", "lookupLog", "auditTrail", "geofences", "waypoints"]
    missing_grant = [token for token in grant_tokens if token not in patch_route]
    report.add(
        "프리미엄 부여 · 인스펙터 API",
        not missing_grant,
        "기간 부여 · VIP/Verified · 전체 정보(조회·지오펜스·그룹·감사)" if not missing_grant else f"누락: {', '.join(missing_grant)}",
    )

    bulk_premium = ROOT / "src/app/api/admin/premium/route.ts"
    bulk_src = bulk_premium.read_text(encoding="utf-8") if bulk_premium.is_file() else ""
    report.add(
        "일괄 프리미엄 API",
        "durationDays" in bulk_src and "PREMIUM_BULK_GRANT" in bulk_src,
        "플랜·기간·대상 필터 · 감사 기록" if bulk_src else "라우트 없음",
    )

    schema = (ROOT / "prisma/schema.prisma").read_text(encoding="utf-8")
    schema_tokens = ["model LookupLog", "model PromoCode", "model PromoRedemption", "premiumExpiresAt", "isVip", "isVerified", "adminNote", "lastIp"]
    missing_schema = [token for token in schema_tokens if token not in schema]
    report.add("v3 데이터 모델", not missing_schema, "조회 기록 · 프로모 코드 · 프리미엄 만료" if not missing_schema else f"누락: {', '.join(missing_schema)}")

    # --- reverse geocoding -------------------------------------------------
    geo_path = ROOT / "src/lib/reverse-geocode.ts"
    geo = geo_path.read_text(encoding="utf-8") if geo_path.is_file() else ""
    geo_tokens = ["nominatim.openstreetmap.org/reverse", "bigdatacloud.net", "hierarchyFromNominatim", "neighborhood", "district", "postcode", "IP-APPROX"]
    missing_geo = [token for token in geo_tokens if token not in geo]
    report.add("역지오코딩 계층 라이브러리", not missing_geo, "시/도 · 구 · 동 · 도로명 · 다중 폴백" if not missing_geo else f"누락: {', '.join(missing_geo)}")

    reverse_route = ROOT / "src/app/api/geocode/reverse/route.ts"
    reverse_src = reverse_route.read_text(encoding="utf-8") if reverse_route.is_file() else ""
    report.add(
        "/api/geocode/reverse",
        "reverseGeocode" in reverse_src and "INVALID_COORDINATE" in reverse_src,
        "좌표 검증 · 10분 캐시 · Nominatim→BigDataCloud",
    )

    dashboard = (ROOT / "src/components/DashboardClient.tsx").read_text(encoding="utf-8")
    ui_tokens = ["GeoHierarchyCard", "reverse?lat=", "onMapPick", "TrajectoryPanel", "NetworkIntelPanel", "AnnouncementBanner", "neighborhood"]
    missing_ui = [token for token in ui_tokens if token not in dashboard]
    report.add("대시보드 시/도·동 표시", not missing_ui, "IP 카드 · 타겟 · 지도 클릭 · 배치 · 내보내기" if not missing_ui else f"누락: {', '.join(missing_ui)}")

    batch = (ROOT / "src/app/api/ip/batch/route.ts").read_text(encoding="utf-8")
    report.add(
        "배치 동/읍/면 보강",
        "reverseGeocode" in batch and "geoByKey" in batch and "logLookup" in batch,
        "좌표 중복 제거 · BigDataCloud 우선 · 조회 기록 저장",
    )

    # --- zoom / trajectory / export ---------------------------------------
    map_src = (ROOT / "src/components/GlobalMap.tsx").read_text(encoding="utf-8")
    zoom_ok = "MAP_MAX_ZOOM = 22" in map_src and "19.4" in map_src and "22]" in map_src
    report.add("지도 Z19+ · Z22", zoom_ok, "maxZoom 22 · 프리셋 Z15/Z18/Z19+/Z20/Z21/Z22" if zoom_ok else "줌 상한/프리셋 미흡")

    export_path = ROOT / "src/lib/export-formats.ts"
    export_src = export_path.read_text(encoding="utf-8") if export_path.is_file() else ""
    export_tokens = ["buildGpx", "buildKml", "buildRouteJson", "buildRouteCsv", "GPX 1.1", "kml/2.2"]
    missing_export = [token for token in export_tokens if token not in export_src]
    report.add("GPX · KML · JSON · CSV 내보내기", not missing_export, "경로 내보내기 4종" if not missing_export else f"누락: {', '.join(missing_export)}")

    traj_path = ROOT / "src/components/TrajectoryPanel.tsx"
    traj = traj_path.read_text(encoding="utf-8") if traj_path.is_file() else ""
    report.add(
        "궤적 재생 · 분석",
        "재생" in traj and "Sparkline" in traj and "fillNeighborhoods" in traj,
        "스크러버 · 속도/정확도 차트 · 동 전환" if traj else "컴포넌트 없음",
    )

    # --- promo / system ----------------------------------------------------
    promos = (ROOT / "src/lib/promos.ts").read_text(encoding="utf-8")
    report.add(
        "프로모 코드",
        "ADMIN2013" in promos and "GIP2026" in promos and "NEIGHBOR" in promos,
        "기본 코드 3종 + 관리자 발급",
    )
    redeem = ROOT / "src/app/api/billing/redeem/route.ts"
    report.add("코드 등록 API", redeem.is_file() and "PROMO_ALREADY_USED" in redeem.read_text(encoding="utf-8"), "1계정 1회 · 기간/크레딧 적용")

    system = ROOT / "src/app/api/admin/system/route.ts"
    report.add(
        "시스템 설정 API",
        system.is_file() and "ANNOUNCEMENT_KEY" in system.read_text(encoding="utf-8"),
        "공지 배너 · 전역 한도 · 감사 기록",
    )
    admin_export = ROOT / "src/app/api/admin/export/route.ts"
    report.add("관리자 JSON/CSV 내보내기", admin_export.is_file() and "text/csv" in admin_export.read_text(encoding="utf-8"), "전체 리포트")

    # --- standalone preview parity ----------------------------------------
    preview = (ROOT / "standalone-preview.html").read_text(encoding="utf-8")
    preview_tokens = [
        "ADMIN_PASSCODE_SHA256",
        "adminLogin",
        "adminBulkPremium",
        "PREMIUM_GRANTED",
        "reverseGeocode",
        "bigDataCloudReverse",
        "동/읍/면",
        "data-zoom=\"22\"",
        "trajExport",
        "gpx",
        "kml",
        "adminDrawer",
        "redeemPromo",
        "announcementBanner",
    ]
    missing_preview = [token for token in preview_tokens if token not in preview]
    report.add(
        "미리보기 v3 기능",
        not missing_preview,
        "암호 로그인 · 프리미엄 부여 · 인스펙터 · 동 표시 · Z22 · GPX/KML" if not missing_preview else f"누락: {', '.join(missing_preview)}",
    )


def run(strict: bool = False) -> tuple[Report, int]:
    report = Report()

    if not (ROOT / "package.json").is_file():
        print(f"{RED}✗ package.json을 찾을 수 없습니다: {ROOT}{RESET}")
        return report, 2

    check_required_files(report)
    check_package_json(report)
    check_prisma(report)
    check_routes(report)
    check_sources(report)
    check_env(report)
    check_readme(report)
    check_preview(report)
    check_precision_features(report)
    # v2.0.0
    check_version_and_preview_sync(report)
    check_billing_engine(report)
    check_admin_security(report)
    check_v2_precision(report)
    check_access_gate(report)
    # v3.0.0
    check_v3_features(report)
    # v3.1.0
    check_v31_features(report)

    exit_code = 0
    if report.errors:
        exit_code = 1
    elif strict and report.warnings:
        exit_code = 1
    return report, exit_code


def print_human(report: Report, exit_code: int) -> None:
    print()
    print(f"{BOLD}GLOBAL IP TRACKER — 프로젝트 검증{RESET}")
    print(f"{DIM}root: {ROOT}{RESET}")
    print("─" * 66)
    for check in report.checks:
        if check.ok:
            mark, color = "✓", GREEN
        elif check.level == "warning":
            mark, color = "!", YELLOW
        else:
            mark, color = "✗", RED
        print(f"{color}{mark}{RESET} {check.name:<28} {DIM}{check.detail}{RESET}")
    print("─" * 66)
    total = len(report.checks)
    passed = sum(1 for check in report.checks if check.ok)
    print(
        f"{BOLD}결과{RESET}: {passed}/{total} 통과 · 오류 {len(report.errors)} · 경고 {len(report.warnings)}"
    )
    if exit_code == 0:
        print(f"{GREEN}정적 검증 통과{RESET} — 다음 단계: npm install && npx prisma migrate dev && npm run dev")
    elif exit_code == 1:
        print(f"{RED}정적 검증 실패{RESET} — 위 항목을 수정하세요.")
    print()


def main() -> int:
    parser = argparse.ArgumentParser(description="GLOBAL IP TRACKER static verification")
    parser.add_argument("--json", action="store_true", help="JSON 결과만 출력")
    parser.add_argument("--strict", action="store_true", help="경고도 실패로 처리")
    parser.add_argument("--report", default="scripts/verify_report.json", help="JSON 리포트 저장 경로")
    args = parser.parse_args()

    report, exit_code = run(strict=args.strict)

    payload = {
        "ok": exit_code == 0,
        "root": str(ROOT),
        "timestamp": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
        "passed": sum(1 for check in report.checks if check.ok),
        "total": len(report.checks),
        "errors": len(report.errors),
        "warnings": len(report.warnings),
        "checks": [
            {"name": check.name, "ok": check.ok, "detail": check.detail, "level": check.level}
            for check in report.checks
        ],
    }

    output_path = ROOT / args.report
    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError:
        pass

    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print_human(report, exit_code)
        print(f"{DIM}리포트 저장: {output_path.relative_to(ROOT)}{RESET}")

    return exit_code


if __name__ == "__main__":
    sys.exit(main())
