import "server-only";
import { classifyReply } from "../ai/classify";
import { config, resendConfigured } from "../config";
import { gmailSender, resendSender, simulatedSender } from "../email/senders";
import { googleConfigured } from "../google/oauth";
import { getRepo } from "../store";
import type { Deps } from "./deps";

export function defaultDeps(): Deps {
  const from = (googleConfigured() ? config.googleAllowedEmail() : config.emailFrom()) ?? "";
  const domain = /@([A-Za-z0-9.-]+)/.exec(from)?.[1] ?? "glowleaf.local";
  return {
    repo: getRepo(),
    senders: { simulated: simulatedSender, resend: resendSender, gmail: gmailSender(getRepo()) },
    classify: classifyReply,
    now: () => new Date(),
    settings: {
      reminderDelayMinutes: config.reminderDelayMinutes(),
      finalWindowMinutes: config.finalResponseWindowMinutes(),
      confidenceThreshold: config.aiConfidenceThreshold(),
      maxRounds: config.maxNegotiationRounds(),
      messageIdDomain: domain,
      liveTransport: googleConfigured() ? "gmail" : resendConfigured() ? "resend" : null,
      demoMode: config.demoMode(),
      liveMaxInvitations: config.liveMaxInvitations(),
      liveDailyEmailLimit: config.liveDailyEmailLimit(),
    },
  };
}
