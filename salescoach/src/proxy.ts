import { NextResponse } from "next/server";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

const clerkEnabled = Boolean(
  process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
);

const isPublic = createRouteMatcher([
  "/",
  "/pricing",
  "/faq",
  "/about",
  "/security",
  "/privacy",
  "/terms",
  "/ai-sales-roleplay",
  "/meddic-roleplay",
  "/call-review",
  "/for-sales-teams",
  "/for-reps",
  "/compare/hyperbound",
  "/compare/second-nature",
  "/compare/yoodli",
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/start",
  "/join(.*)",
  "/api/leads",
  "/api/health",
  "/api/cron(.*)",
  "/api/trial-email/unsubscribe",
  "/api/ingest(.*)",
  "/api/vapi(.*)",
  "/api/webhooks(.*)",
]);

const clerk = clerkMiddleware(async (auth, req) => {
  if (!isPublic(req)) {
    await auth.protect();
  }
});

export default clerkEnabled
  ? clerk
  : function proxy() {
      return NextResponse.next();
    };

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
