# Erota Customer Context

Customer Context is a read-only preparation workspace for a client's accounts, contacts, and opportunities. It is separate from Erota's own HubSpot marketing integration and from real-call grading.

## Enable an approved workspace

1. Apply [`prisma/sql/2026-12-20-customer-context-production.sql`](prisma/sql/2026-12-20-customer-context-production.sql) to production database `neondb` before deploying the app. Do not run `prisma db push` against production, and do not apply a preview against production.
2. Set `CUSTOMER_CONTEXT_WORKSPACES` to a comma-separated list of Erota workspace IDs (or slugs). Without the flag the customer UI and API are unavailable. Start with one pilot workspace; removing the flag suspends access.
3. If using a live source, provision a server-side `CUSTOMER_CONTEXT_SOURCES` entry bound to that workspace ID. Use the source's read-only authorization; no live credentials are entered in the browser. Example shape (values are placeholders, not actual credentials):

   ```json
   {
     "pilot-salesforce": {
       "orgId": "erota-workspace-id",
       "provider": "SALESFORCE",
       "namespace": "primary",
       "config": { "baseUrl": "https://tenant.my.salesforce.com" },
       "credentials": { "accessToken": "<read-only-access-token>" }
     },
     "pilot-gong": {
       "orgId": "erota-workspace-id",
       "provider": "GONG",
       "namespace": "primary",
       "config": { "workspaceId": "<approved-Gong-workspace-id>", "includeMedia": false },
       "credentials": { "accessToken": "<Gong-access-token>" }
     }
   }
   ```

4. In **Customers → Sources**, add the sources by provisioned key and choose which Erota members may use their data. Access to an Erota workspace or manager role alone does not grant access to evidence. Keep the approved source identity namespace the same on CRM and Gong connections that should link. Assign a different namespace to distinct portals. Set up a separate connection for different approved audiences. Only connect Gong workspaces and credentials whose access matches the intended audience; Gong API access can be broader than each rep's Gong UI access.
5. Sync and resolve records without exact account/deal/contact links under **Review matches**. A customer rehearsal is private to the rep who created the briefing; it never becomes a shared scenario. This release does not write back to provider systems, provision OAuth apps, or require edits to the existing platform HubSpot integration.

## Data coverage

| Source | Supported use |
|---|---|
| Salesforce | Current accounts, contacts, and opportunities including deals with no calls. Opportunity History when the source has enabled it. |
| HubSpot | Companies, contacts, and deals via a customer-scoped token. Use `config.portalId` to create CRM source links. |
| Dynamics 365 | Accounts, contacts, and opportunities via the tenant's HTTPS `config.baseUrl`. Historical or custom data can be supplied through a mapped warehouse view. |
| Gong | [Calls API](https://help.gong.io/apidocs/calls) metadata, call-linked CRM fields, participants, topics, permitted recordings and split speaker-attributed transcript evidence. Ask the client's Gong admin for access to the approved workspace and extensive/transcript scopes. Media URLs require separately approved media scope and `includeMedia: true`; they are not stored. |
| Gong Data Cloud / warehouse | Project approved [Data Cloud tables](https://help.gong.io/docs/database-design) into the [tenant-scoped read-only view contract](src/lib/customer-context/imports/README.md) for email/meeting activity, likelihood scores, forecast data, tracker/call analytics, or other data the client exports. A PostgreSQL view or scoped HTTPS export can serve a warehouse of origin such as Snowflake, BigQuery, or Databricks. Gong Data Cloud is not directly queried by Erota. |
| Deal Boards and other files | Map [Gong Deal Board CSV](https://help.gong.io/docs/analyze-export-deal-data) or other exports to customer records. This can supply warnings and playbook fields without assuming that every Gong UI field is available via API. A CSV is a snapshot, not an automated pipeline feed. Import account rows first, then contacts and deals if they're not already connected; map the same CRM system and ID columns on every import. |
| Documents and recordings | Upload PDF, DOCX, XLSX, text, images, audio, or video to a deal or account. The linked evidence includes document pages, worksheet/row references, or timestamps when available. Transcription uses an existing transcript where available or configured Deepgram. Image and PDF OCR require an approved `EROTA_FILE_OCR_MODEL` and OpenAI access. Visual video evidence additionally requires configured FFmpeg/ffprobe on the processing host. Review source files rather than inferring a buyer’s personality or copying their voice. |

Managed connections do not accept arbitrary API origins, SQL, or database credentials from the browser. Rotate or refresh access tokens through the client's approved secret provisioning process. For CSV mappings and extraction limits see the [import reference](src/lib/customer-context/imports/README.md). The web importer accepts up to 500 CSV rows or 512 KB per import. Files up to 4 MB can be sent inline; larger supported files up to 24 MB require private S3/R2 and a browser CORS policy allowing the Erota origin to `PUT` with `Content-Type`. Individual file format limits can be lower.

When you select a file under **Import mapped CSV**, Erota reads the headers and suggests matching columns. Choose the record type if Erota cannot infer it, then review the mappings before clicking **Import CSV**. Ambiguous or unfamiliar columns stay unmapped. Map dates and source links manually if needed; dates must be ISO and links must be HTTP(S). For opportunity rows, check that **Account ID** points to the same IDs used in the account import.

## Sync lifecycle and access

- The authenticated cron route `GET /api/cron/customer-context` uses the existing `CRON_SECRET`; the Vercel schedule runs it daily. Manual **Sync** persists a job before processing, and the same route can be scheduled more often on a compatible hosting plan. Cursors and leases allow jobs to resume. CRM inventory starts with a full backfill; interactions start with a bounded 30-day window. Source timestamps, statuses, and import availability are shown in the workspace.
- CRM fields are the preferred current deal record. Historical snapshots, seller notes, forecasts, and risk scores are preparation context only. Only attributed, selected-buyer evidence for the selected deal goes into the simulated buyer. Private Gong calls are not imported, and rolling checks revisit known Gong calls; records that have not been verified recently stop contributing to new or existing briefings. Use explicit source tombstones, remove, or revoke when source data or access changes. CSV feeds need explicit removals because replacing a file does not imply deletion of missing rows.
- Revoke a connection to remove access immediately. Removing a source record or audience invalidates the dependent briefings and clears their related practice messages and grades. Retention cleans up expired evidence and temporary file objects. Enable an object lifecycle policy as a backstop for the private `customer-assets` object prefixes. The integration does not retain reusable raw Gong recordings.
- Voice playback never receives the private briefing. Erota generates the grounded dialogue through its authorized server route and uses the existing synthetic voice to render it; text uses the same buyer context. Scoring uses the practice exchange and objective, never the source transcript as the scored call.

## Verify before enabling a client

Run `npm run test:unit`, `npm run test:db` against a disposable PostgreSQL database, and `npm run build`. Validate at least one Gong scope failure and revoke flow, two opportunities with a shared account, a CRM deal with no calls, and a recording with unknown speaker attribution. In an authorized staging workspace with configured providers, rehearse the same opportunity by voice and text and confirm the buyer never sees seller-only forecast or notes. Compare timestamps, contacts, and deal stages with approved records in the source.
