/** JSON cache: a Supabase table when configured (hosted), otherwise local files. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";

const remote = () => {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json" };
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`; // legacy JWT keys only
  return { table: `${url.replace(/\/+$/, "")}/rest/v1/api_cache`, headers };
};

export const isRemote = () => remote() !== null;

export async function readJson(file: string): Promise<any> {
  const db = remote();
  try {
    if (!db) return JSON.parse(await readFile(file, "utf8"));
    const res = await fetch(`${db.table}?select=body&key=eq.${encodeURIComponent(basename(file))}`, { headers: db.headers, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) { console.error(`cache read failed (HTTP ${res.status})`); return null; }
    return ((await res.json()) as { body: unknown }[])[0]?.body ?? null;
  } catch {
    return null;
  }
}

/** Never throws: the cache only saves quota. */
export async function writeJson(file: string, body: unknown): Promise<void> {
  const db = remote();
  try {
    if (!db) {
      await mkdir(dirname(file), { recursive: true });
      return await writeFile(file, JSON.stringify(body), "utf8");
    }
    const res = await fetch(db.table, { method: "POST", headers: { ...db.headers, prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ key: basename(file), body }), signal: AbortSignal.timeout(8_000) });
    if (!res.ok) console.error(`cache write failed (HTTP ${res.status})`);
  } catch {
    console.error("cache write failed");
  }
}
