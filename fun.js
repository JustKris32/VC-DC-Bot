// Commands that anyone can use
const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');

const pick = list => list[Math.floor(Math.random() * list.length)];
const COLORS = [0x5865f2, 0x57f287, 0xfee75c, 0xeb459e, 0xed4245];
const card = title => new EmbedBuilder().setTitle(title).setColor(pick(COLORS));

async function getJson(url) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'afk-discord-bot' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

const cmd = (name, description) => new SlashCommandBuilder().setName(name).setDescription(description);
const text = (name, description, required = true) => o =>
  o.setName(name).setDescription(description).setRequired(required).setMaxLength(200);

const commands = [
  cmd('help', 'List what the bot can do'),
  cmd('cat', 'Random cat picture or GIF'),
  cmd('catboy', 'Random anime catboy picture'),
  cmd('dog', 'Random dog picture'),
  cmd('fox', 'Random fox picture'),
  cmd('meme', 'Random meme'),
  cmd('joke', 'Random dad joke'),
  cmd('8ball', 'Ask the magic 8 ball').addStringOption(text('question', 'Your question')),
  cmd('coinflip', 'Flip a coin'),
  cmd('dice', 'Roll a die').addIntegerOption(o => o.setName('sides').setDescription('Default 6').setMinValue(2).setMaxValue(1000)),
  cmd('rps', 'Rock, paper, scissors').addStringOption(o => o.setName('move').setDescription('Your move').setRequired(true)
    .addChoices({ name: 'rock', value: 'rock' }, { name: 'paper', value: 'paper' }, { name: 'scissors', value: 'scissors' })),
  cmd('choose', 'Let the bot decide').addStringOption(text('options', 'Separate with commas')),
  cmd('poll', 'Start a 24-hour poll').addStringOption(text('question', 'Question'))
    .addStringOption(text('options', '2 to 10 choices, separated by commas')),
  cmd('avatar', 'Show an avatar').addUserOption(o => o.setName('user').setDescription('Whose')),
  cmd('userinfo', 'Info about a user').addUserOption(o => o.setName('user').setDescription('Who')),
  cmd('serverinfo', 'Info about this server'),
  cmd('afk', 'Mark yourself as away').addStringOption(text('reason', 'Why', false)),
  cmd('remindme', 'Get a reminder here')
    .addIntegerOption(o => o.setName('minutes').setDescription('From now').setRequired(true).setMinValue(1).setMaxValue(10080))
    .addStringOption(text('about', 'What to remind you of')),
  cmd('ping', 'Check the bot speed'),
];

// Shown while each command is "working"
const LOADING = {
  help: '📖 Flipping through my manual...',
  cat: '🐱 Looking for a cat picture...',
  catboy: '😺 Looking for a catboy picture...',
  dog: '🐶 Fetching a dog picture...',
  fox: '🦊 Sneaking up on a fox...',
  meme: '😂 Digging for a fresh meme...',
  joke: '🤓 Thinking of a good one...',
  '8ball': '🎱 Shaking the magic 8 ball...',
  coinflip: '🪙 Flipping the coin...',
  dice: '🎲 Rolling the die...',
  rps: '✊ Rock... paper... scissors...',
  choose: '🤔 Hmm, let me decide...',
  poll: '📊 Setting up your poll...',
  avatar: '🖼️ Grabbing that avatar...',
  userinfo: '🔍 Looking up that user...',
  serverinfo: '🏠 Checking out the server...',
  afk: '💤 Tucking you in...',
  remindme: '⏰ Winding up the alarm clock...',
  ping: '🏓 Ping...',
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
const DELAY = 1500;

const names = new Set(commands.map(c => c.name));
const cooldown = new Map();
const split = value => value.split(',').map(t => t.trim()).filter(Boolean);

const pictures = {
  cat: async () => {
    const gif = Math.random() < 0.5 ? '&mime_types=gif' : '';
    try {
      return (await getJson(`https://api.thecatapi.com/v1/images/search?limit=1${gif}`))[0].url;
    } catch {
      return `https://cataas.com/cat?random=${Date.now()}`; // backup source
    }
  },
  catboy: async () => {
    const data = await getJson('https://api.nekosia.cat/api/v1/images/catboy');
    if (data.rating && data.rating !== 'safe') throw new Error('Skipped an image not rated safe');
    return data.image.original.url;
  },
  dog: async () => (await getJson('https://dog.ceo/api/breeds/image/random')).message,
  fox: async () => (await getJson('https://randomfox.ca/floof/')).image,
};

async function handle(i, { config, save }) {
  const name = i.commandName;
  const nope = content => i.reply({ content, flags: MessageFlags.Ephemeral });
  const quiet = { parse: [] };
  const finish = async payload => {
    await i.reply(LOADING[name]);
    await sleep(DELAY);
    return i.editReply(payload);
  };
  const say = content => finish({ content, allowedMentions: quiet });
  const show = embed => finish({ content: '', embeds: [embed] });

  if (Date.now() - (cooldown.get(i.user.id) || 0) < 3000) return nope('Slow down a little.');
  cooldown.set(i.user.id, Date.now());

  if (pictures[name] || name === 'meme' || name === 'joke') {
    await i.reply(LOADING[name]);
    const started = Date.now();
    const done = async payload => {
      await sleep(DELAY - (Date.now() - started));
      return i.editReply(payload);
    };
    try {
      if (name === 'joke') return await done((await getJson('https://icanhazdadjoke.com/')).joke);
      if (name === 'meme') {
        // Try a few times to get a safe one
        for (let n = 0; n < 4; n++) {
          const m = await getJson('https://meme-api.com/gimme/wholesomememes');
          if (!m.nsfw && !m.spoiler) {
            return await done({ content: '', embeds: [card(m.title.slice(0, 256)).setURL(m.postLink).setImage(m.url)] });
          }
        }
        return await done('No safe meme found, try again.');
      }
      const title = { cat: '🐱 Meow!', catboy: '😺 Catboy found!', dog: '🐶 Woof!', fox: '🦊 Fox!' }[name];
      return await done({ content: '', embeds: [card(title).setImage(await pictures[name]())] });
    } catch (err) {
      console.error(err.message);
      return done('That website is not answering, try again soon.');
    }
  }

  if (name === 'help') {
    return show(card('What I can do').setDescription(commands.map(c => `**/${c.name}** ${c.description}`).join('\n')));
  }
  if (name === '8ball') {
    const answers = ['Yes', 'No', 'Definitely', 'Ask again later', 'Not a chance', 'Looks good', 'Doubtful'];
    return show(card('🎱 Magic 8 Ball').addFields(
      { name: 'Question', value: i.options.getString('question') },
      { name: 'Answer', value: pick(answers) }));
  }
  if (name === 'coinflip') return say(`🪙 ${pick(['Heads', 'Tails'])}!`);
  if (name === 'dice') {
    const sides = i.options.getInteger('sides') || 6;
    return say(`🎲 You rolled **${1 + Math.floor(Math.random() * sides)}** (1-${sides})`);
  }
  if (name === 'rps') {
    const moves = ['rock', 'paper', 'scissors'];
    const you = i.options.getString('move');
    const me = pick(moves);
    const diff = (moves.indexOf(you) - moves.indexOf(me) + 3) % 3;
    return say(`You: **${you}**, me: **${me}**. ${['Draw!', 'You win!', 'I win!'][diff]}`);
  }
  if (name === 'choose') {
    const options = split(i.options.getString('options'));
    return options.length < 2 ? nope('Give at least two choices.') : say(`🤔 I choose **${pick(options)}**`);
  }
  if (name === 'poll') {
    const options = split(i.options.getString('options'));
    if (options.length < 2 || options.length > 10) return nope('Give 2 to 10 choices.');
    // A poll cannot be edited into a message, so send it and remove the loading text
    await i.reply(LOADING.poll);
    await sleep(DELAY);
    await i.followUp({ poll: {
      question: { text: i.options.getString('question') },
      answers: options.map(o => ({ text: o.slice(0, 55) })),
      duration: 24,
      allowMultiselect: false,
    } });
    return i.deleteReply();
  }
  const user = i.options.getUser?.('user') || i.user;
  if (name === 'avatar') return show(card(user.displayName).setImage(user.displayAvatarURL({ size: 512 })));
  if (name === 'userinfo') {
    return show(card(user.displayName).setThumbnail(user.displayAvatarURL()).addFields(
      { name: 'Username', value: user.username },
      { name: 'Account created', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:D>` }));
  }
  if (name === 'serverinfo') {
    return show(card(i.guild.name).setThumbnail(i.guild.iconURL()).addFields(
      { name: 'Members', value: String(i.guild.memberCount) },
      { name: 'Created', value: `<t:${Math.floor(i.guild.createdTimestamp / 1000)}:D>` }));
  }
  if (name === 'afk') {
    (config.away ||= {})[`${i.guildId}:${i.user.id}`] = i.options.getString('reason') || 'AFK';
    save();
    return say(`💤 ${i.user.displayName} is now AFK.`);
  }
  if (name === 'remindme') {
    config.reminders ||= [];
    if (config.reminders.filter(r => r.userId === i.user.id).length >= 5) return nope('You already have 5 waiting.');
    const minutes = i.options.getInteger('minutes');
    config.reminders.push({ guildId: i.guildId, channelId: i.channelId, userId: i.user.id,
      text: i.options.getString('about'), at: Date.now() + minutes * 60_000 });
    save();
    return say(`⏰ I will remind you in ${minutes} minute(s).`);
  }
  if (name === 'ping') return say(`🏓 Pong! ${Math.round(i.client.ws.ping)} ms`);
}

module.exports = { commands, names, handle };
