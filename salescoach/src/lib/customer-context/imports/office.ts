import { posix } from "node:path";
import { SaxesParser } from "saxes";
import { fromBuffer, type Entry, type ZipFile } from "yauzl";

const MAX_ZIP_ENTRIES = 2_000;
const MAX_XML_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_XML_BYTES = 12 * 1024 * 1024;
const MAX_SHEETS = 20;
const MAX_SHEET_ROWS = 5_000;
const MAX_CELLS = 25_000;
const MAX_SHARED_STRINGS = 25_000;
const MAX_TEXT = 300_000;
const MAIN_SPREADSHEET = "spreadsheetml";
const MAIN_WORD = "wordprocessingml";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_REL = "officeDocument";

export type OfficePart = { text: string; sheet?: string; row?: number; paragraph?: number };
type Tags = { name: string; uri: string; attr: (name: string, ns?: string) => string | undefined };

function xml(source: string, open: (tag: Tags) => void, close: (tag: Tags) => void, text: (value: string) => void) {
  const parser = new SaxesParser({ xmlns: true });
  const tag = (value: Parameters<Parameters<typeof parser.on<"opentag">>[1]>[0]): Tags => ({
    name: value.local,
    uri: value.uri,
    attr: (name, ns) => Object.values(value.attributes).find((a) =>
      a.local === name && (ns ? a.uri.includes(`/${ns}/`) : !a.uri))?.value,
  });
  parser.on("doctype", () => { throw new Error("DOCTYPE is not allowed in Office evidence."); });
  parser.on("opentag", (value) => open(tag(value)));
  parser.on("closetag", (value) => close(tag(value)));
  parser.on("text", text);
  parser.on("cdata", text);
  parser.write(source).close();
}

function isMain(uri: string, scope: string) {
  return uri === `http://schemas.openxmlformats.org/${scope}/2006/main` ||
    uri === `http://purl.oclc.org/ooxml/${scope}/main`;
}

async function openPackage(bytes: Uint8Array): Promise<{ zip: ZipFile; entries: Map<string, Entry> }> {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const zip = await new Promise<ZipFile>((resolve, reject) => {
    fromBuffer(buffer, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, value) => {
      if (error || !value) reject(new Error("Invalid Office ZIP container."));
      else resolve(value);
    });
  });
  try {
    if (zip.entryCount > MAX_ZIP_ENTRIES) throw new Error("Office package exceeds its ZIP entry limit.");
    const entries = await new Promise<Map<string, Entry>>((resolve, reject) => {
      const entries = new Map<string, Entry>();
      zip.on("error", () => reject(new Error("Invalid Office ZIP container.")));
      zip.on("entry", (entry: Entry) => {
        if (entries.has(entry.fileName)) {
          reject(new Error("Office package contains duplicate ZIP entries."));
        } else {
          entries.set(entry.fileName, entry);
          zip.readEntry();
        }
      });
      zip.once("end", () => resolve(entries));
      zip.readEntry();
    });
    if (!entries.has("[Content_Types].xml")) throw new Error("Invalid Office package.");
    return { zip, entries };
  } catch (error) {
    zip.close();
    throw error;
  }
}

function docx(read: (path: string) => Promise<string>): Promise<OfficePart[]> {
  return read("word/document.xml").then((source) => {
    const parts: OfficePart[] = [];
    let active = false;
    let paragraph = 0;
    let capturing = false;
    let partsLength = 0;
    let pending = "";
    xml(source, ({ name, uri }) => {
      if (isMain(uri, MAIN_WORD)) {
        if (name === "p") {
          paragraph++;
          active = true;
          pending = "";
        }
        if (active && name === "t") capturing = true;
        if (active && name === "tab") pending += "\t";
        if (active && (name === "br" || name === "cr")) pending += "\n";
      }
    }, ({ name, uri }) => {
      if (!isMain(uri, MAIN_WORD)) return;
      if (name === "t") capturing = false;
      if (name === "p") {
        active = false;
        const text = pending.trim();
        if (text) {
          partsLength += text.length;
          if (partsLength > MAX_TEXT || parts.length >= MAX_SHEET_ROWS) throw new Error("DOCX exceeds its text limit.");
          parts.push({ paragraph, text });
        }
      }
    }, (value) => { if (capturing) pending += value; });
    return parts;
  });
}

async function xlsx(read: (path: string, optional?: boolean) => Promise<string>): Promise<OfficePart[]> {
  const sheets: { name: string; relation: string }[] = [];
  const relationships = new Map<string, string>();
  const strings: string[] = [];
  const parts: OfficePart[] = [];
  xml(await read("xl/workbook.xml"), ({ name, attr, uri }) => {
    if (name !== "sheet" || !isMain(uri, MAIN_SPREADSHEET)) return;
    const sheet = attr("name");
    const id = attr("id", OFFICE_REL);
    if (!sheet?.trim() || sheet.length > 31 || /[\u0000-\u001f[\]\\/*?:]/.test(sheet) ||
        !id || sheets.some(({ name, relation }) => name === sheet || relation === id)) {
      throw new Error("Invalid spreadsheet worksheet mapping.");
    }
    if (sheets.length >= MAX_SHEETS) throw new Error("XLSX exceeds 20 sheets.");
    if (["hidden", "veryHidden"].includes(attr("state") ?? "")) return;
    sheets.push({ name: sheet, relation: id });
  }, () => {}, () => {});

  xml(await read("xl/_rels/workbook.xml.rels"), ({ name, attr, uri }) => {
    if (name !== "Relationship" || uri !== RELS || attr("TargetMode") === "External") return;
    const id = attr("Id");
    const target = attr("Target");
    if (!id || !target || !attr("Type")?.endsWith("/worksheet")) return;
    const part = target.startsWith("/") ? target.slice(1) : posix.join("xl", target);
    if (/^xl\/worksheets\/[a-z0-9._-]+\.xml$/i.test(part)) relationships.set(id, part);
  }, () => {}, () => {});

  const shared = await read("xl/sharedStrings.xml", true);
  if (shared) {
    let pending: string | undefined;
    let capturing = false;
    let phonetic = false;
    xml(shared, ({ name, uri }) => {
      if (!isMain(uri, MAIN_SPREADSHEET)) return;
      if (name === "rPh") phonetic = true;
      if (name === "si") pending = "";
      if (name === "t" && pending !== undefined && !phonetic) capturing = true;
    }, ({ name, uri }) => {
      if (!isMain(uri, MAIN_SPREADSHEET)) return;
      if (name === "rPh") phonetic = false;
      if (name === "t") capturing = false;
      if (name === "si" && pending !== undefined) {
        if (strings.length >= MAX_SHARED_STRINGS) throw new Error("XLSX exceeds its shared string limit.");
        strings.push(pending);
        pending = undefined;
      }
    }, (value) => { if (capturing && pending !== undefined) pending += value; });
  }

  let totalCells = 0;
  let totalText = 0;
  for (const sheet of sheets) {
    const path = relationships.get(sheet.relation);
    if (!path) continue; // Do not chase external references or non-worksheet parts.
    let row = 0;
    let rows = 0;
    let hidden = false;
    let type = "";
    let ref = "";
    let pending = "";
    let formula = false;
    let capturing = false;
    let values: string[] = [];
    xml(await read(path), ({ name, uri, attr }) => {
      if (!isMain(uri, MAIN_SPREADSHEET)) return;
      if (name === "row") {
        const nextRow = Number(attr("r") ?? row + 1);
        if (!Number.isSafeInteger(nextRow) || nextRow <= row || nextRow > 1_048_576 || ++rows > MAX_SHEET_ROWS) {
          throw new Error("XLSX exceeds its row limit or contains an invalid row.");
        }
        row = nextRow;
        hidden = ["1", "true"].includes(attr("hidden") ?? "");
        values = [];
      }
      if (name === "c") {
        if (++totalCells > MAX_CELLS) throw new Error("XLSX exceeds its cell limit.");
        ref = attr("r") ?? "";
        type = attr("t") ?? "";
        pending = "";
        formula = false;
      }
      if (name === "f") formula = true;
      if (name === "v" || (name === "t" && type === "inlineStr")) capturing = true;
    }, ({ name, uri }) => {
      if (!isMain(uri, MAIN_SPREADSHEET)) return;
      if (name === "v" || name === "t") capturing = false;
      if (name === "c" && !hidden && !formula && type !== "e") {
        let value = pending;
        if (type === "s") {
          if (!/^\d+$/.test(pending) || strings[Number(pending)] === undefined) {
            throw new Error("Invalid XLSX shared string reference.");
          }
          value = strings[Number(pending)];
        } else if (type === "b") value = pending === "1" ? "TRUE" : "FALSE";
        if (value.trim()) {
          if (ref && !/^[A-Z]{1,3}\d{1,7}$/.test(ref)) throw new Error("Invalid XLSX cell reference.");
          totalText += value.length + ref.length + 3;
          if (totalText > MAX_TEXT) throw new Error("XLSX exceeds its text limit.");
          values.push(ref ? `${ref}: ${value}` : value);
        }
      }
      if (name === "row" && values.length) parts.push({ sheet: sheet.name, row, text: values.join("\t") });
    }, (value) => { if (capturing && !hidden) pending += value; });
  }
  return parts;
}

export async function readOfficeEvidence(format: "docx" | "xlsx", bytes: Uint8Array): Promise<OfficePart[]> {
  const { zip, entries } = await openPackage(bytes);
  try {
    let total = 0;
    const read = async (path: string, optional = false) => {
      const entry = entries.get(path);
      if (!entry && optional) return "";
      if (!entry) throw new Error("Office package is missing a required document part.");
      if (entry.isEncrypted() || entry.uncompressedSize > MAX_XML_BYTES ||
          total + entry.uncompressedSize > MAX_TOTAL_XML_BYTES) throw new Error("Office document part is encrypted or too large.");
      total += entry.uncompressedSize;
      const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) reject(new Error("Cannot read Office document part."));
          else resolve(stream);
        });
      });
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let size = 0;
      let xml = "";
      for await (const chunk of stream) {
        if (!Buffer.isBuffer(chunk)) throw new Error("Invalid Office document stream.");
        const buffer = chunk;
        size += buffer.byteLength;
        if (size > entry.uncompressedSize || size > MAX_XML_BYTES) throw new Error("Office document part exceeds its size limit.");
        xml += decoder.decode(buffer, { stream: true });
      }
      return xml + decoder.decode();
    };
    return await (format === "docx" ? docx(read) : xlsx(read));
  } catch {
    throw new Error("Cannot read Office evidence; the document is malformed, encrypted, or exceeds extraction limits.");
  } finally {
    zip.close();
  }
}
