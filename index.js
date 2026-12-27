require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const {
  Client, GatewayIntentBits, Events, ChannelType, MessageFlags, ActivityType,
  PermissionFlagsBits, SlashCommandBuilder,
} = require('discord.js');
const {
  joinVoiceChannel, getVoiceConnection, entersState, VoiceConnectionStatus,
} = require('@discordjs/voice');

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
    activities: config.status
      ? [{ type: ActivityType.Custom, name: 'custom', state: config.status }]
      : [],
  });
}

function setStatusText(text) {
  config.status = text.trim().slice(0, 128);
  save();
  setPresence();
}

async function post(guild, channelId, content) {
  if (!channelId) return;
  try {
    const channel = await guild.channels.fetch(channelId);
    await channel.send({ content, allowedMentions: { parse: [] } });
  } catch (err) {
    log(`Could not send a message in ${guild.name}: ${err.message}`);
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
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
  command('reminder', 'Set the channel for the hourly reminder')
    .addChannelOption(textChannel)
    .addStringOption(o => o.setName('message').setDescription('Replace the reminder text').setMaxLength(2000)),
  command('schedule', 'Daily join and leave times, leave both empty to clear')
    .addStringOption(o => o.setName('join').setDescription('24-hour time, like 08:00'))
    .addStringOption(o => o.setName('leave').setDescription('24-hour time, like 23:30')),
].map(c => c.toJSON());

const busy = new Set();

const since = new Map(); // server ID -> when the current connection started
const dropped = new Map(); // server ID -> when it was lost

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

  const hour = Math.floor(Date.now() / 3_600_000);
  if (s.reminder && s.lastHour !== hour) {
    s.lastHour = hour;
    save();
    await post(guild, s.reminder, s.reminderText || REMINDER);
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

  // Only the owner: OWNER_ID if set, otherwise the server owner
  const ownerId = process.env.OWNER_ID || i.guild.ownerId;
  if (i.user.id !== ownerId) {
    return i.reply({ content: 'Only the owner can use this bot.', flags: MessageFlags.Ephemeral });
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const s = settings(i.guildId);
  const name = i.commandName;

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
    if (channel && !channel.permissionsFor(i.guild.members.me)
      .has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
      return i.editReply(`I need View Channel and Send Messages permission for ${channel}.`);
    }
    s[name] = channel?.id || null;
    if (name === 'reminder') {
      s.lastHour = Math.floor(Date.now() / 3_600_000); // first one at the next hour
      s.reminderText = i.options.getString('message') || s.reminderText;
    }
    save();
    return i.editReply(channel ? `Set to ${channel}.` : 'Turned off.');
  }

  if (name === 'schedule') {
    const joinAt = i.options.getString('join');
    const leaveAt = i.options.getString('leave');
    const valid = t => !t || /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    if (!valid(joinAt) || !valid(leaveAt)) return i.editReply('Use 24-hour HH:MM, like 08:00.');
    if (joinAt && joinAt === leaveAt) return i.editReply('Join and leave times must differ.');
    s.joinAt = joinAt;
    s.leaveAt = leaveAt;
    save();
    return i.editReply(joinAt || leaveAt
      ? `Schedule saved (${TIMEZONE}). Use /join once to pick the channel.`
      : 'Schedule cleared.');
  }
});

// ---- Web dashboard ----
const PASSWORD = process.env.DASHBOARD_PASSWORD;
const hash = s => crypto.createHash('sha256').update(s).digest();

function authorized(req) {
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

const status = () => ({
  online: client.isReady(),
  botStatus: config.status || '',
  logs,
  guilds: client.guilds.cache.map(g => ({
    id: g.id,
    name: g.name,
    saved: config.guilds[g.id]?.channel || null,
    since: since.get(g.id) || null,
    current: (getVoiceConnection(g.id) && g.members.me?.voice.channelId) || null,
    channels: g.channels.cache
      .filter(c => c.type === ChannelType.GuildVoice)
      .sort((a, b) => a.rawPosition - b.rawPosition)
      .map(c => ({ id: c.id, name: c.name })),
  })),
});

async function handle(req, res) {
  if (!authorized(req)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="AFK bot"' });
    return res.end('Password required');
  }
  if (req.method === 'GET' && req.url === '/') {
    return send(res, 200, fs.readFileSync(path.join(__dirname, 'index.html')), 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && req.url === '/api/status') return send(res, 200, status());

  // Requiring JSON blocks forms on other websites from controlling the bot
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') {
    return send(res, 404, { error: 'Not found' });
  }
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 2000) return send(res, 413, { error: 'Too large' });
  }
  const { guildId, channelId, text } = JSON.parse(raw);
  if (req.url === '/api/botstatus') {
    if (typeof text !== 'string') return send(res, 400, { error: 'Missing text' });
    setStatusText(text);
    return send(res, 200, status());
  }
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return send(res, 400, { error: 'Unknown server' });

  if (req.url === '/api/join') {
    const channel = guild.channels.cache.get(channelId);
    if (channel?.type !== ChannelType.GuildVoice) return send(res, 400, { error: 'Unknown voice channel' });
    if (!(await join(guild, channel))) {
      return send(res, 400, { error: 'Bot needs View Channel and Connect permission there' });
    }
  } else if (req.url === '/api/leave') {
    leave(guild.id);
  } else {
    return send(res, 404, { error: 'Not found' });
  }
  send(res, 200, status());
}

if (PASSWORD) {
  http.createServer((req, res) => handle(req, res).catch(err => {
    console.error(err);
    send(res, 500, { error: 'Something went wrong' });
  })).listen(process.env.PORT || 3000, () => console.log('Dashboard running'));
} else {
  console.log('Dashboard off: set DASHBOARD_PASSWORD to turn it on');
}

process.on('unhandledRejection', console.error);
client.login(process.env.DISCORD_TOKEN);
