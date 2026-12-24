create table if not exists public.api_cache (
  key text primary key,
  body jsonb not null
);
-- No policies: only the server's service role key can read or write.
alter table public.api_cache enable row level security;
grant select, insert, update on public.api_cache to service_role;
