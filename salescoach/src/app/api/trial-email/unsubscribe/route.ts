import { recordTrialOptOut, trialUnsubscribeValid } from "@/lib/trial-email";

export const dynamic = "force-dynamic";

function page(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>${title}</title><p style="font-family:sans-serif">${body}</p>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const email = url.searchParams.get("email")?.trim().toLowerCase() ?? "";
  const token = url.searchParams.get("token") ?? "";
  if (!email || !trialUnsubscribeValid(email, token)) {
    return page("Link expired", "This unsubscribe link is not valid.", 400);
  }
  await recordTrialOptOut(email);
  return page("Unsubscribed", "You will not get more trial notes from Erota.");
}
