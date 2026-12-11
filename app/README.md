# GPSL mobile app shell

Separate from the website. **Do not** load `*.html` from the main site into a WebView — this folder is the app UI. Same Supabase project / RPCs / login.

Website pages, portrait CSS, and `global.js` nav stay untouched.

## What’s in v0.1

- Login (same owner account as the site)
- Bottom tabs: **Wire · Inbox · Chat · Calendar · Matchday**
- Simplified mobile UI calling existing RPCs / tables

Later screens (markets, auctions, finances, nation, experience…) drop in as new `js/screens/*` + optional More tab — Capacitor sync picks them up automatically.

## Run in a browser (dev)

From repo root, serve so modules resolve (any static server). Examples:

```bash
# if you have npx/npm
cd app
npm run serve
# → http://127.0.0.1:5173
```

Or open via your usual local static host pointed at `app/`.

On a phone: use the machine’s LAN URL, or **Add to Home Screen** once it’s reachable over HTTPS.

## Capacitor (native iOS / Android)

`npm` is required on the machine that builds store apps.

```bash
cd app
npm install
npx cap add android   # and/or: npx cap add ios
npx cap sync
npx cap open android
```

`capacitor.config.json` sets `webDir` to this folder (`.`). After changing app screens, run `npx cap sync` again.

Native push (FCM/APNs) is a follow-up — today’s website service-worker push does not carry into the store builds.

## Layout rule

| Folder | Purpose |
|--------|---------|
| `/` (site) | Full GPSL website + portrait |
| `/app` | Mobile app only |

No shared DOM. Shared **data layer** only (Supabase).
