# WT-Offline 联合行动（全国别载具队列） / United Action

[![checks](https://github.com/Jiabailisan/wto-united-action/actions/workflows/ci.yml/badge.svg)](https://github.com/Jiabailisan/wto-united-action/actions/workflows/ci.yml)

- Mod ID: `jiabailisan.united-action`
- Version: `1.1.4`
- Author: `Jiabailisan`
- Target: `WT-Offline` (`format: 1`, `api_version: "0.1-experimental"`, `2.61.*` / `2.63.*`)
- License: [AGPL-3.0](LICENSE)（`tools/lib/blk`、`tools/lib/vromfs` 原样复制自 [WT-Offline](https://git.wto-project.net/Sh3ll_in_Sh3ll/WT-Offline) 的 `packages/blk/src` 与 `packages/vromfs/src`；上游以 AGPL-3.0-or-later 发布，复制件未修改）

本文档中英对照，两段内容一一对应。/ This README is bilingual; both halves mirror each other.

---

## 功能特性 / Features

1. **新增「联合行动」系别页签**：位于国家条最右侧（`country_un`），使用真实联合国旗；页内仅放美系初始载具作占位，打开零卡顿。
   **A United Action branch** (`country_un`) at the end of the nation bar with the real UN flag; only US starter vehicles are listed, so it opens instantly.
2. **图形化网页面板**：剪影图标网格，支持关键词与**国家 / 级别 / 军种**筛选，中英一键切换。
   **Graphical web panel**: icon grid with keyword search, **country / rank / class** filters and an `EN / 中文` toggle.
3. **跨国别统一队列**：勾选任意载具写入 `country_un` 乘员槽（默认 10 个，最多 100），不同系的载具可同队出战。
   **One cross-nation line-up**: any owned vehicle can fill the `country_un` crew slots (10 by default, up to 100), so different nations can fight together.
4. **只接受已拥有载具**：未获得的车置灰标注「未拥有」，保存与读档双重过滤，杜绝解锁瞬间的服务端写入崩溃。
   **Owned vehicles only**: unowned cards are greyed as *Not owned*; both saving and profile refresh filter them out, avoiding the crash the unlock-time write used to cause.
5. **非侵入**：不克隆载具、不改 `wpcost.blk` / `unittags.blk` / `aces` 单位定义，原科技树、研发、AI 池与其他载具模组不受影响。
   **Non-invasive**: no cloned units and no edits to `wpcost.blk` / `unittags.blk` / `aces`, so stock trees, research, AI pools and other mods are unaffected.

## 安装方法 / Installation

1. 解压发布包，把 `wto-united-action/` 放入模组仓库（默认 `%APPDATA%\WTOffline Launcher\mods`）。
   Extract the package and copy `wto-united-action/` into the mods folder (default `%APPDATA%\WTOffline Launcher\mods`).
2. 启动器「模组」页刷新并勾选本模组。
   Refresh the Mods page in the launcher and enable the mod.
3. 在模组目录内生成客户端数据（需 Node.js 24，仅读取客户端包）：
   Generate the client data from inside the mod folder (Node.js 24, read-only on the client packs):

   ```powershell
   node tools\generate.mjs --game "<客户端目录 / client dir>" --out .
   node tools\self-check.mjs --game "<客户端目录 / client dir>"
   node tools\check-gui-fixtures.mjs
   ```

   `--game` 可为离线副本根目录或其 `wtoffline\stock`，脚本自动识别；输出 `self-check passed` 即可。
   `--game` accepts the offline copy root or its `wtoffline\stock`; the script detects both. `self-check passed` means it is ready.

   前两条读取客户端包（只读），会逐个核对 GUI 脚本补丁是否在当前客户端里恰好命中一个可用变体（兼容 `2.61.0.67` 与 `2.63.0.24`）；第三条不需要客户端，用 `tools\fixtures\gui-patches.json` 里记录的多版本指纹离线校验（CI 跑的就是这一条）。
   The first two read the client packs (read-only) and check that each GUI script patch has one variant matching that client (`2.61.0.67` and `2.63.0.24`); the third needs no client and verifies all fragments offline against the fingerprints in `tools\fixtures\gui-patches.json` (this is the check CI runs).
4. 启动器点「启动游戏」（首次会重建 char / aces / gui / lang / atlases 包）。
   Launch the game from the launcher (the first run rebuilds the char / aces / gui / lang / atlases packs).

## 使用说明 / Usage

- **入口**：游戏内「?」菜单 ›「联合行动面板」，或访问 `http://127.0.0.1:<端口>/mods/jiabailisan.united-action/panel`（默认 `27015`）。
  **Entry**: in-game **?** menu › **United Action Panel**, or `http://127.0.0.1:<port>/mods/jiabailisan.united-action/panel` (default `27015`).
- **编队**：筛选或搜索 → 点卡片入队（角标即槽位号，最多 10 辆）→「保存到档案」→ 回机库重进一次生效。
  **Line-up**: filter or search → click a card to add it (badge = slot, max 10) → **Save** → re-enter the hangar once.
- **多账号**：队列与拥有状态按账号隔离；检测到多个已读档账号时须在标题栏选择，切换后自动载入该账号队列，加载完成前保存按钮禁用。
  **Accounts**: line-ups and ownership are per account; with several accounts the header asks you to pick one, switching loads that account's queue, and Save stays disabled until it has loaded.
- **刷新与分页**：列表分批加载（300/次），可点下方「加载更多」或滚动到底继续；「刷新」按钮或切回标签页只更新拥有状态与目录，不覆盖未保存的编辑。
  **Refresh & paging**: the grid loads 300 at a time - use the **Load more** button or scroll to the bottom; the refresh button or returning to the tab only updates ownership and the catalogue, never an unsaved draft.
- **写入只接受面板本身**：保存队列与修改队列格数只接受由本地面板页面（`127.0.0.1:<端口>`）发起的请求，其他来源的 POST 返回 `403 FORBIDDEN_ORIGIN`；读取接口不受影响。用命令行脚本直接写时请带上本机 `Host` 头。
  **Writes come from the panel only**: saving a line-up or changing the slot count is accepted only from the local panel page (`127.0.0.1:<port>`); a POST from any other origin returns `403 FORBIDDEN_ORIGIN`. Read endpoints are unaffected, and a script that writes directly must send a local `Host` header.
- **队列长度与数据保存**：面板筛选栏右侧的「队列格数」输入框（1–100，默认 10）可直接改；保存后优先写入客户端数据目录的 `mods-data/jiabailisan.united-action.json`（仅在旧运行时不支持 `storage.shared()` 时回退写入模组目录的 `united-action.config.json`），返回机库重进一次按新数量建/收乘员槽（收起的槽位归档到 `wtoClosedCrews`，不会丢训练记录）。玩家队列由运行时保存在 `saves/<userId>/mods/jiabailisan.united-action.json`。
  **Line-up size & storage**: edit the **Slots** box in the panel filter bar (1-100, default 10); saving writes `mods-data/jiabailisan.united-action.json` in the client data folder (falling back to `united-action.config.json` in the mod folder only on older runtimes without `storage.shared()`), and crew slots are rebuilt on the next profile read (surplus slots are parked in `wtoClosedCrews` instead of losing their training history). Per-player line-ups are stored under `saves/<userId>/mods/jiabailisan.united-action.json`.

## 文件结构 / Layout

```text
wto-united-action/
├─ mod.jsonc
├─ united-action.config.json          队列长度等运行时配置 / runtime config
├─ server/{index.ts, panel.html}        乘员槽与队列同步、图形化面板 / crew slots + panel
├─ shared/vehicle-classes.mjs           车种→军种映射 / class → branch map
├─ client/packs/                        shop / rank / gui.blk 补丁、国名、旗帜
├─ client/gui-patches/                  页签图标、旗帜兜底、「?」菜单入口
├─ assets/{flag-source.svg, names.json, countries.json}
└─ tools/{generate, self-check, panel-check, check-gui-fixtures, record-gui-fixtures, clean-saves}.mjs + lib/
   tools/fixtures/gui-patches.json      GUI 片段指纹 / GUI fragment fingerprints
```

> `assets/icons/`（3311 张剪影）由 `generate.mjs` 生成，不纳入版本库。/ The icon set is generated by `generate.mjs` and is not tracked.

## 卸载 / Uninstall

1. 启动器取消勾选并退出游戏，删除模组目录。
   Disable the mod in the launcher, quit the game and delete the folder.
2. 清理存档中残留的乘员槽（可选）：`node tools\clean-saves.mjs --data "<客户端数据目录>"`（默认 `%USERPROFILE%\Documents\My Games\WTOffline`）。
   Remove the leftover crew slots (optional): `node tools\clean-saves.mjs --data "<client data folder>"` (default `%USERPROFILE%\Documents\My Games\WTOffline`).

## 已知限制 / Limitations

- 队列在服务端读取档案时同步：保存后需回机库或重进一次，战斗中修改要等下一次读档。
  The queue is written when the server reads a profile: re-enter the hangar after saving, in-battle edits apply on the next profile read.
- `country_un` 不在对局模式国家列表内，AI 不会使用该系（玩家侧不受影响）。
  `country_un` is not in any game mode's country list, so AI never uses it (players are unaffected).
- 面板只列出本系五个页面（陆军 / 空军 / 直升机 / 海军 / 近岸）内的载具：没有对应页面的车种（如步兵、运输车）不会出现在列表中，也不会被写入队列，即使其他模组为它们新增了页面。
  The panel only lists units from the branch's five pages (Ground / Aviation / Helicopters / Bluewater / Coastal): a class with no page here (infantry, transport) is never listed and never written into the line-up, even when another mod adds such a page.
- 客户端更新若改动 `flag_invisible.svg` 位置，重跑 `generate.mjs` 即可。
  If a client update moves `flag_invisible.svg`, re-run `generate.mjs`.
- 客户端更新后若某个 GUI 脚本的原文变了，`self-check.mjs --game` 会指出失配的片段；改好片段并确认全部命中后，用 `node tools\record-gui-fixtures.mjs --game "<客户端目录>" --build "<新版本>"` 重新记录指纹，同时改 `patch.jsonc` 的 `written_for` 与 `generate.mjs` 的 `GUI_PATCH_BUILD`。
  If a client update changes the stock text of a GUI script, `self-check.mjs --game` names the fragment that no longer matches; once the fragments are fixed and all match, re-record the fingerprints with `node tools\record-gui-fixtures.mjs --game "<client>" --build "<new version>"` and update `written_for` in `patch.jsonc` plus `GUI_PATCH_BUILD` in `generate.mjs`.