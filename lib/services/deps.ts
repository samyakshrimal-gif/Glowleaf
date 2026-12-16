import type { EmailSender } from "../email/senders";
import type { Repo } from "../store/types";
import type { Classification, EmailTransport, Invitation } from "../types";

/** Everything the services touch, injected so tests can swap the store, email transports, AI and clock. */
export interface Deps {
  repo: Repo;
  senders: Record<EmailTransport, EmailSender>;
  classify: (inv: Invitation, reply: string, subject: string) => Promise<Classification>;
  now: () => Date;
  settings: {
    reminderDelayMinutes: number;
    finalWindowMinutes: number;
    confidenceThreshold: number;
    maxRounds: number;
    messageIdDomain: string;
    /** Live email channel: Gmail when Google sign-in is configured, else Resend, else none. */
    liveTransport: "gmail" | "resend" | null;
    demoMode: boolean;
    /** Safety caps for live campaigns. */
    liveMaxInvitations?: number;
    liveDailyEmailLimit?: number;
  };
}
