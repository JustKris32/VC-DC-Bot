require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const {
  Client, GatewayIntentBits, Events, ChannelType, MessageFlags, ActivityType, Partials, EmbedBuilder,
  AttachmentBuilder, PermissionFlagsBits, SlashCommandBuilder, InviteTargetType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const {
  joinVoiceChannel, getVoiceConnection, entersState, VoiceConnectionStatus,
} = require('@discordjs/voice');
const fun = require('./fun');
const chess = require('./chess');
const boardgames = require('./boardgames');
const aiMemory = require('./aiMemory');
const music = require('./music');

const DISCORD_ACTIVITIES = [
  { key: 'chess', name: 'Chess in the Park', appId: '832012774040141894', desc: 'Interactive built-in Discord Chess board inside Voice Channel' },
  { key: 'checkers', name: 'Checkers in the Park', appId: '832013003968348200', desc: 'Interactive built-in Discord Checkers inside Voice Channel' },
  { key: 'watch', name: 'Watch Together', appId: '880218394199220334', desc: 'Watch YouTube videos together inside Voice Channel' },
  { key: 'poker', name: 'Poker Night', appId: '755827207812677713', desc: 'Texas Hold’em Poker with friends in Voice Channel' },
  { key: 'putt', name: 'Putt Party', appId: '945737671223947305', desc: 'Mini-golf multiplayer game in Voice Channel' },
];

const activityCommand = new SlashCommandBuilder()
  .setName('activity')
  .setDescription('Launch an interactive Discord game/activity right inside a voice channel')
  .addStringOption(o => o.setName('game').setDescription('Pick an activity').setRequired(true)
    .addChoices(...DISCORD_ACTIVITIES.map(a => ({ name: a.name, value: a.key }))))
  .addChannelOption(o => o.setName('channel').setDescription('Voice channel (defaults to yours or the AFK channel)').addChannelTypes(ChannelType.GuildVoice));

// Store config.json in DATA_DIR (or legacy RAILWAY_VOLUME_MOUNT_PATH), defaulting to the app directory
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || __dirname;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
const FILE = path.join(DATA_DIR, 'config.json');
let config = {};
try { config = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
const save = () => {
  try {
    fs.writeFileSync(FILE, JSON.stringify(config, null, 2));
  } catch (err) {
    console.error('Could not save config.json:', err.message);
  }
};

function resolveTimeZone(raw) {
  const input = String(raw || '').trim();
  const isValid = tz => {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
  };
  if (!input) return 'Asia/Manila';
  if (isValid(input)) return input;
  const upper = input.toUpperCase();
  const aliases = { PHT: 'Asia/Manila', PST: 'America/Los_Angeles', EST: 'America/New_York', CST: 'America/Chicago', MST: 'America/Denver', GMT: 'UTC', UTC: 'UTC', JST: 'Asia/Tokyo', KST: 'Asia/Seoul', SGT: 'Asia/Singapore' };
  if (aliases[upper] && isValid(aliases[upper])) return aliases[upper];
  // Convert GMT+8 / UTC-5 style offsets to valid IANA Etc/GMT zones (note inverted POSIX sign)
  const m = input.match(/^(?:GMT|UTC)\s*([+-])\s*(\d{1,2})(?::?00)?$/i);
  if (m) {
    const hrs = Number(m[2]);
    if (hrs === 0) return 'UTC';
    if (hrs >= 1 && hrs <= 14) {
      const inverted = m[1] === '+' ? `Etc/GMT-${hrs}` : `Etc/GMT+${hrs}`;
      if (isValid(inverted)) return inverted;
    }
  }
  console.warn(`Invalid TIMEZONE "${input}" — falling back to Asia/Manila.`);
  return 'Asia/Manila';
}
const TIMEZONE = resolveTimeZone(process.env.TIMEZONE);
const DEFAULT_PREFIX = String(process.env.BOT_PREFIX || '!').trim().slice(0, 5) || '!';
const DEFAULT_REMINDER = 'Friendly reminder to hydrate, stretch, and check in!';
const DEFAULT_NEW_YEAR_LETTER = [
  'As the clock strikes midnight and we say goodbye to {prevYear}, I just wanted to take a moment to thank every single one of you for being part of this little corner of the internet.',
  '',
  'Whether we spent the year talking late into the night, dropping random memes, spamming commands, listening to music together, laughing over silly moments, or just quietly sitting in voice chat keeping each other company — thank you for making {prevYear} a whole lot warmer and brighter.',
  '',
  'Not every day of {prevYear} was easy. Some days felt heavy, some flew by, and some tested our patience. If you made it through all of that and you’re still here reading this right now, I’m genuinely proud of you. You did better than you give yourself credit for.',
  '',
  'Here’s to {year}:',
  '• To calmer minds, lighter hearts, and real rest when you need it.',
  '• To plans that finally make it out of the group chat.',
  '• To good music, unforgettable late-night calls, new inside jokes, and small wins worth celebrating.',
  '• To healthier days, kinder surprises, and staying close to the people who make life feel like home.',
  '',
  'Leave the weight of {prevYear} behind, keep the lessons, cherish the memories, and step into {year} knowing you never have to walk through it alone — this server will always be right here.',
  '',
  'Happy New Year, everyone. Let’s make {year} a good one. 🥂✨',
].join('\n');
const DEFAULT_FAVORITES = ['joke', 'meme', 'roast', 'trivia', 'wouldyourather', 'slots'];

function getZonedParts(date = new Date(), tz = TIMEZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date).map(p => [p.type, p.value])
  );
  const hour = parts.hour === '24' ? '00' : String(parts.hour).padStart(2, '0');
  const secNum = Number(parts.second);
  return {
    year: Number(parts.year),
    month: String(parts.month).padStart(2, '0'),
    day: String(parts.day).padStart(2, '0'),
    hour,
    minute: Number(parts.minute),
    second: secNum >= 60 ? 0 : secNum,
  };
}

function msUntilNextMidnight(date = new Date(), tz = TIMEZONE) {
  const zp = getZonedParts(date, tz);
  const nowSecMs = Math.floor(date.getTime() / 1000) * 1000;
  const wallAsUtcMs = Date.UTC(zp.year, Number(zp.month) - 1, Number(zp.day), Number(zp.hour), zp.minute, zp.second);
  const offsetMs = wallAsUtcMs - nowSecMs;
  const nextMidnightWallMs = Date.UTC(zp.year, Number(zp.month) - 1, Number(zp.day) + 1, 0, 0, 0);
  return (nextMidnightWallMs - offsetMs) - date.getTime();
}

function findGeneralChannel(guild, preferredId = '') {
  if (!guild) return null;
  if (preferredId) {
    const saved = guild.channels.cache.get(preferredId);
    if (saved && canSend(guild, saved)) return saved;
  }
  const writable = [...guild.channels.cache.values()]
    .filter(c => canSend(guild, c))
    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0));
  if (!writable.length) return null;
  const exact = writable.find(c => /^general$/i.test(c.name.trim()));
  if (exact) return exact;
  const fuzzy = writable.find(c => /general|gen[-_\s]?chat|main[-_\s]?chat/i.test(c.name));
  if (fuzzy) return fuzzy;
  if (guild.systemChannel && canSend(guild, guild.systemChannel)) return guild.systemChannel;
  return writable.find(c => /\bchat\b/i.test(c.name) && !/log|mod|admin|staff|alert/i.test(c.name)) || writable[0];
}

const NEW_YEAR_MILESTONES = [
  ...Array.from({ length: 12 }, (_, idx) => {
    const hours = 12 - idx;
    const hour = 24 - hours;
    return {
      key: `h${hours}`,
      kind: 'hour',
      value: hours,
      hour,
      minuteStart: 0,
      minuteEnd: 5,
      label: hours === 1 ? '1 hour left' : `${hours} hours left`,
      atLabel: `${String(hour).padStart(2, '0')}:00`,
    };
  }),
  { key: 'm30', kind: 'minute', value: 30, hour: 23, minuteStart: 30, minuteEnd: 32, label: '30 minutes left', atLabel: '23:30' },
  { key: 'm20', kind: 'minute', value: 20, hour: 23, minuteStart: 40, minuteEnd: 42, label: '20 minutes left', atLabel: '23:40' },
  { key: 'm10', kind: 'minute', value: 10, hour: 23, minuteStart: 50, minuteEnd: 52, label: '10 minutes left', atLabel: '23:50' },
  { key: 'm5', kind: 'minute', value: 5, hour: 23, minuteStart: 55, minuteEnd: 57, label: '5 minutes left', atLabel: '23:55' },
];

const NEW_YEAR_FINAL_SECONDS = [
  { key: 's60', kind: 'second', value: 60, ping: true, plain: false, label: '60 seconds left', atLabel: '23:59:00' },
  { key: 's50', kind: 'second', value: 50, ping: true, plain: false, label: '50 seconds left', atLabel: '23:59:10' },
  { key: 's40', kind: 'second', value: 40, ping: true, plain: false, label: '40 seconds left', atLabel: '23:59:20' },
  { key: 's30', kind: 'second', value: 30, ping: true, plain: false, label: '30 seconds left', atLabel: '23:59:30' },
  { key: 's20', kind: 'second', value: 20, ping: true, plain: false, label: '20 seconds left', atLabel: '23:59:40' },
  ...Array.from({ length: 11 }, (_, idx) => {
    const value = 10 - idx;
    const atLabel = value === 0 ? '00:00:00' : `23:59:${String(60 - value).padStart(2, '0')}`;
    return { key: `s${value}`, kind: 'second', value, ping: false, plain: true, label: String(value), atLabel };
  }),
];

function findNewYearMilestone(key) {
  return NEW_YEAR_MILESTONES.find(m => m.key === key)
    || NEW_YEAR_FINAL_SECONDS.find(m => m.key === key)
    || null;
}

function getNewYearCountdownMilestone(zp = getZonedParts()) {
  if (zp.month !== '12' || zp.day !== '31') return null;
  const h = Number(zp.hour);
  const m = Number(zp.minute);
  return NEW_YEAR_MILESTONES.find(ms => h === ms.hour && m >= ms.minuteStart && m <= ms.minuteEnd) || null;
}

function getNextNewYearCountdown(zp = getZonedParts(), sentKeys = []) {
  const sent = new Set(Array.isArray(sentKeys) ? sentKeys : []);
  if (zp.month === '12' && zp.day === '31') {
    const nowMins = Number(zp.hour) * 60 + Number(zp.minute);
    const next = NEW_YEAR_MILESTONES.find(ms => {
      if (sent.has(ms.key)) return false;
      const msMins = ms.hour * 60 + ms.minuteStart;
      return msMins >= nowMins - (ms.minuteEnd - ms.minuteStart);
    });
    if (next) return { key: next.key, label: next.label, atLabel: next.atLabel, dateLabel: 'Dec 31' };
    const secsLeft = (23 - Number(zp.hour)) * 3600 + (59 - Number(zp.minute)) * 60 + (60 - Number(zp.second || 0));
    const nextSec = NEW_YEAR_FINAL_SECONDS.find(ms => !sent.has(ms.key) && ms.value <= secsLeft + 2);
    if (nextSec) return { key: nextSec.key, label: nextSec.plain ? `${nextSec.value} (plain)` : nextSec.label, atLabel: nextSec.atLabel, dateLabel: nextSec.value === 0 ? 'Jan 1' : 'Dec 31' };
    return { key: 'midnight', label: 'Happy New Year letter', atLabel: '00:00', dateLabel: 'Jan 1' };
  }
  if (zp.month === '01' && zp.day === '01' && zp.hour === '00' && zp.minute <= 10) {
    return { key: 'midnight', label: 'Happy New Year letter', atLabel: '00:00', dateLabel: 'Jan 1' };
  }
  const first = NEW_YEAR_MILESTONES[0];
  return { key: first.key, label: first.label, atLabel: first.atLabel, dateLabel: 'Dec 31' };
}

function buildCountdownBar(pct, width = 14) {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.round((clamped / 100) * width);
  return '▓'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}

function buildNewYearCountdownPayload(milestone, year, guild, options = {}) {
  const ms = typeof milestone === 'string' ? findNewYearMilestone(milestone) : milestone;
  if (!ms) return null;

  // Final 10 → 0 seconds: pure plain text number, zero @everyone, zero embed
  if (ms.plain) {
    return {
      content: String(ms.value),
      allowedMentions: { parse: [] },
    };
  }

  const targetYear = Number(year) || getNextNewYearYear();
  const prevYear = targetYear - 1;
  const ping = options.ping !== false;
  const prefix = ping ? '@everyone ' : '';
  const serverName = guild?.name || 'our server';

  const HOUR_SCRIPTS = {
    12: {
      color: 0x38bdf8,
      pingLine: `**12 hours left** till **${targetYear}**! Half a day to go!`,
      title: `🕛 Halfway to ${targetYear}! — 12 Hours Left`,
      body: `We’re officially on the final 12-hour stretch of **${prevYear}**. Deep breath, good vibes, and let’s finish the year strong.`,
      prompt: `💬 **Warm-up question:** Describe your ${prevYear} in **three words** below!`,
      next: '11 hours left',
      pct: 5,
    },
    11: {
      color: 0x6366f1,
      pingLine: `**11 hours left** till **${targetYear}**!`,
      title: `⏳ 11 Hours Left Until ${targetYear}`,
      body: `Time is already sneaking up on us. Whether you’re chilling, cooking, commuting, or doomscrolling — you’re part of the countdown now.`,
      prompt: `🎶 **Vibe check:** What song was your personal anthem of ${prevYear}? Queue it later with \`.play\`!`,
      next: '10 hours left',
      pct: 12,
    },
    10: {
      color: 0x6366f1,
      pingLine: `**10 hours left** till **${targetYear}**! Single digits soon!`,
      title: `✨ 10 Hours Left Until ${targetYear}`,
      body: `Double-digit final countdown! Only ten hours left of **${prevYear}** before we flip the calendar to something brand new.`,
      prompt: `📸 **Memory drop:** What’s one random moment or screenshot from ${prevYear} that still makes you smile?`,
      next: '9 hours left',
      pct: 20,
    },
    9: {
      color: 0x818cf8,
      pingLine: `**9 hours left** till **${targetYear}** — we’re in single digits!`,
      title: `🌙 9 Hours Left Until ${targetYear}`,
      body: `Single digits unlocked! Every hour from here on out hits a little harder. Take a second to appreciate how far you made it this year.`,
      prompt: `🍜 **Food check:** What’s on your New Year’s Eve menu tonight?`,
      next: '8 hours left',
      pct: 27,
    },
    8: {
      color: 0x8b5cf6,
      pingLine: `**8 hours left** till **${targetYear}**!`,
      title: `💜 8 Hours Left Until ${targetYear}`,
      body: `Eight hours — basically one good night of sleep (or one legendary Discord call). The energy in **${serverName}** is officially building.`,
      prompt: `🏆 **Server awards:** Give a quick shoutout to someone in this server who made ${prevYear} better!`,
      next: '7 hours left',
      pct: 35,
    },
    7: {
      color: 0xa855f7,
      pingLine: `**7 hours left** till **${targetYear}**!`,
      title: `🔮 7 Hours Left Until ${targetYear}`,
      body: `Lucky number seven! You survived every awkward text, every Monday, every plot twist of **${prevYear}**. Respect.`,
      prompt: `🗑️ **Leave it behind:** Drop ONE habit, stress, or annoyance you’re officially leaving in ${prevYear}.`,
      next: '6 hours left',
      pct: 43,
    },
    6: {
      color: 0xc026d3,
      pingLine: `**6 hours left** till **${targetYear}**! Quarter-day countdown!`,
      title: `🎆 6 Hours Left Until ${targetYear}`,
      body: `Only six hours left! If you haven’t grabbed your snacks, drinks, or comfy hoodie yet — this is your gentle nudge.`,
      prompt: `🎯 **Manifesting:** What’s ONE realistic goal or dream you’re chasing in ${targetYear}?`,
      next: '5 hours left',
      pct: 52,
    },
    5: {
      color: 0xec4899,
      pingLine: `**5 hours left** till **${targetYear}**! Evening hype is on!`,
      title: `🌆 5 Hours Left Until ${targetYear}!`,
      body: `Five hours of **${prevYear}** left on the clock. Wrap up your errands, charge your phone, and get ready to spend the last stretch with the crew!`,
      prompt: `😂 **Roast check:** What was your funniest fail or “why did I do that” moment in ${prevYear}?`,
      next: '4 hours left',
      pct: 60,
    },
    4: {
      color: 0xf43f5e,
      pingLine: `**4 hours left** till **${targetYear}**!`,
      title: `🔥 4 Hours Left Until ${targetYear}!`,
      body: `Four hours! That’s literally just dinner, a couple of games, a handful of songs, and boom — hello **${targetYear}**.`,
      prompt: `♟️ **Hangout time:** Start a quick \`.play\` queue, challenge someone with \`/chess\`, or drop a \`/truthordare\`!`,
      next: '3 hours left',
      pct: 68,
    },
    3: {
      color: 0xf97316,
      pingLine: `**3 hours left** till **${targetYear}**! It’s getting real now!`,
      title: `🧡 3 Hours Left Until ${targetYear}!`,
      body: `Three hours left of **${prevYear}**! The group chat is warming up and the final chapter of the year is right here.`,
      prompt: `💌 **Say it now:** Drop one thing you’re genuinely grateful for from ${prevYear}.`,
      next: '2 hours left',
      pct: 77,
    },
    2: {
      color: 0xf59e0b,
      pingLine: `**2 hours left** till **${targetYear}**! Almost time!`,
      title: `✨ 2 Hours Left Until ${targetYear}!`,
      body: `Two short hours until midnight! Make sure your glass is full, your speakers are ready, and your favorite people know they’re appreciated.`,
      prompt: `🥂 **Quick poll:** Are you staying up past 2 AM tonight or knocking out right after the fireworks?`,
      next: '1 hour left',
      pct: 86,
    },
    1: {
      color: 0xfbbf24,
      pingLine: `**1 HOUR LEFT** till **${targetYear}**! Final hour of **${prevYear}**!`,
      title: `⏰ THE FINAL HOUR — 1 Hour Left Until ${targetYear}!`,
      body: `This is it — the **very last hour** of **${prevYear}**.\nTake a moment to breathe it all in. Thank you for laughing, talking, playing, and sticking around through another wild year.`,
      prompt: `🎙️ **Roll call:** React or say hello in chat if you’re ringing in **${targetYear}** right here with us!`,
      next: '30 minutes left',
      pct: 92,
    },
  };

  const MINUTE_SCRIPTS = {
    30: {
      color: 0xfb923c,
      pingLine: `**30 minutes left** till **${targetYear}**! Half an hour to go!`,
      title: `🥂 30 Minutes Left Until ${targetYear}!`,
      body: `Thirty minutes! From here we’re counting in minutes. Pour your drinks, pause the arguments, and put on your favorite midnight song!`,
      prompt: `🎶 **Final soundtrack:** What song should play at **11:59** tonight?`,
      next: '20 minutes left',
      pct: 95,
    },
    20: {
      color: 0xf97316,
      pingLine: `**20 minutes left** till **${targetYear}**!`,
      title: `🔥 20 Minutes Left Until ${targetYear}!`,
      body: `Twenty tiny minutes left in **${prevYear}**! Stop whatever boring task you’re still doing — it can wait until **${targetYear}**!`,
      prompt: `📱 **Last call:** Text the people you love and tell them Happy New Year before the signal jams!`,
      next: '10 minutes left',
      pct: 97,
    },
    10: {
      color: 0xf43f5e,
      pingLine: `**10 MINUTES LEFT** till **${targetYear}**! Gather up!`,
      title: `🎊 10 Minutes Left Until ${targetYear}!`,
      body: `**TEN. MINUTES.** Hop into voice chat if you want to scream the countdown together, or stay right here in **#general** and watch the final seconds fly!`,
      prompt: `🎆 **One last wish:** Drop your first wish for **${targetYear}** right now!`,
      next: '5 minutes left',
      pct: 98,
    },
    5: {
      color: 0xef4444,
      pingLine: `**5 MINUTES LEFT** till **${targetYear}**! Heartbeat check!`,
      title: `🚨 5 MINUTES LEFT UNTIL ${targetYear}!`,
      body: `Five minutes until we leave **${prevYear}** behind forever!\nEyes on the clock — at **23:59**, we drop into seconds: **60 → 50 → 40 → 30 → 20 → 10… 0!**`,
      prompt: `🥂 **Stand by everyone!** Make a wish, grab your cup, and get ready.`,
      next: '60 seconds left',
      pct: 99,
    },
  };

  const SECOND_SCRIPTS = {
    60: {
      color: 0xef4444,
      pingLine: `**60 SECONDS LEFT** till **${targetYear}**!!`,
      title: `🚨 60 SECONDS TO ${targetYear}!`,
      body: `**ONE. LAST. MINUTE. OF ${prevYear}!!**\nPut everything down and stay right here!`,
      next: '50 seconds left',
      pct: 99,
    },
    50: {
      color: 0xf43f5e,
      pingLine: `**50 seconds left** till **${targetYear}**!`,
      title: `⏱️ 50 Seconds Left!`,
      body: `**Fifty seconds!** Everything from **${prevYear}** is about to become a memory. ✨`,
      next: '40 seconds left',
      pct: 99,
    },
    40: {
      color: 0xf97316,
      pingLine: `**40 seconds left** till **${targetYear}**!`,
      title: `🔥 40 Seconds Left!`,
      body: `**Forty seconds!** Smile, take a deep breath, and feel that midnight magic. 🎆`,
      next: '30 seconds left',
      pct: 99,
    },
    30: {
      color: 0xf59e0b,
      pingLine: `**30 seconds left** till **${targetYear}**!`,
      title: `🥂 30 Seconds Left!`,
      body: `**Half a minute!** Glasses up — **${targetYear}** is knocking at the door!`,
      next: '20 seconds left',
      pct: 99,
    },
    20: {
      color: 0xfbbf24,
      pingLine: `**20 seconds left** till **${targetYear}**! HERE WE GO!`,
      title: `🎇 20 SECONDS LEFT — FINAL COUNTDOWN IN 10!`,
      body: `Get ready to count out loud!! **10 → 0** starts right after this! 🥂✨`,
      next: '10 → 0 (plain text)',
      pct: 100,
    },
  };

  const script = ms.kind === 'hour'
    ? HOUR_SCRIPTS[ms.value]
    : ms.kind === 'minute'
      ? MINUTE_SCRIPTS[ms.value]
      : SECOND_SCRIPTS[ms.value];

  const bar = buildCountdownBar(script?.pct ?? 50);
  const parts = [
    script?.body || `The countdown to **${targetYear}** is on!`,
    script?.prompt ? `\n${script.prompt}` : '',
    `\n\`${bar}\` **${script?.pct ?? 50}%** to **${targetYear}**`,
  ].filter(Boolean);

  const emb = new EmbedBuilder()
    .setColor(script?.color ?? 0xf59e0b)
    .setTitle(script?.title || `⏳ ${ms.label} until ${targetYear}`)
    .setDescription(parts.join('\n'))
    .setFooter({
      text: `${serverName} · Next: ${script?.next || 'Midnight'} · ${TIMEZONE}`.slice(0, 200),
    })
    .setTimestamp();

  return {
    content: `${prefix}🎆 ${script?.pingLine || `**${ms.label}** till **${targetYear}**!`}`,
    embeds: [emb],
    allowedMentions: { parse: ping ? ['everyone'] : [] },
  };
}

function buildNewYearPayload(year, guild, customText = '', options = {}) {
  const targetYear = Number(year) || (getZonedParts().year + 1);
  const prevYear = targetYear - 1;
  const ping = options.ping !== false;
  const raw = String(customText || '').trim() || DEFAULT_NEW_YEAR_LETTER;
  const body = raw
    .replace(/\{year\}/gi, String(targetYear))
    .replace(/\{prevYear\}/gi, String(prevYear))
    .replace(/\{server\}/gi, guild?.name || 'our server')
    .slice(0, 4000);
  const emb = new EmbedBuilder()
    .setColor(0xfbbf24)
    .setTitle(`✨ Happy New Year, ${targetYear}! 🎆`)
    .setDescription(body)
    .setFooter({ text: `Cheers to ${targetYear} · ${guild?.name || 'With love'} · Sent at midnight (${TIMEZONE})`.slice(0, 200) })
    .setTimestamp();
  return {
    content: `${ping ? '@everyone ' : ''}🎆 **Happy New Year, ${targetYear}!** 🥂`,
    embeds: [emb],
    allowedMentions: { parse: ping ? ['everyone'] : [] },
  };
}

function getNextNewYearYear() {
  const now = getZonedParts();
  return (now.month === '01' && now.day === '01' && now.hour === '00' && now.minute <= 10)
    ? now.year
    : now.year + 1;
}

// Per-server settings (migrate older config files that stored only the channel ID)
config.guilds ||= {};
for (const [key, value] of Object.entries(config)) {
  if (typeof value !== 'string' || !/^\d+$/.test(key)) continue;
  config.guilds[key] = { channel: value, active: true };
  delete config[key];
}
config.favorites = Array.isArray(config.favorites) ? config.favorites.filter(n => fun.names.has(n)) : [...DEFAULT_FAVORITES];
config.stats ||= { totalCommands: 0, messagesSent: 0, counts: {}, lastCommandAt: null };
config.stats.counts ||= {};
config.away ||= {};
config.reminders ||= [];
config.inbox ||= [];
config.savedStickers = Array.isArray(config.savedStickers) ? config.savedStickers : [];
config.chessGames = Array.isArray(config.chessGames) ? config.chessGames : [];
config.chessStats = config.chessStats && typeof config.chessStats === 'object' ? config.chessStats : {};
chess.loadGames(config);
const webChessGames = new Map(); // id -> ChessGame (dashboard sandbox games)
config.boardGames = Array.isArray(config.boardGames) ? config.boardGames : [];
config.arcadeStats = config.arcadeStats && typeof config.arcadeStats === 'object' ? config.arcadeStats : {};
aiMemory.ensureAiMemory(config);
boardgames.loadGames(config);
const webBoardGames = new Map(); // id -> board game state (dashboard sandbox)

const normalizeMatchMode = (val, allowed, fallback) => allowed.includes(val) ? val : fallback;
const settings = id => (config.guilds[id] ||= {});
const getGuildPrefix = id => (id && settings(id).prefix) ? (String(settings(id).prefix).trim() || DEFAULT_PREFIX) : DEFAULT_PREFIX;
let sawEmptyMessageContent = false;
for (const g of Object.values(config.guilds)) {
  for (const rule of g.autoreacts || []) {
    rule.id ||= crypto.randomUUID();
    if (!Array.isArray(rule.channelIds)) {
      rule.channelIds = rule.channelId ? [String(rule.channelId)] : [];
    } else {
      rule.channelIds = [...new Set(rule.channelIds.map(String).filter(Boolean))].slice(0, 50);
    }
    rule.enabled = rule.enabled !== false;
    rule.matchMode = normalizeMatchMode(rule.matchMode, ['contains', 'exact', 'startsWith'], 'contains');
    rule.chance = Number.isInteger(rule.chance) && rule.chance >= 1 && rule.chance <= 100 ? rule.chance : 100;
    rule.reactToOwner = Boolean(rule.reactToOwner);
  }
  for (const cmd of g.customCommands || []) {
    cmd.id ||= crypto.randomUUID();
    if (!Array.isArray(cmd.channelIds)) {
      cmd.channelIds = cmd.channelId ? [String(cmd.channelId)] : [];
    } else {
      cmd.channelIds = [...new Set(cmd.channelIds.map(String).filter(Boolean))].slice(0, 50);
    }
    cmd.enabled = cmd.enabled !== false;
    cmd.matchMode = normalizeMatchMode(cmd.matchMode, ['prefix', 'contains', 'exact'], cmd.exact === false ? 'contains' : 'prefix');
    cmd.cooldown = Number.isInteger(cmd.cooldown) && cmd.cooldown >= 0 && cmd.cooldown <= 300 ? cmd.cooldown : 4;
  }
}
for (const r of config.reminders) r.id ||= crypto.randomUUID();

const awayReason = entry => (typeof entry === 'string' ? entry : (entry?.reason || 'AFK'));
const awayName = (entry, fallback) => (typeof entry === 'object' && entry?.name ? entry.name : fallback);

function trackCommand(name) {
  config.stats.totalCommands = (config.stats.totalCommands || 0) + 1;
  config.stats.counts[name] = (config.stats.counts[name] || 0) + 1;
  config.stats.lastCommandAt = Date.now();
  save();
}

const logs = [];
function log(text, level = 'info') {
  let time;
  try { time = new Date().toLocaleString('en-US', { timeZone: TIMEZONE }); } catch { time = new Date().toISOString(); }
  console.log(text);
  logs.push({ at: Date.now(), time, level, text: String(text) });
  if (logs.length > 200) logs.shift();
}

const duration = ms => {
  const m = Math.floor(ms / 60_000);
  return `${Math.floor(m / 1440)}d ${Math.floor(m / 60) % 24}h ${m % 60}m`;
};

const PRESENCES = ['online', 'idle', 'dnd'];
const INTERVALS = [1, 2, 3, 6, 12];

function setPresence() {
  client.user?.setPresence({
    status: config.presence || 'online',
    activities: config.status
      ? [{ type: ActivityType.Custom, name: 'custom', state: config.status }]
      : [],
  });
}

function setStatusText(text, presence) {
  if (PRESENCES.includes(presence)) config.presence = presence;
  config.status = String(text || '').trim().slice(0, 128);
  save();
  setPresence();
}

async function post(guild, channelId, payload) {
  if (!channelId) return false;
  try {
    const channel = await guild.channels.fetch(channelId);
    const body = typeof payload === 'string'
      ? { content: payload, allowedMentions: { parse: [] } }
      : { allowedMentions: { parse: [] }, ...payload };
    return await channel.send(body);
  } catch (err) {
    log(`Could not send a message in ${guild.name}: ${err.message}`, 'error');
    return false;
  }
}

const client = new Client({
  // Message Content must also be switched on in the Developer Portal
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildExpressions,
  ],
  partials: [Partials.Channel], // needed to receive DMs
});

const command = (name, description) => new SlashCommandBuilder()
  .setName(name)
  .setDescription(description)
  .setDefaultMemberPermissions(process.env.OWNER_ID ? null : 0n);

const textChannel = o => o.setName('channel').setDescription('Leave empty to turn off')
  .addChannelTypes(ChannelType.GuildText);

const commands = [
  command('join', 'Set the AFK voice channel and join it')
    .addChannelOption(o => o.setName('channel').setDescription('Voice channel')
      .addChannelTypes(ChannelType.GuildVoice).setRequired(true)),
  command('leave', 'Leave voice and stop rejoining'),
  command('status', 'Show the channel, uptime and settings'),
  command('setstatus', 'Set the custom status of the bot')
    .addStringOption(o => o.setName('text').setDescription('Leave empty to clear').setMaxLength(128)),
  command('alerts', 'Set the channel for disconnect alerts')
    .addChannelOption(textChannel),
  command('reminder', 'Set the channel for the repeating reminder')
    .addChannelOption(textChannel)
    .addStringOption(o => o.setName('message').setDescription('Replace the reminder text').setMaxLength(2000))
    .addIntegerOption(o => o.setName('every').setDescription('Hours between reminders (default 1)')
      .addChoices(...INTERVALS.map(n => ({ name: `${n}h`, value: n })))),
  command('remindnow', 'Send the reminder right now'),
  command('rejoin', 'Reconnect to the saved voice channel'),
  command('presence', 'Set the online status of the bot')
    .addStringOption(o => o.setName('mode').setDescription('Status').setRequired(true)
      .addChoices(...PRESENCES.map(p => ({ name: p, value: p })))),
  command('say', 'Send a message as the bot')
    .addChannelOption(o => o.setName('channel').setDescription('Text channel')
      .addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addStringOption(o => o.setName('message').setDescription('Message').setMaxLength(2000).setRequired(true)),
  command('schedule', 'Daily join and leave times, leave both empty to clear')
    .addStringOption(o => o.setName('join').setDescription('24-hour time, like 08:00'))
    .addStringOption(o => o.setName('leave').setDescription('24-hour time, like 23:30')),
  command('inbox', 'Also copy messages sent to the bot into a channel')
    .addChannelOption(textChannel),
  command('autoreact', 'React to messages automatically')
    .addStringOption(o => o.setName('emoji').setDescription('Unicode, custom :name:, <:name:id>, or ID (leave empty to clear all)'))
    .addStringOption(o => o.setName('word').setDescription('Only messages matching this').setMaxLength(50))
    .addChannelOption(o => o.setName('channel').setDescription('Only in this channel (use dashboard for multiple)').addChannelTypes(ChannelType.GuildText))
    .addStringOption(o => o.setName('match').setDescription('How to match the word').addChoices(
      { name: 'Contains', value: 'contains' },
      { name: 'Exact message', value: 'exact' },
      { name: 'Starts with', value: 'startsWith' }
    )),
  command('prefix', 'View or change the text command prefix for this server')
    .addStringOption(o => o.setName('value').setDescription('New prefix, e.g. ! or ? or . (max 5 chars)').setMaxLength(5)),
  command('afkmode', 'Toggle bot VC AFK auto-join mode on or off (for music testing)')
    .addStringOption(o => o.setName('state').setDescription('Turn AFK mode on, off, or check status')
      .addChoices(
        { name: 'On (auto-stay muted in AFK VC)', value: 'on' },
        { name: 'Off (disable auto-rejoin for music)', value: 'off' },
        { name: 'Status', value: 'status' },
      )),
  command('newyear', 'Preview, customize, or send the New Year countdown & midnight letter')
    .addSubcommand(sc => sc.setName('preview').setDescription('Preview the New Year letter privately (no @everyone ping)'))
    .addSubcommand(sc => sc.setName('status').setDescription('Check the countdown schedule, next alert, and midnight letter'))
    .addSubcommand(sc => sc.setName('send').setDescription('Send the New Year letter right now (pings @everyone)')
      .addChannelOption(o => o.setName('channel').setDescription('Channel (defaults to #general)').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(sc => sc.setName('testcountdown').setDescription('Preview or send a New Year countdown alert')
      .addStringOption(o => o.setName('milestone').setDescription('Which countdown alert to test').setRequired(true)
        .addChoices(
          { name: '12 hours left', value: 'h12' },
          { name: '6 hours left', value: 'h6' },
          { name: '5 hours left', value: 'h5' },
          { name: '3 hours left', value: 'h3' },
          { name: '2 hours left', value: 'h2' },
          { name: '1 hour left', value: 'h1' },
          { name: '30 minutes left', value: 'm30' },
          { name: '20 minutes left', value: 'm20' },
          { name: '10 minutes left', value: 'm10' },
          { name: '5 minutes left', value: 'm5' },
          { name: '60 seconds left', value: 's60' },
          { name: '50 seconds left', value: 's50' },
          { name: '40 seconds left', value: 's40' },
          { name: '30 seconds left', value: 's30' },
          { name: '20 seconds left', value: 's20' },
          { name: '10 (plain number)', value: 's10' },
        ))
      .addBooleanOption(o => o.setName('send').setDescription('Actually post it to the channel (pings @everyone). Leave off to preview privately.'))
      .addChannelOption(o => o.setName('channel').setDescription('Target channel (defaults to #general)').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(sc => sc.setName('set').setDescription('Customize the New Year countdown & midnight letter settings')
      .addBooleanOption(o => o.setName('enabled').setDescription('Enable or disable automatic midnight letter'))
      .addBooleanOption(o => o.setName('countdown').setDescription('Enable or disable hourly/minute @everyone countdown'))
      .addChannelOption(o => o.setName('channel').setDescription('Target channel (leave empty to auto-detect #general)').addChannelTypes(ChannelType.GuildText))
      .addStringOption(o => o.setName('message').setDescription('Custom letter (supports {year}, {prevYear}, {server})').setMaxLength(3800))),
  ...fun.commands,
  ...fun.contextCommands,
  chess.chessCommand,
  ...boardgames.boardCommands,
  music.musicCommand,
  activityCommand,
].map(c => c.toJSON());

const busy = new Set();
const since = new Map();
const dropped = new Map();
const drops = new Map();
const reconnectTimers = new Map(); // guildId -> Timeout
const reconnectAttempts = new Map(); // guildId -> consecutive failed attempts
const snipes = new Map(); // channelId -> last deleted message (in-memory only)
const lastStickers = new Map(); // channelId -> last sticker sent (in-memory only)
const customCooldown = new Map(); // guildId:trigger -> last run timestamp
const history = new Map(); // guildId -> recent sent messages

const slot = s => Math.floor(Date.now() / (3_600_000 * (s.every || 1)));
const RECONNECT_DELAYS = [2_000, 4_000, 8_000, 15_000, 30_000];

function clearReconnect(guildId) {
  const timer = reconnectTimers.get(guildId);
  if (timer) {
    clearTimeout(timer);
    reconnectTimers.delete(guildId);
  }
}

const isAfkMode = guildId => settings(guildId).afkMode !== false;

async function announceMusic(guildId, channelId, payload) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild || !channelId) return false;
  return post(guild, channelId, payload);
}

async function setAfkMode(guild, enabled) {
  const s = settings(guild.id);
  const next = Boolean(enabled);
  s.afkMode = next;
  if (!next) {
    clearReconnect(guild.id);
    reconnectAttempts.delete(guild.id);
    save();
    if (!music.isMusicActive(guild.id) && !music.is247(guild.id)) {
      disconnect(guild.id);
    }
    log(`AFK mode turned OFF in ${guild.name}`, 'voice');
  } else {
    if (s.channel) s.active = true;
    save();
    log(`AFK mode turned ON in ${guild.name}`, 'voice');
    if (s.channel && !music.isMusicActive(guild.id)) {
      await ensure(guild);
    }
  }
  return next;
}

function scheduleReconnect(guild, reason = 'disconnected', immediate = false) {
  const s = settings(guild.id);
  if (!isAfkMode(guild.id) || !s.active || !s.channel || music.isMusicActive(guild.id) || music.is247(guild.id)) return;
  if (reconnectTimers.has(guild.id)) {
    if (!immediate) return;
    clearReconnect(guild.id);
  }
  const attempt = reconnectAttempts.get(guild.id) || 0;
  const delay = immediate
    ? 1_500
    : RECONNECT_DELAYS[Math.min(attempt, RECONNECT_DELAYS.length - 1)];
  reconnectAttempts.set(guild.id, immediate ? attempt : attempt + 1);
  log(`Scheduled VC rejoin in ${guild.name} in ${Math.round(delay / 1000 * 10) / 10}s (${reason})`, 'voice');
  const timer = setTimeout(() => {
    reconnectTimers.delete(guild.id);
    const cur = settings(guild.id);
    if (!isAfkMode(guild.id) || !cur.active || !cur.channel || music.isMusicActive(guild.id) || music.is247(guild.id)) return;
    ensure(guild).catch(err => log(`Rejoin attempt failed in ${guild.name}: ${err.message}`, 'error'));
  }, delay);
  if (typeof timer.unref === 'function') timer.unref();
  reconnectTimers.set(guild.id, timer);
}

async function markVoiceDrop(guild, text) {
  if (!since.delete(guild.id)) return false;
  dropped.set(guild.id, Date.now());
  drops.set(guild.id, (drops.get(guild.id) || 0) + 1);
  log(text, 'voice');
  await post(guild, settings(guild.id).alerts, 'I was kicked, disconnected, or moved. Rejoining now.');
  return true;
}

function restoreAfkAfterMusic(guildId) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;
  setTimeout(() => {
    if (music.isMusicActive(guildId) || music.is247(guildId)) return;
    const s = settings(guildId);
    if (!isAfkMode(guildId)) {
      disconnect(guildId);
      return;
    }
    if (!s.active || !s.channel) return;
    since.delete(guildId);
    ensure(guild).catch(() => {});
  }, 1500).unref?.();
}

async function ensure(guild) {
  const { channel: channelId, active } = settings(guild.id);
  if (!isAfkMode(guild.id) || !active || !channelId || busy.has(guild.id) || music.isMusicActive(guild.id) || music.is247(guild.id)) return;

  let connection = getVoiceConnection(guild.id);
  if (connection?.state.status === VoiceConnectionStatus.Ready &&
      guild.members.me?.voice.channelId === channelId) {
    // Returning from music mode in the same VC: re-mute self and stay self-deafened (never touching serverDeaf)
    const meVoice = guild.members.me?.voice;
    if (meVoice?.selfMute !== true || meVoice?.selfDeaf !== true) {
      connection.rejoin({
        channelId,
        selfMute: true,
        selfDeaf: true,
      });
    }
    clearReconnect(guild.id);
    reconnectAttempts.delete(guild.id);
    return;
  }

  const targetChannel = guild.channels.cache.get(channelId);
  if (targetChannel && targetChannel.type === ChannelType.GuildVoice) {
    const perms = targetChannel.permissionsFor(guild.members.me);
    if (perms && !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) {
      log(`Missing View Channel / Connect permission for ${targetChannel.name} in ${guild.name}`, 'error');
      scheduleReconnect(guild, 'missing permissions');
      return;
    }
  }

  clearReconnect(guild.id);
  busy.add(guild.id);
  let shouldRetry = false;
  try {
    await markVoiceDrop(guild, `Disconnected or moved in ${guild.name}`);
    connection?.destroy();
    const conn = joinVoiceChannel({
      channelId,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfMute: true,
      selfDeaf: true,
    });
    connection = conn;
    conn.on('error', err => log(`Voice error in ${guild.name}: ${err.message}`, 'error'));
    conn.on(VoiceConnectionStatus.Disconnected, async () => {
      if (!settings(guild.id).active || conn !== getVoiceConnection(guild.id)) return;
      try {
        // Give Discord 5s to handle benign voice server switches before forcing a full rejoin
        await Promise.race([
          entersState(conn, VoiceConnectionStatus.Signalling, 5_000),
          entersState(conn, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        if (!settings(guild.id).active) return;
        await markVoiceDrop(guild, `Voice connection dropped in ${guild.name}`);
        if (conn.state.status !== VoiceConnectionStatus.Destroyed) {
          conn.destroy();
        }
        scheduleReconnect(guild, 'connection lost', true);
      }
    });
    await entersState(conn, VoiceConnectionStatus.Ready, 20_000);
    since.set(guild.id, Date.now());
    reconnectAttempts.delete(guild.id);
    clearReconnect(guild.id);
    log(`Connected in ${guild.name}`, 'voice');
    if (dropped.has(guild.id)) {
      const away = duration(Date.now() - dropped.get(guild.id));
      dropped.delete(guild.id);
      await post(guild, settings(guild.id).alerts, `Rejoined <#${channelId}> (away ${away}).`);
    }
  } catch (err) {
    log(`Could not join in ${guild.name}: ${err.message}`, 'error');
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
      connection.destroy();
    }
    shouldRetry = true;
  } finally {
    busy.delete(guild.id);
    const now = settings(guild.id);
    if (!now.active) disconnect(guild.id);
    else if (now.channel !== channelId) {
      since.delete(guild.id);
      await ensure(guild);
    } else if (shouldRetry) {
      scheduleReconnect(guild, 'join failed');
    }
  }
}

function disconnect(guildId) {
  clearReconnect(guildId);
  reconnectAttempts.delete(guildId);
  since.delete(guildId);
  dropped.delete(guildId);
  getVoiceConnection(guildId)?.destroy();
}

async function join(guild, channel) {
  const perms = channel.permissionsFor(guild.members.me);
  if (!perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) return false;
  const s = settings(guild.id);
  if (s.channel !== channel.id) since.delete(guild.id);
  s.channel = channel.id;
  s.active = true;
  s.afkMode = true;
  save();
  await ensure(guild);
  return true;
}

function leave(guildId) {
  settings(guildId).active = false;
  save();
  disconnect(guildId);
  log('Left voice channel', 'voice');
}

async function rejoin(guild) {
  const s = settings(guild.id);
  if (!s.channel) return 'Pick a voice channel first.';
  s.active = true;
  save();
  clearReconnect(guild.id);
  reconnectAttempts.delete(guild.id);
  since.delete(guild.id);
  getVoiceConnection(guild.id)?.destroy();
  await ensure(guild);
  return since.has(guild.id) ? null : 'Could not join, check the logs.';
}

const canSend = (guild, channel) => channel?.type === ChannelType.GuildText &&
  channel.permissionsFor(guild.members.me)
    .has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]);

function reminderMessage(s) {
  const options = (s.reminderText || DEFAULT_REMINDER).split(/^---$/m).map(t => t.trim()).filter(Boolean);
  return options[Math.floor(Math.random() * options.length)] || DEFAULT_REMINDER;
}

function recordHistory(guildId, channelName, text, kind = 'message') {
  history.set(guildId, [{ text: String(text).slice(0, 500), channel: channelName, kind, at: Date.now() }, ...(history.get(guildId) || [])].slice(0, 20));
  config.stats.messagesSent = (config.stats.messagesSent || 0) + 1;
  save();
}

async function say(guild, channelId, text) {
  const channel = guild.channels.cache.get(channelId);
  if (!canSend(guild, channel) || !(await post(guild, channelId, text))) return false;
  recordHistory(guild.id, channel.name, text, 'message');
  return true;
}

function update(guild, changes) {
  const s = settings(guild.id);
  const next = {};
  for (const key of ['alerts', 'reminder', 'inbox']) {
    if (changes[key] === undefined) continue;
    if (changes[key] && !canSend(guild, guild.channels.cache.get(changes[key]))) {
      return 'I need View Channel and Send Messages permission in that channel.';
    }
    next[key] = changes[key] || null;
  }
  if (changes.every !== undefined) {
    if (!INTERVALS.includes(Number(changes.every))) return 'Pick 1, 2, 3, 6 or 12 hours.';
    next.every = Number(changes.every);
  }
  if (changes.reminderText !== undefined) {
    next.reminderText = String(changes.reminderText).trim().slice(0, 2000) || DEFAULT_REMINDER;
  }
  for (const key of ['joinAt', 'leaveAt']) {
    if (changes[key] === undefined) continue;
    if (changes[key] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(changes[key])) return 'Use 24-hour HH:MM, like 08:00.';
    next[key] = changes[key] || null;
  }
  if (changes.reminderEnabled !== undefined) {
    next.reminderEnabled = changes.reminderEnabled === true || changes.reminderEnabled === 'on' || changes.reminderEnabled === 'true';
  }
  const merged = { ...s, ...next };
  if (merged.joinAt && merged.joinAt === merged.leaveAt) return 'Join and leave times must differ.';
  if (merged.reminder !== s.reminder || merged.every !== s.every || (merged.reminderEnabled !== false && s.reminderEnabled === false)) next.lastHour = slot(merged);
  Object.assign(s, next);
  save();
  return null;
}

async function tick(guild) {
  const s = settings(guild.id);
  const clock = new Date().toLocaleTimeString('en-GB', {
    timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit',
  });
  const minute = Math.floor(Date.now() / 60_000);
  if (s.lastScheduled !== minute && (clock === s.joinAt || clock === s.leaveAt)) {
    s.lastScheduled = minute;
    if (clock === s.leaveAt) leave(guild.id);
    else if (s.channel) { s.active = true; save(); }
    log(`Schedule ran at ${clock} in ${guild.name}`, 'schedule');
  }

  const hour = slot(s);
  if (s.reminder && s.reminderEnabled !== false && s.lastHour !== hour) {
    s.lastHour = hour;
    save();
    await post(guild, s.reminder, reminderMessage(s));
    log(`Hourly reminder sent in ${guild.name}`, 'schedule');
  }

  await sendDueReminders(guild);

  const due = (s.queue || []).filter(m => m.at <= Date.now());
  if (due.length) {
    s.queue = s.queue.filter(m => !due.includes(m));
    save();
    for (const m of due) {
      if (!(await say(guild, m.channelId, m.text))) log(`Scheduled message failed in ${guild.name}`, 'error');
      else log(`Sent scheduled message in ${guild.name}`, 'schedule');
    }
  }

  if (!reconnectTimers.has(guild.id)) {
    await ensure(guild);
  }
}

const newYearFinalRunning = new Set(); // guildId currently running precision final 60s -> 0 -> letter sequence
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function runFinalNewYearSequence(guild, targetYear, midnightMs) {
  if (newYearFinalRunning.has(guild.id)) return;
  newYearFinalRunning.add(guild.id);
  try {
    const sInit = settings(guild.id);
    if (sInit.newYearSentYear !== targetYear || !Array.isArray(sInit.newYearSentKeys)) {
      sInit.newYearSentYear = targetYear;
      sInit.newYearSentKeys = [];
      save();
    }

    for (const ms of NEW_YEAR_FINAL_SECONDS) {
      const s = settings(guild.id);
      if (s.newYearCountdownEnabled === false) break;
      if (s.newYearSentKeys.includes(ms.key)) continue;

      const targetAt = midnightMs - ms.value * 1000;
      const maxLate = ms.plain ? 1500 : 4000;
      if (Date.now() - targetAt > maxLate) continue;

      const wait = targetAt - Date.now();
      if (wait > 0) await sleep(wait);

      // Re-check setting after waiting
      const sNow = settings(guild.id);
      if (sNow.newYearCountdownEnabled === false) break;
      if (sNow.newYearSentKeys.includes(ms.key)) continue;

      const target = findGeneralChannel(guild, sNow.newYearChannel);
      if (!target) continue;

      sNow.newYearSentKeys.push(ms.key);
      save();
      const payload = buildNewYearCountdownPayload(ms, targetYear, guild, { ping: ms.ping });
      const ok = await post(guild, target.id, payload);
      if (ok) {
        if (!ms.plain) {
          recordHistory(guild.id, target.name, `[New Year ${targetYear} Countdown: ${ms.label}]`, 'newyear');
          log(`Sent New Year ${targetYear} countdown (${ms.label}) to #${target.name} in ${guild.name}`, 'schedule');
        }
      } else {
        sNow.newYearSentKeys = sNow.newYearSentKeys.filter(k => k !== ms.key);
        save();
        log(`Failed to send New Year ${targetYear} countdown (${ms.label}) in ${guild.name}`, 'error');
      }
    }

    // Wait strictly until midnight (plus a short beat after "0") before sending the Happy New Year letter
    const waitMid = midnightMs + 250 - Date.now();
    if (waitMid > 0) await sleep(waitMid);

    const sFinal = settings(guild.id);
    if (sFinal.newYearEnabled !== false && sFinal.lastNewYearSent !== targetYear) {
      const target = findGeneralChannel(guild, sFinal.newYearChannel);
      if (target) {
        sFinal.lastNewYearSent = targetYear;
        save();
        const payload = buildNewYearPayload(targetYear, guild, sFinal.newYearText, { ping: true });
        const ok = await post(guild, target.id, payload);
        if (ok) {
          recordHistory(guild.id, target.name, `[Happy New Year ${targetYear} Letter]`, 'newyear');
          log(`Sent Happy New Year ${targetYear} letter to #${target.name} in ${guild.name}`, 'schedule');
        } else {
          sFinal.lastNewYearSent = null;
          save();
          log(`Failed to send Happy New Year ${targetYear} letter in ${guild.name}`, 'error');
        }
      }
    }
  } finally {
    newYearFinalRunning.delete(guild.id);
  }
}

async function checkNewYear(guild) {
  if (newYearFinalRunning.has(guild.id)) return;
  const s = settings(guild.id);
  const now = new Date();
  const zp = getZonedParts(now);
  const targetYear = getNextNewYearYear();

  // Precision final-minute scheduler on Dec 31 (60s, 50s, 40s, 30s, 20s @everyone -> plain 10..0 -> letter)
  if (zp.month === '12' && zp.day === '31' && (s.newYearCountdownEnabled !== false || s.newYearEnabled !== false)) {
    const msLeft = msUntilNextMidnight(now, TIMEZONE);
    if (msLeft > 0 && msLeft <= 70_000) {
      runFinalNewYearSequence(guild, targetYear, now.getTime() + msLeft)
        .catch(err => log(`New Year final sequence error in ${guild.name}: ${err.message}`, 'error'));
      return;
    }
  }

  // Hourly (12h -> 1h) and minute (30, 20, 10, 5 min) @everyone countdown on Dec 31
  if (s.newYearCountdownEnabled !== false) {
    const ms = getNewYearCountdownMilestone(zp);
    if (ms) {
      if (s.newYearSentYear !== targetYear || !Array.isArray(s.newYearSentKeys)) {
        s.newYearSentYear = targetYear;
        s.newYearSentKeys = [];
      }
      if (!s.newYearSentKeys.includes(ms.key)) {
        const target = findGeneralChannel(guild, s.newYearChannel);
        if (target) {
          s.newYearSentKeys.push(ms.key);
          save();
          const payload = buildNewYearCountdownPayload(ms, targetYear, guild, { ping: true });
          const ok = await post(guild, target.id, payload);
          if (ok) {
            recordHistory(guild.id, target.name, `[New Year ${targetYear} Countdown: ${ms.label}]`, 'newyear');
            log(`Sent New Year ${targetYear} countdown (${ms.label}) to #${target.name} in ${guild.name}`, 'schedule');
          } else {
            s.newYearSentKeys = s.newYearSentKeys.filter(k => k !== ms.key);
            save();
            log(`Failed to send New Year ${targetYear} countdown (${ms.label}) in ${guild.name}`, 'error');
          }
        }
      }
    }
  }

  // Fallback Happy New Year letter window (00:00–00:10 Jan 1) in case the bot restarted right at midnight
  if (s.newYearEnabled !== false && zp.month === '01' && zp.day === '01' && zp.hour === '00' && zp.minute <= 10 && s.lastNewYearSent !== zp.year) {
    const target = findGeneralChannel(guild, s.newYearChannel);
    if (target) {
      s.lastNewYearSent = zp.year;
      save();
      const payload = buildNewYearPayload(zp.year, guild, s.newYearText, { ping: true });
      const ok = await post(guild, target.id, payload);
      if (ok) {
        recordHistory(guild.id, target.name, `[Happy New Year ${zp.year} Letter]`, 'newyear');
        log(`Sent Happy New Year ${zp.year} letter to #${target.name} in ${guild.name}`, 'schedule');
      } else {
        s.lastNewYearSent = null;
        save();
        log(`Failed to send Happy New Year ${zp.year} letter in ${guild.name}`, 'error');
      }
    }
  }
}

client.once(Events.ClientReady, async () => {
  log(`Logged in as ${client.user.tag}`, 'info');
  setPresence();
  for (const guild of client.guilds.cache.values()) {
    await guild.commands.set(commands).catch(err => log(`Command sync failed in ${guild.name}: ${err.message}`, 'error'));
    await ensure(guild);
    await checkNewYear(guild).catch(err => log(err.message, 'error'));
  }
  setInterval(() => client.guilds.cache.forEach(g => tick(g).catch(err => log(err.message, 'error'))), 30_000);
  setInterval(() => client.guilds.cache.forEach(g => checkNewYear(g).catch(err => log(err.message, 'error'))), 10_000);
  setInterval(() => {
    try {
      chess.sweepGames({
        config,
        save,
        onEnd: (g) => syncDiscordGameMessage('chess', g),
      });
      boardgames.sweepGames({
        config,
        save,
        onEnd: (g) => syncDiscordGameMessage(g.type, g),
      });
      for (const g of webChessGames.values()) {
        if (g.status === 'active') g.checkTimers();
      }
    } catch (err) {
      log(`Game timer sweep failed: ${err.message}`, 'error');
    }
  }, 5_000);
});

client.on(Events.GuildCreate, g => {
  log(`Joined server: ${g.name}`, 'info');
  g.commands.set(commands).catch(err => log(`Command sync failed in ${g.name}: ${err.message}`, 'error'));
});

client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
  if (!client.user || newState.id !== client.user.id) return;
  const guild = newState.guild || oldState.guild;
  if (!guild) return;
  const s = settings(guild.id);
  if (!isAfkMode(guild.id) || !s.active || !s.channel || busy.has(guild.id) || music.isMusicActive(guild.id) || music.is247(guild.id)) return;

  // Bot was kicked/disconnected or moved to a different voice channel — rejoin immediately
  if (!newState.channelId) {
    if (oldState.channelId) {
      await markVoiceDrop(guild, `Kicked or disconnected from VC in ${guild.name} — rejoining`);
      scheduleReconnect(guild, 'kicked/disconnected', true);
    }
  } else if (newState.channelId !== s.channel) {
    await markVoiceDrop(guild, `Moved to another VC in ${guild.name} — returning`);
    scheduleReconnect(guild, 'moved', true);
  }
});

client.on(Events.MessageDelete, message => {
  if (!message.guild || message.author?.bot) return;
  snipes.set(message.channelId, {
    author: message.member?.displayName || message.author?.displayName || message.author?.username || 'Unknown',
    avatar: message.author?.displayAvatarURL?.({ extension: 'png', size: 64 }) || null,
    text: (message.cleanContent || '').slice(0, 1000),
    at: Date.now(),
  });
  if (snipes.size > 50) {
    const firstKey = snipes.keys().next().value;
    snipes.delete(firstKey);
  }
});

client.on(Events.InteractionCreate, async i => {
  if (i.isButton() && /^(chess|bg):launch:/.test(String(i.customId || ''))) {
    const [prefix, , gameId] = String(i.customId).split(':');
    const gameType = prefix === 'chess' ? 'chess' : (boardgames.activeBoardGames.get(gameId)?.type || 'connect4');
    return handleActivityLaunch(i, gameType, gameId).catch(err => {
      log(`Activity launch failed: ${err.message}`, 'error');
    });
  }
  if ((i.isButton() || i.isStringSelectMenu() || i.isModalSubmit()) && String(i.customId || '').startsWith('chess:')) {
    return chess.handleComponent(i, { config, save, onAiDone: (g) => syncDiscordGameMessage('chess', g) }).catch(err => {
      log(`Chess interaction failed: ${err.message}`, 'error');
    });
  }
  if ((i.isButton() || i.isStringSelectMenu()) && String(i.customId || '').startsWith('music:')) {
    return music.handleComponent(i, { log, onFinishCallback: restoreAfkAfterMusic, announceFn: announceMusic }).catch(err => {
      log(`Music interaction failed: ${err.message}`, 'error');
    });
  }
  if ((i.isButton() || i.isStringSelectMenu()) && String(i.customId || '').startsWith('bg:')) {
    return boardgames.handleComponent(i, { config, save, onAiDone: (g) => syncDiscordGameMessage(g.type, g) }).catch(err => {
      log(`Board game interaction failed: ${err.message}`, 'error');
    });
  }
  if (i.isMessageContextMenuCommand() && i.inGuild()) {
    return fun.handleContext(i, { config, save, trackCommand }).catch(err => {
      log(`Context command ${i.commandName} failed: ${err.message}`, 'error');
    });
  }
  if (!i.isChatInputCommand() || !i.inGuild()) return;

  if (i.commandName === 'music') {
    trackCommand('music');
    return music.handleSlash(i, { log, onFinishCallback: restoreAfkAfterMusic, announceFn: announceMusic }).catch(err => {
      log(`Command /music failed: ${err.message}`, 'error');
    });
  }
  if (i.commandName === 'activity') {
    trackCommand('activity');
    const gameKey = i.options.getString('game', true);
    const act = DISCORD_ACTIVITIES.find(a => a.key === gameKey) || DISCORD_ACTIVITIES[0];
    const vc = i.options.getChannel('channel')
      || i.member?.voice?.channel
      || (settings(i.guildId).channel ? i.guild.channels.cache.get(settings(i.guildId).channel) : null);
    if (!vc || vc.type !== ChannelType.GuildVoice) {
      return i.reply({ content: 'Join a voice channel first or pick one in the `channel` option!', flags: MessageFlags.Ephemeral });
    }
    try {
      const invite = await vc.createInvite({
        targetType: InviteTargetType.EmbeddedApplication,
        targetApplication: act.appId,
        maxAge: 3600,
        maxUses: 0,
        reason: `Launched ${act.name} via /activity`,
      });
      const emb = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`🎮 ${act.name}`)
        .setDescription(`${act.desc}\n\nClick the button below to jump straight into **${act.name}** inside <#${vc.id}>!`);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel(`Launch ${act.name}`).setStyle(ButtonStyle.Link).setURL(invite.url).setEmoji('🎮')
      );
      return i.reply({ embeds: [emb], components: [row], allowedMentions: { parse: [] } });
    } catch (err) {
      return i.reply({ content: `Could not create activity invite (bot needs **Create Invite** permission in <#${vc.id}>): ${err.message}`, flags: MessageFlags.Ephemeral });
    }
  }
  if (i.commandName === 'chess') {
    return chess.handleSlash(i, { config, save, trackCommand, onAiDone: (g) => syncDiscordGameMessage('chess', g) }).catch(err => {
      log(`Command /chess failed: ${err.message}`, 'error');
    });
  }
  if (boardgames.commandNames.has(i.commandName)) {
    return boardgames.handleSlash(i, { config, save, trackCommand, onAiDone: (g) => syncDiscordGameMessage(g.type, g) }).catch(err => {
      log(`Command /${i.commandName} failed: ${err.message}`, 'error');
    });
  }

  if (fun.names.has(i.commandName)) {
    return fun.handle(i, { config, save, snipes, lastStickers, trackCommand }).catch(err => {
      log(`Command /${i.commandName} failed: ${err.message}`, 'error');
    });
  }

  const ownerId = process.env.OWNER_ID || i.guild.ownerId;
  if (i.user.id !== ownerId) {
    return i.reply({ content: 'Only the owner can use this command.', flags: MessageFlags.Ephemeral });
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const s = settings(i.guildId);
  const name = i.commandName;
  trackCommand(name);

  if (name === 'inbox') {
    const channel = i.options.getChannel('channel');
    return i.editReply(update(i.guild, { inbox: channel?.id || '' }) || (channel ? `Set to ${channel}.` : 'Turned off.'));
  }
  if (name === 'autoreact') {
    const emoji = i.options.getString('emoji');
    const word = i.options.getString('word') || '';
    const channelId = i.options.getChannel('channel')?.id || '';
    const matchMode = i.options.getString('match') || 'contains';
    if (!emoji) {
      if (word || channelId) return i.editReply('Add an emoji for the rule.');
      s.autoreacts = [];
      save();
      return i.editReply('All auto react rules removed.');
    }
    const err = addReact(i.guildId, emoji, word, channelId ? [channelId] : [], { matchMode });
    if (err) return i.editReply(err);
    const resolved = resolveReactEmoji(i.guild, emoji);
    const shown = resolved.emojiId
      ? `<${resolved.animated ? 'a' : ''}:${resolved.emojiName || 'emoji'}:${resolved.emojiId}>`
      : resolved.emoji;
    return i.editReply(`Auto react added: ${shown}${channelId ? ` in <#${channelId}>` : ' in every channel'}`);
  }
  if (name === 'join') {
    const channel = i.options.getChannel('channel', true);
    if (!(await join(i.guild, channel))) {
      return i.editReply(`I need View Channel and Connect permission for ${channel}.`);
    }
    return i.editReply(`AFK channel set to ${channel}.`);
  }
  if (name === 'leave') {
    leave(i.guildId);
    return i.editReply('Left the voice channel.');
  }
  if (name === 'status') {
    const start = since.get(i.guildId);
    return i.editReply([
      start ? `In <#${s.channel}> for ${duration(Date.now() - start)}` : 'Not in voice',
      `Alerts: ${s.alerts ? `<#${s.alerts}>` : 'off'}`,
      `Reminder: ${s.reminder ? `<#${s.reminder}>${s.reminderEnabled === false ? ' (paused)' : ''}` : 'off'}`,
      `Schedule (${TIMEZONE}): join ${s.joinAt || 'none'}, leave ${s.leaveAt || 'none'}`,
      `Commands run: ${config.stats.totalCommands || 0}`,
    ].join('\n'));
  }
  if (name === 'setstatus') {
    setStatusText(i.options.getString('text') || '');
    return i.editReply('Status updated.');
  }
  if (name === 'alerts' || name === 'reminder') {
    const channel = i.options.getChannel('channel');
    const changes = { [name]: channel?.id || '' };
    if (name === 'reminder') {
      const text = i.options.getString('message');
      const every = i.options.getInteger('every');
      if (text) changes.reminderText = text;
      if (every) changes.every = every;
    }
    return i.editReply(update(i.guild, changes) || (channel ? `Set to ${channel}.` : 'Turned off.'));
  }
  if (name === 'schedule') {
    const joinAt = i.options.getString('join') || '';
    const leaveAt = i.options.getString('leave') || '';
    return i.editReply(update(i.guild, { joinAt, leaveAt }) || (joinAt || leaveAt
      ? `Schedule saved (${TIMEZONE}). Use /join once to pick the channel.`
      : 'Schedule cleared.'));
  }
  if (name === 'remindnow') {
    if (!s.reminder) return i.editReply('Set a channel with /reminder first.');
    const ok = await post(i.guild, s.reminder, reminderMessage(s));
    return i.editReply(ok ? 'Sent.' : 'Could not send, check the logs.');
  }
  if (name === 'rejoin') return i.editReply((await rejoin(i.guild)) || 'Reconnected.');
  if (name === 'presence') {
    setStatusText(config.status || '', i.options.getString('mode', true));
    return i.editReply('Presence updated.');
  }
  if (name === 'say') {
    const channel = i.options.getChannel('channel', true);
    const ok = await say(i.guild, channel.id, i.options.getString('message', true));
    return i.editReply(ok ? 'Sent.' : 'I cannot send messages there.');
  }
  if (name === 'prefix') {
    const raw = i.options.getString('value');
    const intentTip = sawEmptyMessageContent
      ? '\n\n⚠️ I received empty message text from Discord — make sure **Message Content Intent** is switched **ON** in the Discord Developer Portal → **Bot** → **Privileged Gateway Intents**, then restart the bot.'
      : '';
    if (!raw) return i.editReply(`Current prefix: \`${getGuildPrefix(i.guildId)}\` (you can also mention me like <@${client.user.id}> help)${intentTip}`);
    const next = String(raw).trim().replace(/\s+/g, '').slice(0, 5);
    if (!next) return i.editReply('Prefix cannot be empty or spaces.');
    s.prefix = next;
    save();
    return i.editReply(`Prefix updated to \`${next}\`! Try \`${next}help\` or \`${next}play <song>\`.${intentTip}`);
  }
  if (name === 'afkmode') {
    const state = i.options.getString('state') || 'status';
    if (state === 'status') {
      const enabled = isAfkMode(i.guildId);
      return i.editReply(`Bot VC AFK Mode is currently **${enabled ? 'ON' : 'OFF'}**. Use \`/afkmode on\` or \`/afkmode off\` to toggle.`);
    }
    const enabled = await setAfkMode(i.guild, state === 'on');
    return i.editReply(enabled
      ? 'Bot VC **AFK Mode is now ON** — I will stay muted in your saved AFK voice channel and rejoin if kicked.'
      : 'Bot VC **AFK Mode is now OFF** — I will not force-rejoin the AFK channel, so you can freely test music.');
  }
  if (name === 'newyear') {
    const sub = i.options.getSubcommand();
    const targetYear = getNextNewYearYear();
    const sentKeys = s.newYearSentYear === targetYear && Array.isArray(s.newYearSentKeys) ? s.newYearSentKeys : [];
    if (sub === 'preview') {
      return i.editReply(buildNewYearPayload(targetYear, i.guild, s.newYearText, { ping: false }));
    }
    if (sub === 'status') {
      const ch = findGeneralChannel(i.guild, s.newYearChannel);
      const enabled = s.newYearEnabled !== false;
      const cdEnabled = s.newYearCountdownEnabled !== false;
      const next = getNextNewYearCountdown(getZonedParts(), sentKeys);
      const sentFor = s.lastNewYearSent ? `Last letter sent for **${s.lastNewYearSent}**` : 'Midnight letter not sent yet';
      const cdProgress = sentKeys.length ? `Sent alerts (${sentKeys.length}): \`${sentKeys.join(', ')}\`` : 'No countdown alerts sent yet';
      return i.editReply([
        `🎆 **New Year ${targetYear} Automation**`,
        `Midnight letter: **${enabled ? 'ON' : 'OFF'}** · Countdown: **${cdEnabled ? 'ON' : 'OFF'}**`,
        `Schedule: **12h → 1h** · **30, 20, 10, 5 min** · **60, 50, 40, 30, 20s** (@everyone) → plain **10 → 0** → **midnight letter** (${TIMEZONE})`,
        `Target channel: ${ch ? `<#${ch.id}>` : 'No writable #general channel found'}`,
        `Next up: **${next.label}** (${next.dateLabel} at **${next.atLabel}**)`,
        `${cdProgress} · ${sentFor}`,
      ].join('\n'));
    }
    if (sub === 'set') {
      const en = i.options.getBoolean('enabled');
      const cd = i.options.getBoolean('countdown');
      const ch = i.options.getChannel('channel');
      const msg = i.options.getString('message');
      if (en !== null) s.newYearEnabled = en;
      if (cd !== null) s.newYearCountdownEnabled = cd;
      if (ch) {
        if (!canSend(i.guild, ch)) return i.editReply(`I need View Channel and Send Messages permission in ${ch}.`);
        s.newYearChannel = ch.id;
      }
      if (msg !== null) s.newYearText = msg.trim().slice(0, 3800) || '';
      save();
      const target = findGeneralChannel(i.guild, s.newYearChannel);
      return i.editReply(`Saved! Midnight letter is **${s.newYearEnabled !== false ? 'ON' : 'OFF'}**, countdown (@everyone) is **${s.newYearCountdownEnabled !== false ? 'ON' : 'OFF'}**, targeting ${target ? `<#${target.id}>` : '#general'} (${TIMEZONE}).`);
    }
    if (sub === 'testcountdown') {
      const key = i.options.getString('milestone', true);
      const shouldSend = i.options.getBoolean('send') === true;
      if (!shouldSend) {
        return i.editReply(buildNewYearCountdownPayload(key, targetYear, i.guild, { ping: false }));
      }
      const picked = i.options.getChannel('channel');
      const target = picked && canSend(i.guild, picked) ? picked : findGeneralChannel(i.guild, picked?.id || s.newYearChannel);
      if (!target) return i.editReply('Could not find a writable #general channel. Pick one in the `channel` option.');
      const payload = buildNewYearCountdownPayload(key, targetYear, i.guild, { ping: true });
      const ok = await post(i.guild, target.id, payload);
      if (!ok) return i.editReply(`Could not send to ${target}. Check my permissions.`);
      recordHistory(i.guildId, target.name, `[New Year ${targetYear} Countdown Test: ${key}]`, 'newyear');
      return i.editReply(`Sent the **${key}** countdown alert (@everyone) to ${target}!`);
    }
    if (sub === 'send') {
      const picked = i.options.getChannel('channel');
      const target = picked && canSend(i.guild, picked) ? picked : findGeneralChannel(i.guild, picked?.id || s.newYearChannel);
      if (!target) return i.editReply('Could not find a writable #general channel. Pick one in the `channel` option.');
      const ok = await post(i.guild, target.id, buildNewYearPayload(targetYear, i.guild, s.newYearText, { ping: true }));
      if (!ok) return i.editReply(`Could not send to ${target}. Check my permissions.`);
      recordHistory(i.guildId, target.name, `[Happy New Year ${targetYear} Letter]`, 'newyear');
      return i.editReply(`Sent the **Happy New Year ${targetYear}** letter to ${target}!`);
    }
  }
});

function findCustomEmoji(guild, { id, name }) {
  if (id) {
    return guild?.emojis?.cache?.get(id) || client.emojis?.cache?.get(id) || null;
  }
  if (!name) return null;
  const lower = String(name).toLowerCase();
  const inGuild = guild?.emojis?.cache?.find(e => e.name?.toLowerCase() === lower);
  if (inGuild) return inGuild;
  return client.emojis?.cache?.find(e => e.name?.toLowerCase() === lower) || null;
}

function resolveReactEmoji(guild, rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return { error: 'Type an emoji first.' };

  // Full Discord custom emoji markup: <:name:id> or <a:name:id>
  const markup = raw.match(/^<(a?):([a-zA-Z0-9_~]{1,64}):(\d{15,22})>$/);
  if (markup) {
    const [, animFlag, rawName, id] = markup;
    const cached = findCustomEmoji(guild, { id });
    const name = cached?.name || rawName;
    const animated = animFlag === 'a' || Boolean(cached?.animated);
    return { emoji: `${name}:${id}`, emojiId: id, emojiName: name, animated };
  }

  // Short custom emoji format: name:id
  const pair = raw.match(/^([a-zA-Z0-9_~]{1,64}):(\d{15,22})$/);
  if (pair) {
    const [, rawName, id] = pair;
    const cached = findCustomEmoji(guild, { id });
    const name = cached?.name || rawName;
    const animated = Boolean(cached?.animated);
    return { emoji: `${name}:${id}`, emojiId: id, emojiName: name, animated };
  }

  // Bare numeric emoji ID
  if (/^\d{15,22}$/.test(raw)) {
    const cached = findCustomEmoji(guild, { id: raw });
    if (cached) {
      return { emoji: `${cached.name}:${cached.id}`, emojiId: cached.id, emojiName: cached.name, animated: Boolean(cached.animated) };
    }
    return { emoji: raw, emojiId: raw, emojiName: '', animated: false };
  }

  // Shortcode format: :emoji_name:
  const code = raw.match(/^:([a-zA-Z0-9_~]{1,64}):$/);
  if (code) {
    const found = findCustomEmoji(guild, { name: code[1] });
    if (found) {
      return { emoji: `${found.name}:${found.id}`, emojiId: found.id, emojiName: found.name, animated: Boolean(found.animated) };
    }
    return { error: `Custom emoji ":${code[1]}:" was not found. Pick one from the server emoji list or paste <:name:id>.` };
  }

  // Bare ASCII emoji name (not a unicode emoji)
  if (/^[a-zA-Z0-9_~]{2,64}$/.test(raw)) {
    const found = findCustomEmoji(guild, { name: raw });
    if (found) {
      return { emoji: `${found.name}:${found.id}`, emojiId: found.id, emojiName: found.name, animated: Boolean(found.animated) };
    }
    return { error: `Custom emoji "${raw}" was not found. Pick a server emoji, type a Unicode emoji (like 🔥), or paste <:name:id>.` };
  }

  return { emoji: raw.slice(0, 60), emojiId: null, emojiName: null, animated: false };
}

function normalizeChannelIds(guild, input, legacySingle = '') {
  const raw = Array.isArray(input)
    ? input
    : (legacySingle ? [legacySingle] : (typeof input === 'string' && input.trim() ? [input.trim()] : []));
  const out = [];
  const seen = new Set();
  for (const val of raw) {
    const id = String(val || '').trim();
    if (!id || seen.has(id)) continue;
    if (guild) {
      const ch = guild.channels?.cache?.get(id);
      if (!ch || ch.type !== ChannelType.GuildText) continue;
    }
    seen.add(id);
    out.push(id);
    if (out.length >= 50) break;
  }
  return out;
}

function summarizeChannels(channelIds, guild) {
  if (!channelIds?.length) return { channels: [], channelSummary: 'Every channel' };
  const names = channelIds.map(id => guild?.channels?.cache?.get(id)?.name).filter(Boolean);
  if (!names.length) return { channels: [], channelSummary: `${channelIds.length} channel(s)` };
  const shown = names.slice(0, 3).map(n => `#${n}`).join(', ');
  return {
    channels: names,
    channelSummary: names.length > 3 ? `${shown} +${names.length - 3} more` : shown,
  };
}

function decorateAutoReact(rule, guild) {
  const resolved = resolveReactEmoji(guild, rule.emoji);
  const emojiId = resolved.emojiId || rule.emojiId || null;
  const cached = emojiId ? findCustomEmoji(guild, { id: emojiId }) : null;
  const animated = Boolean(resolved.animated || rule.animated || cached?.animated);
  const emojiName = cached?.name || resolved.emojiName || rule.emojiName || '';
  const emojiUrl = emojiId
    ? (cached?.imageURL?.({ size: 64 }) || `https://cdn.discordapp.com/emojis/${emojiId}.${animated ? 'gif' : 'png'}?size=64&quality=lossless`)
    : '';
  const channelIds = Array.isArray(rule.channelIds)
    ? rule.channelIds
    : (rule.channelId ? [rule.channelId] : []);
  const { channels, channelSummary } = summarizeChannels(channelIds, guild);
  return {
    ...rule,
    channelIds,
    channels,
    channelSummary,
    channel: channels[0] || '',
    channelId: channelIds[0] || '',
    enabled: rule.enabled !== false,
    matchMode: normalizeMatchMode(rule.matchMode, ['contains', 'exact', 'startsWith'], 'contains'),
    chance: Number.isInteger(rule.chance) && rule.chance >= 1 && rule.chance <= 100 ? rule.chance : 100,
    reactToOwner: Boolean(rule.reactToOwner),
    emojiId,
    emojiName,
    animated,
    emojiUrl,
    emojiLabel: emojiId ? `:${emojiName || emojiId}:` : rule.emoji,
  };
}

function decorateCustomCommand(cmd, guild) {
  const channelIds = Array.isArray(cmd.channelIds)
    ? cmd.channelIds
    : (cmd.channelId ? [cmd.channelId] : []);
  const { channels, channelSummary } = summarizeChannels(channelIds, guild);
  return {
    ...cmd,
    channelIds,
    channels,
    channelSummary,
    enabled: cmd.enabled !== false,
    matchMode: normalizeMatchMode(cmd.matchMode, ['prefix', 'contains', 'exact'], cmd.exact === false ? 'contains' : 'prefix'),
    cooldown: Number.isInteger(cmd.cooldown) && cmd.cooldown >= 0 && cmd.cooldown <= 300 ? cmd.cooldown : 4,
  };
}

function formatCustomTemplate(tpl, { author, guild, channel }) {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { timeZone: TIMEZONE });
  const timeStr = now.toLocaleTimeString('en-US', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit' });
  return String(tpl || '')
    .replaceAll('{user}', author.displayName)
    .replaceAll('{server}', guild.name)
    .replaceAll('{channel}', channel?.name ? `#${channel.name}` : 'channel')
    .replaceAll('{members}', String(guild.memberCount || 0))
    .replaceAll('{date}', dateStr)
    .replaceAll('{time}', timeStr)
    .replace(/\{random:(-?\d{1,6})-(-?\d{1,6})\}/g, (_, a, b) => {
      const min = Math.min(Number(a), Number(b));
      const max = Math.max(Number(a), Number(b));
      return String(Math.floor(Math.random() * (max - min + 1)) + min);
    })
    .slice(0, 2000);
}

function addReact(guildId, emoji, word, channelIdsInput, opts = {}) {
  const s = settings(guildId);
  s.autoreacts ||= [];
  const editId = opts.editId ? String(opts.editId) : '';
  const existing = editId ? s.autoreacts.find(r => r.id === editId) : null;
  if (!existing && s.autoreacts.length >= 30) return 'Maximum 30 auto react rules.';
  const guild = client.guilds.cache.get(guildId);
  const resolved = resolveReactEmoji(guild, emoji);
  if (resolved.error) return resolved.error;
  const channelIds = normalizeChannelIds(guild, channelIdsInput, opts.channelId);
  const matchMode = normalizeMatchMode(opts.matchMode, ['contains', 'exact', 'startsWith'], 'contains');
  const rawChance = Number(opts.chance);
  const chance = Number.isFinite(rawChance) ? Math.min(100, Math.max(1, Math.round(rawChance))) : 100;
  const next = {
    id: existing ? existing.id : crypto.randomUUID(),
    emoji: resolved.emoji,
    ...(resolved.emojiId ? { emojiId: resolved.emojiId, emojiName: resolved.emojiName || '', animated: Boolean(resolved.animated) } : {}),
    word: String(word || '').trim().toLowerCase().slice(0, 60),
    channelIds,
    channelId: channelIds.length === 1 ? channelIds[0] : '',
    matchMode,
    chance,
    reactToOwner: Boolean(opts.reactToOwner),
    enabled: opts.enabled !== false,
  };
  if (existing) {
    Object.assign(existing, next);
    if (!resolved.emojiId) {
      delete existing.emojiId;
      delete existing.emojiName;
      delete existing.animated;
    }
  } else {
    s.autoreacts.push(next);
  }
  save();
  return null;
}

client.on(Events.MessageCreate, async message => {
  if (message.author.bot) return;
  const { guild, author } = message;
  const safeReply = async payload => {
    const body = typeof payload === 'string'
      ? { content: payload, allowedMentions: { parse: [], repliedUser: false } }
      : { allowedMentions: { parse: [], repliedUser: false }, ...payload };
    try {
      return await message.reply(body);
    } catch {
      try {
        return await message.channel.send(body);
      } catch (err) {
        log(`Could not reply in #${message.channel?.name || message.channelId}: ${err.message}`, 'error');
        return null;
      }
    }
  };
  const answer = content => safeReply(content);

  // Detect disabled Message Content Intent in Discord Developer Portal
  if (guild && !message.content && !message.attachments?.size && !message.stickers?.size && !message.embeds?.length && !message.poll) {
    if (!sawEmptyMessageContent) {
      sawEmptyMessageContent = true;
      log(`Empty message text in ${guild.name} #${message.channel?.name || message.channelId} — turn ON "Message Content Intent" in Discord Developer Portal -> Bot -> Privileged Gateway Intents (or use @mention / slash commands).`, 'error');
    }
  }

  // Remember latest sticker sent per channel for /stickerinfo
  if (message.stickers?.size) {
    const st = message.stickers.first();
    lastStickers.set(message.channelId, fun.formatStickerInfo({
      ...st,
      guildId: guild?.id || null,
      guildName: guild?.name || null,
    }));
    if (lastStickers.size > 100) lastStickers.delete(lastStickers.keys().next().value);
  }

  // Log DMs and mentions of the bot
  if (!guild || message.mentions.users.has(client.user.id)) {
    const entry = {
      at: Date.now(),
      author: author.displayName,
      where: guild ? `${guild.name} #${message.channel.name}` : 'DM',
      text: (message.cleanContent || '[attachment or sticker]').slice(0, 500),
    };
    config.inbox = [entry, ...(config.inbox || [])].slice(0, 100);
    save();
    if (guild && settings(guild.id).inbox) {
      const embed = new EmbedBuilder().setAuthor({ name: author.displayName, iconURL: author.displayAvatarURL() })
        .setDescription(`${entry.text}\n\n[Open message](${message.url})`).setTimestamp();
      const channel = guild.channels.cache.get(settings(guild.id).inbox);
      channel?.send({ embeds: [embed] }).catch(err => log(`Inbox copy failed: ${err.message}`, 'error'));
    }
  }
  if (!guild) return;

  const content = message.content.toLowerCase().trim();

  // Custom !trigger commands configured from the web dashboard
  let customMatched = false;
  const customList = settings(guild.id).customCommands || [];
  if (customList.length) {
    const matched = customList.find(c => {
      if (c.enabled === false) return false;
      const chIds = Array.isArray(c.channelIds) ? c.channelIds : (c.channelId ? [c.channelId] : []);
      if (chIds.length && !chIds.includes(message.channelId)) return false;
      const trig = String(c.trigger || '').toLowerCase().trim();
      if (!trig) return false;
      const mode = c.matchMode || (c.exact === false ? 'contains' : 'prefix');
      if (mode === 'contains') return content.includes(trig);
      if (mode === 'exact') return content === trig;
      return content === trig || content.startsWith(trig + ' ');
    });
    if (matched) {
      customMatched = true;
      const ck = `${guild.id}:${matched.id}`;
      const cdMs = (Number.isInteger(matched.cooldown) ? matched.cooldown : 4) * 1000;
      if (Date.now() - (customCooldown.get(ck) || 0) >= cdMs) {
        customCooldown.set(ck, Date.now());
        await answer(formatCustomTemplate(matched.response, { author, guild, channel: message.channel }));
        trackCommand(matched.trigger);
      }
    }
  }

  // Built-in prefix commands (default "!", customizable per server via /prefix or BOT_PREFIX)
  // Also accepts mentioning the bot (@BotName help) so commands work even before Message Content Intent is toggled on
  const prefix = getGuildPrefix(guild.id);
  const rawTrimmed = message.content.trim();
  const isOwner = author.id === (process.env.OWNER_ID || guild.ownerId);
  const mentionPrefixMatch = client.user ? rawTrimmed.match(new RegExp(`^<@!?${client.user.id}>\\s*`)) : null;
  let rest = '';
  if (!customMatched && prefix && rawTrimmed.toLowerCase().startsWith(prefix.toLowerCase())) {
    rest = rawTrimmed.slice(prefix.length).trim();
  } else if (!customMatched && mentionPrefixMatch) {
    rest = rawTrimmed.slice(mentionPrefixMatch[0].length).trim();
  }
  if (rest) {
    const spaceIdx = rest.search(/\s/);
    const cmd = (spaceIdx === -1 ? rest : rest.slice(0, spaceIdx)).toLowerCase();
    const argsText = spaceIdx === -1 ? '' : rest.slice(spaceIdx + 1).trim();
    const musicAliases = new Set([
      'play', 'p', 'radio', 'lyrics', 'ly', 'pause', 'resume', 'unpause', 'skip', 's', 'next',
      'previous', 'prev', 'back', 'replay', 'restart', 'stop', 'dc', 'disconnect', 'leave',
      'queue', 'q', 'np', 'nowplaying', 'vol', 'volume', 'loop', 'shuffle', 'clear', 'clearqueue',
      'remove', 'rm', 'skipto', 'jump', 'move', 'removedupes', 'dedupe', 'seek', 'filter', 'fx',
      'autoplay', '247', '24/7', 'grab', 'save',
    ]);
    if (musicAliases.has(cmd)) {
      trackCommand(`prefix:${cmd}`);
      await music.handlePrefix(message, cmd, argsText, { log, onFinishCallback: restoreAfkAfterMusic, announceFn: announceMusic }).catch(err => {
        log(`Prefix ${prefix}${cmd} failed: ${err.message}`, 'error');
      });
    } else if (cmd === 'help' || cmd === 'commands') {
      const lines = [
        `**Music** — \`${prefix}play <song/URL>\`, \`${prefix}radio\`, \`${prefix}lyrics [song]\`, \`${prefix}pause\`, \`${prefix}resume\`, \`${prefix}skip\`, \`${prefix}prev\`, \`${prefix}replay\`, \`${prefix}stop\`, \`${prefix}queue\`, \`${prefix}np\`, \`${prefix}vol <0-150>\`, \`${prefix}loop <off|track|queue>\`, \`${prefix}shuffle\``,
        `**Music Extras** — \`${prefix}seek <mm:ss>\`, \`${prefix}skipto <#>\`, \`${prefix}move <from> <to>\`, \`${prefix}removedupes\`, \`${prefix}filter <off|bassboost|nightcore|vaporwave|8d|karaoke|treble|slowed>\`, \`${prefix}autoplay\`, \`${prefix}247\`, \`${prefix}grab\``,
        `**Games** — \`/chess\`, \`/connect4\`, \`/checkers\`, \`/othello\`, \`/tictactoe\`, \`/activity\``,
        `**Utility** — \`${prefix}ping\`, \`${prefix}status\`, \`${prefix}prefix [new]\`, \`${prefix}afkmode [on|off]\``,
      ].join('\n\n');
      const emb = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`Commands · Prefix: ${prefix}`)
        .setDescription(lines);
      const sent = await safeReply({ embeds: [emb] });
      if (!sent) await safeReply(`**Commands · Prefix: \`${prefix}\`**\n\n${lines}`);
      } else if (cmd === 'afkmode' || cmd === 'vcmode') {
        const arg = argsText.toLowerCase();
        if (!arg || arg === 'status') {
          await answer(`Bot VC AFK Mode is currently **${isAfkMode(guild.id) ? 'ON' : 'OFF'}**. Use \`${prefix}afkmode on\` or \`${prefix}afkmode off\`.`);
        } else if (!isOwner) {
          await answer('Only the owner can toggle bot VC AFK mode.');
        } else if (arg === 'on' || arg === 'enable' || arg === 'true') {
          await setAfkMode(guild, true);
          await answer('Bot VC **AFK Mode is now ON** — I will stay muted in the saved AFK channel.');
        } else if (arg === 'off' || arg === 'disable' || arg === 'false') {
          await setAfkMode(guild, false);
          await answer('Bot VC **AFK Mode is now OFF** — auto-rejoin paused so you can test music freely.');
        } else {
          await answer(`Use \`${prefix}afkmode on\`, \`${prefix}afkmode off\`, or \`${prefix}afkmode status\`.`);
        }
      } else if (cmd === 'ping') {
        const wsPing = client.ws?.ping >= 0 ? Math.round(client.ws.ping) : '—';
        await answer(`🏓 Pong! Gateway ping: **${wsPing}ms**`);
      } else if (cmd === 'status') {
        const s = settings(guild.id);
        const start = since.get(guild.id);
        await answer([
          start ? `In <#${s.channel}> for ${duration(Date.now() - start)}` : 'Not in voice',
          `AFK Mode: **${isAfkMode(guild.id) ? 'ON' : 'OFF'}**`,
          `Prefix: \`${prefix}\``,
          `Ping: ${client.ws?.ping >= 0 ? Math.round(client.ws.ping) + 'ms' : '—'}`,
          `Commands run: ${config.stats.totalCommands || 0}`,
        ].join('\n'));
      } else if (cmd === 'prefix') {
        if (!argsText) {
          await answer(`Current prefix: \`${prefix}\``);
        } else if (!isOwner) {
          await answer('Only the owner can change the prefix.');
        } else {
          const next = argsText.replace(/\s+/g, '').slice(0, 5);
          if (!next) await answer('Prefix cannot be empty.');
          else {
            settings(guild.id).prefix = next;
            save();
            await answer(`Prefix updated to \`${next}\`! Try \`${next}help\`.`);
          }
        }
    } else if (['chess', 'connect4', 'checkers', 'othello', 'tictactoe'].includes(cmd)) {
      await answer(`Start **${cmd}** with the slash command \`/${cmd}\` to get the interactive board and green **Play on board** button!`);
    }
  }

  // Auto-react rules (supports multi-channel, match mode, chance %, optional owner react)
  for (const rule of (settings(guild.id).autoreacts || [])) {
    if (rule.enabled === false) continue;
    if (isOwner && !rule.reactToOwner) continue;
    const chIds = Array.isArray(rule.channelIds) ? rule.channelIds : (rule.channelId ? [rule.channelId] : []);
    if (chIds.length && !chIds.includes(message.channelId)) continue;
    if (rule.word) {
      const w = String(rule.word).toLowerCase().trim();
      const mode = rule.matchMode || 'contains';
      if (mode === 'exact' && content !== w) continue;
      if (mode === 'startsWith' && !content.startsWith(w)) continue;
      if (mode === 'contains' && !content.includes(w)) continue;
    }
    const chance = Number.isInteger(rule.chance) && rule.chance >= 1 && rule.chance <= 100 ? rule.chance : 100;
    if (chance < 100 && Math.random() * 100 > chance) continue;
    const resolved = resolveReactEmoji(guild, rule.emoji);
    const targetEmoji = resolved.emojiId
      ? (findCustomEmoji(guild, { id: resolved.emojiId }) || resolved.emojiId)
      : resolved.emoji;
    await message.react(targetEmoji).catch(err => log(`Auto react failed (${resolved.emojiLabel || rule.emoji}): ${err.message}`, 'error'));
  }

  // AFK return & mention notices
  const away = config.away || {};
  const selfKey = `${guild.id}:${author.id}`;
  if (away[selfKey]) {
    delete away[selfKey];
    save();
    await answer(`Welcome back, ${author.displayName}!`);
  }
  const gone = [...message.mentions.users.values()].filter(u => away[`${guild.id}:${u.id}`]);
  if (gone.length) {
    await answer(gone.map(u => `💤 ${u.displayName} is AFK: ${awayReason(away[`${guild.id}:${u.id}`])}`).join('\n'));
  }
});

async function sendDueReminders(guild) {
  const due = (config.reminders || []).filter(r => r.guildId === guild.id && r.at <= Date.now());
  if (!due.length) return;
  config.reminders = config.reminders.filter(r => !due.includes(r));
  save();
  for (const r of due) {
    try {
      const channel = await guild.channels.fetch(r.channelId);
      await channel.send({ content: `⏰ <@${r.userId}> ${r.text}`, allowedMentions: { users: [r.userId] } });
      log(`Delivered reminder in ${guild.name}`, 'schedule');
    } catch (err) {
      log(`Reminder failed: ${err.message}`, 'error');
    }
  }
}

function chatChannel(guild, channelId) {
  const channel = guild?.channels.cache.get(channelId);
  if (channel?.type !== ChannelType.GuildText) return null;
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
  return channel.permissionsFor(guild.members.me).has(needed) ? channel : null;
}

async function readChat(channel) {
  const batch = await channel.messages.fetch({ limit: 40, cache: false });
  const nameOf = m => m.member?.displayName || m.author.displayName || m.author.username;
  return [...batch.values()].reverse().map(m => {
    const parent = m.reference?.messageId && batch.get(m.reference.messageId);
    return {
      id: m.id,
      author: nameOf(m),
      avatar: m.author.displayAvatarURL({ extension: 'png', size: 64 }),
      mine: m.author.id === client.user.id,
      at: m.createdTimestamp,
      text: m.cleanContent || (m.embeds[0]?.title || m.embeds[0]?.description || ''),
      files: [
        ...[...m.attachments.values()].map(a => ({
          name: a.name, url: a.url, image: Boolean(a.contentType?.startsWith('image/')),
        })),
        ...[...m.stickers.values()].map(x => ({
          name: `Sticker: ${x.name}`,
          url: x.url,
          image: x.format !== 3,
          stickerId: x.id,
          stickerName: x.name,
          format: x.format,
        })),
        ...m.embeds.filter(e => e.image).map(e => ({ name: 'image', url: e.image.url, image: true })),
      ],
      stickers: [...m.stickers.values()].map(x => fun.formatStickerInfo({ ...x, guildId: channel.guildId, guildName: channel.guild?.name })),
      reply: m.reference?.messageId
        ? (parent ? `${nameOf(parent)}: ${parent.cleanContent.slice(0, 80)}` : 'an earlier message')
        : null,
      reactions: [...m.reactions.cache.values()].map(r => ({
        key: r.emoji.id ? `${r.emoji.name}:${r.emoji.id}` : r.emoji.name,
        label: r.emoji.id ? `:${r.emoji.name}:` : r.emoji.name,
        count: r.count,
        me: r.me,
      })),
    };
  });
}

async function chatAction(guild, action, body) {
  const channel = chatChannel(guild, body.channelId);
  if (!channel) return 'I cannot read that channel.';
  const reply = body.replyTo ? { messageReference: String(body.replyTo), failIfNotExists: false } : undefined;
  try {
    if (action === 'sticker') {
      if (!canSend(guild, channel)) return 'I cannot send messages there.';
      if (!guild.stickers.cache.has(body.stickerId)) return 'That sticker is not from this server.';
      await channel.send({ stickers: [body.stickerId], reply });
      return null;
    }
    if (action === 'send') {
      const text = String(body.text || '').trim().slice(0, 2000);
      if (!text) return 'Type a message first.';
      if (!canSend(guild, channel)) return 'I cannot send messages there.';
      await channel.send({ content: text, reply, allowedMentions: { parse: [], repliedUser: true } });
      recordHistory(guild.id, channel.name, text, 'chat');
      return null;
    }
    const message = await channel.messages.fetch({ message: String(body.messageId), force: true });
    if (action === 'react') {
      const key = String(body.emoji || '').trim();
      const id = key.includes(':') ? key.split(':').pop().replace('>', '') : key;
      const mine = message.reactions.cache.find(r => (r.emoji.id || r.emoji.name) === id && r.me);
      if (mine) await mine.users.remove(client.user.id);
      else await message.react(key);
    } else if (action === 'edit') {
      if (message.author.id !== client.user.id) return 'I can only edit my own messages.';
      const text = String(body.text || '').trim().slice(0, 2000);
      if (!text) return 'Message text cannot be empty.';
      await message.edit({ content: text, allowedMentions: { parse: [] } });
    } else if (action === 'delete') {
      if (message.author.id !== client.user.id) return 'I can only delete my own messages.';
      await message.delete();
    } else {
      return 'Unknown chat action.';
    }
    return null;
  } catch (err) {
    log(`Chat ${action} failed: ${err.message}`, 'error');
    return `Discord refused: ${err.message}`;
  }
}

// ---- Web dashboard HTTP server ----
const PASSWORD = process.env.DASHBOARD_PASSWORD;
const hash = s => crypto.createHash('sha256').update(s).digest();

function authorized(req) {
  if (!PASSWORD) return true;
  const [type, value] = (req.headers.authorization || '').split(' ');
  if (type !== 'Basic' || !value) return false;
  const decoded = Buffer.from(value, 'base64').toString();
  const given = decoded.slice(decoded.indexOf(':') + 1);
  return crypto.timingSafeEqual(hash(given), hash(PASSWORD));
}

function send(res, statusCode, body, type = 'application/json') {
  res.writeHead(statusCode, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

const channelsOf = (guild, type) => guild.channels.cache
  .filter(c => c.type === type)
  .sort((a, b) => a.rawPosition - b.rawPosition)
  .map(c => ({ id: c.id, name: c.name }));

const parseHexColor = val => {
  const clean = String(val || '').replace('#', '').trim();
  return /^[0-9a-f]{6}$/i.test(clean) ? parseInt(clean, 16) : 0x5865f2;
};

const status = () => {
  const topCommands = Object.entries(config.stats.counts || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, count]) => ({ name, count }));

  return {
    online: client.isReady(),
    botName: client.user?.username || 'AFK Bot',
    ping: client.ws?.ping >= 0 ? Math.round(client.ws.ping) : null,
    uptime: Math.floor(process.uptime() / 60),
    timezone: TIMEZONE,
    authEnabled: Boolean(PASSWORD),
    botStatus: config.status || '',
    presence: config.presence || 'online',
    favorites: config.favorites,
    stats: {
      totalCommands: config.stats.totalCommands || 0,
      messagesSent: config.stats.messagesSent || 0,
      lastCommandAt: config.stats.lastCommandAt || null,
      topCommands,
      commandCount: fun.catalog.length + 13 + 1 + boardgames.boardCommands.length,
      stickerCount: (config.savedStickers || []).length,
      chessActive: [...chess.activeGames.values()].filter(g => g.status === 'active').length,
      arcadeActive: [...boardgames.activeBoardGames.values()].filter(g => g.status === 'active').length,
    },
    aiMemory: aiMemory.summary(config),
    savedStickers: config.savedStickers || [],
    logs,
    inbox: config.inbox || [],
    away: Object.entries(config.away || {}).map(([key, val]) => {
      const [guildId, userId] = key.split(':');
      return {
        key,
        guildId,
        userId,
        guildName: client.guilds.cache.get(guildId)?.name || 'Server',
        name: awayName(val, userId),
        reason: awayReason(val),
        at: typeof val === 'object' ? val.at || null : null,
      };
    }),
    reminders: (config.reminders || []).map(r => ({
      id: r.id,
      guildId: r.guildId,
      guildName: client.guilds.cache.get(r.guildId)?.name || 'Server',
      channelName: client.guilds.cache.get(r.guildId)?.channels.cache.get(r.channelId)?.name || 'channel',
      userName: r.userName || r.userId || 'Owner',
      text: r.text,
      at: r.at,
    })),
    guilds: client.guilds.cache.map(g => {
      const s = config.guilds[g.id] || {};
      return {
        id: g.id,
        name: g.name,
        memberCount: g.memberCount || 0,
        saved: s.channel || null,
        since: since.get(g.id) || null,
        drops: drops.get(g.id) || 0,
        current: (getVoiceConnection(g.id) && g.members.me?.voice.channelId) || null,
        voice: channelsOf(g, ChannelType.GuildVoice),
        text: channelsOf(g, ChannelType.GuildText),
        emojis: (g.emojis?.cache.map(e => ({
          id: e.id,
          name: e.name,
          animated: Boolean(e.animated),
          key: `${e.name}:${e.id}`,
          label: `:${e.name}:`,
          url: e.imageURL({ size: 64 }),
        })) || []).slice(0, 250),
        members: getVoiceConnection(g.id)
          ? [...(g.members.me?.voice.channel?.members.values() || [])]
            .filter(m => m.id !== client.user.id).map(m => m.displayName)
          : [],
        stickers: (g.stickers?.cache.map(x => ({ id: x.id, name: x.name, url: x.url, image: x.format !== 3 })) || []),
        autoreacts: (s.autoreacts || []).map(r => decorateAutoReact(r, g)),
        customCommands: (s.customCommands || []).map(c => decorateCustomCommand(c, g)),
        presets: s.presets || [],
        queue: (s.queue || []).map(m => ({ ...m, channel: g.channels.cache.get(m.channelId)?.name || 'deleted' })),
        history: history.get(g.id) || [],
        settings: {
          alerts: s.alerts || '',
          inbox: s.inbox || '',
          reminder: s.reminder || '',
          reminderEnabled: s.reminderEnabled !== false,
          reminderText: s.reminderText || DEFAULT_REMINDER,
          every: s.every || 1,
          joinAt: s.joinAt || '',
          leaveAt: s.leaveAt || '',
        },
        newYear: (() => {
          const ch = findGeneralChannel(g, s.newYearChannel);
          const nextYear = getNextNewYearYear();
          const sentKeys = s.newYearSentYear === nextYear && Array.isArray(s.newYearSentKeys) ? s.newYearSentKeys : [];
          return {
            enabled: s.newYearEnabled !== false,
            countdownEnabled: s.newYearCountdownEnabled !== false,
            channelId: s.newYearChannel || '',
            resolvedChannelId: ch?.id || '',
            resolvedChannelName: ch?.name || '',
            text: s.newYearText || DEFAULT_NEW_YEAR_LETTER,
            isCustom: Boolean(s.newYearText && s.newYearText.trim()),
            lastSentYear: s.lastNewYearSent || null,
            sentKeys,
            nextMilestone: getNextNewYearCountdown(getZonedParts(), sentKeys),
            nextYear,
            timezone: TIMEZONE,
          };
        })(),
        afkMode: isAfkMode(g.id),
        music247: music.is247(g.id),
        music: music.summaryForGuild(g.id),
      };
    }),
    activities: DISCORD_ACTIVITIES,
    audioFilters: Object.keys(music.AUDIO_FILTERS || {}),
    radioStations: music.RADIO_STATIONS.map(({ key, name, artist }) => ({ key, name, artist })),
  };
};

// Block an IP for a minute after 10 wrong passwords
const failures = new Map();
function lockedOut(ip) {
  const f = failures.get(ip);
  if (f && Date.now() - f.start > 60_000) failures.delete(ip);
  return failures.get(ip)?.count >= 10;
}

// ---- DisChess-style Fullscreen Activity helpers ----
const ACTIVITY_SECRET = crypto
  .createHash('sha256')
  .update(process.env.ACTIVITY_SECRET || process.env.DISCORD_CLIENT_SECRET || process.env.DISCORD_TOKEN || crypto.randomBytes(32))
  .digest();
const SDK_ROOT = path.resolve(__dirname, 'node_modules/@discord/embedded-app-sdk/output');
const ALLOWED_REACTIONS = new Set(['👏', '🔥', '😮', '😂', '😭', '🤔', '😬', '🤝']);
const ACTIVITY_GAMES = new Set(['chess', 'connect4', 'checkers', 'othello', 'tictactoe']);
const gameReactions = new Map(); // gameId -> { emoji, at, by }
const oauthUserCache = new Map(); // tokenHash -> { user, expiresAt }

function getPublicBaseUrl() {
  const explicit = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(explicit)) return explicit;
  const railway = String(process.env.RAILWAY_PUBLIC_DOMAIN || '').trim().replace(/\/+$/, '');
  if (railway) return railway.startsWith('http') ? railway : `https://${railway}`;
  return '';
}

function signGame(type, id) {
  return crypto
    .createHmac('sha256', ACTIVITY_SECRET)
    .update(`${type}:${id}`)
    .digest('base64url')
    .slice(0, 24);
}

function verifyGameSig(type, id, sig) {
  const given = String(sig || '');
  if (!given) return false;
  const expected = signGame(type, id);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function getBearerToken(req) {
  const auth = String(req.headers.authorization || '');
  const m = auth.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : '';
}

async function getDiscordUserFromToken(token) {
  if (!token) return null;
  const key = crypto.createHash('sha256').update(token).digest('hex');
  const cached = oauthUserCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.user;
  try {
    const r = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const u = await r.json();
    if (!u?.id) return null;
    const user = {
      id: String(u.id),
      name: String(u.global_name || u.username || 'Player').slice(0, 32),
      avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : '',
    };
    oauthUserCache.set(key, { user, expiresAt: Date.now() + 5 * 60_000 });
    if (oauthUserCache.size > 200) oauthUserCache.delete(oauthUserCache.keys().next().value);
    return user;
  } catch {
    return null;
  }
}

async function canAccessActivityGame(req, type, id, sig) {
  if (verifyGameSig(type, id, sig)) return { ok: true, user: await getDiscordUserFromToken(getBearerToken(req)) };
  const user = await getDiscordUserFromToken(getBearerToken(req));
  if (user) return { ok: true, user };
  return { ok: false, user: null };
}

function findActivityGame(type, id) {
  const gid = String(id || '').trim();
  if (!gid) return null;
  if (type === 'chess') {
    const g = chess.activeGames.get(gid) || webChessGames.get(gid);
    return g ? { type: 'chess', game: g, isDiscord: chess.activeGames.has(gid) } : null;
  }
  const g = boardgames.activeBoardGames.get(gid) || webBoardGames.get(gid);
  return g ? { type: g.type, game: g, isDiscord: boardgames.activeBoardGames.has(gid) } : null;
}

function buildActivityResponse(type, g) {
  const sig = signGame(type, g.id);
  const lastReaction = gameReactions.get(g.id) || null;
  if (type === 'chess') {
    const cs = g.clientState();
    const lastHist = Array.isArray(g.history) && g.history.length ? g.history[g.history.length - 1] : null;
    cs.lastMove = lastHist ? { from: lastHist.from, to: lastHist.to } : null;
    cs.aiWarning = g.aiWarning || '';
    cs.evolutionNotice = g.evolutionNotice || '';
    return { type: 'chess', id: g.id, sig, game: cs, lastReaction };
  }
  const cs = boardgames.clientState(g);
  if (cs.counts) cs.scores = { p1: cs.counts.b, p2: cs.counts.w };
  cs.aiWarning = g.aiWarning || '';
  cs.evolutionNotice = g.evolutionNotice || '';
  return { type: g.type, id: g.id, sig, game: cs, lastReaction };
}

async function syncDiscordGameMessage(type, g) {
  if (!g?.guildId || !g?.channelId || !g?.messageId || !client.isReady()) return;
  try {
    const guild = client.guilds.cache.get(g.guildId) || await client.guilds.fetch(g.guildId).catch(() => null);
    if (!guild) return;
    const ch = guild.channels.cache.get(g.channelId) || await guild.channels.fetch(g.channelId).catch(() => null);
    if (!ch?.messages?.fetch) return;
    const msg = await ch.messages.fetch(g.messageId).catch(() => null);
    if (!msg?.edit) return;
    const payload = type === 'chess'
      ? chess.buildDiscordPayload(g)
      : boardgames.buildDiscordPayload(g);
    await msg.edit(payload).catch(() => {});
  } catch {}
}

function buildSignedPlayUrl(type, gameId) {
  const publicBase = getPublicBaseUrl();
  if (!publicBase || !gameId) return '';
  const sig = signGame(type, gameId);
  return `${publicBase}/play?type=${encodeURIComponent(type)}&id=${encodeURIComponent(gameId)}&sig=${encodeURIComponent(sig)}`;
}

chess.setLinkResolver(buildSignedPlayUrl);
boardgames.setLinkResolver(buildSignedPlayUrl);

async function handleActivityLaunch(i, type, gameId) {
  const clientId = String(process.env.DISCORD_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.DISCORD_CLIENT_SECRET || '').trim();
  const directUrl = buildSignedPlayUrl(type, gameId);

  // Always prefer the direct mobile/browser link when a public URL exists:
  // Discord mobile accepts launchActivity() silently and then shows
  // "This activity is currently not supported on your OS" with no fallback.
  if (directUrl) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setLabel('Open Board (Mobile / Browser)').setStyle(ButtonStyle.Link).setURL(directUrl).setEmoji('📱'),
    );
    return i.reply({
      content: 'Tap below to open the live fullscreen board in your browser (works on phones & desktop, no password, and moves sync right back to chat!).',
      components: [row],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (clientId && clientSecret && typeof i.launchActivity === 'function') {
    try {
      await i.launchActivity();
      return;
    } catch (err) {
      log(`launchActivity() fallback for ${type}:${gameId}: ${err.message}`, 'info');
    }
  }

  return i.reply({
    content: 'Your Discord client/phone OS does not support launching this Activity inline. To enable the mobile/browser link, set `PUBLIC_URL` on Railway (or `DISCORD_CLIENT_ID` + `DISCORD_CLIENT_SECRET` with Activities enabled).',
    flags: MessageFlags.Ephemeral,
  });
}

async function readJsonBody(req, maxBytes = 50_000) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBytes) return { error: 'Request too large.', status: 413 };
  }
  try {
    return { data: JSON.parse(raw || '{}') };
  } catch {
    return { error: 'Invalid JSON body.', status: 400 };
  }
}

function isDiscordsaysHost(value) {
  if (!value) return false;
  let raw = String(value).split(',')[0].trim().toLowerCase();
  if (!raw) return false;
  try {
    if (raw.includes('://')) raw = new URL(raw).hostname.toLowerCase();
  } catch {
    return false;
  }
  const host = raw.replace(/:\d+$/, '');
  return host === 'discordsays.com' || host.endsWith('.discordsays.com');
}

function isDiscordActivityRequest(req, url) {
  if (url.searchParams.has('frame_id') || url.searchParams.has('instance_id') || url.searchParams.has('launch_id')) {
    return true;
  }
  return isDiscordsaysHost(req.headers['x-forwarded-host'])
    || isDiscordsaysHost(req.headers.host)
    || isDiscordsaysHost(req.headers.origin)
    || isDiscordsaysHost(req.headers.referer);
}

function servePublicPlayPage(res) {
  const html = fs.readFileSync(path.join(__dirname, 'play.html'));
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'self' https://discord.com https://*.discord.com https://*.discordsays.com;",
  });
  return res.end(html);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/api/health') {
    return send(res, 200, { ok: true, botOnline: Boolean(client.isReady()), uptime: Math.floor(process.uptime()) });
  }

  // ---- Public DisChess-style Activity endpoints (before Basic Auth) ----
  // Discord Activity URL Mappings point "/" to this host (paths aren't allowed in URL Mappings),
  // so detect Activity launches on "/" / "/index.html" and serve the public board without asking
  // for the owner dashboard password.
  if (req.method === 'GET' && (
    p === '/play'
    || p === '/play.html'
    || ((p === '/' || p === '/index.html') && isDiscordActivityRequest(req, url))
  )) {
    return servePublicPlayPage(res);
  }

  if (req.method === 'GET' && p.startsWith('/discord-sdk/')) {
    let rel;
    try { rel = decodeURIComponent(p.slice('/discord-sdk/'.length)); } catch { return send(res, 400, { error: 'Bad path' }); }
    if (!rel || rel.includes('\0')) return send(res, 400, { error: 'Bad path' });
    const resolved = path.resolve(SDK_ROOT, rel);
    if (!resolved.startsWith(SDK_ROOT + path.sep)) return send(res, 403, { error: 'Forbidden' });
    try {
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) return send(res, 404, { error: 'Not found' });
      const ext = path.extname(resolved).toLowerCase();
      const mime = (ext === '.mjs' || ext === '.js') ? 'text/javascript; charset=utf-8'
        : ext === '.json' ? 'application/json; charset=utf-8'
        : 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(fs.readFileSync(resolved));
    } catch {
      return send(res, 404, { error: 'Not found' });
    }
  }

  if (req.method === 'GET' && p === '/api/activity/config') {
    const clientId = String(process.env.DISCORD_CLIENT_ID || '').trim();
    const hasSecret = Boolean(String(process.env.DISCORD_CLIENT_SECRET || '').trim());
    return send(res, 200, {
      clientId,
      publicUrl: getPublicBaseUrl(),
      activityEnabled: Boolean(clientId && hasSecret),
    });
  }

  if (req.method === 'POST' && p === '/api/token') {
    const clientId = String(process.env.DISCORD_CLIENT_ID || '').trim();
    const clientSecret = String(process.env.DISCORD_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      return send(res, 503, { error: 'DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are not configured on the server.' });
    }
    const parsed = await readJsonBody(req, 8_000);
    if (parsed.error) return send(res, parsed.status, { error: parsed.error });
    const code = String(parsed.data?.code || '').trim();
    if (!code || code.length > 512) return send(res, 400, { error: 'Missing OAuth code.' });
    try {
      const form = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
      });
      const r = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
        signal: AbortSignal.timeout(10_000),
      });
      const tok = await r.json().catch(() => ({}));
      if (!r.ok || !tok.access_token) {
        return send(res, 400, { error: 'Discord token exchange failed.' });
      }
      return send(res, 200, { access_token: tok.access_token });
    } catch {
      return send(res, 502, { error: 'Could not reach Discord OAuth.' });
    }
  }

  if (req.method === 'GET' && p === '/api/activity/games') {
    const chId = String(url.searchParams.get('channelId') || '').trim();
    if (!chId) return send(res, 200, { games: [] });
    const list = [];
    for (const g of chess.activeGames.values()) {
      if (g.channelId === chId) list.push({ type: 'chess', id: g.id, sig: signGame('chess', g.id), status: g.status, updatedAt: g.updatedAt || 0 });
    }
    for (const g of boardgames.activeBoardGames.values()) {
      if (g.channelId === chId) list.push({ type: g.type, id: g.id, sig: signGame(g.type, g.id), status: g.status, updatedAt: g.updatedAt || 0 });
    }
    list.sort((a, b) => (b.status === 'active' ? 1 : 0) - (a.status === 'active' ? 1 : 0) || b.updatedAt - a.updatedAt);
    return send(res, 200, { games: list.slice(0, 10) });
  }

  if (req.method === 'GET' && p === '/api/activity/game') {
    const type = String(url.searchParams.get('type') || 'chess').trim();
    const id = String(url.searchParams.get('id') || '').trim();
    const sig = String(url.searchParams.get('sig') || '').trim();
    if (!ACTIVITY_GAMES.has(type) || !id) return send(res, 400, { error: 'Missing game type or id.' });
    const auth = await canAccessActivityGame(req, type, id, sig);
    if (!auth.ok) return send(res, 403, { error: 'Invalid or expired game link.' });
    const found = findActivityGame(type, id);
    if (!found) return send(res, 404, { error: 'Game not found.' });
    if (found.type === 'chess' && found.game.status === 'active') {
      const expired = found.game.checkTimers();
      if (expired && found.isDiscord) {
        chess.recordChessResult(config, save, found.game);
        chess.saveGames(config, save);
        syncDiscordGameMessage('chess', found.game);
      }
    } else if (found.type !== 'chess' && found.game.status === 'active' && boardgames.checkBoardIdle(found.game)) {
      if (found.isDiscord) {
        boardgames.saveGames(config, save);
        syncDiscordGameMessage(found.type, found.game);
      }
    }
    return send(res, 200, buildActivityResponse(found.type, found.game));
  }

  if (req.method === 'POST' && p.startsWith('/api/activity/game/')) {
    const sub = p.slice('/api/activity/game/'.length);
    const parsed = await readJsonBody(req, 50_000);
    if (parsed.error) return send(res, parsed.status, { error: parsed.error });
    const body = parsed.data || {};
    const user = await getDiscordUserFromToken(getBearerToken(req));

    if (sub === 'new') {
      const type = ACTIVITY_GAMES.has(body.type) ? body.type : 'chess';
      const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty) ? body.difficulty : 'medium';
      const timeKey = typeof body.timeControl === 'string' ? body.timeControl : '10+0';
      const channelId = String(body.channelId || '').trim().slice(0, 32) || null;
      const guildId = String(body.guildId || '').trim().slice(0, 32) || null;
      const playerName = user?.name || 'You';
      const playerId = user?.id || 'player';

      if (type === 'chess') {
        if (user) {
          chess.sweepGames({ config, save, onEnd: (g) => syncDiscordGameMessage('chess', g) });
          const existing = chess.findActiveGameForUser(user.id);
          if (existing) {
            return send(res, 409, {
              error: `You already have an active chess match (ID: ${existing.id}). Finish or resign it first!`,
              activeGame: { type: 'chess', id: existing.id, sig: signGame('chess', existing.id) },
            });
          }
        }
        const g = new chess.ChessGame();
        g.reset('standard');
        g.setTimeControl(timeKey);
        g.theme = 'emerald';
        g.aiLevel = difficulty;
        g.aiColor = 'b';
        g.whiteId = playerId;
        g.blackId = 'ai';
        g.whiteName = playerName;
        g.blackName = difficulty === 'hard' ? 'Bot AI (GM)' : difficulty === 'easy' ? 'Bot AI (Chill)' : 'Bot AI (Club)';
        g.flip = false;
        g.guildId = guildId;
        g.channelId = channelId;
        g.aiTrace = [];
        g.aiRecorded = false;
        g.aiWarning = aiMemory.getWarningLine(config, 'chess', g.aiLevel);
        g.evolutionNotice = '';
        if (user && channelId && guildId) {
          chess.activeGames.set(g.id, g);
          chess.saveGames(config, save);
        } else {
          webChessGames.set(g.id, g);
          if (webChessGames.size > 60) webChessGames.delete(webChessGames.keys().next().value);
        }
        return send(res, 200, buildActivityResponse('chess', g));
      }

      if (user) {
        boardgames.sweepGames({ config, save, onEnd: (g) => syncDiscordGameMessage(g.type, g) });
        const existing = boardgames.findActiveGameForUser(user.id);
        if (existing) {
          return send(res, 409, {
            error: `You already have an active ${existing.type} match (ID: ${existing.id}). Finish or resign it first!`,
            activeGame: { type: existing.type, id: existing.id, sig: signGame(existing.type, existing.id) },
          });
        }
      }
      const g = boardgames.createGame(type, {
        p1Id: playerId,
        p1Name: playerName,
        p2Id: 'ai',
        p2Name: difficulty === 'hard' ? 'Bot AI (Hard)' : difficulty === 'easy' ? 'Bot AI (Easy)' : 'Bot AI (Club)',
        aiLevel: difficulty,
        guildId,
        channelId,
      });
      g.aiTrace = [];
      g.aiRecorded = false;
      g.aiWarning = aiMemory.getWarningLine(config, type, g.aiLevel);
      g.evolutionNotice = '';
      if (user && channelId && guildId) {
        boardgames.activeBoardGames.set(g.id, g);
        boardgames.saveGames(config, save);
      } else {
        webBoardGames.set(g.id, g);
        if (webBoardGames.size > 60) webBoardGames.delete(webBoardGames.keys().next().value);
      }
      return send(res, 200, buildActivityResponse(g.type, g));
    }

    const type = String(body.type || 'chess').trim();
    const id = String(body.id || '').trim();
    if (!ACTIVITY_GAMES.has(type) || !id) return send(res, 400, { error: 'Missing game type or id.' });
    const auth = await canAccessActivityGame(req, type, id, body.sig);
    if (!auth.ok) return send(res, 403, { error: 'Invalid or expired game link.' });
    const found = findActivityGame(type, id);
    if (!found) return send(res, 404, { error: 'Game not found.' });
    const g = found.game;

    if (sub === 'move') {
      if (g.status !== 'active') return send(res, 400, { error: 'Game is already over.' });
      const mv = body.move || {};
      if (found.type === 'chess') {
        const expired = g.checkTimers();
        if (expired) {
          if (found.isDiscord) {
            chess.recordChessResult(config, save, g);
            chess.saveGames(config, save);
            syncDiscordGameMessage('chess', g);
          }
          return send(res, 200, buildActivityResponse('chess', g));
        }
        if (user && !g.aiColor) {
          const expectedId = g.turn === 'w' ? g.whiteId : g.blackId;
          if (expectedId && expectedId !== 'player' && expectedId !== user.id) {
            return send(res, 403, { error: `It's ${g.turn === 'w' ? g.whiteName : g.blackName}'s turn!` });
          }
        }
        if (g.aiThinking) return send(res, 409, { error: 'Bot AI is still thinking!' });
        const mvInput = (typeof mv.from === 'number' && typeof mv.to === 'number')
          ? { from: mv.from, to: mv.to, promo: mv.promo || undefined }
          : String(mv.uci || mv || '').trim();
        const resMove = g.move(mvInput);
        if (resMove.error) return send(res, resMove.expired ? 200 : 400, resMove.expired ? buildActivityResponse('chess', g) : { error: resMove.error });
        if (g.status === 'active' && g.aiColor && g.turn === g.aiColor) {
          chess.scheduleAiMove(g, {
            config,
            save,
            isDiscord: found.isDiscord,
            onComplete: found.isDiscord ? (done) => syncDiscordGameMessage('chess', done) : undefined,
          });
        } else if (g.status !== 'active' && g.aiColor && !g.aiRecorded) {
          g.aiRecorded = true;
          const outcome = g.winner === 'draw' || !g.winner ? 'draw' : (g.winner === g.aiColor ? 'win' : 'loss');
          const ev = aiMemory.recordOutcome(config, save, 'chess', outcome, g.aiTrace || []);
          if (ev.evolved && ev.notice) {
            g.evolutionNotice = ev.notice;
            g.commentary = `${g.commentary ? g.commentary + ' ' : ''}${ev.notice}`;
          }
        }
        if (found.isDiscord) {
          chess.saveGames(config, save);
          syncDiscordGameMessage('chess', g);
        }
        return send(res, 200, buildActivityResponse('chess', g));
      }

      if (g.aiThinking) return send(res, 409, { error: 'Bot AI is still thinking!' });
      if (user && !g.aiSide) {
        const expectedId = g.turn === 1 ? g.p1Id : g.p2Id;
        if (expectedId && expectedId !== 'player' && expectedId !== 'p1' && expectedId !== 'p2' && expectedId !== user.id) {
          return send(res, 403, { error: `It's ${g.turn === 1 ? g.p1Name : g.p2Name}'s turn!` });
        }
      }
      let resMove = { ok: true };
      if (g.type === 'connect4') resMove = boardgames.c4Move(g, mv.col);
      else if (g.type === 'checkers') resMove = boardgames.ckMove(g, mv.from, mv.to);
      else if (g.type === 'othello') resMove = boardgames.otMove(g, mv.sq);
      else resMove = boardgames.tttMove(g, mv.index);
      if (resMove.error) return send(res, 400, { error: resMove.error });
      if (g.status === 'active' && g.aiSide && g.turn === g.aiSide) {
        boardgames.scheduleAiMove(g, {
          config,
          save,
          isDiscord: found.isDiscord,
          onComplete: found.isDiscord ? (done) => syncDiscordGameMessage(done.type, done) : undefined,
        });
      } else if (g.status !== 'active' && g.aiSide && !g.aiRecorded) {
        g.aiRecorded = true;
        const outcome = g.winner === 0 ? 'draw' : (g.winner === g.aiSide ? 'win' : 'loss');
        const ev = aiMemory.recordOutcome(config, save, g.type, outcome, g.aiTrace || []);
        if (ev.evolved && ev.notice) {
          g.evolutionNotice = ev.notice;
          g.commentary = `${g.commentary ? g.commentary + ' ' : ''}${ev.notice}`;
        }
      }
      if (found.isDiscord) {
        boardgames.saveGames(config, save);
        syncDiscordGameMessage(g.type, g);
      }
      return send(res, 200, buildActivityResponse(g.type, g));
    }

    if (sub === 'action') {
      const action = String(body.action || '').trim();
      if (action === 'react') {
        const emoji = String(body.emoji || '').trim();
        if (!ALLOWED_REACTIONS.has(emoji)) return send(res, 400, { error: 'Unsupported reaction emoji.' });
        gameReactions.set(g.id, { emoji, at: Date.now(), by: user?.name || 'Player' });
        if (gameReactions.size > 150) gameReactions.delete(gameReactions.keys().next().value);
        return send(res, 200, buildActivityResponse(found.type, g));
      }
      if (found.type === 'chess') {
        const isChessPvpParticipant = !user || g.aiColor || !g.whiteId || !g.blackId || g.whiteId === 'player' || g.blackId === 'player' || user.id === g.whiteId || user.id === g.blackId;
        if (action === 'undo') {
          if (!g.aiColor) return send(res, 400, { error: 'Undo is only available against the Bot AI.' });
          chess.cancelAiMove(g);
          const humanColor = g.aiColor === 'w' ? 'b' : 'w';
          g.undo(g.turn === humanColor ? 2 : 1);
        } else if (action === 'draw') {
          if (!isChessPvpParticipant) return send(res, 403, { error: 'Only players in this match can offer or accept draws.' });
          if (g.status !== 'active') return send(res, 400, { error: 'Game is already over.' });
          const myColor = user?.id === g.blackId ? 'b' : (user?.id === g.whiteId ? 'w' : g.turn);
          if (g.drawOfferBy && g.drawOfferBy !== myColor) {
            chess.cancelAiMove(g);
            g.status = 'draw';
            g.winner = 'draw';
            g.resultText = 'Draw by mutual agreement.';
            g.commentary = 'Both players shook hands on a draw.';
          } else {
            g.drawOfferBy = myColor;
            g.commentary = `${myColor === 'w' ? g.whiteName : g.blackName} offered a draw.`;
          }
        } else if (action === 'resign') {
          if (!isChessPvpParticipant) return send(res, 403, { error: 'Only players in this match can resign.' });
          chess.cancelAiMove(g);
          if (g.status === 'active') {
            const resignColor = g.aiColor
              ? (g.aiColor === 'w' ? 'b' : 'w')
              : (user?.id === g.blackId ? 'b' : (user?.id === g.whiteId ? 'w' : g.turn));
            g.status = 'resigned';
            g.winner = resignColor === 'w' ? 'b' : 'w';
            g.resultText = `${g.winner === 'w' ? g.whiteName : g.blackName} wins — ${resignColor === 'w' ? g.whiteName : g.blackName} resigned.`;
            g.commentary = 'King tipped. Good game!';
          }
        } else if (action === 'rematch') {
          if (!isChessPvpParticipant) return send(res, 403, { error: 'Only players in this match can start a rematch.' });
          chess.cancelAiMove(g);
          const oldW = g.whiteId, oldWN = g.whiteName, oldB = g.blackId, oldBN = g.blackName;
          const oldTc = g.timeControlKey || '10+0';
          g.reset(g.mode);
          g.setTimeControl(oldTc);
          g.whiteId = oldB; g.whiteName = oldBN;
          g.blackId = oldW; g.blackName = oldWN;
          if (g.aiColor) {
            g.aiColor = g.whiteId === 'ai' ? 'w' : 'b';
            g.aiTrace = [];
            g.aiRecorded = false;
            g.aiWarning = aiMemory.getWarningLine(config, 'chess', g.aiLevel);
            g.evolutionNotice = '';
            if (g.aiColor === 'w') {
              chess.scheduleAiMove(g, {
                config,
                save,
                isDiscord: found.isDiscord,
                onComplete: found.isDiscord ? (done) => syncDiscordGameMessage('chess', done) : undefined,
              });
            }
          }
          g.flip = g.aiColor === 'w';
        } else {
          return send(res, 400, { error: 'Unknown action.' });
        }
        if (found.isDiscord) {
          chess.saveGames(config, save);
          syncDiscordGameMessage('chess', g);
        }
        return send(res, 200, buildActivityResponse('chess', g));
      }

      const isBgPvpParticipant = !user || g.aiSide || !g.p1Id || !g.p2Id || g.p1Id === 'player' || g.p1Id === 'p1' || g.p2Id === 'p2' || user.id === g.p1Id || user.id === g.p2Id;
      if (action === 'undo') {
        if (!isBgPvpParticipant) return send(res, 403, { error: 'Only players in this match can undo moves.' });
        boardgames.cancelAiMove(g);
        boardgames.undoGame(g, g.aiSide ? 2 : 1);
      } else if (action === 'resign') {
        if (!isBgPvpParticipant) return send(res, 403, { error: 'Only players in this match can resign.' });
        boardgames.cancelAiMove(g);
        if (g.status === 'active') {
          const loser = g.aiSide ? (g.aiSide === 1 ? 2 : 1) : (user?.id === g.p2Id ? 2 : (user?.id === g.p1Id ? 1 : g.turn));
          g.status = 'resigned';
          g.winner = loser === 1 ? 2 : 1;
          g.resultText = `${g.winner === 1 ? g.p1Name : g.p2Name} wins — ${loser === 1 ? g.p1Name : g.p2Name} resigned.`;
          g.commentary = 'Good game!';
        }
      } else if (action === 'rematch') {
        if (!isBgPvpParticipant) return send(res, 403, { error: 'Only players in this match can start a rematch.' });
        boardgames.cancelAiMove(g);
        const next = boardgames.createGame(g.type, {
          p1Id: g.p2Id === 'ai' ? g.p1Id : g.p2Id,
          p1Name: g.p2Id === 'ai' ? g.p1Name : g.p2Name,
          p2Id: g.p2Id === 'ai' ? 'ai' : g.p1Id,
          p2Name: g.p2Id === 'ai' ? g.p2Name : g.p1Name,
          aiLevel: g.aiLevel,
          guildId: g.guildId,
          channelId: g.channelId,
        });
        next.id = g.id;
        next.messageId = g.messageId || null;
        if (next.aiSide) {
          next.aiTrace = [];
          next.aiRecorded = false;
          next.aiWarning = aiMemory.getWarningLine(config, next.type, next.aiLevel);
          next.evolutionNotice = '';
        }
        if (found.isDiscord) {
          boardgames.activeBoardGames.set(g.id, next);
          boardgames.saveGames(config, save);
          syncDiscordGameMessage(next.type, next);
        } else {
          webBoardGames.set(g.id, next);
        }
        return send(res, 200, buildActivityResponse(next.type, next));
      } else {
        return send(res, 400, { error: 'Unknown action.' });
      }
      if (found.isDiscord) {
        boardgames.saveGames(config, save);
        syncDiscordGameMessage(g.type, g);
      }
      return send(res, 200, buildActivityResponse(g.type, g));
    }

    return send(res, 404, { error: 'Unknown activity route.' });
  }

  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
  if (lockedOut(ip)) return send(res, 429, { error: 'Too many wrong passwords. Wait a minute.' });
  if (!authorized(req)) {
    if (req.headers.authorization) {
      const f = failures.get(ip) || { start: Date.now(), count: 0 };
      f.count++;
      failures.set(ip, f);
    }
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="AFK bot"' });
    return res.end('Password required');
  }

  if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
    return send(res, 200, fs.readFileSync(path.join(__dirname, 'index.html')), 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && p === '/api/status') return send(res, 200, status());
  if (req.method === 'GET' && p === '/api/commands') {
    const loadingMessages = Object.fromEntries(fun.catalog.map(c => [c.name, fun.getLoadingText(c.name)]));
    return send(res, 200, { catalog: fun.catalog, favorites: config.favorites, stats: config.stats, loadingMessages });
  }
  if (req.method === 'GET' && p === '/api/export-config') {
    const safeExport = {
      presence: config.presence || 'online',
      status: config.status || '',
      favorites: config.favorites,
      savedStickers: config.savedStickers || [],
      chessStats: config.chessStats || {},
      arcadeStats: config.arcadeStats || {},
      aiMemory: config.aiMemory || {},
      guilds: config.guilds,
      reminders: config.reminders,
      exportedAt: new Date().toISOString(),
    };
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Content-Disposition': 'attachment; filename="afk-bot-config.json"',
      'Cache-Control': 'no-store',
    });
    return res.end(JSON.stringify(safeExport, null, 2));
  }
  if (req.method === 'GET' && p === '/api/sticker/png') {
    const id = String(url.searchParams.get('id') || '').trim();
    const name = String(url.searchParams.get('name') || 'sticker');
    if (!fun.isStickerId(id)) return send(res, 400, { error: 'Invalid Discord sticker ID (15–22 digits).' });
    try {
      const file = await fun.fetchStickerPngBuffer(id, name);
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Disposition': `attachment; filename="${file.filename}"`,
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(file.buffer);
    } catch (err) {
      return send(res, 404, { error: err.message || 'Could not download sticker PNG.' });
    }
  }
  if (req.method === 'GET' && p === '/api/sticker/lookup') {
    const query = String(url.searchParams.get('query') || '').trim().slice(0, 64);
    const guild = client.guilds.cache.get(url.searchParams.get('guildId') || '');
    const info = await fun.resolveSticker({ query, client, guild, lastStickers, config });
    if (!info) return send(res, 404, { error: 'Sticker not found. Try pasting its numeric Discord ID.' });
    return send(res, 200, {
      sticker: info,
      downloadUrl: info.isLottie ? null : `/api/sticker/png?id=${encodeURIComponent(info.id)}&name=${encodeURIComponent(fun.safeFilename(info.name))}`,
      saved: (config.savedStickers || []).some(s => s.id === info.id),
    });
  }
  if (req.method === 'GET' && p === '/api/chess/web/state') {
    const g = webChessGames.get(String(url.searchParams.get('id') || ''));
    if (!g) return send(res, 404, { error: 'Game session not found.' });
    if (g.status === 'active') g.checkTimers();
    return send(res, 200, { game: { ...g.clientState(), aiWarning: g.aiWarning || '', evolutionNotice: g.evolutionNotice || '' }, aiMemory: aiMemory.summary(config) });
  }
  if (req.method === 'GET' && p === '/api/chess/state') {
    const games = [...chess.activeGames.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 20)
      .map(g => ({
        id: g.id,
        mode: g.mode,
        theme: g.theme,
        status: g.status,
        resultText: g.resultText,
        whiteName: g.whiteName,
        blackName: g.blackName,
        turn: g.turn,
        fullmove: g.fullmove,
        opening: g.detectOpening(),
        inCheck: g.isInCheck(),
        aiLevel: g.aiLevel,
        aiColor: g.aiColor,
        updatedAt: g.updatedAt,
        guildName: client.guilds.cache.get(g.guildId)?.name || '',
        pgn: g.pgn(),
        fen: g.fen(),
      }));
    const leaderboard = Object.entries(config.chessStats || {})
      .map(([id, s]) => ({ id, name: s.name || 'Player', wins: s.wins || 0, losses: s.losses || 0, draws: s.draws || 0 }))
      .sort((a, b) => (b.wins - a.wins) || (b.draws - a.draws) || (a.losses - b.losses))
      .slice(0, 20);
    return send(res, 200, { games, leaderboard, themes: Object.entries(chess.THEMES).map(([key, v]) => ({ key, label: v.label })) });
  }
  if (req.method === 'GET' && p === '/api/games/state') {
    const games = [...boardgames.activeBoardGames.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 24)
      .map(g => ({
        id: g.id,
        type: g.type,
        label: boardgames.GAME_META[g.type]?.label || g.type,
        p1Name: g.p1Name,
        p2Name: g.p2Name,
        turn: g.turn,
        status: g.status,
        resultText: g.resultText,
        guildName: client.guilds.cache.get(g.guildId)?.name || '',
        updatedAt: g.updatedAt,
      }));
    const leaderboard = Object.entries(config.arcadeStats || {})
      .map(([id, s]) => ({ id, name: s.name || 'Player', wins: s.wins || 0, losses: s.losses || 0, draws: s.draws || 0 }))
      .sort((a, b) => (b.wins - a.wins) || (b.draws - a.draws) || (a.losses - b.losses))
      .slice(0, 20);
    return send(res, 200, { games, leaderboard });
  }
  if (req.method === 'GET' && p === '/api/games/board.png') {
    const id = String(url.searchParams.get('id') || '').trim();
    const g = boardgames.activeBoardGames.get(id) || webBoardGames.get(id);
    if (!g) return send(res, 404, { error: 'Game not found.' });
    const png = boardgames.renderGamePng(g);
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Disposition': `inline; filename="${g.type}-${g.id}.png"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(png);
  }
  if (req.method === 'GET' && p === '/api/chess/board.png') {
    const id = String(url.searchParams.get('id') || '').trim();
    const g = chess.activeGames.get(id) || webChessGames.get(id);
    if (!g) return send(res, 404, { error: 'Chess game not found.' });
    const theme = url.searchParams.get('theme') || g.theme;
    const flip = url.searchParams.get('flip') === '1' ? true : (url.searchParams.get('flip') === '0' ? false : g.flip);
    const png = chess.renderBoardPng(g, { theme, flip });
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Disposition': `inline; filename="chess-${g.id}.png"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(png);
  }
  if (req.method === 'GET' && p === '/api/messages') {
    const guild = client.guilds.cache.get(url.searchParams.get('guildId'));
    const channel = chatChannel(guild, url.searchParams.get('channelId'));
    if (!channel) return send(res, 400, { error: 'I need View Channel and Read Message History there.' });
    return send(res, 200, { messages: await readChat(channel) });
  }

  const contentType = String(req.headers['content-type'] || '');
  if (req.method !== 'POST' || !contentType.startsWith('application/json')) {
    return send(res, 404, { error: 'Not found' });
  }

  const maxBodyBytes = (p === '/api/emoji/upload' || p === '/api/stickers/upload') ? 1_200_000 : 50_000;
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBodyBytes) return send(res, 413, { error: 'Request too large.' });
  }

  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    return send(res, 400, { error: 'Invalid JSON body.' });
  }

  // Global endpoints (do not require an online Discord guild)
  if (p === '/api/botstatus') {
    if (typeof body.text !== 'string') return send(res, 400, { error: 'Missing status text.' });
    setStatusText(body.text, body.presence);
    log('Updated bot profile', 'info');
    return send(res, 200, status());
  }

  if (p === '/api/logs/clear') {
    logs.length = 0;
    log('Logs cleared', 'info');
    return send(res, 200, status());
  }

  if (p === '/api/favorite') {
    const name = String(body.name || '').trim();
    if (!fun.names.has(name)) return send(res, 400, { error: 'Unknown command.' });
    if (config.favorites.includes(name)) config.favorites = config.favorites.filter(n => n !== name);
    else config.favorites = [...config.favorites, name].slice(0, 12);
    save();
    return send(res, 200, status());
  }

  if (p === '/api/afk/clear') {
    if (body.all) {
      config.away = {};
    } else if (body.key && config.away[body.key]) {
      delete config.away[body.key];
    }
    save();
    return send(res, 200, status());
  }

  if (p === '/api/reminders/delete') {
    const id = String(body.id || '');
    config.reminders = (config.reminders || []).filter(r => r.id !== id);
    save();
    return send(res, 200, status());
  }

  if (p === '/api/ai/reset') {
    const gameType = String(body.game || 'all').trim();
    if (!aiMemory.resetMemory(config, save, gameType)) {
      return send(res, 400, { error: 'Unknown game type for AI reset.' });
    }
    log(`Reset adaptive AI memory (${gameType})`, 'info');
    return send(res, 200, { ok: true, aiMemory: aiMemory.summary(config) });
  }

  if (p.startsWith('/api/chess/web/')) {
    const action = p.slice('/api/chess/web/'.length);
    if (action === 'new') {
      const mode = body.mode === 'chess960' ? 'chess960' : 'standard';
      const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty) ? body.difficulty : 'medium';
      const colorOpt = ['w', 'b', 'random'].includes(body.color) ? body.color : 'w';
      const theme = chess.THEMES[body.theme] ? body.theme : 'slate';
      const timeKey = typeof body.timeControl === 'string' ? body.timeControl : '10+0';
      const vsSelf = body.mode === 'pass' || Boolean(body.passAndPlay);
      const userPlaysWhite = colorOpt === 'random' ? Math.random() < 0.5 : colorOpt === 'w';

      const g = new chess.ChessGame();
      g.reset(mode);
      g.setTimeControl(timeKey);
      g.theme = theme;
      g.aiLevel = difficulty;
      if (vsSelf) {
        g.aiColor = null;
        g.whiteName = 'White';
        g.blackName = 'Black';
        g.flip = false;
      } else {
        const botLabel = difficulty === 'hard' ? 'Bot AI (GM)' : difficulty === 'easy' ? 'Bot AI (Chill)' : 'Bot AI (Club)';
        g.aiColor = userPlaysWhite ? 'b' : 'w';
        g.whiteName = userPlaysWhite ? 'You' : botLabel;
        g.blackName = userPlaysWhite ? botLabel : 'You';
        g.flip = !userPlaysWhite;
        g.aiTrace = [];
        g.aiRecorded = false;
        g.aiWarning = aiMemory.getWarningLine(config, 'chess', g.aiLevel);
        g.evolutionNotice = '';
        if (g.aiColor === 'w') {
          chess.scheduleAiMove(g, { config, save, isDiscord: false });
        }
      }
      webChessGames.set(g.id, g);
      if (webChessGames.size > 50) webChessGames.delete(webChessGames.keys().next().value);
      return send(res, 200, { game: { ...g.clientState(), aiWarning: g.aiWarning || '', evolutionNotice: g.evolutionNotice || '' }, aiMemory: aiMemory.summary(config) });
    }

    const g = webChessGames.get(String(body.id || ''));
    if (!g) return send(res, 404, { error: 'Game session not found. Start a new game.' });

    if (action === 'move') {
      if (g.aiThinking) return send(res, 409, { error: 'Bot AI is still thinking!' });
      const expired = g.checkTimers();
      if (expired) {
        return send(res, 200, { game: { ...g.clientState(), aiWarning: g.aiWarning || '', evolutionNotice: g.evolutionNotice || '' }, aiMemory: aiMemory.summary(config) });
      }
      const mvInput = (typeof body.from === 'number' && typeof body.to === 'number')
        ? { from: body.from, to: body.to, promo: body.promo || undefined }
        : String(body.move || '').trim();
      const resMove = g.move(mvInput);
      if (resMove.error) return send(res, resMove.expired ? 200 : 400, resMove.expired ? { game: g.clientState() } : { error: resMove.error });
      if (g.status === 'active' && g.aiColor && g.turn === g.aiColor) {
        chess.scheduleAiMove(g, { config, save, isDiscord: false });
      } else if (g.status !== 'active' && g.aiColor && !g.aiRecorded) {
        g.aiRecorded = true;
        const outcome = g.winner === 'draw' || !g.winner ? 'draw' : (g.winner === g.aiColor ? 'win' : 'loss');
        const ev = aiMemory.recordOutcome(config, save, 'chess', outcome, g.aiTrace || []);
        if (ev.evolved && ev.notice) {
          g.evolutionNotice = ev.notice;
          g.commentary = `${g.commentary ? g.commentary + ' ' : ''}${ev.notice}`;
        }
      }
      return send(res, 200, { game: { ...g.clientState(), aiWarning: g.aiWarning || '', evolutionNotice: g.evolutionNotice || '' }, aiMemory: aiMemory.summary(config) });
    }
    if (action === 'undo') {
      chess.cancelAiMove(g);
      const plies = g.aiColor ? (g.turn === (g.aiColor === 'w' ? 'b' : 'w') ? 2 : 1) : 1;
      g.undo(plies);
      return send(res, 200, { game: g.clientState() });
    }
    if (action === 'hint') {
      if (g.status !== 'active') return send(res, 400, { error: 'Game is already over.' });
      const best = chess.pickAiMove(g, 'hard');
      if (!best) return send(res, 400, { error: 'No legal moves available.' });
      return send(res, 200, { hint: { from: best.from, to: best.to, promo: best.promo || '', san: g.formatSan(best), uci: chess.sqName(best.from) + chess.sqName(best.to) + (best.promo || '') } });
    }
    if (action === 'flip') {
      g.flip = !g.flip;
      return send(res, 200, { game: g.clientState() });
    }
    if (action === 'theme') {
      if (chess.THEMES[body.theme]) g.theme = body.theme;
      return send(res, 200, { game: g.clientState() });
    }
    if (action === 'resign') {
      chess.cancelAiMove(g);
      if (g.status === 'active') {
        const loserColor = g.aiColor ? (g.aiColor === 'w' ? 'b' : 'w') : g.turn;
        g.status = 'resigned';
        g.winner = loserColor === 'w' ? 'b' : 'w';
        g.resultText = `${g.winner === 'w' ? g.whiteName : g.blackName} wins — ${loserColor === 'w' ? g.whiteName : g.blackName} resigned.`;
        g.commentary = 'King tipped. Ready for a rematch!';
      }
      return send(res, 200, { game: g.clientState() });
    }
    if (action === 'share') {
      const guild = client.guilds.cache.get(body.guildId);
      const channel = guild?.channels.cache.get(body.channelId);
      if (!guild || !canSend(guild, channel)) return send(res, 400, { error: 'Connect the bot and choose a writable channel first.' });
      const png = chess.renderBoardPng(g, { theme: g.theme, flip: g.flip });
      const file = new AttachmentBuilder(png, { name: `chess-${g.id}.png` });
      const emb = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${g.mode === 'chess960' ? 'Chess960' : 'Chess'} Snapshot · ${g.whiteName} vs ${g.blackName}`)
        .setDescription(`${g.status === 'active' ? `Move ${g.fullmove} · ${g.turn === 'w' ? 'White' : 'Black'} to move` : g.resultText}\n${g.commentary || ''}`)
        .setImage(`attachment://chess-${g.id}.png`);
      await post(guild, channel.id, { embeds: [emb], files: [file], allowedMentions: { parse: [] } });
      recordHistory(guild.id, channel.name, `[Chess Snapshot] ${g.whiteName} vs ${g.blackName}`, 'chess');
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Unknown chess action.' });
  }

  if (p.startsWith('/api/games/web/')) {
    const action = p.slice('/api/games/web/'.length);
    if (action === 'new') {
      const type = boardgames.commandNames.has(body.type) ? body.type : 'connect4';
      const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty) ? body.difficulty : 'medium';
      const pass = Boolean(body.passAndPlay);
      const g = boardgames.createGame(type, {
        p1Id: 'p1',
        p1Name: pass ? 'Player 1' : 'You',
        p2Id: pass ? 'p2' : 'ai',
        p2Name: pass ? 'Player 2' : (difficulty === 'hard' ? 'Bot AI (Hard)' : difficulty === 'easy' ? 'Bot AI (Easy)' : 'Bot AI (Club)'),
        aiLevel: difficulty,
      });
      if (pass) g.aiSide = 0;
      else {
        g.aiTrace = [];
        g.aiRecorded = false;
        g.aiWarning = aiMemory.getWarningLine(config, type, g.aiLevel);
        g.evolutionNotice = '';
      }
      webBoardGames.set(g.id, g);
      if (webBoardGames.size > 60) webBoardGames.delete(webBoardGames.keys().next().value);
      return send(res, 200, { game: boardgames.clientState(g), aiMemory: aiMemory.summary(config) });
    }
    const g = webBoardGames.get(String(body.id || ''));
    if (!g) return send(res, 404, { error: 'Game session not found. Start a new game.' });
    if (action === 'move') {
      let resMove = { ok: true };
      if (g.type === 'connect4') resMove = boardgames.c4Move(g, body.col);
      else if (g.type === 'checkers') resMove = boardgames.ckMove(g, body.from, body.to);
      else if (g.type === 'othello') resMove = boardgames.otMove(g, body.sq);
      else resMove = boardgames.tttMove(g, body.index);
      if (resMove.error) return send(res, 400, { error: resMove.error });
      boardgames.applyAiTurnIfNeeded(g, config);
      if (g.status !== 'active' && g.aiSide && !g.aiRecorded) {
        g.aiRecorded = true;
        const outcome = g.winner === 0 ? 'draw' : (g.winner === g.aiSide ? 'win' : 'loss');
        const ev = aiMemory.recordOutcome(config, save, g.type, outcome, g.aiTrace || []);
        if (ev.evolved && ev.notice) {
          g.evolutionNotice = ev.notice;
          g.commentary = `${g.commentary ? g.commentary + ' ' : ''}${ev.notice}`;
        }
      }
      return send(res, 200, { game: boardgames.clientState(g), aiMemory: aiMemory.summary(config) });
    }
    if (action === 'undo') {
      const steps = g.aiSide ? 2 : 1;
      boardgames.undoGame(g, steps);
      return send(res, 200, { game: boardgames.clientState(g) });
    }
    if (action === 'resign') {
      if (g.status === 'active') {
        const loser = g.aiSide ? (g.aiSide === 1 ? 2 : 1) : g.turn;
        g.status = 'resigned';
        g.winner = loser === 1 ? 2 : 1;
        g.resultText = `${g.winner === 1 ? g.p1Name : g.p2Name} wins — ${loser === 1 ? g.p1Name : g.p2Name} resigned.`;
        g.commentary = 'Good game!';
      }
      return send(res, 200, { game: boardgames.clientState(g) });
    }
    if (action === 'share') {
      const guild = client.guilds.cache.get(body.guildId);
      const channel = guild?.channels.cache.get(body.channelId);
      if (!guild || !canSend(guild, channel)) return send(res, 400, { error: 'Connect the bot and choose a writable channel first.' });
      const png = boardgames.renderGamePng(g);
      const file = new AttachmentBuilder(png, { name: `${g.type}-${g.id}.png` });
      const emb = new EmbedBuilder()
        .setColor(boardgames.GAME_META[g.type]?.color || 0x5865f2)
        .setTitle(`${boardgames.GAME_META[g.type]?.label || g.type} · ${g.p1Name} vs ${g.p2Name}`)
        .setDescription(`${g.status === 'active' ? `Turn: ${g.turn === 1 ? g.p1Name : g.p2Name}` : g.resultText}\n${g.commentary || ''}`)
        .setImage(`attachment://${g.type}-${g.id}.png`);
      await post(guild, channel.id, { embeds: [emb], files: [file], allowedMentions: { parse: [] } });
      recordHistory(guild.id, channel.name, `[Board Game] ${g.type} ${g.p1Name} vs ${g.p2Name}`, 'game');
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Unknown game action.' });
  }

  if (p === '/api/stickers/save') {
    const query = String(body.id || body.query || '').trim().slice(0, 64);
    const info = await fun.resolveSticker({ query, client, guild: client.guilds.cache.get(body.guildId), config });
    if (!info) return send(res, 400, { error: 'Provide a valid Discord sticker ID or server sticker name.' });
    if (body.name && !info.guildName && info.name.startsWith('Sticker ')) {
      info.name = String(body.name).trim().slice(0, 64) || info.name;
    }
    fun.saveStickerToVault(info, config, save);
    log(`Saved sticker "${info.name}" (${info.id})`, 'info');
    return send(res, 200, status());
  }

  if (p === '/api/stickers/delete') {
    const id = String(body.id || '').trim();
    config.savedStickers = (config.savedStickers || []).filter(s => s.id !== id);
    save();
    return send(res, 200, status());
  }

  if (p === '/api/stickers/send') {
    const guild = client.guilds.cache.get(body.guildId);
    if (!guild) return send(res, 400, { error: 'Connect the bot to a server first.' });
    const channel = guild.channels.cache.get(body.channelId);
    if (!canSend(guild, channel)) return send(res, 400, { error: 'Bot cannot send messages to that channel.' });
    const id = String(body.id || '').trim();
    const saved = (config.savedStickers || []).find(s => s.id === id);
    if (!fun.isStickerId(id)) return send(res, 400, { error: 'Invalid sticker ID.' });
    try {
      const file = await fun.fetchStickerPngBuffer(id, saved?.name || body.name || 'sticker');
      const attachment = new AttachmentBuilder(file.buffer, { name: file.filename });
      await post(guild, channel.id, { files: [attachment], allowedMentions: { parse: [] } });
      recordHistory(guild.id, channel.name, `[Sticker PNG] ${saved?.name || id}`, 'sticker');
      return send(res, 200, status());
    } catch (err) {
      return send(res, 400, { error: err.message || 'Could not send sticker PNG.' });
    }
  }

  if (p === '/api/emoji/upload') {
    const guild = client.guilds.cache.get(body.guildId);
    if (!guild) return send(res, 400, { error: 'Connect the bot to a server first.' });
    const perms = guild.members.me?.permissions;
    const canManage = perms && (
      perms.has(PermissionFlagsBits.ManageGuildExpressions) ||
      (PermissionFlagsBits.ManageEmojisAndStickers && perms.has(PermissionFlagsBits.ManageEmojisAndStickers))
    );
    if (!canManage) {
      return send(res, 403, { error: 'Bot needs the "Manage Expressions" permission in that server.' });
    }
    const name = String(body.name || '').trim().replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
    if (name.length < 2) return send(res, 400, { error: 'Emoji name must be 2–32 letters, numbers, or underscores.' });
    const dataUrl = String(body.dataUrl || '');
    const m = dataUrl.match(/^data:image\/(png|gif);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return send(res, 400, { error: 'Upload a valid PNG or animated GIF emoji.' });
    const mime = m[1];
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > 256 * 1024) {
      return send(res, 400, { error: `Emoji must be 256 KB or smaller (got ${(buf.length / 1024).toFixed(1)} KB).` });
    }
    if (mime === 'png') {
      const isPng = buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a;
      if (!isPng) return send(res, 400, { error: 'File is not a valid PNG image.' });
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      if (w > 128 || h > 128 || w === 0 || h === 0) {
        return send(res, 400, { error: `Emoji PNG must be at most 128×128 px (got ${w}×${h}).` });
      }
    } else {
      const isGif = buf.length >= 10 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a');
      if (!isGif) return send(res, 400, { error: 'File is not a valid GIF image.' });
    }
    try {
      const created = await guild.emojis.create({ attachment: buf, name, reason: 'Uploaded via dashboard' });
      log(`Uploaded emoji :${created.name}: to ${guild.name} (${(buf.length / 1024).toFixed(1)} KB)`, 'info');
      return send(res, 200, {
        ...status(),
        uploaded: {
          type: 'emoji',
          id: created.id,
          name: created.name,
          animated: Boolean(created.animated),
          mention: `<${created.animated ? 'a' : ''}:${created.name}:${created.id}>`,
          url: created.imageURL({ size: 128 }),
        },
      });
    } catch (err) {
      return send(res, 400, { error: `Discord refused emoji upload: ${err.message}` });
    }
  }

  if (p === '/api/stickers/upload') {
    const guild = client.guilds.cache.get(body.guildId);
    if (!guild) return send(res, 400, { error: 'Connect the bot to a server first.' });
    const perms = guild.members.me?.permissions;
    const canManage = perms && (
      perms.has(PermissionFlagsBits.ManageGuildExpressions) ||
      (PermissionFlagsBits.ManageEmojisAndStickers && perms.has(PermissionFlagsBits.ManageEmojisAndStickers))
    );
    if (!canManage) {
      return send(res, 403, { error: 'Bot needs the "Manage Expressions" permission in that server.' });
    }
    const name = String(body.name || '').trim().slice(0, 30);
    if (name.length < 2) return send(res, 400, { error: 'Sticker name must be 2–30 characters.' });
    const tags = String(body.tags || '😀').trim().slice(0, 200) || '😀';
    const description = String(body.description || '').trim().slice(0, 100);
    const dataUrl = String(body.dataUrl || '');
    const m = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return send(res, 400, { error: 'Sticker upload must be a PNG image.' });
    const buf = Buffer.from(m[1], 'base64');
    if (!buf.length || buf.length > 512 * 1024) {
      return send(res, 400, { error: `Sticker must be 512 KB or smaller (got ${(buf.length / 1024).toFixed(1)} KB).` });
    }
    const isPng = buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a;
    if (!isPng) return send(res, 400, { error: 'File is not a valid PNG image.' });
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w !== 320 || h !== 320) {
      return send(res, 400, { error: `Discord stickers must be exactly 320×320 px (got ${w}×${h}).` });
    }
    try {
      const safeFile = (name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'sticker') + '.png';
      const created = await guild.stickers.create({
        file: { attachment: buf, name: safeFile },
        name,
        tags,
        description,
        reason: 'Uploaded via dashboard',
      });
      if (body.saveToVault !== false) {
        fun.saveStickerToVault({
          id: created.id,
          name: created.name,
          description: created.description || description,
          tags: created.tags || tags,
          format: 1,
          formatName: 'PNG',
          isLottie: false,
          url: created.url,
          guildName: guild.name,
        }, config, save);
      }
      log(`Uploaded sticker "${created.name}" to ${guild.name} (${(buf.length / 1024).toFixed(1)} KB)`, 'info');
      return send(res, 200, {
        ...status(),
        uploaded: {
          type: 'sticker',
          id: created.id,
          name: created.name,
          tags: created.tags || tags,
          url: created.url,
        },
      });
    } catch (err) {
      return send(res, 400, { error: `Discord refused sticker upload: ${err.message}` });
    }
  }

  if (p === '/api/music/play') {
    const guild = client.guilds.cache.get(body.guildId);
    if (!guild) return send(res, 400, { error: 'Connect the bot to a server first.' });
    const vc = guild.channels.cache.get(body.channelId) || (settings(guild.id).channel ? guild.channels.cache.get(settings(guild.id).channel) : null);
    if (!vc || vc.type !== ChannelType.GuildVoice) return send(res, 400, { error: 'Pick a voice channel first.' });
    const query = String(body.query || '').trim().slice(0, 300);
    if (!query) return send(res, 400, { error: 'Enter a song name or audio/YouTube URL.' });
    try {
      const tracks = await music.resolveTracks(query, body.actor || 'Dashboard', 1);
      if (!tracks.length) return send(res, 400, { error: 'No playable track found. Try a radio station or direct audio URL.' });
      const resPlay = await music.enqueueAndPlay({ guild, voiceChannel: vc, track: tracks[0], textChannelId: body.textChannelId || settings(guild.id).alerts || null, logFn: log, onFinishCallback: restoreAfkAfterMusic, announceFn: announceMusic });
      return send(res, 200, { ...status(), queued: resPlay.queued, track: tracks[0].title });
    } catch (err) {
      return send(res, 400, { error: err.message || 'Could not play track.' });
    }
  }

  if (p === '/api/music/radio') {
    const guild = client.guilds.cache.get(body.guildId);
    if (!guild) return send(res, 400, { error: 'Connect the bot to a server first.' });
    const vc = guild.channels.cache.get(body.channelId) || (settings(guild.id).channel ? guild.channels.cache.get(settings(guild.id).channel) : null);
    if (!vc || vc.type !== ChannelType.GuildVoice) return send(res, 400, { error: 'Pick a voice channel first.' });
    const station = music.RADIO_STATIONS.find(r => r.key === body.station) || music.RADIO_STATIONS[0];
    try {
      const track = { title: station.name, artist: station.artist, url: station.url, source: 'direct', durationSec: 0, live: true, thumbnail: null, requestedBy: 'Dashboard' };
      const resPlay = await music.enqueueAndPlay({ guild, voiceChannel: vc, track, textChannelId: body.textChannelId || settings(guild.id).alerts || null, logFn: log, onFinishCallback: restoreAfkAfterMusic, announceFn: announceMusic });
      return send(res, 200, { ...status(), queued: resPlay.queued, track: track.title });
    } catch (err) {
      return send(res, 400, { error: err.message || 'Could not start radio.' });
    }
  }

  if (p === '/api/music/control') {
    const guild = client.guilds.cache.get(body.guildId);
    if (!guild) return send(res, 400, { error: 'Connect the bot to a server first.' });
    const st = music.getState(guild.id);
    st.logFn = log;
    st.onFinishCallback = restoreAfkAfterMusic;
    st.announceFn = announceMusic;
    const msg = music.applyControl(st, String(body.action || ''), body.value);
    return send(res, 200, { ...status(), message: msg.replace(/\*\*/g, '') });
  }

  if (p === '/api/activity') {
    const guild = client.guilds.cache.get(body.guildId);
    if (!guild) return send(res, 400, { error: 'Connect the bot to a server first.' });
    const vc = guild.channels.cache.get(body.channelId) || (settings(guild.id).channel ? guild.channels.cache.get(settings(guild.id).channel) : null);
    if (!vc || vc.type !== ChannelType.GuildVoice) return send(res, 400, { error: 'Pick a voice channel first.' });
    const act = DISCORD_ACTIVITIES.find(a => a.key === body.game) || DISCORD_ACTIVITIES[0];
    try {
      const invite = await vc.createInvite({
        targetType: InviteTargetType.EmbeddedApplication,
        targetApplication: act.appId,
        maxAge: 3600,
        maxUses: 0,
        reason: `Launched ${act.name} from dashboard`,
      });
      if (body.postChannelId) {
        const tc = guild.channels.cache.get(body.postChannelId);
        if (canSend(guild, tc)) {
          const emb = new EmbedBuilder().setColor(0x5865f2).setTitle(`🎮 ${act.name}`).setDescription(`${act.desc}\n\nClick below to join inside <#${vc.id}>!`);
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setLabel(`Launch ${act.name}`).setStyle(ButtonStyle.Link).setURL(invite.url).setEmoji('🎮')
          );
          await post(guild, tc.id, { embeds: [emb], components: [row], allowedMentions: { parse: [] } });
        }
      }
      log(`Created ${act.name} activity link for #${vc.name} in ${guild.name}`, 'info');
      return send(res, 200, { ok: true, name: act.name, url: invite.url, channelName: vc.name });
    } catch (err) {
      return send(res, 400, { error: `Could not create activity link (needs Create Invite permission): ${err.message}` });
    }
  }

  if (p === '/api/command') {
    const name = String(body.name || '').trim();
    const args = typeof body.args === 'object' && body.args ? body.args : {};
    const mode = body.mode === 'send' ? 'send' : 'preview';
    if (!fun.names.has(name)) return send(res, 400, { error: 'Unknown command.' });

    const guild = client.guilds.cache.get(body.guildId);
    const result = await fun.executeLocal(name, args, {
      actor: body.actor || 'Dashboard',
      config,
      save,
      client,
      guild,
      channelId: body.channelId,
      lastStickers,
    });
    if (!result.ok) return send(res, 400, { error: result.error || 'Command failed.' });

    trackCommand(name);
    log(`Ran /${name}${mode === 'send' ? ' (sent to Discord)' : ' (preview)'}`, 'command');

    if (mode === 'send') {
      if (!guild) return send(res, 400, { error: 'Connect the bot to a server to send commands to Discord.' });
      const channel = guild.channels.cache.get(body.channelId);
      if (!canSend(guild, channel)) return send(res, 400, { error: 'Bot cannot send messages to that channel.' });

      let payload;
      if (result.poll) {
        payload = {
          poll: {
            question: { text: result.poll.question },
            answers: result.poll.options.map(o => ({ text: o.slice(0, 55) })),
            duration: 24,
            allowMultiselect: false,
          },
        };
      } else if (result.sticker && !result.sticker.isLottie) {
        try {
          const file = await fun.fetchStickerPngBuffer(result.sticker.id, result.sticker.name);
          const emb = fun.toDiscordEmbed(result.embed).setImage(`attachment://${file.filename}`);
          payload = { embeds: [emb], files: [new AttachmentBuilder(file.buffer, { name: file.filename })], allowedMentions: { parse: [] } };
        } catch {
          payload = { embeds: [fun.toDiscordEmbed(result.embed)], allowedMentions: { parse: [] } };
        }
      } else if (result.embed?.image) {
        payload = await fun.buildImageEmbedPayload(result);
        for (let retry = 0; retry < 2 && !payload; retry++) {
          const nextRes = await fun.executeLocal(name, args, { actor: body.actor || 'Dashboard', config, save, client, guild, channelId: body.channelId, lastStickers });
          if (nextRes.ok && nextRes.embed?.image) payload = await fun.buildImageEmbedPayload(nextRes);
        }
        payload ||= { embeds: [fun.toDiscordEmbed(result.embed)], allowedMentions: { parse: [] } };
      } else if (result.embed) {
        payload = { embeds: [fun.toDiscordEmbed(result.embed)], allowedMentions: { parse: [] } };
      } else {
        payload = { content: name === 'password' ? `||\`${result.text}\`||` : result.text, allowedMentions: { parse: [] } };
      }

      const sent = await post(guild, channel.id, payload);
      if (!sent) return send(res, 500, { error: 'Discord refused to send that message.' });
      if (result.reactions && sent.react) {
        for (const emoji of result.reactions) await sent.react(emoji).catch(() => {});
      }
      recordHistory(guild.id, channel.name, `/${name}: ${result.text}`, 'command');
    }

    return send(res, 200, { result, status: status() });
  }

  // Guild-scoped endpoints
  const guild = client.guilds.cache.get(body.guildId);
  if (!guild) return send(res, 400, { error: 'Unknown server. Connect the bot first.' });
  const channel = guild.channels.cache.get(body.channelId);
  let error = null;

  if (p.startsWith('/api/chat/')) {
    error = await chatAction(guild, p.slice('/api/chat/'.length), body);
  } else if (p === '/api/join') {
    if (channel?.type !== ChannelType.GuildVoice) error = 'Unknown voice channel.';
    else if (!(await join(guild, channel))) error = 'Bot needs View Channel and Connect permission there.';
  } else if (p === '/api/leave') {
    leave(guild.id);
  } else if (p === '/api/rejoin') {
    error = await rejoin(guild);
  } else if (p === '/api/afk/mode') {
    await setAfkMode(guild, body.enabled !== false);
  } else if (p === '/api/settings') {
    error = update(guild, body.changes || {});
  } else if (p === '/api/remindnow') {
    const s = settings(guild.id);
    if (!s.reminder) error = 'Save a reminder channel first.';
    else if (!(await post(guild, s.reminder, reminderMessage(s)))) error = 'Could not send, check the logs.';
  } else if (p === '/api/newyear/save') {
    const s = settings(guild.id);
    const chId = String(body.channelId || '').trim();
    if (chId && !canSend(guild, guild.channels.cache.get(chId))) {
      error = 'I need View Channel and Send Messages permission in that channel.';
    } else {
      s.newYearEnabled = body.enabled !== false;
      if (typeof body.countdownEnabled === 'boolean') s.newYearCountdownEnabled = body.countdownEnabled;
      s.newYearChannel = chId || null;
      const txt = String(body.text || '').trim().slice(0, 3800);
      s.newYearText = txt && txt !== DEFAULT_NEW_YEAR_LETTER ? txt : '';
      save();
      log(`Updated New Year settings in ${guild.name} (letter: ${s.newYearEnabled ? 'ON' : 'OFF'}, countdown: ${s.newYearCountdownEnabled !== false ? 'ON' : 'OFF'})`, 'schedule');
    }
  } else if (p === '/api/newyear/send') {
    const s = settings(guild.id);
    const chId = String(body.channelId || '').trim();
    const target = chId ? guild.channels.cache.get(chId) : findGeneralChannel(guild, s.newYearChannel);
    if (!target || !canSend(guild, target)) {
      error = 'Could not find a writable #general channel.';
    } else {
      const year = getNextNewYearYear();
      const ok = await post(guild, target.id, buildNewYearPayload(year, guild, body.text || s.newYearText, { ping: true }));
      if (!ok) error = 'Could not send the New Year letter — check bot permissions.';
      else {
        recordHistory(guild.id, target.name, `[Happy New Year ${year} Letter]`, 'newyear');
        log(`Manually sent Happy New Year ${year} letter to #${target.name} in ${guild.name}`, 'schedule');
      }
    }
  } else if (p === '/api/say') {
    const text = String(body.text || '').trim().slice(0, 2000);
    if (!text) error = 'Type a message first.';
    else if (!(await say(guild, body.channelId, text))) error = 'Cannot send messages there.';
  } else if (p === '/api/broadcast') {
    const title = String(body.title || '').trim().slice(0, 256);
    const description = String(body.description || '').trim().slice(0, 4000);
    const footer = String(body.footer || '').trim().slice(0, 500);
    if (!canSend(guild, channel)) error = 'Cannot send messages to that channel.';
    else if (!title && !description) error = 'Add a title or description for the embed.';
    else {
      const emb = new EmbedBuilder().setColor(parseHexColor(body.color));
      if (title) emb.setTitle(title);
      if (description) emb.setDescription(description);
      if (footer) emb.setFooter({ text: footer });
      if (body.timestamp) emb.setTimestamp();
      const sent = await post(guild, channel.id, { embeds: [emb], allowedMentions: { parse: [] } });
      if (!sent) error = 'Discord refused the embed.';
      else recordHistory(guild.id, channel.name, `[Embed] ${title || description}`, 'embed');
    }
  } else if (p === '/api/later') {
    const s = settings(guild.id);
    const text = String(body.text || '').trim().slice(0, 2000);
    const minutes = Number(body.minutes);
    if (!text) error = 'Type a message first.';
    else if (!canSend(guild, channel)) error = 'Cannot send messages there.';
    else if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10_080) error = 'Use 1 to 10080 minutes.';
    else if ((s.queue || []).length >= 20) error = 'Maximum 20 scheduled messages at once.';
    else {
      (s.queue ||= []).push({ id: crypto.randomUUID(), channelId: channel.id, text, at: Date.now() + minutes * 60_000 });
      save();
    }
  } else if (p === '/api/cancel') {
    const s = settings(guild.id);
    s.queue = (s.queue || []).filter(m => m.id !== body.id);
    save();
  } else if (p === '/api/reminders/add') {
    const text = String(body.text || '').trim().slice(0, 200);
    const minutes = Number(body.minutes);
    if (!text) error = 'Enter reminder text.';
    else if (!canSend(guild, channel)) error = 'Pick a text channel the bot can send to.';
    else if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10_080) error = 'Use 1 to 10080 minutes.';
    else {
      config.reminders.push({
        id: crypto.randomUUID(),
        guildId: guild.id,
        channelId: channel.id,
        userId: process.env.OWNER_ID || guild.ownerId,
        userName: 'Dashboard',
        text,
        at: Date.now() + minutes * 60_000,
      });
      save();
    }
  } else if (p === '/api/custom-command') {
    const s = settings(guild.id);
    s.customCommands ||= [];
    if (body.remove) {
      s.customCommands = s.customCommands.filter(c => c.id !== body.remove);
      save();
    } else if (body.toggle) {
      const target = s.customCommands.find(c => c.id === body.toggle);
      if (target) {
        target.enabled = target.enabled === false;
        save();
      }
    } else {
      const trigger = String(body.trigger || '').trim().slice(0, 40);
      const response = String(body.response || '').trim().slice(0, 1000);
      const matchMode = normalizeMatchMode(body.matchMode, ['prefix', 'contains', 'exact'], body.exact === false ? 'contains' : 'prefix');
      const rawCd = Number(body.cooldown);
      const cooldown = Number.isFinite(rawCd) ? Math.min(300, Math.max(0, Math.round(rawCd))) : 4;
      const channelIds = normalizeChannelIds(guild, body.channelIds, body.channelId);
      const editId = body.editId ? String(body.editId) : '';
      const existing = editId ? s.customCommands.find(c => c.id === editId) : null;
      if (!trigger) error = 'Enter a trigger phrase (e.g. !rules).';
      else if (!response) error = 'Enter a reply message.';
      else if (!existing && s.customCommands.length >= 35) error = 'Maximum 35 custom commands per server.';
      else if (existing) {
        Object.assign(existing, { trigger, response, matchMode, exact: matchMode !== 'contains', channelIds, cooldown, enabled: body.enabled !== false });
        save();
        log(`Updated custom command "${trigger}" in ${guild.name}`, 'command');
      } else {
        s.customCommands.push({ id: crypto.randomUUID(), trigger, response, matchMode, exact: matchMode !== 'contains', channelIds, cooldown, enabled: body.enabled !== false });
        save();
        log(`Added custom command "${trigger}" in ${guild.name}`, 'command');
      }
    }
  } else if (p === '/api/autoreact') {
    if (body.remove) {
      const g = settings(guild.id);
      g.autoreacts = (g.autoreacts || []).filter(r => r.id !== body.remove);
      save();
    } else if (body.toggle) {
      const g = settings(guild.id);
      const target = (g.autoreacts || []).find(r => r.id === body.toggle);
      if (target) {
        target.enabled = target.enabled === false;
        save();
      }
    } else if (body.clear) {
      settings(guild.id).autoreacts = [];
      save();
    } else if (!String(body.emoji || '').trim()) error = 'Type an emoji first.';
    else error = addReact(guild.id, body.emoji, body.word, body.channelIds ?? body.channelId, {
      editId: body.editId,
      channelId: body.channelId,
      matchMode: body.matchMode,
      chance: body.chance,
      reactToOwner: body.reactToOwner,
      enabled: body.enabled,
    });
  } else if (p === '/api/preset') {
    const s = settings(guild.id);
    const text = String(body.text || '').trim().slice(0, 2000);
    s.presets ||= [];
    if (!text) error = 'Type a message first.';
    else if (body.remove) s.presets = s.presets.filter(x => x !== text);
    else if (s.presets.length >= 25) error = 'Maximum 25 saved messages.';
    else if (!s.presets.includes(text)) s.presets.push(text);
    if (!error) save();
  } else {
    return send(res, 404, { error: 'Not found' });
  }

  if (error) return send(res, 400, { error });
  send(res, 200, status());
}

const DEFAULT_PORT = Number(process.env.DEFAULT_APP_PORT) || 3000;
const ENV_PORT = Number(process.env.PORT);
const NGINX_PORT = Number(process.env.NGINX_PORT);
const PORT = ENV_PORT && ENV_PORT !== NGINX_PORT ? ENV_PORT : DEFAULT_PORT;
const server = http.createServer((req, res) => handle(req, res).catch(err => {
  console.error(err);
  if (!res.headersSent) send(res, 500, { error: 'Something went wrong.' });
})).listen(PORT, '0.0.0.0', () => {
  console.log(`Dashboard running on http://0.0.0.0:${PORT}${PASSWORD ? '' : ' (DASHBOARD_PASSWORD not set; auth disabled)'}`);
});

function shutdown(signal) {
  log(`Received ${signal}; shutting down cleanly...`, 'info');
  server.close(() => process.exit(0));
  try { client.destroy(); } catch {}
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', err => log(`Unhandled error: ${err?.message || err}`, 'error'));
if (process.env.DISCORD_TOKEN) {
  client.login(process.env.DISCORD_TOKEN).catch(err => {
    log(`Login failed: ${err.message}. Check DISCORD_TOKEN and turn on Message Content Intent.`, 'error');
  });
} else {
  log('Discord bot offline: set DISCORD_TOKEN to connect. Command Center previews work offline.', 'info');
}
