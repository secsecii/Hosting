/* ---------------------------------------------------------------- v3 geo */

/** Structured administrative hierarchy from reverse geocoding. */
export interface GeoHierarchy {
  /** 국가 (Country) */
  country: string | null;
  countryCode: string | null;
  /** 시/도 (State / Province / Metropolitan city) */
  state: string | null;
  /** 시/군/구 (City / County / District / Borough) */
  district: string | null;
  /** 동/읍/면/리 (Neighbourhood / Dong / Suburb / Village) */
  neighborhood: string | null;
  /** 도로명 + 건물번호 */
  road: string | null;
  postcode: string | null;
  /** One-line label, e.g. "대한민국 부산광역시 수영구 광안동". */
  displayName: string;
  latitude: number;
  longitude: number;
  /** Nominatim / BigDataCloud / cache. */
  provider: string;
  /** How trustworthy the coordinates behind this name are. */
  precision: "GPS" | "IP-APPROX" | "MAP-CLICK";
  /** Present when the upstream service answered in English but Korean was requested. */
  language?: string;
}

export interface ReverseGeocodeResponse {
  result: GeoHierarchy | null;
  cached: boolean;
  lookupMs: number;
  fallbackUsed: boolean;
  notice: string;
  generatedAt: string;
}

export interface IpRecord {
  success: boolean;
  ip: string;
  version: 0 | 4 | 6;
  country: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  postal: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string | null;
  isp: string | null;
  org: string | null;
  asn: string | null;
  vpn: boolean;
  proxy: boolean;
  tor: boolean;
  hosting: boolean;
  riskScore: number;
  detection: string;
  provider: string;
  isPrivate: boolean;
  lookupMs: number;
  error?: string;
  privacyNotice?: string;
  fetchedAt?: string;
  /** v3: reverse-geocoded hierarchy of the IP's estimated position. */
  geo?: GeoHierarchy | null;
  /** v3: reverse DNS hostname (server-side lookup). */
  reverseDns?: string | null;
  /** v3.1.0: running daily IP quota after this lookup (FREE 10 · 프리미엄 30). */
  quota?: DailyQuota;
  /** v3: TCP handshake latency to port 443, in milliseconds. */
  latencyMs?: number | null;
  /** v3: currency reported by the geolocation provider. */
  currency?: string | null;
  currencyCode?: string | null;
}

export interface IpMeResponse {
  ipv4: IpRecord | null;
  ipv6: IpRecord | null;
  primary: IpRecord | null;
  source: "headers" | "self-detect" | "unknown";
  note: string;
  dualStack: boolean;
  fetchedAt: string;
}

export interface MeResponse {
  user: {
    id: string;
    email: string;
    nickname: string;
    image: string | null;
    role: "USER" | "ADMIN";
    emailVerified: string | null;
    createdAt: string;
    lastLoginAt: string | null;
    plan: PlanId;
    credits: number;
    dailyLimit: number;
    usedToday: number;
    usageDate: string | null;
    isSuspended: boolean;
    planUpdatedAt: string | null;
    _count: { memberships: number; messages: number };
  };
}

export type PlanId = "FREE" | "PRO" | "PREMIUM_PLUS";

export interface BillingTransactionRow {
  id: string;
  amount: number;
  balanceAfter: number;
  reason:
    | "SIGNUP_BONUS"
    | "PLAN_BONUS"
    | "PURCHASE"
    | "USAGE"
    | "ADMIN_GRANT"
    | "ADMIN_DEDUCT"
    | "REFUND";
  plan: PlanId | null;
  note: string | null;
  createdAt: string;
  actor?: { nickname: string } | null;
}

/** v3.1.0 — daily IP-tracking allowance returned by the analyse/quota endpoints. */
export interface DailyQuota {
  plan?: PlanId;
  premium: boolean;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  resetsAt?: string;
  label: string;
  credits?: number | null;
  scope?: "account" | "visitor";
}

export interface BillingStatusResponse {
  plan: PlanId;
  planName: string;
  credits: number;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number | null;
  batchLimit: number;
  geofenceLimit: number;
  waypointLimit: number;
  isSuspended: boolean;
  planUpdatedAt: string | null;
  premiumSince: string | null;
  premiumExpiresAt?: string | null;
  planExpired?: boolean;
  usageDate: string | null;
  resetsAt: string;
  transactions: BillingTransactionRow[];
  generatedAt: string;
  /** v3.1.0 daily IP quota summary (`오늘 IP 추적: N / 10회`). */
  quota?: DailyQuota & { limits: { free: number; premium: number } };
}

export interface BatchTarget {
  ip: string;
  record: IpRecord | null;
  error: string | null;
}

export interface BatchDistance {
  from: string;
  to: string;
  meters: number | null;
}

export interface BatchAnalysisResponse {
  targets: BatchTarget[];
  distances: BatchDistance[];
  requested: number;
  analyzed: number;
  failed: number;
  batchLimit: number;
  plan: PlanId;
  creditsCharged: number;
  creditsRemaining: number | null;
  usedToday: number;
  dailyLimit: number;
  notice?: string;
  generatedAt: string;
}

export interface GeofenceRow {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  color: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  _count?: { events: number };
}

export interface GeofenceEventRow {
  id: string;
  geofenceId: string;
  fenceName?: string;
  type: "ENTER" | "EXIT";
  latitude: number;
  longitude: number;
  distanceM: number | null;
  accuracy: number | null;
  source: string;
  occurredAt: string;
}

export interface WaypointRow {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  source: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserDetail {
  id: string;
  email: string;
  nickname: string;
  role: "USER" | "ADMIN";
  plan: PlanId;
  credits: number;
  dailyLimit: number;
  usedToday: number;
  isSuspended: boolean;
  blocked: boolean;
  emailVerified: string | null;
  planUpdatedAt: string | null;
  premiumSince: string | null;
  premiumExpiresAt: string | null;
  isVip: boolean;
  isVerified: boolean;
  adminNote: string | null;
  lastIp: string | null;
  lastUserAgent: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  image: string | null;
  _count: { memberships: number; messages: number; creditTx: number };
  recentTransactions: BillingTransactionRow[];
  /** v3 inspector tabs */
  lookups: LookupLogRow[];
  geofences: { id: string; name: string; latitude: number; longitude: number; radiusM: number; active: boolean; createdAt: string }[];
  waypoints: { id: string; name: string; latitude: number; longitude: number; note: string | null; createdAt: string }[];
  groups: { id: string; name: string; inviteCode: string; role: string; memberCount: number; joinedAt: string }[];
  auditTrail: AuditLogRow[];
  totals: { lookups: number; geofences: number; waypoints: number; groups: number; auditEvents: number };
}

export interface LookupLogRow {
  id: string;
  ip: string;
  version: number;
  country: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  district: string | null;
  neighborhood: string | null;
  road: string | null;
  postal: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string | null;
  isp: string | null;
  org: string | null;
  asn: string | null;
  riskScore: number;
  vpn: boolean;
  proxy: boolean;
  hosting: boolean;
  source: string;
  createdAt: string;
  user?: { id: string; nickname: string; email: string } | null;
}

export interface AdminSystemSettings {
  announcement: { enabled: boolean; message: string; tone: "info" | "warning" | "critical"; updatedAt: string | null };
  rateLimit: { windowSec: number; analyzePerWindow: number; batchPerWindow: number; geocodePerWindow: number };
  maintenance: { enabled: boolean; message: string };
  version: string;
}

export interface NetworkIntel {
  ip: string;
  reverseDns: string | null;
  latencyMs: number | null;
  latencyTarget: string;
  asn: string | null;
  isp: string | null;
  org: string | null;
  timezone: string | null;
  currency: string | null;
  currencyCode: string | null;
  proxySignal: boolean;
  vpnSignal: boolean;
  hostingSignal: boolean;
  torSignal: boolean;
  ipv4: boolean;
  ipv6: boolean;
  measuredAt: string;
  notice: string;
}

export interface TrajectoryPoint {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  speed: number | null;
  heading: number | null;
  timestamp: number;
  neighborhood?: string | null;
}

export interface AdminPlanStat {
  plan: PlanId;
  users: number;
  credits: number;
}

export interface PromoRedemptionResult {
  code: string;
  credits: number;
  plan: PlanId | null;
  premiumUntil: string | null;
  message: string;
  balanceAfter: number;
}

export interface AdminCreditOverview {
  plans: AdminPlanStat[];
  totals: {
    users: number;
    credits: number;
    issued30d: number;
    spent30d: number;
    suspended: number;
    proUsers: number;
    premiumUsers: number;
  };
  transactions: (BillingTransactionRow & { user: { id: string; nickname: string; email: string } })[];
}

export interface AuditLogRow {
  id: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  targetLabel: string | null;
  note: string | null;
  ip: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface GroupSummary {
  id: string;
  name: string;
  description: string | null;
  inviteCode: string;
  ownerId: string;
  ownerNickname: string;
  myRole: "OWNER" | "ADMIN" | "MEMBER";
  memberCount: number;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MemberDto {
  userId: string;
  nickname: string;
  image: string | null;
  role: "OWNER" | "ADMIN" | "MEMBER";
  joinedAt: string;
  color: string;
  isMe: boolean;
  online: boolean;
  sharing: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  lastSeenAt: string | null;
}

export interface GroupDetail {
  group: {
    id: string;
    name: string;
    description: string | null;
    ownerId: string;
    inviteCode: string;
    inviteUrl: string;
    createdAt: string;
    memberCount: number;
  };
  myRole: "OWNER" | "ADMIN" | "MEMBER";
  members: MemberDto[];
  messages: ChatMessage[];
}

export interface ChatMessage {
  id: string;
  groupId: string;
  userId: string | null;
  nickname: string;
  image?: string | null;
  content: string;
  kind: string;
  createdAt: string;
}

export interface SettingsResponse {
  appName: string;
  version: string;
  map: { defaultStyle: string; styles: string[]; initialZoom: number; countryZoom: number; tileAttribution: string };
  location: { minIntervalSec: number; maxIntervalSec: number; onlineWindowSec: number };
  groups: { maxPerUser: number; maxMembers: number };
  features: { groupChat: boolean; liveLocation: boolean; ipAnalysis: boolean; registration: boolean };
  user: { id: string; nickname: string; role: "USER" | "ADMIN"; image: string | null } | null;
  serverTime: string;
}

export interface AdminStats {
  users: { total: number; newToday: number; online: number };
  groups: { total: number; recent: { id: string; name: string; createdAt: string; _count: { members: number } }[] };
  messages: { total: number };
  locations: { sharingNow: number; activeUsers: number };
  usage: { apiCalls24h: number; errors24h: number };
  /** v2: user and credit distribution per plan. */
  plans?: { plan: PlanId; users: number; credits: number }[];
  credits?: { issued7d: number };
  signupSeries: { date: string; count: number }[];
  generatedAt: string;
}

export interface ApiLogRow {
  id: string;
  endpoint: string;
  method: string;
  status: number;
  latencyMs: number;
  ip: string | null;
  userId: string | null;
  createdAt: string;
}

export interface ErrorLogRow {
  id: string;
  message: string;
  stack: string | null;
  path: string | null;
  method: string | null;
  userId: string | null;
  createdAt: string;
}
