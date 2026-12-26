require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const {
  Client, GatewayIntentBits, Events, ChannelType, MessageFlags,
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

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

const commands = [
  new SlashCommandBuilder()
    .setName('join')
    .setDescription('Set the AFK voice channel and join it')
    .addChannelOption(o => o.setName('channel').setDescription('Voice channel')
      .addChannelTypes(ChannelType.GuildVoice).setRequired(true))
    .setDefaultMemberPermissions(process.env.OWNER_ID ? null : 0n),
  new SlashCommandBuilder()
    .setName('leave')
    .setDescription('Leave voice and stop rejoining')
    .setDefaultMemberPermissions(process.env.OWNER_ID ? null : 0n),
].map(c => c.toJSON());

const busy = new Set();

// Joins the saved channel if the bot is not already there
async function ensure(guild) {
  const channelId = config[guild.id];
  if (!channelId || busy.has(guild.id)) return;

  let connection = getVoiceConnection(guild.id);
  if (connection?.state.status === VoiceConnectionStatus.Ready &&
      guild.members.me?.voice.channelId === channelId) return;

  busy.add(guild.id);
  try {
    connection?.destroy();
    connection = joinVoiceChannel({
      channelId,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfMute: true,
      selfDeaf: true,
    });
    connection.on('error', err => console.error('Voice error:', err.message));
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    console.log(`Connected in ${guild.name}`);
  } catch (err) {
    console.error(`Could not join in ${guild.name}:`, err.message);
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
      connection.destroy();
    }
  } finally {
    busy.delete(guild.id);
    if (config[guild.id] !== channelId) {
      if (config[guild.id]) await ensure(guild);
      else getVoiceConnection(guild.id)?.destroy();
    }
  }
}

async function join(guild, channel) {
  const perms = channel.permissionsFor(guild.members.me);
  if (!perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) return false;
  config[guild.id] = channel.id;
  save();
  await ensure(guild);
  return true;
}

function leave(guildId) {
  delete config[guildId];
  save();
  getVoiceConnection(guildId)?.destroy();
}

client.once(Events.ClientReady, async () => {
  console.log(`Logged in as ${client.user.tag}`);
  for (const guild of client.guilds.cache.values()) {
    await guild.commands.set(commands).catch(console.error);
    await ensure(guild);
  }
  // Rejoin after disconnects, moves, or restarts
  setInterval(() => client.guilds.cache.forEach(g => ensure(g)), 30_000);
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

  if (i.commandName === 'join') {
    const channel = i.options.getChannel('channel', true);
    if (!(await join(i.guild, channel))) {
      return i.editReply(`I need View Channel and Connect permission for ${channel}.`);
    }
    return i.editReply(`AFK channel set to ${channel}.`);
  }

  if (i.commandName === 'leave') {
    leave(i.guildId);
    return i.editReply('Left the voice channel.');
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
  guilds: client.guilds.cache.map(g => ({
    id: g.id,
    name: g.name,
    saved: config[g.id] || null,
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
    if (raw.length > 1000) return send(res, 413, { error: 'Too large' });
  }
  const { guildId, channelId } = JSON.parse(raw);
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
