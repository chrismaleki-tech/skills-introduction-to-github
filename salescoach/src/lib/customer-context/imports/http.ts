export async function boundedJson(response: Response, maxBytes: number): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Provider returned no response body.");
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let result = "";
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(result + decoder.decode());
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("Provider response exceeds its size limit.");
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
