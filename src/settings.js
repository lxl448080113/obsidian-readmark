// This custom tab keeps a live preview next to the controls it depends on.
class ReadMarkSettings extends (PluginSettingTab || class {}) {
  constructor(host) {
    super(host.app, host);
    this.host = host;
  }
  display() {
    const host = this.host,
      root = this.containerEl;
    root.replaceChildren();
    const page = ui(root, "div", "rmk-settings");
    const draft = settingsFrom(host.settings);
    const heading = (parent, title, desc) => {
      const group = ui(parent, "div", "rmk-heading");
      ui(group, "strong", "", title);
      if (desc) ui(group, "div", "rmk-help", desc);
      return group;
    };
    const button = (parent, label, title, action, cls = "") => {
      const b = ui(parent, "button", cls, label);
      b.type = "button";
      b.title = title;
      b.setAttribute("aria-label", title);
      b.onclick = action;
      return b;
    };
    const line = ui(page, "div", "rmk-line");
    heading(line, "行间 · ReadMark", "");
    const status = ui(line, "span", "rmk-help", "更改自动保存");
    status.setAttribute("role", "status");
    const tabs = ui(page, "div", "rmk-sections");
    const colors = ui(page, "section", "rmk-colors");
    const props = ui(page, "section", "rmk-props");
    const panels = [colors, props];
    const select = (i) => {
      this.active = i;
      panels.forEach((p, j) => {
        p.hidden = i !== j;
        tabs.children[j].setAttribute("aria-pressed", String(i === j));
      });
    };
    ["高亮颜色", "笔记属性"].forEach((t, i) =>
      button(tabs, t, t, () => select(i)),
    );
    select(this.active ?? 0);
    const sample = host.active?.()?.file?.path || "阅读/我的笔记.md";
    let revision = 0;
    function preview() {
      const lines = frontmatter(sample, draft.fields);
      output.textContent = lines.join("\n").trimEnd() || "不写入笔记属性";
      const warnings = [];
      if (
        draft.fields.some(
          (f) => f.enabled && f.type === "tags" && f.name.trim() !== "tags",
        )
      )
        warnings.push("只有 tags 会被识别为原生标签。");
      if (draft.fields[0]?.enabled && draft.fields[0].name.trim() !== "aliases")
        warnings.push("改名后 aliases 将不再作为原生别名。");
      warning.textContent = warnings.join(" ");
    }
    function save() {
      const id = ++revision;
      let data;
      try {
        preview();
        data = settingsFrom(draft);
      } catch (e) {
        status.textContent = "尚未保存";
        warning.textContent = e.message;
        output.textContent = "请先修正属性设置";
        return;
      }
      status.textContent = "保存中…";
      return host
        .persistSettings(data)
        .then(() => {
          if (revision === id) status.textContent = "已保存";
        })
        .catch((e) => {
          if (revision === id) {
            status.textContent = "未保存 · " + e.message;
            new Notice(status.textContent);
          }
        });
    }
    const top = ui(colors, "div", "rmk-line");
    heading(top, "常用颜色", "选择 1–7 种，浮动工具栏和侧栏共用。");
    const count = ui(top, "span", "rmk-count");
    const grid = ui(colors, "div", "rmk-grid"),
      hint = ui(colors, "div", "rmk-help");
    hint.setAttribute("role", "status");
    const selected = ui(colors, "div", "rmk-order");
    function paint() {
      const list = draft.colors;
      count.textContent = list.length + " / 7";
      hint.textContent =
        list.length === 7
          ? "已选满，先取消一种再添加。旧批注会保留原色。"
          : "移除常用颜色不会改变旧批注。";
      grid.replaceChildren();
      selected.replaceChildren();
      for (const c of COLORS) {
        const [name] = PALETTE[c],
          on = list.includes(c);
        const swatch = button(
          grid,
          "",
          name,
          () => {
            if (on && list.length === 1) {
              hint.textContent = "至少保留一种颜色。";
              return;
            }
            if (!on && list.length === 7) {
              hint.textContent = "最多选择七种颜色，请先取消一种。";
              return;
            }
            draft.colors = on ? list.filter((k) => k !== c) : [...list, c];
            if (!draft.colors.includes(draft.defaultColor))
              draft.defaultColor = draft.colors[0];
            paint();
            grid
              .querySelector('[data-color="' + c + '"]')
              ?.focus({ preventScroll: true });
            return save();
          },
          "rmk-swatch rmk-" + c,
        );
        swatch.dataset.color = c;
        swatch.setAttribute("aria-pressed", String(on));
        ui(swatch, "span", "rmk-disc", on ? "✓" : "");
        ui(swatch, "span", "", name);
      }
      heading(
        selected,
        "显示顺序与默认色",
        "选中默认色后，新批注会优先使用该颜色。",
      );
      for (const [i, c] of list.entries()) {
        const name = PALETTE[c][0],
          row = ui(selected, "div", "rmk-order-line rmk-" + c);
        ui(row, "span", "rmk-disc");
        ui(row, "span", "rmk-expand", name);
        const isDefault = draft.defaultColor === c;
        const mark = button(
          row,
          isDefault ? "默认" : "设为默认",
          "设为默认 · " + name,
          () => {
            draft.defaultColor = c;
            paint();
            return save();
          },
          "rmk-default",
        );
        mark.setAttribute("aria-pressed", String(isDefault));
        for (const dir of [-1, 1]) {
          const j = i + dir;
          const arrow = button(
            row,
            dir < 0 ? "↑" : "↓",
            (dir < 0 ? "上移" : "下移") + " · " + name,
            () => {
              if (j < 0 || j >= list.length) return;
              [list[i], list[j]] = [list[j], list[i]];
              paint();
              return save();
            },
            "rmk-arrow",
          );
          arrow.disabled = j < 0 || j >= list.length;
        }
      }
    }
    button(
      colors,
      "恢复默认七色",
      "恢复默认七色",
      () => {
        draft.colors = [...DEFAULT_COLORS];
        draft.defaultColor = "yellow";
        paint();
        return save();
      },
      "rmk-reset",
    );
    heading(
      props,
      "新建批注笔记",
      "只影响首次创建的批注文件。列表用逗号分隔，留空表示不设默认值。",
    );
    const table = ui(props, "div", "rmk-fields");
    const add = button(props, "＋ 添加属性", "添加属性", () => {
      let n = 1;
      while (draft.fields.some((f) => f.name === "自定义" + n)) n++;
      draft.fields.push({
        enabled: true,
        name: "自定义" + n,
        type: "text",
        value: "",
      });
      draw();
      const el = table.lastElementChild.querySelector(".rmk-field-name");
      el.focus();
      el.select?.();
      return save();
    });
    const helper = ui(props, "div", "rmk-tokens");
    const snippets = {
      title: "原文标题",
      source: "原文链接",
      date: "日期",
      datetime: "日期和时间",
      folder: "文件夹",
    };
    let target = -1;
    ui(helper, "div", "rmk-help", "点入默认值输入框，再选择变量");
    for (const [k, label] of Object.entries(snippets)) {
      const b = button(helper, label, "插入 {{" + k + "}}", () => {
        const el = table.querySelectorAll(".rmk-value")[target];
        if (!el || el.disabled) {
          warning.textContent = "先点入要插入变量的默认值输入框。";
          return;
        }
        const token = "{{" + k + "}}";
        const a = el.selectionStart ?? el.value.length,
          z = el.selectionEnd ?? a;
        el.value = el.value.slice(0, a) + token + el.value.slice(z);
        el.focus();
        el.setSelectionRange?.(a + token.length, a + token.length);
        draft.fields[target].value = el.value;
        return save();
      });
      b.onmousedown = (e) => e.preventDefault();
    }
    const warning = ui(props, "div", "rmk-warning");
    warning.setAttribute("role", "alert");
    heading(props, "属性预览", "使用当前笔记的标题和路径举例。");
    const output = ui(props, "pre", "rmk-preview");
    const reset = button(
      props,
      "恢复默认属性",
      "恢复默认属性",
      () => {
        if (!reset.dataset.confirm) {
          reset.dataset.confirm = "yes";
          reset.textContent = "再次点击，恢复四项默认属性";
          return;
        }
        draft.fields = defaultFields();
        draw();
        return save();
      },
      "rmk-reset",
    );
    function draw() {
      target = -1;
      reset.textContent = "恢复默认属性";
      delete reset.dataset.confirm;
      table.replaceChildren();
      const header = ui(table, "div", "rmk-field rmk-columns");
      for (const title of ["启用", "属性名", "类型", "默认值", ""])
        ui(header, "span", "", title);
      draft.fields.forEach((f, i) => {
        const row = ui(table, "div", "rmk-field"),
          prefix = "第 " + (i + 1) + " 项";
        const on = ui(row, "input", "rmk-enabled");
        on.type = "checkbox";
        on.checked = f.enabled;
        on.setAttribute("aria-label", prefix + "启用");
        const name = ui(row, "input", "rmk-field-name");
        name.type = "text";
        name.value = f.name;
        name.setAttribute("aria-label", prefix + "属性名");
        const type = ui(row, "select", "dropdown");
        type.setAttribute("aria-label", prefix + "类型");
        for (const [id, t] of Object.entries(TYPES)) {
          const opt = ui(type, "option", "", t);
          opt.value = id;
          opt.selected = id === f.type;
        }
        const value = ui(row, "input", "rmk-value");
        value.type = "text";
        value.value = f.value;
        value.setAttribute("aria-label", prefix + "默认值");
        value.placeholder =
          {
            date: "{{date}}",
            datetime: "{{datetime}}",
            checkbox: "true / false",
            number: "0",
          }[f.type] || "留空";
        for (const input of [name, type, value]) input.disabled = !f.enabled;
        on.onchange = () => {
          f.enabled = on.checked;
          draw();
          return save();
        };
        name.oninput = () => {
          f.name = name.value;
          return save();
        };
        type.onchange = () => {
          f.type = type.value;
          draw();
          return save();
        };
        value.onfocus = () => {
          target = i;
        };
        value.oninput = () => {
          target = i;
          f.value = value.value;
          return save();
        };
        if (i >= 4)
          button(
            row,
            "×",
            "删除属性 · " + f.name,
            () => {
              draft.fields.splice(i, 1);
              draw();
              return save();
            },
            "rmk-arrow",
          );
        else ui(row, "span");
      });
    }
    paint();
    draw();
    preview();
  }
}
