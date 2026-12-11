# GPSL App (`/app`)

**App mode** = work in this folder. **Browser mode** = the main site at repo root. Say which mode you want.

## Strategy: copy, then strip

`app/pages/` holds **full HTML copies** of the browser site (inbox, chat with all rooms, Wire/calendar, matchday, markets, …). The app shell tabs load those copies — it is **not** linking out to the live site pages.

Shared `*.js` / `*.css` / `images/` still load from the repo root (`../../…`) so we do not maintain two runtimes yet. When a screen is rebuilt native, delete its copy from `app/pages/` and drop the More-menu entry.

Re-copy after big site HTML changes:

```powershell
powershell -File app/sync-pages.ps1
```

## Run (must serve repo root)

```bash
python -m http.server 5173 --directory .
# → http://127.0.0.1:5173/app/
```

Live (once pushed): `https://gpsuperleague.github.io/GPSL/app/`

## Shell

- Login (same Supabase project / session storage as the site)
- Tabs: **Wire · Inbox · Chat · Matchday · More**
- Wire → `pages/owner_calendar.html`
- Inbox → `pages/inbox.html` (real email-style inbox)
- Chat → `pages/chat.html` (League / Matchday / Friendlies / Transfers rooms)
- More → rest of the copied owner surface

Website root files stay the browser product. Do not edit site HTML for app-only experiments — edit `app/pages/` copies (or re-sync, then patch).

## Capacitor (later)

`capacitor.config.json` `webDir` is this folder. Native packs will need either a root-asset sync into `app/` or a start URL change — GH Pages / local root serve is enough for now.
