-- Gmail (Google OAuth) as the live email channel.

-- One connected Gmail account; tokens are AES-256-GCM encrypted by the server before storage.
create table if not exists gl_gmail_account (
  id text primary key default 'default' check (id = 'default'),
  email text not null,
  refresh_token_enc text not null,
  access_token_enc text,
  access_expires_at timestamptz,
  scopes text not null default '',
  connected_at timestamptz not null default now(),
  last_polled_at timestamptz,
  last_error text
);
alter table gl_gmail_account enable row level security;
revoke all on gl_gmail_account from anon, authenticated;
grant select, insert, update, delete on gl_gmail_account to service_role;

-- Allow the new transport on outgoing emails.
alter table gl_email_messages drop constraint if exists gl_email_messages_transport_check;
alter table gl_email_messages add constraint gl_email_messages_transport_check check (transport in ('simulated', 'resend', 'gmail'));
