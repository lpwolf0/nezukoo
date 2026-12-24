/** Invite-only sign-in with Supabase Auth, kept in HttpOnly cookies. */
import type { IncomingMessage, ServerResponse } from "node:http";

const env = (k: string) => process.env[k]?.trim() ?? "";
/** Hosted deployments always require sign-in, so a missing setting locks the app instead of opening it. */
export const loginRequired = () => !!(process.env.VERCEL || env("SUPABASE_URL"));

interface Session { access_token: string; refresh_token: string; user?: { email?: string } }

function allowed(email?: string): boolean {
  const list = env("ALLOWED_EMAILS").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  return !!email && list.includes(email.toLowerCase());
}

async function supabase(path: string, token?: string, body?: unknown): Promise<any> {
  if (!env("SUPABASE_URL") || !env("SUPABASE_ANON_KEY")) return null;
  const headers: Record<string, string> = { apikey: env("SUPABASE_ANON_KEY"), "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${env("SUPABASE_URL").replace(/\/+$/, "")}/auth/v1/${path}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
  return res.ok ? res.json() : null;
}

function setCookies(res: ServerResponse, access: string, refresh: string, maxAge: number): void {
  const flags = `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.VERCEL ? "; Secure" : ""}`;
  res.setHeader("Set-Cookie", [`sb_access=${access}; ${flags}`, `sb_refresh=${refresh}; ${flags}`]);
}

export async function signIn(res: ServerResponse, email: string, password: string): Promise<boolean> {
  if (!allowed(email)) return false;
  const s = (await supabase("token?grant_type=password", undefined, { email, password })) as Session | null;
  if (!s) return false;
  setCookies(res, s.access_token, s.refresh_token, 30 * 86_400);
  return true;
}

export const signOut = (res: ServerResponse) => setCookies(res, "", "", 0);

export async function hasSession(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const jar = new Map((req.headers.cookie ?? "").split(";").map((c) => c.trim().split("=") as [string, string]));
  const access = jar.get("sb_access");
  if (access && allowed((await supabase("user", access))?.email)) return true;
  const refresh = jar.get("sb_refresh");
  if (!refresh) return false;
  const s = (await supabase("token?grant_type=refresh_token", undefined, { refresh_token: refresh })) as Session | null;
  if (!s || !allowed(s.user?.email)) return false;
  setCookies(res, s.access_token, s.refresh_token, 30 * 86_400);
  return true;
}
