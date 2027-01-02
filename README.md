# ReadMark · 行间

Highlight a passage in Obsidian and write down the thought it sparked. ReadMark shows the same highlights in Live Preview and Reading view, and saves your comments in a separate Markdown note. It leaves the source text untouched.

**0.6.2 touch prototype · Obsidian 1.16.2 or later · Chinese interface**
[中文说明](#中文说明)

## Mobile trial

Use a separate test vault. Native iOS and Android testing is still pending. Long press ordinary text in Reading view or Live Preview, adjust the handles, then tap **批注**. Check the excerpt in the panel at the top of the screen and pick a color. The panel stays there while you type. Enter adds a line break. Tap **保存** to save or **取消** to discard. **批注选中文字** is also available as a command. Open the sidebar manually with **打开批注栏**. Verify system selection menus, keyboard overlap and orientation changes on your device.

## Annotate a passage on desktop

1. Select text with the mouse in the active Markdown pane. Choose one of your enabled colors. The selection stays visible while you type.
2. Add a comment or leave the box empty for a highlight. Press **Enter** to save, **Shift + Enter** for a new line, or **Esc** to cancel.
3. Open the sidebar from the ribbon or run **ReadMark: 打开批注栏**. Switch between **当前笔记** (current note) and **全部批注** (all annotations). Search by source path, excerpt or comment.
4. Click a card to jump to its passage. Use the pencil to edit or recolor it. Use the trash icon and confirm to remove an annotation.

## Settings

Open Settings → ReadMark. Pick one to seven of twenty colors, drag the three-line handles to reorder them and select a default. You can also focus a handle and use the up and down arrow keys. Hiding a color leaves all existing annotations intact. Older builds (0.4.1 or earlier) cannot read annotations using the thirteen new colors. Upgrade the plugin on all devices before using new colors in a shared vault.

Configure the field names, types and values for **new** annotation notes in 笔记属性. The live preview supports title, source link, current date and time, and folder variables. Renaming tags or aliases removes the special behavior of these Obsidian keys. A type controls how the value is written in Markdown. Vault-wide property types remain unchanged.

## Storage and privacy

Saving the first highlight in `Essay.md` creates `Essay-批注.md` beside it. By default, its properties include aliases, creation date, the tag 批注 and an 上级概念 link to the source. The sidebar reads these files directly. No index note is needed.

- Keep the `-批注.md` suffix for annotation files. Add personal notes under 整篇思考. Leave the section between the ReadMark markers to the plugin, including its position data and block IDs.
- Deleting the annotation file removes its highlights and comments. Saving a new highlight creates a fresh file. Back up both files before moving or renaming the source. Automatic relinking across paths is unsupported.
- Ordinary edits can update the saved excerpt. Large changes or ambiguous matches can leave an annotation unlocated (定位失效). Check the sidebar after major edits. Avoid simultaneous edits on multiple devices.
- Designed for short Markdown notes in the active pane. Partial rendering, embedded notes, tables, code blocks and math may prevent a selection from matching. PDF annotation is unsupported.

ReadMark runs locally. It uses no network services, telemetry, accounts or paid features. Excerpts, nearby text and comments are plain text inside the vault. Your vault's sync and sharing settings apply to these files too.

## Manual installation

Use the bundled test vault or a fresh copy of its plugin folder. Place `main.js`, `manifest.json` and `styles.css` directly in `<vault>/.obsidian/plugins/readmark/`. Reload Obsidian and enable **ReadMark** under **Settings → Community plugins**.

**Upgrading from the 0.3.4 trial** — Back up your vault and disable the trial plugin before enabling ReadMark. Opening a trial annotation file leaves its format intact. The next saved change, including an excerpt update, converts it to the new format. Earlier versions cannot read the new format.

## 中文说明

**移动端原型**　请先在独立体验库测试。长按普通正文，拖动选区手柄，点「批注」。在屏幕顶部的批注框里核对摘录，选颜色，写下想法，再点「保存」。输入时批注框停留在上方。留空只高亮，回车换行，点「取消」放弃。也可以选字后调用「批注选中文字」。用「打开批注栏」查看列表。iOS 和 Android 尚待真机验证，重点检查系统选区菜单、键盘遮挡和旋转屏幕。

**桌面端**　读到一句有感触的话，选中文字，挑一个颜色，写下想法，按回车保存。留空就只高亮。换行用 **Shift + 回车**，取消用 **Esc**。在实时预览和阅读视图之间切换，依然能看到同一组批注。

从左侧功能区或命令面板打开「打开批注栏」。在「当前笔记」和「全部批注」里，可以按文件名、摘录或想法搜索。点击卡片回到原文，点铅笔修改想法或颜色，点垃圾桶并确认即可移除单条批注。

第一次保存时，行间会在原文旁边创建一篇独立笔记。例如，给 `读书笔记.md` 画线后，会多出 `读书笔记-批注.md`。它通过「上级概念」链接原文。可以在「整篇思考」里自由书写，请保留插件管理区内的定位信息。删除批注文件会丢失其中的批注，下次保存时会重新建一个空白文件并写入新批注。插件只在本地处理笔记，不改写原文。分享或同步文件夹时，请留意批注文件也包含摘录、上下文和个人想法。

**设置**　在「设置 → ReadMark」选择 1 至 7 种常用色，拖动右侧的三横线调整顺序，松开后自动保存。也可用键盘选中手柄后按上下方向键排序。调整顺序不会更改默认色。配置新批注笔记的属性时，可以修改字段名、类型和默认值，添加自定义属性并预览。旧文件不会因为设置变化而重写。类型只决定写入格式，不会更改全库的属性类型。

**版本兼容**　0.4.1 及更早版本无法读取含新增颜色的批注文件。多设备共用同一库时，请先统一升级，或暂时使用原来的七色。

**安装**　需 Obsidian 1.16.2 及以上。直接使用移动体验库，或将原型的三个文件放入独立测试库的 `.obsidian/plugins/readmark/`，重新加载 Obsidian 后在「第三方插件」中启用 ReadMark。

**体验版升级**　先备份，停用旧版，再启用新版。新版能读取 0.3.4 的批注文件，首次保存更改时会转换格式，旧版无法读回。请勿同时启用两个版本。

**使用边界**　建议在当前窗格的普通 Markdown 短笔记里使用。长文部分渲染、嵌入、表格、代码块和公式可能无法定位，暂不支持 PDF。大幅改写后请检查「定位失效」提示。移动或重命名前请备份原文和批注，目前不能自动跨路径重建关联。

## Development

Use Node.js 22 or 24. Run `npm ci` and `npm test` to build, check syntax and run the simulated vault and view tests. Run `npm run build` to regenerate `main.js` from the readable files in `src/`. For manual testing, copy the three runtime files into a separate test vault.

The interaction design draws inspiration from Side Comments Origin and Marglow. ReadMark implements its own annotation storage and includes a reader for its earlier trial files.

[MIT License](LICENSE)
