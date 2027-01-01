// Offsets are UTF-16 code units, same as DOM ranges and CodeMirror.
const invariant = (ok, message) => {
  if (!ok) throw new Error(message);
};
function normalized(chars, refs) {
  let text = "",
    lines = "",
    points = [],
    space = null;
  for (let i = 0; i < chars.length; i++) {
    if (/\s/.test(chars[i])) {
      if (text.length && !space) space = { ref: refs[i] };
      if (space && (chars[i] === "\n" || refs[i] == null)) space.block = true;
      continue;
    }
    if (space) {
      text += " ";
      lines += space.block ? "\n" : " ";
      points.push(space.ref);
      space = null;
    }
    text += chars[i];
    lines += chars[i];
    points.push(refs[i]);
  }
  return { text, points, lines };
}
// Keep Markdown offsets stable. Exclusions apply to the selected range only.
function exclusions(raw) {
  // Start at the beginning of the note only. Stop at the first closing line, including empty YAML.
  const header =
    /^\uFEFF?---[ \t]*\r?\n(?:(?!---[ \t]*(?:\r?\n|$))[^\n]*\n)*---[ \t]*(?:\r?\n|$)/.exec(
      raw,
    );
  const start = header?.[0].length ?? 0;
  const spans = start ? [[0, start, "笔记属性"]] : [];
  const lines = raw.slice(start).split("\n");
  let pos = start,
    fence = null,
    table = false,
    closing = null;
  const skip = (a, b, kind) => {
    if (b > a) spans.push([a, b, kind]);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, ""),
      base = pos;
    pos += lines[i].length + 1;
    const end = base + line.length;
    if (fence) {
      skip(base, end, "代码块");
      if (fence.test(line)) fence = null;
      continue;
    }
    if (!closing) {
      const open = /^ {0,3}(\x60{3,}|~{3,})/.exec(line);
      if (open) {
        fence = new RegExp(
          "^ {0,3}" + open[1][0] + "{" + open[1].length + ",}\\s*$",
        );
        skip(base, end, "代码块");
        table = false;
        continue;
      }
      if (!line.includes("|")) table = false;
      else if (
        /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/.test(
          lines[i + 1] ?? "",
        ) ||
        /^\s*\|\s*:?-+:?\s*\|\s*$/.test(lines[i + 1] ?? "")
      )
        table = true;
      if (table) {
        skip(base, end, "表格");
        continue;
      }
      if (
        /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(
          line,
        )
      ) {
        skip(base, end, "分隔线");
        continue;
      }
      if (
        /^(?: {4}|\t)\S/.test(line) &&
        !/^(\s*)(?:[-*+]|\d+[.)])\s/.test(line)
      ) {
        skip(base, end, "缩进代码块");
        continue;
      }
      if (/^ *>\s*\[!/.test(line)) {
        skip(base, end, "提示框标题");
        continue;
      }
    }
    // Never interpret a delimiter inside fenced or inline code as a new block.
    const token =
      /\\.|(\x60+)[^\x60]*?\1|!\[\[[^\]]+\]\]|!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)|%%|\$\$|<!--|<\/?[A-Za-z][^>]*>/g;
    let cursor = 0;
    while (cursor < line.length) {
      if (closing) {
        const stop = line.indexOf(closing.token, cursor);
        skip(
          base + cursor,
          stop < 0 ? end : base + stop + closing.token.length,
          closing.kind,
        );
        if (stop < 0) break;
        cursor = stop + closing.token.length;
        closing = null;
        continue;
      }
      token.lastIndex = cursor;
      const m = token.exec(line);
      if (!m) break;
      cursor = token.lastIndex;
      const value = m[0];
      if (value.startsWith("\\") || m[1]) continue;
      if (value === "%%" || value === "$$" || value === "<!--") {
        closing = {
          token: value === "<!--" ? "-->" : value,
          kind: value === "$$" ? "公式" : "注释",
        };
        skip(base + m.index, base + cursor, closing.kind);
      } else
        skip(
          base + m.index,
          base + cursor,
          value.startsWith("!") ? "嵌入" : "HTML 标签",
        );
    }
  }
  return spans;
}
function checkRange(p, from, to) {
  const gap = p.excluded.find(([a, b]) => a < to && b > from);
  if (gap) throw Error("选区包含" + gap[2] + "，请只选择正文");
}
function project(raw) {
  const excluded = exclusions(raw);
  let chars = "",
    refs = [];
  const add = (v, pos) => {
    chars += v;
    for (let j = 0; j < v.length; j++) refs.push(pos + j);
  };
  const re =
    /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]|\[([^\]\n]+)\]\([^()\n]*\)|^[ \t]*(?:#{1,6}|[-+*]|\d+\.|>)[ \t]+|\*\*|~~|==|\x60|__|\\([*_~[\]\\])/gm;
  function include(start, end) {
    let prev = start;
    const part = raw.slice(start, end);
    re.lastIndex = 0;
    for (const m of part.matchAll(re)) {
      const pos = start + m.index;
      add(raw.slice(prev, pos), prev);
      if (m[1]) add(m[2] || m[1], pos + (m[2] ? 3 + m[1].length : 2));
      if (m[3]) add(m[3], pos + 1);
      if (m[4]) add(m[4], pos + 1);
      prev = pos + m[0].length;
    }
    add(raw.slice(prev, end), prev);
  }
  let prev = 0;
  for (const [a, b] of excluded) {
    if (prev < a) include(prev, a);
    add("\n", a);
    prev = b;
  }
  if (prev < raw.length) include(prev, raw.length);
  return { raw, rev: version(raw), excluded, ...normalized(chars, refs) };
}
function domIndex(root) {
  const excluded = [];
  let chars = "",
    refs = [];
  function visit(n) {
    if (n.nodeType === 3) {
      chars += n.data;
      for (let i = 0; i < n.data.length; i++) refs.push({ node: n, offset: i });
      return;
    }
    if (
      n.nodeType !== 1 ||
      n.matches(
        "script,style,svg,button,.readmark-toolbar,.metadata-container,.frontmatter,.mod-header,.mod-footer,.heading-collapse-indicator,.collapse-indicator,.inline-title,.list-bullet,.heading-collapse-indicator,.copy-code-button,.markdown-preview-pusher,.footnote-backref",
      )
    )
      return;
    if (
      n.matches(
        "pre,table,hr,img,video,audio,iframe,.internal-embed,.external-embed,.math,.math-block,.MathJax,.callout-title,.cm-embed-block",
      )
    ) {
      excluded.push(n);
      chars += " ";
      refs.push(null);
      return;
    }
    const block = n.matches(
      "p,h1,h2,h3,h4,h5,h6,li,blockquote,br,section,.el-p",
    );
    if (block) {
      chars += " ";
      refs.push(null);
    }
    for (const child of n.childNodes) visit(child);
    if (block) {
      chars += " ";
      refs.push(null);
    }
  }
  visit(root);
  return { ...normalized(chars, refs), excluded };
}
// If other blocks are rendered differently or virtualized, match only a
// complete, unique block. A repeated phrase alone cannot identify a passage.
function mappedIndex(p, d, a, b, reading) {
  if (p.text === d.text) return [a, b];
  const src = reading ? d : p,
    dst = reading ? p : d;
  const left = src.lines.lastIndexOf("\n", a - 1) + 1;
  const next = src.lines.indexOf("\n", b);
  const right = next === -1 ? src.text.length : next;
  const context = src.text.slice(left, right);
  function unique(index) {
    const k = index.text.indexOf(context);
    if (k === -1 || index.text.indexOf(context, k + 1) !== -1) return -1;
    const end = k + context.length;
    if (
      (k && index.lines[k - 1] !== "\n") ||
      (end < index.text.length && index.lines[end] !== "\n")
    )
      return -1;
    return k;
  }
  const match = unique(dst);
  if (match < 0 || unique(src) !== left) return null;
  return [match + a - left, match + b - left];
}
function span(index, chosen) {
  let lo = -1,
    hi = -1;
  index.points.forEach((ref, i) => {
    if (ref != null && chosen(ref) && index.text[i] !== " ") {
      if (lo < 0) lo = i;
      hi = i + 1;
    }
  });
  invariant(lo >= 0, "未选中可见正文");
  return [lo, hi];
}
function fromDOM(p, d, r) {
  if (r.intersectsNode && d.excluded.some((n) => r.intersectsNode(n)))
    throw Error("选区包含非正文内容，请只选择正文");
  const [a, b] = span(
    d,
    (q) =>
      r.comparePoint(q.node, q.offset) >= 0 &&
      r.comparePoint(q.node, q.offset + 1) <= 0,
  );
  const at = mappedIndex(p, d, a, b, true);
  invariant(at, "当前段落无法唯一定位，已暂停标注，请在编辑模式选择正文");
  checkRange(p, p.points[at[0]], p.points[at[1] - 1] + 1);
  return at;
}
function fromSource(p, from, to) {
  checkRange(p, from, to);
  return span(p, (i) => i >= from && i < to);
}
function toDOM(p, d, a, b) {
  const at = mappedIndex(p, d, a, b, false);
  if (!at) return null;
  const first = d.points[at[0]],
    last = d.points[at[1] - 1];
  if (!first || !last) return null;
  const range = first.node.ownerDocument.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  if (range.intersectsNode && d.excluded.some((n) => range.intersectsNode(n)))
    return null;
  return range;
}
function segments(p, a, b) {
  let runs = [];
  for (let i = a; i < b; i++) {
    let k = p.points[i],
      last = runs.at(-1);
    if (p.raw[k] === "\n") continue;
    if (last && last.to === k) last.to++;
    else runs.push({ from: k, to: k + 1 });
  }
  return runs;
}
// Content version only, not an identity for the highlighted passage.
function version(text) {
  let a = 2166136261,
    b = 5381;
  for (let j = 0; j < text.length; j++) {
    let c = text.charCodeAt(j);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b, 33) ^ c;
  }
  return [text.length, a >>> 0, b >>> 0].join("-");
}
function anchor(p, l, h) {
  invariant(l >= 0 && h > l && h <= p.text.length, "选区超出范围");
  return {
    kind: "markdown",
    textStart: l,
    prefix: p.text.slice(Math.max(0, l - 48), l),
    suffix: p.text.slice(h, h + 48),
    from: p.points[l],
    to: p.points[h - 1] + 1,
    rev: p.rev,
  };
}
function locate(p, r) {
  let a = r.anchor,
    l = a.textStart,
    h = l + r.quote.length;
  if (a.lost) return null;
  if (a.rev === p.rev) {
    // Existing annotations may predate the current Markdown projection.
    // Their saved source offsets still address the exact same raw note.
    if (Number.isInteger(a.from) && Number.isInteger(a.to)) {
      if (p.points[l] !== a.from || p.points[h - 1] + 1 !== a.to) {
        try {
          const at = fromSource(p, a.from, a.to);
          return p.text.slice(...at) === r.quote ? at : null;
        } catch {
          return null;
        }
      }
    }
    if (p.text.slice(l, h) === r.quote) return [l, h];
  }
  // No transaction history: never fall back to a single remaining occurrence.
  let hits = [];
  if (!(a.prefix || a.suffix)) return null;
  for (
    let k = p.text.indexOf(r.quote);
    k >= 0;
    k = p.text.indexOf(r.quote, k + 1)
  ) {
    const end = k + r.quote.length;
    if (
      (a.prefix
        ? p.text.slice(Math.max(0, k - a.prefix.length), k) === a.prefix
        : k === 0) &&
      (a.suffix
        ? p.text.slice(end, end + a.suffix.length) === a.suffix
        : end === p.text.length)
    )
      hits.push([k, end]);
  }
  return hits.length === 1 ? hits[0] : null;
}
function move(r, before, after, changes) {
  const at = locate(before, r);
  const lost = () => ({ ...r, anchor: { ...r.anchor, lost: true } });
  if (!at || !after) return lost();
  const { from, to } = anchor(before, ...at);
  let ambiguous = false;
  changes.iterChangedRanges((x, y, u, v) => {
    if (x >= to || y <= from) return;
    if (x < from || y > to || (x === from && y === to && u === v))
      ambiguous = true;
  });
  if (ambiguous) return lost();
  // At a boundary typing stays outside the selection. Replacement of the
  // exact selected range, including a single word, follows the inserted text.
  const x = changes.mapPos(from, 1),
    y = changes.mapPos(to, -1);
  if (x >= y) return lost();
  let next;
  try {
    next = fromSource(after, x, y);
  } catch {
    return lost();
  }
  return {
    ...r,
    quote: after.text.slice(...next),
    anchor: anchor(after, ...next),
    updatedAt: new Date().toISOString(),
  };
}
