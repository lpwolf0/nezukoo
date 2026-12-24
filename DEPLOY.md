# Deploy (private, invite-only)

1. Supabase: run `supabase/schema.sql` in the SQL editor. Under Authentication, turn off new sign-ups, then add your user with a password (auto-confirm it).
2. Push to a private GitHub repo and import it in Vercel (framework: Other).
3. Vercel environment variables:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY` (anon or publishable key)
   - `SUPABASE_SERVICE_ROLE_KEY` (service role or secret key; keep it private)
   - `ALLOWED_EMAILS` (comma separated; nobody can sign in if empty)
   - `HIGHLIGHTLY_API_KEY`
   - `PUBLIC_BASE_URL` (your Vercel URL)
   - `MCP_AUTH_TOKEN` (only if you use /mcp; long random string)
   - `GEMINI_API_KEY` (optional; create at https://aistudio.google.com/apikey)
   - `GEMINI_MODEL` (optional; defaults to `gemini-3.8-flash`)
4. Deploy, open the URL, sign in, and try one tab to confirm SportyBet answers.

To invite someone: add the user in Supabase and their email to `ALLOWED_EMAILS`, then redeploy.
