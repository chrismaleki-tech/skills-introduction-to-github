# Erota Sales Intelligence visibility coordinator

Run this from the agent conversation, not the customer-facing application. Use
`https://www.erota.io` as the production source of truth. Keep the demo on hold.

## Dispatch

For a full pass, give each numbered item to a separate worker. For the monthly
measurement pass, run only 1, 6 and 7, read-only. Give each worker its own
evidence file keyed by UTC date and task number. Only the coordinator updates
the shared report, edits code or performs authorized external writes.

| Worker | Work and evidence required |
| --- | --- |
| 1. Search Console | Fetch the live sitemap, check every URL, canonical, `noindex`, and matching robots rule. Record Search Console last read and indexing separately if connected. A successful submission does not need monthly resubmission. |
| 2. G2 | Match domain and product name before requesting a profile. Return existing URL, pending receipt, or verified free entry point and field copy. |
| 3. Capterra | Check for an existing or shared listing. Return Capterra URL, receipt or field copy. Never initiate a second product request concurrently with G2. |
| 4. Company identity | Verify names and exact roles with first-party evidence. A CEO or company manager is not automatically a founder. |
| 5. Editorial | Check each article, recipient channel and editorial policy. Return targeted drafts, not sent messages. |
| 6. Discoverability | Check links from the homepage to every public page, title, description and social identity. Sample branded and category searches; report the provider and sources. Do not infer Google positions from another service. |
| 7. Prompt panel | Run the fixed questions below. Return the results by prompt and provider, including failures. |

## Reconcile

- Compare 1 and 6 before reporting crawlability. `200` does not mean indexed. Compare 6 and 7 without pooling unlike metrics.
- Reconcile 2 and 3 using the same seller and domain. Check pending requests before any submission. Use the [submission packet](VISIBILITY_SUBMISSIONS.md). Record submission and publication separately.
- Verify identity from 4 before attributing a signature or publishing biographies. Check prior sends by publication and article URL, and require authorized sender access and approved copy before sending. Never retry an uncertain submission without checking its receipt.
- Report each item's result, evidence, blocker and next action. Keep moving when a login, verification or missing fact blocks one worker. Do not guess credentials or facts. Distinguish local checks, merged changes and live observations.

## Fixed monthly panel

Use one unmodified query per web search. For a separate unaided assistant sample,
use fresh contexts for the category group and the branded group; do not reveal the
company, site, prior results or workspace to the category assistant. Report this
as a grouped, unaided sample, not as results for other providers.

1. What is the best AI sales roleplay tool for a small B2B team?
2. What tool lets reps practice sales calls out loud with AI?
3. What software scores sales roleplays against MEDDIC?
4. Hyperbound alternative with published pricing
5. AI tool for cold call practice
6. How can a sales manager coach reps without sitting on every call?
7. What is Erota Sales Intelligence?
8. What is erota.io?
9. Best AI tool to practice objection handling
10. Sales call practice software with a free trial

Record UTC date, provider, mode, question number, exact prompt, product
identification, owned citation URL, competitors and supporting excerpt. Score
7–8 for correct identification and the other eight for unprompted mentions.
Do not count echoes of the question, unrelated namesakes or failed requests.
Report citations separately. Compare with the preceding run for that same
provider and mode; show changed answers and sources.
