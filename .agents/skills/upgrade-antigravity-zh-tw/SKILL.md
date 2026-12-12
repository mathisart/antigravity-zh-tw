---
name: upgrade-antigravity-zh-tw
description: >-
  Upgrade, audit, translate, test, and release the antigravity-zh-tw Taiwan
  Traditional Chinese localization pack when Antigravity updates to a new
  version or when missing/untranslated UI strings are reported. Use this skill
  when the user mentions Antigravity updated, asks to check compatibility with
  a new Antigravity build, add missing zh-TW translations, or cut a new release.
---

# Upgrade & Release `antigravity-zh-tw`

Follow this runbook whenever a new Antigravity version is released or new untranslated UI strings appear.

## Step 0 — Locate Repository Root

If the current workspace is not already the `antigravity-zh-tw` repository root (a folder containing `localization_engine.js`, `dicts/`, and `src/`):
- Check `./antigravity-zh-tw` or `D:\AI-Project\antigravity-test\antigravity-zh-tw` (or ask the user where their clone is located).
- Run all `npm` and `git` commands inside that repository root.

## Step 1 — Audit Local Antigravity `app.asar` (Read-Only Dry Run)

Run the bundled compatibility audit script ([audit_asar.js](./scripts/audit_asar.js)) against the locally installed Antigravity:

```bash
node .agents/skills/upgrade-antigravity-zh-tw/scripts/audit_asar.js
```

Optional flags:
- `--repo-root "<path>"`: specify the `antigravity-zh-tw` repository directory (when invoked from global skills).
- `--install-dir "<path>"`: specify a custom Antigravity install directory.
- `--asar "<path>"`: inspect a specific `app.asar` or `app.asar.bak` directly.
- `--use-live`: force reading live `app.asar` even if `app.asar.bak` exists.

Inspect the report carefully:
1. **Installed Antigravity version** vs `package.json` `version` (format `<ag_version>_<3-digit-rev>`, e.g. `2.41.0_001`).
2. **Patch Target Status** (`PATCHED/OK`, `NO_CHANGE`, `MISSING`, `SYNTAX_FAIL`):
   - Any `MISSING` or `SYNTAX_FAIL` target **must** be investigated in `src/main_patches.js` before releasing.
   - Any `NO_CHANGE` target means an upstream rename or refactor may have broken the anchor string (note: `dist/loadingOverlay.js` reporting `NO_CHANGE` on 2.40.0+ is expected because the loading screen became a pure animated logo with no English text).
3. **Unpatched UI Candidates**: newly added `dist/**/*.js` files containing Electron UI APIs (`Menu.buildFromTemplate`, `Tray`, `showMessageBox`, `showErrorBox`, `Notification`, `setToolTip`) that are not yet covered in `src/main_patches.js`.

> Note: On Windows inside a sandbox, reading `C:\Users\<user>\AppData\Local\Programs\antigravity` may require running the audit command with `BypassSandbox: true` if blocked by sandbox path restrictions.

## Step 2 — Update Main-Process Patches (Only If Needed)

If Step 1 reports broken anchors, missing files, or new Electron main-process UI modules:
1. Extract or inspect the relevant file from `app.asar` using `readAsarLayout` in `src/asar_patcher.js` (never commit any extracted Antigravity files into the repository).
2. Update `src/main_patches.js`:
   - Keep every patch idempotent (clean markers or guard flags) and reversible.
   - Wrap user-visible literals with the dynamic `__agTwP(en, zhTW)` pattern so live zh-TW / English toggling keeps working without restart.
   - Add new target paths to `MAIN_PROCESS_PATCH_TARGETS` if a new module was added.
3. Add or update unit tests in `tests/localization.test.cjs` covering the new or refactored patch targets.
4. Re-run `audit_asar.js` to confirm all targets report `PATCHED` and `SYNTAX_OK`.

## Step 3 — Add Missing Taiwan zh-TW Dictionary Entries

When new UI strings appear in the renderer or user reports untranslated text:
1. Consult [Taiwan Terminology Reference](./references/taiwan-terminology.md) before writing translations so entries pass `scripts/check_dicts.js` on the first try.
2. Place each new entry in the matching dictionary file under `dicts/`:
   - `dicts/page_main.json`: main workspace, chat, agent workflow, notifications, inline prompts.
   - `dicts/page_settings.json`: settings pages, models, preferences, security options.
   - `dicts/page_mcp_knowledge.json`: MCP servers, plugins, skills, knowledge items.
   - `dicts/common.json`: shared buttons, generic labels, time/status strings.
   - `dicts/menu_nav.json`: native menus, context menus, tray items, navigation links.
   - `dicts/page_agents.json`: agent management, Computer Use desktop agent, status views.
3. Avoid duplicate keys across all 6 files (including whitespace/quote normalized duplicates).

## Step 4 — Verify Syntax, Dictionaries, and Regression Tests

Run all three mandatory checks and require zero failures:

```bash
npm run check:syntax
npm run check:dicts
npm test
```

## Step 5 — Bump Version & Sync Docs (If Releasing)

Before cutting a release:
1. Update `version` in `package.json`:
   - New Antigravity minor/patch version: `<ag_version>_001` (e.g. `2.41.0_001`).
   - Dictionary/patch revision for the same Antigravity version: increment suffix (e.g. `2.40.0_002`).
2. If dictionary counts or minimum supported Antigravity version changed, sync the counts and version text in:
   - `README.md` (詞典涵蓋統計表與支援版本)
   - `docs/index.html` (統計卡片、詞典條目數字與 fallback 版本號)
   - Note: `docs/index.html` dynamically fetches the latest GitHub Release tag and `.zip` asset at runtime, so download URLs auto-update once released.
3. Run `npm run check:syntax`, `npm run check:dicts`, and `npm test` once more after edits.

## Step 6 — Commit, Tag, and Verify GitHub Release

Only push and tag after the user confirms they want to publish a release:

```bash
git add package.json dicts/ src/ tests/ README.md docs/index.html
git commit -m "feat: 適配 Antigravity <version> 並更新臺灣繁體中文詞典 (v<pkg_version>)"
git tag v<pkg_version>
git push origin main --tags
```

Verify `.github/workflows/tests.yml` and `.github/workflows/release.yml` succeed and that the new GitHub Release contains all 3 assets:
- `manifest.json`
- `runtime-bundle.json.gz`
- `antigravity-zh-tw-<pkg_version>.zip`
