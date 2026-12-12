import Stripe from "stripe";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { isCheckoutPlan, planForPriceId, priceIdForPlan } from "@/lib/plans";
import { syncSubscriptionToHubSpot } from "@/lib/hubspot";
import { captureError } from "@/lib/monitoring";

export const dynamic = "force-dynamic";

function id(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

function appStatus(status: Stripe.Subscription.Status) {
  if (status === "active") return "active";
  if (status === "trialing") return "trialing";
  if (status === "past_due") return "past_due";
  if (status === "unpaid" || status === "incomplete" || status === "incomplete_expired") return "unpaid";
  return "canceled";
}

function dateFromSeconds(value: number | null | undefined) {
  return value ? new Date(value * 1000) : null;
}

async function billingPerson(orgId: string, customerId: string | null) {
  if (customerId) {
    try {
      const customer = await getStripe().customers.retrieve(customerId);
      if (!customer.deleted && customer.email) {
        const email = customer.email.trim().toLowerCase();
        const user = await db.user.findUnique({ where: { email }, select: { name: true } });
        return { email, name: user?.name?.trim() || "" };
      }
    } catch {
      // The org admin below is enough to update HubSpot.
    }
  }
  const admin = await db.user.findFirst({
    where: { orgId, removedAt: null, role: { in: ["ADMIN", "MANAGER", "TRAINER"] } },
    orderBy: { createdAt: "asc" },
    select: { email: true, name: true },
  });
  if (!admin?.email) return null;
  return { email: admin.email, name: admin.name };
}

export async function POST(req: Request) {
  const signingSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!signingSecret || !process.env.STRIPE_SECRET_KEY) {
    return NextResponse.json({ error: "Stripe webhook is not configured." }, { status: 503 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing Stripe signature." }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(await req.text(), signature, signingSecret);
  } catch {
    return NextResponse.json({ error: "Invalid Stripe signature." }, { status: 400 });
  }

  try {
    const duplicate = await db.billingEvent.findUnique({ where: { stripeEventId: event.id } });
    if (duplicate) return NextResponse.json({ received: true, duplicate: true });

    let orgId: string | null = null;

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      orgId = session.metadata?.orgId || session.client_reference_id || null;
      if (orgId) {
        const metadataPlan = session.metadata?.plan || "";
        const planKey = isCheckoutPlan(metadataPlan) ? metadataPlan : "pro";
        const seats = Math.max(1, Number(session.metadata?.seats) || 1);
        await db.org.update({
          where: { id: orgId },
          data: {
            stripeCustomerId: id(session.customer),
            stripeSubscriptionId: id(session.subscription),
            stripePriceId: priceIdForPlan(planKey),
            planKey,
            stripeSeatCount: seats,
          },
        });
      }
    }

    if (
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      const subscription = event.data.object as Stripe.Subscription;
      const customerId = id(subscription.customer);
      orgId = subscription.metadata.orgId || null;
      if (!orgId && customerId) {
        orgId =
          (
            await db.org.findUnique({
              where: { stripeCustomerId: customerId },
              select: { id: true },
            })
          )?.id ?? null;
      }

      if (orgId) {
        const subscriptionItem = subscription.items.data[0];
        const periodStart = subscriptionItem?.current_period_start;
        const periodEnd = subscriptionItem?.current_period_end;
        const priceId = subscriptionItem?.price.id;
        const status = appStatus(subscription.status);
        await db.org.update({
          where: { id: orgId },
          data: {
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscription.id,
            stripePriceId: priceId ?? undefined,
            stripeSeatCount: Math.max(1, subscriptionItem?.quantity ?? 1),
            planKey: planForPriceId(priceId),
            planStatus: status,
            trialEndsAt: dateFromSeconds(subscription.trial_end),
            subscriptionStartsAt: dateFromSeconds(periodStart),
            subscriptionEndsAt: dateFromSeconds(periodEnd),
            cancelAtPeriodEnd: subscription.cancel_at_period_end,
          },
        });

        if (status === "active" || status === "trialing") {
          await db.signupEvent.updateMany({
            where: { orgId, status: { not: "converted" } },
            data: { status: "converted", convertedAt: new Date() },
          });
        }

        if (status === "active") {
          try {
            const person = await billingPerson(orgId, customerId);
            if (person) await syncSubscriptionToHubSpot(person);
          } catch (error) {
            await captureError(error, { scope: "hubspot-subscription", orgId });
          }
        }
      }
    }

    await db.billingEvent.create({
      data: {
        stripeEventId: event.id,
        type: event.type,
        orgId,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ received: true, duplicate: true });
    }
    await captureError(error, {
      operation: "stripe_webhook",
      eventId: event.id,
      eventType: event.type,
    });
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
