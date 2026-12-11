# GPSL App (`/app`)

**App mode** = rebuild here. **Browser mode** = repo-root website (leave it alone).

This is a **separate mobile UI** — simpler navigation, basic but functional. It is **not** the portrait website and does **not** load browser HTML.

## Screens (rebuild one-by-one)

| Tab | Status |
|-----|--------|
| Wire | Club Wire (`club_wire_list` + cutoffs) |
| Cal | My Calendar (fixtures + cutoffs; no broken deadlines RPC) |
| Inbox | Outlook-style folders + From/Subject/Date + reading pane |
| Chat | League / Matchday / Friendlies / Transfers |
| Match | Pitch on top + available players below |
| ☰ More | Squad · Fixtures · Finances · Transfers · Tables · Cups · Clubs · Nation ready; GPDB / Handbook Soon |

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
