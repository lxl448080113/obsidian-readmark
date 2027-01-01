// ReadMark plugin integration
const { Plugin, MarkdownView, Notice, Platform } = require("obsidian");

const { ItemView, Modal, setIcon, PluginSettingTab } = require("obsidian");
const PANEL = "readmark-panel";
function ui(root, tag, cls, label) {
  const x = root.ownerDocument.createElement(tag);
  if (cls) x.className = cls;
  if (label !== undefined) x.textContent = label;
  root.appendChild(x);
  return x;
}
function icon(root, name, title, act) {
  const el = ui(root, "button", "clickable-icon");
  setIcon(el, name);
  el.title = title;
  el.setAttribute("aria-label", title);
  el.onclick = (e) => {
    e.stopPropagation();
    Promise.resolve()
      .then(act)
      .catch((e) => new Notice(e.message));
  };
  return el;
}
// A single picker for the floating composer and sidebar dialog.
// The chosen color is draft state until an explicit save.
function composer(
  root,
  {
    colors = DEFAULT_COLORS,
    color = "yellow",
    text = "",
    save,
    cancel,
    onColor,
    modal = false,
    touch = !!Platform?.isMobile,
  },
) {
  const panel = ui(root, "div", "rmk-compose");
  const row = ui(panel, "div", "rmk-picker");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "高亮颜色");
  const retained = colors.includes(color)
    ? null
    : ui(
        panel,
        "div",
        "rmk-retained",
        "保留原色 · " + PALETTE[color][0] + "，可点选上方颜色更换",
      );
  const buttons = colors.map((c) => {
    const btn = ui(row, "button", "readmark-dot readmark-" + c);
    btn.type = "button";
    btn.title = PALETTE[c][0];
    btn.setAttribute("aria-label", btn.title);
    btn.style.setProperty("background", PALETTE[c][1], "important");
    btn.onmousedown = (e) => e.preventDefault();
    btn.onclick = () => {
      retained?.remove();
      color = c;
      refresh();
      onColor?.(c);
      if (!touch) box.focus({ preventScroll: true });
    };
    return btn;
  });
  function refresh() {
    buttons.forEach((btn, i) => {
      const yes = colors[i] === color;
      btn.setAttribute("aria-pressed", String(yes));
      btn.classList.toggle("rmk-chosen", yes);
      btn.textContent = yes ? "✓" : "";
    });
  }
  refresh();
  const box = ui(panel, "textarea", "rmk-input");
  box.rows = modal ? 5 : 2;
  box.value = text;
  box.placeholder = "写下想法，留空只高亮";
  box.setAttribute("aria-label", "批注内容");
  const foot = ui(panel, "div", "rmk-foot");
  if (touch) {
    const exit = ui(foot, "button", "rmk-cancel", "取消");
    exit.type = "button";
    exit.onclick = cancel;
  } else ui(foot, "span", "rmk-tip", "回车保存 · Shift + 回车换行");
  const ok = ui(foot, "button", "mod-cta rmk-save", "保存");
  ok.type = "button";
  let composing = false;
  box.addEventListener("compositionstart", () => {
    composing = true;
  });
  box.addEventListener("compositionend", () => {
    composing = false;
  });
  ok.onclick = async () => {
    if (ok.disabled || composing) return;
    ok.disabled = true;
    try {
      await save(color, box.value.trim());
    } catch (error) {
      new Notice(error.message);
    } finally {
      ok.disabled = false;
    }
  };
  box.onkeydown = (e) => {
    e.stopPropagation();
    if (composing || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
      return;
    }
    if (!touch && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) return ok.onclick();
    }
  };
  return box;
}
class CommentDialog extends (Modal || class {}) {
  constructor(host, b, r) {
    super(host.app);
    this.host = host;
    this.b = b;
    this.r = r;
  }
  onOpen() {
    const { b, r, host, contentEl: root } = this;
    this.titleEl.textContent = "编辑批注";
    ui(root, "div", "rmk-snippet rmk-" + r.color, r.quote);
    const input = composer(root, {
      modal: true,
      colors: host.settings.colors,
      color: r.color,
      text: r.comment,
      cancel: () => this.close(),
      save: async (color, comment) => {
        const item = b.items.find((x) => x.id === r.id);
        if (!item) return;
        b.setComment(item.id, color, comment);
        if (await host.commit(b)) this.close();
      },
    });
    if (!Platform?.isMobile) input.focus();
  }
}
class AnnotationView extends (ItemView || class {}) {
  constructor(leaf, host) {
    super(leaf);
    this.host = host;
    this.all = false;
    this.query = "";
    this.token = 0;
  }
  getViewType() {
    return PANEL;
  }
  getDisplayText() {
    return "批注";
  }
  getIcon() {
    return "message-square-text";
  }
  async onOpen() {
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.add("rmk-root");
    const top = ui(root, "div", "rmk-top");
    this.tabs = ["当前笔记", "全部批注"].map((s, i) => {
      let t = ui(top, "button", "rmk-tab", s);
      t.onclick = () => {
        this.all = !!i;
        this.query = "";
        this.input.value = "";
        this.render();
      };
      return t;
    });
    this.input = ui(root, "input", "rmk-search");
    this.input.type = "search";
    this.input.placeholder = "搜索摘录或想法";
    this.input.oninput = () => {
      this.query = this.input.value.trim().toLowerCase();
      this.render();
    };
    this.info = ui(root, "div", "rmk-info");
    this.list = ui(root, "div", "rmk-list");
    this.host.panel = this;
    this.render();
  }
  async onClose() {
    if (this.host.panel === this) this.host.panel = null;
  }
  async render() {
    const token = ++this.token;
    this.tabs.forEach((el, i) =>
      el.classList.toggle("is-active", this.all === !!i),
    );
    const h = this.host;
    let books = [];
    const current = h.active()?.file?.path;
    if (this.all) {
      for (const f of h.app.vault
        .getMarkdownFiles()
        .filter((f) => f.path.endsWith("-批注.md"))) {
        const path = f.path.replace(/-批注\.md$/, ".md");
        try {
          if (!h.books.has(path)) {
            const src = h.app.vault.getAbstractFileByPath(path);
            if (!src) continue;
            const [raw, md] = await Promise.all([
              h.app.vault.read(src),
              h.app.vault.read(f),
            ]);
            if (token !== this.token) return;
            if (!h.books.has(path))
              h.books.set(
                path,
                new Book(path, raw.replace(/\r\n?/g, "\n"), md),
              );
          }
          books.push(h.books.get(path));
        } catch {}
      }
    } else if (h.books.has(current)) books.push(h.books.get(current));
    if (token !== this.token) return;
    const top = this.list.scrollTop;
    this.list.replaceChildren();
    let total = 0;
    for (const b of books) {
      let marks;
      try {
        marks = b.marks();
      } catch {
        marks = b.items.map((r) => ({ r, at: null }));
      }
      marks.sort((a, b) => (a.at?.[0] ?? Infinity) - (b.at?.[0] ?? Infinity));
      for (const { r, at } of marks) {
        if (
          ![b.path, r.quote, r.comment]
            .join(" ")
            .toLowerCase()
            .includes(this.query)
        )
          continue;
        total++;
        const card = ui(this.list, "div", "rmk-card rmk-" + r.color);
        card.dataset.key = r.id;
        card.tabIndex = 0;
        const row = ui(card, "div", "rmk-row");
        if (this.all)
          ui(row, "span", "rmk-name", b.path.split("/").pop().slice(0, -3));
        else
          ui(
            row,
            "span",
            "rmk-name",
            new Date(r.createdAt).toLocaleTimeString("zh-CN", {
              hour: "2-digit",
              minute: "2-digit",
            }),
          );
        if (!at) ui(row, "span", "rmk-warn", "定位失效");
        icon(row, "pencil", "编辑批注", () =>
          new CommentDialog(h, b, r).open(),
        );
        icon(row, "trash-2", "移除批注", () => {
          if (!card.querySelector(".rmk-confirm")) {
            const confirm = ui(
              card,
              "button",
              "rmk-confirm",
              "确认移除这条批注",
            );
            confirm.onclick = async (e) => {
              e.stopPropagation();
              b.remove(r.id);
              await h.commit(b);
            };
          }
        });
        ui(card, "div", "rmk-quote", r.quote);
        if (r.comment) ui(card, "div", "rmk-comment", r.comment);
        card.onclick = () => h.jump(b, r.id).catch((e) => h.warn(e));
        card.onkeydown = (e) => {
          if (e.target === card && e.key === "Enter") card.click();
        };
      }
    }
    this.info.textContent =
      (this.all
        ? "全部笔记"
        : current?.split("/").pop().slice(0, -3) || "当前笔记") +
      "  ·  " +
      total +
      " 条";
    if (!total)
      ui(
        this.list,
        "div",
        "rmk-empty",
        this.query
          ? "没有匹配的批注"
          : "选中文字，选色后写下想法。回车保存，留空只高亮。",
      );
    this.list.scrollTop = top;
    this.focusCard(h.focusId, false);
  }
  focusCard(id, reveal) {
    for (const card of this.list.querySelectorAll(".rmk-card")) {
      const yes = card.dataset.key === id;
      card.classList.toggle("rmk-active", yes);
      if (yes && reveal) card.scrollIntoView({ block: "nearest" });
    }
  }
}

const { Decoration, ViewPlugin } = require("@codemirror/view");
const { StateEffect } = require("@codemirror/state");
const redraw = StateEffect.define();
module.exports = class ReadMark extends Plugin {
  settings = settingsFrom();
  async revealPanel() {
    let leaf = this.app.workspace.getLeavesOfType(PANEL)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) return;
      await leaf.setViewState({ type: PANEL, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    await this.sync();
  }
  async commit(b) {
    await this.flush(b);
    await this.sync();
    return !b.retired && b.prev === b.md;
  }
  async jump(b, id) {
    const w = this.app.workspace;
    const target = this.app.vault.getAbstractFileByPath(b.path);
    if (!target) return;
    let v = this.active();
    if (v?.file?.path !== b.path) {
      const leaf = w.getMostRecentLeaf() || w.getLeaf("tab");
      await leaf.openFile(target);
      v = leaf.view;
    }
    if (!v?.file || v.file.path !== b.path) return;
    if (this.touch) w.rightSplit?.collapse?.();
    this.lastSource = b.path;
    this.focusId = id;
    this.panel?.focusCard(id, true);
    const entry = b.marks().find((x) => x.r.id === id);
    if (!entry?.at) {
      new Notice("这段文字已变动，保留了原摘录");
      return;
    }
    const p = project(b.raw);
    if (v.getMode() === "source") {
      const runs = segments(p, ...entry.at);
      const from = v.editor.offsetToPos(runs[0].from),
        to = v.editor.offsetToPos(runs.at(-1).to);
      v.editor.setSelection(from, to);
      v.editor.scrollIntoView({ from, to }, true);
      return;
    }
    for (let i = 0; i < 8; i++) {
      const root = v.containerEl.querySelector(".markdown-preview-view");
      if (root) {
        const d = domIndex(root);
        const rg = toDOM(p, d, ...entry.at);
        if (rg) {
          rg.startContainer.parentElement.scrollIntoView({
            block: "center",
            behavior: "smooth",
          });
          const win = root.ownerDocument.defaultView;
          if (!hasHighlights(win)) {
            await this.sync();
            return;
          }
          const flash = new win.Highlight(rg);
          win.CSS.highlights.set("readmark-focus", flash);
          setTimeout(() => {
            if (win.CSS.highlights.get("readmark-focus") === flash)
              win.CSS.highlights.delete("readmark-focus");
          }, 900);
          return;
        }
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    new Notice("当前段落未渲染，暂时不能跳转");
  }
  pick(v, e) {
    const book = this.books.get(v.file.path);
    let id = null;
    try {
      if (book && v.getMode() === "source") {
        // A caret can be just outside the last character or inside a nearby
        // mark when clicking whitespace. Use the actual decoration element.
        id =
          e.target
            ?.closest?.("[data-readmark-id]")
            ?.getAttribute("data-readmark-id") || null;
      } else if (book) {
        const root = v.containerEl.querySelector(".markdown-preview-view");
        if (root?.contains(e.target)) {
          const p = project(book.raw),
            d = domIndex(root);
          for (const { r, at } of book.marks()) {
            if (!at) continue;
            const rg = toDOM(p, d, ...at);
            if (!rg) continue;
            const rects = rg.getClientRects();
            if (
              Array.from(rects).some(
                (q) =>
                  e.clientX >= q.left &&
                  e.clientX < q.right &&
                  e.clientY >= q.top &&
                  e.clientY < q.bottom,
              )
            ) {
              id = r.id;
              break;
            }
          }
        }
      }
    } catch {
      /* Unavailable layout must not leave an old card selected. */
    }
    this.focusId = id;
    this.panel?.focusCard(id, !!id);
  }
  async persistSettings(next) {
    const write = this.settingsWrite.then(async () => {
      const normalized = settingsFrom({
        ...next,
        opened: this.settings.opened || next.opened,
      });
      await this.saveData(normalized);
      this.settings = normalized;
    });
    this.settingsWrite = write.catch(() => {});
    return write;
  }
  async onload() {
    this.settingsWrite = Promise.resolve();
    const saved = await this.loadData?.();
    try {
      this.settings = settingsFrom(saved);
    } catch (e) {
      this.settings = settingsFrom({ opened: true });
      new Notice("设置读取失败，暂用默认值 · " + e.message);
    }
    if (this.addSettingTab) this.addSettingTab(new ReadMarkSettings(this));
    this.books = new Map();
    this.pending = new Map();
    this.timers = new Map();
    this.paints = new Map();
    this.saves = Promise.resolve();
    this.stopped = false;
    const host = this;
    const doc = this.app.workspace.containerEl?.ownerDocument ?? document;
    if (Platform?.isMobile) this.touch = new TouchSelection(this, doc);
    if (this.registerView) {
      this.registerView(PANEL, (leaf) => new AnnotationView(leaf, this));
      this.addRibbonIcon(
        "message-square-text",
        "行间（ReadMark） · 打开批注栏",
        () => this.revealPanel(),
      );
      this.addCommand({
        id: "open-panel",
        name: "打开批注栏",
        callback: () => this.revealPanel(),
      });
      this.app.workspace.onLayoutReady(async () => {
        if (
          !this.stopped &&
          !this.app.workspace.getLeavesOfType(PANEL).length &&
          !this.touch &&
          !this.settings.opened
        ) {
          await this.revealPanel();
          await this.persistSettings({ ...this.settings, opened: true }).catch(
            (e) => this.warn(e),
          );
        }
      });
    }
    this.registerEditorExtension(
      ViewPlugin.fromClass(
        class {
          constructor(view) {
            this.decorations = Decoration.none;
            this.update({ view, state: view.state, docChanged: false });
          }
          update(update) {
            if (update.selectionSet || update.docChanged) host.touch?.queue();
            if (
              !update.docChanged &&
              update.transactions &&
              !update.transactions.some((t) =>
                t.effects.some((e) => e.is(redraw)),
              )
            )
              return;
            this.decorations = Decoration.none;
            try {
              const v = host.active();
              if (
                !v ||
                !v.containerEl.contains(update.view.dom) ||
                v.getMode() !== "source"
              )
                return;
              const book = host.books.get(v.file.path);
              if (!book) return;
              const current = update.state.doc.toString();
              if (
                update.docChanged &&
                book.raw === update.startState.doc.toString()
              ) {
                const existing = book.items;
                book.transact(current, update.changes);
                if (book.items !== existing) host.schedule(book);
              }
              if (book.raw !== current) return;
              if (!book.items.length && host.draft?.book !== book) return;
              const p = project(current),
                out = [];
              // A CM mark stays visible after the editor loses native selection.
              const d = host.draft;
              const pending =
                d?.mode === "source" &&
                d.view === v &&
                d.book === book &&
                d.rev === current
                  ? d.at
                  : null;
              for (const { r, at } of book.marks())
                if (at) {
                  if (pending && at[0] === pending[0] && at[1] === pending[1])
                    continue;
                  for (const { from, to } of segments(p, ...at))
                    out.push(
                      Decoration.mark({
                        class: "readmark-" + r.color,
                        attributes: {
                          title: r.comment,
                          "data-readmark-id": r.id,
                        },
                      }).range(from, to),
                    );
                }
              if (pending) {
                for (const { from, to } of segments(p, ...pending))
                  out.push(
                    Decoration.mark({
                      class: "readmark-draft-" + d.color,
                    }).range(from, to),
                  );
              }
              this.decorations = Decoration.set(out, true);
            } catch (err) {
              host.warn(err);
            }
          }
        },
        { decorations: (v) => v.decorations },
      ),
    );
    const refresh = () => {
      if (this.stopped) return;
      clearTimeout(this.tick);
      this.tick = setTimeout(() => this.sync().catch((e) => this.warn(e)), 80);
    };
    this.register(() => clearTimeout(this.tick));
    for (const event of ["file-open", "active-leaf-change", "layout-change"])
      this.registerEvent(this.app.workspace.on(event, refresh));
    const vault = this.app.vault;
    if (vault.on) {
      const removed = (path) => {
        if (this.forgetPath(path)) refresh();
      };
      this.registerEvent(vault.on("delete", (file) => removed(file.path)));
      this.registerEvent(vault.on("rename", (file, old) => removed(old)));
    }
    this.registerMarkdownPostProcessor(() => {
      refresh();
    });
    if (!this.touch) {
      this.registerDomEvent(doc, "mousedown", (e) => {
        clearTimeout(this.selectionTimer);
        if (!this.bar?.contains(e.target)) this.closeBar();
      });
      this.registerDomEvent(doc, "mouseup", (e) => {
        if (e.button !== 0 || this.bar?.contains(e.target)) return;
        const v = this.active();
        if (!v || !v.containerEl.contains(e.target)) return;
        // A mode toggle is inside the Markdown leaf, but is not a selection.
        const mode = v.getMode(),
          file = v.file;
        if (
          !e.target?.closest?.(
            mode === "source" ? ".cm-editor" : ".markdown-preview-view",
          )
        )
          return;
        const pos = [e.clientX, e.clientY];
        this.pick(v, e);
        clearTimeout(this.selectionTimer);
        this.selectionTimer = setTimeout(() => {
          if (v === this.active() && file === v.file && mode === v.getMode())
            this.show(v, pos).catch((e) => this.warn(e));
        }, 30);
      });
    }
    this.app.workspace.onLayoutReady(refresh);
    this.registerDomEvent(doc, "keydown", (e) => {
      if (e.key === "Escape" && !e.isComposing) this.closeBar();
    });
    this.registerDomEvent(
      doc,
      "scroll",
      (e) => {
        if (
          this.touch ||
          !this.bar ||
          this.bar.contains(e.target) ||
          this.panel?.contentEl?.contains(e.target)
        )
          return;
        if (!this.bar.querySelector("textarea")?.value) this.closeBar();
      },
      true,
    );
  }
  warn(e) {
    const msg = e.message || String(e);
    if (this.lastWarn !== msg || Date.now() - this.lastTime > 3000)
      new Notice("行间（ReadMark） · " + msg);
    this.lastWarn = msg;
    this.lastTime = Date.now();
  }
  active() {
    const current = this.app.workspace.getActiveViewOfType(MarkdownView);
    const v = current || this.app.workspace.getMostRecentLeaf?.()?.view;
    if (!current && !(v instanceof MarkdownView)) return;
    if (
      !this.stopped &&
      v?.file?.extension === "md" &&
      !v.file.path.endsWith("-批注.md")
    )
      return v;
  }
  forgetPath(path) {
    const under = (p) => p === path || p.startsWith(path + "/");
    let dirty = false;
    for (const [src, b] of this.books) {
      if (!under(b.file) && !under(src)) continue;
      clearTimeout(this.timers.get(b));
      this.timers.delete(b);
      this.books.delete(src);
      b.retired = true;
      dirty = true;
      if (this.lastSource === src || this.active()?.file?.path === src) {
        this.focusId = null;
        this.clear();
        this.closeBar();
        this.panel?.focusCard(null, false);
      }
    }
    for (const [src, job] of this.pending) {
      if (under(src) || under(src.slice(0, -3) + "-批注.md")) {
        job.cancelled = true;
        this.pending.delete(src);
        dirty = true;
      }
    }
    if (dirty) this.panel?.render();
    return dirty;
  }
  async open(v) {
    const src = v.file,
      path = src.path;
    const cached = this.books.get(path);
    if (cached) {
      if (
        cached.prev === null ||
        this.app.vault.getAbstractFileByPath(cached.file)
      )
        return cached;
      this.forgetPath(cached.file);
    }
    if (!this.pending.has(path)) {
      const work = (async () => {
        const vault = this.app.vault,
          side = vault.getAbstractFileByPath(path.slice(0, -3) + "-批注.md");
        const saved = side ? await vault.read(side) : null;
        const text = (await vault.read(src)).replace(/\r\n?/g, "\n");
        if (work.cancelled) return null;
        invariant(v.file === src && src.path === path, "已切换文件");
        const b = new Book(
          path,
          v.getMode() === "source" ? v.editor.getValue() : text,
          saved,
          () => this.settings.fields,
        );
        if (this.stopped) return null;
        this.books.set(path, b);
        return b;
      })().finally(() => {
        if (this.pending.get(path) === work) this.pending.delete(path);
      });
      this.pending.set(path, work);
    }
    return this.pending.get(path);
  }
  schedule(b) {
    clearTimeout(this.timers.get(b));
    this.timers.set(
      b,
      setTimeout(() => this.flush(b), 250),
    );
  }
  flush(b) {
    clearTimeout(this.timers.get(b));
    this.timers.delete(b);
    this.saves = this.saves
      .then(() =>
        b.retired
          ? undefined
          : b.save(async (file, old, md) => {
              const vault = this.app.vault;
              invariant(
                vault.getAbstractFileByPath(b.path),
                "原文已更名或删除，已停止保存",
              );
              const f = vault.getAbstractFileByPath(file);
              if (old === null) {
                invariant(!f, "同名文件已存在，已停止写入");
                await vault.create(file, md);
              } else {
                if (!f) {
                  this.forgetPath(file);
                  if (!this.stopped) await this.sync();
                  return;
                }
                await vault.process(f, (current) => {
                  invariant(
                    current === old,
                    "批注文件已被外部修改，未覆盖。请备份后重载",
                  );
                  return md;
                });
              }
            }),
      )
      .catch((e) => this.warn(e));
    this.saves.then(() => this.panel?.render());
    return this.saves;
  }
  redrawFallback() {
    if (
      this.overlayFrame ||
      this.stopped ||
      (!this.overlayData && !this.draft?.layer)
    )
      return;
    const win = this.touch?.win || this.draft?.win;
    if (!win?.requestAnimationFrame) return;
    this.overlayFrame = win.requestAnimationFrame(() => {
      this.overlayFrame = null;
      if (this.stopped) return;
      const data = this.overlayData;
      if (data) {
        this.overlayLayer?.remove();
        this.overlayLayer = overlay(data.root, data.groups);
      }
      if (this.draft?.layer) this.previewDraft(this.draft.range);
    });
  }
  clear() {
    this.overlayLayer?.remove();
    this.overlayLayer = null;
    this.overlayData = null;
    for (const [win, names] of this.paints)
      for (const n of names) win.CSS.highlights.delete(n);
    this.paints.clear();
  }
  async sync() {
    this.clear();
    const v = this.active();
    if (this.touch?.snapshot && !this.touch.valid(v)) this.touch.reset();
    const draft = this.draft;
    if (
      draft &&
      (v !== draft.view ||
        v.file?.path !== draft.book.path ||
        v.getMode() !== draft.mode)
    )
      this.closeBar();
    if (this.lastSource !== v?.file?.path) {
      if (this.lastSource !== undefined) this.focusId = null;
      this.lastSource = v?.file?.path;
    }
    if (!v) {
      this.panel?.render();
      return;
    }
    const b = await this.open(v);
    if (!b || this.active() !== v || v.file.path !== b.path) return;
    this.panel?.render();
    if (v.getMode() === "source") {
      if (v.editor.getValue() !== b.raw) b.raw = v.editor.getValue();
      v.editor.cm?.dispatch({ effects: redraw.of(true) });
      return;
    }
    const activeDraft = this.draft;
    if (!b.items.length && !activeDraft) return;
    const root = v.containerEl.querySelector(".markdown-preview-view");
    if (!root) {
      this.previewDraft(null);
      return;
    }
    const win = root.ownerDocument.defaultView,
      p = project(b.raw),
      d = domIndex(root);
    if (activeDraft) {
      if (activeDraft.book !== b || activeDraft.rev !== b.raw) this.closeBar();
      else {
        activeDraft.range = toDOM(p, d, ...activeDraft.at);
        this.previewDraft(activeDraft.range);
      }
    }
    const byColor = new Map();
    for (const { r, at } of b.marks()) {
      if (!at) continue;
      const rg = toDOM(p, d, ...at);
      if (!rg) continue;
      if (!byColor.has(r.color)) byColor.set(r.color, []);
      byColor.get(r.color).push(rg);
    }
    this.clear();
    if (!hasHighlights(win)) {
      this.overlayData = { root, groups: byColor };
      this.overlayLayer = overlay(root, byColor);
      return;
    }
    const names = [];
    this.paints.set(win, names);
    for (const [color, ranges] of byColor) {
      const key = "readmark-" + color;
      win.CSS.highlights.set(key, new win.Highlight(...ranges));
      names.push(key);
    }
  }
  redrawEditorDraft(d) {
    if (d.view.getMode() === "source" && d.view.file?.path === d.book.path)
      d.view.editor.cm?.dispatch({ effects: redraw.of(true) });
  }
  // Both views share the same draft. Only the reader owns CSS highlights.
  previewDraft(range) {
    const d = this.draft;
    if (!d) return;
    if (d.mode === "source") return this.redrawEditorDraft(d);
    const win = d.win,
      registry = win.CSS?.highlights;
    if (!hasHighlights(win)) {
      d.layer?.remove();
      d.layer = null;
      if (range)
        d.layer = overlay(
          d.view.containerEl.querySelector(".markdown-preview-view"),
          [[d.color, [range]]],
        );
      return;
    }
    if (d.key) registry.delete(d.key);
    d.key = null;
    if (!range) return;
    const h = new win.Highlight(range);
    h.priority = 1;
    d.key = "readmark-draft-" + d.color;
    registry.set(d.key, h);
  }
  closeBar() {
    const d = this.draft;
    d?.layer?.remove();
    if (d?.key) d.win.CSS.highlights.delete(d.key);
    this.draft = null;
    this.bar?.remove();
    this.bar = null;
    if (d?.mode === "source" && !this.stopped) this.redrawEditorDraft(d);
  }
  async show(v, [x, y], snapshot = null) {
    const b = await this.open(v);
    if (!b || this.active() !== v || v.file.path !== b.path) return;
    const doc = v.containerEl.ownerDocument;
    let at, range;
    if (snapshot) {
      invariant(
        this.touch.valid(v, snapshot) && snapshot.book === b,
        "选区已经过期，请重新选择正文",
      );
      at = snapshot.at;
      range = snapshot.range;
      if (range)
        range = toDOM(
          project(b.raw),
          domIndex(v.containerEl.querySelector(".markdown-preview-view")),
          ...at,
        );
      invariant(
        snapshot.mode === "source" || range,
        "请在当前页面重新选择正文",
      );
    } else if (v.getMode() === "source") {
      const e = v.editor;
      if (!e.somethingSelected()) return;
      invariant(b.raw === e.getValue(), "等待文档同步后请重新选择");
      at = fromSource(
        project(b.raw),
        e.posToOffset(e.getCursor("from")),
        e.posToOffset(e.getCursor("to")),
      );
    } else {
      const s = doc.getSelection(),
        root = v.containerEl.querySelector(".markdown-preview-view");
      if (
        !s?.rangeCount ||
        s.isCollapsed ||
        !root?.contains(s.anchorNode) ||
        !root.contains(s.focusNode)
      )
        return;
      const p = project(b.raw),
        d = domIndex(root);
      at = fromDOM(p, d, s.getRangeAt(0));
      range = toDOM(p, d, ...at);
      invariant(range, "当前段落无法定位，请重新选择正文");
    }
    const initialMode = v.getMode(),
      originalFile = v.file,
      rev = b.raw,
      old = b.marks().find((x) => x.at && String(x.at) === String(at))?.r;
    this.closeBar();
    const bar = (this.bar = ui(doc.body, "div", "readmark-toolbar"));
    bar.setAttribute("role", "dialog");
    bar.setAttribute("aria-label", "标注选中文字");
    const cancel = () => {
      if (this.bar === bar) this.closeBar();
    };
    const color = old?.color ?? this.settings.defaultColor;
    this.draft = {
      win: doc.defaultView,
      view: v,
      mode: initialMode,
      book: b,
      rev,
      at,
      color,
      range,
    };
    if (this.touch) {
      bar.classList.add("rmk-sheet");
      ui(bar, "div", "rmk-touch-quote", project(b.raw).text.slice(...at));
      this.touch.fit();
    }
    this.previewDraft(range);
    composer(bar, {
      colors: this.settings.colors,
      color,
      text: old?.comment || "",
      cancel,
      onColor: (c) => {
        if (this.bar !== bar || !this.draft) return;
        this.draft.color = c;
        this.previewDraft(this.draft.range);
      },
      save: async (color, comment) => {
        // A sync or an editor transaction may have arrived while typing.
        const currentText =
          this.touch && initialMode !== "source"
            ? (await this.app.vault.read(originalFile)).replace(/\r\n?/g, "\n")
            : initialMode === "source"
              ? v.editor.getValue()
              : rev;
        invariant(
          this.bar === bar &&
            currentText === rev &&
            v.file === originalFile &&
            b.raw === rev &&
            v === this.active() &&
            v.file.path === b.path &&
            v.getMode() === initialMode,
          "原文已经变化，请重新选择",
        );
        if (b.retired) return;
        const id = b.mark(at, color, comment);
        this.focusId = id;
        if (await this.commit(b)) {
          cancel();
          this.panel?.focusCard(id, true);
          if (
            v === this.active() &&
            b.raw === rev &&
            initialMode === v.getMode()
          ) {
            if (v.getMode() === "source") {
              const editor = v.editor;
              if (editor.somethingSelected())
                editor.setCursor?.(editor.getCursor("to"));
            } else doc.getSelection()?.removeAllRanges?.();
          }
        }
      },
    });
    if (this.touch) return;
    const w = doc.defaultView,
      ww = w.innerWidth || 1024,
      wh = w.innerHeight || 768;
    const width = bar.offsetWidth || 304,
      height = bar.offsetHeight || 160;
    const clamp = (n, max) => Math.max(8, Math.min(n, max - 8));
    const position = {
      left: clamp(x - width / 2, ww - width) + "px",
      top:
        clamp(y + height + 26 < wh ? y + 22 : y - height - 22, wh - height) +
        "px",
    };
    if (bar.setCssStyles) bar.setCssStyles(position);
    else Object.assign(bar.style, position);
  }
  onunload() {
    clearTimeout(this.selectionTimer);
    this.stopped = true;
    this.touch?.reset();
    this.closeBar();
    this.clear();
    clearTimeout(this.tick);
    for (const b of this.timers.keys()) this.flush(b);
  }
};
