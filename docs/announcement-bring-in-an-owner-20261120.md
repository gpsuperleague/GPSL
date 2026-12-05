# Announcement — Bring in an owner

**Suggested Discord title:** Bring in an owner — ₿10,000

Not posted. Copy below is the Discord message.

---

**Discord post:**

```
Owners — bring someone in.

If someone you bring in takes a club and is still a club owner at the end of a full GPSL season, you receive ₿10,000 owner credits. That is your personal Building Society wallet, not the club balance — it stays yours even if you have no club. Paid once, at the end of that season.

The new owner names you when they qualify (Qualifying → Who you are → How did you find GPSL? → Friend recommended). That link is stored then. It cannot be added after they take a club. If they never take a club, or they leave before that season ends, there is no payment.

A season they join part-way through does not count. The next full season does. Someone who already owned a club does not count. One new owner, one person who brought them in.

Example: join in August during season 2, stay until at least the following August when season 3 has run — then the person they named is paid.

You can see who named you, and whether they are still in, from Owner Details → Owners you brought in.
```

---

## Tracker

Recorded when the new owner names who brought them in, not at the end of the season.

| Field | What it shows |
| --- | --- |
| Brought in by | The member/owner the recruit named |
| New owner | The person who joined (they set the link) |
| Club taken | Club and the date they took it. Blank until they do |
| Season that counts | The next full season if they joined mid-season, otherwise the season they start |
| Status | Named · Has a club · Left early · Paid |
| Paid | ₿10,000 into the bringer’s personal wallet, once, when that season ends and they are still a club owner |

The recruit names the bringer on Qualifying. The bringer sees their list on Owner Details. Staff see every row on Admin → Bring in an owner, and settle a finished season there.

SQL: `owner_referral_reward_20261205.sql` + `owner_referral_incoming_nominate_20261205.sql`

---

## Other rewards, if you want them

These sit beside the ₿10,000. They are not in the Discord post.

| Reward | When |
| --- | --- |
| Profile line: “Brought in 1 owner” | When the ₿10,000 is paid. A count, not cash |
| One medical token | If that owner is still a club owner at the end of a second full season |
| Nothing on the club balance | Club cash would tilt the league. The payment stays on the personal wallet |
