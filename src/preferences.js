// Stored identifiers never change when the picker is reordered.
const PALETTE = {
  red: ["红色", "#ea625e"],
  coral: ["珊瑚", "#ff917b"],
  orange: ["橙色", "#f59a40"],
  amber: ["琥珀", "#c47b16"],
  yellow: ["黄色", "#efbe32"],
  lemon: ["柠檬", "#e2db32"],
  lime: ["青柠", "#a1ca32"],
  moss: ["苔绿", "#7c9c47"],
  green: ["绿色", "#42b883"],
  jade: ["翡翠", "#15966c"],
  teal: ["青碧", "#1bbdb7"],
  sky: ["天蓝", "#35bce4"],
  blue: ["蓝色", "#528eef"],
  navy: ["靛蓝", "#4859c1"],
  lavender: ["薰衣草", "#b196f2"],
  purple: ["紫色", "#996be8"],
  orchid: ["兰紫", "#c660d8"],
  pink: ["粉色", "#e978ad"],
  rose: ["玫红", "#d83f78"],
  slate: ["雾灰", "#8193a8"],
};
const COLORS = Object.keys(PALETTE);
const DEFAULT_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
];
const TYPES = {
  text: "文本",
  list: "列表",
  tags: "标签",
  date: "日期",
  datetime: "日期和时间",
  number: "数字",
  checkbox: "复选框",
};
function defaultFields() {
  return [
    ["aliases", "list", ""],
    ["created", "date", "{{date}}"],
    ["tags", "tags", "批注"],
    ["上级概念", "list", "{{source}}"],
  ].map(([name, type, value]) => ({ name, type, value, enabled: true }));
}
function templateData(path, now = new Date()) {
  const stem = path.slice(0, -3),
    slash = stem.lastIndexOf("/");
  const datetime = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
  return {
    title: stem.slice(slash + 1),
    source: "[[" + stem + "]]",
    date: datetime.slice(0, 10),
    datetime,
    folder: slash < 0 ? "" : stem.slice(0, slash),
  };
}
function validateFields(fields) {
  invariant(Array.isArray(fields), "属性配置无效");
  const names = new Set();
  for (const [i, f] of fields.entries()) {
    invariant(
      f &&
        typeof f.name === "string" &&
        typeof f.value === "string" &&
        typeof f.enabled === "boolean" &&
        Object.hasOwn(TYPES, f.type),
      "属性配置无效",
    );
    const name = f.name.trim(),
      key = name.toLowerCase();
    invariant(
      name && !/[\x00-\x1f:]/.test(name),
      "第 " + (i + 1) + " 项需要有效的属性名，不能含冒号",
    );
    invariant(!names.has(key), "属性名重复 · " + name);
    names.add(key);
    if (!f.enabled) continue;
    if (key === "tags") invariant(f.type === "tags", "tags 需要使用标签类型");
    if (key === "aliases")
      invariant(f.type === "list", "aliases 需要使用列表类型");
    invariant(
      !/[{}]{2}/.test(
        f.value.replace(/\{\{(?:date|datetime|title|source|folder)\}\}/g, ""),
      ),
      name + " 有未知变量",
    );
    const v = f.value.trim();
    if (!v) continue;
    if (f.type === "checkbox")
      invariant(/^(true|false)$/.test(v), name + " 只能填写 true 或 false");
    if (f.type === "number")
      invariant(
        /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v) && Number.isFinite(Number(v)),
        name + " 请填写数字",
      );
    if (f.type === "date" || f.type === "datetime") {
      if (v === "{{" + f.type + "}}") continue;
      const stamp =
        f.type === "date" ? v + "T00:00:00" : v.length === 16 ? v + ":00" : v;
      const parsed = new Date(stamp + "Z");
      invariant(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(stamp) &&
          Number.isFinite(parsed.getTime()) &&
          parsed.toISOString().slice(0, 19) === stamp,
        name + " 请填写有效日期或使用 {{" + f.type + "}}",
      );
    }
  }
}
function settingsFrom(saved) {
  const colors = Array.isArray(saved?.colors)
    ? [...new Set(saved.colors.filter((c) => COLORS.includes(c)))].slice(0, 7)
    : [];
  if (!colors.length) colors.push(...DEFAULT_COLORS);
  const defaultColor = colors.includes(saved?.defaultColor)
    ? saved.defaultColor
    : colors.includes("yellow")
      ? "yellow"
      : colors[0];
  let fields = defaultFields();
  if (saved?.fields !== undefined) {
    validateFields(saved.fields);
    fields = saved.fields.map(({ enabled, name, type, value }) => ({
      enabled,
      name: name.trim(),
      type,
      value,
    }));
  }
  return { opened: saved?.opened === true, colors, defaultColor, fields };
}
function frontmatter(path, fields, now) {
  validateFields(fields);
  const data = templateData(path, now);
  const render = (v) => v.replace(/\{\{(\w+)\}\}/g, (_, k) => data[k]);
  const lines = [];
  for (const f of fields) {
    if (!f.enabled) continue;
    const name = f.name.trim(),
      v = f.value.trim();
    const key =
      /^[\p{L}_][\p{L}\d_-]*$/u.test(name) &&
      !/^(?:true|false|yes|no|on|off|null)$/i.test(name)
        ? name
        : JSON.stringify(name);
    if (f.type === "tags" || f.type === "list") {
      // Expand each variable after splitting, so a comma in the filename stays intact.
      const parts = v
        .split(f.type === "tags" ? /[\s,，]+/ : /[,，\n]+/)
        .map((x) => render(x.trim()));
      const items = [
        ...new Set(
          parts
            .map((x) =>
              f.type === "tags" ? x.replace(/^#+/, "").replace(/\s+/g, "-") : x,
            )
            .filter(Boolean),
        ),
      ];
      if (!items.length) lines.push(key + ": []");
      else if (f.type === "tags" && items.length === 1 && items[0] === "批注")
        lines.push(key + ": [批注]");
      else
        lines.push(key + ":", ...items.map((x) => "  - " + JSON.stringify(x)));
    } else {
      const value = render(v);
      lines.push(
        key +
          ":" +
          (value
            ? " " + (f.type === "text" ? JSON.stringify(value) : value)
            : ""),
      );
    }
  }
  return lines.length ? ["---", ...lines, "---", ""] : [];
}
