# Called Out

A Slack app that watches Reddit and X for your keywords and DMs you when one comes up.

Each person in the workspace keeps their own keyword list, their own check
interval, and gets their own DMs. Nothing is shared.

---

## What it does

- Watches **Reddit posts** site-wide and **Reddit comments** in a configured
  set of subreddits
- Watches **X**, using the recent-search endpoint (last 7 days)
- Sends each match as a **DM**, which pushes to desktop and mobile without any
  channel notification setup
- Starts from the moment you install it — **Look back** is how you reach older
  content, on a date you pick
- Settings live in the app's Home tab: add and remove keywords, change the
  interval, toggle sources, pause

Default interval is 10 minutes.

---

## Setup

Full walkthrough with every field explained: **[SETUP.md](SETUP.md)**.

The short version, in this order — the sequence matters, because Slack
challenge-verifies the Events URL at the moment you set it, so the Worker has
to be deployed with the signing secret before that point:

1. `npx wrangler kv namespace create WATCH`, write `wrangler.toml`, `npx wrangler deploy` — this gets you the Worker URL
2. Reddit credentials at https://www.reddit.com/prefs/apps (type: **script**)
3. Create the Slack app from the manifest in SETUP.md — **without** an Events
   block — install it, copy the bot token and signing secret
4. Upload `icon-512.png` as the app icon (Slack rejects SVG)
5. X bearer token from https://developer.x.com, and set a spending cap
6. `npx wrangler secret put` for each credential, then `npx wrangler deploy`
7. Now add the Events URL in Slack and subscribe to `app_home_opened`

Then open the app in Slack, add a keyword, and hit **Check now**.

---

## Notes on how it works

**The cron runs every minute; your interval is separate.** Cloudflare crons
are fixed at deploy time, so a per-person interval can't live in
`wrangler.toml`. The Worker ticks every minute and only acts on watchers whose
`nextRunAt` has passed. Changing your interval in the UI takes effect on the
next tick.

**Comments aren't searchable on Reddit.** There's no comment search endpoint.
The app reads the new-comment stream for the subreddits in `DEFAULTS.subreddits`
and matches locally, which means comment coverage is limited to the subs you
list. Edit that array and redeploy to change it. Posts are searched site-wide
and need no such list.

**Look back reaches different distances per source.** Reddit post search
paginates back as far as you ask. Reddit comments can only reach as far as the
new-comment stream goes, which is roughly the last thousand comments across
your subs — hours on a busy sub, weeks on a quiet one. X holds seven days and
the date gets clamped to that silently.

**X billing is per result, not per check.** There's no free tier any more, but
the unit is the post returned, not the request made. Combined with `since_id`,
that means a poll finding nothing costs nothing — so the check interval barely
affects the bill. What affects the bill is how many results your keyword
attracts. A brand name pulling ~20 mentions a day lands around $3/month at
$0.005 per read. A broad term like "japanese" pulls hundreds per poll and costs
two orders of magnitude more.

So: watch specific terms, not categories. Set a spending cap in the X Developer
Console anyway — it's free insurance against a keyword turning out to be more
popular than you expected. There is no logged-out or scraping shortcut worth
building on here; X has gated logged-out search since 2023, and the syndication
layer that still works serves profiles and individual posts, not keyword search.

**Keyword matching is whole-word for ASCII, substring for Japanese.** `\b`
doesn't work against CJK text, so 文法 matches anywhere while `bunpro` won't
fire on "bunproof".

---

## If you distribute it

This is built as a single-workspace app: one bot token in secrets, per-user
config in KV. Making it installable by other workspaces means adding the OAuth
flow — a `/slack/install` and `/slack/oauth` route, storing a token per team
ID, and looking that token up in `slack()` instead of reading
`env.SLACK_BOT_TOKEN`. The rest of the app doesn't change.
