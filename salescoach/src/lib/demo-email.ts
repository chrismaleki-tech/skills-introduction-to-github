// A homepage demo request emails the person a link to book a time. The link
// is a Google Calendar booking page. Resend sends the note. With either value
// unset, the form still succeeds and no email is attempted.

const RESEND_EMAILS = "https://api.resend.com/emails";
const DEFAULT_FROM = "Erota <hello@notifications.erota.io>";
const DEFAULT_REPLY_TO = "johnny.davis@erota.io";

type FetchLike = typeof fetch;

export function demoBookingUrl(value = process.env.DEMO_BOOKING_URL): string | null {
  const raw = value?.trim().replace(/^['"]+|['"]+$/g, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function demoEmailStatus(): "ready" | "missing-url" | "bad-url" | "missing-key" {
  const raw = process.env.DEMO_BOOKING_URL?.trim();
  if (!raw) return "missing-url";
  if (!demoBookingUrl()) return "bad-url";
  if (!process.env.RESEND_API_KEY?.trim()) return "missing-key";
  return "ready";
}

export function demoRequestMessage(name: string, bookingUrl: string): { subject: string; text: string } {
  const first = name.trim().split(/\s+/).filter(Boolean)[0] || "there";
  return {
    subject: "Pick a time for your Erota demo",
    text: [
      `Hi ${first},`,
      "",
      "Thanks for requesting a demo. Pick a time on the calendar:",
      bookingUrl,
      "",
      "Once you book, it shows on the calendar and you get a confirmation.",
      "",
      "Johnny Davis",
      "Erota",
    ].join("\n"),
  };
}

export async function sendDemoRequestEmail(
  person: { name: string; email: string },
  fetchImpl: FetchLike = fetch,
): Promise<{ status: "skipped" } | { status: "sent"; bookingUrl: string }> {
  const bookingUrl = demoBookingUrl();
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!bookingUrl || !apiKey) return { status: "skipped" };

  const message = demoRequestMessage(person.name, bookingUrl);
  const response = await fetchImpl(RESEND_EMAILS, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.DEMO_FROM_EMAIL?.trim() || DEFAULT_FROM,
      to: [person.email],
      reply_to: process.env.DEMO_REPLY_TO?.trim() || DEFAULT_REPLY_TO,
      subject: message.subject,
      text: message.text,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Resend ${response.status}: ${detail.slice(0, 300)}`);
  }
  return { status: "sent", bookingUrl };
}
