// Put this file at site/api/waitlist.ts. Vercel serves it at /api/waitlist. No Astro adapter is needed.
// It takes { "email": "..." } from the form on the page and hands it to the email service (Buttondown),
// which sends the confirmation email. The API key stays on the server.
//
// Needs one environment variable in Vercel: BUTTONDOWN_API_KEY
// Never log the address or the request body.

const ENDPOINT = "https://api.buttondown.com/v1/subscribers";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const reply = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const key = process.env.BUTTONDOWN_API_KEY;
  if (!key) {
    console.error("waitlist: BUTTONDOWN_API_KEY is not set");
    return reply(503, { ok: false, error: "unavailable" });
  }

  let data: { email?: unknown; website?: unknown } | null;
  try {
    data = await request.json();
  } catch {
    return reply(400, { ok: false, error: "invalid" });
  }

  // "website" is a hidden field that people never see. If it is filled in, a bot did it: say yes and do nothing.
  if (data?.website) return reply(200, { ok: true });

  const email = typeof data?.email === "string" ? data.email.trim() : "";
  if (email.length > 254 || !EMAIL.test(email)) return reply(400, { ok: false, error: "invalid" });

  // Buttondown asks for the visitor's own IP address, otherwise its spam filter only sees our server.
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();

  try {
    const answer = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
      // No "type" here: without it a new address stays unconfirmed until the person clicks the link in the email.
      body: JSON.stringify({ email_address: email, ...(ip ? { ip_address: ip } : {}) }),
      signal: AbortSignal.timeout(8000),
    });
    if (answer.ok) return reply(200, { ok: true });

    const problem = (await answer.json().catch(() => null)) as { code?: string } | null;
    const code = problem?.code ?? "";
    // Already on the list: give the same answer as for a new address, so the form never reveals who signed up.
    if (code === "email_already_exists" || code === "subscriber_already_exists") return reply(200, { ok: true });
    if (code === "email_invalid") return reply(400, { ok: false, error: "invalid" });

    console.error("waitlist: email service answered", answer.status, code);
    return reply(502, { ok: false, error: "failed" });
  } catch (error) {
    console.error("waitlist: email service not reached", error instanceof Error ? error.name : "unknown");
    return reply(502, { ok: false, error: "failed" });
  }
}
