-- Glowleaf AI Creator Outreach & Negotiation Agent — schema.
-- All tables are prefixed gl_ so they can share a Supabase project with other apps.
-- RLS is enabled with no policies: only the server (service-role key) can read or write.

create extension if not exists pgcrypto;

create table if not exists gl_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  file_name text not null,
  file_hash text not null,
  mode text not null check (mode in ('demo', 'live')),
  status text not null default 'VALIDATED' check (status in ('VALIDATED', 'RUNNING', 'COMPLETED')),
  creator_count integer not null default 0,
  invitation_count integer not null default 0,
  creators jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  reminder_delay_minutes numeric not null,
  final_window_minutes numeric not null,
  started_at timestamptz,
  completed_at timestamptz,
  summary_queued_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists gl_campaigns_hash_idx on gl_campaigns (file_hash, mode, status);
create index if not exists gl_campaigns_created_idx on gl_campaigns (created_at desc);

create table if not exists gl_invitations (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references gl_campaigns(id) on delete cascade,
  position integer not null,
  invite_code text not null,
  creator_id text not null,
  creator_name text not null,
  creator_email text not null,
  niche text not null default '',
  standard_fee numeric(12,2) not null check (standard_fee >= 0),
  max_fee numeric(12,2) not null check (max_fee >= standard_fee),
  campaign_name text not null,
  deliverables text not null,
  post_deadline date not null,
  manager_email text not null,
  state text not null default 'VALIDATED' check (state in (
    'VALIDATED','OUTREACH_SENT','REMINDER_SENT','AWAITING_FEE_CONFIRMATION','MAX_OFFER_SENT',
    'CLARIFICATION_SENT','CONFIRMED','DECLINED','NO_RESPONSE','ESCALATED')),
  offered_fee numeric(12,2),
  requested_fee numeric(12,2),
  agreed_fee numeric(12,2),
  reminder_sent boolean not null default false,
  clarification_used boolean not null default false,
  max_offer_used boolean not null default false,
  reply_count integer not null default 0,
  escalated boolean not null default false,
  escalation_reason text,
  opted_out boolean not null default false,
  thread_message_ids text[] not null default '{}',
  outreach_sent_at timestamptz,
  reminder_due_at timestamptz,
  final_due_at timestamptz,
  last_activity_at timestamptz,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, invite_code),
  -- Business invariants enforced by the database as a last line of defence.
  constraint gl_offer_within_max check (offered_fee is null or offered_fee <= max_fee),
  constraint gl_agreed_within_max check (agreed_fee is null or agreed_fee <= max_fee),
  constraint gl_agreed_only_when_confirmed check (agreed_fee is null or state = 'CONFIRMED')
);
create index if not exists gl_invitations_campaign_idx on gl_invitations (campaign_id, position);
create index if not exists gl_invitations_code_idx on gl_invitations (upper(invite_code));
create index if not exists gl_invitations_email_idx on gl_invitations (creator_email);
create index if not exists gl_invitations_due_idx on gl_invitations (state, reminder_due_at, final_due_at);
create index if not exists gl_invitations_thread_idx on gl_invitations using gin (thread_message_ids);

create table if not exists gl_email_messages (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references gl_campaigns(id) on delete cascade,
  invitation_id uuid references gl_invitations(id) on delete cascade,
  kind text not null,
  to_email text not null,
  subject text not null,
  text_body text not null,
  message_id text not null,
  in_reply_to text,
  reference_ids text[] not null default '{}',
  transport text not null check (transport in ('simulated', 'resend')),
  status text not null default 'queued' check (status in ('queued','sending','sent','simulated','failed','dead','suppressed')),
  provider_id text,
  attempts integer not null default 0,
  last_error text,
  next_attempt_at timestamptz,
  idempotency_key text not null unique,
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz
);
create index if not exists gl_email_campaign_idx on gl_email_messages (campaign_id, created_at);
create index if not exists gl_email_invitation_idx on gl_email_messages (invitation_id, created_at);
create index if not exists gl_email_status_idx on gl_email_messages (status, next_attempt_at);

create table if not exists gl_inbound_emails (
  id uuid primary key default gen_random_uuid(),
  dedupe_key text not null unique,
  provider text not null,
  provider_message_id text,
  from_email text not null,
  subject text not null default '',
  text_body text not null default '',
  in_reply_to text,
  reference_ids text[] not null default '{}',
  received_at timestamptz not null default now(),
  campaign_id uuid references gl_campaigns(id) on delete cascade,
  invitation_id uuid references gl_invitations(id) on delete cascade,
  status text not null default 'received' check (status in ('received','processed','unmatched','ignored','failed')),
  classification jsonb,
  decision jsonb,
  error text
);
create index if not exists gl_inbound_invitation_idx on gl_inbound_emails (invitation_id, received_at);
create index if not exists gl_inbound_campaign_idx on gl_inbound_emails (campaign_id, received_at);

create table if not exists gl_negotiation_events (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references gl_campaigns(id) on delete cascade,
  invitation_id uuid not null references gl_invitations(id) on delete cascade,
  type text not null,
  from_state text,
  to_state text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists gl_events_invitation_idx on gl_negotiation_events (invitation_id, created_at);

create table if not exists gl_escalations (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references gl_campaigns(id) on delete cascade,
  invitation_id uuid not null unique references gl_invitations(id) on delete cascade,
  reason text not null,
  conditions jsonb not null default '[]'::jsonb,
  creator_quote text not null default '',
  requested_fee numeric(12,2),
  created_at timestamptz not null default now()
);

create table if not exists gl_email_suppressions (
  email text primary key,
  reason text not null,
  invitation_id uuid references gl_invitations(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table gl_campaigns enable row level security;
alter table gl_invitations enable row level security;
alter table gl_email_messages enable row level security;
alter table gl_inbound_emails enable row level security;
alter table gl_negotiation_events enable row level security;
alter table gl_escalations enable row level security;
alter table gl_email_suppressions enable row level security;

-- Server access only: the service role may use these tables through the Data API; anon/authenticated may not.
revoke all on gl_campaigns, gl_invitations, gl_email_messages, gl_inbound_emails, gl_negotiation_events, gl_escalations, gl_email_suppressions from anon, authenticated;
grant select, insert, update, delete on gl_campaigns, gl_invitations, gl_email_messages, gl_inbound_emails, gl_negotiation_events, gl_escalations, gl_email_suppressions to service_role;

-- Atomically create a campaign and all its invitations (all-or-nothing).
create or replace function gl_create_campaign(p_campaign jsonb, p_invitations jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  insert into gl_campaigns (name, file_name, file_hash, mode, creator_count, invitation_count, creators, warnings, reminder_delay_minutes, final_window_minutes)
  values (
    p_campaign->>'name', p_campaign->>'file_name', p_campaign->>'file_hash', p_campaign->>'mode',
    (p_campaign->>'creator_count')::int, (p_campaign->>'invitation_count')::int,
    coalesce(p_campaign->'creators', '[]'::jsonb), coalesce(p_campaign->'warnings', '[]'::jsonb),
    (p_campaign->>'reminder_delay_minutes')::numeric, (p_campaign->>'final_window_minutes')::numeric)
  returning id into v_id;

  insert into gl_invitations (campaign_id, position, invite_code, creator_id, creator_name, creator_email, niche,
    standard_fee, max_fee, campaign_name, deliverables, post_deadline, manager_email)
  select v_id, x.position, x.invite_code, x.creator_id, x.creator_name, x.creator_email, coalesce(x.niche, ''),
    x.standard_fee, x.max_fee, x.campaign_name, x.deliverables, x.post_deadline, x.manager_email
  from jsonb_to_recordset(p_invitations) as x(position int, invite_code text, creator_id text, creator_name text,
    creator_email text, niche text, standard_fee numeric, max_fee numeric, campaign_name text, deliverables text,
    post_deadline date, manager_email text);
  return v_id;
end $$;

-- One atomic invitation state change with optimistic locking.
-- Returns false (and changes nothing) if the version no longer matches.
create or replace function gl_apply_transition(
  p_invitation_id uuid, p_expected_version int, p_patch jsonb,
  p_emails jsonb, p_events jsonb, p_escalation jsonb, p_suppression jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_row gl_invitations;
  v_new gl_invitations;
begin
  select * into v_row from gl_invitations where id = p_invitation_id for update;
  if not found or v_row.version <> p_expected_version then
    return false;
  end if;
  v_new := jsonb_populate_record(v_row, p_patch);

  update gl_invitations set
    state = v_new.state, offered_fee = v_new.offered_fee, requested_fee = v_new.requested_fee, agreed_fee = v_new.agreed_fee,
    reminder_sent = v_new.reminder_sent, clarification_used = v_new.clarification_used, max_offer_used = v_new.max_offer_used,
    reply_count = v_new.reply_count, escalated = v_new.escalated, escalation_reason = v_new.escalation_reason,
    opted_out = v_new.opted_out, thread_message_ids = v_new.thread_message_ids, outreach_sent_at = v_new.outreach_sent_at,
    reminder_due_at = v_new.reminder_due_at, final_due_at = v_new.final_due_at, last_activity_at = v_new.last_activity_at,
    version = v_row.version + 1, updated_at = now()
  where id = p_invitation_id;

  insert into gl_email_messages (campaign_id, invitation_id, kind, to_email, subject, text_body, message_id, in_reply_to, reference_ids, transport, idempotency_key)
  select x.campaign_id, x.invitation_id, x.kind, x.to_email, x.subject, x.text_body, x.message_id, x.in_reply_to,
    coalesce(x.reference_ids, '{}'), x.transport, x.idempotency_key
  from jsonb_to_recordset(coalesce(p_emails, '[]'::jsonb)) as x(campaign_id uuid, invitation_id uuid, kind text, to_email text,
    subject text, text_body text, message_id text, in_reply_to text, reference_ids text[], transport text, idempotency_key text)
  on conflict (idempotency_key) do nothing;

  insert into gl_negotiation_events (campaign_id, invitation_id, type, from_state, to_state, detail)
  select x.campaign_id, x.invitation_id, x.type, x.from_state, x.to_state, coalesce(x.detail, '{}'::jsonb)
  from jsonb_to_recordset(coalesce(p_events, '[]'::jsonb)) as x(campaign_id uuid, invitation_id uuid, type text,
    from_state text, to_state text, detail jsonb);

  if p_escalation is not null and p_escalation <> 'null'::jsonb then
    insert into gl_escalations (campaign_id, invitation_id, reason, conditions, creator_quote, requested_fee)
    values ((p_escalation->>'campaign_id')::uuid, (p_escalation->>'invitation_id')::uuid, p_escalation->>'reason',
      coalesce(p_escalation->'conditions', '[]'::jsonb), coalesce(p_escalation->>'creator_quote', ''),
      (p_escalation->>'requested_fee')::numeric)
    on conflict (invitation_id) do nothing;
  end if;

  if p_suppression is not null and p_suppression <> 'null'::jsonb then
    insert into gl_email_suppressions (email, reason, invitation_id)
    values (lower(p_suppression->>'email'), p_suppression->>'reason', (p_suppression->>'invitation_id')::uuid)
    on conflict (email) do nothing;
  end if;
  return true;
end $$;

-- Claim deliverable emails without double-claiming across concurrent workers.
-- Rows stuck in 'sending' for 5+ minutes are reclaimed; Resend's idempotency key prevents a duplicate send.
create or replace function gl_claim_emails(p_now timestamptz, p_limit int, p_campaign_id uuid default null)
returns setof gl_email_messages language plpgsql security definer set search_path = public as $$
begin
  return query
  update gl_email_messages m set status = 'sending', next_attempt_at = p_now + interval '5 minutes'
  where m.id in (
    select id from gl_email_messages
    where (p_campaign_id is null or campaign_id = p_campaign_id)
      and (status = 'queued'
        or (status = 'failed' and (next_attempt_at is null or next_attempt_at <= p_now))
        or (status = 'sending' and next_attempt_at <= p_now))
    order by created_at
    limit p_limit
    for update skip locked)
  returning m.*;
end $$;

-- Demo fast-forward: move a campaign's due timestamps earlier.
create or replace function gl_shift_campaign_clock(p_campaign_id uuid, p_minutes numeric)
returns void language sql security definer set search_path = public as $$
  update gl_invitations set
    reminder_due_at = reminder_due_at - p_minutes * interval '1 minute',
    final_due_at = final_due_at - p_minutes * interval '1 minute'
  where campaign_id = p_campaign_id;
$$;

revoke all on function gl_create_campaign(jsonb, jsonb) from public, anon, authenticated;
revoke all on function gl_apply_transition(uuid, int, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function gl_claim_emails(timestamptz, int, uuid) from public, anon, authenticated;
revoke all on function gl_shift_campaign_clock(uuid, numeric) from public, anon, authenticated;
grant execute on function gl_create_campaign(jsonb, jsonb) to service_role;
grant execute on function gl_apply_transition(uuid, int, jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function gl_claim_emails(timestamptz, int, uuid) to service_role;
grant execute on function gl_shift_campaign_clock(uuid, numeric) to service_role;
