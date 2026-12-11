# GPSL App (`/app`)

**App mode** = rebuild here. **Browser mode** = repo-root website (leave it alone).

This is a **separate mobile UI** — simpler navigation, basic but functional. It is **not** the portrait website and does **not** load browser HTML.

## Screens (rebuild one-by-one)

| Tab | Status |
|-----|--------|
| Wire | Native agenda (deadlines + upcoming fixtures) |
| Inbox | Native email-style list + detail |
| Chat | Native — League / Matchday / Friendlies / Transfers |
| Matchday | Native fixture list (v1) |
| More | Placeholders until each screen is rebuilt |

Same Supabase project / login as the website. Browser pages stay untouched.

`app/pages/` may still hold old HTML copies from an earlier experiment — the shell no longer uses them.

## Run

From `app/`:

```bash
npx serve -l 5173
# → http://127.0.0.1:5173/
```

Or from repo root: `http://127.0.0.1:5173/app/` if you serve `.`

Live (once pushed): `https://gpsuperleague.github.io/GPSL/app/`

## Capacitor

`capacitor.config.json` `webDir` is this folder. `npm install` then `npx cap sync` on a machine with npm.
