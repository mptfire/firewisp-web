# Fire Wisp Mini — Browser Extension (Beta · MV3)

Self-contained Manifest V3 browser extension packaging the Fire Wisp Mini companion (`napps/firewisp-mini/`) as a native browser sidebar and toolbar popup for **Brave / Chromium** and **Firefox**.

## Build & Package

```bash
./scripts/package-mini-extension.sh
```

Outputs:
- `dist-ext/chromium/` + `dist-ext/firewisp-mini-beta-chromium.zip` (Brave / Chromium `side_panel` + popup)
- `dist-ext/firefox/` + `dist-ext/firewisp-mini-beta-firefox.zip` (Firefox `sidebar_action` + popup)

## Load Locally (Beta Testing)

- **Brave / Chromium:** open `brave://extensions` (or `chrome://extensions`), enable **Developer mode**, click **Load unpacked**, and select `dist-ext/chromium`.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and select `dist-ext/firefox/manifest.json`.
