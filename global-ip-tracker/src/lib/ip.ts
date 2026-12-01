/**
 * Public IP intelligence.
 *
 * Everything here uses public, free-tier geolocation databases. The service never
 * attempts to reveal a visitor's "real" IP behind a VPN/proxy — it reports what the
 * public databases say and flags VPN/proxy/hosting signals explicitly.
 */

export type IpVersion = 4 | 6 | 0;

export interface IpLookup {
  success: boolean;
  ip: string;
  version: IpVersion;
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
  /** v3 network intelligence extras (present when the provider reports them). */
  currency?: string | null;
  currencyCode?: string | null;
  domain?: string | null;
  continent?: string | null;
  /** v3: reverse-geocoded hierarchy of the estimated position. */
  geo?: import("@/types").GeoHierarchy | null;
}

const DATACENTER_KEYWORDS = [
  "digitalocean",
  "amazon",
  "aws",
  "google cloud",
  "microsoft azure",
  "azure",
  "ovh",
  "hetzner",
  "linode",
  "vultr",
  "contabo",
  "m247",
  "choopa",
  "leaseweb",
  "serverius",
  "psychz",
  "colocation",
  "datacenter",
  "data center",
  "hosting",
  "server",
  "cloud",
  "vpn",
  "proxy",
  "nordvpn",
  "expressvpn",
  "surfshark",
  "cyberghost",
  "private internet access",
  "mullvad",
  "tor exit",
];

const PRIVATE_PATTERNS: RegExp[] = [
  /^10\./,
  /^127\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // CGNAT 100.64.0.0/10
  /^0\./,
  /^::1$/,
  /^f[cd][0-9a-f]{2}:/i,
  /^fe80:/i,
  /^::ffff:127\./i,
  /^::ffff:10\./i,
  /^::ffff:192\.168\./i,
];

export function normalizePseudoIp(value: string | null | undefined): string | null {
  if (!value) return null;
  let ip = value.trim();
  if (!ip) return null;
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    if (end > 0) ip = ip.slice(1, end);
  }
  // strip :port for IPv4 (never for IPv6 — it has too many colons to guess)
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.split(":")[0];
  if (ip.startsWith("::ffff:")) ip = ip.slice("::ffff:".length);
  return ip;
}

export function ipVersionOf(ip: string): IpVersion {
  if (ip.includes(":")) return 6;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return 4;
  return 0;
}

export function isPrivateIp(ip: string): boolean {
  return PRIVATE_PATTERNS.some((pattern) => pattern.test(ip));
}

/** Best-effort client address from proxy headers (Vercel, Cloudflare, Nginx, etc.). */
export function clientIpFromHeaders(headers: Headers): string | null {
  const candidates = [
    headers.get("cf-connecting-ip"),
    headers.get("true-client-ip"),
    headers.get("x-real-ip"),
    headers.get("x-client-ip"),
    headers.get("x-forwarded-for"),
    headers.get("forwarded"),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw.replace(/for=/gi, "").replace(/"/g, "");
    const first = cleaned.split(",")[0]?.trim();
    const normalized = normalizePseudoIp(first);
    if (normalized && !isPrivateIp(normalized) && ipVersionOf(normalized) !== 0) return normalized;
  }
  return null;
}

async function fetchJson(url: string, timeoutMs = 6000): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: { accept: "application/json", "user-agent": "GlobalIpTracker/1.0 (+self-hosted)" },
    });
    if (!response.ok) return null;
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function str(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (typeof value === "number") return String(value);
  return null;
}

function num(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function bool(value: unknown): boolean {
  return value === true || value === 1 || value === "true";
}

/** Keyword heuristics on ISP/org/ASN names — the same signal public DBs use. */
export function detectSignals(isp: string | null, org: string | null, asn: string | null) {
  const haystack = [isp, org, asn].filter(Boolean).join(" ").toLowerCase();
  const hits = DATACENTER_KEYWORDS.filter((keyword) => haystack.includes(keyword));
  const hosting = hits.some((hit) => !["vpn", "proxy", "tor exit"].includes(hit));
  const vpn = hits.some((hit) => hit.includes("vpn") || ["m247", "private internet access", "mullvad"].includes(hit));
  const proxy = hits.some((hit) => hit.includes("proxy") || hit.includes("tor exit"));
  return { hosting, vpn, proxy, tor: hits.includes("tor exit"), hits };
}

function baseLookup(ip: string): IpLookup {
  return {
    success: false,
    ip,
    version: ipVersionOf(ip),
    country: null,
    countryCode: null,
    region: null,
    city: null,
    postal: null,
    latitude: null,
    longitude: null,
    timezone: null,
    isp: null,
    org: null,
    asn: null,
    vpn: false,
    proxy: false,
    tor: false,
    hosting: false,
    riskScore: 0,
    detection: "unavailable",
    provider: "none",
    isPrivate: isPrivateIp(ip),
    lookupMs: 0,
    currency: null,
    currencyCode: null,
    domain: null,
    continent: null,
  };
}

async function providerIpwhois(ip: string): Promise<IpLookup | null> {
  const data = await fetchJson(`https://ipwho.is/${encodeURIComponent(ip)}`);
  if (!data || data.success === false) return null;
  const connection = (data.connection ?? {}) as Record<string, unknown>;
  const timezone = (data.timezone ?? {}) as Record<string, unknown>;
  const security = (data.security ?? {}) as Record<string, unknown>;
  const currency = (data.currency ?? {}) as Record<string, unknown>;
  const result = baseLookup(ip);
  return {
    ...result,
    success: true,
    country: str(data.country),
    countryCode: str(data.country_code),
    region: str(data.region),
    city: str(data.city),
    postal: str(data.postal),
    latitude: num(data.latitude),
    longitude: num(data.longitude),
    timezone: str(timezone.id),
    isp: str(connection.isp),
    org: str(connection.org),
    asn: str(connection.asn),
    vpn: bool(security.vpn),
    proxy: bool(security.proxy),
    tor: bool(security.tor),
    hosting: bool(security.hosting),
    provider: "ipwho.is",
    currency: str(currency.name),
    currencyCode: str(currency.code),
    domain: str(connection.domain),
    continent: str(data.continent),
  };
}

async function providerIpapi(ip: string): Promise<IpLookup | null> {
  const data = await fetchJson(`https://ipapi.co/${encodeURIComponent(ip)}/json/`);
  if (!data || bool(data.error) || str(data.error)) return null;
  const result = baseLookup(ip);
  return {
    ...result,
    success: true,
    country: str(data.country_name),
    countryCode: str(data.country_code),
    region: str(data.region),
    city: str(data.city),
    postal: str(data.postal),
    latitude: num(data.latitude),
    longitude: num(data.longitude),
    timezone: str(data.timezone),
    isp: str(data.org),
    org: str(data.org),
    asn: str(data.asn),
    provider: "ipapi.co",
  };
}

async function providerIpApiCom(ip: string): Promise<IpLookup | null> {
  // ip-api.com free tier is HTTP-only (HTTPS needs a paid key).
  const data = await fetchJson(
    `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,country,countryCode,regionName,city,zip,lat,lon,timezone,isp,org,as,proxy,hosting,query`,
    5000,
  );
  if (!data || data.status !== "success") return null;
  const result = baseLookup(ip);
  const asString = str(data.as);
  return {
    ...result,
    success: true,
    country: str(data.country),
    countryCode: str(data.countryCode),
    region: str(data.regionName),
    city: str(data.city),
    postal: str(data.zip),
    latitude: num(data.lat),
    longitude: num(data.lon),
    timezone: str(data.timezone),
    isp: str(data.isp),
    org: str(data.org),
    asn: asString ? asString.split(" ")[0] : null,
    proxy: bool(data.proxy),
    hosting: bool(data.hosting),
    provider: "ip-api.com",
  };
}

async function providerGeojs(ip: string): Promise<IpLookup | null> {
  // Last-resort HTTPS provider: coarse city-level data, no VPN flags.
  const data = await fetchJson(`https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`, 5000);
  if (!data || !str(data.ip)) return null;
  const result = baseLookup(ip);
  const asn = str(data.asn);
  return {
    ...result,
    success: true,
    country: str(data.country),
    countryCode: str(data.country_code),
    region: str(data.region),
    city: str(data.city),
    latitude: num(data.latitude),
    longitude: num(data.longitude),
    timezone: str(data.timezone),
    isp: str(data.organization_name) ?? str(data.organization),
    org: str(data.organization),
    asn: asn ? `AS${asn.replace(/^AS/i, "")}` : null,
    provider: "geojs.io",
  };
}

const PROVIDERS: Record<string, (ip: string) => Promise<IpLookup | null>> = {
  ipwhois: providerIpwhois,
  ipapi: providerIpapi,
  ipapicom: providerIpApiCom,
  geojs: providerGeojs,
};

function providerOrder(): string[] {
  const configured = (process.env.IP_PROVIDER_ORDER ?? "ipwhois,ipapi,ipapicom,geojs")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name in PROVIDERS);
  return configured.length > 0 ? configured : ["ipwhois", "ipapi", "ipapicom", "geojs"];
}

/** Looks up one IP, falling through providers until one answers. */
export async function lookupIp(rawIp: string): Promise<IpLookup> {
  const ip = normalizePseudoIp(rawIp) ?? rawIp;
  const started = Date.now();
  // Hard budget for the whole provider chain so the API never outlives the client's own timeout.
  const deadline = started + 8000;

  if (isPrivateIp(ip)) {
    return {
      ...baseLookup(ip),
      success: true,
      detection: "private",
      provider: "local",
      lookupMs: Date.now() - started,
    };
  }

  if (ipVersionOf(ip) === 0) {
    return { ...baseLookup(ip), error: "INVALID_IP", detection: "invalid" };
  }

  for (const name of providerOrder()) {
    if (Date.now() > deadline) break;
    const result = await PROVIDERS[name](ip);
    if (result) {
      const signals = detectSignals(result.isp, result.org, result.asn);
      const vpn = result.vpn || signals.vpn;
      const proxy = result.proxy || signals.proxy;
      const tor = result.tor || signals.tor;
      const hosting = result.hosting || signals.hosting;
      const riskScore = Math.min(
        100,
        (vpn ? 45 : 0) + (proxy ? 35 : 0) + (tor ? 55 : 0) + (hosting ? 20 : 0),
      );
      return {
        ...result,
        vpn,
        proxy,
        tor,
        hosting,
        riskScore,
        detection: vpn || proxy || tor || hosting ? "anonymizer-suspected" : "residential-or-unknown",
        lookupMs: Date.now() - started,
      };
    }
  }

  return {
    ...baseLookup(ip),
    error: "ALL_PROVIDERS_FAILED",
    detection: "unavailable",
    lookupMs: Date.now() - started,
  };
}

/** Public IPv4/IPv6 of the server itself, used when the visitor arrives via localhost. */
export async function detectServerPublicIps(): Promise<{ ipv4: string | null; ipv6: string | null }> {
  const [v4, v6, fallback] = await Promise.all([
    fetchJson("https://v4.ident.me/.json", 4000).then((d) => (d ? str(d.address) : null)),
    fetchJson("https://v6.ident.me/.json", 4000).then((d) => (d ? str(d.address) : null)),
    fetchJson("https://api.ipify.org?format=json", 4000).then((d) => (d ? str(d.ip) : null)),
  ]);
  const fallbackIp = fallback && ipVersionOf(fallback) === 4 ? fallback : null;
  return { ipv4: v4 ?? fallbackIp, ipv6: v6 };
}

export interface VisitorLookup {
  ipv4: IpLookup | null;
  ipv6: IpLookup | null;
  primary: IpLookup | null;
  source: "headers" | "self-detect" | "unknown";
  note: string;
}

/**
 * Dual-stack visitor resolution:
 *  1. trust proxy headers when they carry a public address;
 *  2. otherwise ask public echo services for both families (one may be unavailable);
 *  3. fall back gracefully when a family is unsupported.
 */
export async function lookupVisitor(headers: Headers): Promise<VisitorLookup> {
  const headerIp = clientIpFromHeaders(headers);
  if (headerIp) {
    const primary = await lookupIp(headerIp);
    return {
      ipv4: primary.version === 4 ? primary : null,
      ipv6: primary.version === 6 ? primary : null,
      primary,
      source: "headers",
      note: "프록시 헤더(x-forwarded-for / cf-connecting-ip)에서 확인한 주소입니다.",
    };
  }

  const { ipv4, ipv6 } = await detectServerPublicIps();
  const [v4Result, v6Result] = await Promise.all([
    ipv4 ? lookupIp(ipv4) : Promise.resolve(null),
    ipv6 ? lookupIp(ipv6) : Promise.resolve(null),
  ]);

  const primary = v4Result?.success ? v4Result : v6Result?.success ? v6Result : v4Result ?? v6Result;

  if (!primary) {
    return {
      ipv4: null,
      ipv6: null,
      primary: null,
      source: "unknown",
      note: "로컬/사설망에서 접속했고 서버도 공인 IP를 확인하지 못했습니다. IP 분석 탭에서 주소를 직접 입력해 확인하세요.",
    };
  }

  return {
    ipv4: v4Result,
    ipv6: v6Result,
    primary,
    source: "self-detect",
    note:
      v6Result && !v6Result.success
        ? "IPv6 조회는 이 네트워크에서 지원되지 않아 IPv4 결과로 폴백했습니다."
        : "로컬 개발 환경이라 서버가 직접 확인한 공인 IP입니다.",
  };
}
