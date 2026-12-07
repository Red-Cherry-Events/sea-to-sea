// Contact-form gateway. The form on /contact-us/ posts here, not straight to the Rider Hub.
// 1. Vercel BotID decides whether the sender is a real browser or a bot.
// 2. Real enquiries are passed on to the Rider Hub with this project's Vercel-signed
//    identity token, which is how the Rider Hub knows the bot check happened.
import { checkBotId } from 'botid/server';

const HUB = 'https://riderhub.redcherryevents.co.za/api/public/s2s-enquiry';
const FIELDS = ['name', 'email', 'phone', 'ride', 'team_size', 'message', 'consent', '_gotcha'];
const HELP = 'Please email team@redcherryevents.co.za or call (041) 581 5335.';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readFields(request: Request): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if ((request.headers.get('content-type') ?? '').includes('application/json')) {
    const body = await request.json();
    for (const key of FIELDS) if (body && typeof body[key] === 'string') out[key] = body[key];
    return out;
  }
  const form = await request.formData();
  for (const key of FIELDS) {
    const value = form.get(key);
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

export async function POST(request: Request) {
  let isBot = false;
  try {
    isBot = (await checkBotId()).isBot;
  } catch (error) {
    // If the bot check itself is unavailable, let the enquiry through rather than lose a rider.
    console.error('enquiry: bot check unavailable', (error as Error).message);
  }
  if (isBot) {
    console.warn('enquiry: blocked as bot');
    return json({ ok: false, error: `We couldn’t send that from this browser. ${HELP}` }, 403);
  }

  let fields: Record<string, string>;
  try {
    fields = await readFields(request);
  } catch {
    return json({ ok: false, error: 'Please check the form and try again.' }, 400);
  }

  const token = request.headers.get('x-vercel-oidc-token') ?? process.env.VERCEL_OIDC_TOKEN ?? '';
  try {
    const upstream = await fetch(HUB, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://www.seatosea.co.za',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(fields),
      signal: AbortSignal.timeout(25_000),
    });
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok) console.error('enquiry: Rider Hub answered', upstream.status);
    console.log('enquiry: passed on, token accepted =', upstream.headers.get('x-s2s-site-verified') ?? 'unknown');
    return json(body ?? { ok: false }, body ? upstream.status : 502);
  } catch (error) {
    // No "error" text on purpose: the form then opens the visitor's email app as a fallback.
    console.error('enquiry: Rider Hub unreachable', (error as Error).message);
    return json({ ok: false }, 502);
  }
}
