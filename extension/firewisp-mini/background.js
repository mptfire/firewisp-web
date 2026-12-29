/* Fire Wisp Mini (Beta) — MV3 service worker (Chromium / Brave side panel support) */
if (chrome && chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(function () {})
}
