/**
 * Environment access. Every integration reads its own variables when used, so a
 * missing key disables one feature with a clear message instead of crashing.
 * Secrets are only read on the server; nothing here is NEXT_PUBLIC_.
 */

function read(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function num(name: string, fallback: number, min: number, max: number): number {
  const raw = read(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function bool(name: string, fallback: boolean): boolean {
  const raw = read(name)?.toLowerCase();
  if (raw === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(raw);
}

export const config = {
  supabaseUrl: () => read("SUPABASE_URL") ?? read("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseServiceRoleKey: () => read("SUPABASE_SERVICE_ROLE_KEY"),
  /** "supabase" | "memory". Defaults to supabase when credentials exist. */
  storage: (): "supabase" | "memory" => {
    const explicit = read("STORAGE")?.toLowerCase();
    if (explicit === "memory") return "memory";
    if (explicit === "supabase") return "supabase";
    return config.supabaseUrl() && config.supabaseServiceRoleKey() ? "supabase" : "memory";
  },

  geminiApiKey: () => read("GEMINI_API_KEY"),
  /** Google's alias for the current Flash model; pin a specific ID for reproducibility. */
  geminiModel: () => read("GEMINI_MODEL") ?? "gemini-flash-latest",
  /** Lighter model tried once when the primary is busy (429/503) or slow. Set to "none" to disable. */
  geminiFallbackModel: () => {
    const v = read("GEMINI_FALLBACK_MODEL") ?? "gemini-flash-lite-latest";
    return v.toLowerCase() === "none" ? undefined : v;
  },
  aiConfidenceThreshold: () => num("AI_CONFIDENCE_THRESHOLD", 0.6, 0, 1),

  /** Google OAuth client for "Connect Gmail" (live email sent from and read from the manager's Gmail). */
  googleClientId: () => read("GOOGLE_CLIENT_ID"),
  googleClientSecret: () => read("GOOGLE_CLIENT_SECRET"),
  /** Only this Google account may connect. Required: there is no login wall, so this is the gate. */
  googleAllowedEmail: () => read("GOOGLE_ALLOWED_EMAIL")?.toLowerCase(),

  resendApiKey: () => read("RESEND_API_KEY"),
  emailFrom: () => read("EMAIL_FROM"),
  emailReplyTo: () => read("EMAIL_REPLY_TO"),
  inboundWebhookSecret: () => read("INBOUND_EMAIL_WEBHOOK_SECRET"),

  /** Demo mode exposes the simulate-reply and fast-forward endpoints. On by default. */
  demoMode: () => bool("DEMO_MODE", true),
  reminderDelayMinutes: () => num("REMINDER_DELAY_MINUTES", 60, 0, 60 * 24 * 7),
  finalResponseWindowMinutes: () => num("FINAL_RESPONSE_WINDOW_MINUTES", 120, 0, 60 * 24 * 14),
  maxNegotiationRounds: () => num("MAX_NEGOTIATION_ROUNDS", 6, 2, 50),

  cronSecret: () => read("CRON_SECRET"),
  /** When true, any visitor may run LIVE campaigns (no Google sign-in in their browser), within the caps below. */
  publicLiveMode: () => bool("PUBLIC_LIVE_MODE", false),
  liveMaxInvitations: () => num("LIVE_MAX_INVITATIONS", 25, 1, 500),
  liveDailyEmailLimit: () => num("LIVE_DAILY_EMAIL_LIMIT", 150, 1, 2000),
  /** Optional. When set, starting a LIVE campaign requires this token. Demo use stays open. */
  adminToken: () => read("ADMIN_TOKEN"),
  appBaseUrl: () =>
    read("APP_BASE_URL") ??
    (read("VERCEL_PROJECT_PRODUCTION_URL") ? `https://${read("VERCEL_PROJECT_PRODUCTION_URL")}` : "http://localhost:3000"),
};

export function resendConfigured(): boolean {
  return Boolean(config.resendApiKey() && config.emailFrom());
}

/** Non-secret summary of configured integrations, safe for the UI. */
export function configStatus() {
  return {
    storage: config.storage(),
    gemini: Boolean(config.geminiApiKey()),
    geminiModel: config.geminiModel(),
    resend: resendConfigured(),
    google: Boolean(config.googleClientId() && config.googleClientSecret() && config.googleAllowedEmail()),
    inboundWebhook: Boolean(config.inboundWebhookSecret()),
    demoMode: config.demoMode(),
    publicLiveMode: config.publicLiveMode(),
    reminderDelayMinutes: config.reminderDelayMinutes(),
    finalResponseWindowMinutes: config.finalResponseWindowMinutes(),
    cronSecret: Boolean(config.cronSecret()),
  };
}
