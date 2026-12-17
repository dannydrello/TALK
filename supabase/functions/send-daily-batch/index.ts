// TALK blog emails: sends one day's batch through Brevo.
//
// Called by:
//   • the hourly pg_cron job  → { "mode": "scheduled" } with header x-cron-secret
//                               (only sends during the send_hour, Africa/Lagos time)
//   • the admin page          → { "mode": "run" } right after a campaign is queued
//                               { "mode": "test", "post_id": "..." } "Send test email to me"
//
// Secrets (Supabase → Edge Functions → Secrets):
//   BREVO_API_KEY   required
//   CRON_SECRET     required (same value as in the cron job)
//   SENDER_EMAIL    default stories@talk-wide.com
//   SENDER_NAME     default TALK
//   SITE_URL        default https://web.talk-wide.com
//   COMPANY_NAME    default TALK Wide Technologies Ltd.
//   COMPANY_ADDRESS default 103A Thinkers Corner, Enugu, Nigeria
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.

import { createClient } from "jsr:@supabase/supabase-js@2";

const env = (k: string, d = "") => Deno.env.get(k) ?? d;
const SUPABASE_URL = env("SUPABASE_URL");
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const BREVO_API_KEY = env("BREVO_API_KEY");
const CRON_SECRET = env("CRON_SECRET");
const SENDER_EMAIL = env("SENDER_EMAIL", "stories@talk-wide.com");
const SENDER_NAME = env("SENDER_NAME", "TALK");
const SITE_URL = env("SITE_URL", "https://web.talk-wide.com").replace(/\/+$/, "");
const COMPANY_NAME = env("COMPANY_NAME", "TALK Wide Technologies Ltd.");
const COMPANY_ADDRESS = env("COMPANY_ADDRESS", "103A Thinkers Corner, Enugu, Nigeria");

const CHUNK = 10;          // emails sent in parallel
const CHUNK_PAUSE_MS = 700; // pause between chunks (keeps well under Brevo's rate limits)
const TIME_BUDGET_MS = 110_000;

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function lagosHour(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Africa/Lagos" }).format(new Date()));
}

function esc(s: string): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

type Post = { id: string; slug: string; title: string; excerpt: string; cover_image_url: string | null; cover_alt: string; status: string };

function emailHtml(post: Post, unsubscribeUrl: string, name?: string | null): string {
  const url = `${SITE_URL}/blog/${post.slug}`;
  const hi = name ? `Hi ${esc(name.split(" ")[0])},` : "Hi,";
  const cover = post.cover_image_url
    ? `<tr><td style="padding:0 0 24px"><a href="${url}"><img src="${esc(post.cover_image_url)}" alt="${esc(post.cover_alt || post.title)}" width="536" style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:16px"></a></td></tr>`
    : "";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(post.title)}</title></head>
<body style="margin:0;padding:0;background:#FFF8F1;font-family:Inter,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#121212">
<div style="display:none;max-height:0;overflow:hidden">${esc(post.excerpt)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFF8F1"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;border-radius:24px;border:1px solid #ECECEC">
<tr><td style="padding:32px 32px 8px"><a href="${SITE_URL}/"><img src="${SITE_URL}/TALKtext.png" alt="TALK" width="96" style="display:block;width:96px;height:auto;border:0"></a></td></tr>
<tr><td style="padding:16px 32px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${cover}
<tr><td style="font-size:15px;line-height:1.6;color:#4A4A4A;padding:0 0 8px">${hi} there's a new post on the TALK blog.</td></tr>
<tr><td style="font-size:28px;line-height:1.2;font-weight:800;color:#121212;padding:0 0 12px">${esc(post.title)}</td></tr>
<tr><td style="font-size:17px;line-height:1.6;color:#4A4A4A;padding:0 0 28px">${esc(post.excerpt)}</td></tr>
<tr><td style="padding:0 0 36px"><a href="${url}" style="display:inline-block;background:#F48116;color:#121212;font-size:16px;font-weight:700;text-decoration:none;padding:14px 28px;border-radius:999px">Read the post</a></td></tr>
</table></td></tr>
<tr><td style="padding:24px 32px 32px;border-top:1px solid #ECECEC;font-size:13px;line-height:1.6;color:#6B6B6B">
${esc(COMPANY_NAME)}<br>${esc(COMPANY_ADDRESS)}<br><br>
You're getting this because you have a TALK account. <a href="${esc(unsubscribeUrl)}" style="color:#B35A0A">Unsubscribe</a> from blog emails.
</td></tr>
</table></td></tr></table></body></html>`;
}

function emailText(post: Post, unsubscribeUrl: string): string {
  return `${post.title}\n\n${post.excerpt}\n\nRead the post: ${SITE_URL}/blog/${post.slug}\n\n--\n${COMPANY_NAME}, ${COMPANY_ADDRESS}\nUnsubscribe: ${unsubscribeUrl}`;
}

async function sendOne(post: Post, to: { email: string; name?: string | null }, token: string | null): Promise<{ ok: boolean; error?: string }> {
  const pageUrl = token ? `${SITE_URL}/unsubscribe?token=${token}` : `${SITE_URL}/unsubscribe`;
  const oneClick = token ? `${SUPABASE_URL}/functions/v1/unsubscribe?token=${token}` : "";
  const headers: Record<string, string> = {};
  if (oneClick) {
    headers["List-Unsubscribe"] = `<${oneClick}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        sender: { name: SENDER_NAME, email: SENDER_EMAIL },
        to: [to.name ? { email: to.email, name: to.name } : { email: to.email }],
        subject: post.title,
        htmlContent: emailHtml(post, pageUrl, to.name),
        textContent: emailText(post, pageUrl),
        headers,
        tags: ["blog"],
      }),
    });
    if (res.ok) return { ok: true };
    return { ok: false, error: `Brevo ${res.status}: ${(await res.text()).slice(0, 300)}` };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 300) };
  }
}

async function isAdminRequest(req: Request): Promise<{ ok: boolean; email?: string }> {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return { ok: false };
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) return { ok: false };
  const { data: row } = await db.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  return { ok: !!row, email: data.user.email ?? undefined };
}

async function remainingToday(): Promise<{ limit: number; left: number; sendHour: number }> {
  const { data: s, error } = await db.from("email_settings").select("daily_limit, send_hour").eq("id", 1).single();
  if (error) throw error;
  const { data: sent, error: e2 } = await db.rpc("email_sent_today");
  if (e2) throw e2;
  return { limit: s.daily_limit, left: Math.max(0, s.daily_limit - (sent as number)), sendHour: s.send_hour };
}

async function runBatch(): Promise<Record<string, unknown>> {
  const started = Date.now();
  const runStarted = new Date().toISOString();
  let { left } = await remainingToday();
  const report: Record<string, unknown>[] = [];
  let sentTotal = 0;

  while (left > 0 && Date.now() - started < TIME_BUDGET_MS) {
    const { data: campaign } = await db.from("email_campaigns")
      .select("id, post_id, status, first_batch_done")
      .in("status", ["queued", "sending"])
      .order("created_at", { ascending: true })
      .limit(1).maybeSingle();
    if (!campaign) break;

    const { data: post } = await db.from("posts")
      .select("id, slug, title, excerpt, cover_image_url, cover_alt, status")
      .eq("id", campaign.post_id).maybeSingle();
    if (!post || post.status !== "published") {
      await db.from("email_campaigns").update({ status: "paused" }).eq("id", campaign.id);
      report.push({ campaign: campaign.id, note: "post is not published, campaign paused" });
      continue;
    }
    if (campaign.status === "queued") await db.from("email_campaigns").update({ status: "sending" }).eq("id", campaign.id);

    const { data: batch, error } = await db.rpc("email_next_batch", {
      p_campaign_id: campaign.id, p_limit: left, p_run_started: runStarted,
    });
    if (error) throw error;
    const people = (batch ?? []) as { subscriber_id: number; email: string; name: string | null; unsubscribe_token: string }[];

    if (people.length === 0) {
      const { data: rem } = await db.rpc("email_record", { p_campaign_id: campaign.id, p_results: [] });
      report.push({ campaign: campaign.id, sent: 0, remaining: rem });
      if ((rem as number) > 0) break; // only retries left; they wait for the next run
      continue;
    }

    let ok = 0, failed = 0, attempted = 0;
    for (let i = 0; i < people.length && Date.now() - started < TIME_BUDGET_MS; i += CHUNK) {
      const chunk = people.slice(i, i + CHUNK);
      // skip anyone who unsubscribed since the batch was picked
      const { data: still } = await db.from("subscribers").select("id")
        .in("id", chunk.map((p) => p.subscriber_id)).eq("unsubscribed", false);
      const allowed = new Set((still ?? []).map((r: { id: number }) => r.id));
      const todo = chunk.filter((p) => allowed.has(p.subscriber_id));
      const results = await Promise.all(todo.map(async (p) => {
        const r = await sendOne(post as Post, { email: p.email, name: p.name }, p.unsubscribe_token);
        return { subscriber_id: p.subscriber_id, ok: r.ok, error: r.error };
      }));
      attempted += chunk.length;
      ok += results.filter((r) => r.ok).length;
      failed += results.filter((r) => !r.ok).length;
      if (results.length) await db.rpc("email_record", { p_campaign_id: campaign.id, p_results: results });
      if (i + CHUNK < people.length) await sleep(CHUNK_PAUSE_MS);
    }

    if (!campaign.first_batch_done) {
      await db.rpc("email_mark_first_batch", { p_campaign_id: campaign.id, p_count: attempted });
    }
    const { data: rem } = await db.rpc("email_record", { p_campaign_id: campaign.id, p_results: [] });
    report.push({ campaign: campaign.id, sent: ok, failed, remaining: rem });
    sentTotal += ok;
    left -= ok;
    if (ok === 0) break; // every send failed (e.g. bad API key): stop and try again next run
  }
  return { sent: sentTotal, left_today: left, campaigns: report };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: { mode?: string; post_id?: string } = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const mode = body.mode ?? "scheduled";

  const fromCron = !!CRON_SECRET && req.headers.get("x-cron-secret") === CRON_SECRET;
  const admin = fromCron ? { ok: false } : await isAdminRequest(req);
  if (!fromCron && !admin.ok) return json({ error: "Not allowed" }, 401);
  if (mode === "test" && !admin.ok) return json({ error: "Test emails are sent from the admin page" }, 400);
  if (!BREVO_API_KEY) return json({ error: "BREVO_API_KEY is not set in Supabase secrets yet" }, 500);

  try {
    if (mode === "test") {
      const { left } = await remainingToday();
      if (left < 1) return json({ error: "Today's email limit is used up. Try again tomorrow." }, 429);
      if (!admin.email) return json({ error: "Your admin account has no email address" }, 400);
      const { data: post } = await db.from("posts")
        .select("id, slug, title, excerpt, cover_image_url, cover_alt, status").eq("id", body.post_id ?? "").maybeSingle();
      if (!post) return json({ error: "Save the post first" }, 404);
      const r = await sendOne(post as Post, { email: admin.email }, null);
      if (!r.ok) return json({ error: r.error }, 502);
      await db.from("email_test_sends").insert({ post_id: post.id, to_email: admin.email });
      return json({ ok: true, to: admin.email });
    }

    if (mode === "scheduled") {
      const { sendHour } = await remainingToday();
      if (lagosHour() !== sendHour) return json({ skipped: `not send hour (${sendHour}:00 Lagos)` });
    }

    const locked = await db.rpc("email_acquire_lock", { p_seconds: 600 });
    if (!locked.data) return json({ skipped: "another batch is running" });
    try {
      const result = await runBatch();
      await db.rpc("email_release_lock", { p_note: `${mode}: sent ${result.sent}` });
      return json(result);
    } catch (e) {
      await db.rpc("email_release_lock", { p_note: `${mode}: error ${String(e).slice(0, 200)}` });
      throw e;
    }
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
