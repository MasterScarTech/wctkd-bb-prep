// Black Belt Prep: receives Spark Membership "Post to a Webhook" when a student reaches a prep rank.
// Every accepted post creates a FRESH card (re-entries never merge into an old card).
// Auth: shared token in ?token= (verify_jwt off), compared against a sha256 hash in bbprep_ingest_secrets.
// Server-side only: the service role writes bbprep_* rows. The browser app never uses the service role.
import { createClient } from "npm:@supabase/supabase-js@2.117.2";

const enc = new TextEncoder();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

async function sha256hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Spark leaves merge tags like {BIRTH-DATE} unfilled when a field is empty; treat those as blank.
const looksLikeTag = (v: string) => /^\{[A-Z0-9_ -]+\}$/i.test(v.trim());

function pick(p: Record<string, string>, names: string[]): string {
  const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
  const map = new Map(Object.keys(p).map((k) => [norm(k), k]));
  for (const n of names) {
    const key = map.get(norm(n));
    const v = (key ? p[key] : "")?.trim() ?? "";
    if (v && !looksLikeTag(v)) return v;
  }
  return "";
}

async function parsePayload(req: Request): Promise<Record<string, string>> {
  const url = new URL(req.url);
  const out: Record<string, string> = {};
  for (const [k, v] of url.searchParams) if (k !== "token") out[k] = v;
  if (req.method !== "POST") return out;
  const raw = await req.text();
  if (!raw) return out;
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("application/json") || raw.trim().startsWith("{")) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) if (v != null && v !== "") out[k] = String(v);
      return out;
    } catch { /* fall through to form parsing */ }
  }
  for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
function validYMD(y: number, m: number, d: number): string {
  if (y < 100) y += y > 50 ? 1900 : 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
  if (y < 1900 || y > 2100) return "";
  return `${y}-${pad(m)}-${pad(d)}`;
}
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
// Accepts 2014-03-09, 03/09/2014, 3/9/14, 03-09-2014, March 9, 2014, 9 Mar 2014. US month/day order.
export function parseDate(v: string): string {
  const s = v.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return validYMD(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
  if (m) return validYMD(+m[3], +m[1], +m[2]);
  m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s);
  if (m && MONTHS[m[1].toLowerCase()]) return validYMD(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  m = /^(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/i.exec(s);
  if (m && MONTHS[m[2].toLowerCase()]) return validYMD(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  return "";
}

// Map the NEW rank to the Dan tab it enters.
export function danForRank(rank: string): number {
  const r = rank.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (/^[1-4]$/.test(r)) return +r;
  if (/\bdouble black stripe\b|\bdbs\b/.test(r)) return 1;
  const dan = /\b([1-3])(st|nd|rd)? dan\b/.exec(r) || /\b(first|second|third) dan\b/.exec(r);
  const lvl = /\b(?:level|lvl|lv|l)\s*(\d{1,2})\b/.exec(r);
  if (!dan || !lvl) return 0;
  const d = ({ first: 1, second: 2, third: 3 } as Record<string, number>)[dan[1]] ?? +dan[1];
  const l = +lvl[1];
  if (d === 1 && l === 6) return 2;
  if (d === 2 && l === 9) return 3;
  if (d === 3 && l === 12) return 4;
  return 0;
}

function chicagoToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
}

Deno.serve(async (req) => {
  if (req.method !== "POST" && req.method !== "GET") return json({ ok: false, error: "not_allowed" }, 405);
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  if (!token) return json({ ok: false, error: "unauthorized" }, 401);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data: secretRow, error: secretErr } = await db
    .from("bbprep_ingest_secrets").select("token_hash").eq("name", "spark_webhook").maybeSingle();
  if (secretErr || !secretRow?.token_hash) return json({ ok: false, error: "unauthorized" }, 401);
  if (!safeEqual(await sha256hex(token), secretRow.token_hash)) return json({ ok: false, error: "unauthorized" }, 401);

  let payload: Record<string, string>;
  try { payload = await parsePayload(req); } catch { return json({ ok: false, error: "bad_payload" }, 400); }

  const first = pick(payload, ["firstname", "first_name", "FIRST-NAME"]);
  const last = pick(payload, ["lastname", "last_name", "LAST-NAME"]);
  const full = pick(payload, ["name", "student_name", "studentname", "fullname"]);
  const studentName = ([first, last].filter(Boolean).join(" ") || full).replace(/\s+/g, " ").trim();
  const rank = pick(payload, ["rank", "new_rank", "newrank", "belt", "RANK", "CURRENT-RANK", "currentrank"]);
  const birthRaw = pick(payload, ["birthdate", "birth_date", "birthday", "dob", "dateofbirth", "BIRTH-DATE", "BIRTHDATE"]);
  const testRaw = pick(payload, ["testdate", "test_date", "tested_on", "testedon", "date", "rankdate", "rank_date", "TEST-DATE", "RANK-DATE"]);
  const contactId = pick(payload, ["contactID", "contact_id", "CONTACT-ID"]);
  const locationId = pick(payload, ["locationID", "location_id", "LOCATION-ID"]);
  let school = pick(payload, ["school"]);
  school = /inverness/i.test(school) ? "Inverness" : /hoover/i.test(school) ? "Hoover" : "";
  if (!school && locationId) {
    const { data: map } = await db.from("bbprep_spark_locations").select("school").eq("location_id", locationId).maybeSingle();
    school = map?.school ?? "";
  }
  const dan = danForRank(rank);
  const birthdate = birthRaw ? parseDate(birthRaw) : "";
  const enteredOn = (testRaw && parseDate(testRaw)) || chicagoToday();
  const safe = { studentName, rank, birthRaw, testRaw, contactId, locationId, school };

  const problem = !studentName ? "missing_name" : !school ? "unknown_school" : !dan ? "unknown_rank" : "";
  if (problem) {
    await db.from("bbprep_ingest_pending").insert({ reason: problem, payload: { ...payload, ...safe } });
    return json({ ok: false, error: problem, stored: "pending" }, 422);
  }

  const { data: row, error: insErr } = await db.from("bbprep_students").insert({
    school, dan, student_name: studentName, birthdate: birthdate || null, entered_on: enteredOn,
    stage: "initial", source: "spark", spark_rank: rank, spark_contact_id: contactId,
  }).select("id").single();
  if (insErr || !row?.id) {
    await db.from("bbprep_ingest_pending").insert({ reason: "insert_failed", payload: { ...payload, ...safe, message: insErr?.message ?? "no id" } });
    return json({ ok: false, error: "insert_failed" }, 500);
  }
  const bits = [`Entered from Spark: ${rank}`, birthRaw && !birthdate ? `birthdate "${birthRaw}" not understood` : ""].filter(Boolean);
  await db.from("bbprep_notes").insert({
    student_id: row.id, school, kind: "system", created_by_name: "Spark", body: bits.join(" · ") + ".",
  });
  return json({ ok: true, student_id: row.id, school, dan, created: true });
});
