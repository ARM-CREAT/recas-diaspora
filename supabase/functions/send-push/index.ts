// Fonction Edge « send-push » — envoie une notification à tous les abonnés (admin uniquement).
// Secrets à définir (Supabase → Edge Functions → Secrets, ou `supabase secrets set …`) :
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (ex. mailto:contact@votre-domaine.es)
// SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont fournis automatiquement par Supabase (jamais dans le site).
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

function jwtRole(token: string): string {
  try {
    const p = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return p?.app_metadata?.role ?? "";
  } catch { return ""; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "méthode non permise" }, 405);

  // 1) l'appelant doit être un administrateur authentifié (la signature du JWT est vérifiée par Supabase)
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: u, error: ue } = await admin.auth.getUser(token);
  if (ue || !u?.user || u.user.app_metadata?.role !== "admin" || jwtRole(token) !== "admin") {
    return json({ error: "réservé à l'administrateur" }, 403);
  }

  // 2) message
  let body: { title?: string; body?: string; url?: string } = {};
  try { body = await req.json(); } catch { /* vide */ }
  const title = String(body.title ?? "RECAS").slice(0, 60);
  const text = String(body.body ?? "").slice(0, 180);
  if (!text) return json({ error: "message vide" }, 400);

  webpush.setVapidDetails(
    Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@recas.app",
    Deno.env.get("VAPID_PUBLIC_KEY")!,
    Deno.env.get("VAPID_PRIVATE_KEY")!,
  );
  const payload = JSON.stringify({ title, body: text, url: String(body.url ?? "./").slice(0, 200) });

  // 3) envoi par lots, suppression des abonnements expirés
  let sent = 0, failed = 0, from = 0;
  for (;;) {
    const { data: subs, error } = await admin.from("push_subs").select("endpoint,p256dh,auth").order("created_at").range(from, from + 199);
    if (error) return json({ error: error.message }, 500);
    if (!subs?.length) break;
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400 });
        sent++;
      } catch (e) {
        failed++;
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
      }
    }));
    if (subs.length < 200) break;
    from += 200;
  }
  return json({ sent, failed });
});
