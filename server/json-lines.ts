import { AppError } from "./core.ts";

export const linesLimit = 10_000_000_000;
export const rowLimit = 32_000_000;
export const tooLarge = () => new AppError("JSONL and NDJSON datasets are limited to 10 GB per file.", 413);

/** Split on the newline byte before decoding. A UTF-8 sequence may cross any chunk boundary. */
export async function* jsonLines(name: string, chunks: AsyncIterable<Buffer>, maxBytes = linesLimit, maxRow = rowLimit) {
  let bytes = 0, line = 0, pending = 0;
  let partial = Buffer.alloc(0);
  const check = (size: number) => {
    if (size > maxRow) throw new AppError(`Line ${line + 1} of ${name} exceeds the 32 MB row limit.`, 413);
  };
  function parse(data: Buffer) {
    line++;
    const raw = data.toString("utf8");
    const text = line === 1 ? raw.replace(/^\uFEFF/, "") : raw;
    if (!text.trim()) return;
    let row;
    try { row = JSON.parse(text); }
    catch { throw new AppError(`Line ${line} of ${name} is not valid JSON.`); }
    return row && typeof row === "object" && !Array.isArray(row) ? row : { text: String(row) };
  }
  for await (const chunk of chunks) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw tooLarge();
    let start = 0;
    for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
      const tail = chunk.subarray(start, end);
      check(pending + tail.length);
      const row = parse(pending ? Buffer.concat([partial.subarray(0, pending), tail]) : tail);
      pending = 0;
      start = end + 1;
      if (row) yield row;
    }
    if (start < chunk.length) {
      const size = pending + chunk.length - start;
      check(size);
      if (size > partial.length) {
        const next = Buffer.allocUnsafe(Math.min(maxRow, Math.max(size, partial.length * 2, 4096)));
        partial.copy(next, 0, 0, pending);
        partial = next;
      }
      chunk.copy(partial, pending, start);
      pending = size;
    }
  }
  if (pending) {
    const row = parse(partial.subarray(0, pending));
    if (row) yield row;
  }
}
