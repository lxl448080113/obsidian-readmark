import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const { ChangeSet, Text } = await import("@codemirror/state");
const { marked } = await import("marked");
const { parseHTML } = await import("linkedom");
const bundle = fs.readFileSync("main.js", "utf8");
const { Book, project, fromDOM, domIndex, toDOM, fromSource, segments } =
  Function(
    bundle.slice(0, bundle.indexOf("// ReadMark plugin integration")) +
      "\nreturn {Book,project,fromDOM,domIndex,toDOM,fromSource,segments}",
  )();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "readmark-vault-test-"));
let c = 0;
async function test(name, f) {
  await f();
  console.log("PASS", ++c, name);
}
const init = (text, name = "练习.md") => new Book(name, text);
function doc(raw) {
  const html = marked.parse(
    raw
      .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "[$2]($1)"),
  );
  const { document } = parseHTML("<html><body>" + html + "</body></html>");
  // LinkeDOM text nodes are real; Range geometry is not available. Simulate only
  // point comparisons and endpoint collection in document order.
  const nodes = [];
  function walk(n) {
    if (n.nodeType === 3) nodes.push(n);
    else for (let child of n.childNodes) walk(child);
  }
  walk(document.body);
  let text = "",
    base = new Map();
  for (let n of nodes) {
    base.set(n, text.length);
    text += n.data;
  }
  function range(a, b) {
    return {
      comparePoint(n, i) {
        let x = base.get(n) + i;
        return x < a ? -1 : x > b ? 1 : 0;
      },
    };
  }
  document.createRange = () => ({
    setStart(n, i) {
      this.a = base.get(n) + i;
    },
    setEnd(n, i) {
      this.b = base.get(n) + i;
    },
    quote() {
      return text.slice(this.a, this.b).replace(/\s+/g, " ");
    },
  });
  return {
    root: document.body,
    d: domIndex(document.body),
    text,
    range,
    document,
  };
}
function read(b, q, last = false) {
  const v = doc(b.raw),
    a = last ? v.text.lastIndexOf(q) : v.text.indexOf(q);
  assert.ok(a >= 0);
  return fromDOM(project(b.raw), v.d, v.range(a, a + q.length));
}
function edit(b, q, last = false) {
  const i = last ? b.raw.lastIndexOf(q) : b.raw.indexOf(q);
  assert.ok(i >= 0);
  return fromSource(project(b.raw), i, i + q.length);
}
function display(b, id) {
  const v = doc(b.raw),
    p = project(b.raw),
    entry = b.marks().find((x) => x.r.id === id);
  if (!entry.at) return null;
  const { r, at } = entry;
  const visible = toDOM(p, v.d, ...at).quote(),
    editor = segments(p, ...at)
      .map((o) => b.raw.slice(o.from, o.to))
      .join("")
      .replace(/\s+/g, " ");
  assert.equal(visible, r.quote);
  assert.equal(editor.replace(/\s/g, ""), r.quote.replace(/\s/g, ""));
  return visible;
}
function change(b, spec) {
  const src = Text.of(b.raw.split("\n")),
    cs = ChangeSet.of(spec, src.length);
  b.transact(cs.apply(src).toString(), cs);
}
const reload = (b) => new Book(b.path, b.raw, b.md);
await test("阅读选区 → 编辑标记 → 阅读，批注 ID 不变", () => {
  const b = init("价格与成交量。"),
    id = b.mark(read(b, "成交量"), "green", "值得研究");
  assert.equal(display(b, id), "成交量");
  assert.equal(b.mark(edit(b, "成交量"), "blue"), id);
  assert.equal(b.items[0].comment, "值得研究");
  assert.equal(b.items[0].color, "blue");
  assert.equal(b.items.length, 1);
});
await test("编辑新建 → 阅读修改想法 → 编辑，只有一条", () => {
  const b = init("价格与成交量。"),
    id = b.mark(edit(b, "价格"), "pink", "一");
  assert.equal(b.mark(read(b, "价格"), "pink", "二"), id);
  assert.equal(b.items[0].comment, "二");
  assert.equal(display(b, id), "价格");
});
for (const [title, raw, q] of [
  ["跨加粗及双链别名", "读懂**价格**与[[成交机制|撮合]]。", "价格与撮合"],
  ["跨普通链接", "研究[报价](https://example.com)变化。", "报价变化"],
  ["标题和无序列表", "# 研究\n\n- 甲\n- 乙丙", "乙丙"],
  ["跨段落", "第一段内容。\n\n第二段内容。", "内容。\n第二段"],
  ["中文、emoji 与标点", "📖研究📈上涨！", "📈上涨"],
  ["行内代码", "字段 \x60price\x60 在这里。", "price"],
]) {
  await test(title, () => {
    let b = init(raw);
    let at = read(b, q);
    const id = b.mark(at, "blue", "想法");
    assert.equal(display(reload(b), id), q.replace(/\s+/g, " "));
    assert.equal(b.raw, raw);
  });
}
await test("重复句只标第二处，重开位置不变", () => {
  const b = init("甲目标乙。\n\n丙目标丁。");
  const id = b.mark(read(b, "目标", true), "yellow");
  const x = reload(b);
  assert.deepEqual(x.marks()[0].at, edit(b, "目标", true));
  assert.equal(display(x, id), "目标");
});
await test("前方插入段落和换行", () => {
  const b = init("原文支持这个计划。"),
    id = b.mark(read(b, "支持"), "yellow");
  change(b, { from: 0, insert: "导言\n\n" });
  assert.equal(display(reload(b), id), "支持");
  assert.equal(b.items[0].anchor.from, b.raw.indexOf("支持"));
});
await test("选区内部插字和边界插字", () => {
  const b = init("价格上涨。"),
    id = b.mark(edit(b, "价格上涨"), "blue");
  change(b, [
    { from: 0, insert: "今日" },
    { from: 2, insert: "继续" },
    { from: 4, insert: "了" },
  ]);
  assert.equal(display(b, id), "价格继续上涨");
});
await test("整段选区精确替换为反义词，想法和引用 ID 保持", () => {
  const b = init("我支持这个计划。"),
    id = b.mark(read(b, "支持"), "yellow", "我的笔记");
  const a = b.items[0];
  change(b, { from: 1, to: 3, insert: "反对" });
  assert.equal(display(reload(b), id), "反对");
  assert.equal(b.items[0].comment, "我的笔记");
  assert.equal(a.commentBlockId, b.items[0].commentBlockId);
  assert.ok(!b.md.includes("> 支持"));
});
await test("删掉第一处，不误挂第二处", () => {
  let b = init("甲目标乙。丙目标丁。"),
    id = b.mark(edit(b, "目标"), "pink", "留存");
  change(b, { from: 0, to: 5, insert: "" });
  assert.equal(display(reload(b), id), null);
  assert.equal(b.items[0].comment, "留存");
});
await test("相同尾部 48 字，离线删除第一处后拒绝误挂", () => {
  const t = "常".repeat(48),
    s = "乙".repeat(10) + "要改" + t;
  let b = init("甲".repeat(80) + "要改" + t + s),
    id = b.mark(read(b, "要改"), "green");
  const other = new Book(b.path, s, b.md);
  assert.equal(display(other, id), null);
});
await test("相同上下文重复出现，离线重开后不猜测", () => {
  const s = "甲".repeat(48) + "目标" + "乙".repeat(48);
  const b = init(s),
    id = b.mark(edit(b, "目标"), "green");
  assert.equal(display(new Book(b.path, s + s, b.md), id), null);
});
await test("重叠批注保留两组独立范围", () => {
  const b = init("研究成交价格。");
  const x = b.mark(edit(b, "成交价格"), "green"),
    y = b.mark(read(b, "价格"), "pink");
  assert.notEqual(x, y);
  assert.equal(display(b, x), "成交价格");
  assert.equal(display(b, y), "价格");
});
await test("部分渲染、错误视图及嵌入内容拒绝错配", () => {
  const b = init("看这里。");
  const v = doc("这里。");
  assert.throws(() => fromDOM(project(b.raw), v.d, v.range(0, 2)), /暂停/);
  assert.throws(() => edit(init("![[外部文章]]"), "外部文章"), /嵌入/);
});
await test("100 次双向选择、重读和改色不产生重复项", () => {
  let b = init("甲目标乙。丙目标丁。"),
    id;
  for (let i = 0; i < 100; i++) {
    const at = i % 2 ? edit(b, "目标", true) : read(b, "目标", true);
    const next = b.mark(at, i % 2 ? "pink" : "yellow");
    id ??= next;
    assert.equal(id, next);
    b = reload(b);
    assert.equal(display(b, id), "目标");
  }
  assert.equal(b.items.length, 1);
});
await test("独立文件实际落盘、关闭再读、原文字节不变、外部写入保护", async () => {
  const name = "模拟练习.md",
    raw = "先研究价格。",
    src = path.join(dir, name);
  fs.writeFileSync(src, raw);
  const b = init(raw, name),
    target = path.join(dir, b.file);
  const io = async (file, old, next) => {
    assert.equal(file, "模拟练习-批注.md");
    if (old === null) fs.writeFileSync(target, next, { flag: "wx" });
    else {
      if (fs.readFileSync(target, "utf8") !== old) throw Error("冲突");
      fs.writeFileSync(target, next);
    }
  };
  await b.save(io);
  assert.ok(!fs.existsSync(target));
  const id = b.mark(read(b, "价格"), "blue", "继续");
  await b.save(io);
  b.mark(edit(b, "价格"), "green", "已改");
  await b.save(io);
  const md = fs.readFileSync(target, "utf8");
  assert.match(md, /上级概念:\n  - "\[\[模拟练习\]\]"/);
  assert.match(md, /tags: \[批注\]/);
  assert.match(md, /created: \d{4}-\d\d-\d\d/);
  assert.ok(!md.split("---")[1].includes("annotation_schema"));
  const copied = new Book(name, fs.readFileSync(src, "utf8"), md);
  assert.equal(display(copied, id), "价格");
  assert.equal(copied.items[0].comment, "已改");
  assert.equal(copied.items[0].color, "green");
  fs.appendFileSync(target, "\n外部想法");
  copied.mark(read(copied, "价格"), "pink", "另一版");
  await assert.rejects(copied.save(io), /冲突/);
  assert.ok(fs.readFileSync(target, "utf8").endsWith("外部想法"));
  assert.equal(fs.readFileSync(src, "utf8"), raw);
  assert.throws(() => new Book(name, raw, "私人文件"), /未写入/);
});
await test("有 aliases / created / tags / 上级概念的同词笔记，属性不参与选区", () => {
  const raw =
    '---\naliases: [价格]\ncreated: 2026-12-31\ntags: [学习]\n上级概念:\n  - "[[价格]]"\n---\n# 我的笔记\n\n讨论**价格**。';
  const b = init(raw);
  const id = b.mark(read(b, "价格"), "blue", "记录");
  assert.equal(b.items[0].anchor.from, raw.lastIndexOf("价格"));
  assert.equal(display(b, id), "价格");
  change(b, {
    from: raw.indexOf("学习"),
    to: raw.indexOf("学习") + 2,
    insert: "学习与研究",
  });
  assert.equal(display(b, id), "价格");
  assert.equal(b.items[0].anchor.from, b.raw.lastIndexOf("价格"));
});
await test("插件入口集成：模拟鼠标选区、浮条、新建文件、切换、编辑事务、保存和阅读重绘", async () => {
  const module = { exports: {} },
    handlers = {},
    errors = [],
    files = new Map(),
    file = { path: "演练.md", extension: "md" };
  let raw = "我支持这个计划。",
    view,
    painted = new Map(),
    pluginDef,
    mode = "preview";
  class Plugin {
    registerEditorExtension(x) {
      pluginDef = x;
    }
    registerMarkdownPostProcessor(x) {}
    registerEvent() {}
    register() {}
    registerDomEvent(d, e, f) {
      handlers[e] = f;
    }
  }
  class MarkdownView {}
  const ob = {
    Plugin,
    MarkdownView,
    Notice: class {
      constructor(msg) {
        errors.push(msg);
      }
    },
  };
  const mocks = {
    obsidian: ob,
    "@codemirror/view": {
      ViewPlugin: { fromClass: (c) => c },
      Decoration: {
        none: [],
        mark: (props) => ({ range: (from, to) => ({ from, to, props }) }),
        set: (x) => x,
      },
    },
    "@codemirror/state": { StateEffect: { define: () => ({ of: () => 0 }) } },
  };
  function surface() {
    const v = doc(raw);
    v.root.classList.add("markdown-preview-view");
    v.document.defaultView.CSS = { highlights: painted };
    v.document.defaultView.Highlight = class {
      constructor(...ranges) {
        this.ranges = ranges;
      }
    };
    v.document.getSelection = () => ({
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: v.root.firstElementChild.firstChild,
      focusNode: v.root.firstElementChild.firstChild,
      getRangeAt: () => v.range(1, 3),
    });
    return v;
  }
  let v = surface();
  Function(
    "module",
    "require",
    "document",
    bundle,
  )(module, (n) => mocks[n], v.document);
  const plugin = new module.exports();
  const editor = { getValue: () => raw, cm: { dispatch() {} } };
  view = Object.assign(new MarkdownView(), {
    editor,
    file,
    getMode: () => mode,
  });
  function bind() {
    view.containerEl = {
      ownerDocument: v.document,
      contains: () => true,
      querySelector: () => v.root,
    };
  }
  bind();
  plugin.app = {
    workspace: { on() {}, onLayoutReady() {}, getActiveViewOfType: () => view },
    vault: {
      getAbstractFileByPath: (n) =>
        n === file.path ? file : files.has(n) ? { path: n } : null,
      read: async (f) => (f === file ? raw : files.get(f.path)),
      create: async (n, s) => {
        assert.notEqual(n, file.path);
        assert.ok(!files.has(n));
        files.set(n, s);
      },
      process: async (f, fn) => {
        assert.notEqual(f.path, file.path);
        files.set(f.path, fn(files.get(f.path)));
      },
    },
  };
  await plugin.onload();
  await plugin.sync();
  const toggle = v.document.createElement("button");
  handlers.mouseup({ button: 0, target: toggle, clientX: 300, clientY: 20 });
  mode = "source";
  editor.somethingSelected = () => true;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(plugin.bar, undefined);
  assert.deepEqual(errors, []);
  mode = "preview";
  handlers.mouseup({
    button: 0,
    target: v.root.firstChild,
    clientX: 160,
    clientY: 140,
  });
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(plugin.bar, errors.join());
  const popup = plugin.bar;
  assert.equal(popup.querySelectorAll(".readmark-dot").length, 7);
  popup.querySelector(".readmark-yellow").onclick();
  assert.equal(plugin.bar, popup);
  assert.equal(files.size, 0);
  const area = popup.querySelector("textarea");
  area.value = "测试批注";
  await area.onkeydown({
    key: "Enter",
    stopPropagation() {},
    preventDefault() {},
  });
  assert.equal(plugin.bar, null);
  assert.equal(plugin.books.get(file.path).items[0].comment, "测试批注");
  assert.equal(painted.get("readmark-yellow").ranges[0].quote(), "支持");
  mode = "source";
  await plugin.sync();
  const state = { doc: Text.of([raw]) },
    cm = { state, dom: {} },
    ext = new pluginDef(cm);
  assert.deepEqual(
    ext.decorations.map((r) => [r.from, r.to]),
    [[1, 3]],
  );
  const changes = ChangeSet.of(
      { from: 1, to: 3, insert: "不赞成" },
      raw.length,
    ),
    next = { doc: changes.apply(state.doc) };
  raw = next.doc.toString();
  ext.update({
    docChanged: true,
    startState: state,
    state: next,
    changes,
    view: cm,
  });
  assert.deepEqual(
    ext.decorations.map((r) => [r.from, r.to]),
    [[1, 4]],
  );
  mode = "preview";
  v = surface();
  bind();
  await plugin.sync();
  await new Promise((r) => setTimeout(r, 310));
  await plugin.saves;
  assert.equal(painted.get("readmark-yellow").ranges[0].quote(), "不赞成");
  assert.equal(files.size, 1);
  assert.equal(
    new Book(file.path, raw, files.get("演练-批注.md")).items[0].quote,
    "不赞成",
  );
  assert.deepEqual(errors, []);
  plugin.onunload();
  assert.equal(painted.size, 0);
});
await test("编辑端入口新建后立即切阅读，先于保存完成仍能读到同一条，重载后可复用", async () => {
  const module = { exports: {} },
    v = doc("读懂价格与成交。"),
    file = { path: "验证.md", extension: "md" };
  const rendered = new Map();
  let mode = "source",
    saved = null,
    release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  v.document.defaultView.CSS = { highlights: rendered };
  v.document.defaultView.Highlight = class {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  };
  const editor = {
    getValue: () => "读懂价格与成交。",
    somethingSelected: () => true,
    getCursor: (key) => (key === "from" ? 2 : 4),
    posToOffset: (n) => n,
    cm: { dispatch() {} },
  };
  const view = {
    file,
    getMode: () => mode,
    editor,
    containerEl: { ownerDocument: v.document, querySelector: () => v.root },
  };
  const mocks = {
    obsidian: {
      Plugin: class {},
      MarkdownView: class {},
      Notice: class {
        constructor(s) {
          throw Error(s);
        }
      },
    },
    "@codemirror/view": {},
    "@codemirror/state": { StateEffect: { define: () => ({ of: () => 0 }) } },
  };
  Function(
    "module",
    "require",
    "document",
    bundle,
  )(module, (n) => mocks[n], v.document);
  const plugin = new module.exports();
  Object.assign(plugin, {
    books: new Map(),
    pending: new Map(),
    timers: new Map(),
    paints: new Map(),
    saves: Promise.resolve(),
    app: {
      workspace: { getActiveViewOfType: () => view },
      vault: {
        getAbstractFileByPath: (n) =>
          n === file.path ? file : saved ? { path: n } : null,
        read: async (f) => (f === file ? editor.getValue() : saved),
        create: async (n, s) => {
          assert.equal(n, "验证-批注.md");
          await gate;
          saved = s;
        },
      },
    },
  });
  await plugin.show(view, [100, 100]);
  plugin.bar.querySelector(".readmark-green").onclick();
  assert.equal(plugin.books.get(file.path).items.length, 0);
  const running = plugin.bar.querySelector(".rmk-save").onclick();
  mode = "preview";
  await plugin.sync();
  assert.equal(saved, null);
  assert.equal(rendered.get("readmark-green").ranges[0].quote(), "价格");
  release();
  await running;
  const reopened = new Book(file.path, editor.getValue(), saved);
  assert.equal(reopened.items.length, 1);
  assert.equal(reopened.items[0].id, plugin.books.get(file.path).items[0].id);
  plugin.onunload();
});
await test("分两次操作先删后输入，不猜测同位新文字属于旧摘录", () => {
  const b = init("我支持这个计划。");
  const id = b.mark(read(b, "支持"), "pink", "思考");
  change(b, { from: 1, to: 3, insert: "" });
  change(b, { from: 1, insert: "反对" });
  assert.equal(display(b, id), null);
  assert.equal(b.items[0].quote, "支持");
});
function fixture(raw = "甲乙丙丁", mobile = false) {
  const module = { exports: {} },
    v = doc(raw),
    file = { path: "子目录/验证.md", extension: "md" },
    files = new Map(),
    events = {},
    errors = [];
  const mocks = {
    obsidian: {
      Platform: { isMobile: mobile },
      Plugin: class {
        registerEditorExtension() {}
        register() {}
        registerMarkdownPostProcessor() {}
        registerEvent() {}
        registerDomEvent() {}
      },
      MarkdownView: class {},
      Notice: class {
        constructor(e) {
          errors.push(e);
        }
      },
    },
    "@codemirror/view": {
      ViewPlugin: { fromClass: (x) => x },
      Decoration: {
        none: [],
        mark: (props) => ({ range: (from, to) => ({ from, to, props }) }),
        set: (x) => x,
      },
    },
    "@codemirror/state": {
      StateEffect: {
        define: () => {
          const t = { of: () => ({ is: (x) => x === t }) };
          return t;
        },
      },
    },
  };
  Function(
    "module",
    "require",
    "document",
    bundle + "\nmodule.exports._dlg=CommentDialog;",
  )(module, (n) => mocks[n], v.document);
  const plugin = new module.exports(),
    editor = {
      getValue: () => raw,
      somethingSelected: () => true,
      getCursor: (k) => (k === "from" ? 1 : 3),
      posToOffset: (i) => i,
      cm: { dispatch() {} },
    };
  const view = {
    file,
    getMode: () => "source",
    editor,
    containerEl: { ownerDocument: v.document, querySelector: () => v.root },
  };
  plugin.app = {
    workspace: { on() {}, onLayoutReady() {}, getActiveViewOfType: () => view },
    vault: {
      on: (type, cb) => (events[type] = cb),
      getAbstractFileByPath: (n) =>
        n === file.path ? file : files.has(n) ? { path: n } : null,
      read: async (f) => (f === file ? editor.getValue() : files.get(f.path)),
      create: async (n, s) => {
        assert.equal(n, "子目录/验证-批注.md");
        assert(!files.has(n));
        files.set(n, s);
      },
      process: async (f, cb) => {
        assert(files.has(f.path));
        files.set(f.path, cb(files.get(f.path)));
      },
    },
  };
  return {
    plugin,
    view,
    files,
    events,
    errors,
    v,
    Dialog: module.exports._dlg,
  };
}
const keyEvent = (extra = {}) => ({
  key: "Enter",
  stopPropagation() {},
  preventDefault() {},
  ...extra,
});
await test("七色往返，侧栏实际颜色、选中标识和正文一致", async () => {
  const { plugin, view, Dialog, v } = fixture();
  await plugin.onload();
  const b = await plugin.open(view);
  const id = b.mark([0, 1], "yellow", "以前的想法");
  await plugin.commit(b);
  const x = new Dialog(plugin, b, b.items[0]);
  x.contentEl = v.document.createElement("div");
  x.titleEl = v.document.createElement("h1");
  x.close = () => {};
  x.onOpen();
  const dots = [...x.contentEl.querySelectorAll(".readmark-dot")];
  assert.equal(dots.length, 7);
  assert.equal(new Set(dots.map((x) => x.style.background)).size, 7);
  for (let c of [
    "red",
    "orange",
    "yellow",
    "green",
    "blue",
    "purple",
    "pink",
  ]) {
    const btn = x.contentEl.querySelector(".readmark-" + c);
    btn.onclick();
    assert.equal(btn.getAttribute("aria-pressed"), "true");
    assert.equal(x.contentEl.querySelectorAll(".rmk-chosen").length, 1);
    await x.contentEl.querySelector(".rmk-save").onclick();
    const rec = reload(b).items[0];
    assert.equal(rec.color, c);
    assert.equal(rec.id, id);
    assert.equal(rec.comment, "以前的想法");
  }
  plugin.onunload();
});
await test("点标注后再点普通文字，两种模式均取消卡片选中", async () => {
  const { plugin, view, v } = fixture();
  await plugin.onload();
  const b = await plugin.open(view);
  const id = b.mark([1, 3], "pink");
  let focused;
  plugin.panel = {
    focusCard(i) {
      focused = i;
    },
  };
  const target = v.document.createElement("span");
  target.dataset.readmarkId = id;
  plugin.pick(view, { target });
  assert.equal(focused, id);
  plugin.pick(view, { target: v.root });
  assert.equal(focused, null);
  assert.equal(plugin.focusId, null);
  view.getMode = () => "preview";
  v.document.createRange = () => ({
    setStart() {},
    setEnd() {},
    getClientRects() {
      return [{ left: 10, right: 30, top: 0, bottom: 25 }];
    },
  });
  plugin.pick(view, { target: v.root, clientX: 20, clientY: 10 });
  assert.equal(focused, id);
  plugin.pick(view, { target: v.root, clientX: 60, clientY: 10 });
  assert.equal(focused, null);
  assert.equal(b.items.length, 1);
  plugin.onunload();
});
await test("换色时保留输入，拼音选词和换行不提交，取消不创建文件", async () => {
  const { plugin, view, files } = fixture();
  await plugin.onload();
  await plugin.show(view, [50, 200]);
  const bar = plugin.bar,
    area = bar.querySelector("textarea");
  area.value = "思考";
  bar.querySelector(".readmark-red").onclick();
  bar.querySelector(".readmark-orange").onclick();
  assert.equal(area.value, "思考");
  await area.onkeydown(keyEvent({ isComposing: true }));
  await area.onkeydown(keyEvent({ shiftKey: true }));
  assert.equal(bar, plugin.bar);
  await area.onkeydown(keyEvent({ key: "Escape" }));
  assert.equal(plugin.bar, null);
  assert.equal(files.size, 0);
  await plugin.show(view, [50, 200]);
  plugin.bar.querySelector(".readmark-purple").onclick();
  await plugin.bar.querySelector("textarea").onkeydown(keyEvent());
  const item = reload(await plugin.open(view)).items[0];
  assert.equal(item.comment, "");
  assert.equal(item.color, "purple");
  plugin.onunload();
});
for (const scenario of [
  "删除文件",
  "最后一条已删再删文件",
  "漏掉删除通知",
  "目录删除后重建",
]) {
  await test(
    scenario + "，重新选字只保留新批注，旧计时器无法回写",
    async () => {
      const { plugin, view, files, events, errors } = fixture();
      await plugin.onload();
      const b = await plugin.open(view);
      b.mark([0, 1], "yellow", "旧想法");
      await plugin.commit(b);
      if (scenario.startsWith("最后")) {
        b.remove(b.items[0].id);
        await plugin.commit(b);
        assert.equal(b.items.length, 0);
      }
      plugin.schedule(b);
      files.delete(b.file);
      if (!scenario.startsWith("漏"))
        events.delete({
          path: scenario.startsWith("目录") ? "子目录" : b.file,
        });
      await plugin.sync();
      assert.equal(files.size, 0);
      assert.equal((await plugin.open(view)).items.length, 0);
      await plugin.show(view, [80, 100]);
      plugin.bar.querySelector(".readmark-purple").onclick();
      const input = plugin.bar.querySelector("textarea");
      input.value = "新想法";
      await input.onkeydown(keyEvent());
      await plugin.flush(b);
      const readback = new Book(b.path, b.raw, files.get(b.file));
      assert.equal(readback.items.length, 1);
      assert.equal(readback.items[0].comment, "新想法");
      assert.equal(readback.items[0].quote, "乙丙");
      assert.equal(readback.items[0].color, "purple");
      assert.deepEqual(errors, []);
      plugin.onunload();
    },
  );
}
async function inReader() {
  const ctx = fixture(
    "我把**事实**和[[判断|个人判断]]分开写。\n\n试着从“事实”选到“个人判断”。",
  );
  const { plugin, v, view } = ctx,
    paint = new Map(),
    win = v.document.defaultView;
  win.CSS = { highlights: paint };
  win.Highlight = class {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  };
  view.getMode = () => "preview";
  const select = (i, n = 2) => {
    v.document.getSelection = () => ({
      rangeCount: 1,
      isCollapsed: false,
      anchorNode: v.root.firstChild,
      focusNode: v.root.firstChild,
      getRangeAt: () => v.range(i, i + n),
    });
  };
  select(v.text.indexOf("事实"));
  await plugin.onload();
  await plugin.sync();
  return { ...ctx, paint, select };
}
await test("阅读选中第一处加粗的事实，转到输入框后换色、输入与重绘不丢选区", async () => {
  const { plugin, view, v, files, paint } = await inReader();
  await plugin.show(view, [80, 160]);
  const bar = plugin.bar,
    box = bar.querySelector("textarea");
  const first = v.text.indexOf("事实");
  const check = (c) => {
    const h = paint.get("readmark-draft-" + c);
    assert.ok(h, "阅读选区预览缺失");
    assert.equal(h.ranges[0].a, first);
    assert.equal(h.ranges[0].quote(), "事实");
    assert.equal(paint.size, 1);
  };
  check("yellow");
  v.document.getSelection = () => ({ isCollapsed: true, rangeCount: 0 });
  bar.querySelector(".readmark-blue").onclick();
  box.value = "想法";
  check("blue");
  await plugin.sync();
  check("blue");
  assert.equal(files.size, 0);
  await box.onkeydown(keyEvent());
  assert.equal(paint.size, 1);
  assert.equal(paint.get("readmark-blue").ranges[0].quote(), "事实");
  assert.equal(files.size, 1);
  assert.equal((await plugin.open(view)).items[0].comment, "想法");
  plugin.onunload();
});
await test("同句第二处定位、跨粗体双链、取消和关闭不留下高亮", async () => {
  const { plugin, view, v, files, paint, select } = await inReader();
  select(v.text.lastIndexOf("事实"));
  await plugin.show(view, [40, 60]);
  assert.equal(
    paint.get("readmark-draft-yellow").ranges[0].a,
    v.text.lastIndexOf("事实"),
  );
  await plugin.bar
    .querySelector("textarea")
    .onkeydown(keyEvent({ key: "Escape" }));
  assert.equal(paint.size, 0);
  select(v.text.indexOf("事实"), 7);
  await plugin.show(view, [80, 160]);
  assert.equal(
    paint.get("readmark-draft-yellow").ranges[0].quote(),
    "事实和个人判断",
  );
  plugin.closeBar();
  assert.equal(paint.size, 0);
  assert.equal(files.size, 0);
  await plugin.show(view, [80, 160]);
  plugin.onunload();
  assert.equal(paint.size, 0);
});
await test("已保存批注上换色后取消，原色保留，切到编辑模式无临时标记", async () => {
  const { plugin, view, paint } = await inReader();
  await plugin.show(view, [80, 160]);
  await plugin.bar.querySelector("textarea").onkeydown(keyEvent());
  assert.equal(paint.size, 1);
  await plugin.show(view, [80, 160]);
  plugin.bar.querySelector(".readmark-pink").onclick();
  assert.ok(paint.get("readmark-draft-pink").priority > 0);
  plugin.closeBar();
  assert.deepEqual([...paint.keys()], ["readmark-yellow"]);
  await plugin.show(view, [80, 160]);
  view.getMode = () => "source";
  await plugin.sync();
  assert.equal(paint.size, 0);
  assert.equal(plugin.bar, null);
  await plugin.show(view, [80, 160]);
  assert.equal(paint.size, 0);
  plugin.onunload();
});
async function inEditor() {
  const ctx = fixture("我把**事实**和判断分开。\n\n试着从“事实”选到“判断”。"),
    { plugin, view, v } = ctx;
  const cm = view.editor.cm;
  cm.state = { doc: Text.of(view.editor.getValue().split("\n")) };
  cm.dom = v.root;
  view.containerEl.contains = (n) => n === cm.dom;
  const select = (i, n = 2) => {
    view.editor.somethingSelected = () => true;
    view.editor.getCursor = (k) => (k === "from" ? i : i + n);
  };
  select(view.editor.getValue().lastIndexOf("事实"));
  let Extension;
  plugin.registerEditorExtension = (x) => (Extension = x);
  await plugin.onload();
  await plugin.open(view);
  const widget = new Extension(cm);
  const update = (effects) =>
    widget.update({
      view: cm,
      state: cm.state,
      docChanged: false,
      transactions: [{ effects }],
    });
  cm.dispatch = ({ effects }) => update([effects]);
  return {
    ...ctx,
    widget,
    select,
    blur() {
      view.editor.somethingSelected = () => false;
      update([]);
    },
  };
}
await test("编辑模式选第二个事实，输入框获焦后七色切换、重绘、Esc，原文不变", async () => {
  const { plugin, view, widget, files, errors, blur } = await inEditor(),
    raw = view.editor.getValue();
  const idx = raw.lastIndexOf("事实");
  const check = (color) =>
    assert.deepEqual(
      widget.decorations.map((r) => [r.from, r.to, r.props.class]),
      [[idx, idx + 2, "readmark-draft-" + color]],
    );
  await plugin.show(view, [90, 90]);
  check("yellow");
  const bar = plugin.bar,
    box = bar.querySelector("textarea");
  blur();
  box.value = "这句话";
  check("yellow");
  for (const c of [
    "blue",
    "pink",
    "orange",
    "yellow",
    "purple",
    "green",
    "red",
  ]) {
    bar.querySelector(".readmark-" + c).onclick();
    check(c);
    await plugin.sync();
    check(c);
    assert.equal(box.value, "这句话");
  }
  assert.equal(files.size, 0);
  await box.onkeydown(keyEvent({ key: "Escape" }));
  assert.equal(widget.decorations.length, 0);
  assert.equal(files.size, 0);
  assert.equal((await plugin.open(view)).raw, raw);
  assert.deepEqual(errors, []);
  plugin.onunload();
});
await test("编辑模式加粗处保存，修改原高亮颜色后取消，恢复已存颜色", async () => {
  const { plugin, view, widget, select, blur, files, errors } =
    await inEditor();
  select(4);
  await plugin.show(view, [100, 100]);
  plugin.bar.querySelector(".readmark-blue").onclick();
  blur();
  const area = plugin.bar.querySelector("textarea");
  area.value = "想法";
  await area.onkeydown(keyEvent());
  const b = await plugin.open(view);
  assert.equal(b.items[0].quote, "事实");
  assert.equal(b.items[0].comment, "想法");
  assert.equal(files.size, 1);
  assert.equal(widget.decorations.length, 1);
  assert.equal(widget.decorations[0].props.class, "readmark-blue");
  select(4);
  await plugin.show(view, [100, 100]);
  plugin.bar.querySelector(".readmark-red").onclick();
  assert.deepEqual(
    widget.decorations.map((r) => r.props.class),
    ["readmark-draft-red"],
  );
  plugin.closeBar();
  assert.deepEqual(
    widget.decorations.map((r) => r.props.class),
    ["readmark-blue"],
  );
  assert.equal(b.items[0].color, "blue");
  assert.deepEqual(errors, []);
  plugin.onunload();
});
await test("连续编辑 → 阅读 → 编辑，每次选区仅由当前视图预览", async () => {
  const { plugin, view, v, widget, files, errors } = await inEditor(),
    paint = new Map();
  v.document.defaultView.CSS = { highlights: paint };
  v.document.defaultView.Highlight = class {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  };
  await plugin.show(view, [100, 100]);
  assert.equal(widget.decorations.length, 1);
  view.getMode = () => "preview";
  await plugin.sync();
  assert.equal(plugin.bar, null);
  const i = v.text.lastIndexOf("事实");
  v.document.getSelection = () => ({
    rangeCount: 1,
    isCollapsed: false,
    anchorNode: v.root.firstChild,
    focusNode: v.root.firstChild,
    getRangeAt: () => v.range(i, i + 2),
  });
  await plugin.show(view, [90, 90]);
  plugin.bar.querySelector(".readmark-blue").onclick();
  assert.equal(paint.get("readmark-draft-blue").ranges[0].quote(), "事实");
  view.getMode = () => "source";
  await plugin.sync();
  assert.equal(plugin.bar, null);
  assert.equal(paint.size, 0);
  assert.equal(widget.decorations.length, 0);
  await plugin.show(view, [90, 90]);
  plugin.bar.querySelector(".readmark-green").onclick();
  assert.equal(widget.decorations[0].props.class, "readmark-draft-green");
  plugin.closeBar();
  assert.equal(widget.decorations.length, 0);
  assert.equal(files.size, 0);
  assert.deepEqual(errors, []);
  plugin.onunload();
});
await test("阅读预览、正式高亮和跳转仅设底色，编辑七色独立显示", () => {
  const css = fs.readFileSync("styles.css", "utf8");
  const check = (name) =>
    assert.match(
      css.split("::highlight(readmark-" + name + "){")[1].split("}")[0],
      /^background-color:#[a-f0-9]{8};?$/i,
    );
  for (const c of [
    "blue",
    "pink",
    "orange",
    "yellow",
    "purple",
    "green",
    "red",
  ]) {
    assert.ok(
      css.includes(".cm-content .readmark-draft-" + c + "{background-color:"),
    );
    check("draft-" + c);
    check(c);
  }
  check("focus");
});
await test("Markdown sidecar keeps multi-line text, delimiters, block ids and notes outside the managed section", () => {
  const raw = "甲与乙。第二句。",
    b = init(raw),
    text = "第一行\n\n%% readmark:end %%\n---\n& &#37;&#37;\n> 引用";
  const id = b.mark([0, 1], "red", text);
  b.mark([2, 3], "blue", "");
  const md = b.md + "\n手写尾注\n";
  const c = new Book(
    b.path,
    raw,
    md.replace("## 整篇思考", "## 整篇思考\n\n手写想法"),
  );
  assert.equal(c.items.length, 2);
  assert.equal(c.items[0].comment, text);
  assert.equal(c.items[0].id, id);
  c.remove(c.items[1].id);
  c.setComment(id, "pink", text);
  assert.ok(c.md.includes("手写想法"));
  assert.ok(c.md.endsWith("手写尾注\n"));
  assert.equal(reload(c).items[0].comment, text);
  c.remove(id);
  assert.equal(reload(c).items.length, 0);
});
await test("Reject malformed, duplicated and foreign data without overwriting the file", () => {
  const b = init("原文");
  b.mark([0, 1], "green", "想法");
  assert.throws(() => new Book("另一个文件.md", b.raw, b.md));
  assert.throws(() => new Book(b.path, b.raw, b.md + b.md));
  assert.throws(
    () => new Book(b.path, b.raw, b.md.replace("readmark:end", "missing")),
  );
  assert.throws(
    () => new Book(b.path, b.raw, b.md.replace('"green"', '"unknown"')),
  );
});
await test("Trial import keeps ids and does not rewrite a sidecar on open", async () => {
  const b = init("甲乙丙");
  b.mark([1, 2], "yellow", "旧想法");
  const { quote, comment, ...fields } = b.items[0];
  const legacy = [
    "---",
    "aliases: []",
    "---",
    "## 原文批注",
    "",
    "> " + quote,
    "",
    "^" + fields.id,
    "",
    "> [!note] 我的想法",
    "> " + comment,
    "",
    "^" + fields.commentBlockId,
    "",
    "%% marglow:system:start %%",
    "%%",
    "marglow:record " + fields.id,
    JSON.stringify(fields),
    "%%",
    "%% marglow:system:end %%",
    "",
    "%% bridge-v1",
    "annotation_schema: 2",
    "annotation_document_id: doc-sample",
    'annotation_source: "[[练习.md]]"',
    "annotation_source_type: markdown",
    "%%",
    "",
  ].join("\n");
  const restored = new Book(b.path, b.raw, legacy);
  await restored.save(() => assert.fail("unexpected write"));
  assert.equal(restored.md, legacy);
  assert.equal(restored.items[0].comment, comment);
  restored.setComment(fields.id, "orange", "新想法");
  assert.ok(restored.md.includes("readmark:begin:1"));
  assert.equal(reload(restored).items[0].id, fields.id);
  assert.equal(reload(restored).items[0].comment, "新想法");
});
await test("属性、正文分隔线、相同的两句，编辑与阅读都指到第二句", () => {
  const b = init(
    '---\naliases: [事实]\n上级概念: "[[事实]]"\n---\n\n这是事实。\n\n---\n\n这是事实。\n\n---\n\n我的判断。',
  );
  const at = read(b, "事实", true);
  assert.deepEqual(at, edit(b, "事实", true));
  const id = b.mark(at, "red", "第二条");
  assert.equal(display(reload(b), id), "事实");
  assert.equal(b.items[0].anchor.from, b.raw.lastIndexOf("事实"));
  assert.throws(() => edit(b, "aliases"), /笔记属性/);
  assert.throws(() => edit(b, "---", true), /分隔线/);
  assert.throws(() => edit(b, "事实。\n\n---\n\n这是"), /分隔线/);
});
await test("空属性、带 BOM 和 Windows 换行时只排除真正的属性区", () => {
  for (const header of [
    "---\n---\n",
    "\uFEFF---\r\ntags: [摘录]\r\n---  \r\n",
    "--- \ncreated: 2027-01-01\n---\n",
  ]) {
    const raw = header + "第一段正文。\n\n---\n\n末段。",
      b = init(raw);
    const at = edit(b, "正文");
    assert.equal(project(raw).text.slice(...at), "正文");
    assert.equal(project(raw).points[at[0]], raw.indexOf("正文"));
  }
});
for (const [kind, block, needle] of [
  ["代码块", "\x60\x60\x60js\n// %% $$\nconst 目标 = 0;\n\x60\x60\x60", "目标"],
  ["代码块", "~~~~\n目标\n~~~\n~~~~", "目标"],
  ["表格", "| 名称 | 内容 |\n|---|:---:|\n| 目标 | 描述 |", "目标"],
  ["表格", "名称 | 内容\n--- | ---\n目标 | 描述", "目标"],
  ["嵌入", "![[目标.png]]", "目标"],
  ["嵌入", "![目标](image.png)", "目标"],
  ["注释", "%% 目标\n结尾 %%", "目标"],
  ["公式", "$$\n目标 = 1\n$$", "目标"],
  ["缩进代码块", "    目标", "目标"],
  ["提示框标题", "> [!note] 目标\n> 提示内容", "目标"],
  ["HTML 标签", '<div class="目标">文本</div>', "目标"],
]) {
  await test("正文与" + kind + "共存，单独批注前后段落，限制交叉选区", () => {
    const b = init("前面这句。\n\n" + block + "\n\n后面这句。");
    for (const q of ["前面", "后面"]) {
      const at = read(b, q);
      assert.deepEqual(at, edit(b, q));
      const id = b.mark(at, "green", "记录");
      assert.equal(display(reload(b), id), q);
    }
    assert.throws(() => edit(b, needle), new RegExp(kind));
    assert.throws(() => edit(b, b.raw), new RegExp(kind));
    const v = doc(b.raw);
    assert.throws(
      () => fromDOM(project(b.raw), v.d, v.range(0, v.text.length)),
      /包含|暂停/,
    );
  });
}
await test("仅渲染中间段、其他段落格式不同，保留可定位批注并跳过不可见的标记", () => {
  const b = init("首段文字。\n\n这里有**事实**。\n\n末段文字。");
  const p = project(b.raw),
    v = doc("自定义显示。\n\n这里有**事实**。"),
    i = v.text.indexOf("事实");
  const at = fromDOM(p, v.d, v.range(i, i + 2));
  assert.deepEqual(at, edit(b, "事实"));
  assert.equal(toDOM(p, v.d, ...at).quote(), "事实");
  assert.equal(toDOM(p, v.d, ...edit(b, "首段")), null);
  const repeated = project(b.raw + "\n\n这里有**事实**。");
  assert.throws(() => fromDOM(repeated, v.d, v.range(i, i + 2)), /无法唯一/);
  assert.equal(toDOM(repeated, v.d, ...at), null);
});
await test("嵌入或属性里的同名文字不能冒充正文", () => {
  const b = init("![[附件]]\n\n一段正文。"),
    p = project(b.raw);
  const { document } = parseHTML(
    '<html><body><div class="metadata-container">正文</div><div class="internal-embed"><p>一段正文。</p></div><p>一段正文。</p></body></html>',
  );
  const d = domIndex(document.body);
  assert.equal(d.text, "一段正文。");
  assert.equal(d.points[0].node.parentElement, document.body.lastChild);
  assert.throws(() => fromDOM(p, d, { intersectsNode: () => true }), /非正文/);
});
await test("新增、删除代码块和分隔线后不影响现有批注", () => {
  const b = init("读到这段文字。"),
    id = b.mark(edit(b, "文字"), "orange", "我的想法");
  const extra = "---\ncreated: 2027-01-01\n---\n\n~~~\n文字\n~~~\n\n---\n\n";
  change(b, { from: 0, insert: extra });
  assert.equal(display(reload(b), id), "文字");
  assert.equal(b.items[0].anchor.from, b.raw.lastIndexOf("文字"));
  change(b, { from: 0, to: extra.length });
  assert.equal(display(reload(b), id), "文字");
});
await test("插件入口在属性、分隔线、表格和图片共存时打开浮条，保存并切换视图", async () => {
  const raw =
    "---\ntags: [测试]\n---\n\n![示意图](a.png)\n\n---\n\n普通正文在这里。\n\n|A|B|\n|---|---|\n|C|D|";
  const { plugin, view, v, files, errors } = fixture(raw);
  const i = raw.indexOf("正文");
  view.editor.getCursor = (k) => (k === "from" ? i : i + 2);
  const paint = new Map();
  v.document.defaultView.CSS = { highlights: paint };
  v.document.defaultView.Highlight = class {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  };
  await plugin.onload();
  await plugin.show(view, [85, 120]);
  plugin.bar.querySelector(".readmark-green").onclick();
  const input = plugin.bar.querySelector("textarea");
  input.value = "思考";
  await input.onkeydown(keyEvent());
  const book = await plugin.open(view);
  assert.equal(files.size, 1);
  assert.equal(book.items[0].quote, "正文");
  view.getMode = () => "preview";
  await plugin.sync();
  assert.equal(paint.get("readmark-green").ranges[0].quote(), "正文");
  const n = v.text.indexOf("正文");
  v.document.getSelection = () => ({
    rangeCount: 1,
    isCollapsed: false,
    anchorNode: v.root.firstChild,
    focusNode: v.root.lastChild,
    getRangeAt: () => v.range(n, n + 2),
  });
  await plugin.show(view, [85, 120]);
  assert.equal(plugin.bar.querySelector("textarea").value, "思考");
  assert.equal(paint.get("readmark-draft-green").ranges[0].quote(), "正文");
  plugin.closeBar();
  assert.equal(view.editor.getValue(), raw);
  assert.deepEqual(errors, []);
  plugin.onunload();
});
await test("旧版索引已偏移、原文未变时用存储的源码范围还原第二个同词", () => {
  const b = init("判断。\n\n判断。");
  const id = b.mark(edit(b, "判断", true), "blue", "第二次");
  b.items[0].anchor.textStart = 0;
  const restored = reload(b);
  assert.deepEqual(restored.marks()[0].at, edit(restored, "判断", true));
  assert.equal(display(restored, id), "判断");
});
const prefs = Function(
  bundle.split("// ReadMark plugin integration")[0] +
    "\nreturn {PALETTE,COLORS,settingsFrom,defaultFields,frontmatter};",
)();
await test("20 色覆盖临时预览、双视图、侧栏和重新载入", () => {
  const css = fs.readFileSync("styles.css", "utf8");
  assert.equal(prefs.COLORS.length, 20);
  assert.equal(new Set(Object.values(prefs.PALETTE).map((a) => a[1])).size, 20);
  for (const c of prefs.COLORS) {
    const b = init("今天的想法"),
      id = b.mark(edit(b, "想法"), c, "记录");
    const re = reload(b);
    assert.equal(re.items[0].color, c);
    assert.equal(display(re, id), "想法");
    for (const prefix of ["", "draft-"]) {
      assert.ok(
        css.includes(
          ".cm-content .readmark-" +
            prefix +
            c +
            "{background-color:" +
            prefs.PALETTE[c][1],
        ),
      );
      assert.ok(
        css.includes(
          "::highlight(readmark-" +
            prefix +
            c +
            "){background-color:" +
            prefs.PALETTE[c][1],
        ),
      );
    }
    assert.ok(
      css.includes(".rmk-" + c + "{--rmk-accent:" + prefs.PALETTE[c][1]),
    );
  }
});
await test("只在第一次写入时应用最新属性，已建文件保留原值", async () => {
  const fields = prefs.defaultFields(),
    book = new Book("读书/成长,思考.md", "我想", null, () => fields);
  const item = book.mark([0, 1], "teal", "");
  fields[0].value = "{{title}}，别名二";
  fields[1].name = "日期";
  fields[2].value = "#想法 读书/思考";
  fields.push({
    enabled: true,
    name: "分组",
    type: "text",
    value: "{{folder}} · {{title}} — {{datetime}}",
  });
  let saved;
  await book.save(async (f, o, m) => (saved = m));
  const head = saved.split("\n---\n")[0];
  assert.ok(
    head.includes('  - "成长,思考"') &&
      head.includes('  - "[[读书/成长,思考]]"'),
  );
  assert.ok(
    head.includes('  - "想法"') &&
      head.includes("读书/思考") &&
      head.includes("读书 · 成长,思考"),
  );
  assert.match(head, /日期: \d{4}-\d{2}-\d{2}/);
  fields.length = 0;
  book.setComment(item, "navy", "新想法");
  await book.save(async (f, o, m) => (saved = m));
  assert.equal(saved.split("\n---\n")[0], head);
  assert.equal(new Book(book.path, book.raw, saved).items[0].color, "navy");
});
await test("数字、布尔、日期和换行等特殊文本安全写入", () => {
  const text = prefs
    .frontmatter(
      "甲.md",
      [
        ["评分", "number", "4.5"],
        ["阅读", "checkbox", "false"],
        ["时间", "datetime", "{{datetime}}"],
        ["描述", "text", 'a"\n---\nabc: 4'],
      ].map(([name, type, value]) => ({ name, type, value, enabled: true })),
    )
    .join("\n");
  assert.ok(
    text.includes("评分: 4.5") &&
      text.includes("阅读: false") &&
      text.includes("\\n---\\n"),
  );
  assert.match(text, /时间: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/);
  assert.deepEqual(prefs.frontmatter("甲.md", []), []);
});
await test("拒绝重复名称、未知变量、无效日期及无效属性类型", () => {
  for (const [name, type, value] of [
    ["TAGS", "tags", "读书"],
    ["日期", "date", "2026-02-31"],
    ["a", "number", "1: a"],
    ["a", "checkbox", "是"],
    ["a", "text", "{{oops}}"],
    ["a", "unknown", ""],
  ])
    assert.throws(() =>
      prefs.settingsFrom({
        fields: [
          ...prefs.defaultFields(),
          { enabled: true, name, type, value },
        ],
      }),
    );
});
await test("可见颜色和默认值校验，不污染侧边栏状态", () => {
  const p = prefs.settingsFrom({
    opened: true,
    colors: ["sky", "bad", "sky"],
    defaultColor: "red",
  });
  assert.deepEqual(p.colors, ["sky"]);
  assert.equal(p.defaultColor, "sky");
  assert.equal(p.opened, true);
  assert.equal(prefs.settingsFrom({ colors: [] }).colors.length, 7);
  assert.equal(prefs.settingsFrom({ colors: prefs.COLORS }).colors.length, 7);
});
await test("设置面板限制一到七色、改序、设置默认、持久化及重置", async () => {
  const { plugin, v, view } = fixture();
  let tab,
    storage = { opened: true };
  plugin.addSettingTab = (t) => (tab = t);
  plugin.loadData = async () => storage;
  plugin.saveData = async (s) => (storage = structuredClone(s));
  await plugin.onload();
  tab.containerEl = v.document.createElement("div");
  tab.display();
  const get = (q) => tab.containerEl.querySelector(q);
  const pick = (c) => get('[data-color="' + c + '"]').onclick();
  assert.equal(tab.containerEl.querySelectorAll(".rmk-swatch").length, 20);
  await pick("sky");
  assert.equal(plugin.settings.colors.length, 7);
  for (const c of ["red", "orange", "yellow", "green", "blue", "purple"])
    await pick(c);
  await pick("pink");
  assert.deepEqual(storage.colors, ["pink"]);
  await pick("sky");
  await get(".rmk-sky .rmk-default").onclick();
  await get(".rmk-sky .rmk-grip").onkeydown({
    key: "ArrowUp",
    preventDefault() {},
    stopPropagation() {},
  });
  assert.deepEqual(storage.colors, ["sky", "pink"]);
  assert.equal(storage.defaultColor, "sky");
  await plugin.show(view, [80, 90]);
  assert.equal(plugin.bar.querySelectorAll(".readmark-dot").length, 2);
  assert.equal(plugin.draft.color, "sky");
  plugin.closeBar();
  await get(".rmk-colors .rmk-reset").onclick();
  assert.equal(storage.colors.length, 7);
  assert.equal(storage.defaultColor, "yellow");
  assert.equal(storage.opened, true);
  plugin.onunload();
});
async function dragFixture(mobile) {
  const { plugin, v } = fixture("读书", mobile);
  const doc = v.document,
    writes = [];
  let tab;
  plugin.addSettingTab = (t) => (tab = t);
  plugin.saveData = async (s) => writes.push(structuredClone(s));
  await plugin.onload();
  tab.containerEl = doc.createElement("div");
  doc.body.appendChild(tab.containerEl);
  tab.display();
  const rows = () =>
    Array.from(tab.containerEl.querySelectorAll(".rmk-order-line"));
  const grip = (i) => rows()[i].querySelector(".rmk-grip");
  function send(kind, index, options = {}) {
    const e = new doc.defaultView.Event(kind, {
      bubbles: true,
      cancelable: true,
    });
    Object.assign(e, {
      pointerId: 5,
      button: 0,
      pointerType: mobile ? "touch" : "mouse",
      clientY: 22 + 44 * index,
      ...options,
    });
    if (kind === "pointerdown") {
      rows().forEach(
        (r, i) =>
          (r.getBoundingClientRect = () => ({ top: i * 44, height: 44 })),
      );
      tab.containerEl.querySelector(".rmk-order").getBoundingClientRect =
        () => ({ top: 0 });
      grip(index).dispatchEvent(e);
    } else doc.dispatchEvent(e);
  }
  return { plugin, tab, writes, rows, grip, send };
}
for (const mobile of [false, true]) {
  await test(
    (mobile ? "触屏" : "鼠标") +
      " · 颜色可跨行拖动，松手才保存，默认色和其他颜色相对顺序不变",
    async () => {
      const { plugin, tab, writes, rows, grip, send } =
        await dragFixture(mobile);
      const before = [...plugin.settings.colors];
      assert.equal(rows().length, 7);
      assert.equal(tab.containerEl.querySelectorAll(".rmk-grip").length, 7);
      send("pointerdown", 2);
      send("pointermove", 6);
      assert.equal(writes.length, 0);
      assert.ok(rows()[2].classList.contains("rmk-dragging"));
      send("pointerup", 6);
      await plugin.settingsWrite;
      const order = [...before];
      order.push(order.splice(2, 1)[0]);
      assert.deepEqual(writes[0].colors, order);
      assert.equal(writes[0].defaultColor, "yellow");
      assert.equal(writes.length, 1);
      tab.display();
      assert.equal(
        grip(6).parentElement.querySelector(".rmk-expand").textContent,
        "黄色",
      );
      send("pointerdown", 6);
      send("pointermove", -1);
      send("pointerup", -1);
      await plugin.settingsWrite;
      assert.deepEqual(plugin.settings.colors, [
        "yellow",
        ...order.slice(0, -1),
      ]);
      assert.equal(writes.length, 2);
      plugin.onunload();
    },
  );
}
await test("点击、拖回、取消、失焦和退出设置都不改动排序", async () => {
  const { plugin, tab, writes, rows, send, grip } = await dragFixture(true);
  const doc = tab.containerEl.ownerDocument;
  for (const end of [
    "click",
    "return",
    "pointercancel",
    "Escape",
    "blur",
    "hide",
    "lost",
  ]) {
    send("pointerdown", 0);
    if (end !== "click") send("pointermove", 4);
    if (end === "return") send("pointermove", 0);
    if (end === "pointercancel") send("pointercancel", 4);
    if (end === "Escape") send("keydown", 4, { key: "Escape" });
    if (end === "blur")
      doc.defaultView.dispatchEvent(new doc.defaultView.Event("blur"));
    if (end === "hide") tab.hide();
    if (end === "lost")
      grip(0).dispatchEvent(
        Object.assign(new doc.defaultView.Event("lostpointercapture"), {
          pointerId: 5,
        }),
      );
    send("pointerup", end === "return" ? 0 : 4);
    await plugin.settingsWrite;
    assert.equal(writes.length, 0, end);
    assert.ok(!tab.cancelDrag);
    assert.ok(
      rows().every(
        (r) => !r.style.transform && !r.classList.contains("rmk-dragging"),
      ),
    );
  }
  plugin.onunload();
});
await test("仅手柄开始拖动，忽略右键和第二根手指，仅剩一色隐藏手柄", async () => {
  const { plugin, tab, writes, send, rows } = await dragFixture(true);
  send("pointerdown", 0, { button: 2 });
  send("pointerdown", 0, { isPrimary: false });
  assert.ok(!tab.cancelDrag);
  send("pointerdown", 0);
  send("pointermove", 5, { pointerId: 7 });
  send("pointerup", 5, { pointerId: 7 });
  assert.ok(tab.cancelDrag);
  send("pointerup", 0);
  assert.equal(writes.length, 0);
  for (const c of plugin.settings.colors.slice(1))
    await tab.containerEl.querySelector('[data-color="' + c + '"]').onclick();
  assert.equal(rows().length, 1);
  assert.equal(tab.containerEl.querySelectorAll(".rmk-grip").length, 0);
  plugin.onunload();
});
await test("隐藏的旧颜色仍能编辑并保留原色", async () => {
  const { plugin, view, Dialog, v } = fixture();
  plugin.loadData = async () => ({ colors: ["teal"] });
  await plugin.onload();
  const b = await plugin.open(view);
  b.mark([1, 3], "orange", "思考");
  await plugin.commit(b);
  const dlg = new Dialog(plugin, b, b.items[0]);
  dlg.contentEl = v.document.createElement("div");
  dlg.titleEl = v.document.createElement("h1");
  dlg.close = () => {};
  dlg.onOpen();
  assert.equal(dlg.contentEl.querySelectorAll(".readmark-dot").length, 1);
  assert.ok(dlg.contentEl.querySelector(".rmk-retained"));
  dlg.contentEl.querySelector("textarea").value = "保留";
  await dlg.contentEl.querySelector(".rmk-save").onclick();
  assert.equal(b.items[0].color, "orange");
  assert.equal(b.items[0].comment, "保留");
  plugin.onunload();
});
await test("新增自定义字段并修改、停用，跨会话设置保留", async () => {
  const { plugin, v } = fixture();
  let saved, tab;
  plugin.addSettingTab = (t) => (tab = t);
  plugin.saveData = async (d) => {
    saved = d;
  };
  await plugin.onload();
  tab.containerEl = v.document.createElement("div");
  tab.display();
  const get = (q) => tab.containerEl.querySelector(q);
  await get('[aria-label="添加属性"]').onclick();
  const name = get('[aria-label="第 5 项属性名"]');
  name.value = "位置";
  await name.oninput();
  const val = get('[aria-label="第 5 项默认值"]');
  val.value = "{{folder}}";
  await val.oninput();
  const off = get(".rmk-enabled");
  off.checked = false;
  await off.onchange();
  assert.equal(saved.fields.length, 5);
  assert.equal(saved.fields[0].enabled, false);
  assert.equal(saved.fields[4].value, "{{folder}}");
  assert.ok(get("pre").textContent.includes("位置"));
  const another = fixture().plugin;
  another.loadData = async () => saved;
  await another.onload();
  assert.deepEqual(another.settings.fields, saved.fields);
  another.onunload();
  await get('[aria-label="删除属性 · 位置"]').onclick();
  assert.equal(saved.fields.length, 4);
  plugin.onunload();
});
async function mobileFixture(mode = "preview", legacy = false) {
  const ctx = fixture("甲乙丙丁", true);
  const { plugin, view, v } = ctx;
  const win = v.document.defaultView,
    paint = new Map(),
    events = {},
    commands = {},
    cleanup = [];
  win.innerHeight = 760;
  const viewport = new win.EventTarget();
  win.visualViewport = viewport;
  viewport.height = 740;
  viewport.offsetTop = 0;
  win.CSS = legacy ? undefined : { highlights: paint };
  win.Highlight = legacy
    ? undefined
    : class {
        constructor(...r) {
          this.ranges = r;
        }
      };
  view.getMode = () => mode;
  view.containerEl.contains = (n) => v.root.contains(n);
  v.root.getBoundingClientRect = () => ({
    top: 0,
    left: 0,
    bottom: 540,
    width: 360,
    height: 540,
  });
  const create = v.document.createRange;
  v.document.createRange = () => ({
    ...create(),
    getClientRects: () => [
      { top: 40, bottom: 56, left: 20, height: 16, width: 22 },
    ],
  });
  const select = (i = 1, len = 2) => {
    v.document.getSelection = () => ({
      rangeCount: 1,
      isCollapsed: len === 0,
      anchorNode: v.root.firstChild,
      focusNode: v.root.firstChild,
      getRangeAt: () => v.range(i, i + len),
    });
    view.editor.somethingSelected = () => len > 0;
    view.editor.getCursor = (k) => (k === "from" ? i : i + len);
  };
  select();
  plugin.registerDomEvent = (node, name, cb) => {
    (events[name] ??= []).push(cb);
  };
  plugin.addCommand = (cmd) => (commands[cmd.id] = cmd.callback);
  plugin.register = (cb) => cleanup.push(cb);
  plugin.loadData = async () => ({
    opened: true,
    colors: ["rose", "teal"],
    defaultColor: "teal",
  });
  await plugin.onload();
  await plugin.sync();
  return {
    ...ctx,
    paint,
    events,
    commands,
    select,
    win,
    viewport,
    switchTo: async (next) => {
      mode = next;
      await plugin.sync();
    },
    close: () => {
      plugin.onunload();
      cleanup.forEach((cb) => cb());
    },
    emit: (name, params = {}) =>
      events[name].forEach((cb) => cb({ target: v.root, ...params })),
    wait: () => new Promise((r) => setTimeout(r, 215)),
  };
}
for (const mode of ["source", "preview"]) {
  await test(
    "移动端 " + mode + " · 触摸选字、拖动手柄、输入保留、高亮保存并切换视图",
    async () => {
      const {
        plugin,
        view,
        select,
        emit,
        wait,
        paint,
        files,
        errors,
        switchTo,
        close,
      } = await mobileFixture(mode);
      emit("touchend");
      select(2, 2);
      emit("selectionchange");
      await wait();
      assert.ok(plugin.touch.chip);
      assert.ok(!plugin.bar);
      await plugin.touch.chip.onclick();
      assert.equal(
        plugin.bar.querySelector(".rmk-touch-quote").textContent,
        "丙丁",
      );
      assert.equal(plugin.bar.querySelectorAll(".readmark-dot").length, 2);
      const box = plugin.bar.querySelector("textarea");
      select(0, 0);
      emit("selectionchange");
      plugin.bar.querySelector(".readmark-rose").onclick();
      box.value = "第一行\n第二行";
      await box.onkeydown(keyEvent());
      assert.equal(files.size, 0);
      emit("scroll");
      assert.equal(box.value, "第一行\n第二行");
      if (mode === "preview")
        assert.equal(
          paint.get("readmark-draft-rose").ranges[0].quote(),
          "丙丁",
        );
      await plugin.bar.querySelector(".rmk-save").onclick();
      assert.equal(plugin.bar, null);
      assert.equal(files.size, 1);
      const book = await plugin.open(view);
      assert.equal(book.items[0].quote, "丙丁");
      assert.equal(book.items[0].comment, "第一行\n第二行");
      await switchTo(mode === "source" ? "preview" : "source");
      assert.equal(display(reload(book), book.items[0].id), "丙丁");
      assert.equal(view.editor.getValue(), "甲乙丙丁");
      if (mode === "source")
        assert.equal(paint.get("readmark-rose").ranges[0].quote(), "丙丁");
      assert.deepEqual(errors, []);
      close();
    },
  );
  await test(
    "移动端 " + mode + " · 命令入口、软键盘视口变化、取消时零写入",
    async () => {
      const { plugin, commands, viewport, win, files, close } =
        await mobileFixture(mode);
      await commands["annotate-selection"]();
      assert.ok(plugin.bar.classList.contains("rmk-sheet"));
      const bar = plugin.bar;
      const box = bar.querySelector("textarea");
      box.value = "打字时不丢失";
      assert.equal(bar.style.getPropertyValue("--rmk-view-top"), "0px");
      assert.ok(!bar.classList.contains("rmk-compact"));
      viewport.height = 390;
      viewport.offsetTop = 12;
      viewport.dispatchEvent(new win.Event("resize"));
      assert.equal(bar.style.getPropertyValue("--rmk-view-top"), "12px");
      assert.equal(bar.style.getPropertyValue("--rmk-visible"), "390px");
      assert.ok(!bar.style.getPropertyValue("--rmk-keyboard"));
      assert.ok(bar.classList.contains("rmk-compact"));
      viewport.offsetTop = 76;
      viewport.dispatchEvent(new win.Event("scroll"));
      assert.equal(bar.style.getPropertyValue("--rmk-view-top"), "76px");
      viewport.offsetTop = -4;
      viewport.height = 740;
      viewport.dispatchEvent(new win.Event("resize"));
      assert.equal(bar.style.getPropertyValue("--rmk-view-top"), "0px");
      assert.ok(!bar.classList.contains("rmk-compact"));
      assert.equal(plugin.bar.querySelector("textarea").value, "打字时不丢失");
      plugin.bar.querySelector(".rmk-cancel").onclick();
      assert.equal(plugin.bar, null);
      assert.equal(files.size, 0);
      close();
    },
  );
}
await test("移动端无可视视口接口时仍靠顶部，并随窗口缩小切换紧凑布局", async () => {
  const { plugin, win, commands, close } = await mobileFixture();
  const viewport = win.visualViewport;
  win.visualViewport = undefined;
  await commands["annotate-selection"]();
  assert.equal(plugin.bar.style.getPropertyValue("--rmk-view-top"), "0px");
  assert.equal(plugin.bar.style.getPropertyValue("--rmk-visible"), "760px");
  win.innerHeight = 250;
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(plugin.bar.style.getPropertyValue("--rmk-visible"), "250px");
  assert.ok(plugin.bar.classList.contains("rmk-compact"));
  win.visualViewport = viewport;
  close();
});
await test("置顶只作用于批注框，打开前的批注入口仍避开已知键盘区域", async () => {
  const { plugin, viewport, win, emit, wait, close } =
    await mobileFixture("source");
  emit("touchend");
  await wait();
  viewport.height = 390;
  viewport.offsetTop = 12;
  viewport.dispatchEvent(new win.Event("resize"));
  assert.equal(
    plugin.touch.chip.style.getPropertyValue("--rmk-keyboard"),
    "358px",
  );
  await plugin.touch.chip.onclick();
  assert.ok(!plugin.touch.chip);
  assert.equal(plugin.bar.style.getPropertyValue("--rmk-view-top"), "12px");
  close();
});
await test("移动端不在切换后的视图或失效选区写入", async () => {
  const { plugin, files, errors, emit, wait, switchTo, close } =
    await mobileFixture();
  emit("selectionchange");
  await wait();
  const button = plugin.touch.chip;
  await switchTo("source");
  assert.ok(!plugin.touch.chip);
  await button.onclick();
  assert.equal(files.size, 0);
  assert.ok(!plugin.bar);
  assert.equal(errors.length, 1);
  close();
});
await test("移动端无 CSS 高亮接口，备用图层可预览、保存、切换并清除", async () => {
  const { plugin, view, commands, errors, switchTo, close } =
    await mobileFixture("preview", true);
  await commands["annotate-selection"]();
  assert.equal(plugin.draft.layer.children.length, 1);
  await plugin.bar.querySelector(".rmk-save").onclick();
  assert.equal(plugin.overlayLayer.children.length, 1);
  assert.equal(plugin.overlayLayer.firstChild.className, "rmk-teal");
  await switchTo("source");
  assert.equal(plugin.overlayLayer, null);
  await switchTo("preview");
  assert.equal(plugin.overlayLayer.children.length, 1);
  assert.equal(view.editor.getValue(), "甲乙丙丁");
  assert.deepEqual(errors, []);
  close();
});
await test("移动端空选区不误弹，关闭插件时清理待处理事件", async () => {
  const { plugin, select, emit, wait, close, v } = await mobileFixture();
  select(1, 0);
  emit("selectionchange");
  await wait();
  assert.ok(!plugin.touch.chip);
  select();
  emit("selectionchange");
  close();
  await wait();
  assert.ok(!v.document.querySelector(".rmk-touch-action"));
});
for (const mode of ["source", "preview"]) {
  await test(
    "移动端 " + mode + " · 原文在撰写期间被修改时拒绝写入并保留草稿",
    async () => {
      const { plugin, view, files, commands, errors, close } =
        await mobileFixture(mode);
      await commands["annotate-selection"]();
      plugin.bar.querySelector("textarea").value = "先留下这句话";
      view.editor.getValue = () => "新的正文";
      await plugin.bar.querySelector(".rmk-save").onclick();
      assert.equal(files.size, 0);
      assert.equal(plugin.bar.querySelector("textarea").value, "先留下这句话");
      assert.match(errors[0], /原文已经变化/);
      close();
    },
  );
  await test(
    "移动端 " + mode + " · 快速拖动后立刻点批注，采用最新选区",
    async () => {
      const { plugin, select, emit, wait, close } = await mobileFixture(mode);
      emit("selectionchange");
      await wait();
      select(0, 1);
      emit("selectionchange");
      await plugin.touch.chip.onclick();
      assert.equal(
        plugin.bar.querySelector(".rmk-touch-quote").textContent,
        "甲",
      );
      close();
    },
  );
}
await test("旧版内嵌浏览器可以生成批注标识并重新读取", async () => {
  const CompatBook = Function(
    "crypto",
    bundle.split("// ReadMark plugin integration")[0] + ";return Book",
  )({ getRandomValues: (a) => crypto.getRandomValues(a) });
  const b = new CompatBook("书.md", "文字");
  b.mark([0, 1], "red", "批注");
  assert.match(b.items[0].id, /^ann-[a-f0-9]{32}$/);
  assert.equal(reload(b).items[0].comment, "批注");
});
console.log("通过 " + c + " 项，临时模拟库 " + dir);
