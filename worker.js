/**
 * Called Out — a Slack app that watches Reddit and X for your keywords
 * and sends you a DM when one comes up.
 *
 * Runs as a single Cloudflare Worker. See README.md for setup.
 *
 * Storage layout (KV, binding: WATCH)
 *   cfg:<slackUserId>            JSON config, one per person in the workspace
 *   seen:<slackUserId>:<itemId>  dedupe marker, expires after 14 days
 */

const DEFAULTS = {
  intervalMinutes: 10,
  sources: { reddit: true, x: true },
  // Reddit search covers posts site-wide. Comments have no search endpoint,
  // so those come from the new-comment stream of these subs specifically.
  subreddits: [
    'LearnJapanese',
    'japanese',
    'JapaneseInTheWild',
    'movingtojapan',
  ],
  // Bounds a normal run. Backfill overrides this with a chosen date.
  lookbackHours: 24,
  // Cap on how many alerts a single backfill will send, so a broad keyword
  // can't dump 400 DMs on someone.
  backfillCap: 40,
  seenTtlSeconds: 60 * 60 * 24 * 14,
};

const INTERVAL_CHOICES = [1, 5, 10, 15, 30, 60, 180];

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

export default {
  // Fires every minute. Each person's own interval is honoured by checking
  // nextRunAt — Cloudflare crons are fixed at deploy time, so per-user
  // scheduling has to live in the Worker rather than in wrangler.toml.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduler(env));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({ ok: true });
    }

    if (request.method !== 'POST') {
      return new Response('Not found', { status: 404 });
    }

    const body = await request.text();
    if (!(await verifySlackSignature(request, env.SLACK_SIGNING_SECRET, body))) {
      return new Response('Bad signature', { status: 401 });
    }

    switch (url.pathname) {
      case '/slack/events':
        return handleEvents(env, ctx, body);
      case '/slack/interactive':
        return handleInteractive(env, ctx, body);
      case '/slack/commands':
        return handleCommand(env, ctx, body);
      default:
        return new Response('Not found', { status: 404 });
    }
  },
};

// ---------------------------------------------------------------------------
// Slack request verification
// ---------------------------------------------------------------------------

async function verifySlackSignature(request, secret, body) {
  const ts = request.headers.get('x-slack-request-timestamp');
  const sig = request.headers.get('x-slack-signature');
  if (!ts || !sig || !secret) return false;

  // Reject anything older than five minutes to blunt replay attacks.
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`v0:${ts}:${body}`));
  const hex = [...new Uint8Array(mac)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return timingSafeEqual(`v0=${hex}`, sig);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

async function getConfig(env, userId) {
  const raw = await env.WATCH.get(`cfg:${userId}`);
  if (raw) return JSON.parse(raw);

  // First contact counts as install. Everything before this moment is
  // deliberately invisible until the person asks for it via Look back.
  const cfg = {
    userId,
    keywords: [],
    intervalMinutes: DEFAULTS.intervalMinutes,
    sources: { ...DEFAULTS.sources },
    subreddits: [...DEFAULTS.subreddits],
    installedAt: Math.floor(Date.now() / 1000),
    nextRunAt: 0,
    paused: false,
    dmChannel: null,
    xSinceId: null,
    lastRunAt: null,
    lastRunHits: 0,
  };
  await saveConfig(env, cfg);
  return cfg;
}

async function saveConfig(env, cfg) {
  await env.WATCH.put(`cfg:${cfg.userId}`, JSON.stringify(cfg));
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

async function handleEvents(env, ctx, body) {
  const payload = JSON.parse(body);

  if (payload.type === 'url_verification') {
    return new Response(payload.challenge, {
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  const event = payload.event;
  if (event?.type === 'app_home_opened' && event.tab === 'home') {
    ctx.waitUntil(publishHome(env, event.user));
  }

  return new Response('', { status: 200 });
}

// ---------------------------------------------------------------------------
// Interactivity
// ---------------------------------------------------------------------------

async function handleInteractive(env, ctx, body) {
  const params = new URLSearchParams(body);
  const payload = JSON.parse(params.get('payload'));
  const userId = payload.user.id;

  if (payload.type === 'block_actions') {
    const action = payload.actions[0];
    const [name, arg] = action.action_id.split('::');

    // Modals must open inside the trigger_id's 3-second window, so these
    // are awaited rather than deferred.
    switch (name) {
      case 'add_keyword':
        await slack(env, 'views.open', {
          trigger_id: payload.trigger_id,
          view: keywordModal(),
        });
        break;

      case 'remove_keyword': {
        const cfg = await getConfig(env, userId);
        cfg.keywords = cfg.keywords.filter((k) => k !== arg);
        await saveConfig(env, cfg);
        ctx.waitUntil(publishHome(env, userId, cfg));
        break;
      }

      case 'set_interval':
        await slack(env, 'views.open', {
          trigger_id: payload.trigger_id,
          view: intervalModal(await getConfig(env, userId)),
        });
        break;

      case 'backfill':
        await slack(env, 'views.open', {
          trigger_id: payload.trigger_id,
          view: backfillModal(),
        });
        break;

      case 'toggle_source': {
        const cfg = await getConfig(env, userId);
        cfg.sources[arg] = !cfg.sources[arg];
        await saveConfig(env, cfg);
        ctx.waitUntil(publishHome(env, userId, cfg));
        break;
      }

      case 'toggle_pause': {
        const cfg = await getConfig(env, userId);
        cfg.paused = !cfg.paused;
        await saveConfig(env, cfg);
        ctx.waitUntil(publishHome(env, userId, cfg));
        break;
      }

      case 'check_now': {
        const cfg = await getConfig(env, userId);
        ctx.waitUntil(
          runWatch(env, cfg, { floor: null }).then(() => publishHome(env, userId))
        );
        break;
      }
    }

    return new Response('', { status: 200 });
  }

  if (payload.type === 'view_submission') {
    return handleViewSubmission(env, ctx, payload, userId);
  }

  return new Response('', { status: 200 });
}

async function handleViewSubmission(env, ctx, payload, userId) {
  const callback = payload.view.callback_id;
  const values = payload.view.state.values;
  const cfg = await getConfig(env, userId);

  if (callback === 'submit_keyword') {
    const raw = values.keyword_block.keyword_input.value ?? '';
    const keyword = raw.trim();

    if (keyword.length < 2) {
      return Response.json({
        response_action: 'errors',
        errors: { keyword_block: 'Keywords need at least two characters.' },
      });
    }
    if (cfg.keywords.some((k) => k.toLowerCase() === keyword.toLowerCase())) {
      return Response.json({
        response_action: 'errors',
        errors: { keyword_block: `You're already watching ${keyword}.` },
      });
    }

    cfg.keywords.push(keyword);
    await saveConfig(env, cfg);
    ctx.waitUntil(publishHome(env, userId, cfg));
  }

  if (callback === 'submit_interval') {
    const chosen = Number(
      values.interval_block.interval_input.selected_option.value
    );
    cfg.intervalMinutes = chosen;
    cfg.nextRunAt = 0; // take effect on the next tick, not the next old cycle
    await saveConfig(env, cfg);
    ctx.waitUntil(publishHome(env, userId, cfg));
  }

  if (callback === 'submit_backfill') {
    const date = values.date_block.date_input.selected_date; // YYYY-MM-DD
    const floor = Math.floor(new Date(`${date}T00:00:00Z`).getTime() / 1000);

    ctx.waitUntil(
      (async () => {
        const hits = await runWatch(env, cfg, {
          floor,
          cap: DEFAULTS.backfillCap,
          backfill: true,
        });
        await dm(env, cfg, {
          text:
            hits === 0
              ? `No mentions found since ${date}.`
              : `Sent ${hits} older ${hits === 1 ? 'mention' : 'mentions'} from ${date} onward.` +
                (hits >= DEFAULTS.backfillCap
                  ? ` That's the ${DEFAULTS.backfillCap}-result limit — pick a later date to see the rest.`
                  : ''),
        });
        await publishHome(env, userId);
      })()
    );
  }

  return new Response('', { status: 200 });
}

// ---------------------------------------------------------------------------
// Slash command: /calledout [keyword]
// ---------------------------------------------------------------------------

async function handleCommand(env, ctx, body) {
  const params = new URLSearchParams(body);
  const userId = params.get('user_id');
  const text = (params.get('text') ?? '').trim();

  const cfg = await getConfig(env, userId);

  if (!text) {
    return Response.json({
      response_type: 'ephemeral',
      text:
        cfg.keywords.length === 0
          ? 'Not watching anything yet. Open the Called Out app to add a keyword, or run `/calledout bunpro`.'
          : `Watching ${cfg.keywords.map((k) => `*${k}*`).join(', ')}, checking every ${cfg.intervalMinutes} min.`,
    });
  }

  if (cfg.keywords.some((k) => k.toLowerCase() === text.toLowerCase())) {
    return Response.json({
      response_type: 'ephemeral',
      text: `Already watching *${text}*.`,
    });
  }

  cfg.keywords.push(text);
  await saveConfig(env, cfg);
  ctx.waitUntil(publishHome(env, userId, cfg));

  return Response.json({
    response_type: 'ephemeral',
    text: `Now watching *${text}*. You'll get a DM when it comes up on Reddit${cfg.sources.x ? ' or X' : ''}.`,
  });
}

// ---------------------------------------------------------------------------
// App Home
// ---------------------------------------------------------------------------

async function publishHome(env, userId, preloaded) {
  const cfg = preloaded ?? (await getConfig(env, userId));
  await slack(env, 'views.publish', {
    user_id: userId,
    view: buildHomeView(cfg, Boolean(env.X_BEARER_TOKEN)),
  });
}

function buildHomeView(cfg, xConfigured = true) {
  const blocks = [];

  blocks.push({
    type: 'header',
    text: { type: 'plain_text', text: 'Called Out', emoji: false },
  });

  blocks.push({
    type: 'context',
    elements: [
      {
        type: 'mrkdwn',
        text: cfg.paused
          ? ':double_vertical_bar: Paused — nothing is being checked.'
          : `Checking every ${cfg.intervalMinutes} min · ` +
            (cfg.lastRunAt
              ? `last checked <!date^${cfg.lastRunAt}^{time}|recently>`
              : 'first check pending'),
      },
    ],
  });

  blocks.push({ type: 'divider' });

  // Keywords
  blocks.push({
    type: 'section',
    text: { type: 'mrkdwn', text: '*Keywords*' },
  });

  if (cfg.keywords.length === 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: "You're not watching anything yet. Add a word or phrase and you'll get a DM whenever it shows up.",
      },
    });
  } else {
    for (const kw of cfg.keywords) {
      blocks.push({
        type: 'section',
        text: { type: 'mrkdwn', text: `\`${kw}\`` },
        accessory: {
          type: 'button',
          text: { type: 'plain_text', text: 'Remove' },
          action_id: `remove_keyword::${kw}`,
          value: kw,
        },
      });
    }
  }

  blocks.push({
    type: 'actions',
    elements: [
      {
        type: 'button',
        text: { type: 'plain_text', text: 'Add keyword' },
        style: 'primary',
        action_id: 'add_keyword',
      },
      {
        type: 'button',
        text: { type: 'plain_text', text: 'Check now' },
        action_id: 'check_now',
      },
      {
        type: 'button',
        text: { type: 'plain_text', text: 'Look back' },
        action_id: 'backfill',
      },
    ],
  });

  blocks.push({ type: 'divider' });

  // Sources
  blocks.push({ type: 'section', text: { type: 'mrkdwn', text: '*Where to look*' } });

  blocks.push({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Reddit* — posts everywhere, comments in ${cfg.subreddits.length} subreddits\n_Free._`,
    },
    accessory: {
      type: 'button',
      text: { type: 'plain_text', text: cfg.sources.reddit ? 'On' : 'Off' },
      style: cfg.sources.reddit ? 'primary' : undefined,
      action_id: 'toggle_source::reddit',
    },
  });

  blocks.push({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: xConfigured
        ? '*X* — posts from the last 7 days\n_Billed per result found, not per check. A brand name runs a few dollars a month; a broad term costs a lot more._'
        : '*X* — posts from the last 7 days\n_Add an X bearer token to the Worker to switch this on._',
    },
    accessory: {
      type: 'button',
      text: {
        type: 'plain_text',
        text: !xConfigured ? 'Needs setup' : cfg.sources.x ? 'On' : 'Off',
      },
      style: xConfigured && cfg.sources.x ? 'primary' : undefined,
      action_id: 'toggle_source::x',
    },
  });

  blocks.push({ type: 'divider' });

  // Schedule
  blocks.push({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*How often*\nEvery ${cfg.intervalMinutes} minutes.`,
    },
    accessory: {
      type: 'button',
      text: { type: 'plain_text', text: 'Change' },
      action_id: 'set_interval',
    },
  });

  blocks.push({
    type: 'actions',
    elements: [
      {
        type: 'button',
        text: {
          type: 'plain_text',
          text: cfg.paused ? 'Resume checking' : 'Pause checking',
        },
        style: cfg.paused ? 'primary' : 'danger',
        action_id: 'toggle_pause',
      },
    ],
  });

  blocks.push({
    type: 'context',
    elements: [
      {
        type: 'mrkdwn',
        text: `Watching from <!date^${cfg.installedAt}^{date_long_pretty}|install> onward. Use *Look back* for anything older.`,
      },
    ],
  });

  return { type: 'home', blocks };
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

function keywordModal() {
  return {
    type: 'modal',
    callback_id: 'submit_keyword',
    title: { type: 'plain_text', text: 'Add keyword' },
    submit: { type: 'plain_text', text: 'Add' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      {
        type: 'input',
        block_id: 'keyword_block',
        label: { type: 'plain_text', text: 'Word or phrase' },
        element: {
          type: 'plain_text_input',
          action_id: 'keyword_input',
          placeholder: { type: 'plain_text', text: 'Bunpro' },
        },
        hint: {
          type: 'plain_text',
          text: 'Case-insensitive. Matched as a whole word, so "bunpro" ignores "bunproof".',
        },
      },
    ],
  };
}

function intervalModal(cfg) {
  const options = INTERVAL_CHOICES.map((m) => ({
    text: {
      type: 'plain_text',
      text: m < 60 ? `Every ${m} minutes` : `Every ${m / 60} hour${m > 60 ? 's' : ''}`,
    },
    value: String(m),
  }));

  const current =
    options.find((o) => o.value === String(cfg.intervalMinutes)) ?? options[2];

  return {
    type: 'modal',
    callback_id: 'submit_interval',
    title: { type: 'plain_text', text: 'How often' },
    submit: { type: 'plain_text', text: 'Save' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      {
        type: 'input',
        block_id: 'interval_block',
        label: { type: 'plain_text', text: 'Check for new mentions' },
        element: {
          type: 'static_select',
          action_id: 'interval_input',
          options,
          initial_option: current,
        },
        hint: {
          type: 'plain_text',
          text: "Shorter intervals find things sooner. They don't cost more on X — billing is per result found, not per check.",
        },
      },
    ],
  };
}

function backfillModal() {
  const twoWeeksAgo = new Date(Date.now() - 14 * 86400_000)
    .toISOString()
    .slice(0, 10);

  return {
    type: 'modal',
    callback_id: 'submit_backfill',
    title: { type: 'plain_text', text: 'Look back' },
    submit: { type: 'plain_text', text: 'Search' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      {
        type: 'input',
        block_id: 'date_block',
        label: { type: 'plain_text', text: 'Search for mentions since' },
        element: {
          type: 'datepicker',
          action_id: 'date_input',
          initial_date: twoWeeksAgo,
        },
        hint: {
          type: 'plain_text',
          text: `Sends up to ${DEFAULTS.backfillCap} results as DMs. X only holds the last 7 days.`,
        },
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

async function runScheduler(env) {
  const now = Math.floor(Date.now() / 1000);
  let cursor;

  do {
    const list = await env.WATCH.list({ prefix: 'cfg:', cursor });
    cursor = list.list_complete ? null : list.cursor;

    for (const entry of list.keys) {
      const cfg = JSON.parse(await env.WATCH.get(entry.name));
      if (cfg.paused || cfg.keywords.length === 0) continue;
      if (cfg.nextRunAt && cfg.nextRunAt > now) continue;

      try {
        await runWatch(env, cfg, { floor: null });
      } catch (err) {
        console.error(`watch failed for ${cfg.userId}: ${err.message}`);
      }
    }
  } while (cursor);
}

// ---------------------------------------------------------------------------
// The actual watch
// ---------------------------------------------------------------------------

/**
 * @param floor   epoch seconds; null means "normal run" (install date, bounded
 *                by lookbackHours). A value means backfill from that instant.
 */
async function runWatch(env, cfg, { floor = null, cap = null, backfill = false }) {
  const now = Math.floor(Date.now() / 1000);

  const effectiveFloor =
    floor ??
    Math.max(cfg.installedAt, now - DEFAULTS.lookbackHours * 3600);

  const collected = [];

  if (cfg.sources.reddit) {
    try {
      collected.push(...(await fetchReddit(env, cfg, effectiveFloor, backfill)));
    } catch (err) {
      console.error(`reddit: ${err.message}`);
    }
  }

  if (cfg.sources.x) {
    try {
      collected.push(...(await fetchX(env, cfg, effectiveFloor, backfill)));
    } catch (err) {
      console.error(`x: ${err.message}`);
    }
  }

  const matches = collected
    .filter((item) => item.createdUtc >= effectiveFloor)
    .filter((item) => matchedKeywords(item.text, cfg.keywords).length > 0)
    .sort((a, b) => a.createdUtc - b.createdUtc);

  let sent = 0;
  for (const item of matches) {
    if (cap && sent >= cap) break;

    const key = `seen:${cfg.userId}:${item.id}`;
    if (await env.WATCH.get(key)) continue;

    await dm(env, cfg, { item, keywords: matchedKeywords(item.text, cfg.keywords) });
    await env.WATCH.put(key, '1', { expirationTtl: DEFAULTS.seenTtlSeconds });
    sent++;
  }

  cfg.lastRunAt = now;
  cfg.lastRunHits = sent;
  if (!backfill) cfg.nextRunAt = now + cfg.intervalMinutes * 60;
  await saveConfig(env, cfg);

  return sent;
}

// ---------------------------------------------------------------------------
// Reddit
// ---------------------------------------------------------------------------

async function redditToken(env) {
  if (!env.REDDIT_CLIENT_ID || !env.REDDIT_CLIENT_SECRET) return null;

  const cached = await env.WATCH.get('sys:reddit_token');
  if (cached) return cached;

  const basic = btoa(`${env.REDDIT_CLIENT_ID}:${env.REDDIT_CLIENT_SECRET}`);
  const res = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': userAgent(env),
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`auth ${res.status}`);

  const data = await res.json();
  await env.WATCH.put('sys:reddit_token', data.access_token, {
    expirationTtl: Math.max(60, (data.expires_in ?? 3600) - 120),
  });
  return data.access_token;
}

function userAgent(env) {
  return env.REDDIT_USER_AGENT ?? 'web:called-out:v1.0';
}

async function fetchReddit(env, cfg, floor, backfill) {
  const token = await redditToken(env);
  const base = token ? 'https://oauth.reddit.com' : 'https://www.reddit.com';
  const headers = { 'User-Agent': userAgent(env) };
  if (token) headers.Authorization = `Bearer ${token}`;

  const out = [];

  // Posts: site-wide search, paginated back to the floor on backfill runs.
  for (const keyword of cfg.keywords) {
    let after = null;
    const maxPages = backfill ? 8 : 1;

    for (let page = 0; page < maxPages; page++) {
      const url =
        `${base}/search.json?q=${encodeURIComponent(keyword)}` +
        `&sort=new&limit=100&type=link&raw_json=1` +
        (after ? `&after=${after}` : '');

      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`post search ${res.status}`);

      const data = await res.json();
      const children = data?.data?.children ?? [];
      if (children.length === 0) break;

      for (const c of children) {
        const d = c.data;
        out.push({
          source: 'reddit',
          kind: 'post',
          id: `t3_${d.id}`,
          context: `r/${d.subreddit}`,
          author: `u/${d.author}`,
          title: d.title,
          text: `${d.title}\n\n${d.selftext ?? ''}`,
          url: `https://www.reddit.com${d.permalink}`,
          createdUtc: d.created_utc,
        });
      }

      const oldest = children[children.length - 1].data.created_utc;
      after = data.data.after;
      if (!after || oldest < floor) break;
    }
  }

  // Comments: no search endpoint exists, so we read the new-comment stream
  // for the configured subs and match locally. Backfill can't reach further
  // than this stream goes, which is roughly the last 1,000 comments.
  if (cfg.subreddits.length > 0) {
    const subs = cfg.subreddits.join('+');
    let after = null;
    const maxPages = backfill ? 10 : 1;

    for (let page = 0; page < maxPages; page++) {
      const url =
        `${base}/r/${subs}/comments.json?limit=100&raw_json=1` +
        (after ? `&after=${after}` : '');

      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`comment stream ${res.status}`);

      const data = await res.json();
      const children = data?.data?.children ?? [];
      if (children.length === 0) break;

      for (const c of children) {
        const d = c.data;
        out.push({
          source: 'reddit',
          kind: 'comment',
          id: `t1_${d.id}`,
          context: `r/${d.subreddit}`,
          author: `u/${d.author}`,
          title: d.link_title ?? 'comment',
          text: d.body ?? '',
          url: `https://www.reddit.com${d.permalink}`,
          createdUtc: d.created_utc,
        });
      }

      const oldest = children[children.length - 1].data.created_utc;
      after = data.data.after;
      if (!after || oldest < floor) break;
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// X
// ---------------------------------------------------------------------------

async function fetchX(env, cfg, floor, backfill) {
  if (!env.X_BEARER_TOKEN) return [];

  const now = Math.floor(Date.now() / 1000);
  // Recent search only holds seven days. Clamp rather than erroring, and
  // pull back a minute so we don't sit exactly on the boundary.
  const earliest = now - 7 * 86400 + 60;
  const startTime = new Date(Math.max(floor, earliest) * 1000).toISOString();

  const query = cfg.keywords
    .map((k) => (k.includes(' ') ? `"${k}"` : k))
    .join(' OR ');

  const params = new URLSearchParams({
    query: `(${query}) -is:retweet`,
    max_results: '100',
    'tweet.fields': 'created_at,author_id,text',
    expansions: 'author_id',
    'user.fields': 'username',
  });

  // since_id is the cost lever: on a normal run it stops us re-reading
  // (and re-paying for) posts we've already seen.
  if (!backfill && cfg.xSinceId) {
    params.set('since_id', cfg.xSinceId);
  } else {
    params.set('start_time', startTime);
  }

  const res = await fetch(`https://api.x.com/2/tweets/search/recent?${params}`, {
    headers: { Authorization: `Bearer ${env.X_BEARER_TOKEN}` },
  });

  if (res.status === 429) throw new Error('rate limited');
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);

  const data = await res.json();
  const users = new Map(
    (data.includes?.users ?? []).map((u) => [u.id, u.username])
  );

  const items = (data.data ?? []).map((t) => {
    const username = users.get(t.author_id) ?? 'i';
    return {
      source: 'x',
      kind: 'post',
      id: `x_${t.id}`,
      context: 'X',
      author: `@${username}`,
      title: truncate(t.text, 80),
      text: t.text,
      url: `https://x.com/${username}/status/${t.id}`,
      createdUtc: Math.floor(new Date(t.created_at).getTime() / 1000),
    };
  });

  if (!backfill && data.meta?.newest_id) {
    cfg.xSinceId = data.meta.newest_id;
  }

  return items;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

function matchedKeywords(text, keywords) {
  if (!text) return [];
  return keywords.filter((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // \b never matches against CJK, so word boundaries are ASCII-only.
    const ascii = /^[\x00-\x7F]+$/.test(kw);
    const pattern = ascii ? `\\b${escaped}\\b` : escaped;
    return new RegExp(pattern, 'i').test(text);
  });
}

// ---------------------------------------------------------------------------
// Slack delivery
// ---------------------------------------------------------------------------

async function slack(env, method, payload) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: `Bearer ${env.SLACK_BOT_TOKEN}`,
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.error}`);
  return data;
}

async function dmChannel(env, cfg) {
  if (cfg.dmChannel) return cfg.dmChannel;
  const opened = await slack(env, 'conversations.open', { users: cfg.userId });
  cfg.dmChannel = opened.channel.id;
  await saveConfig(env, cfg);
  return cfg.dmChannel;
}

async function dm(env, cfg, { item, keywords, text }) {
  const channel = await dmChannel(env, cfg);

  if (text) {
    await slack(env, 'chat.postMessage', { channel, text });
    return;
  }

  const label = item.source === 'x' ? 'post on X' : `Reddit ${item.kind}`;
  const hits = keywords.map((k) => `*${k}*`).join(', ');

  await slack(env, 'chat.postMessage', {
    channel,
    // Fallback text is what the push notification on your phone shows.
    text: `${keywords.join(', ')} mentioned in ${item.context}: ${truncate(item.text, 120)}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text:
            `${hits} in a ${label}\n` +
            `<${item.url}|${escapeSlack(truncate(item.title, 120))}>`,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `>>> ${escapeSlack(truncate(item.text, 500))}`,
        },
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `${item.context} · ${item.author} · <!date^${Math.floor(
              item.createdUtc
            )}^{date_short_pretty} at {time}|recently>`,
          },
        ],
      },
    ],
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escapeSlack(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function truncate(text, n) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > n ? `${clean.slice(0, n - 1)}…` : clean;
}
