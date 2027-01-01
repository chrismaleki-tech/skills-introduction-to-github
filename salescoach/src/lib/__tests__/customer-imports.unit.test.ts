import assert from "node:assert/strict";
import test from "node:test";
import { deriveFileEvidence, fileEvidenceType, parseMappedCsv } from "../customer-context/imports";
import { createWarehousePull } from "../customer-context/imports/warehouse";

function crc32(data: Buffer) {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (~crc) >>> 0;
}

// Minimal valid binary fixtures. ZIP members use stored mode with real central
// directory offsets and CRCs; PDF objects have real cross-reference offsets.
function makeZip(parts: Record<string, string>): Buffer {
  const local: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(parts)) {
    const name = Buffer.from(path);
    const data = Buffer.from(content);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    header.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    local.push(header, name, data);
    directory.push(central, name);
    offset += header.length + name.length + data.length;
  }
  const entries = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(entries.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, entries, end]);
}

function makePdf(): Buffer {
  const pageText = "BT /F1 14 Tf 50 700 Td (Renewal terms confirmed) Tj ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${pageText.length} >>\nstream\n${pageText}\nendstream`,
  ];
  let doc = "%PDF-1.7\n";
  const entries = objs.map((obj, i) => {
    const offset = doc.length;
    doc += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const xref = doc.length;
  doc += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${entries.join("")}` +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(doc);
}

function makeWav(): Buffer {
  const wav = Buffer.alloc(44 + 160);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(160, 40);
  return wav;
}

test("mapped CSV keeps quoted multiline cells, stable IDs and leading zeroes", () => {
  const mapping = {
    kind: "DEAL", id: "Key", title: "Name", refs: [{ system: "crm", kind: "ACCOUNT", column: "Acct" }],
    fields: { postcode: "Zip" }, text: "Note", updatedAt: "Changed", deleted: "Deleted",
  };
  const [record] = parseMappedCsv("\ufeffKey,Name,Acct,Zip,Note,Changed,Deleted\r\n" +
    "0001,\"ACME, Inc\",8,00214,\"Line 1\r\nLine \"\"2\"\"\",2026-03-01T10:00:00-05:00,false\r\n", mapping);
  assert.deepEqual(record, {
    kind: "DEAL", id: "0001", title: "ACME, Inc", refs: [{ system: "crm", kind: "ACCOUNT", id: "8" }],
    fields: { postcode: "00214" }, text: "Line 1\r\nLine \"2\"", updatedAt: "2026-03-01T15:00:00.000000Z", deleted: false,
  });
  assert.throws(() => parseMappedCsv("Key,Key\n1,a", mapping), /distinct/);
  assert.throws(() => parseMappedCsv("Id,Name\n1,a\n1,b", { kind: "ACCOUNT", id: "Id", title: "Name" }), /Duplicate/);
  assert.throws(() => parseMappedCsv("Id,Name,Date\n1,a,2026-02-31", {
    kind: "ACCOUNT", id: "Id", title: "Name", updatedAt: "Date",
  }), /occurrence|update date/);
  assert.throws(() => parseMappedCsv("Id,Name\n1,\"bad", { kind: "ACCOUNT", id: "Id", title: "Name" }), /malformed/);
});

test("PDF evidence retains real page positions and only requests OCR for missing text", async () => {
  const buffer = makePdf();
  const local = await deriveFileEvidence({ buffer, fileName: "renewal.pdf", contentType: "application/pdf" }, { ocr: null });
  assert.match(local.text, /\[Page 1\]\nRenewal terms confirmed/);
  assert.deepEqual(local.fields?.pagesWithoutText, [2]);
  const mixed = await deriveFileEvidence({ buffer, fileName: "renewal.pdf", contentType: "application/pdf" }, {
    ocr: async ({ pages, bytes, contentType }) => {
      assert.deepEqual(pages, [2]);
      assert.equal(contentType, "application/pdf");
      assert.equal(bytes, buffer);
      return [{ page: 2, text: "Scanned agreement" }];
    },
  });
  assert.match(mixed.text, /\[Page 2\]\nScanned agreement/);
  assert.deepEqual(mixed.fields?.locations, [
    { page: 1, engine: "pdf-text", citation: "Page 1" },
    { page: 2, engine: "ocr", citation: "Page 2" },
  ]);
});

test("DOCX reads text and paragraph provenance; Office input can't use DOCTYPE", async () => {
  const contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const word = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const document = `<w:document ${word}><w:body>` +
    "<w:p><w:r><w:t>ACME &amp; Partners</w:t></w:r></w:p><w:p><w:r><w:t>July end</w:t></w:r></w:p></w:body></w:document>";
  const input = {
    fileName: "notes.docx", contentType,
    buffer: makeZip({ "[Content_Types].xml": "<Types/>", "word/document.xml": document }),
  };
  const record = await deriveFileEvidence(input);
  assert.match(record.text, /\[Paragraphs 1–2\]\nACME & Partners\nJuly end/);
  await assert.rejects(deriveFileEvidence({ ...input, buffer: makeZip({
    "[Content_Types].xml": "<Types/>", "word/document.xml": `<!DOCTYPE document [<!ENTITY x "no">]>${document}`,
  }) }), /Cannot read Office evidence/);
});

test("XLSX preserves sheet and row, never evaluates formulas or follows external relationships", async () => {
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const buffer = makeZip({
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": `<workbook ${main} xmlns:r="${rel}"><sheets><sheet name="Pipeline" sheetId="1" r:id="r1"/>` +
      '<sheet name="Private" sheetId="2" state="hidden" r:id="r2"/><sheet name="External" sheetId="3" r:id="r3"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="r2" Type="${rel}/worksheet" Target="worksheets/sheet2.xml"/>` +
      `<Relationship Id="r3" Type="${rel}/worksheet" TargetMode="External" Target="https://example.test/x"/>\n</Relationships>`,
    "xl/sharedStrings.xml": `<sst ${main}><si><t>ACME</t></si></sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${main}><sheetData><row r="7"><c r="A7" t="s"><v>0</v></c>` +
      '<c r="B7" t="inlineStr"><is><t>Negotiation</t></is></c><c r="C7"><f>2+2</f><v>4</v></c></row>' +
      '<row r="8" hidden="1"><c r="A8"><v>123456</v></c></row></sheetData></worksheet>',
  });
  const evidence = await deriveFileEvidence({
    buffer, fileName: "pipeline.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  assert.match(evidence.text, /\[Pipeline, rows 7\]\nRow 7: A7: ACME\tB7: Negotiation/);
  assert.doesNotMatch(evidence.text, /C7|123456|External/);
});

test("actual image and audio containers use mocked providers; provided transcripts skip provider calls", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=", "base64");
  const image = await deriveFileEvidence({ buffer: png, fileName: "photo.png", contentType: "image/png" }, {
    ocr: async ({ bytes, pages }) => {
      assert.equal(bytes, png);
      assert.deepEqual(pages, [1]);
      return [{ page: 1, text: "Net price" }];
    },
  });
  assert.match(image.text, /Net price/);
  const audio = { buffer: makeWav(), fileName: "call.wav", contentType: "audio/wav" };
  const speech = await deriveFileEvidence(audio, {
    transcribe: async ({ contentType, bytes }) => {
      assert.equal(contentType, "audio/wav");
      assert.equal(bytes, audio.buffer);
      return [{ startSec: 1.5, endSec: 2, text: "Signed" }, { startSec: 12, endSec: 16, text: "June" }];
    },
  });
  assert.match(speech.text, /\[1.5s–2s\]\nSigned\n\n\[12s–16s\]\nJune/);
  const provided = await deriveFileEvidence({ ...audio, buffer: Buffer.alloc(0), transcript: "Genuine transcript" }, {
    transcribe: async () => assert.fail("transcriber should not be called"),
  });
  assert.equal(provided.text, "Genuine transcript");
  assert.deepEqual(provided.fields?.locations, [{ engine: "provided" }]);
  await assert.rejects(deriveFileEvidence(audio, { transcribe: null }), { code: "unavailable" });
  await assert.rejects(deriveFileEvidence({ ...audio, buffer: png }), { code: "invalid" });
  assert.throws(() => fileEvidenceType("presentation.svg", "image/svg+xml"), { code: "unsupported" });
});

test("configured providers use fixed HTTPS APIs, actual bytes, and never expose provider errors", async (t) => {
  const vars = {
    DEEPGRAM_API_KEY: "local-fixture",
    OPENAI_API_KEY: "local-fixture",
    EROTA_FILE_OCR_MODEL: "fixture-vision-capable-model",
  };
  for (const [key, value] of Object.entries(vars)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
  const audio = { buffer: makeWav(), fileName: "call.wav", contentType: "audio/wav" };
  const speech = await deriveFileEvidence(audio, {
    fetch: async (target, options) => {
      assert.equal(new URL(String(target)).origin, "https://api.deepgram.com");
      assert.equal(options?.redirect, "error");
      assert.equal(new Headers(options?.headers).get("authorization"), "Token local-fixture");
      assert.deepEqual(Buffer.from(options?.body as Uint8Array), audio.buffer);
      return Response.json({ results: { utterances: [{ start: 2, end: 4, transcript: "Confirmed." }] } });
    },
  });
  assert.match(speech.text, /\[2s–4s\]\nConfirmed\./);
  const pdf = { buffer: makePdf(), fileName: "contract.pdf", contentType: "application/pdf" };
  const ocr = await deriveFileEvidence(pdf, {
    fetch: async (target, options) => {
      assert.equal(String(target), "https://api.openai.com/v1/responses");
      assert.equal(options?.redirect, "error");
      const request = JSON.parse(String(options?.body));
      assert.equal(request.store, false);
      assert.equal(request.input[0].content[0].text, "Return pages: 2.");
      assert.equal(request.input[0].content[1].file_data, `data:application/pdf;base64,${pdf.buffer.toString("base64")}`);
      return Response.json({ status: "completed", output: [{ type: "message", content: [{
        type: "output_text", text: JSON.stringify({ pages: [{ page: 2, text: "Scanned revision." }] }),
      }] }] });
    },
  });
  assert.match(ocr.text, /\[Page 2\]\nScanned revision\./);
  await assert.rejects(deriveFileEvidence(audio, { fetch: async () => new Response("do not expose", { status: 429 }) }),
    { code: "provider", retryable: true, message: "File evidence provider request failed (429)." });
});

test("long evidence flags truncation before the records storage limit", async () => {
  const input = { fileName: "call.mp4", contentType: "video/mp4", buffer: Buffer.alloc(0),
    transcript: JSON.stringify([{ text: "x".repeat(22_000), startSec: 1, endSec: 90 }]) };
  const record = await deriveFileEvidence(input, { transcribe: null });
  assert.equal(record.fields?.truncated, true);
  assert.ok(record.text.length <= 20_000);
  assert.equal(record.text.match(/\[1s–90s\]/g)?.length, 3);
});

const window = {
  config: { feed: "approved", pageSize: 1 }, credentials: {},
  since: "2026-04-01", until: "2026-04-03",
};

test("PostgreSQL uses a fixed read-only view, parameterized keyset and full timestamp precision", async () => {
  const queries: { sql: string; args?: unknown[] }[] = [];
  let page = 0;
  const query = createWarehousePull({
    feed: () => ({ type: "postgres", connectionString: "postgres://readonly:pw@db.example/projection" }),
    connect: (config) => {
      assert.deepEqual(config.ssl, { rejectUnauthorized: true, ca: undefined });
      assert.equal(config.database, "projection");
      return {
        connect: async () => {},
        end: async () => {},
        query: async (sql, args) => {
          queries.push({ sql, args });
          if (!args) return { rows: [] };
          const row = { source_kind: "DEAL", source_id: "id'1", changed: "2026-04-02T00:00:00.123400Z",
            payload: { title: "Contract renewal" } };
          const second = { ...row, changed: "2026-04-02T00:00:00.123401Z" };
          return { rows: page++ ? [second] : [row, second] };
        },
      };
    },
  });
  const first = await query({ ...window, config: { ...window.config, query: "not read", connectionString: "not read" } });
  assert.equal(first.records[0].updatedAt, "2026-04-02T00:00:00.123400Z");
  assert.ok(first.nextCursor);
  const second = await query({ ...window, cursor: first.nextCursor });
  assert.equal(second.records[0].updatedAt, "2026-04-02T00:00:00.123401Z");
  assert.equal(second.nextCursor, undefined);
  assert.deepEqual(queries.map(({ sql }) => sql.trim().split(/\s+/)[0]), ["BEGIN", "SELECT", "COMMIT", "BEGIN", "SELECT", "COMMIT"]);
  assert.equal(queries[0].sql, "BEGIN READ ONLY");
  assert.match(queries[1].sql, /FROM erota_export.customer_context_v1/);
  assert.ok(!queries[4].sql.includes("id'1"));
  assert.deepEqual(queries[4].args?.slice(2), ["2026-04-02T00:00:00.123400Z", "DEAL", "id'1", 2]);
  await assert.rejects(query({ ...window, cursor: first.nextCursor, until: "2026-04-04" }), /Invalid warehouse cursor/);
});

test("JSON view honors only provisioned endpoint, rejects non-advancing cursors and never follows redirects", async () => {
  const query = createWarehousePull({
    feed: () => ({ type: "json", endpoint: "https://warehouse.example/approved?view=sample", bearerToken: "test-token" }),
  });
  const fetcher: typeof fetch = async (target, options) => {
    const url = new URL(String(target));
    assert.equal(url.origin + url.pathname, "https://warehouse.example/approved");
    assert.equal(url.searchParams.get("view"), "sample");
    assert.equal(url.searchParams.get("limit"), "1");
    assert.equal(options?.redirect, "error");
    assert.equal(new Headers(options?.headers).get("authorization"), "Bearer test-token");
    return Response.json({
      records: [{ kind: "EVIDENCE", title: "Win note", id: "w", updatedAt: "2026-04-02", text: "Exported note" }],
      nextCursor: "view-page-2",
    });
  };
  const first = await query({ ...window, fetch: fetcher, config: { ...window.config, endpoint: "https://not-approved.invalid" } });
  assert.equal(first.records[0].visibility, "SELLER");
  await assert.rejects(query({ ...window, fetch: fetcher, cursor: first.nextCursor }), /non-advancing/);
});
