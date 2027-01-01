# Customer context imports

## Provisioned warehouse feeds

Assign each alias to the authorized workspace through the existing deployment-side source registry (`CUSTOMER_CONTEXT_SOURCES`). The warehouse pull accepts only the case-sensitive alias `config.feed` and an optional `config.pageSize` (1–100). The request cannot supply SQL, an endpoint, or connection credentials.

The server secret `EROTA_WAREHOUSE_FEEDS` is a JSON object keyed by alias:

```json
{
  "approved-warehouse": {
    "type": "postgres",
    "connectionString": "postgresql://readonly:password@database.example/customer_export"
  },
  "approved-cloud-view": {
    "type": "json",
    "endpoint": "https://exports.example/customer-view",
    "bearerToken": "token-for-this-view"
  }
}
```

PostgreSQL requires verified TLS; an optional `ca` PEM in the secret entry supports a private CA. Connection URI options are not accepted. Use a dedicated role with database `CONNECT`, schema `USAGE`, and `SELECT` on the single tenant-scoped `erota_export.customer_context_v1` view, with no grants on underlying source tables. The adapter opens an explicitly read-only transaction and issues only its fixed SELECT. The view must emit:

| Column | Type | Meaning |
| --- | --- | --- |
| `changed_at` | `timestamptz` | Non-null source change time, including tombstones |
| `source_kind` | `text` | Non-null customer context record kind |
| `source_id` | `text` | Non-null stable ID, unique within a kind at a given change time |
| `record` | `jsonb` | Normalized source record fields including `title`; `kind`, `id`, and `updatedAt` are supplied by the other columns |

Use an underlying change projection indexed for the view's `(changed_at, source_kind COLLATE "C", source_id COLLATE "C")` ordering. Source records can be projected from warehouse activity and snapshots, including authorized Gong Data Cloud data. There is no direct Gong export, S3 listing, or vendor-native warehouse connection in this adapter.

The authenticated HTTPS JSON endpoint is an alternative for an already provisioned, tenant-scoped cloud warehouse view. It takes `since`, `until`, `limit`, and optionally `cursor` and returns `{ "records": [ /* normalized source records */ ], "nextCursor": "opaque-or-omitted" }`. A feed must honor `since < updatedAt <= until`, use stable record identities, and return no more records than `limit`. Omit `nextCursor` on the last page. Apply the same window and stable ordering for every page; use a fixed, consistent projection during a run. Responses are bounded and redirects are not followed. Each record is capped at 64 KiB, and the adapter binds resumptions to the configured feed and exact window.

## CSV

Supply a UTF-8 CSV with a header row and a mapping such as `{ "kind": "DEAL", "id": "Opportunity ID", "title": "Opportunity name", "refs": [{ "system": "CRM", "kind": "ACCOUNT", "column": "Account ID" }], "fields": { "stage": "Deal stage" } }`. Time columns accept ISO dates/timestamps. Column names are case-sensitive; IDs stay strings. The parser rejects the entire import on malformed input, missing mapped headers, duplicate IDs, or invalid row metadata. Limits: 2 MiB, 5,000 data records, 100 columns, and 128 KiB per parsed CSV record. Values are not executed or coerced into numbers.

## File evidence

The job worker supplies `buffer`, `fileName`, `contentType`, and an optional media `transcript` from the already authorized, tenant-scoped upload. The importer doesn't read or store objects, URLs, or filesystem paths. With a provided transcript, it skips provider calls and does not need the media bytes. Plain transcripts have no fabricated timestamps; JSON arrays of `{text,startSec,endSec}` retain real timing.

| Format | Availability and provenance |
| --- | --- |
| PDF | Embedded text, cited by page (up to 60 pages and 15 MiB). When OCR is available, pages lacking embedded text can be submitted for OCR (up to 20 pages needing OCR); otherwise the result lists which pages had no extracted text. Encrypted PDFs aren't supported. |
| DOCX | Main-document text with paragraph references (15 MiB). Embedded images and external parts aren't extracted. |
| XLSX | Visible worksheets and non-hidden rows with sheet/row/cell references (15 MiB). Formulas and their cached results aren't imported, and external workbook links aren't followed. Numeric and date cell values are read as stored, without Excel display formatting. |
| TXT, MD, CSV | UTF-8 text (1 MiB). Use mapped CSV import for structured records. |
| PNG, JPEG, WebP | OCR is required (10 MiB). |
| MP3, WAV, FLAC, OGG, M4A, MP4, WebM, MOV | Provided transcript or configured Deepgram (`DEEPGRAM_API_KEY`); provider transcription uses the entire supplied file (50 MiB). Video evidence covers its audio track, not visual frames. MOV requires a QuickTime file-type header. |

OCR is explicitly enabled by `EROTA_FILE_OCR_MODEL` plus `OPENAI_API_KEY`; choose a vision/PDF-capable Responses model with structured output. OCR sends the supplied image or entire PDF to the configured provider, and transcription sends the supplied recording; enable these providers only for approved uploads. OCR is labeled in the citation data. The importer never generates mock or inferred transcript text. Extraction is bounded; a returned record holds up to 20,000 characters and 40 citation entries and reports whether text was truncated.
