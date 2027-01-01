// ReadMark owns only the delimited section. The text on either side is user content.
const INVALID = "无法确认批注文件的格式或来源，未写入";
const BEGIN = "\n%% readmark:begin:1 ";
const END = "\n%% readmark:end %%";
const CHECK = "\n%% readmark:anchor ";
const COMMENT = "\n\n> [!note] 我的想法\n";
const jsonLine = (data) => JSON.stringify(data).replaceAll("%", "\\u0025");
// Some embedded WebViews only expose getRandomValues.
function newBlockId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
function freshHeader(path, fields = defaultFields()) {
  invariant(!/[\r\n]/.test(path), INVALID);
  const stem = path.slice(0, -3);
  return [
    ...frontmatter(path, fields),
    "# " + stem.split("/").pop(),
    "",
    "原文 · [[" + path + "]]",
    "",
    "## 整篇思考",
    "",
    "",
    "## 原文批注",
    "",
  ].join("\n");
}
function quoteLines(value) {
  return value
    .split("\n")
    .map(
      (s) => "> " + s.replaceAll("&", "&amp;").replaceAll("%%", "&#37;&#37;"),
    )
    .join("\n");
}
function readQuote(value, legacy = false) {
  return value
    .split("\n")
    .map((s) => {
      invariant(s.startsWith("> ") || s === ">", INVALID);
      const raw = s.slice(2).replaceAll("&#37;&#37;", "%%");
      return legacy ? raw : raw.replaceAll("&amp;", "&");
    })
    .join("\n");
}
function validate(entries) {
  const ids = new Set();
  for (const r of entries) {
    invariant(
      /^ann-[a-z0-9-]+$/i.test(r.id) &&
        !ids.has(r.id) &&
        COLORS.includes(r.color),
      INVALID,
    );
    invariant(
      /^comment-[a-z0-9-]+$/i.test(r.commentBlockId) &&
        !ids.has(r.commentBlockId),
      INVALID,
    );
    invariant(
      typeof r.quote === "string" &&
        r.quote.trim() &&
        typeof r.comment === "string",
      INVALID,
    );
    invariant(
      Number.isSafeInteger(r.anchor?.textStart) &&
        r.anchor.textStart >= 0 &&
        typeof r.anchor.prefix === "string" &&
        typeof r.anchor.suffix === "string",
      INVALID,
    );
    ids.add(r.id);
    ids.add(r.commentBlockId);
  }
  return entries;
}
function renderRecord(r) {
  const { quote, comment, ...position } = r;
  return [
    quoteLines(quote),
    "",
    "^" + r.id,
    "",
    "> [!note] 我的想法",
    quoteLines(comment),
    "",
    "^" + r.commentBlockId,
    CHECK + jsonLine(position) + " %%",
  ].join("\n");
}
function parseRecord(part) {
  const marker = part.lastIndexOf(CHECK);
  invariant(marker > 0 && part.endsWith(" %%"), INVALID);
  const record = JSON.parse(part.slice(marker + CHECK.length, -3));
  const body = part.slice(0, marker);
  const sep = "\n\n^" + record.id + COMMENT,
    tail = "\n\n^" + record.commentBlockId + "\n";
  const offset = body.indexOf(sep);
  invariant(offset > 0 && body.endsWith(tail), INVALID);
  return {
    ...record,
    quote: readQuote(body.slice(0, offset)),
    comment: readQuote(body.slice(offset + sep.length, -tail.length)),
  };
}
// Import only the trial's own bridge-v1 sidecars, never unrelated Markdown.
// Preserve the original file byte-for-byte until an actual annotation changes.
function importTrial(text, path) {
  const trailer = text.match(
    /\n%% bridge-v1\nannotation_schema: 2\nannotation_document_id: doc-[\w-]+\nannotation_source: (.+)\nannotation_source_type: markdown\n%%\s*$/,
  );
  invariant(trailer && JSON.parse(trailer[1]) === "[[" + path + "]]", INVALID);
  const heading = "\n## 原文批注\n",
    i = text.indexOf(heading),
    start = text.indexOf("\n%% marglow:system:start %%");
  invariant(i >= 0 && start > i, INVALID);
  const prefix = text.slice(0, i + heading.length);
  let visible = text.slice(prefix.length, start).trim();
  const raw = text.slice(start, trailer.index).trim().split("\n");
  invariant(raw.pop() === "%% marglow:system:end %%", INVALID);
  const meta = new Map();
  for (let k = 1; k < raw.length; k++) {
    if (!raw[k].trim()) continue;
    invariant(
      raw[k] === "%%" &&
        raw[k + 1]?.startsWith("marglow:record ") &&
        raw[k + 3] === "%%",
      INVALID,
    );
    const r = JSON.parse(raw[k + 2]);
    invariant(
      !meta.has(r.id) && raw[k + 1] === "marglow:record " + r.id,
      INVALID,
    );
    meta.set(r.id, r);
    k += 3;
  }
  const entries = [];
  while (visible) {
    const match = visible.match(
      /\n\n\^(ann-[\w-]+)\n\n> \[!note\] (?:我的想法|My comment)\n/,
    );
    const r = match && meta.get(match[1]);
    invariant(r, INVALID);
    const commentStart = match.index + match[0].length;
    const label = "\n^" + r.commentBlockId;
    const offset = visible.indexOf(label, commentStart);
    invariant(offset >= commentStart, INVALID);
    const comment = visible.slice(commentStart, offset).trimEnd();
    entries.push({
      id: r.id,
      commentBlockId: r.commentBlockId,
      anchor: r.anchor,
      color: r.color,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      quote: readQuote(visible.slice(0, match.index), true),
      comment: comment ? readQuote(comment, true) : "",
    });
    meta.delete(r.id);
    visible = visible.slice(offset + label.length).trim();
  }
  invariant(!meta.size, INVALID);
  return { prefix, entries: validate(entries), suffix: "\n" };
}
function decodeNote(md, path) {
  if (md === null) return { prefix: null, entries: [], suffix: "\n" };
  const text = md.replace(/\r\n/g, "\n"),
    head = BEGIN + jsonLine(path) + " %%\n";
  const i = text.indexOf(head),
    j = text.indexOf(END);
  if (i < 0) return importTrial(text, path);
  invariant(
    i === text.lastIndexOf(BEGIN) && j > i && j === text.lastIndexOf(END),
    INVALID,
  );
  const body = text.slice(i + head.length, j);
  const entries = body ? body.split("\n\n---\n\n").map(parseRecord) : [];
  return {
    prefix: text.slice(0, i),
    entries: validate(entries),
    suffix: text.slice(j + END.length),
  };
}
class Book {
  constructor(path, raw, md = null, fields = defaultFields) {
    this.fields = fields;
    this.path = path;
    this.raw = raw;
    this.prev = md;
    const { prefix, suffix, entries } = decodeNote(md, path);
    this.prefix = prefix;
    this.suffix = suffix;
    this.items = entries;
    this.persisted = entries;
  }
  get file() {
    return this.path.slice(0, -3) + "-批注.md";
  }
  get md() {
    if (this.prev !== null && this.items === this.persisted) return this.prev;
    const body = validate(this.items).map(renderRecord).join("\n\n---\n\n");
    const text =
      (this.prefix ?? freshHeader(this.path, this.fields())) +
      BEGIN +
      jsonLine(this.path) +
      " %%\n" +
      body +
      END +
      this.suffix;
    return this.prev?.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text;
  }
  setComment(id, color, comment) {
    this.items = this.items.map((r) =>
      r.id === id
        ? { ...r, color, comment, updatedAt: new Date().toISOString() }
        : r,
    );
  }
  remove(id) {
    this.items = this.items.filter((r) => r.id !== id);
  }
  mark(at, color, comment) {
    const p = project(this.raw),
      now = new Date().toISOString();
    const old = this.items.find((r) => {
      const pos = locate(p, r);
      return pos && pos[0] === at[0] && pos[1] === at[1];
    });
    const identity = old ?? {
      id: "ann-" + newBlockId(),
      commentBlockId: "comment-" + newBlockId(),
      createdAt: now,
    };
    const item = {
      ...identity,
      quote: p.text.slice(...at),
      anchor: anchor(p, ...at),
      color,
      comment: comment ?? old?.comment ?? "",
      updatedAt: now,
    };
    this.items = old
      ? this.items.map((r) => (r === old ? item : r))
      : [...this.items, item];
    return item.id;
  }
  transact(next, changes) {
    if (this.raw === next) return;
    const previous = this.raw;
    this.raw = next;
    if (!this.items.length) return;
    let before, after;
    try {
      before = project(previous);
      after = project(next);
    } catch {
      return;
    }
    this.items = this.items.map((r) =>
      r.anchor.lost ? r : move(r, before, after, changes),
    );
  }
  marks() {
    if (!this.items.length) return [];
    const p = project(this.raw);
    return this.items.map((r) => ({ r, at: locate(p, r) }));
  }
  async save(io) {
    if (!this.items.length && this.prev === null) return;
    const pending = this.items,
      md = this.md;
    if (md === this.prev) return;
    await io(this.file, this.prev, md);
    if (this.prev === null) this.prefix = md.slice(0, md.indexOf(BEGIN));
    this.prev = md;
    this.persisted = pending;
  }
}
