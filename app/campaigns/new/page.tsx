import { cookies } from "next/headers";
import { connection } from "next/server";
import { GmailPanel, type GmailState } from "@/components/gmail-panel";
import { PageHeader } from "@/components/ui";
import { UploadForm } from "@/components/upload-form";
import { config } from "@/lib/config";
import type { GmailAccount } from "@/lib/types";
import { checkGmail } from "@/lib/google/gmail";
import { googleConfigured } from "@/lib/google/oauth";
import { OWNER_COOKIE, ownerFromCookieValue } from "@/lib/google/owner";
import { defaultDeps } from "@/lib/services/default-deps";
import { liveEmailProblem } from "@/lib/services/workflow";

export const metadata = { title: "New campaign · Glowleaf" };

export default async function NewCampaign({ searchParams }: PageProps<"/campaigns/new">) {
  await connection();
  const sp = await searchParams;
  const deps = defaultDeps();
  const configured = googleConfigured();
  let account: GmailAccount | null = null;
  try {
    account = configured ? await deps.repo.getGmailAccount() : null;
  } catch {
    account = null;
  }
  const isOwner = Boolean(ownerFromCookieValue((await cookies()).get(OWNER_COOKIE)?.value));
  // Verify the connection with Google on every load, so "Connected" is never a stale claim.
  const live = configured && account ? await checkGmail(deps.repo) : null;
  if (live && account) account = (await deps.repo.getGmailAccount().catch(() => account)) ?? account;
  const gmail: GmailState = {
    configured,
    connectedEmail: account?.email ?? null,
    allowedEmail: config.googleAllowedEmail() ?? null,
    isOwner,
    lastError: account?.last_error ?? null,
    lastPolledAt: account?.last_polled_at ?? null,
    live: live ? (live.ok ? { ok: true, email: live.email } : { ok: false, error: live.error }) : null,
    publicLive: config.publicLiveMode(),
  };
  let problem = await liveEmailProblem(deps).catch(() => "Live email status is unavailable.");
  if (!problem && live && !live.ok) problem = `Gmail isn't working right now: ${live.error}`;
  const liveNote = problem
    ? problem
    : deps.settings.liveTransport === "gmail" && !isOwner && !config.publicLiveMode()
      ? `Sign in with Google as ${gmail.allowedEmail} in this browser to send live emails.`
      : null;
  const flashStatus = typeof sp.gmail === "string" ? sp.gmail : null;
  const flash = flashStatus ? { status: flashStatus, reason: typeof sp.reason === "string" ? sp.reason : undefined } : null;

  return (
    <div className="space-y-6">
      <PageHeader index="02 · New campaign" title="New campaign" subtitle="Upload the creator roster. The whole workbook is validated before anything is sent." />
      <UploadForm
        live={{
          available: !liveNote,
          note: liveNote ?? (deps.settings.liveTransport === "gmail" ? `Real emails from ${gmail.connectedEmail}; replies are read from that inbox. Up to ${config.liveMaxInvitations()} invitations per upload.` : "Real emails via Resend; replies arrive through the inbound webhook."),
        }}
        demoEnabled={config.demoMode()}
        defaults={{ reminder: config.reminderDelayMinutes(), final: config.finalResponseWindowMinutes() }}
        aside={<GmailPanel state={gmail} flash={flash} />}
      />
    </div>
  );
}
