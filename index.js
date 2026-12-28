require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const {
  Client, GatewayIntentBits, Events, ChannelType, MessageFlags, ActivityType, Partials, EmbedBuilder,
  PermissionFlagsBits, SlashCommandBuilder,
} = require('discord.js');
const {
  joinVoiceChannel, getVoiceConnection, entersState, VoiceConnectionStatus,
} = require('@discordjs/voice');
const fun = require('./fun');

// On Railway, an attached volume keeps the saved channel across redeploys
const FILE = path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH || __dirname, 'config.json');
let config = {};
try { config = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
const save = () => fs.writeFileSync(FILE, JSON.stringify(config, null, 2));

const TIMEZONE = process.env.TIMEZONE || 'Asia/Manila';
const REMINDER = 'BADING SI KENJI, LIAN, JASMIR! THE BIG 3 OF NRM MAIN';

// Per-server settings (older config files stored only the channel ID)
config.guilds ||= {};
for (const [key, value] of Object.entries(config)) {
  if (typeof value !== 'string' || !/^\d+$/.test(key)) continue;
  config.guilds[key] = { channel: value, active: true };
  delete config[key];
}
const settings = id => (config.guilds[id] ||= {});
for (const g of Object.values(config.guilds)) {
  for (const rule of g.autoreacts || []) rule.id ||= crypto.randomUUID();
}

const logs = [];
function log(text) {
  const time = new Date().toLocaleString('en-US', { timeZone: TIMEZONE });
  console.log(text);
  logs.push(`${time}  ${text}`);
  if (logs.length > 50) logs.shift();
}

const duration = ms => {
  const m = Math.floor(ms / 60_000);
  return `${Math.floor(m / 1440)}d ${Math.floor(m / 60) % 24}h ${m % 60}m`;
};

function setPresence() {
  client.user?.setPresence({
    status: config.presence || 'online',
    activities: config.status
      ? [{ type: ActivityType.Custom, name: 'custom', state: config.status }]
      : [],
  });
}

const PRESENCES = ['online', 'idle', 'dnd'];
const INTERVALS = [1, 2, 3, 6, 12];

function setStatusText(text, presence) {
  if (PRESENCES.includes(presence)) config.presence = presence;
  config.status = text.trim().slice(0, 128);
  save();
  setPresence();
}

async function post(guild, channelId, content) {
  if (!channelId) return false;
  try {
    const channel = await guild.channels.fetch(channelId);
    await channel.send({ content, allowedMentions: { parse: [] } });
    return true;
  } catch (err) {
    log(`Could not send a message in ${guild.name}: ${err.message}`);
    return false;
  }
}

const client = new Client({
  // Message Content must also be switched on in the Developer Portal
  intents: [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildExpressions,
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
    .addStringOption(o => o.setName('emoji').setDescription('Leave all empty to remove every rule'))
    .addStringOption(o => o.setName('word').setDescription('Only messages containing this').setMaxLength(50))
    .addChannelOption(o => o.setName('channel').setDescription('Only in this channel').addChannelTypes(ChannelType.GuildText)),
  ...fun.commands,
].map(c => c.toJSON());

const busy = new Set();

const since = new Map(); // server ID -> when the current connection started
const dropped = new Map(); // server ID -> when it was lost
const drops = new Map(); // server ID -> disconnects since the bot started
const slot = s => Math.floor(Date.now() / (3_600_000 * (s.every || 1)));

// Joins the saved channel if the bot is not already there
async function ensure(guild) {
  const { channel: channelId, active, alerts } = settings(guild.id);
  if (!active || !channelId || busy.has(guild.id)) return;

  let connection = getVoiceConnection(guild.id);
  if (connection?.state.status === VoiceConnectionStatus.Ready &&
      guild.members.me?.voice.channelId === channelId) return;

  busy.add(guild.id);
  try {
    if (since.delete(guild.id)) {
      dropped.set(guild.id, Date.now());
      drops.set(guild.id, (drops.get(guild.id) || 0) + 1);
      log(`Disconnected or moved in ${guild.name}`);
      await post(guild, alerts, 'I was disconnected or moved. Rejoining now.');
    }
    connection?.destroy();
    connection = joinVoiceChannel({
      channelId,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfMute: true,
      selfDeaf: true,
    });
    connection.on('error', err => log(`Voice error: ${err.message}`));
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    since.set(guild.id, Date.now());
    log(`Connected in ${guild.name}`);
    if (dropped.has(guild.id)) {
      const away = duration(Date.now() - dropped.get(guild.id));
      dropped.delete(guild.id);
      await post(guild, settings(guild.id).alerts, `Rejoined <#${channelId}> (away ${away}).`);
    }
  } catch (err) {
    log(`Could not join in ${guild.name}: ${err.message}`);
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
      connection.destroy();
    }
  } finally {
    busy.delete(guild.id);
    const now = settings(guild.id);
    if (!now.active) disconnect(guild.id);
    else if (now.channel !== channelId) {
      since.delete(guild.id);
      await ensure(guild);
    }
  }
}

function disconnect(guildId) {
  since.delete(guildId);
  dropped.delete(guildId);
  getVoiceConnection(guildId)?.destroy();
}

async function join(guild, channel) {
  const perms = channel.permissionsFor(guild.members.me);
  if (!perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) return false;
  const s = settings(guild.id);
  if (s.channel !== channel.id) since.delete(guild.id); // a chosen move is not a drop
  s.channel = channel.id;
  s.active = true;
  save();
  await ensure(guild);
  return true;
}

function leave(guildId) {
  settings(guildId).active = false;
  save();
  disconnect(guildId);
}

async function rejoin(guild) {
  const s = settings(guild.id);
  if (!s.channel) return 'Pick a voice channel first.';
  s.active = true;
  save();
  since.delete(guild.id); // asked for, so not a drop
  getVoiceConnection(guild.id)?.destroy();
  await ensure(guild);
  return since.has(guild.id) ? null : 'Could not join, check the logs.';
}

const canSend = (guild, channel) => channel?.type === ChannelType.GuildText &&
  channel.permissionsFor(guild.members.me)
    .has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]);

// Separate several reminder messages with a line of --- to send a random one
function reminderMessage(s) {
  const options = (s.reminderText || REMINDER).split(/^---$/m).map(t => t.trim()).filter(Boolean);
  return options[Math.floor(Math.random() * options.length)] || REMINDER;
}

const history = new Map(); // server ID -> last messages sent with Send
async function say(guild, channelId, text) {
  const channel = guild.channels.cache.get(channelId);
  if (!canSend(guild, channel) || !(await post(guild, channelId, text))) return false;
  history.set(guild.id, [{ text, channel: channel.name, at: Date.now() }, ...(history.get(guild.id) || [])].slice(0, 10));
  return true;
}

// Used by both the slash commands and the web page. Returns an error message or null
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
    next.reminderText = String(changes.reminderText).trim().slice(0, 2000) || REMINDER;
  }
  for (const key of ['joinAt', 'leaveAt']) {
    if (changes[key] === undefined) continue;
    if (changes[key] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(changes[key])) return 'Use 24-hour HH:MM, like 08:00.';
    next[key] = changes[key] || null;
  }
  const merged = { ...s, ...next };
  if (merged.joinAt && merged.joinAt === merged.leaveAt) return 'Join and leave times must differ.';
  // Changing where or how often restarts the timer, so it does not post right away
  if (merged.reminder !== s.reminder || merged.every !== s.every) next.lastHour = slot(merged);
  Object.assign(s, next);
  save();
  return null;
}

// Runs every 30 seconds: schedule, hourly reminder, then reconnect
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
    log(`Schedule ran at ${clock} in ${guild.name}`);
  }

  const hour = slot(s);
  if (s.reminder && s.lastHour !== hour) {
    s.lastHour = hour;
    save();
    await post(guild, s.reminder, reminderMessage(s));
  }

  await sendDueReminders(guild);

  // Messages scheduled with "Send later"
  const due = (s.queue || []).filter(m => m.at <= Date.now());
  if (due.length) {
    s.queue = s.queue.filter(m => !due.includes(m));
    save();
    for (const m of due) {
      if (!(await say(guild, m.channelId, m.text))) log(`Scheduled message failed in ${guild.name}`);
    }
  }

  await ensure(guild);
}

client.once(Events.ClientReady, async () => {
  log(`Logged in as ${client.user.tag}`);
  setPresence();
  for (const guild of client.guilds.cache.values()) {
    await guild.commands.set(commands).catch(console.error);
    await ensure(guild);
  }
  setInterval(() => client.guilds.cache.forEach(g => tick(g).catch(console.error)), 30_000);
});

client.on(Events.GuildCreate, g => g.commands.set(commands).catch(console.error));

client.on(Events.InteractionCreate, async i => {
  if (!i.isChatInputCommand() || !i.inGuild()) return;

  // These are open to everyone; everything after is only for the owner
  if (fun.names.has(i.commandName)) return fun.handle(i, { config, save }).catch(console.error);

  // Only the owner: OWNER_ID if set, otherwise the server owner
  const ownerId = process.env.OWNER_ID || i.guild.ownerId;
  if (i.user.id !== ownerId) {
    return i.reply({ content: 'Only the owner can use this bot.', flags: MessageFlags.Ephemeral });
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const s = settings(i.guildId);
  const name = i.commandName;

  if (name === 'inbox') {
    const channel = i.options.getChannel('channel');
    return i.editReply(update(i.guild, { inbox: channel?.id || '' }) || (channel ? `Set to ${channel}.` : 'Turned off.'));
  }

  if (name === 'autoreact') {
    const emoji = i.options.getString('emoji');
    const word = i.options.getString('word') || '';
    const channelId = i.options.getChannel('channel')?.id || '';
    if (!emoji) {
      if (word || channelId) return i.editReply('Add an emoji for the rule.');
      s.autoreacts = [];
      save();
      return i.editReply('All auto react rules removed.');
    }
    return i.editReply(addReact(i.guildId, emoji, word, channelId) || 'Auto react added.');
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
      `Reminder: ${s.reminder ? `<#${s.reminder}>` : 'off'}`,
      `Schedule (${TIMEZONE}): join ${s.joinAt || 'none'}, leave ${s.leaveAt || 'none'}`,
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
});

// ---- Incoming messages ----
function addReact(guildId, emoji, word, channelId) {
  const s = settings(guildId);
  s.autoreacts ||= [];
  if (s.autoreacts.length >= 10) return 'Only 10 auto react rules.';
  s.autoreacts.push({ id: crypto.randomUUID(), emoji: String(emoji).trim().slice(0, 60), word: String(word || '').trim().toLowerCase().slice(0, 50), channelId: channelId || '' });
  save();
  return null;
}

client.on(Events.MessageCreate, async message => {
  if (message.author.bot) return;
  const { guild, author } = message;
  const answer = content => message.reply({ content, allowedMentions: { parse: [], repliedUser: false } }).catch(console.error);

  // Log DMs, mentions of the bot and replies to it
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
      channel?.send({ embeds: [embed] }).catch(err => log(`Inbox copy failed: ${err.message}`));
    }
  }
  if (!guild) return;

  const content = message.content.toLowerCase();
  // The owner never gets auto reacts
  const isOwner = author.id === (process.env.OWNER_ID || guild.ownerId);
  for (const rule of (isOwner ? [] : settings(guild.id).autoreacts || [])) {
    if (rule.channelId && rule.channelId !== message.channelId) continue;
    if (rule.word && !content.includes(rule.word)) continue;
    await message.react(rule.emoji).catch(err => log(`Auto react failed: ${err.message}`));
  }

  // /afk notices
  const away = config.away || {};
  if (away[`${guild.id}:${author.id}`]) {
    delete away[`${guild.id}:${author.id}`];
    save();
    await answer(`Welcome back, ${author.displayName}!`);
  }
  const gone = [...message.mentions.users.values()].filter(u => away[`${guild.id}:${u.id}`]);
  if (gone.length) {
    await answer(gone.map(u => `💤 ${u.displayName} is AFK: ${away[`${guild.id}:${u.id}`]}`).join('\n'));
  }
});

// Reminders made with /remindme
async function sendDueReminders(guild) {
  const due = (config.reminders || []).filter(r => r.guildId === guild.id && r.at <= Date.now());
  if (!due.length) return;
  config.reminders = config.reminders.filter(r => !due.includes(r));
  save();
  for (const r of due) {
    try {
      const channel = await guild.channels.fetch(r.channelId);
      await channel.send({ content: `⏰ <@${r.userId}> ${r.text}`, allowedMentions: { users: [r.userId] } });
    } catch (err) {
      log(`Reminder failed: ${err.message}`);
    }
  }
}

// ---- Chat view ----
function chatChannel(guild, channelId) {
  const channel = guild?.channels.cache.get(channelId);
  if (channel?.type !== ChannelType.GuildText) return null;
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
  return channel.permissionsFor(guild.members.me).has(needed) ? channel : null;
}

async function readChat(channel) {
  const batch = await channel.messages.fetch({ limit: 30, cache: false });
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
        ...[...m.stickers.values()].map(x => ({ name: `Sticker: ${x.name}`, url: x.url, image: x.format !== 3 })),
        ...m.embeds.filter(e => e.image).map(e => ({ name: 'image', url: e.image.url, image: true })),
      ],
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

// Reply, react and delete from the web page. Returns an error message or null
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
      if (!text) return 'Type a message first';
      if (!canSend(guild, channel)) return 'I cannot send messages there.';
      await channel.send({
        content: text,
        reply,
        allowedMentions: { parse: [], repliedUser: true },
      });
      return null;
    }
    const message = await channel.messages.fetch({ message: String(body.messageId), force: true });
    if (action === 'react') {
      const key = String(body.emoji || '').trim();
      const id = key.includes(':') ? key.split(':').pop().replace('>', '') : key;
      const mine = message.reactions.cache.find(r => (r.emoji.id || r.emoji.name) === id && r.me);
      if (mine) await mine.users.remove(client.user.id);
      else await message.react(key);
    } else if (action === 'delete') {
      if (message.author.id !== client.user.id) return 'I only delete my own messages.';
      await message.delete();
    }
    return null;
  } catch (err) {
    log(`Chat ${action} failed: ${err.message}`);
    return `Discord refused: ${err.message}`;
  }
}

// ---- Web dashboard ----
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

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

const channelsOf = (guild, type) => guild.channels.cache
  .filter(c => c.type === type)
  .sort((a, b) => a.rawPosition - b.rawPosition)
  .map(c => ({ id: c.id, name: c.name }));

const status = () => ({
  online: client.isReady(),
  ping: client.ws?.ping >= 0 ? Math.round(client.ws.ping) : null,
  uptime: Math.floor(process.uptime() / 60),
  timezone: TIMEZONE,
  botStatus: config.status || '',
  presence: config.presence || 'online',
  logs,
  inbox: config.inbox || [],
  guilds: client.guilds.cache.map(g => {
    const s = config.guilds[g.id] || {};
    return {
      id: g.id,
      name: g.name,
      saved: s.channel || null,
      since: since.get(g.id) || null,
      drops: drops.get(g.id) || 0,
      current: (getVoiceConnection(g.id) && g.members.me?.voice.channelId) || null,
      voice: channelsOf(g, ChannelType.GuildVoice),
      text: channelsOf(g, ChannelType.GuildText),
      emojis: (g.emojis?.cache.map(e => ({ key: `${e.name}:${e.id}`, label: `:${e.name}:`, url: e.imageURL({ size: 32 }) })) || []).slice(0, 30),
      members: getVoiceConnection(g.id)
        ? [...(g.members.me?.voice.channel?.members.values() || [])]
          .filter(m => m.id !== client.user.id).map(m => m.displayName)
        : [],
      stickers: (g.stickers?.cache.map(x => ({ id: x.id, name: x.name, url: x.url, image: x.format !== 3 })) || []),
      autoreacts: (s.autoreacts || []).map(r => ({ ...r, channel: g.channels.cache.get(r.channelId)?.name || '' })),
      presets: s.presets || [],
      queue: (s.queue || []).map(m => ({ ...m, channel: g.channels.cache.get(m.channelId)?.name || 'deleted' })),
      history: history.get(g.id) || [],
      settings: {
        alerts: s.alerts || '',
        inbox: s.inbox || '',
        reminder: s.reminder || '',
        reminderText: s.reminderText || REMINDER,
        every: s.every || 1,
        joinAt: s.joinAt || '',
        leaveAt: s.leaveAt || '',
      },
    };
  }),
});

// Block an address for a minute after 10 wrong passwords
const failures = new Map();
function lockedOut(ip) {
  const f = failures.get(ip);
  if (f && Date.now() - f.start > 60_000) failures.delete(ip);
  return failures.get(ip)?.count >= 10;
}

async function handle(req, res) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
  if (lockedOut(ip)) return send(res, 429, { error: 'Too many wrong passwords, wait a minute' });
  if (!authorized(req)) {
    if (req.headers.authorization) {
      const f = failures.get(ip) || { start: Date.now(), count: 0 };
      f.count++;
      failures.set(ip, f);
    }
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="AFK bot"' });
    return res.end('Password required');
  }
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    return send(res, 200, fs.readFileSync(path.join(__dirname, 'index.html')), 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && url.pathname === '/api/status') return send(res, 200, status());
  if (req.method === 'GET' && url.pathname === '/api/messages') {
    const guild = client.guilds.cache.get(url.searchParams.get('guildId'));
    const channel = chatChannel(guild, url.searchParams.get('channelId'));
    if (!channel) return send(res, 400, { error: 'I need View Channel and Read Message History there' });
    return send(res, 200, { messages: await readChat(channel) });
  }

  // Requiring JSON blocks forms on other websites from controlling the bot
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') {
    return send(res, 404, { error: 'Not found' });
  }
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20_000) return send(res, 413, { error: 'Too large' });
  }
  const body = JSON.parse(raw);
  if (req.url === '/api/botstatus') {
    if (typeof body.text !== 'string') return send(res, 400, { error: 'Missing text' });
    setStatusText(body.text, body.presence);
    return send(res, 200, status());
  }
  const guild = client.guilds.cache.get(body.guildId);
  if (!guild) return send(res, 400, { error: 'Unknown server' });
  const channel = guild.channels.cache.get(body.channelId);
  let error = null;

  if (req.url.startsWith('/api/chat/')) {
    error = await chatAction(guild, req.url.slice('/api/chat/'.length), body);
  } else if (req.url === '/api/join') {
    if (channel?.type !== ChannelType.GuildVoice) error = 'Unknown voice channel';
    else if (!(await join(guild, channel))) error = 'Bot needs View Channel and Connect permission there';
  } else if (req.url === '/api/leave') {
    leave(guild.id);
  } else if (req.url === '/api/rejoin') {
    error = await rejoin(guild);
  } else if (req.url === '/api/settings') {
    error = update(guild, body.changes || {});
  } else if (req.url === '/api/remindnow') {
    const s = settings(guild.id);
    if (!s.reminder) error = 'Save a reminder channel first';
    else if (!(await post(guild, s.reminder, reminderMessage(s)))) error = 'Could not send, check the logs';
  } else if (req.url === '/api/say') {
    const text = String(body.text || '').trim().slice(0, 2000);
    if (!text) error = 'Type a message first';
    else if (!(await say(guild, body.channelId, text))) error = 'Cannot send messages there';
  } else if (req.url === '/api/later') {
    const s = settings(guild.id);
    const text = String(body.text || '').trim().slice(0, 2000);
    const minutes = Number(body.minutes);
    if (!text) error = 'Type a message first';
    else if (!canSend(guild, channel)) error = 'Cannot send messages there';
    else if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10_080) error = 'Use 1 to 10080 minutes';
    else if ((s.queue || []).length >= 10) error = 'Only 10 messages can wait at once';
    else {
      (s.queue ||= []).push({ id: crypto.randomUUID(), channelId: channel.id, text, at: Date.now() + minutes * 60_000 });
      save();
    }
  } else if (req.url === '/api/cancel') {
    const s = settings(guild.id);
    s.queue = (s.queue || []).filter(m => m.id !== body.id);
    save();
  } else if (req.url === '/api/autoreact') {
    if (body.remove) {
      const g = settings(guild.id);
      g.autoreacts = (g.autoreacts || []).filter(r => r.id !== body.remove);
      save();
    } else if (body.clear) {
      settings(guild.id).autoreacts = [];
      save();
    } else if (!String(body.emoji || '').trim()) error = 'Type an emoji first';
    else error = addReact(guild.id, body.emoji, body.word, body.channelId);
  } else if (req.url === '/api/preset') {
    const s = settings(guild.id);
    const text = String(body.text || '').trim().slice(0, 2000);
    s.presets ||= [];
    if (!text) error = 'Type a message first';
    else if (body.remove) s.presets = s.presets.filter(p => p !== text);
    else if (s.presets.length >= 10) error = 'Only 10 saved messages';
    else if (!s.presets.includes(text)) s.presets.push(text);
    if (!error) save();
  } else {
    return send(res, 404, { error: 'Not found' });
  }
  if (error) return send(res, 400, { error });
  send(res, 200, status());
}

const PORT = Number(process.env.PORT) || 3000;
http.createServer((req, res) => handle(req, res).catch(err => {
  console.error(err);
  if (!res.headersSent) send(res, 500, { error: 'Something went wrong' });
})).listen(PORT, '0.0.0.0', () => {
  console.log(`Dashboard running on http://0.0.0.0:${PORT}${PASSWORD ? '' : ' (DASHBOARD_PASSWORD not set; auth disabled)'}`);
});

process.on('unhandledRejection', console.error);
if (process.env.DISCORD_TOKEN) {
  client.login(process.env.DISCORD_TOKEN).catch(err => {
    log(`Login failed: ${err.message}. Check the token and turn on Message Content Intent.`);
  });
} else {
  log('Discord bot offline: set DISCORD_TOKEN to connect.');
}
