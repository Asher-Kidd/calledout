# Called Out — full setup walkthrough

This assumes you've never used Cloudflare Workers or built a Slack app. Every
command says which program to type it into, and every value says where it gets
pasted.

**Time:** about 45 minutes the first time, most of it waiting on account
sign-ups.

---

## How to read this guide

Every block is labelled with the program it belongs to:

| Label | What it means |
|---|---|
| **`Terminal`** | Type this into a command line. Part 1 sets one up. |
| **`VS Code`** | Type or paste this into a text file in your editor. |
| **`Browser`** | Do this on a website — the exact page is given. |

If a block isn't labelled, it's output you should expect to *see*, not
something you type.

---

## Part 1 — Install the programs

You need four things: a code editor, a terminal, Node.js, and a browser. You
already have the browser.

### 1.1 Install Visual Studio Code

VS Code is a free text editor. You'll use it to edit two files, and — more
usefully — it has a terminal built in, so you won't have to switch programs.

**`Browser`** Go to https://code.visualstudio.com and click the download
button. It detects your operating system automatically.

- **macOS:** the download is a `.zip`. Double-click it, then drag
  `Visual Studio Code.app` into your Applications folder. Open it from
  Applications. The first launch may warn that it's from the internet — click
  **Open**.
- **Windows:** the download is a `.exe` installer. Run it and accept the
  defaults. On the "Select Additional Tasks" screen, tick **Add to PATH** if
  it isn't already ticked.
- **Linux:** download the `.deb` (Ubuntu/Debian) or `.rpm` (Fedora) and
  install it with your package manager, or run
  `sudo snap install code --classic`.

### 1.2 Install Node.js

Node.js runs `wrangler`, the tool that deploys code to Cloudflare. You will
never write Node code yourself here — it's purely the engine.

**`Browser`** Go to https://nodejs.org and download the version marked
**LTS** (long-term support). Don't take "Current" — it's less stable and you
gain nothing from it.

- **macOS:** run the downloaded `.pkg` and click through the installer.
- **Windows:** run the downloaded `.msi`. Leave every option checked,
  including "Add to PATH".
- **Linux:** `sudo apt install nodejs npm` works but often ships an ancient
  version. Better:

  **`Terminal`**
  ```bash
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
  # close and reopen the terminal, then:
  nvm install --lts
  ```

### 1.3 Open the terminal inside VS Code

From here on, "Terminal" means the one inside VS Code.

**Open VS Code**, then press `` Ctrl + ` `` — that's the backtick key at the
top left of the keyboard, under Esc. Same shortcut on macOS, Windows and
Linux.

A panel opens along the bottom. If the shortcut doesn't work, use the menu:
**Terminal → New Terminal**.

**Windows:** the dropdown next to the `+` at the top right of that panel lets
you choose which shell to use. PowerShell and Command Prompt both work, but
see 1.5 — PowerShell needs one setting changed first.

### 1.4 Check both installs worked

**`Terminal`**
```bash
node --version
npm --version
```

You want two version numbers, something like `v22.11.0` and `10.9.0`. The
exact numbers don't matter as long as Node is v18 or higher.

**"command not found" / "is not recognized"** — Node didn't get added to your
PATH. Close VS Code completely, reopen it, and try again; the terminal only
picks up PATH changes when it launches. If it still fails, reinstall Node with
the "Add to PATH" option ticked.

### 1.5 Windows only — allow npm to run

If `npm --version` returns a red error mentioning
**このシステムではスクリプトの実行が無効になっているため** or
**"running scripts is disabled on this system"**, PowerShell is blocking it.

Node is fine. The problem is that `npm` ships as a PowerShell script, and
PowerShell refuses to run any script by default.

**`Terminal`**
```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
```

Confirm with `Y` (or `はい`) and Enter. Then close the terminal — click the
trash icon in the terminal panel — and open a fresh one with `` Ctrl+` ``. Try
`npm --version` again.

`RemoteSigned` lets locally-created scripts run while still requiring anything
downloaded from the internet to be digitally signed. `-Scope CurrentUser`
applies it to your account only and needs no administrator rights. This is
Microsoft's recommended setting for a development machine.

**Don't want to change it?** Switch the terminal to Command Prompt instead:
the dropdown next to `+` → **Select Default Profile** (既定のプロファイルの選択)
→ **Command Prompt**. Open a new terminal. Command Prompt runs `npm.cmd`,
which the policy doesn't apply to, and everything below works identically.

---

## Part 2 — Create the accounts

Do these now so you're not interrupted later. All four are free to create.

### 2.1 Cloudflare

**`Browser`** https://dash.cloudflare.com/sign-up — email and password, then
confirm the verification email. You do **not** need to add a domain or a
payment method. The free plan covers everything here.

### 2.2 Reddit

**`Browser`** Any Reddit account works. If you're making a new one, it needs
to be email-verified before you can create an API app.

**Use a company account, not your personal one.** The credentials belong to
whichever account registers them, so if this is for the team, register it
under a shared team account rather than a personal one. It doesn't expose the
personal account either way — see the note at the end of Part 5 — but a
company account survives you leaving or deactivating.

### 2.3 X developer account (skip if you only want Reddit)

**`Browser`** https://developer.x.com → sign in → apply for developer access.
Approval is usually instant but can take a day.

X's API is pay-per-use with no free tier. For a brand keyword this runs a few
dollars a month. Same advice as Reddit: register it to a company account with
company billing, since every team member's searches bill to this one card.

### 2.4 Slack

You need a workspace where you're allowed to install apps. Check now: open
Slack, click the workspace name at the top left, and look for **Tools &
settings → Manage apps**. If you can reach it, you're fine.

If installing requires admin approval in your workspace, request it before you
start Part 6 — everything after that is blocked on it.

---

## Part 3 — Set up the project folder

### 3.1 Make the folder

**`Terminal`**
```bash
cd ~
mkdir called-out
cd called-out
```

`cd ~` moves to your home folder — `C:\Users\YourName` on Windows,
`/Users/YourName` on macOS. The project now lives at `~/called-out`.

### 3.2 Put the files in it

Download `worker.js`, `README.md` and `icon-512.png` from this conversation.
They'll land in your **Downloads** folder. Move them into `~/called-out`.

You can drag them in Finder or Explorer, or use the terminal:

**`Terminal` (macOS / Linux)**
```bash
mv ~/Downloads/worker.js ~/Downloads/README.md ~/Downloads/icon-512.png ~/called-out/
```

**`Terminal` (Windows PowerShell)**
```powershell
Move-Item ~\Downloads\worker.js,~\Downloads\README.md,~\Downloads\icon-512.png ~\called-out\
```

### 3.3 Open the folder in VS Code

> **If you already have another project open in VS Code, open a new window
> first: File → New Window.** VS Code's terminal always starts in whatever
> folder the window has open. Running the npm commands below inside an
> existing project installs wrangler into *that* project and modifies its
> `package.json`. One window per folder keeps them separate.

**In VS Code:** **File → Open Folder** → select `called-out` → **Open**.

The left sidebar now lists your three files. Reopen the terminal panel
(`` Ctrl+` ``) — it's now pointed at the project folder, which is what every
command below needs.

Confirm you're in the right place before running anything:

**`Terminal`**
```bash
pwd
```

This must print a path ending in `/called-out`. If it prints a different
project, you're in the wrong window.

Then check the files arrived:

**`Terminal`**
```bash
ls        # macOS/Linux
dir       # Windows
```

You should see `worker.js`, `README.md`, `icon-512.png`.

> **Already ran commands in the wrong folder?** If that folder is a git repo,
> `git status` will show `package.json` and `package-lock.json` modified. Undo
> with:
>
> ```bash
> git checkout package.json package-lock.json
> rm -rf node_modules && npm install
> ```

### 3.4 Initialise the project and install wrangler

**`Terminal`**
```bash
npm init -y
npm install --save-dev wrangler
```

`npm init -y` creates a `package.json`, a small bookkeeping file npm needs.
The second command downloads wrangler into a `node_modules` folder. It prints
a lot of text and takes 30–60 seconds. Yellow warnings are normal; only red
errors matter.

### 3.5 Connect wrangler to your Cloudflare account

**`Terminal`**
```bash
npx wrangler login
```

Your browser opens a Cloudflare page asking to authorise Wrangler. Click
**Allow**, then return to VS Code — the terminal will confirm you're logged in.

`npx` means "run the tool installed into this folder." That's why every
wrangler command below starts with it.

---

## Part 4 — Create the storage and config

### 4.1 Create the KV namespace

KV is Cloudflare's key-value storage. It holds each person's keyword list and
the record of which mentions have already been sent.

**`Terminal`**
```bash
npx wrangler kv namespace create WATCH
```

Output looks like:

```
🌀 Creating namespace with title "called-out-WATCH"
✨ Success!
Add the following to your configuration file:
[[kv_namespaces]]
binding = "WATCH"
id = "8f3c1d92a4b74e0f9c2d5e1a7b3f6c40"
```

**Copy that `id` value.** You need it in a moment.

> Error about an unknown command? Your wrangler predates v3.60. Use
> `npx wrangler kv:namespace create WATCH` — with a colon — instead.

### 4.2 Create wrangler.toml

**In VS Code:** hover over the `CALLED-OUT` folder name in the left sidebar
and click the **New File** icon (a page with a `+`). Name it exactly:

```
wrangler.toml
```

**`VS Code`** — paste this into the empty file:

```toml
name = "called-out"
main = "worker.js"
compatibility_date = "2026-01-01"

[triggers]
crons = ["* * * * *"]

[[kv_namespaces]]
binding = "WATCH"
id = "PASTE_YOUR_ID_HERE"

[vars]
REDDIT_USER_AGENT = "web:called-out:v1.0 (by /u/YOUR_REDDIT_USERNAME)"
```

Now edit two lines:

1. Replace `PASTE_YOUR_ID_HERE` with the id from 4.1. Keep the quotes.
2. Replace `YOUR_REDDIT_USERNAME` with the Reddit username that will own the
   API app. Keep the `/u/`.

**Save the file:** `Cmd+S` (macOS) or `Ctrl+S` (Windows/Linux). VS Code shows
a dot next to the filename when there are unsaved changes.

**What these settings do:**

- `name = "called-out"` — becomes part of your Worker's URL.
- `main = "worker.js"` — which file to deploy. Must match your filename.
- `crons = ["* * * * *"]` — run every minute. This is **not** your check
  interval. The Worker wakes each minute and only acts on watchers that are
  actually due; the 10-minute default is enforced in code. Cloudflare crons
  are fixed at deploy time, so this is the only way to have an interval that's
  changeable from Slack.
- `REDDIT_USER_AGENT` — Reddit wants to know who's calling. A real username
  here gets you throttled less.

### 4.3 First deploy

**`Terminal`**
```bash
npx wrangler deploy
```

**First time only:** wrangler will say you need to register a workers.dev
subdomain and ask `Would you like to register a workers.dev subdomain now?`
Press `Y`, then choose a name.

This subdomain is **account-wide, not per-project** — every Worker you ever
deploy on this Cloudflare account will live at
`<worker-name>.<your-subdomain>.workers.dev`. So pick something durable and
neutral — your team or company name works well — rather than something
specific to this app. It also has to be
globally unique across all Cloudflare users, so add a suffix if your first
choice is taken.

You can change it later in the dashboard, but that rewrites the URL of every
Worker on the account — which would break the three URLs you're about to give
Slack. Easier to choose once.

Near the end of the output you'll see your URL:

```
Uploaded called-out (2.31 sec)
Published called-out (0.42 sec)
  https://called-out.your-subdomain.workers.dev
```

**Copy that URL somewhere.** You'll paste it into Slack three times.

Check it's alive — substitute your own hostname:

**`Terminal`**
```bash
curl https://called-out.your-subdomain.workers.dev/health
```

Expected: `{"ok":true}`

The Slack routes return 401 right now. That's correct — no Slack credentials
yet.

---

## Part 5 — Reddit credentials

> **You'll see a link to Reddit's Responsible Builder Policy on this page.**
> It doesn't block app creation, but a few clauses are worth knowing. Reddit
> now expects apps to request access and be approved, to declare a clear
> purpose and scope, and to register once per use case — so create **one** app
> for the whole team rather than one each. Reading mentions internally in
> Slack is fine; selling, sharing or publishing the collected data, or using
> it to train a model, is not permitted without written approval. If the flow
> routes you to an access request form, fill it in. For a company deployment,
> have someone read the Data API Terms and confirm whether your use needs a
> commercial agreement — this guide isn't legal advice.

**`Browser`** Go to https://www.reddit.com/prefs/apps and scroll to the
bottom. Click **create another app...** (or **create an app...** if it's your
first).

Fill in the form:

| Field | What to put |
|---|---|
| name | `called-out` |
| type | Select the **script** radio button |
| description | leave blank |
| about url | leave blank |
| redirect uri | `http://localhost:8080` |

**Pick "script", not "web app".** Script apps authenticate as themselves with
no user login flow, which is exactly what the Worker does. Choosing web app
makes authentication fail later in a confusing way.

The redirect URI is a required field this app never uses. Any valid URL
satisfies it.

Click **create app**.

### Find the two values

The created app appears as a small box. Two things in it matter:

- **Client ID** — a random string of roughly 22 characters sitting directly
  under the app's name, just below the words "personal use script". **It has
  no label.** This is the single most common thing people get wrong on this
  page.
- **Client secret** — further down, on the line labelled `secret`.

Copy both into a scratch note. They get pasted into the terminal in Part 8.

> **Does this expose your Reddit account?** No. The client-credentials grant
> authenticates as the *app*, not as you. It can't read your DMs,
> subscriptions or saved posts, and it can't post anything as you. It reads
> public data — the same data any logged-out visitor sees. Your account's only
> role is owning the registration.

---

## Part 6 — Create the Slack app

### 6.1 Create it from the manifest

**`Browser`** Go to https://api.slack.com/apps and click **Create New App**.

In the dialog, choose **From an app manifest**. Select your workspace, click
**Next**.

You'll see a text box with starter YAML in it. **Delete everything in that
box**, then paste the manifest below.

**Before pasting, replace both `your-subdomain` placeholders** with your real
Worker hostname from 4.3.

```yaml
display_information:
  name: Called Out
  description: Get a DM when your keywords come up on Reddit or X
  background_color: "#141519"
features:
  app_home:
    home_tab_enabled: true
    messages_tab_enabled: true
  bot_user:
    display_name: Called Out
    always_online: true
  slash_commands:
    - command: /calledout
      url: https://called-out.your-subdomain.workers.dev/slack/commands
      description: Add a keyword, or see what you're watching
      usage_hint: "[keyword]"
oauth_config:
  scopes:
    bot:
      - chat:write
      - im:write
      - commands
settings:
  interactivity:
    is_enabled: true
    request_url: https://called-out.your-subdomain.workers.dev/slack/interactive
  org_deploy_enabled: false
  socket_mode_enabled: false
```

Click **Next**, then **Create**.

> **Why there's no Events section here.** Slack sends a signed test request to
> the Events URL the moment you set it, and rejects the URL if the response is
> wrong. Your Worker doesn't have Slack's signing secret yet, so it would
> refuse that test and app creation would fail with a confusing error. Events
> get connected in Part 9, after the secret is in place.

### What each setting does

| Setting | Purpose |
|---|---|
| `home_tab_enabled` | The settings screen where you add keywords |
| `messages_tab_enabled` | Where your alert DMs appear |
| `chat:write` | Permission to send the alert messages |
| `im:write` | Permission to open a DM conversation with you |
| `commands` | Enables `/calledout` |
| `interactivity.request_url` | Where button clicks go. Not tested on save, so it's safe to set now. |
| `socket_mode_enabled: false` | Socket Mode is a different architecture. We're using plain HTTP. |

### 6.2 Install it to your workspace

**`Browser`** In the left sidebar of your app's settings page, click **Install
App**, then **Install to Workspace**, then **Allow**.

If your workspace requires admin approval, this submits a request instead.
Wait for approval before continuing.

### 6.3 Collect the two credentials

**Bot User OAuth Token:** left sidebar → **OAuth & Permissions**. It's at the
top and starts with `xoxb-`. Click **Copy**.

**Signing Secret:** left sidebar → **Basic Information** → scroll to **App
Credentials** → find **Signing Secret** → click **Show**, then copy.

Add both to your scratch note alongside the Reddit values.

The signing secret is what lets the Worker verify a request genuinely came
from Slack. Without it, anyone who discovered your Worker's URL could send DMs
as your app.

### 6.4 Upload the icon

**`Browser`** Still on **Basic Information**, scroll to **Display
Information**. Click the icon area and upload **`icon-512.png`**.

Use the PNG. Slack rejects SVG files. It wants a square image at least
512×512, which this is. The PNG has square corners deliberately — Slack
applies its own rounding, and a pre-rounded image ends up rounded twice.

Click **Save Changes** at the bottom.

---

## Part 7 — X bearer token

Skip this if you only want Reddit — but then turn the X source **off** in the
app's Home tab afterwards, or it'll sit there showing "Needs setup".

**`Browser`** Go to https://developer.x.com and open the **Developer Portal**.

1. **Set a spending cap first.** Find the billing or usage settings and set a
   monthly limit — $10 is generous for a brand keyword. X bills per result
   returned, so a specific term is cheap and a broad one is not. The cap costs
   nothing and prevents surprises.
2. Open your project → your app → the **Keys and tokens** tab.
3. Under **Bearer Token**, click **Generate**.
4. Copy it immediately. X shows it once — lose it and you have to regenerate.

A bearer token is app-only authentication: it reads public data and cannot act
as any user or see anything private on your account.

---

## Part 8 — Store the credentials and redeploy

Secrets are encrypted by Cloudflare and never appear in your files, so the
project folder stays safe to share or commit to git.

Run these one at a time. Each prompts you to paste a value.

**`Terminal`**
```bash
npx wrangler secret put SLACK_BOT_TOKEN
```
Paste the `xoxb-...` token, press Enter.

```bash
npx wrangler secret put SLACK_SIGNING_SECRET
```
Paste the signing secret, press Enter.

```bash
npx wrangler secret put REDDIT_CLIENT_ID
```
Paste the unlabelled string from under the Reddit app name.

```bash
npx wrangler secret put REDDIT_CLIENT_SECRET
```
Paste the value from the `secret` line.

```bash
npx wrangler secret put X_BEARER_TOKEN
```
Paste the X bearer token. **Skip this command entirely if you're not using X.**

**Nothing appears on screen while you paste.** That's intentional — the
terminal hides secret input. Paste and press Enter even though it looks like
nothing happened. Don't paste twice.

Check they all registered:

**`Terminal`**
```bash
npx wrangler secret list
```

Then push them live:

**`Terminal`**
```bash
npx wrangler deploy
```

---

## Part 9 — Connect the Events URL

Now the Worker knows the signing secret, so it can pass Slack's test.

**`Browser`** In your Slack app settings, left sidebar → **Event
Subscriptions**.

1. Toggle **Enable Events** to **On**.
2. In the **Request URL** box, paste — with your hostname:

   ```
   https://called-out.your-subdomain.workers.dev/slack/events
   ```

3. Wait a second. A green **Verified** should appear next to the box. If it
   says the URL didn't respond correctly, see Troubleshooting — it's almost
   always a missing or mistyped signing secret.

4. Expand **Subscribe to bot events** → **Add Bot User Event** → search for
   and select **`app_home_opened`**.

5. Click **Save Changes** (bottom right).

6. If a yellow banner appears asking you to reinstall the app, click it and
   **Allow**.

That one event is what tells the Worker to draw your settings screen. Without
it the Home tab stays blank.

---

## Part 10 — First run

**In Slack:** look in the left sidebar under **Apps** for **Called Out**. If
it isn't there, click **Apps** → **Browse**. Click it, then the **Home** tab
at the top.

You should see the settings screen.

1. Click **Add keyword**. Type the word you want to watch — a product name,
   a brand, your username. Click **Add**. It appears in the list.
2. Click **Check now**.
3. Within a few seconds you should get a DM if anything matching turned up in
   the last 24 hours.

**Nothing arrived?** Expected for a quiet keyword — the app deliberately
ignores everything from before you installed it. Click **Look back**, pick a
date a week ago, and click **Search**.

### Watching it work

**`Terminal`**
```bash
npx wrangler tail
```

This streams live logs from the Worker. Leave it running and click around in
Slack — you'll see each request arrive, the cron firing every minute, and any
Reddit or X errors with their status codes. `Ctrl+C` stops it.

This is the most useful debugging tool here. If clicking a button in Slack
produces nothing in `wrangler tail`, the problem is on Slack's side — wrong
URL, or a setting that didn't save. If it produces an error, the problem is in
the Worker or a credential.

---

## Part 11 — Rolling it out to the team

Once it works for you, everyone else just opens the app in Slack and adds
their own keywords. No further setup, and no Reddit or X credentials of their
own.

Two things to know before you announce it:

**Your accounts aren't exposed.** Both credentials are app-only. Teammates
gain no access to your Reddit or X account.

**X costs scale with how many people watch the same term.** Each person's
search runs separately, so five people watching the same word means five searches
returning the same results, billed five times. Reddit is free, so this only
affects X. If the team gets large, ask me about adding a shared result cache —
it fetches each distinct keyword once and fans the results out, which stops
cost scaling with headcount.

---

## Troubleshooting

**"Your URL didn't respond with the value of the challenge parameter"**
The signing secret is missing, wrong, or you set it but didn't redeploy. Run
`npx wrangler secret list` to confirm `SLACK_SIGNING_SECRET` is listed, then
`npx wrangler deploy`, then retry the URL. A trailing space on a pasted secret
does this too.

**Windows: "このシステムではスクリプトの実行が無効になっているため" / "running scripts is disabled on this system"**
PowerShell blocking npm. See 1.5 above.

**`npx: command not found`**
Node isn't installed or isn't on your PATH. Close VS Code entirely, reopen,
try again. If it persists, reinstall Node with "Add to PATH" ticked.

**`wrangler deploy` can't find worker.js**
Your terminal isn't in the project folder. Run `pwd` to see where you are,
then `cd ~/called-out`. Using **File → Open Folder** before opening the
terminal avoids this.

**Home tab is blank**
Either `app_home_opened` isn't subscribed (Part 9 step 4) or Home Tab isn't
enabled under **App Home**. Run `wrangler tail` and open the tab — if nothing
appears in the log, the event isn't reaching your Worker.

**Buttons do nothing**
Interactivity is a separate setting from Events. Check **Interactivity &
Shortcuts** — the toggle must be on and the URL must end in
`/slack/interactive`.

**Matches appear in `wrangler tail` but no DM arrives**
Missing `im:write` scope. Add it under **OAuth & Permissions → Scopes → Bot
Token Scopes**, then reinstall the app. Scope changes need a reinstall.

**Reddit 403 errors**
Credentials missing or wrong, or `REDDIT_USER_AGENT` is still the placeholder.
Both matter more than you'd expect, because Reddit throttles Cloudflare's IP
ranges heavily.

**X 401** — bad or regenerated bearer token.
**X 429** — rate limited. Harmless; it retries on the next tick.

**Everything runs but finds nothing**
Reddit *comment* coverage is limited to the subreddits listed in
`DEFAULTS.subreddits` near the top of `worker.js`, because Reddit has no
comment search endpoint. Reddit *posts* are searched site-wide and need no
list. If mentions are happening in a subreddit you haven't listed, add it and
redeploy.

---

## Making changes later

Any edit follows the same loop:

**`VS Code`** edit `worker.js` → save → **`Terminal`** `npx wrangler deploy`

**Add subreddits for comment monitoring** — find `DEFAULTS.subreddits` near
the top of `worker.js` and add entries, without the `r/` prefix:

```js
subreddits: [
  'webdev',
  'programming',
  'SideProject',
  'startups',       // added
],
```

**Change how far back a normal check looks** — `lookbackHours`, also in
`DEFAULTS`. The default 24 is a safety net; dedupe means a bigger number won't
cause repeat alerts, just slower checks.

**Cap how many results a Look back sends** — `backfillCap`, default 40.

Keywords, check interval, sources and pausing are all changed inside Slack. No
redeploy needed for those.
