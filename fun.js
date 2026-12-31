// Fun, comedy, game, social, text, animal, info, and utility commands.
// Powers both Discord slash commands and the web dashboard Command Center.
const crypto = require('crypto');
const {
  SlashCommandBuilder, ContextMenuCommandBuilder, ApplicationCommandType,
  AttachmentBuilder, EmbedBuilder, MessageFlags,
} = require('discord.js');

const pick = list => list[Math.floor(Math.random() * list.length)];
const COLORS = [0x5865f2, 0x22c55e, 0xf59e0b, 0xec4899, 0xef4444, 0x06b6d4];
const colorHex = num => '#' + num.toString(16).padStart(6, '0');
const pickColor = () => pick(COLORS);
const splitList = value => String(value || '').split(',').map(t => t.trim()).filter(Boolean);
const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));

async function getJson(url, timeoutMs = 8000) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'afk-discord-bot/2.0' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

// Keep a rolling memory so consecutive /joke calls avoid repeating punchlines
const recentJokes = [];
function rememberJoke(text) {
  const key = text.slice(0, 80);
  if (recentJokes.includes(key)) return false;
  recentJokes.push(key);
  if (recentJokes.length > 40) recentJokes.shift();
  return true;
}

// Curated bank of genuinely funny jokes across multiple styles (no stale groaners!)
const JOKES = {
  twopart: [
    ['My therapist says I have a preoccupation with vengeance.', 'We\'ll see about that.'],
    ['I told my boss three companies were after me and I needed a raise.', 'He asked which companies. I said gas, electric, and water.'],
    ['My wife told me to stop impersonating a flamingo.', 'I had to put my foot down.'],
    ['I bought the world\'s worst thesaurus yesterday.', 'Not only is it terrible, it\'s also terrible.'],
    ['I asked the librarian if the library had books on paranoia.', 'She whispered, "They\'re right behind you."'],
    ['A man walks into a zoo. The only animal in the entire zoo is a dog.', 'It was a shih tzu.'],
    ['My grief counselor died the other day.', 'He was so good at his job, I don\'t even care.'],
    ['I told my suitcase there would be no vacation this year.', 'Now I\'m dealing with emotional baggage.'],
    ['The guy who invented predictive text passed away.', 'His funfair is hello on Sundial.'],
    ['Why do cows wear bells?', 'Because their horns don\'t work.'],
    ['My friend said he didn\'t understand cloning.', 'I told him, "That makes two of us."'],
    ['I threw a boomerang a few years ago.', 'Now I live in constant fear.'],
    ['I accidentally swallowed a bunch of Scrabble tiles.', 'My next trip to the bathroom could spell disaster.'],
    ['What\'s the difference between a well-dressed man on a unicycle and a poorly dressed man on a bicycle?', 'Attire.'],
    ['I used to be addicted to the hokey pokey.', 'Then I turned myself around.'],
    ['My dad told me a joke about boxing.', 'I guess I missed the punch line.'],
  ],
  programming: [
    ['Why do programmers prefer dark mode?', 'Because light attracts bugs.'],
    ['A QA engineer walks into a bar. Orders 1 beer. Orders 0 beers. Orders 999999999 beers. Orders a lizard. Orders -1 beers.', 'The bar passes all tests. Then a real customer walks in and asks where the bathroom is. The bar bursts into flames.'],
    ['There are only 10 kinds of people in the world.', 'Those who understand binary and those who don\'t.'],
    ['"Knock, knock." "Who\'s there?" ... (very long pause) ...', 'Java.'],
    ['How many programmers does it take to change a light bulb?', 'None. That\'s a hardware problem.'],
    ['My code doesn\'t work and I have no idea why.', 'My code works and I have no idea why.'],
    ['A SQL query walks into a bar, sees two tables, and asks:', '"Mind if I join you?"'],
    ['Why did the developer go broke?', 'Because he used up all his cache.'],
    ['I changed my password to "incorrect".', 'So whenever I forget it, the computer literally reminds me: "Your password is incorrect."'],
    ['Debugging is like being the detective in a crime movie...', 'where you are also the murderer.'],
    ['What\'s a programmer\'s favorite hangout place?', 'Foo Bar.'],
    ['Why do Java developers wear glasses?', 'Because they can\'t C#.'],
    ['Real programmers count from 0.', 'Everyone else starts their weekend on Saturday instead of Friday night.'],
    ['I wrote a recursive joke once.', 'To understand it, first you have to understand a recursive joke.'],
  ],
  oneliner: [
    'I told my friend he was drawing his eyebrows too high. He looked surprised.',
    'Parallel lines have so much in common. It\'s a shame they\'ll never meet.',
    'My bed is a magical place where I suddenly remember everything I was supposed to do.',
    'I\'m not lazy, I\'m just on energy-saving mode until further notice.',
    'I started a band called 999 Megabytes. We still haven\'t gotten a gig.',
    'I wanted to marry my ex, wait no — I meant I wanted to avoid them at the grocery store like a ninja.',
    'If you think nobody cares if you\'re alive, try missing a couple of payments.',
    'Common sense is like deodorant: the people who need it most never use it.',
    'I put my phone in airplane mode, but it didn\'t fly. Worst vacation ever.',
    'Nothing ruins a Friday faster than realizing it\'s Tuesday.',
    'I have a lot of growing up to do. I realized that the other day inside my fort.',
    'My wallet is like an onion — opening it makes me cry.',
    'I don\'t need anger management. I just need people to stop irritating me.',
    'Adulting is just Googling how to do things while whispering "I\'m fine."',
    'I tried to catch fog yesterday. Mist.',
  ],
  pun: [
    ['What do you call a fake noodle?', 'An impasta.'],
    ['Did you hear about the restaurant on the moon?', 'Great food, no atmosphere.'],
    ['I\'m reading a book on anti-gravity.', 'I just can\'t put it down.'],
    ['What do you call cheese that isn\'t yours?', 'Nacho cheese.'],
    ['Why did the scarecrow win an award?', 'Because he was outstanding in his field.'],
    ['What did the ocean say to the beach?', 'Nothing, it just waved.'],
    ['Why can\'t a nose be 12 inches long?', 'Because then it would be a foot.'],
    ['I stayed up all night wondering where the sun went.', 'Then it dawned on me.'],
    ['What do you call a bear with no teeth?', 'A gummy bear.'],
    ['I used to hate facial hair...', 'but then it grew on me.'],
    ['What do you call a sleeping dinosaur?', 'A dino-snore.'],
    ['Why don\'t skeletons fight each other?', 'They don\'t have the guts.'],
  ],
  dad: [
    ['I\'m afraid for the calendar.', 'Its days are numbered.'],
    ['Singing in the shower is fun until you get soap in your mouth.', 'Then it\'s a soap opera.'],
    ['What do a tick and the Eiffel Tower have in common?', 'They\'re both Paris sites.'],
    ['How does a penguin build its house?', 'Igloos it together.'],
    ['What did the janitor say when he jumped out of the closet?', 'Supplies!'],
    ['I only know 25 letters of the alphabet.', 'I don\'t know y.'],
    ['Why did the bicycle fall over?', 'Because it was two-tired.'],
  ],
};

function formatJokeEntry(entry) {
  if (Array.isArray(entry)) return `${entry[0]}\n\n**${entry[1]}**`;
  return entry;
}

async function fetchLiveJoke(style) {
  const categoryMap = {
    programming: 'Programming',
    pun: 'Pun',
    twopart: 'Miscellaneous,Programming,Pun',
    oneliner: 'Miscellaneous,Pun,Programming',
    any: 'Miscellaneous,Programming,Pun,Spooky',
  };

  if (style === 'dad') {
    const d = await getJson('https://icanhazdadjoke.com/', 5000);
    if (d?.joke) return { text: d.joke, source: 'Dad Joke API' };
  }

  // Primary live source: JokeAPI v2 (two-part & punchy single jokes, filtered safe for Discord)
  if (style !== 'dad') {
    const cats = categoryMap[style] || categoryMap.any;
    const typeParam = style === 'twopart' ? '&type=twopart' : style === 'oneliner' ? '&type=single' : '';
    try {
      const data = await getJson(
        `https://v2.jokeapi.dev/joke/${cats}?blacklistFlags=nsfw,religious,political,racist,sexist,explicit${typeParam}`,
        5000
      );
      if (data && !data.error) {
        if (data.type === 'twopart' && data.setup && data.delivery) {
          return { text: `${data.setup}\n\n**${data.delivery}**`, source: `JokeAPI · ${data.category}` };
        }
        if (data.type === 'single' && data.joke) {
          return { text: data.joke, source: `JokeAPI · ${data.category}` };
        }
      }
    } catch {}
  }

  // Secondary live source: Official Joke API
  if (style === 'any' || style === 'twopart' || style === 'programming') {
    try {
      const url = style === 'programming'
        ? 'https://official-joke-api.appspot.com/jokes/programming/random'
        : 'https://official-joke-api.appspot.com/random_joke';
      const raw = await getJson(url, 4500);
      const j = Array.isArray(raw) ? raw[0] : raw;
      if (j?.setup && j?.punchline) {
        return { text: `${j.setup}\n\n**${j.punchline}**`, source: 'Official Joke API' };
      }
    } catch {}
  }
  return null;
}

async function getSmartJoke(style = 'any') {
  const safeStyle = ['any', 'twopart', 'programming', 'oneliner', 'pun', 'dad'].includes(style) ? style : 'any';
  const pool = safeStyle === 'any'
    ? [...JOKES.twopart, ...JOKES.programming, ...JOKES.oneliner, ...JOKES.pun]
    : (JOKES[safeStyle] || JOKES.twopart);

  // Mix live API jokes (~60% chance) with our high-hit-rate curated bank (~40%)
  if (Math.random() < 0.65) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const live = await fetchLiveJoke(safeStyle);
      if (live && rememberJoke(live.text)) return live;
    }
  }

  // Pick a fresh joke from curated pool
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  for (const item of shuffled) {
    const formatted = formatJokeEntry(item);
    if (rememberJoke(formatted)) {
      return { text: formatted, source: safeStyle === 'any' ? 'Curated Collection' : `Curated · ${safeStyle}` };
    }
  }
  return { text: formatJokeEntry(pick(pool)), source: 'Curated Collection' };
}

const ROASTS = [
  '{t} is the human equivalent of a "Skip Ad" button that takes 15 seconds to appear.',
  'I\'d agree with {t}, but then we\'d both be wrong.',
  '{t} brings everyone so much joy... when they leave the voice channel.',
  'Somewhere out there is a tree working tirelessly to replace the oxygen {t} just wasted.',
  '{t}\'s Wi-Fi connection has more stability than their sleep schedule.',
  '{t} is proof that even autocorrect gives up sometimes.',
  'If {t} were a spice, they\'d be flour.',
  '{t} typed that with so much confidence for someone who Googles how to spell "restaurant".',
  '{t} is like a cloud — when they disappear, it\'s a beautiful day.',
  '{t}\'s brain has too many tabs open and one of them is playing music nobody can find.',
  'I\'d roast {t} harder, but my mom told me not to burn trash.',
  '{t} has the exact energy of someone who says "you too" when the waiter says enjoy your meal.',
  '{t}\'s K/D ratio in life is currently loading...',
  '{t} is the reason shampoo bottles have instructions.',
];

const COMPLIMENTS = [
  '{t}, you\'re the kind of person people actually want in the group chat.',
  '{t} has the rare superpower of making a boring call instantly funnier.',
  'If vibes were currency, {t} would be paying off everyone\'s student loans.',
  '{t}, your playlist taste is suspiciously good.',
  'Even the server lag slows down out of respect for {t}.',
  '{t} is 100% the main character energy this server needed today.',
  '{t}, you always know how to carry a conversation (and occasionally the team).',
  '10/10 would share the last slice of pizza with {t}.',
  '{t} is the human version of finding a forgotten fry at the bottom of the bag.',
  'Honestly, {t} makes being online way better.',
];

const PICKUPS = [
  'Are you a Discord notification? Because my heart jumps every time you show up.',
  'Are you a Wi-Fi signal? Because I\'m definitely feeling a strong connection.',
  'If you were a vegetable, you\'d be a cute-cumber. (I apologize in advance.)',
  'Do you have a map? Because I just got lost trying to figure out how you\'re still single.',
  'Are you on cooldown? Because I keep waiting for my chance to talk to you.',
  'Is your name Google? Because you\'ve got everything I\'ve been searching for.',
  'If being handsome/gorgeous were a crime, you\'d be serving life with no parole.',
  'Do you believe in love at first ping, or should I mention you again?',
  'I\'m not a photographer, but I can definitely picture us queuing up together.',
  'Are you keyboard shortcuts? Because Ctrl+U would be my favorite combo.',
];

const WOULD_YOU_RATHER = [
  ['Have lag in every game forever', 'Have your mic stay muted during every funny moment'],
  ['Fight 1 horse-sized duck', 'Fight 100 duck-sized horses'],
  ['Never eat garlic bread again', 'Never drink iced coffee again'],
  ['Accidentally send every draft message right now', 'Read your entire search history out loud'],
  ['Only be able to whisper in voice chat', 'Only be able to shout in voice chat'],
  ['Give up your phone for a month', 'Give up music for a year'],
  ['Always know when someone is lying', 'Always get away with every lie'],
  ['Live without AC in summer', 'Live without blankets in winter'],
  ['Time travel to the past', 'Time travel 500 years into the future'],
  ['Have unlimited money but no friends', 'Have the best friends ever and stay middle class'],
  ['Eat pineapple on every pizza forever', 'Never eat pizza again'],
  ['Always arrive 2 hours early', 'Always arrive 20 minutes late'],
];

const TRUTHS = [
  'What is the most embarrassing song on your playlist right now?',
  'Who in this server would survive longest in a zombie apocalypse, and who goes first?',
  'What\'s the pettiest reason you\'ve ever ignored a message?',
  'Have you ever pretended your internet crashed just to leave a call?',
  'What is the weirdest dream you\'ve ever had that you still remember?',
  'What\'s an unpopular opinion you will defend with your whole soul?',
  'What was the last thing you searched on Google?',
  'What\'s the funniest lie you told as a kid that actually worked?',
  'If you had to delete every app except three, which three stay?',
  'Who was your most questionable fictional crush?',
];

const DARES = [
  'Send the 5th photo in your camera roll (keep it server-safe!).',
  'Type your next 3 messages using only emojis.',
  'Change your nickname to something voted by the chat for the next hour.',
  'Compliment the person who talked right before you like you\'re giving an Oscar speech.',
  'Tell the chat the story behind your current username or profile picture.',
  'Rate the last meal you ate like a brutally honest Gordon Ramsay.',
  'Write a two-sentence horror story about Monday mornings.',
  'Speak strictly in rhymes for the next 5 minutes.',
  'Drop your hottest food take in chat right now.',
  'Let the server pick what your custom status says for the day.',
];

const NEVER_HAVE_I = [
  'Never have I ever left someone on read for over a week.',
  'Never have I ever stayed up past 4 AM on a "just one more game" promise.',
  'Never have I ever pretended to laugh at a joke I didn\'t understand.',
  'Never have I ever raged so hard I muted my mic to scream.',
  'Never have I ever opened a snack loudly during a serious voice call.',
  'Never have I ever stalked my own Discord profile just to check how it looks.',
  'Never have I ever fallen asleep while sitting in a voice channel.',
  'Never have I ever sent a message to the wrong channel and deleted it in 0.2 seconds.',
  'Never have I ever laughed at a meme in public and looked completely unhinged.',
  'Never have I ever forgotten someone\'s name right after they introduced themselves.',
];

const SHOWER_THOUGHTS = [
  'Your stomach thinks all potatoes are mashed.',
  'Every mirror you buy is technically used.',
  'You\'ve never seen your own face — only reflections and pictures of it.',
  'The word "short" is longer than the word "long".',
  'A bed is just a shelf for your body when you\'re not using it.',
  'When you wait for a waiter, aren\'t you the waiter?',
  'Saying "bless you" after a sneeze makes zero sense if you think about it for 3 seconds.',
  'Your age is literally just the number of laps you\'ve completed around the sun.',
  'Teeth are the only part of your skeleton you clean every day.',
  'If you clean a vacuum cleaner, you become the vacuum cleaner.',
  'Clapping is just repeatedly high-fiving yourself because someone else did something cool.',
  'Nothing is ever really on fire — fire is on things.',
];

const QUOTES = [
  ['"I am not superstitious, but I am a little stitious."', 'Michael Scott'],
  ['"Before you judge someone, walk a mile in their shoes. Then you\'re a mile away and you have their shoes."', 'Jack Handey'],
  ['"If at first you don\'t succeed, skydiving is not for you."', 'Steven Wright'],
  ['"Always remember that you are absolutely unique. Just like everyone else."', 'Margaret Mead'],
  ['"Do not take life too seriously. You will never get out of it alive."', 'Elbert Hubbard'],
  ['"People say nothing is impossible, but I do nothing every day."', 'A. A. Milne'],
  ['"The road to success is dotted with many tempting parking spaces."', 'Will Rogers'],
  ['"Never put off till tomorrow what you can avoid doing altogether."', 'Unknown'],
  ['"A day without sunshine is like, you know, night."', 'Steve Martin'],
  ['"The best way to appreciate your job is to imagine yourself without one."', 'Oscar Wilde'],
];

const FALLBACK_FACTS = [
  'Honey never spoils — edible honey was found in 3,000-year-old Egyptian tombs.',
  'Octopuses have three hearts and blue blood.',
  'Bananas are technically berries, while strawberries are not.',
  'Wombat poop is cube-shaped so it doesn\'t roll away.',
  'Sharks existed before trees (by roughly 50 million years).',
  'A group of flamingos is called a "flamboyance".',
  'Sea otters hold hands while sleeping so they don\'t drift apart.',
  'The shortest war in history lasted only 38 to 45 minutes.',
];

const FALLBACK_ADVICE = [
  'Drink a glass of water before sending that risky text.',
  'If it won\'t matter in five years, don\'t spend more than five minutes stressing over it.',
  'Back up your files before your hard drive teaches you a life lesson.',
  'Go to sleep at a normal hour tonight — future you is begging.',
  'Never go grocery shopping while hungry.',
  'Take a 10-minute walk before deciding to rewrite your entire project.',
];

const FALLBACK_TRIVIA = [
  { category: 'Gaming', question: 'What is the best-selling video game of all time?', correct: 'Minecraft', wrong: ['Tetris', 'GTA V', 'Wii Sports'] },
  { category: 'Tech', question: 'What year was Discord first publicly released?', correct: '2015', wrong: ['2013', '2017', '2019'] },
  { category: 'Science', question: 'Which planet in our solar system has the most moons?', correct: 'Saturn', wrong: ['Jupiter', 'Uranus', 'Neptune'] },
  { category: 'General', question: 'What is the capital city of Japan?', correct: 'Tokyo', wrong: ['Kyoto', 'Osaka', 'Seoul'] },
  { category: 'Pop Culture', question: 'In SpongeBob SquarePants, what is the name of Mr. Krabs\' restaurant?', correct: 'The Krusty Krab', wrong: ['The Chum Bucket', 'Salty Spitoon', 'Weenie Hut Jr\'s'] },
];

const CONCH_ANSWERS = [
  'Maybe someday.',
  'Nothing.',
  'Neither.',
  'I don\'t think so.',
  'No.',
  'Yes.',
  'Try asking again.',
  'Absolutely not, sit down.',
  'Go touch grass first, then ask again.',
  'The conch is on lunch break.',
];

const EIGHT_BALL = [
  'Yes — lock it in.', 'Definitely.', 'Signs point to yes.', 'Without a doubt.',
  'Ask again later.', 'Better not tell you now.', 'Concentrate and ask again.',
  'Not a chance.', 'My sources say no.', 'Very doubtful.', 'Bro... no.', 'Outlook looks sketchy.',
];

function decodeHtml(str) {
  return String(str || '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&eacute;/g, 'é');
}

function deterministicScore(seed) {
  const digest = crypto.createHash('sha256').update(seed.toLowerCase()).digest();
  return digest[0] % 101;
}

function progressBar(pct) {
  const filled = Math.round(pct / 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

function mockCase(text) {
  let flip = true;
  return [...String(text)].map(ch => {
    if (!/[a-z]/i.test(ch)) return ch;
    flip = !flip;
    return flip ? ch.toUpperCase() : ch.toLowerCase();
  }).join('');
}

function owoify(text) {
  const faces = [' (・`ω´・)', ' ;;w;;', ' owo', ' UwU', ' >w<', ' ^w^'];
  return String(text)
    .replace(/[rl]/g, 'w')
    .replace(/[RL]/g, 'W')
    .replace(/n([aeiou])/gi, (_, v) => `ny${v}`)
    .replace(/ove/gi, 'uv')
    .replace(/!+/g, () => pick(faces));
}

function emojify(text) {
  const nums = { '0': '0️⃣', '1': '1️⃣', '2': '2️⃣', '3': '3️⃣', '4': '4️⃣', '5': '5️⃣', '6': '6️⃣', '7': '7️⃣', '8': '8️⃣', '9': '9️⃣', '!': '❗', '?': '❓' };
  return [...String(text).toLowerCase().slice(0, 80)].map(ch => {
    if (ch >= 'a' && ch <= 'z') return `:regional_indicator_${ch}:`;
    if (nums[ch]) return nums[ch];
    if (ch === ' ') return '   ';
    return ch;
  }).join(' ');
}

function generatePassword(len = 20) {
  const size = Math.max(8, Math.min(64, Math.floor(Number(len) || 20)));
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_+=';
  let out = '';
  for (let i = 0; i < size; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}

function shipName(a, b) {
  const x = a.trim().replace(/\s+/g, '');
  const y = b.trim().replace(/\s+/g, '');
  const left = x.slice(0, Math.max(2, Math.ceil(x.length / 2)));
  const right = y.slice(Math.floor(y.length / 2));
  return (left + right).slice(0, 24);
}

const SLOT_SYMBOLS = ['🍒', '🍋', '🔔', '🍇', '💎', '7️⃣'];

// ---- New fun command content banks ----
const FORTUNES = [
  'A suspiciously good snack is in your near future.',
  'Stop refreshing — the notification you want arrives when you put the phone down.',
  'Today you will win an argument in the shower three days too late.',
  'Someone in the server secretly thinks your memes carry the chat.',
  'A nap right now will solve 80% of your current problems.',
  'Trust the vibes today. Unless the vibes say "text them at 2 AM."',
  'You are about to find money in a jacket pocket you forgot existed.',
  'Great luck awaits those who actually drink water today.',
  'Your Wi-Fi will betray you at the funniest possible moment.',
  'Do not let a temporary mood make a permanent decision.',
];

const EXCUSES = [
  'My cat walked across my keyboard and accidentally joined a Zoom meeting in another timezone.',
  'I put my shoes on, sat down for "one second," and somehow woke up in a different era.',
  'My controller disconnected right as my brain did too.',
  'I was stuck behind someone driving like they were transporting open soup.',
  'I genuinely thought today was tomorrow until 15 minutes ago.',
  'The Wi-Fi went out right after I dropped a legendary clutch play — totally not my fault.',
  'My alarm rang, I looked it straight in the eyes, and negotiated a 2-hour extension.',
  'I got trapped in a 10-minute video that somehow turned into learning how escalators work.',
  'Discord updated right when I tried to press unmute, I swear.',
  'My phone battery hit 1% and entered survival mode.',
];

const HOT_TAKES = [
  'Cereal is technically a cold soup.',
  'Boneless wings are just adult chicken nuggets with better PR.',
  'Listening to a song on repeat 40 times in a row is a valid lifestyle choice.',
  'Water tastes completely different depending on the cup.',
  'Cold pizza at midnight beats fresh pizza half the time.',
  'Sending "ok" instead of "okay" feels 10x more aggressive.',
  'Voice notes longer than 60 seconds should require a podcast license.',
  'The best part of a road trip is the snacks before you even leave town.',
  'Dark mode is not a preference, it is basic human decency.',
  'Sleeping with one foot outside the blanket is elite temperature control.',
];

const RED_FLAGS = [
  'Leaves 47 browser tabs open and refuses to close any of them.',
  'Says "I\'m literally outside" while still looking for their left shoe.',
  'Uses light mode on Discord without flinching.',
  'Rewatches the same comfort show instead of starting the 12 shows on their watchlist.',
  'Checks the fridge three times in 10 minutes expecting new groceries to spawn.',
  'Types "..." for 4 minutes just to reply "lol".',
  'Sets 9 alarms spaced 2 minutes apart and sleeps through all 9.',
  'Orders iced coffee even during a blizzard.',
  'Says "one more game" and definitely means four more games.',
  'Answers a text mentally and assumes everyone got the telepathic reply.',
];

const GREEN_FLAGS = [
  'Actually mutes their mic when eating crunchy snacks.',
  'Sends funny videos with zero expectation of an instant reply.',
  'Always down to listen to the full story with all the plot twists.',
  'Remembers the small random things you mentioned weeks ago.',
  'Shares their fries without making a speech about it.',
  'Says "text me when you get home" and means it.',
  'Always brings solid playlist recommendations to voice chat.',
  'Laughs at terrible jokes just to keep the vibes high.',
];

const SCRAMBLE_WORDS = [
  { word: 'DISCORD', hint: 'Where we are hanging out' },
  { word: 'KEYBOARD', hint: 'You click-clack on it' },
  { word: 'HEADSET', hint: 'Goes over your ears in VC' },
  { word: 'PANCAKE', hint: 'Flat breakfast legend' },
  { word: 'PENGUIN', hint: 'Tuxedo bird that slides on ice' },
  { word: 'VOLCANO', hint: 'Spicy mountain with lava' },
  { word: 'LANTERN', hint: 'Portable glowing light' },
  { word: 'COMPASS', hint: 'Always points north' },
  { word: 'POPCORN', hint: 'Movie theater essential' },
  { word: 'DIAMOND', hint: 'Hardest classic Minecraft ore' },
  { word: 'GALAXY', hint: 'Swirling neighborhood of stars' },
  { word: 'THUNDER', hint: 'Loud boom after lightning' },
  { word: 'BICYCLE', hint: 'Two wheels and a bell' },
  { word: 'NOODLES', hint: 'Slurpable dinner classic' },
];

const AURA_GOOD = [
  'Instant +1,000 aura. Unmatched composure.',
  '+500 aura. Smooth enough that nobody even blinked.',
  '+250 aura. Solid main-character recovery.',
  '+750 aura. Even the group chat paused to respect it.',
  '+10,000 aura. Frame that moment and put it in a museum.',
];
const AURA_BAD = [
  '-500 aura. That one is going to echo in your brain at 3 AM.',
  '-1,200 aura. Time to change your nickname and move servers.',
  '-250 aura. Recoverable, but stay muted for 10 minutes.',
  '-3,000 aura. The silence in VC was deafening.',
  '-750 aura. You should probably drink water and log off for a bit.',
];

const MORSE_MAP = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---',
  K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-',
  U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-', '5': '.....',
  '6': '-....', '7': '--...', '8': '---..', '9': '----.', ' ': '/',
};
const MORSE_REVERSE = Object.fromEntries(Object.entries(MORSE_MAP).map(([k, v]) => [v, k]));

function toOrFromMorse(input) {
  const trimmed = String(input || '').trim();
  const isMorse = /^[.\-\s/]+$/.test(trimmed) && (trimmed.includes('.') || trimmed.includes('-'));
  if (isMorse) {
    return trimmed.split(/\s+/).map(code => MORSE_REVERSE[code] || (code === '/' ? ' ' : '?')).join('').replace(/\s+/g, ' ').trim();
  }
  return [...trimmed.toUpperCase()].map(ch => MORSE_MAP[ch] || '').filter(Boolean).join(' ');
}

function toVaporwave(text) {
  return [...String(text || '')].map(ch => {
    const code = ch.charCodeAt(0);
    if (code >= 33 && code <= 126) return String.fromCharCode(code + 0xfee0);
    if (code === 32) return '\u3000';
    return ch;
  }).join('');
}

function rgbToHsl(r, g, b) {
  const rn = r / 255; const gn = g / 255; const bn = b / 255;
  const max = Math.max(rn, gn, bn); const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0; let s = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

// ---- Sticker info, PNG conversion, and Vault helpers ----
const STICKER_FORMATS = { 1: 'PNG', 2: 'APNG (Animated PNG)', 3: 'Lottie (JSON)', 4: 'GIF' };
const MAX_SAVED_STICKERS = 50;
const isStickerId = id => /^\d{15,22}$/.test(String(id || '').trim());

function safeFilename(name) {
  return String(name || 'sticker').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'sticker';
}

function stickerPngUrl(id) {
  const cleanId = String(id || '').trim();
  if (!isStickerId(cleanId)) return '';
  // passthrough=false requests a clean static PNG frame even for APNG stickers
  return `https://media.discordapp.net/stickers/${cleanId}.png?size=512&passthrough=false`;
}

function stickerRawUrl(id, format) {
  const cleanId = String(id || '').trim();
  if (!isStickerId(cleanId)) return '';
  if (Number(format) === 3) return `https://cdn.discordapp.com/stickers/${cleanId}.json`;
  if (Number(format) === 4) return `https://media.discordapp.net/stickers/${cleanId}.gif?size=512`;
  return `https://media.discordapp.net/stickers/${cleanId}.png?size=512`;
}

function formatStickerInfo(s) {
  const id = String(s.id || '').trim();
  const format = Number(s.format || s.format_type || 1);
  return {
    id,
    name: String(s.name || 'Sticker').slice(0, 64),
    description: String(s.description || '').slice(0, 200),
    tags: String(s.tags || '').slice(0, 100),
    format,
    formatName: STICKER_FORMATS[format] || 'Unknown',
    isLottie: format === 3,
    pngUrl: format === 3 ? '' : stickerPngUrl(id),
    rawUrl: stickerRawUrl(id, format),
    guildId: s.guildId || s.guild_id || null,
    guildName: s.guildName || null,
  };
}

function saveStickerToVault(info, config, save) {
  if (!config || typeof config !== 'object' || !isStickerId(info?.id)) return false;
  config.savedStickers = Array.isArray(config.savedStickers) ? config.savedStickers : [];
  const exists = config.savedStickers.findIndex(x => x.id === info.id);
  const record = { ...formatStickerInfo(info), savedAt: Date.now() };
  if (exists >= 0) config.savedStickers[exists] = record;
  else config.savedStickers.unshift(record);
  if (config.savedStickers.length > MAX_SAVED_STICKERS) config.savedStickers.length = MAX_SAVED_STICKERS;
  if (typeof save === 'function') save();
  return true;
}

async function fetchStickerPngBuffer(id, name = 'sticker') {
  const cleanId = String(id || '').trim();
  if (!isStickerId(cleanId)) throw new Error('Invalid Discord sticker ID.');
  const candidates = [
    `https://media.discordapp.net/stickers/${cleanId}.png?size=512&passthrough=false`,
    `https://cdn.discordapp.com/stickers/${cleanId}.png?size=512`,
  ];
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'afk-discord-bot/2.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const type = String(res.headers.get('content-type') || '');
      if (!type.startsWith('image/')) continue;
      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength > 8 * 1024 * 1024) throw new Error('Sticker PNG is too large.');
      return {
        buffer: Buffer.from(arrayBuf),
        contentType: 'image/png',
        filename: `${safeFilename(name)}.png`,
      };
    } catch (err) {
      if (err.message === 'Sticker PNG is too large.') throw err;
    }
  }
  throw new Error('Could not download PNG for that sticker.');
}

async function resolveSticker({ query, client, guild, channelId, lastStickers, config }) {
  const q = String(query || '').trim();

  // No query: check last sticker sent in the current Discord channel
  if (!q) {
    const recent = channelId ? lastStickers?.get(channelId) : null;
    if (recent) return recent;
    return null;
  }

  // Exact Discord sticker ID
  if (isStickerId(q)) {
    // Check saved vault or guild cache first
    const fromGuild = guild?.stickers?.cache?.get(q)
      || client?.guilds?.cache?.map(g => g.stickers.cache.get(q)).find(Boolean);
    if (fromGuild) return formatStickerInfo({ ...fromGuild, guildId: fromGuild.guildId, guildName: fromGuild.guild?.name });
    const fromVault = (config?.savedStickers || []).find(x => x.id === q);
    if (fromVault) return formatStickerInfo(fromVault);
    if (client?.isReady?.()) {
      const fetched = await client.fetchSticker(q).catch(() => null);
      if (fetched) return formatStickerInfo({ ...fetched, guildId: fetched.guildId, guildName: fetched.guild?.name });
    }
    // Even without bot login, a valid numeric ID can still produce a direct Discord sticker PNG URL
    return formatStickerInfo({ id: q, name: `Sticker ${q}`, format: 1 });
  }

  // Name match across current guild, connected guilds, then saved vault
  const lower = q.toLowerCase();
  const pools = [];
  if (guild?.stickers?.cache) pools.push(...guild.stickers.cache.values());
  if (client?.guilds?.cache) {
    for (const g of client.guilds.cache.values()) pools.push(...g.stickers.cache.values());
  }
  const hit = pools.find(s => s.name.toLowerCase() === lower)
    || pools.find(s => s.name.toLowerCase().includes(lower));
  if (hit) return formatStickerInfo({ ...hit, guildId: hit.guildId, guildName: hit.guild?.name });

  const vaultHit = (config?.savedStickers || []).find(s => s.name.toLowerCase() === lower)
    || (config?.savedStickers || []).find(s => s.name.toLowerCase().includes(lower));
  if (vaultHit) return formatStickerInfo(vaultHit);

  return null;
}

// Unified command catalog (drives both Discord SlashCommandBuilder AND Web Command Center)
const COMMAND_SPECS = [
  // Comedy
  {
    name: 'joke', category: 'comedy', label: 'Joke', description: 'Actually funny jokes with style options',
    options: [{ name: 'style', type: 'choice', description: 'Joke style', required: false,
      choices: [
        { name: 'Random Mix', value: 'any' },
        { name: 'Two-Part Twist', value: 'twopart' },
        { name: 'Programming', value: 'programming' },
        { name: 'One-Liner', value: 'oneliner' },
        { name: 'Pun', value: 'pun' },
        { name: 'Classic Dad', value: 'dad' },
      ] }],
  },
  {
    name: 'meme', category: 'comedy', label: 'Meme', description: 'Fresh safe meme from Reddit',
    options: [{ name: 'feed', type: 'choice', description: 'Subreddit', required: false,
      choices: [
        { name: 'Wholesome', value: 'wholesomememes' },
        { name: 'Memes', value: 'memes' },
        { name: 'Programmer Humor', value: 'ProgrammerHumor' },
        { name: 'me_irl', value: 'me_irl' },
        { name: 'Funny', value: 'funny' },
        { name: 'Technically The Truth', value: 'technicallythetruth' },
        { name: 'Antimeme', value: 'antimeme' },
      ] }],
  },
  {
    name: 'roast', category: 'comedy', label: 'Roast', description: 'Playful friendly burn for someone',
    options: [{ name: 'target', type: 'user', description: 'Who to roast', required: false }],
  },
  {
    name: 'showerthought', category: 'comedy', label: 'Shower Thought', description: 'Random brain-melting thought',
    options: [],
  },
  {
    name: 'quote', category: 'comedy', label: 'Quote', description: 'Witty or iconic quote',
    options: [],
  },
  {
    name: 'advice', category: 'comedy', label: 'Advice', description: 'Surprisingly real life advice',
    options: [],
  },

  // Games & Party
  {
    name: 'trivia', category: 'games', label: 'Trivia', description: 'Multiple-choice trivia with hidden answer',
    options: [{ name: 'category', type: 'choice', description: 'Category', required: false,
      choices: [
        { name: 'Any', value: 'any' },
        { name: 'Gaming', value: '15' },
        { name: 'Tech & Computers', value: '18' },
        { name: 'Movies', value: '11' },
        { name: 'Music', value: '12' },
        { name: 'Science', value: '17' },
        { name: 'General', value: '9' },
      ] }],
  },
  {
    name: 'slots', category: 'games', label: 'Slots', description: 'Spin the emoji slot machine',
    options: [],
  },
  {
    name: 'wouldyourather', category: 'games', label: 'Would You Rather', description: 'Tough two-choice question (adds reactions)',
    options: [],
  },
  {
    name: 'truthordare', category: 'games', label: 'Truth or Dare', description: 'Party game prompt for voice calls',
    options: [{ name: 'mode', type: 'choice', description: 'Truth, dare, or random', required: false,
      choices: [
        { name: 'Random', value: 'random' },
        { name: 'Truth', value: 'truth' },
        { name: 'Dare', value: 'dare' },
      ] }],
  },
  {
    name: 'neverhavei', category: 'games', label: 'Never Have I Ever', description: 'Classic hangout confession prompt',
    options: [],
  },
  {
    name: '8ball', category: 'games', label: 'Magic 8 Ball', description: 'Ask the magic 8 ball a question',
    options: [{ name: 'question', type: 'string', description: 'Your question', required: true, maxLength: 200 }],
  },
  {
    name: 'magicconch', category: 'games', label: 'Magic Conch', description: 'Sarcastic conch shell wisdom',
    options: [{ name: 'question', type: 'string', description: 'Your question', required: true, maxLength: 200 }],
  },
  {
    name: 'coinflip', category: 'games', label: 'Coin Flip', description: 'Flip a coin',
    options: [],
  },
  {
    name: 'dice', category: 'games', label: 'Dice Roll', description: 'Roll a custom die (2–1000 sides)',
    options: [{ name: 'sides', type: 'integer', description: 'Default 6', required: false, min: 2, max: 1000 }],
  },
  {
    name: 'rps', category: 'games', label: 'Rock Paper Scissors', description: 'Play RPS against the bot',
    options: [{ name: 'move', type: 'choice', description: 'Your move', required: true,
      choices: [
        { name: 'Rock', value: 'rock' },
        { name: 'Paper', value: 'paper' },
        { name: 'Scissors', value: 'scissors' },
      ] }],
  },
  {
    name: 'choose', category: 'games', label: 'Choose', description: 'Pick randomly between comma-separated choices',
    options: [{ name: 'options', type: 'string', description: 'Separate with commas', required: true, maxLength: 200 }],
  },
  {
    name: 'poll', category: 'games', label: 'Poll', description: 'Create a 24-hour poll (2–10 options)',
    options: [
      { name: 'question', type: 'string', description: 'Poll question', required: true, maxLength: 200 },
      { name: 'options', type: 'string', description: '2 to 10 choices, separated by commas', required: true, maxLength: 200 },
    ],
  },

  // Social
  {
    name: 'compliment', category: 'social', label: 'Compliment', description: 'Hype up a friend',
    options: [{ name: 'target', type: 'user', description: 'Who to compliment', required: false }],
  },
  {
    name: 'pickup', category: 'social', label: 'Pickup Line', description: 'Smooth or painfully cheesy line',
    options: [{ name: 'target', type: 'user', description: 'Who to send the pickup line to', required: false }],
  },
  {
    name: 'ship', category: 'social', label: 'Ship Meter', description: 'Compatibility score & ship name',
    options: [
      { name: 'first', type: 'user', description: 'First person', required: true },
      { name: 'second', type: 'user', description: 'Second person', required: true },
    ],
  },
  {
    name: 'rate', category: 'social', label: 'Rate', description: 'Rate anything out of 10',
    options: [{ name: 'thing', type: 'string', description: 'What to rate', required: true, maxLength: 100 }],
  },
  {
    name: 'vibe', category: 'social', label: 'Vibe Check', description: 'Inspect current aura & vibe score',
    options: [{ name: 'target', type: 'user', description: 'Who to scan', required: false }],
  },

  // Text tools
  {
    name: 'mock', category: 'text', label: 'Mock Case', description: 'sPoNgEbOb mOcKiNg cAsE converter',
    options: [{ name: 'text', type: 'string', description: 'Text to mock', required: true, maxLength: 300 }],
  },
  {
    name: 'clap', category: 'text', label: 'Clap Text', description: 'Add 👏 between every word',
    options: [{ name: 'text', type: 'string', description: 'Text to emphasize', required: true, maxLength: 300 }],
  },
  {
    name: 'reverse', category: 'text', label: 'Reverse Text', description: 'Flip any sentence backwards',
    options: [{ name: 'text', type: 'string', description: 'Text to reverse', required: true, maxLength: 300 }],
  },
  {
    name: 'owoify', category: 'text', label: 'OwOify', description: 'Turn normal text into chaotic UwU speak',
    options: [{ name: 'text', type: 'string', description: 'Text to transform', required: true, maxLength: 300 }],
  },
  {
    name: 'emojify', category: 'text', label: 'Emojify', description: 'Convert letters to Discord block emojis',
    options: [{ name: 'text', type: 'string', description: 'Text (up to 80 chars)', required: true, maxLength: 80 }],
  },

  // Animals
  { name: 'cat', category: 'animals', label: 'Cat', description: 'Random cat picture or GIF', options: [] },
  { name: 'dog', category: 'animals', label: 'Dog', description: 'Random dog picture', options: [] },
  { name: 'shiba', category: 'animals', label: 'Shiba', description: 'Random Shiba Inu picture', options: [] },
  { name: 'fox', category: 'animals', label: 'Fox', description: 'Random fox picture', options: [] },
  { name: 'duck', category: 'animals', label: 'Duck', description: 'Random duck picture', options: [] },
  { name: 'catboy', category: 'animals', label: 'Catboy', description: 'Safe-rated anime catboy picture', options: [] },

  // Info & Tools
  { name: 'fact', category: 'tools', label: 'Random Fact', description: 'Fun fact you didn\'t know today', options: [] },
  {
    name: 'define', category: 'tools', label: 'Define Word', description: 'Dictionary definition lookup',
    options: [{ name: 'word', type: 'string', description: 'English word', required: true, maxLength: 50 }],
  },
  {
    name: 'password', category: 'tools', label: 'Password Gen', description: 'Generate a strong random password',
    options: [{ name: 'length', type: 'integer', description: '8 to 64 characters', required: false, min: 8, max: 64 }],
    ephemeral: true,
  },
  { name: 'snipe', category: 'tools', label: 'Snipe', description: 'Show the last deleted message in channel', options: [], discordOnly: true },
  {
    name: 'afk', category: 'tools', label: 'Set AFK', description: 'Mark yourself as away',
    options: [{ name: 'reason', type: 'string', description: 'Reason', required: false, maxLength: 200 }], discordOnly: true,
  },
  {
    name: 'remindme', category: 'tools', label: 'Remind Me', description: 'Set a personal reminder',
    options: [
      { name: 'minutes', type: 'integer', description: 'From now', required: true, min: 1, max: 10080 },
      { name: 'about', type: 'string', description: 'What to remind you of', required: true, maxLength: 200 },
    ], discordOnly: true,
  },
  { name: 'avatar', category: 'info', label: 'Avatar', description: 'Show a user avatar', discordOnly: true,
    options: [{ name: 'user', type: 'user', description: 'Whose avatar', required: false }] },
  { name: 'userinfo', category: 'info', label: 'User Info', description: 'Show Discord user details', discordOnly: true,
    options: [{ name: 'user', type: 'user', description: 'Who', required: false }] },
  { name: 'serverinfo', category: 'info', label: 'Server Info', description: 'Show server member count & age', discordOnly: true, options: [] },
  { name: 'ping', category: 'info', label: 'Ping', description: 'Check bot WebSocket latency', discordOnly: true, options: [] },
  { name: 'help', category: 'info', label: 'Help', description: 'List all available commands', options: [] },

  // Sticker Info & Vault + Extra Fun Commands
  {
    name: 'stickerinfo', category: 'tools', label: 'Sticker Info', description: 'Inspect any sticker as a downloadable PNG & save it',
    options: [
      { name: 'query', type: 'string', description: 'Sticker name or ID (blank = last in channel)', required: false, maxLength: 64 },
      { name: 'save', type: 'choice', description: 'Save sticker to bot vault?', required: false,
        choices: [{ name: 'No (just preview)', value: 'no' }, { name: 'Yes (save to vault)', value: 'yes' }] },
    ],
  },
  { name: 'savedstickers', category: 'tools', label: 'Saved Stickers', description: 'List stickers saved in the bot vault', options: [] },
  { name: 'dadjoke', category: 'comedy', label: 'Dad Joke', description: 'Classic groan-worthy dad joke', options: [] },
  {
    name: 'rizz', category: 'social', label: 'Rizz Check', description: 'Measure someone\'s rizz score out of 100',
    options: [{ name: 'target', type: 'user', description: 'Who to measure', required: false }],
  },
  {
    name: 'aura', category: 'comedy', label: 'Aura Points', description: 'Judge a moment and award + or - aura',
    options: [{ name: 'action', type: 'string', description: 'What happened?', required: false, maxLength: 140 }],
  },
  { name: 'fortune', category: 'games', label: 'Fortune Cookie', description: 'Crack open a fortune cookie with lucky numbers', options: [] },
  { name: 'excuse', category: 'comedy', label: 'Excuse Gen', description: 'Generate a wildly convincing excuse', options: [] },
  { name: 'hottake', category: 'social', label: 'Hot Take', description: 'Drop a spicy debate-starter with vote reactions', options: [] },
  {
    name: 'rank', category: 'games', label: 'Tier List', description: 'Rank comma-separated items into S–F tiers',
    options: [{ name: 'items', type: 'string', description: '2 to 8 items, separated by commas', required: true, maxLength: 200 }],
  },
  {
    name: 'color', category: 'tools', label: 'Color Picker', description: 'Random (or chosen) hex color with RGB & HSL',
    options: [{ name: 'hex', type: 'string', description: 'Optional hex like #5865f2', required: false, maxLength: 10 }],
  },
  {
    name: 'morse', category: 'text', label: 'Morse Code', description: 'Encode English to Morse or decode Morse back',
    options: [{ name: 'text', type: 'string', description: 'Text or Morse code', required: true, maxLength: 200 }],
  },
  {
    name: 'vaporwave', category: 'text', label: 'Vaporwave', description: 'Turn text into fullwidth aesthetic characters',
    options: [{ name: 'text', type: 'string', description: 'Text to convert', required: true, maxLength: 200 }],
  },
  { name: 'scramble', category: 'games', label: 'Word Scramble', description: 'Unscramble a word with hint & hidden answer', options: [] },
  {
    name: 'redflag', category: 'social', label: 'Red / Green Flag', description: 'Funny fictional red flag + green flag',
    options: [{ name: 'target', type: 'user', description: 'Who to inspect', required: false }],
  },
  {
    name: 'timestamp', category: 'tools', label: 'Timestamp', description: 'Create copyable Discord relative timestamps',
    options: [
      { name: 'minutes', type: 'integer', description: 'Minutes from now (negative = past)', required: true, min: -525600, max: 525600 },
      { name: 'label', type: 'string', description: 'Optional event label', required: false, maxLength: 60 },
    ],
  },
  // Extra Utility & Party Commands
  {
    name: 'wheel', category: 'games', label: 'Spin Wheel', description: 'Spin a prize wheel from comma-separated choices',
    options: [{ name: 'options', type: 'string', description: '2 to 20 options separated by commas', required: true, maxLength: 400 }],
  },
  {
    name: 'teamgen', category: 'games', label: 'Team Generator', description: 'Split names into balanced random teams',
    options: [
      { name: 'names', type: 'string', description: 'Player names separated by commas', required: true, maxLength: 400 },
      { name: 'teams', type: 'integer', description: 'Number of teams (2-6)', required: false, min: 2, max: 6 },
    ],
  },
  {
    name: 'bracket', category: 'games', label: 'Tournament Bracket', description: 'Generate random round-1 elimination matchups',
    options: [{ name: 'players', type: 'string', description: '4 to 16 players separated by commas', required: true, maxLength: 400 }],
  },
  {
    name: 'countdown', category: 'tools', label: 'Countdown', description: 'Days, hours, and minutes until a date',
    options: [
      { name: 'date', type: 'string', description: 'Target date (YYYY-MM-DD)', required: true, maxLength: 20 },
      { name: 'event', type: 'string', description: 'Optional event name', required: false, maxLength: 60 },
    ],
  },
  {
    name: 'tip', category: 'tools', label: 'Tip Splitter', description: 'Calculate tip and split a bill per person',
    options: [
      { name: 'bill', type: 'string', description: 'Total bill amount (e.g. 84.50)', required: true, maxLength: 20 },
      { name: 'percent', type: 'integer', description: 'Tip percentage (default 15)', required: false, min: 0, max: 100 },
      { name: 'people', type: 'integer', description: 'People splitting (default 1)', required: false, min: 1, max: 50 },
    ],
  },
  {
    name: 'caesar', category: 'text', label: 'Caesar Cipher', description: 'Encode or decode text with a Caesar shift',
    options: [
      { name: 'text', type: 'string', description: 'Text to shift', required: true, maxLength: 200 },
      { name: 'shift', type: 'integer', description: 'Shift amount (1-25, default 3)', required: false, min: 1, max: 25 },
      { name: 'mode', type: 'choice', description: 'Encode or decode', required: false,
        choices: [{ name: 'Encode', value: 'encode' }, { name: 'Decode', value: 'decode' }] },
    ],
  },
  {
    name: 'wordstats', category: 'text', label: 'Word Stats', description: 'Count words, characters, sentences & reading time',
    options: [{ name: 'text', type: 'string', description: 'Text to analyze', required: true, maxLength: 1000 }],
  },
  {
    name: 'hash', category: 'tools', label: 'Hash Generator', description: 'Generate SHA-256, SHA-1, or MD5 checksum',
    options: [
      { name: 'text', type: 'string', description: 'Text to hash', required: true, maxLength: 500 },
      { name: 'algo', type: 'choice', description: 'Algorithm', required: false,
        choices: [{ name: 'SHA-256', value: 'sha256' }, { name: 'SHA-1', value: 'sha1' }, { name: 'MD5', value: 'md5' }] },
    ],
  },
  {
    name: 'base64', category: 'text', label: 'Base64', description: 'Encode or decode Base64 text',
    options: [
      { name: 'mode', type: 'choice', description: 'Action', required: true,
        choices: [{ name: 'Encode', value: 'encode' }, { name: 'Decode', value: 'decode' }] },
      { name: 'text', type: 'string', description: 'Text or Base64 string', required: true, maxLength: 500 },
    ],
  },
  {
    name: 'emojiinfo', category: 'tools', label: 'Emoji Info', description: 'Inspect a custom Discord emoji and get its PNG/GIF URL',
    options: [{ name: 'emoji', type: 'string', description: '<:name:id>, :name:, or numeric ID', required: true, maxLength: 80 }],
  },
  {
    name: 'channelinfo', category: 'info', label: 'Channel Info', description: 'Show current Discord channel metadata',
    discordOnly: true, options: [],
  },
  {
    name: 'bmi', category: 'tools', label: 'BMI Calculator', description: 'Calculate Body Mass Index (kg and cm)',
    options: [
      { name: 'weight_kg', type: 'string', description: 'Weight in kg (e.g. 70)', required: true, maxLength: 12 },
      { name: 'height_cm', type: 'string', description: 'Height in cm (e.g. 175)', required: true, maxLength: 12 },
    ],
  },
];

// Context menu command (right-click / long-press any Discord message with a sticker)
const contextCommands = [
  new ContextMenuCommandBuilder()
    .setName('Sticker Info')
    .setType(ApplicationCommandType.Message),
];

// Build Discord SlashCommandBuilder definitions from COMMAND_SPECS
// Discord caps global/guild slash commands at 100.
const commands = COMMAND_SPECS.map(spec => {
  const builder = new SlashCommandBuilder().setName(spec.name).setDescription(spec.description.slice(0, 100));
  for (const opt of spec.options) {
    if (opt.type === 'string') {
      builder.addStringOption(o => {
        o.setName(opt.name).setDescription(opt.description).setRequired(Boolean(opt.required));
        if (opt.maxLength) o.setMaxLength(opt.maxLength);
        return o;
      });
    } else if (opt.type === 'integer') {
      builder.addIntegerOption(o => {
        o.setName(opt.name).setDescription(opt.description).setRequired(Boolean(opt.required));
        if (opt.min !== undefined) o.setMinValue(opt.min);
        if (opt.max !== undefined) o.setMaxValue(opt.max);
        return o;
      });
    } else if (opt.type === 'choice') {
      builder.addStringOption(o => o
        .setName(opt.name)
        .setDescription(opt.description)
        .setRequired(Boolean(opt.required))
        .addChoices(...opt.choices.map(c => ({ name: c.name, value: c.value }))));
    } else if (opt.type === 'user') {
      builder.addUserOption(o => o.setName(opt.name).setDescription(opt.description).setRequired(Boolean(opt.required)));
    }
  }
  return builder;
});

const names = new Set(COMMAND_SPECS.map(c => c.name));
const catalog = COMMAND_SPECS.map(c => ({
  name: c.name,
  category: c.category,
  label: c.label,
  description: c.description,
  options: c.options,
  discordOnly: Boolean(c.discordOnly),
  ephemeral: Boolean(c.ephemeral),
}));

const MAX_SEEN_IMAGES = 500;
const POOL_CACHE_TTL_MS = 60 * 60 * 1000;
const memorySeenImages = {};
const poolCache = new Map();
const isImageUrl = u => typeof u === 'string' && /^https?:\/\//i.test(u);
const isStaticOrGifImage = u => isImageUrl(u) && /\.(jpe?g|png|gif|webp)(\?.*)?$/i.test(u);
const cleanTrackingParams = raw => {
  try {
    const u = new URL(String(raw));
    for (const p of ['random', 't', '_', 'utm_source', 'utm_campaign', 'utm_content']) u.searchParams.delete(p);
    u.hash = '';
    const qs = u.searchParams.toString();
    return u.origin + u.pathname + (qs ? `?${qs}` : '');
  } catch {
    return String(raw).trim();
  }
};

function normalizeImageKey(url) {
  return cleanTrackingParams(url).toLowerCase();
}

function getSeenBucket(name, config) {
  const store = (config && typeof config === 'object') ? (config.seenImages ||= {}) : memorySeenImages;
  if (!Array.isArray(store[name])) store[name] = [];
  return store[name];
}

function hasSeenImage(name, url, config) {
  return getSeenBucket(name, config).includes(normalizeImageKey(url));
}

function markImageSeen(name, url, config, save) {
  const bucket = getSeenBucket(name, config);
  const key = normalizeImageKey(url);
  if (!bucket.includes(key)) bucket.push(key);
  while (bucket.length > MAX_SEEN_IMAGES) bucket.shift();
  if (typeof save === 'function') save();
}

function recycleOldestSeen(name, config, save) {
  const bucket = getSeenBucket(name, config);
  if (bucket.length > 0) bucket.splice(0, Math.ceil(bucket.length / 2));
  if (typeof save === 'function') save();
}

function pickFreshUrl(name, candidates, config, save) {
  const unique = [...new Set(candidates.filter(isImageUrl).map(cleanTrackingParams))];
  if (!unique.length) return null;
  const fresh = unique.filter(u => !hasSeenImage(name, u, config));
  if (fresh.length) {
    const chosen = pick(fresh);
    markImageSeen(name, chosen, config, save);
    return chosen;
  }
  return null;
}

async function getCachedList(key, loader) {
  const hit = poolCache.get(key);
  if (hit && Date.now() - hit.at < POOL_CACHE_TTL_MS && hit.items.length) return hit.items;
  try {
    const items = await loader();
    if (Array.isArray(items) && items.length) {
      poolCache.set(key, { at: Date.now(), items });
      return items;
    }
  } catch {}
  return hit?.items || [];
}

async function fetchRedditImages(subreddits, count = 15) {
  const urls = [];
  for (const sub of [...subreddits].sort(() => Math.random() - 0.5).slice(0, 2)) {
    try {
      const data = await getJson(`https://meme-api.com/gimme/${sub}/${count}`);
      const list = Array.isArray(data?.memes) ? data.memes : (data?.url ? [data] : []);
      for (const m of list) {
        if (!m.nsfw && !m.spoiler && isStaticOrGifImage(m.url)) urls.push(m.url);
      }
    } catch {}
  }
  return urls;
}

async function fetchWikimediaCategoryImages(category, maxPages = 3) {
  const urls = [];
  let gcmcontinue = '';
  for (let page = 0; page < maxPages; page++) {
    const cont = gcmcontinue ? `&gcmcontinue=${encodeURIComponent(gcmcontinue)}` : '';
    const data = await getJson(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers&gcmtitle=Category:${encodeURIComponent(category)}&gcmtype=file&gcmlimit=50&prop=imageinfo&iiprop=url|mime&iiurlwidth=1024&format=json${cont}`
    );
    const pages = Object.values(data?.query?.pages || {});
    for (const p of pages) {
      const info = p?.imageinfo?.[0];
      if (!info) continue;
      if (!/^image\/(jpeg|png|gif|webp)$/i.test(info.mime || '')) continue;
      const url = cleanTrackingParams(info.thumburl || info.url);
      if (isStaticOrGifImage(url)) urls.push(url);
    }
    gcmcontinue = data?.continue?.gcmcontinue || '';
    if (!gcmcontinue) break;
  }
  return urls;
}

async function fetchUniqueImage(name, config, save) {
  const collected = [];

  if (name === 'cat') {
    const wantGif = Math.random() < 0.35;
    const sources = [
      async () => {
        const batch = await getJson(`https://api.thecatapi.com/v1/images/search?limit=20${wantGif ? '&mime_types=gif' : ''}`);
        return (Array.isArray(batch) ? batch : []).map(item => item?.url).filter(isImageUrl);
      },
      async () => {
        const skip = Math.floor(Math.random() * 1900);
        const batch = await getJson(`https://cataas.com/api/cats?limit=30&skip=${skip}`);
        return (Array.isArray(batch) ? batch : [])
          .filter(c => c?.id || c?._id)
          .map(c => `https://cataas.com/cat/${c.id || c._id}`);
      },
      async () => fetchRedditImages(['catpictures', 'cats'], 15),
    ].sort(() => Math.random() - 0.5);

    for (const load of sources) {
      try {
        const urls = await load();
        collected.push(...urls);
        const chosen = pickFreshUrl(name, urls, config, save);
        if (chosen) return chosen;
      } catch {}
    }
  } else if (name === 'dog') {
    const sources = [
      async () => {
        const batch = await getJson('https://dog.ceo/api/breeds/image/random/20');
        return Array.isArray(batch?.message) ? batch.message.filter(isImageUrl) : [];
      },
      async () => {
        const list = await getCachedList('random-dog-all', async () => {
          const files = await getJson('https://random.dog/doggos');
          return (Array.isArray(files) ? files : [])
            .map(f => `https://random.dog/${f}`)
            .filter(isStaticOrGifImage);
        });
        return list;
      },
      async () => fetchRedditImages(['dogpictures', 'dogs'], 15),
    ].sort(() => Math.random() - 0.5);

    for (const load of sources) {
      try {
        const urls = await load();
        collected.push(...urls);
        const chosen = pickFreshUrl(name, urls, config, save);
        if (chosen) return chosen;
      } catch {}
    }
  } else if (name === 'shiba') {
    // Combine Wikimedia Category:Shiba_Inu (100+ photos) + Dog CEO shiba list (23) + Reddit shiba feeds
    const sources = [
      async () => getCachedList('wiki-shiba', () => fetchWikimediaCategoryImages('Shiba_Inu', 4)),
      async () => getCachedList('dogceo-shiba', async () => {
        const d = await getJson('https://dog.ceo/api/breed/shiba/images');
        return Array.isArray(d?.message) ? d.message.filter(isImageUrl) : [];
      }),
      async () => fetchRedditImages(['shiba', 'ShibaInu'], 15),
    ].sort(() => Math.random() - 0.5);

    for (const load of sources) {
      try {
        const urls = await load();
        collected.push(...urls);
        const chosen = pickFreshUrl(name, urls, config, save);
        if (chosen) return chosen;
      } catch {}
    }
  } else if (name === 'fox') {
    // Combine full randomfox.ca catalog (1..123) + Reddit fox feeds via meme-api
    const sources = [
      async () => Array.from({ length: 123 }, (_, idx) => `https://randomfox.ca/images/${idx + 1}.jpg`),
      async () => fetchRedditImages(['EverythingFoxes', 'foxes'], 15),
    ].sort(() => Math.random() - 0.5);

    for (const load of sources) {
      try {
        const urls = await load();
        collected.push(...urls);
        const chosen = pickFreshUrl(name, urls, config, save);
        if (chosen) return chosen;
      } catch {}
    }
  } else if (name === 'duck') {
    // Full random-d.uk catalog has 879+ unique images & GIFs
    const sources = [
      async () => getCachedList('random-duck-all', async () => {
        const data = await getJson('https://random-d.uk/api/v2/list');
        const imgs = Array.isArray(data?.images) ? data.images : [];
        const gifs = Array.isArray(data?.gifs) ? data.gifs : [];
        return [...imgs.map(f => `https://random-d.uk/api/${f}`), ...gifs.map(f => `https://random-d.uk/api/${f}`)]
          .filter(isStaticOrGifImage);
      }),
      async () => fetchRedditImages(['duck'], 15),
    ];

    for (const load of sources) {
      try {
        const urls = await load();
        collected.push(...urls);
        const chosen = pickFreshUrl(name, urls, config, save);
        if (chosen) return chosen;
      } catch {}
    }
  } else if (name === 'catboy') {
    // Rotate across 3 huge Safebooru general-rated tag pools (~8,000–12,000+ SFW catboy images)
    const tagPools = [
      { tags: 'cat_ears+1boy+solo+-1girl+-female+rating:general', maxPid: 130 },
      { tags: 'animal_ears+cat_boy+rating:general', maxPid: 70 },
      { tags: 'cat_tail+1boy+solo+-1girl+rating:general', maxPid: 50 },
    ].sort(() => Math.random() - 0.5);

    for (const pool of tagPools) {
      const pids = [Math.floor(Math.random() * pool.maxPid), Math.floor(Math.random() * Math.max(10, Math.floor(pool.maxPid / 3))), 0];
      for (const pid of [...new Set(pids)]) {
        try {
          const posts = await getJson(`https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=40&pid=${pid}&tags=${pool.tags}`);
          const urls = (Array.isArray(posts) ? posts : [])
            .filter(p => p && isStaticOrGifImage(p.sample_url || p.file_url))
            .map(p => p.sample_url || p.file_url);
          collected.push(...urls);
          const chosen = pickFreshUrl(name, urls, config, save);
          if (chosen) return chosen;
        } catch {}
      }
    }
    // Backup source: Nekosia (small pool, safe-rated only)
    for (let i = 0; i < 3; i++) {
      try {
        const data = await getJson('https://api.nekosia.cat/api/v1/images/catboy');
        if (data?.rating && data.rating !== 'safe') continue;
        const url = data?.image?.original?.url;
        if (isImageUrl(url)) {
          collected.push(url);
          if (!hasSeenImage(name, url, config)) {
            markImageSeen(name, url, config, save);
            return url;
          }
        }
      } catch {}
    }
  }

  // If the entire recent pool was seen, recycle the oldest half so the command stays responsive
  const fallbackPool = [...new Set(collected.filter(isImageUrl).map(cleanTrackingParams))];
  if (fallbackPool.length) {
    recycleOldestSeen(name, config, save);
    const chosen = pick(fallbackPool);
    markImageSeen(name, chosen, config, save);
    return chosen;
  }
  throw new Error('No image returned');
}

const IMAGE_COMMANDS = new Set(['cat', 'catboy', 'dog', 'shiba', 'fox', 'duck']);

// Shared command runner returning a structured payload usable by BOTH web UI and Discord
async function executeLocal(name, args = {}, context = {}) {
  const actor = context.actor || 'You';
  const labels = context.labels || {};
  const { config, save, client, guild } = context;
  const resolveLabel = (rawVal, providedLabel) => {
    if (providedLabel) return String(providedLabel).trim().slice(0, 60);
    const str = String(rawVal || '').trim();
    const m = str.match(/^<@!?(\d{15,22})>$/);
    if (m) {
      const id = m[1];
      const member = guild?.members?.cache?.get(id);
      const user = client?.users?.cache?.get(id);
      const found = member?.displayName || user?.globalName || user?.displayName || user?.username;
      if (found) return String(found).trim().slice(0, 60);
    }
    return str.slice(0, 60);
  };
  const target = String(args.target || '').trim().slice(0, 60) || actor;
  const targetLabel = resolveLabel(args.target, labels.target) || actor;

  if (name === 'help') {
    const lines = COMMAND_SPECS.map(c => `/${c.name} — ${c.description}`);
    return {
      ok: true,
      name,
      title: `Command List (${COMMAND_SPECS.length})`,
      embed: {
        title: `What I can do (${COMMAND_SPECS.length} commands)`,
        color: pickColor(),
        description: COMMAND_SPECS.map(c => `**/${c.name}** — ${c.description}`).join('\n').slice(0, 4000),
      },
      text: lines.join('\n'),
    };
  }

  if (name === 'joke') {
    const j = await getSmartJoke(args.style || 'any');
    return {
      ok: true,
      name,
      title: 'Joke',
      source: j.source,
      embed: { title: 'Joke', description: j.text, color: pickColor(), footer: j.source },
      text: j.text,
    };
  }

  if (name === 'meme') {
    const allowed = ['wholesomememes', 'memes', 'ProgrammerHumor', 'me_irl', 'funny', 'technicallythetruth', 'antimeme'];
    const first = allowed.includes(args.feed) ? args.feed : pick(allowed);
    const order = [first, ...allowed.filter(s => s !== first).sort(() => Math.random() - 0.5)];
    const fallbackMemes = [];

    for (const sub of order) {
      try {
        const data = await getJson(`https://meme-api.com/gimme/${sub}/20`);
        const list = Array.isArray(data?.memes) ? data.memes : (data?.url ? [data] : []);
        const safeList = list.filter(m => !m.nsfw && !m.spoiler && isImageUrl(m.url));
        fallbackMemes.push(...safeList.map(m => ({ ...m, _sub: m.subreddit || sub })));
        const fresh = safeList.filter(m => !hasSeenImage('meme', m.url, config));
        if (fresh.length) {
          const m = pick(fresh);
          markImageSeen('meme', m.url, config, save);
          return {
            ok: true,
            name,
            title: String(m.title || 'Meme').slice(0, 256),
            embed: { title: String(m.title || 'Meme').slice(0, 256), url: m.postLink, image: m.url, color: pickColor(), footer: `r/${m.subreddit || sub}` },
            text: `${m.title || 'Meme'}\n${m.postLink || ''}`.trim(),
          };
        }
      } catch {}
    }

    if (fallbackMemes.length) {
      recycleOldestSeen('meme', config, save);
      const m = pick(fallbackMemes);
      markImageSeen('meme', m.url, config, save);
      return {
        ok: true,
        name,
        title: String(m.title || 'Meme').slice(0, 256),
        embed: { title: String(m.title || 'Meme').slice(0, 256), url: m.postLink, image: m.url, color: pickColor(), footer: `r/${m._sub}` },
        text: `${m.title || 'Meme'}\n${m.postLink || ''}`.trim(),
      };
    }
    return { ok: false, error: 'Meme service is unreachable right now. Try again soon.' };
  }

  if (IMAGE_COMMANDS.has(name)) {
    const titles = { cat: 'Meow!', catboy: 'Catboy', dog: 'Woof!', shiba: 'Shiba!', fox: 'Fox!', duck: 'Quack!' };
    try {
      const url = await fetchUniqueImage(name, config, save);
      return {
        ok: true,
        name,
        title: titles[name],
        embed: { title: titles[name], image: url, color: pickColor() },
        text: url,
      };
    } catch {
      return { ok: false, error: 'Image service did not answer. Try again soon.' };
    }
  }

  if (name === 'roast') {
    const line = pick(ROASTS).replaceAll('{t}', target);
    return { ok: true, name, title: `Roast for ${targetLabel}`, embed: { title: `Roast · ${targetLabel}`, description: line, color: 0xef4444 }, text: line };
  }

  if (name === 'compliment') {
    const line = pick(COMPLIMENTS).replaceAll('{t}', target);
    return { ok: true, name, title: `Compliment for ${targetLabel}`, embed: { title: `Compliment · ${targetLabel}`, description: line, color: 0x22c55e }, text: line };
  }

  if (name === 'pickup') {
    const prefix = args.target ? `Hey ${target} — ` : '';
    const line = prefix + pick(PICKUPS);
    return { ok: true, name, title: 'Pickup Line', embed: { title: args.target ? `Pickup Line · ${targetLabel}` : 'Pickup Line', description: line, color: 0xec4899 }, text: line };
  }

  if (name === 'wouldyourather') {
    const [a, b] = pick(WOULD_YOU_RATHER);
    const desc = `1️⃣ ${a}\n\n2️⃣ ${b}`;
    return {
      ok: true,
      name,
      title: 'Would You Rather',
      embed: { title: 'Would You Rather', description: desc, color: 0x5865f2, footer: 'React 1️⃣ or 2️⃣ to vote' },
      reactions: ['1️⃣', '2️⃣'],
      text: `Would you rather:\n1. ${a}\n2. ${b}`,
    };
  }

  if (name === 'truthordare') {
    const requested = args.mode || 'random';
    const type = requested === 'truth' ? 'truth' : requested === 'dare' ? 'dare' : pick(['truth', 'dare']);
    const prompt = type === 'truth' ? pick(TRUTHS) : pick(DARES);
    const label = type === 'truth' ? 'Truth' : 'Dare';
    return { ok: true, name, title: label, embed: { title: label, description: prompt, color: type === 'truth' ? 0x06b6d4 : 0xf59e0b }, text: `${label}: ${prompt}` };
  }

  if (name === 'neverhavei') {
    const line = pick(NEVER_HAVE_I);
    return { ok: true, name, title: 'Never Have I Ever', embed: { title: 'Never Have I Ever', description: line, color: 0x5865f2, footer: 'React ✅ if you have, ❌ if not' }, reactions: ['✅', '❌'], text: line };
  }

  if (name === 'trivia') {
    let q;
    const catParam = /^\d+$/.test(String(args.category || '')) ? `&category=${args.category}` : '';
    try {
      const data = await getJson(`https://opentdb.com/api.php?amount=1&type=multiple${catParam}`, 5000);
      const item = data?.results?.[0];
      if (item) {
        q = {
          category: decodeHtml(item.category),
          question: decodeHtml(item.question),
          correct: decodeHtml(item.correct_answer),
          wrong: item.incorrect_answers.map(decodeHtml),
        };
      }
    } catch {}
    if (!q) q = pick(FALLBACK_TRIVIA);
    const options = [q.correct, ...q.wrong].sort(() => Math.random() - 0.5);
    const letters = ['A', 'B', 'C', 'D'];
    const answerLetter = letters[options.indexOf(q.correct)];
    const formattedOptions = options.map((o, idx) => `**${letters[idx]}.** ${o}`).join('\n');
    return {
      ok: true,
      name,
      title: `Trivia · ${q.category}`,
      reveal: `${answerLetter}. ${q.correct}`,
      embed: {
        title: `Trivia · ${q.category}`,
        description: `${q.question}\n\n${formattedOptions}\n\nAnswer: ||${answerLetter}. ${q.correct}||`,
        color: 0x5865f2,
      },
      text: `${q.question}\n${options.map((o, idx) => `${letters[idx]}. ${o}`).join('\n')}`,
    };
  }

  if (name === 'showerthought') {
    const line = pick(SHOWER_THOUGHTS);
    return { ok: true, name, title: 'Shower Thought', embed: { title: 'Shower Thought', description: line, color: 0x06b6d4 }, text: line };
  }

  if (name === 'quote') {
    const [q, by] = pick(QUOTES);
    return { ok: true, name, title: 'Quote', embed: { title: 'Quote', description: `${q}\n— ${by}`, color: 0x5865f2 }, text: `${q} — ${by}` };
  }

  if (name === 'fact') {
    let text;
    try {
      const data = await getJson('https://uselessfacts.jsph.pl/api/v2/facts/random?language=en', 4500);
      text = data?.text;
    } catch {}
    if (!text) text = pick(FALLBACK_FACTS);
    return { ok: true, name, title: 'Random Fact', embed: { title: 'Random Fact', description: text, color: 0x22c55e }, text };
  }

  if (name === 'advice') {
    let text;
    try {
      const data = await getJson('https://api.adviceslip.com/advice', 4500);
      text = data?.slip?.advice;
    } catch {}
    if (!text) text = pick(FALLBACK_ADVICE);
    return { ok: true, name, title: 'Life Advice', embed: { title: 'Advice', description: text, color: 0x22c55e }, text };
  }

  if (name === 'define') {
    const word = String(args.word || '').trim().toLowerCase().replace(/[^a-z\s-]/g, '').slice(0, 50);
    if (!word) return { ok: false, error: 'Enter an English word first.' };
    try {
      const data = await getJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, 5000);
      const entry = data?.[0];
      const meaning = entry?.meanings?.[0];
      const def = meaning?.definitions?.[0];
      if (!def) throw new Error('Not found');
      const desc = `**${meaning.partOfSpeech || 'word'}**\n${def.definition}${def.example ? `\n\nExample: *"${def.example}"*` : ''}`;
      return { ok: true, name, title: entry.word, embed: { title: `Definition · ${entry.word}`, description: desc, color: 0x5865f2 }, text: `${entry.word} (${meaning.partOfSpeech}): ${def.definition}` };
    } catch {
      return { ok: false, error: `No definition found for "${word}".` };
    }
  }

  if (name === '8ball') {
    const question = String(args.question || '').trim().slice(0, 200);
    if (!question) return { ok: false, error: 'Ask a question first.' };
    const answer = pick(EIGHT_BALL);
    return {
      ok: true,
      name,
      title: 'Magic 8 Ball',
      embed: { title: 'Magic 8 Ball', color: 0x5865f2, fields: [{ name: 'Question', value: question }, { name: 'Answer', value: answer }] },
      text: `Q: ${question}\nA: ${answer}`,
    };
  }

  if (name === 'magicconch') {
    const question = String(args.question || '').trim().slice(0, 200);
    if (!question) return { ok: false, error: 'Ask a question first.' };
    const answer = pick(CONCH_ANSWERS);
    return {
      ok: true,
      name,
      title: 'Magic Conch',
      embed: { title: 'Magic Conch Shell', color: 0x06b6d4, fields: [{ name: 'Question', value: question }, { name: 'Verdict', value: answer }] },
      text: `Q: ${question}\nShell: ${answer}`,
    };
  }

  if (name === 'coinflip') {
    const result = pick(['Heads', 'Tails']);
    return { ok: true, name, title: 'Coin Flip', text: `🪙 **${result}**!` };
  }

  if (name === 'dice') {
    const sides = Math.max(2, Math.min(1000, Math.floor(Number(args.sides) || 6)));
    const roll = 1 + Math.floor(Math.random() * sides);
    return { ok: true, name, title: 'Dice Roll', text: `🎲 You rolled **${roll}** (1–${sides})` };
  }

  if (name === 'rps') {
    const moves = ['rock', 'paper', 'scissors'];
    const you = String(args.move || '').toLowerCase();
    if (!moves.includes(you)) return { ok: false, error: 'Pick rock, paper, or scissors.' };
    const me = pick(moves);
    const diff = (moves.indexOf(you) - moves.indexOf(me) + 3) % 3;
    const outcome = ['Draw!', 'You win!', 'I win!'][diff];
    return { ok: true, name, title: 'Rock Paper Scissors', text: `You: **${you}** · Me: **${me}** — **${outcome}**` };
  }

  if (name === 'choose') {
    const options = splitList(args.options);
    if (options.length < 2) return { ok: false, error: 'Give at least two choices separated by commas.' };
    return { ok: true, name, title: 'Choice', text: `I choose **${pick(options)}**` };
  }

  if (name === 'poll') {
    const question = String(args.question || '').trim().slice(0, 200);
    const options = splitList(args.options).slice(0, 10);
    if (!question) return { ok: false, error: 'Enter a poll question.' };
    if (options.length < 2) return { ok: false, error: 'Give 2 to 10 choices separated by commas.' };
    return {
      ok: true,
      name,
      title: 'Poll',
      poll: { question, options: options.map(o => o.slice(0, 55)) },
      text: `Poll: ${question}\n${options.map((o, idx) => `${idx + 1}. ${o}`).join('\n')}`,
    };
  }

  if (name === 'ship') {
    const first = String(args.first || '').trim().slice(0, 50);
    const second = String(args.second || '').trim().slice(0, 50);
    const firstLabel = resolveLabel(first, labels.first);
    const secondLabel = resolveLabel(second, labels.second);
    if (!first || !second) return { ok: false, error: 'Select two people to ship.' };
    const ordered = [firstLabel.toLowerCase(), secondLabel.toLowerCase()].sort().join(':');
    const score = deterministicScore(ordered);
    const verdict = score >= 90 ? 'Soulmates. Book the venue.'
      : score >= 70 ? 'Serious chemistry going on here.'
      : score >= 50 ? 'Could work with good playlists and snacks.'
      : score >= 25 ? 'Better as teammates than soulmates.'
      : 'Pure chaos. Keep them in separate channels.';
    const combined = shipName(firstLabel, secondLabel);
    const desc = `${first} + ${second} → **${combined}**\n\n\`${progressBar(score)}\` **${score}%**\n${verdict}`;
    return { ok: true, name, title: `Ship · ${combined}`, embed: { title: `${combined} — ${score}%`, description: desc, color: score >= 70 ? 0xec4899 : 0x5865f2 }, text: `${combined}: ${score}% — ${verdict}` };
  }

  if (name === 'rate') {
    const thing = String(args.thing || '').trim().slice(0, 100);
    if (!thing) return { ok: false, error: 'Tell me what to rate.' };
    const score = deterministicScore(`rate:${thing}`);
    const stars = Math.max(0, Math.min(10, Math.round(score / 10)));
    const note = stars >= 9 ? 'Certified masterpiece.'
      : stars >= 7 ? 'Honestly pretty solid.'
      : stars >= 5 ? 'Aggressively average.'
      : stars >= 3 ? 'Needs a patch update.'
      : 'Uninstall immediately.';
    return { ok: true, name, title: 'Rating', text: `I rate **${thing}** a **${stars}/10** — ${note}` };
  }

  if (name === 'vibe') {
    const score = Math.floor(Math.random() * 101);
    const aura = pick(['Electric Cobalt', 'Midnight Emerald', 'Amber Chaos', 'Sleep-Deprived Silver', 'Solar Gold', 'Unbothered Violet']);
    const mood = score >= 80 ? 'Peak energy' : score >= 55 ? 'Cruising nicely' : score >= 30 ? 'Running on caffeine' : 'Needs a nap & snacks';
    return {
      ok: true,
      name,
      title: `Vibe Check · ${targetLabel}`,
      embed: {
        title: `Vibe Check · ${targetLabel}`,
        color: pickColor(),
        description: `\`${progressBar(score)}\` **${score}%**\nAura: ${aura}\nStatus: ${mood}`,
      },
      text: `${target}: ${score}% vibe · ${aura} · ${mood}`,
    };
  }

  if (name === 'slots') {
    const a = pick(SLOT_SYMBOLS);
    const b = pick(SLOT_SYMBOLS);
    const c = pick(SLOT_SYMBOLS);
    let verdict = 'No match — spin again!';
    if (a === b && b === c) verdict = a === '7️⃣' ? 'MEGA JACKPOT!!!' : 'JACKPOT! Three of a kind!';
    else if (a === b || b === c || a === c) verdict = 'Nice! Double match!';
    return {
      ok: true,
      name,
      title: 'Slots',
      embed: { title: 'Slot Machine', description: `**[ ${a} | ${b} | ${c} ]**\n\n${verdict}`, color: a === b && b === c ? 0x22c55e : 0xf59e0b },
      text: `[ ${a} | ${b} | ${c} ] — ${verdict}`,
    };
  }

  if (name === 'mock') {
    const input = String(args.text || '').trim().slice(0, 300);
    if (!input) return { ok: false, error: 'Type some text first.' };
    return { ok: true, name, title: 'Mock Case', text: mockCase(input) };
  }

  if (name === 'clap') {
    const input = String(args.text || '').trim().slice(0, 300);
    if (!input) return { ok: false, error: 'Type some text first.' };
    return { ok: true, name, title: 'Clap Text', text: input.split(/\s+/).join(' 👏 ') + ' 👏' };
  }

  if (name === 'reverse') {
    const input = String(args.text || '').trim().slice(0, 300);
    if (!input) return { ok: false, error: 'Type some text first.' };
    return { ok: true, name, title: 'Reversed', text: [...input].reverse().join('') };
  }

  if (name === 'owoify') {
    const input = String(args.text || '').trim().slice(0, 300);
    if (!input) return { ok: false, error: 'Type some text first.' };
    return { ok: true, name, title: 'OwOified', text: owoify(input) };
  }

  if (name === 'emojify') {
    const input = String(args.text || '').trim().slice(0, 80);
    if (!input) return { ok: false, error: 'Type some text first.' };
    return { ok: true, name, title: 'Emojified', text: emojify(input) };
  }

  if (name === 'password') {
    const pw = generatePassword(args.length);
    return { ok: true, name, title: 'Generated Password', ephemeral: true, text: pw };
  }

  // Sticker info & saved sticker vault
  if (name === 'stickerinfo') {
    const info = await resolveSticker({
      query: args.query,
      client: context.client,
      guild: context.guild,
      channelId: context.channelId,
      lastStickers: context.lastStickers,
      config,
    });
    if (!info) {
      return { ok: false, error: args.query ? `Could not find a sticker matching "${args.query}". Try a numeric sticker ID.` : 'No recent sticker found in this channel. Paste a sticker ID or name.' };
    }
    const wantSave = args.save === 'yes' || args.save === true;
    if (wantSave) saveStickerToVault(info, config, save);

    const fields = [
      { name: 'ID', value: `\`${info.id}\`` },
      { name: 'Format', value: info.formatName },
    ];
    if (info.tags) fields.push({ name: 'Tag', value: info.tags });
    if (info.description) fields.push({ name: 'Description', value: info.description });
    if (info.guildName) fields.push({ name: 'Server', value: info.guildName });
    if (wantSave) fields.push({ name: 'Vault', value: 'Saved to bot sticker vault' });

    const note = info.isLottie
      ? 'This sticker uses Lottie (vector JSON) format and cannot be directly converted to PNG by Discord\'s CDN.'
      : 'PNG preview & download ready below.';

    return {
      ok: true,
      name,
      title: `Sticker · ${info.name}`,
      sticker: info,
      downloadUrl: info.isLottie ? null : `/api/sticker/png?id=${encodeURIComponent(info.id)}&name=${encodeURIComponent(safeFilename(info.name))}`,
      embed: {
        title: `Sticker · ${info.name}`,
        description: note,
        image: info.pngUrl || undefined,
        color: 0x5865f2,
        fields,
        footer: info.isLottie ? 'Lottie JSON sticker' : 'Static PNG · 512px',
      },
      text: `${info.name} (ID: ${info.id}, ${info.formatName})${info.pngUrl ? `\nPNG: ${info.pngUrl}` : ''}`,
    };
  }

  if (name === 'savedstickers') {
    const list = Array.isArray(config?.savedStickers) ? config.savedStickers : [];
    if (!list.length) {
      return { ok: true, name, title: 'Saved Stickers', text: 'No stickers saved yet. Run `/stickerinfo save:yes` or save one in the Stickers tab!' };
    }
    const lines = list.slice(0, 20).map(s => `**${s.name}** (\`${s.id}\`) · ${s.formatName}`);
    return {
      ok: true,
      name,
      title: `Saved Stickers (${list.length})`,
      embed: {
        title: `Saved Stickers (${list.length})`,
        description: lines.join('\n'),
        thumbnail: list[0]?.pngUrl || undefined,
        color: 0x5865f2,
        footer: 'View, download PNGs, and send them from the Stickers tab',
      },
      text: lines.join('\n'),
    };
  }

  // Extra Fun Commands
  if (name === 'dadjoke') {
    const j = await getSmartJoke('dad');
    return { ok: true, name, title: 'Dad Joke', source: j.source, embed: { title: 'Dad Joke', description: j.text, color: pickColor(), footer: j.source }, text: j.text };
  }

  if (name === 'rizz') {
    const score = deterministicScore(`rizz:${targetLabel}:${new Date().toISOString().slice(0, 10)}`);
    const tier = score >= 90 ? 'Unstoppable. Please share the tutorial.'
      : score >= 70 ? 'Smooth operator energy.'
      : score >= 45 ? 'Works occasionally if they laugh easily.'
      : score >= 20 ? 'Needs a patch update and a haircut.'
      : 'Negative rizz detected. Abort mission.';
    return {
      ok: true,
      name,
      title: `Rizz Check · ${targetLabel}`,
      embed: { title: `Rizz Check · ${targetLabel}`, description: `\`${progressBar(score)}\` **${score}%**\n${tier}`, color: score >= 70 ? 0xec4899 : 0x5865f2 },
      text: `${target}'s rizz today: ${score}% — ${tier}`,
    };
  }

  if (name === 'aura') {
    const actText = String(args.action || '').trim().slice(0, 140);
    const positive = Math.random() < 0.5;
    const verdict = pick(positive ? AURA_GOOD : AURA_BAD);
    const desc = actText ? `**Action:** ${actText}\n\n${verdict}` : verdict;
    return {
      ok: true,
      name,
      title: 'Aura Check',
      embed: { title: positive ? 'Aura Gained' : 'Aura Lost', description: desc, color: positive ? 0x22c55e : 0xef4444 },
      text: actText ? `"${actText}" → ${verdict}` : verdict,
    };
  }

  if (name === 'fortune') {
    const line = pick(FORTUNES);
    const nums = Array.from({ length: 6 }, () => 1 + Math.floor(Math.random() * 69)).sort((a, b) => a - b);
    return {
      ok: true,
      name,
      title: 'Fortune Cookie',
      embed: { title: 'Fortune Cookie', description: `${line}\n\nLucky numbers: \`${nums.join(' · ')}\``, color: 0xf59e0b },
      text: `${line} (Lucky numbers: ${nums.join(', ')})`,
    };
  }

  if (name === 'excuse') {
    const line = pick(EXCUSES);
    return { ok: true, name, title: 'Excuse Generator', embed: { title: 'Fresh Excuse', description: line, color: 0x06b6d4 }, text: line };
  }

  if (name === 'hottake') {
    const line = pick(HOT_TAKES);
    return {
      ok: true,
      name,
      title: 'Hot Take',
      embed: { title: 'Hot Take', description: line, color: 0xef4444, footer: 'React 👍 Agree or 👎 Disagree' },
      reactions: ['👍', '👎'],
      text: `Hot take: ${line}`,
    };
  }

  if (name === 'rank') {
    const items = splitList(args.items).slice(0, 8);
    if (items.length < 2) return { ok: false, error: 'Enter at least 2 comma-separated items to rank.' };
    const tiers = ['S', 'A', 'B', 'C', 'D', 'F'];
    const buckets = Object.fromEntries(tiers.map(t => [t, []]));
    for (const item of items) buckets[pick(tiers)].push(item);
    const lines = tiers.filter(t => buckets[t].length).map(t => `**${t} Tier:** ${buckets[t].join(', ')}`);
    return { ok: true, name, title: 'Tier List', embed: { title: 'Completely Unbiased Tier List', description: lines.join('\n'), color: pickColor() }, text: lines.join('\n') };
  }

  if (name === 'color') {
    const raw = String(args.hex || '').trim().replace(/^#/, '');
    const hex = /^[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : crypto.randomBytes(3).toString('hex');
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const hsl = rgbToHsl(r, g, b);
    const swatch = `https://singlecolorimage.com/get/${hex}/240x120`;
    return {
      ok: true,
      name,
      title: `#${hex.toUpperCase()}`,
      embed: {
        title: `Color · #${hex.toUpperCase()}`,
        color: parseInt(hex, 16),
        image: swatch,
        fields: [
          { name: 'HEX', value: `\`#${hex.toUpperCase()}\`` },
          { name: 'RGB', value: `\`rgb(${r}, ${g}, ${b})\`` },
          { name: 'HSL', value: `\`${hsl}\`` },
        ],
      },
      text: `#${hex.toUpperCase()} | rgb(${r}, ${g}, ${b}) | ${hsl}`,
    };
  }

  if (name === 'morse') {
    const input = String(args.text || '').trim().slice(0, 200);
    if (!input) return { ok: false, error: 'Type text or Morse code first.' };
    const out = toOrFromMorse(input);
    if (!out) return { ok: false, error: 'Could not convert that input.' };
    return { ok: true, name, title: 'Morse Code', embed: { title: 'Morse Converter', description: `\`${out}\``, color: 0x5865f2 }, text: out };
  }

  if (name === 'vaporwave') {
    const input = String(args.text || '').trim().slice(0, 200);
    if (!input) return { ok: false, error: 'Type some text first.' };
    return { ok: true, name, title: 'Vaporwave', text: toVaporwave(input) };
  }

  if (name === 'scramble') {
    const entry = pick(SCRAMBLE_WORDS);
    let scrambled = entry.word;
    for (let k = 0; k < 6 && scrambled === entry.word; k++) {
      scrambled = [...entry.word].sort(() => Math.random() - 0.5).join('');
    }
    return {
      ok: true,
      name,
      title: 'Word Scramble',
      reveal: entry.word,
      embed: {
        title: 'Word Scramble',
        description: `Unscramble: **\`${scrambled}\`**\nHint: ${entry.hint}\n\nAnswer: ||${entry.word}||`,
        color: 0x5865f2,
      },
      text: `Unscramble: ${scrambled} (Hint: ${entry.hint})`,
    };
  }

  if (name === 'redflag') {
    const red = pick(RED_FLAGS);
    const green = pick(GREEN_FLAGS);
    return {
      ok: true,
      name,
      title: `Flags · ${targetLabel}`,
      embed: {
        title: `Flags · ${targetLabel}`,
        color: 0xec4899,
        fields: [
          { name: 'Red Flag', value: red },
          { name: 'Green Flag', value: green },
        ],
      },
      text: `${target}\nRed flag: ${red}\nGreen flag: ${green}`,
    };
  }

  if (name === 'timestamp') {
    const mins = Number(args.minutes);
    if (!Number.isFinite(mins) || mins < -525600 || mins > 525600) {
      return { ok: false, error: 'Enter minutes between -525600 and 525600.' };
    }
    const unix = Math.floor((Date.now() + Math.round(mins) * 60_000) / 1000);
    const label = String(args.label || '').trim().slice(0, 60);
    const lines = [
      label ? `**${label}**` : null,
      `Relative: \`<t:${unix}:R>\` → <t:${unix}:R>`,
      `Full: \`<t:${unix}:F>\` → <t:${unix}:F>`,
      `Short time: \`<t:${unix}:t>\` → <t:${unix}:t>`,
    ].filter(Boolean);
    return {
      ok: true,
      name,
      title: 'Discord Timestamp',
      embed: { title: 'Discord Timestamp', description: lines.join('\n'), color: 0x5865f2 },
      text: `<t:${unix}:R> (<t:${unix}:F>)`,
    };
  }

  if (name === 'wheel') {
    const items = splitList(args.options).slice(0, 20);
    if (items.length < 2) return { ok: false, error: 'Enter at least 2 comma-separated choices.' };
    const winner = pick(items);
    const others = items.filter(x => x !== winner);
    const near = others.length ? pick(others) : null;
    const desc = [
      `Spinning ${items.length} slices...`,
      near ? `Tick... tick... barely passed **${near}**!` : '',
      `\nWinner: **${winner}**`,
    ].filter(Boolean).join('\n');
    return { ok: true, name, title: 'Spin Wheel', embed: { title: 'Wheel Winner', description: desc, color: 0xf59e0b }, text: `Wheel landed on: ${winner}` };
  }

  if (name === 'teamgen') {
    const list = splitList(args.names).slice(0, 36);
    if (list.length < 2) return { ok: false, error: 'Enter at least 2 comma-separated names.' };
    const teamCount = Math.min(Math.max(2, Number(args.teams) || 2), Math.min(6, list.length));
    const shuffled = [...list];
    for (let k = shuffled.length - 1; k > 0; k--) {
      const j = Math.floor(Math.random() * (k + 1));
      [shuffled[k], shuffled[j]] = [shuffled[j], shuffled[k]];
    }
    const groups = Array.from({ length: teamCount }, () => []);
    shuffled.forEach((p, idx) => groups[idx % teamCount].push(p));
    const fields = groups.map((g, idx) => ({ name: `Team ${idx + 1} (${g.length})`, value: g.join(', ') }));
    return {
      ok: true,
      name,
      title: `${teamCount} Random Teams`,
      embed: { title: `Generated ${teamCount} Teams`, color: 0x22c55e, fields },
      text: fields.map(f => `${f.name}: ${f.value}`).join('\n'),
    };
  }

  if (name === 'bracket') {
    const list = splitList(args.players).slice(0, 16);
    if (list.length < 4) return { ok: false, error: 'Enter at least 4 comma-separated players.' };
    const shuffled = [...list];
    for (let k = shuffled.length - 1; k > 0; k--) {
      const j = Math.floor(Math.random() * (k + 1));
      [shuffled[k], shuffled[j]] = [shuffled[j], shuffled[k]];
    }
    const matches = [];
    for (let k = 0; k < shuffled.length; k += 2) {
      const a = shuffled[k];
      const b = shuffled[k + 1];
      matches.push(b ? `Match ${matches.length + 1}: **${a}** vs **${b}**` : `Match ${matches.length + 1}: **${a}** *(bye)*`);
    }
    return {
      ok: true,
      name,
      title: 'Tournament Bracket',
      embed: { title: `Round 1 Matchups (${list.length} players)`, description: matches.join('\n'), color: 0x5865f2 },
      text: matches.join('\n').replace(/\*\*/g, ''),
    };
  }

  if (name === 'countdown') {
    const raw = String(args.date || '').trim();
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return { ok: false, error: 'Use YYYY-MM-DD format (e.g. 2027-01-01).' };
    const target = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    if (Number.isNaN(target.getTime())) return { ok: false, error: 'That is not a valid calendar date.' };
    const diffMs = target.getTime() - Date.now();
    const abs = Math.abs(diffMs);
    const days = Math.floor(abs / 86_400_000);
    const hours = Math.floor((abs % 86_400_000) / 3_600_000);
    const mins = Math.floor((abs % 3_600_000) / 60_000);
    const label = String(args.event || raw).trim().slice(0, 60);
    const unix = Math.floor(target.getTime() / 1000);
    const summary = diffMs >= 0
      ? `**${days}d ${hours}h ${mins}m** left until **${label}** (<t:${unix}:R>)`
      : `**${label}** was **${days}d ${hours}h ${mins}m** ago (<t:${unix}:R>)`;
    return {
      ok: true,
      name,
      title: `Countdown · ${label}`,
      embed: { title: `Countdown · ${label}`, description: summary, color: diffMs >= 0 ? 0x06b6d4 : 0xf59e0b },
      text: summary.replace(/\*\*/g, ''),
    };
  }

  if (name === 'tip') {
    const bill = Number(String(args.bill || '').replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(bill) || bill <= 0 || bill > 1_000_000) return { ok: false, error: 'Enter a valid positive bill amount.' };
    const pct = Math.min(100, Math.max(0, Number.isFinite(Number(args.percent)) && args.percent !== null && args.percent !== '' ? Number(args.percent) : 15));
    const people = Math.min(50, Math.max(1, Math.round(Number(args.people) || 1)));
    const tipAmt = bill * (pct / 100);
    const total = bill + tipAmt;
    const each = total / people;
    const fmt = v => `$${v.toFixed(2)}`;
    return {
      ok: true,
      name,
      title: 'Tip & Bill Splitter',
      embed: {
        title: 'Tip & Bill Splitter',
        color: 0x22c55e,
        fields: [
          { name: 'Bill', value: fmt(bill) },
          { name: `Tip (${pct}%)`, value: fmt(tipAmt) },
          { name: 'Total', value: fmt(total) },
          { name: `Per Person (${people})`, value: fmt(each) },
        ],
      },
      text: `Bill ${fmt(bill)} + ${pct}% tip (${fmt(tipAmt)}) = ${fmt(total)} | ${fmt(each)} each (${people})`,
    };
  }

  if (name === 'caesar') {
    const input = String(args.text || '').slice(0, 200);
    if (!input) return { ok: false, error: 'Type some text first.' };
    const rawShift = Math.min(25, Math.max(1, Math.round(Number(args.shift) || 3)));
    const shift = args.mode === 'decode' ? (26 - rawShift) % 26 : rawShift;
    const out = input.replace(/[a-zA-Z]/g, ch => {
      const base = ch <= 'Z' ? 65 : 97;
      return String.fromCharCode(((ch.charCodeAt(0) - base + shift) % 26) + base);
    });
    return {
      ok: true,
      name,
      title: `Caesar Cipher (${args.mode === 'decode' ? 'Decode' : 'Encode'} ${rawShift})`,
      embed: { title: `Caesar Cipher · shift ${rawShift}`, description: `\`${out}\``, color: 0x5865f2 },
      text: out,
    };
  }

  if (name === 'wordstats') {
    const input = String(args.text || '').trim().slice(0, 1000);
    if (!input) return { ok: false, error: 'Paste some text to analyze.' };
    const words = input.split(/\s+/).filter(Boolean).length;
    const chars = input.length;
    const charsNoSpace = input.replace(/\s+/g, '').length;
    const sentences = (input.match(/[.!?]+/g) || []).length || 1;
    const readSec = Math.max(1, Math.round((words / 220) * 60));
    const readStr = readSec >= 60 ? `${Math.floor(readSec / 60)}m ${readSec % 60}s` : `${readSec}s`;
    return {
      ok: true,
      name,
      title: 'Word Stats',
      embed: {
        title: 'Text Analysis',
        color: 0x06b6d4,
        fields: [
          { name: 'Words', value: String(words) },
          { name: 'Characters', value: `${chars} (${charsNoSpace} no spaces)` },
          { name: 'Sentences', value: String(sentences) },
          { name: 'Read time', value: `~${readStr}` },
        ],
      },
      text: `${words} words · ${chars} chars (${charsNoSpace} no spaces) · ${sentences} sentences · ~${readStr} read`,
    };
  }

  if (name === 'hash') {
    const input = String(args.text || '').slice(0, 500);
    if (!input) return { ok: false, error: 'Enter text to hash.' };
    const algo = ['sha256', 'sha1', 'md5'].includes(args.algo) ? args.algo : 'sha256';
    const digest = crypto.createHash(algo).update(input, 'utf8').digest('hex');
    return {
      ok: true,
      name,
      title: `${algo.toUpperCase()} Hash`,
      embed: { title: `${algo.toUpperCase()} Checksum`, description: `\`${digest}\``, color: 0x5865f2 },
      text: digest,
    };
  }

  if (name === 'base64') {
    const input = String(args.text || '').slice(0, 500);
    if (!input) return { ok: false, error: 'Enter text first.' };
    const mode = args.mode === 'decode' ? 'decode' : 'encode';
    let out = '';
    if (mode === 'encode') {
      out = Buffer.from(input, 'utf8').toString('base64');
    } else {
      const cleaned = input.replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) {
        return { ok: false, error: 'That does not look like valid Base64.' };
      }
      out = Buffer.from(cleaned, 'base64').toString('utf8');
    }
    return {
      ok: true,
      name,
      title: `Base64 ${mode === 'decode' ? 'Decoded' : 'Encoded'}`,
      embed: { title: `Base64 ${mode === 'decode' ? 'Decode' : 'Encode'}`, description: `\`${out.slice(0, 1500)}\``, color: 0x5865f2 },
      text: out,
    };
  }

  if (name === 'emojiinfo') {
    const raw = String(args.emoji || '').trim();
    if (!raw) return { ok: false, error: 'Enter a custom emoji (<:name:id>, :name:, or ID).' };
    let id = '', ename = '', animated = false;
    const full = raw.match(/^<(a?):([a-zA-Z0-9_~]{1,64}):(\d{15,22})>$/);
    const pair = raw.match(/^([a-zA-Z0-9_~]{1,64}):(\d{15,22})$/);
    if (full) { animated = full[1] === 'a'; ename = full[2]; id = full[3]; }
    else if (pair) { ename = pair[1]; id = pair[2]; }
    else if (/^\d{15,22}$/.test(raw)) { id = raw; }
    else {
      const needle = raw.replace(/^:|:$/g, '').toLowerCase();
      const found = guild?.emojis?.cache?.find(e => e.name?.toLowerCase() === needle)
        || client?.emojis?.cache?.find(e => e.name?.toLowerCase() === needle);
      if (!found) return { ok: false, error: `Could not find custom emoji "${raw}". Paste <:name:id> or its ID.` };
      id = found.id; ename = found.name; animated = Boolean(found.animated);
    }
    const cached = guild?.emojis?.cache?.get(id) || client?.emojis?.cache?.get(id);
    if (cached) { ename = ename || cached.name; animated = animated || Boolean(cached.animated); }
    const ext = animated ? 'gif' : 'png';
    const url = `https://cdn.discordapp.com/emojis/${id}.${ext}?size=256&quality=lossless`;
    return {
      ok: true,
      name,
      title: `Emoji · ${ename || id}`,
      embed: {
        title: `Emoji · ${ename ? `:${ename}:` : id}`,
        color: 0x5865f2,
        thumbnail: url,
        fields: [
          { name: 'ID', value: `\`${id}\`` },
          { name: 'Type', value: animated ? 'Animated GIF' : 'Static PNG' },
          { name: 'Direct URL', value: url },
        ],
      },
      text: `${ename ? `:${ename}:` : id} (${id}) — ${url}`,
    };
  }

  if (name === 'bmi') {
    const w = Number(String(args.weight_kg || '').replace(/[^0-9.]/g, ''));
    const hCm = Number(String(args.height_cm || '').replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(w) || w < 15 || w > 400) return { ok: false, error: 'Enter weight in kg between 15 and 400.' };
    if (!Number.isFinite(hCm) || hCm < 80 || hCm > 260) return { ok: false, error: 'Enter height in cm between 80 and 260.' };
    const h = hCm / 100;
    const bmi = w / (h * h);
    const cat = bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Normal range' : bmi < 30 ? 'Overweight' : 'Obese range';
    return {
      ok: true,
      name,
      title: `BMI · ${bmi.toFixed(1)}`,
      embed: {
        title: `BMI Result · ${bmi.toFixed(1)}`,
        color: bmi < 25 && bmi >= 18.5 ? 0x22c55e : 0xf59e0b,
        fields: [
          { name: 'Weight', value: `${w} kg` },
          { name: 'Height', value: `${hCm} cm` },
          { name: 'Category', value: cat },
        ],
        footer: 'Informational estimate only — not medical advice.',
      },
      text: `BMI ${bmi.toFixed(1)} (${cat})`,
    };
  }

  return { ok: false, error: `Command "/${name}" runs inside Discord only.` };
}

function toDiscordEmbed(e) {
  const emb = new EmbedBuilder().setColor(e.color || pickColor());
  if (e.title) emb.setTitle(String(e.title).slice(0, 256));
  if (e.description) emb.setDescription(String(e.description).slice(0, 4096));
  if (e.url) emb.setURL(e.url);
  if (e.image) emb.setImage(e.image);
  if (e.thumbnail) emb.setThumbnail(e.thumbnail);
  if (e.footer) emb.setFooter({ text: String(e.footer).slice(0, 2048) });
  if (Array.isArray(e.fields)) emb.addFields(e.fields.slice(0, 25).map(f => ({ name: String(f.name).slice(0, 256), value: String(f.value).slice(0, 1024) })));
  return emb;
}

function detectImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) return { ext: 'png', mime: 'image/png' };
  const ascii6 = buf.subarray(0, 6).toString('ascii');
  if (ascii6 === 'GIF87a' || ascii6 === 'GIF89a') return { ext: 'gif', mime: 'image/gif' };
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}

async function downloadImageAttachment(url, baseName = 'image') {
  if (!isImageUrl(url)) return null;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'DiscordAFKBot/1.0 (https://discord.com)',
        'Accept': 'image/*,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return null;
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.startsWith('image/') && !ct.startsWith('application/octet-stream')) return null;
    const maxBytes = 7.5 * 1024 * 1024;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 100 || buffer.length > maxBytes) return null;
    const detected = detectImageType(buffer);
    if (!detected) return null;
    const filename = `${safeFilename(baseName || 'image')}.${detected.ext}`;
    return { buffer, filename, contentType: detected.mime };
  } catch {
    return null;
  }
}

async function buildImageEmbedPayload(result) {
  if (!result?.embed?.image) return null;
  const file = await downloadImageAttachment(result.embed.image, result.name || 'image');
  if (!file) return null;
  const emb = toDiscordEmbed({ ...result.embed, image: `attachment://${file.filename}` });
  const attachment = new AttachmentBuilder(file.buffer, { name: file.filename });
  return { content: '', embeds: [emb], files: [attachment], allowedMentions: { parse: [] } };
}

const cooldown = new Map();

async function buildStickerReplyPayload(info, savedNote = false) {
  const fields = [
    { name: 'ID', value: `\`${info.id}\`` },
    { name: 'Format', value: info.formatName },
  ];
  if (info.tags) fields.push({ name: 'Tag', value: info.tags });
  if (info.description) fields.push({ name: 'Description', value: info.description });
  if (info.guildName) fields.push({ name: 'Server', value: info.guildName });
  if (savedNote) fields.push({ name: 'Vault', value: 'Saved to bot sticker vault' });

  const emb = new EmbedBuilder()
    .setTitle(`Sticker · ${info.name}`)
    .setColor(0x5865f2)
    .addFields(fields);

  if (info.isLottie) {
    emb.setDescription('This sticker is a Lottie (JSON) vector animation, so Discord cannot serve it as a static PNG directly.');
    if (info.rawUrl) emb.addFields({ name: 'JSON URL', value: info.rawUrl });
    return { embeds: [emb], allowedMentions: { parse: [] } };
  }

  try {
    const file = await fetchStickerPngBuffer(info.id, info.name);
    emb.setImage(`attachment://${file.filename}`).setFooter({ text: 'Static PNG · 512px (right-click or tap to save)' });
    const attachment = new AttachmentBuilder(file.buffer, { name: file.filename });
    return { embeds: [emb], files: [attachment], allowedMentions: { parse: [] } };
  } catch {
    if (info.pngUrl) emb.setImage(info.pngUrl);
    emb.setFooter({ text: 'Static PNG link · 512px' });
    return { embeds: [emb], allowedMentions: { parse: [] } };
  }
}

async function handleContext(i, { config, save, trackCommand }) {
  if (i.commandName !== 'Sticker Info') return;
  if (trackCommand) trackCommand('stickerinfo');
  const stickers = [...(i.targetMessage?.stickers?.values() || [])];
  if (!stickers.length) {
    return i.reply({ content: 'That message does not have a sticker.', flags: MessageFlags.Ephemeral });
  }
  await i.deferReply();
  const s = stickers[0];
  const info = formatStickerInfo({ ...s, guildId: i.guildId, guildName: i.guild?.name });
  saveStickerToVault(info, config, save);
  const payload = await buildStickerReplyPayload(info, true);
  return i.editReply(payload);
}

const LOADING_MESSAGES = {
  cat: 'A random cat picture will appear in a bit 😺',
  dog: 'Fetching a very good doggo in a bit 🐶',
  shiba: 'Calling in a fluffy shiba right now 🐕',
  fox: 'Spotting a sneaky fox in the wild 🦊',
  duck: 'Waddling a fresh duck picture over 🦆',
  catboy: 'Grabbing a fresh catboy image in a bit 🐾',
  meme: 'Digging up a fresh meme for you 😂',
  joke: 'Warming up a punchline 🎤',
  dadjoke: 'Loading a peak dad joke 👓',
  roast: 'Preheating the roast grill 🔥',
  showerthought: 'Floating a late-night thought 🚿',
  quote: 'Finding a solid quote ✨',
  advice: 'Thinking up some questionable wisdom 🧭',
  trivia: 'Preparing a trivia question 🧠',
  fact: 'Checking the fun-fact vault 📚',
  define: 'Flipping through the dictionary 📖',
  slots: 'Spinning the reels... 🎰',
  '8ball': 'Shaking the magic 8 ball 🎱',
  magicconch: 'Consulting the Magic Conch 🐚',
  coinflip: 'Flipping a coin in the air... 🪙',
  dice: 'Rolling the dice... 🎲',
  wheel: 'Spinning the prize wheel... 🎡',
  teamgen: 'Shuffling players into fair teams... 🎲',
  bracket: 'Drawing up tournament matchups... 🏆',
  stickerinfo: 'Inspecting sticker and preparing PNG... 🖼️',
  savedstickers: 'Opening the saved sticker vault... 🗂️',
  emojiinfo: 'Pulling custom emoji details... 🔍',
  password: 'Generating a secure password... 🔐',
  hash: 'Computing checksum... 🔐',
  base64: 'Converting Base64... 🔤',
  caesar: 'Shifting letters... 🔐',
  countdown: 'Counting down the seconds... ⏳',
  tip: 'Crunching the bill split... 🧾',
  bmi: 'Calculating BMI... 📏',
  wordstats: 'Scanning your text... 📝',
  rank: 'Building your completely unbiased tier list... 📊',
  fortune: 'Cracking open a fortune cookie... 🥠',
  excuse: 'Inventing a wildly convincing excuse... 🤷',
  hottake: 'Grabbing a spicy hot take... 🌶️',
  color: 'Mixing that color swatch... 🎨',
  scramble: 'Scrambling a fresh word puzzle... 🔀',
  timestamp: 'Building Discord timestamps... 🕒',
};

function getLoadingText(name) {
  return LOADING_MESSAGES[name] || `Running /${name} — hang tight! ✨`;
}

async function handle(i, { config, save, snipes, lastStickers, trackCommand }) {
  const name = i.commandName;
  const nope = content => i.reply({ content, flags: MessageFlags.Ephemeral });

  if (Date.now() - (cooldown.get(i.user.id) || 0) < 2000) return nope('Slow down a little.');
  cooldown.set(i.user.id, Date.now());
  if (trackCommand) trackCommand(name);

  // Discord-only commands
  const user = i.options.getUser?.('user') || i.user;
  if (name === 'avatar') {
    const emb = new EmbedBuilder().setTitle(user.displayName).setColor(pickColor()).setImage(user.displayAvatarURL({ size: 512 }));
    return i.reply({ embeds: [emb] });
  }
  if (name === 'userinfo') {
    const emb = new EmbedBuilder().setTitle(user.displayName).setColor(pickColor()).setThumbnail(user.displayAvatarURL())
      .addFields(
        { name: 'Username', value: user.username },
        { name: 'Account created', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:D>` }
      );
    return i.reply({ embeds: [emb] });
  }
  if (name === 'serverinfo') {
    const emb = new EmbedBuilder().setTitle(i.guild.name).setColor(pickColor()).setThumbnail(i.guild.iconURL())
      .addFields(
        { name: 'Members', value: String(i.guild.memberCount) },
        { name: 'Created', value: `<t:${Math.floor(i.guild.createdTimestamp / 1000)}:D>` }
      );
    return i.reply({ embeds: [emb] });
  }
  if (name === 'channelinfo') {
    const ch = i.channel;
    const emb = new EmbedBuilder()
      .setTitle(`#${ch.name || 'channel'}`)
      .setColor(pickColor())
      .addFields(
        { name: 'ID', value: `\`${ch.id}\`` },
        { name: 'Created', value: ch.createdTimestamp ? `<t:${Math.floor(ch.createdTimestamp / 1000)}:D>` : 'Unknown' },
        { name: 'Slowmode', value: ch.rateLimitPerUser ? `${ch.rateLimitPerUser}s` : 'Off' },
        { name: 'NSFW', value: ch.nsfw ? 'Yes' : 'No' },
        ...(ch.topic ? [{ name: 'Topic', value: String(ch.topic).slice(0, 1024) }] : []),
      );
    return i.reply({ embeds: [emb], allowedMentions: { parse: [] } });
  }
  if (name === 'snipe') {
    const s = snipes?.get(i.channelId);
    if (!s) return nope('Nothing deleted recently in this channel.');
    const emb = new EmbedBuilder().setAuthor({ name: s.author, iconURL: s.avatar || undefined })
      .setDescription(s.text || '[attachment only]').setColor(0xf59e0b).setTimestamp(s.at);
    return i.reply({ embeds: [emb], allowedMentions: { parse: [] } });
  }
  if (name === 'afk') {
    const reason = (i.options.getString('reason') || 'AFK').slice(0, 200);
    (config.away ||= {})[`${i.guildId}:${i.user.id}`] = { reason, name: i.user.displayName, at: Date.now() };
    save();
    return i.reply({ content: `💤 ${i.user.displayName} is now AFK: ${reason}`, allowedMentions: { parse: [] } });
  }
  if (name === 'remindme') {
    config.reminders ||= [];
    if (config.reminders.filter(r => r.userId === i.user.id).length >= 5) return nope('You already have 5 reminders waiting.');
    const minutes = i.options.getInteger('minutes');
    const text = i.options.getString('about');
    config.reminders.push({
      id: crypto.randomUUID(),
      guildId: i.guildId,
      channelId: i.channelId,
      userId: i.user.id,
      userName: i.user.displayName,
      text,
      at: Date.now() + minutes * 60_000,
    });
    save();
    return i.reply({ content: `⏰ I will remind you in ${minutes} minute(s).`, allowedMentions: { parse: [] } });
  }
  if (name === 'ping') {
    return i.reply(`🏓 Pong! **${Math.round(i.client.ws.ping)} ms**`);
  }

  // Unified commands using executeLocal
  const args = {};
  const labels = {};
  const spec = COMMAND_SPECS.find(c => c.name === name);
  if (spec) {
    for (const opt of spec.options) {
      if (opt.type === 'integer') {
        args[opt.name] = i.options.getInteger(opt.name);
      } else if (opt.type === 'user') {
        const u = i.options.getUser(opt.name);
        if (u) {
          args[opt.name] = `<@${u.id}>`;
          const member = i.guild?.members?.cache?.get(u.id);
          labels[opt.name] = member?.displayName || u.globalName || u.displayName || u.username;
        } else {
          args[opt.name] = null;
        }
      } else {
        args[opt.name] = i.options.getString(opt.name);
      }
    }
  }

  const ephemeral = Boolean(spec?.ephemeral);
  await i.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  const loadingText = getLoadingText(name);
  await i.editReply({ content: loadingText, allowedMentions: { parse: [] } }).catch(() => {});
  const result = await executeLocal(name, args, {
    actor: i.user.displayName,
    labels,
    config,
    save,
    client: i.client,
    guild: i.guild,
    channelId: i.channelId,
    lastStickers,
  });

  if (!result.ok) return i.editReply(result.error || 'Could not run that command.');

  if (result.sticker) {
    const payload = await buildStickerReplyPayload(result.sticker, args.save === 'yes');
    return i.editReply(payload);
  }

  if (result.poll) {
    await i.followUp({
      poll: {
        question: { text: result.poll.question },
        answers: result.poll.options.map(o => ({ text: o.slice(0, 55) })),
        duration: 24,
        allowMultiselect: false,
      },
    });
    return i.deleteReply().catch(() => {});
  }

  let payload;
  if (result.embed?.image) {
    // Download & attach directly to Discord's CDN so hotlink blocks or proxy failures never produce blank embeds
    payload = await buildImageEmbedPayload(result);
    if (!payload) {
      for (let retry = 0; retry < 3 && !payload; retry++) {
        const nextRes = await executeLocal(name, args, {
          actor: i.user.displayName,
          config,
          save,
          client: i.client,
          guild: i.guild,
          channelId: i.channelId,
          lastStickers,
        });
        if (nextRes.ok && nextRes.embed?.image) {
          payload = await buildImageEmbedPayload(nextRes);
        }
      }
    }
    if (!payload) {
      payload = { content: '', embeds: [toDiscordEmbed(result.embed)], allowedMentions: { parse: [] } };
    }
  } else {
    payload = result.embed
      ? { content: '', embeds: [toDiscordEmbed(result.embed)], allowedMentions: { parse: [] } }
      : { content: name === 'password' ? `||\`${result.text}\`||` : result.text, allowedMentions: { parse: [] } };
  }

  const sent = await i.editReply(payload);
  if (result.reactions && sent?.react) {
    for (const emoji of result.reactions) {
      await sent.react(emoji).catch(() => {});
    }
  }
}

module.exports = {
  commands,
  contextCommands,
  names,
  catalog,
  handle,
  handleContext,
  executeLocal,
  toDiscordEmbed,
  isStickerId,
  safeFilename,
  formatStickerInfo,
  saveStickerToVault,
  fetchStickerPngBuffer,
  resolveSticker,
  getLoadingText,
  downloadImageAttachment,
  buildImageEmbedPayload,
};
