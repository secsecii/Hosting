import { z } from "zod";

export const emailSchema = z.string().trim().toLowerCase().email("올바른 이메일 주소를 입력하세요.").max(190);

export const nicknameSchema = z
  .string()
  .trim()
  .min(2, "닉네임은 2자 이상이어야 합니다.")
  .max(16, "닉네임은 16자 이내여야 합니다.")
  .regex(/^[가-힣a-zA-Z0-9_.-]+$/, "닉네임에는 한글, 영문, 숫자, _ . - 만 사용할 수 있습니다.");

export const passwordSchema = z
  .string()
  .min(8, "비밀번호는 8자 이상이어야 합니다.")
  .max(72, "비밀번호는 72자 이내여야 합니다.")
  .regex(/[A-Za-z]/, "비밀번호에는 영문이 포함되어야 합니다.")
  .regex(/[0-9]/, "비밀번호에는 숫자가 포함되어야 합니다.");

export const registerSchema = z.object({
  email: emailSchema,
  nickname: nicknameSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1),
});

export const profileUpdateSchema = z
  .object({
    nickname: nicknameSchema.optional(),
    image: z
      .string()
      .max(400_000, "프로필 이미지는 300KB 이하만 업로드할 수 있습니다.")
      .refine(
        (value) => value === "" || /^data:image\/(png|jpe?g|webp|gif);base64,/.test(value) || /^https?:\/\//.test(value),
        "이미지는 data URL 또는 http(s) URL이어야 합니다.",
      )
      .optional(),
  })
  .strict();

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, "현재 비밀번호를 입력하세요."),
    newPassword: passwordSchema,
  })
  .strict();

export const analyzeSchema = z.object({
  ip: z.string().trim().min(3).max(64),
});

export const groupCreateSchema = z.object({
  name: z.string().trim().min(2, "그룹 이름은 2자 이상이어야 합니다.").max(40),
  description: z.string().trim().max(160).optional().or(z.literal("")),
});

export const groupJoinSchema = z.object({
  inviteCode: z.string().trim().min(6).max(20),
});

export const joinByCodeSchema = z.object({
  code: z.string().trim().min(6).max(20),
});

export const locationUpdateSchema = z.object({
  groupId: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).optional(),
  heading: z.number().min(0).max(360).optional(),
  speed: z.number().min(0).max(1000).optional(),
});

export const locationStopSchema = z.object({
  groupId: z.string().min(1),
});

export const messageSchema = z.object({
  content: z.string().trim().min(1, "메시지를 입력하세요.").max(1000),
});

/* ------------------------------------------------------------------ v2.0.0 */

const ipPattern = z
  .string()
  .trim()
  .min(3, "IP 주소가 너무 짧습니다.")
  .max(64, "IP 주소가 너무 깁니다.")
  .regex(/^[0-9a-fA-F:.]+$/, "IPv4 또는 IPv6 형식이 아닙니다.");

/** `8.8.8.8, 1.1.1.1` or newline separated input from the batch textarea. */
export const batchAnalyzeSchema = z.object({
  ips: z.array(ipPattern).min(1, "분석할 IP를 하나 이상 입력하세요.").max(50, "한 번에 최대 50개까지 분석할 수 있습니다."),
});

export const creditPurchaseSchema = z
  .object({
    packId: z.string().trim().min(1).max(40),
  })
  .strict();

export const planUpgradeSchema = z
  .object({
    plan: z.enum(["FREE", "PRO", "PREMIUM_PLUS"]),
  })
  .strict();

export const geofenceCreateSchema = z
  .object({
    name: z.string().trim().min(1, "지오펜스 이름을 입력하세요.").max(40),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusM: z.number().min(10, "반경은 10m 이상이어야 합니다.").max(1000, "반경은 1000m 이하여야 합니다."),
    color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "색상은 #RRGGBB 형식이어야 합니다.").optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const geofenceUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(40).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    radiusM: z.number().min(10).max(1000).optional(),
    color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const geofenceEventSchema = z
  .object({
    type: z.enum(["ENTER", "EXIT"]),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    distanceM: z.number().min(0).max(5_000_000).optional(),
    accuracy: z.number().min(0).max(100_000).optional(),
    source: z.enum(["GPS", "IP", "DEMO", "MANUAL"]).optional(),
    occurredAt: z.string().datetime().optional(),
  })
  .strict();

export const waypointCreateSchema = z
  .object({
    name: z.string().trim().min(1, "이름을 입력하세요.").max(40),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().min(0).max(100_000).optional(),
    source: z.enum(["GPS", "IP", "TARGET", "MANUAL", "DEMO"]).optional(),
    note: z.string().trim().max(200).optional().or(z.literal("")),
  })
  .strict();

export const waypointUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(40).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    note: z.string().trim().max(200).optional(),
  })
  .strict();

export const ageGateSchema = z
  .object({
    accepted: z.literal(true),
    version: z.string().trim().min(1).max(40),
  })
  .strict();

export const adminUserPatchSchema = z
  .object({
    role: z.enum(["USER", "ADMIN"]).optional(),
    plan: z.enum(["FREE", "PRO", "PREMIUM_PLUS"]).optional(),
    blocked: z.boolean().optional(),
    isSuspended: z.boolean().optional(),
    emailVerified: z.boolean().optional(),
    /** Absolute balance (credits) or a delta (creditDelta); send one of them. */
    credits: z.number().int().min(0).max(10_000_000).optional(),
    creditDelta: z.number().int().min(-1_000_000).max(1_000_000).optional(),
    dailyLimit: z.number().int().min(0).max(100_000).optional(),
    note: z.string().trim().max(240).optional(),
    /* ---------------------------------------------------------- v3 admin */
    /** Premium duration in days from now; 0 = lifetime (no expiry). */
    premiumDays: z.number().int().min(0).max(3650).optional(),
    /** Explicit ISO expiry, or null to clear it. Takes precedence over premiumDays. */
    premiumExpiresAt: z.union([z.string().datetime(), z.null()]).optional(),
    isVip: z.boolean().optional(),
    isVerified: z.boolean().optional(),
    adminNote: z.string().trim().max(500).optional(),
    /** v3.1.0 — reset today's IP-tracking counter (usedToday → 0). */
    resetUsage: z.boolean().optional(),
  })
  .strict()
  .refine((value) => !(typeof value.credits === "number" && typeof value.creditDelta === "number"), {
    message: "credits와 creditDelta는 동시에 보낼 수 없습니다.",
  });

/** v3.1.0 — approve / approve-with-premium / reject one or many queue tickets. */
export const adminQueueDecisionSchema = z
  .object({
    id: z.string().trim().min(3).max(32).optional(),
    ids: z.array(z.string().trim().min(3).max(32)).max(200).optional(),
    action: z.enum(["approve", "approve_premium", "reject"]),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export type AdminQueueDecisionInput = z.infer<typeof adminQueueDecisionSchema>;

/** v3.1.0 — a visitor joins the waiting queue with the site passcode. */
export const accessQueueSubmitSchema = z
  .object({
    code: z.string().trim().min(1).max(64),
    label: z.string().trim().max(40).optional(),
  })
  .strict();

export const adminLoginSchema = z
  .object({
    passcode: z.string().trim().min(1, "관리자 암호를 입력하세요.").max(64),
  })
  .strict();

/** Bulk premium grant for every account matching the filter. */
export const adminBulkPremiumSchema = z
  .object({
    plan: z.enum(["FREE", "PRO", "PREMIUM_PLUS"]),
    durationDays: z.number().int().min(0).max(3650).default(30),
    filterPlan: z.enum(["ALL", "FREE", "PRO", "PREMIUM_PLUS"]).optional(),
    role: z.enum(["ALL", "USER", "ADMIN"]).optional(),
    status: z.enum(["ALL", "active", "suspended", "unverified"]).optional(),
    note: z.string().trim().max(240).optional(),
  })
  .strict();

/** System-wide admin switches (announcement banner, rate limits, maintenance). */
export const adminSystemSchema = z
  .object({
    announcement: z
      .object({
        enabled: z.boolean(),
        message: z.string().trim().max(300),
        tone: z.enum(["info", "warning", "critical"]).default("info"),
      })
      .optional(),
    rateLimit: z
      .object({
        windowSec: z.number().int().min(10).max(3600),
        analyzePerWindow: z.number().int().min(1).max(10_000),
        batchPerWindow: z.number().int().min(1).max(1_000),
        geocodePerWindow: z.number().int().min(1).max(10_000),
      })
      .optional(),
    maintenance: z
      .object({
        enabled: z.boolean(),
        message: z.string().trim().max(300),
      })
      .optional(),
  })
  .strict();

export const promoRedeemSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(3, "코드를 입력하세요.")
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/, "코드는 영문·숫자·- _ 만 사용합니다.")
      .transform((value) => value.toUpperCase()),
  })
  .strict();

export const adminBulkCreditSchema = z
  .object({
    amount: z.number().int().min(1).max(100_000),
    plan: z.enum(["ALL", "FREE", "PRO", "PREMIUM_PLUS"]).optional(),
    role: z.enum(["ALL", "USER", "ADMIN"]).optional(),
    suspendedOnly: z.boolean().optional(),
    note: z.string().trim().max(240).optional(),
  })
  .strict();
