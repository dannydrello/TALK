// TALK blog emails: unsubscribe / resubscribe.
//
//   • One-click from Gmail/Apple Mail (List-Unsubscribe-Post):
//       POST /functions/v1/unsubscribe?token=...   body "List-Unsubscribe=One-Click"
//   • The website's /unsubscribe page:
//       POST /functions/v1/unsubscribe   {"token": "...", "action": "unsubscribe" | "resubscribe"}
//
// Deployed with --no-verify-jwt, because mail apps call it without a login.
// The random token is the only thing that identifies the subscriber.

import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const validToken = (t: unknown): t is string => typeof t === "string" && /^[a-f0-9]{64}$/.test(t);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const url = new URL(req.url);
  let token: unknown = url.searchParams.get("token");
  let action = "unsubscribe";

  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      const body = await req.json();
      token = body.token ?? token;
      if (body.action === "resubscribe") action = "resubscribe";
    } catch { /* ignore */ }
  }

  if (!validToken(token)) return json({ ok: false, error: "This unsubscribe link isn't valid." }, 400);

  const { data, error } = await db.rpc("email_set_unsubscribed", {
    p_token: token,
    p_unsubscribed: action === "unsubscribe",
  });
  if (error) return json({ ok: false, error: "Something went wrong. Please try again." }, 500);
  if (!data) return json({ ok: false, error: "We couldn't find this subscription." }, 404);
  return json({ ok: true, action });
});
