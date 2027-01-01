// Offsets are UTF-16 code units, same as DOM ranges and CodeMirror.
const invariant = (ok, message) => {
  if (!ok) throw new Error(message);
};
function normalized(chars, refs) {
  let text = "",
    points = [],
    space = null;
  for (let i = 0; i < chars.length; i++) {
    if (/\s/.test(chars[i])) {
      if (text.length && !space) space = { ref: refs[i] };
      continue;
    }
    if (space) {
      text += " ";
      points.push(space.ref);
      space = null;
    }
    text += chars[i];
    points.push(refs[i]);
  }
  return { text, points };
}
function project(raw) {
  // A deliberately bounded inline grammar. Refuse unsupported structures.
  const start =
    raw.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0].length || 0;
  invariant(
    !/^(?:---\s*$|~{3}|\x60{3}| {4}\S|>\s*\[!|\|.*\|)|!\[|%%|\$\$|<\w+[^>]*>/m.test(
      raw.slice(start),
    ),
    "暂不处理代码块、嵌入、表格、公式等复杂内容",
  );
  let chars = "",
    refs = [];
  const add = (v, pos) => {
    chars += v;
    for (let j = 0; j < v.length; j++) refs.push(pos + j);
  };
  const re =
    /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]|\[([^\]\n]+)\]\([^()\n]*\)|^(?:#{1,6}|[-+*]|\d+\.|>)\s+|\*\*|~~|==|\x60|__|\\([*_~[\]\\])/gm;
  let prev = start;
  re.lastIndex = start;
  for (const m of raw.matchAll(re)) {
    add(raw.slice(prev, m.index), prev);
    if (m[1]) add(m[2] || m[1], m.index + (m[2] ? 3 + m[1].length : 2));
    if (m[3]) add(m[3], m.index + 1);
    if (m[4]) add(m[4], m.index + 1);
    prev = m.index + m[0].length;
  }
  add(raw.slice(prev), prev);
  return { raw, rev: version(raw), ...normalized(chars, refs) };
}
function domIndex(root) {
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
  return normalized(chars, refs);
}
function align(p, d) {
  invariant(p.text === d.text, "阅读视图尚未完整加载或格式不支持，已暂停定位");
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
  align(p, d);
  return span(
    d,
    (q) =>
      r.comparePoint(q.node, q.offset) >= 0 &&
      r.comparePoint(q.node, q.offset + 1) <= 0,
  );
}
function fromSource(p, from, to) {
  return span(p, (i) => i >= from && i < to);
}
function toDOM(p, d, a, b) {
  align(p, d);
  const first = d.points[a],
    last = d.points[b - 1];
  const range = first.node.ownerDocument.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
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
  if (a.rev === p.rev && p.text.slice(l, h) === r.quote) return [l, h];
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
