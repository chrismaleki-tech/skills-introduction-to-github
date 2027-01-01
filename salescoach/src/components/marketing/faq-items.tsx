import Link from "next/link";
import type { FaqItem } from "@/components/marketing/faq";
import { TRIAL_ALLOWANCE } from "@/lib/plans";

const TRIAL_DAYS = TRIAL_ALLOWANCE.days;
const TRIAL_SEAT_LIMIT = TRIAL_ALLOWANCE.seats;
const TRIAL_ROLEPLAY_MIN = TRIAL_ALLOWANCE.roleplayMinutes;
const TRIAL_CALL_REVIEW_HOURS = TRIAL_ALLOWANCE.callReviewMinutes / 60;

export const MARKETING_FAQ: FaqItem[] = [
  {
    q: "Is this a spoken conversation?",
    a: (
      <>
        Yes. You talk through your browser microphone and the prospect answers out loud in real time. You can
        interrupt them and they stop; brief pauses mid-sentence won&apos;t cut you off. A typed role-play is
        available if you&apos;re somewhere you can&apos;t speak.
      </>
    ),
  },
  {
    q: "Can I customize the prospect and scenario?",
    a: (
      <>
        Yes. Start from one of eight ready-made calls, or build your own: what you sell, the prospect&apos;s
        industry, role, and company size, the call type, your objective, difficulty (beginner, intermediate,
        advanced), their attitude (friendly, neutral, skeptical, busy), and the main objection. Every field in
        the briefing is editable, including the prospect&apos;s voice. Scenarios can be saved, reused, and
        duplicated.
      </>
    ),
  },
  {
    q: "Can I create a scenario from a business website?",
    a: (
      <>
        Yes. Paste a prospect&apos;s public website. Erota reads the public page, summarizes what the business
        does and who it serves, and drafts a fictional contact with plausible needs and objections for the
        call type you choose. Facts stated on the site are listed separately from assumptions made for the
        simulation, and we never name real employees. If a site can&apos;t be read, you can describe the business
        instead.
      </>
    ),
  },
  {
    q: "What feedback will I receive?",
    a: (
      <>
        A score for each skill on the rubric for that call type, an overall score, quote-backed strengths and
        improvements, and a summary that takes the scenario&apos;s objective and difficulty into account. An
        uploaded call with no call type uses the team&apos;s active rubric, which can be MEDDIC, SPIN Selling,
        Challenger, Discovery Call Fundamentals, or a custom rubric. Feedback arrives after you end the call;
        the prospect stays in character during it.
      </>
    ),
  },
  {
    q: "Are sessions recorded or transcribed?",
    a: (
      <>
        AI Role Play sessions are spoken conversations that are transcribed live so you and your manager can read the conversation afterwards;
        Erota stores that transcript and the score, not the audio of the role-play. Calls you upload for
        review are stored as audio and transcribed; audio is deleted after 90 days by default and records after
        365 days, or sooner if you delete them. Details are in our{" "}
        <Link href="/privacy" className="font-semibold text-brand hover:underline">
          privacy policy
        </Link>
        .
      </>
    ),
  },
  {
    q: "What is included in the trial?",
    a: (
      <>
        A {TRIAL_DAYS}-day free trial with {TRIAL_ROLEPLAY_MIN} minutes of AI Role Play (spoken conversations with an AI prospect) and{" "}
        {TRIAL_CALL_REVIEW_HOURS} hours of call review, plus scoring, scenarios, and dashboards, for up to {TRIAL_SEAT_LIMIT} seats. Usage is shared
        across your workspace for the full trial, so inviting teammates does not add minutes. No credit card. When
        an allowance runs out or the trial ends, that activity pauses until you pick a plan; your data stays.
      </>
    ),
  },
  {
    q: "Can teams use their own sales playbook?",
    a: (
      <>
        Yes. Choose a methodology preset or define your own scoring dimensions, and fill in your company
        profile — products, buyer personas, common objections, competitors, and approved talk tracks. Prospects
        and grading are grounded in that profile, so practice reinforces how your team actually sells.
      </>
    ),
  },
];
