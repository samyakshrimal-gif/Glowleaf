import "server-only";
import { classifyReply } from "../ai/classify";
import { config, resendConfigured } from "../config";
import { resendSender, simulatedSender } from "../email/senders";
import { getRepo } from "../store";
import type { Deps } from "./deps";

export function defaultDeps(): Deps {
  const from = config.emailFrom() ?? "";
  const domain = /@([A-Za-z0-9.-]+)/.exec(from)?.[1] ?? "glowleaf.local";
  return {
    repo: getRepo(),
    senders: { simulated: simulatedSender, resend: resendSender },
    classify: classifyReply,
    now: () => new Date(),
    settings: {
      reminderDelayMinutes: config.reminderDelayMinutes(),
      finalWindowMinutes: config.finalResponseWindowMinutes(),
      confidenceThreshold: config.aiConfidenceThreshold(),
      maxRounds: config.maxNegotiationRounds(),
      messageIdDomain: domain,
      resendConfigured: resendConfigured(),
      demoMode: config.demoMode(),
    },
  };
}
