// Touch selection handles move after touchend on both WebKit and Android.
// Capture the range before the note loses focus. Never re-read it from the sheet.
class TouchSelection {
  constructor(host, doc) {
    this.host = host;
    this.doc = doc;
    const win = doc.defaultView;
    this.win = win;
    const listen = (event, fn, options) =>
      host.registerDomEvent(doc, event, fn, options);
    listen("selectionchange", () => this.queue());
    listen("touchend", () => this.queue(), { passive: true });
    listen("click", (e) => {
      const v = host.active();
      if (!host.bar && v?.containerEl.contains(e.target)) {
        host.pick(v, e);
        this.queue();
      }
    });
    const resize = () => {
      this.fit();
      host.redrawFallback();
    };
    const onScroll = () => host.redrawFallback();
    win.addEventListener("resize", resize);
    win.visualViewport?.addEventListener("resize", resize);
    win.visualViewport?.addEventListener("scroll", resize);
    listen("scroll", onScroll, true);
    host.register(() => {
      this.reset();
      win.removeEventListener("resize", resize);
      win.visualViewport?.removeEventListener("resize", resize);
      win.visualViewport?.removeEventListener("scroll", resize);
    });
    host.addCommand?.({
      id: "annotate-selection",
      name: "批注选中文字",
      callback: () => this.begin(true),
    });
  }
  fit() {
    const element = this.host.bar || this.chip;
    if (!element) return;
    const w = this.win,
      view = w.visualViewport;
    const height = view?.height || w.innerHeight || 640;
    const top = Math.max(0, view?.offsetTop || 0);
    if (this.host.bar) {
      // The IME can cover the WebView without resizing it. Anchor the
      // composer to the visible top, even when no keyboard inset is reported.
      element.style.setProperty("--rmk-view-top", top + "px");
      element.style.setProperty("--rmk-visible", height + "px");
      element.classList.toggle("rmk-compact", height <= 440);
    } else {
      const inset = Math.max(0, (w.innerHeight || height) - height - top);
      element.style.setProperty("--rmk-keyboard", inset + "px");
    }
  }
  reset() {
    clearTimeout(this.timer);
    this.serial = (this.serial || 0) + 1;
    this.chip?.remove();
    this.chip = null;
    this.snapshot = null;
  }
  valid(v, s = this.snapshot) {
    return (
      !!s &&
      s.view === v &&
      s.file === v?.file &&
      s.mode === v.getMode() &&
      s.book.raw === s.rev &&
      !s.book.retired &&
      (s.mode !== "source" || v.editor.getValue() === s.rev)
    );
  }
  queue() {
    if (this.host.bar || this.host.stopped || this.opening) return;
    clearTimeout(this.timer);
    const seq = (this.serial = (this.serial || 0) + 1);
    this.timer = setTimeout(() => this.capture(seq, false), 170);
  }
  async capture(seq, explicit) {
    const host = this.host,
      v = host.active();
    if (!v || host.stopped || host.bar) return this.reset();
    const mode = v.getMode(),
      file = v.file;
    try {
      const b = await host.open(v);
      if (seq !== this.serial || host.stopped || host.bar) return;
      if (!b || v !== host.active() || v.file !== file || v.getMode() !== mode)
        return this.reset();
      let at, range;
      if (mode === "source") {
        const e = v.editor;
        if (!e.somethingSelected()) return this.reset();
        invariant(e.getValue() === b.raw, "原文正在更新，请重新选字");
        at = fromSource(
          project(b.raw),
          e.posToOffset(e.getCursor("from")),
          e.posToOffset(e.getCursor("to")),
        );
      } else {
        const s = this.doc.getSelection(),
          root = v.containerEl.querySelector(".markdown-preview-view");
        if (
          !s?.rangeCount ||
          s.isCollapsed ||
          !root?.contains(s.anchorNode) ||
          !root.contains(s.focusNode)
        )
          return this.reset();
        const p = project(b.raw),
          d = domIndex(root);
        at = fromDOM(p, d, s.getRangeAt(0));
        range = toDOM(p, d, ...at);
        invariant(range, "当前段落暂时无法定位");
      }
      this.snapshot = { at, range, view: v, book: b, mode, file, rev: b.raw };
      if (!this.chip) {
        const btn = (this.chip = ui(
          this.doc.body,
          "button",
          "rmk-touch-action",
          "批注",
        ));
        btn.type = "button";
        btn.setAttribute("aria-label", "批注选中文字");
        btn.onpointerdown = btn.onmousedown = (e) => e.preventDefault();
        btn.onclick = () => this.begin(false);
      }
      this.fit();
      return this.snapshot;
    } catch (e) {
      this.reset();
      if (explicit) throw e;
    }
  }
  async begin(explicit) {
    if (this.host.bar || this.opening) return;
    this.opening = true;
    try {
      clearTimeout(this.timer);
      const seq = (this.serial = (this.serial || 0) + 1);
      // A handle may have just moved, before the debounce completed.
      // Recheck live selection on tap, but keep the snapshot if focus
      // moved to the button and the native selection disappeared.
      const v = this.host.active(),
        selection = this.doc.getSelection();
      const live =
        v?.getMode() === "source"
          ? v.editor.somethingSelected()
          : selection?.rangeCount &&
            !selection.isCollapsed &&
            v?.containerEl.contains(selection.anchorNode);
      if (!explicit && !this.valid(v))
        throw new Error("选区已失效，请重新选择正文");
      const s =
        explicit || live ? await this.capture(seq, true) : this.snapshot;
      if (!this.valid(this.host.active(), s)) {
        this.reset();
        return this.host.warn(new Error("请在当前笔记中重新选择正文"));
      }
      this.reset();
      await this.host.show(s.view, [0, 0], s);
    } catch (e) {
      this.reset();
      this.host.warn(e);
    } finally {
      this.opening = false;
    }
  }
}

// WebViews without the CSS Highlight API get a separate, non-interactive
// layer. No Markdown or rendered text nodes are rewritten.
function hasHighlights(w) {
  return typeof w.Highlight === "function" && !!w.CSS?.highlights?.set;
}
function overlay(root, groups) {
  if (!root?.getBoundingClientRect) return;
  const box = root.getBoundingClientRect();
  const layer = ui(root.ownerDocument.body, "div", "rmk-overlay");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, {
    left: box.left + "px",
    top: box.top + "px",
    width: box.width + "px",
    height: box.height + "px",
  });
  for (const [color, ranges] of groups)
    for (const range of ranges) {
      for (const r of range.getClientRects?.() ?? []) {
        if (r.width <= 0 || r.bottom < box.top || r.top > box.bottom) continue;
        const rect = ui(layer, "span", "rmk-" + color);
        Object.assign(rect.style, {
          left: r.left - box.left + "px",
          top: r.top - box.top + "px",
          width: r.width + "px",
          height: r.height + "px",
        });
      }
    }
  return layer;
}
