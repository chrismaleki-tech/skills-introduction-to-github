# Erota Google Ads search campaign

A Google Search campaign for Erota Sales Intelligence (<https://www.erota.io>), ready to import
into a Google Ads account with Google Ads Editor.

**Nothing is live.** These files have not been loaded into any Google Ads account, and both
campaigns import as Paused, so importing spends nothing until someone enables them.

## Confirm these before enabling

These are starting values, not decisions. Each is one cell in `campaigns.csv` or `locations.csv`.

| Setting | Value in the files | Why it needs your eye |
| --- | --- | --- |
| Daily budget | $10 non-brand, $2 brand | The account limit is $10 a day. Brand stays paused, so enabling it later adds $2. |
| Max CPC limit | $2.00 non-brand, $1.00 brand | A $6 cap would let one click spend most of the $10 day. $2 leaves room for several clicks. These are not Keyword Planner prices. |
| Location | United States, people located there | Chosen because pricing is in USD. |
| Language | English | |

## What is in the campaign

| Campaign | Ad group | Keywords | Searcher |
| --- | --- | --- | --- |
| Erota \| Search \| Non-Brand \| US | AI Sales Role Play | 12 | Looking for an AI role-play or sales practice tool |
| | Cold Call Practice | 8 | A rep who wants to rehearse cold calls |
| | Objection Handling Practice | 6 | A rep or manager working on objections |
| | Sales Coaching Software | 9 | A manager or enablement lead buying for a team |
| Erota \| Search \| Brand \| US | Erota Brand | 5 | Already knows the name |

- Every keyword is phrase match (the one `erota io` keyword is exact). Broad match is left out
  until there is conversion data to steer it.
- Each ad group has one responsive search ad with 12 to 15 headlines and 3 to 4 descriptions.
  Every claim in the copy (14-day trial, no credit card, 30 minutes of AI Role Play, up to 5
  seats, from $55 per seat a month) is on the live landing page. If pricing or trial terms
  change in `salescoach/src/lib/plans.ts`, change the ads too.
- 84 negative keywords on the non-brand campaign keep out job seekers, course and template
  hunters, AI dialer and lead-generation shoppers, and companion-chat "AI roleplay" searches.
- The brand campaign does not bid on the bare word "erota". It sits close to adult search
  terms; the brand keywords all carry a second word.
- Six sitelinks (to the sections of the landing page), eight callouts, and one structured
  snippet listing the eight call types are attached to both campaigns.
- Search Network only. No Search Partners, no Display.

## What has to happen before it can be measured

1. **The site reports nothing to Google.** www.erota.io loads no Google tag, so Google Ads
   would see clicks and no sign-ups. Until a conversion action exists, the campaigns use
   Maximize clicks with a CPC limit. Adding the tag means a change to the site, the cookie
   notice, and the privacy policy, which today describe one optional first-party cookie. Once
   sign-ups are recorded as conversions, switch the bid strategy to Maximize conversions.
2. **The site's own sign-up attribution only covers visitors who accept the cookie notice.**
   Each ad group tags its clicks (`utm_source=google`, `utm_medium=cpc`, `utm_campaign`,
   `utm_content` = ad group, `utm_term` = keyword), and these show up against the sign-up in
   `/admin/signups`. A visitor who declines or ignores the notice signs up with no source, so
   that view will undercount.
3. **Ads must land on the home page.** `/sign-up` and `/start` do not record the UTM
   parameters, so every ad and sitelink points at `https://www.erota.io/` or a section of it.
   `build_import.py` rejects any other landing path.

## Importing

1. In Google Ads Editor: Account > Import > From file, and choose `google-ads-editor-import.csv`.
2. Editor shows every proposed change before anything is saved. Review, then Post.
3. In Google Ads, check budget, bids, and location, then enable the campaigns.

The import was not run through Google Ads Editor while building this, because there was no
account to import into. Column names follow Google's
[CSV column reference](https://support.google.com/google-ads/editor/answer/57747). If Editor
does not recognise a row in the combined file, the per-entity CSVs here can be imported one
at a time, in the order listed in `build_import.py`.

## Changing the campaign

Edit the per-entity CSVs (`campaigns.csv`, `keywords.csv`, `ads.csv`, and so on), then run:

```bash
python marketing/google-ads/erota/build_import.py
```

It checks Google's limits (30-character headlines, 90-character descriptions, 15-character
paths, 25-character sitelink and callout text), that no negative keyword blocks one of the
keywords, that every ad group has keywords, an ad, and UTM tagging, and that every campaign is
Paused. Then it rewrites `google-ads-editor-import.csv`. `tests/test_google_ads_campaign.py`
runs the same checks in CI.
