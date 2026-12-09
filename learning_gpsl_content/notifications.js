/** Browser / device alerts for chat mentions */

export const SECTION_NOTIFICATIONS = {
  id: "browser-alerts",
  title: "Browser &amp; phone alerts",
  blocks: [
    {
      type: "p",
      html: `When someone tags you in <a href="chat.html">Chat</a> (or you use a group tag like
        <b>@everyone</b>), GPSL can show a browser notification even if the tab is in the background.
        Turn it on from Chat with <b>Enable alerts</b>. This does not use Discord.`,
    },
    {
      type: "ul",
      items: [
        `Group tags (<b>@everyone</b>, <b>@owners</b>, <b>@members</b>, <b>@visitors</b>) also raise <b>Mentions</b> on your own account when you send them.`,
        `Individual tags of other people still skip notifying yourself.`,
        `You can turn alerts off again with the same button (<b>Alerts on</b>).`,
        `Alerts are <b>per device</b> — enable on each phone/PC you want notified. The Chat button shows on/off for the device you are using.`,
        `In Chat you can also paste a screenshot or use <b>Img</b> to attach a PNG/JPG/WebP (max 3 MB), as well as GIFs.`,
      ],
    },
    { type: "h3", html: "Android phones" },
    {
      type: "ul",
      items: [
        `Open GPSL in <b>Chrome</b> (recommended) while signed in.`,
        `Go to <a href="chat.html">Chat</a> and tap <b>Enable alerts</b>.`,
        `When Chrome asks, choose <b>Allow</b>.`,
        `Optional: Chrome menu → <b>Add to Home screen</b> / <b>Install app</b> so GPSL opens like an app.`,
        `If nothing appears later: phone Settings → Apps → Chrome → Notifications → allow, and check that GPSL/site notifications are not blocked.`,
      ],
    },
    { type: "h3", html: "iPhone &amp; iPad (iOS / iPadOS)" },
    {
      type: "ul",
      items: [
        `Apple only allows Web Push from a <b>Home Screen</b> app, not from a normal Safari tab.`,
        `Open the site in <b>Safari</b> (not Chrome/Firefox in-app browsers).`,
        `Tap the <b>Share</b> button → <b>Add to Home Screen</b> → Add.`,
        `Open GPSL from the new Home Screen icon (it should open full-screen).`,
        `Go to <a href="chat.html">Chat</a> → <b>Enable alerts</b> → Allow.`,
        `If the button says add to Home Screen, you are still in a normal Safari tab — use the icon you added.`,
        `Needs a recent iOS/iPadOS (16.4+). Check Settings → Notifications → GPSL after enabling.`,
      ],
    },
    { type: "h3", html: "Tablets" },
    {
      type: "ul",
      items: [
        `<b>Android tablets:</b> same steps as Android phones — Chrome → Chat → Enable alerts (Add to Home screen optional).`,
        `<b>iPad:</b> same as iPhone — Safari → Share → Add to Home Screen → open that icon → Enable alerts.`,
      ],
    },
    { type: "h3", html: "Laptops &amp; PCs (Windows, macOS, Linux, Chromebook)" },
    {
      type: "ul",
      items: [
        `Use a current <b>Chrome</b>, <b>Edge</b>, <b>Firefox</b>, or <b>Safari</b> (macOS) window while signed in.`,
        `Open <a href="chat.html">Chat</a> → <b>Enable alerts</b> → Allow when the browser prompts.`,
        `Keep the browser’s site permission on Allow (lock icon / site settings next to the address bar).`,
        `Windows: Settings → System → Notifications — allow your browser, and do not turn on Focus assist / Do not disturb if you want alerts immediately.`,
        `macOS: System Settings → Notifications — allow Chrome/Safari/Edge for banners and sounds.`,
        `You do not need to install anything, but Chrome/Edge may offer <b>Install GPSL</b> for a dedicated window.`,
      ],
    },
    { type: "h3", html: "If alerts do not arrive" },
    {
      type: "ul",
      items: [
        `Confirm Chat shows <b>Alerts on</b> on that specific device (another device being on does not count).`,
        `Ask someone to tag you (or post <b>@everyone</b> and check another account) while Chat is in the background.`,
        `Battery savers and “restricted background data” on phones can delay delivery — exclude Chrome/Safari if needed.`,
        `Re-open Chat from the Home Screen icon on iOS after an OS update if alerts stop.`,
        `Still stuck? Ask in Chat or ping a league admin with your device type and browser.`,
      ],
    },
  ],
};
