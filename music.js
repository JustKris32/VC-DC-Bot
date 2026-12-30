const { spawn } = require('child_process');
const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder,
  ButtonStyle, StringSelectMenuBuilder, MessageFlags, PermissionFlagsBits,
} = require('discord.js');
const {
  joinVoiceChannel, getVoiceConnection, createAudioPlayer, createAudioResource,
  AudioPlayerStatus, NoSubscriberBehavior, StreamType, VoiceConnectionStatus, entersState,
} = require('@discordjs/voice');
const play = require('play-dl');

let ffmpegPath = 'ffmpeg';
try {
  const staticPath = require('ffmpeg-static');
  if (staticPath) {
    ffmpegPath = staticPath;
    process.env.FFMPEG_PATH ||= staticPath;
  }
} catch {}

// Optional YouTube cookie for cloud hosts (e.g., Railway) where datacenter IPs are challenged
if (process.env.YOUTUBE_COOKIE) {
  try {
    play.setToken({ youtube: { cookie: process.env.YOUTUBE_COOKIE } });
  } catch (err) {
    console.warn('Could not configure YOUTUBE_COOKIE:', err.message);
  }
}

let soundCloudReady = null;
async function ensureSoundCloud() {
  if (soundCloudReady !== null) return soundCloudReady;
  try {
    const cid = await play.getFreeClientID();
    if (cid) {
      await play.setToken({ soundcloud: { client_id: cid } });
      soundCloudReady = true;
      return true;
    }
  } catch {}
  soundCloudReady = false;
  return false;
}

const RADIO_STATIONS = [
  { key: 'groovesalad', name: 'Groove Salad (Chill Ambient)', url: 'https://ice1.somafm.com/groovesalad-128-mp3', artist: 'SomaFM · 24/7 Live' },
  { key: 'lush', name: 'Lush (Mellow Vocal & Electronic)', url: 'https://ice1.somafm.com/lush-128-mp3', artist: 'SomaFM · 24/7 Live' },
  { key: 'vaporwaves', name: 'Vaporwaves (Synthwave / Chillwave)', url: 'https://ice1.somafm.com/vaporwaves-128-mp3', artist: 'SomaFM · 24/7 Live' },
  { key: 'dronezone', name: 'Drone Zone (Space Ambient)', url: 'https://ice1.somafm.com/dronezone-128-mp3', artist: 'SomaFM · 24/7 Live' },
  { key: 'beatblender', name: 'Beat Blender (Deep House / Downtempo)', url: 'https://ice1.somafm.com/beatblender-128-mp3', artist: 'SomaFM · 24/7 Live' },
  { key: 'indiepop', name: 'Indie Pop Rocks (Indie / Alt)', url: 'https://ice1.somafm.com/indiepop-128-mp3', artist: 'SomaFM · 24/7 Live' },
];

const states = new Map(); // guildId -> MusicState
const searchCache = new Map(); // guildId -> { at, userId, tracks }
const MAX_QUEUE = 100;

function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  const parts = h.split('.').map(Number);
  if (parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function isSafeDirectAudioUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (isPrivateOrLocalHost(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function isDirectAudioPath(raw) {
  if (!isSafeDirectAudioUrl(raw)) return false;
  try {
    const u = new URL(String(raw));
    if (/\.(mp3|ogg|oga|wav|flac|m4a|aac|opus|webm)(\?.*)?$/i.test(u.pathname)) return true;
    if (/somafm\.com|ice\d*\.|stream|radio/i.test(u.hostname + u.pathname)) return true;
    return false;
  } catch {
    return false;
  }
}

async function fetchAllowlisted(rawUrl, allowedHosts, timeoutMs = 8_000) {
  const u = new URL(String(rawUrl));
  if (u.protocol !== 'https:' || !allowedHosts.includes(u.hostname.toLowerCase())) {
    throw new Error('Blocked disallowed external host.');
  }
  const r = await fetch(u.toString(), {
    headers: { 'User-Agent': 'AFKBot/1.0 (+https://discord.com)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) return null;
  return r;
}

function cleanTrackTitle(raw) {
  return String(raw || '')
    .replace(/\s*[\[(][^\]\)]*(official|music\s*video|audio|lyric|lyrics|mv|hd|4k|visualizer|remaster|live|feat\.?|ft\.?)[^\]\)]*[\])]/gi, '')
    .replace(/\s*\|\s*.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripSyncedTimestamps(lrc) {
  return String(lrc || '')
    .split(/\r?\n/)
    .map(line => line.replace(/^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/, '').trim())
    .join('\n')
    .trim();
}

async function fetchLyrics(rawQuery, fallbackArtist = '') {
  let query = cleanTrackTitle(rawQuery);
  let artist = String(fallbackArtist || '').replace(/^(youtube|soundcloud|spotify|deezer|apple music|somafm.*|unknown)$/i, '').replace(/\s*-\s*topic$/i, '').trim();
  if (!query) return null;

  // Split "Artist - Title" when caller gave a single string
  if (!artist && query.includes(' - ')) {
    const idx = query.indexOf(' - ');
    artist = query.slice(0, idx).trim();
    query = query.slice(idx + 3).trim();
  }

  // 1. LRCLIB (free, no key needed)
  try {
    const searchQ = encodeURIComponent(artist ? `${artist} ${query}` : query);
    const r = await fetchAllowlisted(`https://lrclib.net/api/search?q=${searchQ}`, ['lrclib.net'], 7_000);
    if (r) {
      const list = await r.json().catch(() => []);
      if (Array.isArray(list) && list.length) {
        const hit = list.find(x => x.plainLyrics) || list.find(x => x.syncedLyrics);
        if (hit) {
          const text = String(hit.plainLyrics || stripSyncedTimestamps(hit.syncedLyrics) || '').trim();
          if (text) {
            return {
              title: hit.trackName || query,
              artist: hit.artistName || artist || 'Unknown',
              source: 'LRCLIB',
              lyrics: text,
            };
          }
        }
      }
    }
  } catch {}

  // 2. Fallback: lyrics.ovh (requires artist + title)
  if (artist && query) {
    try {
      const r = await fetchAllowlisted(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(query)}`,
        ['api.lyrics.ovh'],
        7_000,
      );
      if (r) {
        const data = await r.json().catch(() => ({}));
        const text = String(data?.lyrics || '').trim();
        if (text) {
          return { title: query, artist, source: 'lyrics.ovh', lyrics: text };
        }
      }
    } catch {}
  }

  return null;
}

function buildLyricsEmbed(info) {
  const maxLen = 3950;
  const body = info.lyrics.length > maxLen
    ? `${info.lyrics.slice(0, maxLen).trim()}\n\n…*(lyrics truncated)*`
    : info.lyrics;
  return new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(`📝 ${info.title}`.slice(0, 256))
    .setDescription(body)
    .setFooter({ text: `${info.artist} · Source: ${info.source}`.slice(0, 200) });
}

async function resolveSpotify(rawUrl, requestedBy) {
  const u = new URL(rawUrl);
  const m = u.pathname.match(/\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]+)/i);
  if (!m) return [];
  const kind = m[1].toLowerCase();
  const id = m[2];
  const embedUrl = `https://open.spotify.com/embed/${kind}/${encodeURIComponent(id)}`;
  try {
    const r = await fetchAllowlisted(embedUrl, ['open.spotify.com'], 9_000);
    if (r) {
      const html = await r.text();
      const nextData = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (nextData) {
        const parsed = JSON.parse(nextData[1]);
        const entity = parsed?.props?.pageProps?.state?.data?.entity;
        if (entity) {
          if (kind === 'track') {
            const title = String(entity.title || entity.name || '').trim();
            const artist = Array.isArray(entity.artists)
              ? entity.artists.map(a => a.name).filter(Boolean).join(', ')
              : '';
            const thumb = entity.visualIdentity?.image?.[0]?.url || null;
            if (title) {
              return [{
                title: title.slice(0, 140),
                artist: artist || 'Spotify',
                searchQuery: `${artist} ${title}`.trim(),
                url: rawUrl,
                source: 'resolve',
                origin: 'spotify',
                durationSec: Math.floor((Number(entity.duration) || 0) / 1000),
                live: false,
                thumbnail: thumb,
                requestedBy,
              }];
            }
          }
          const trackList = Array.isArray(entity.trackList) ? entity.trackList.slice(0, 25) : [];
          if (trackList.length) {
            const cover = entity.visualIdentity?.image?.[0]?.url || null;
            return trackList.map(t => {
              const title = String(t.title || '').trim();
              const artist = String(t.subtitle || '').replace(/\u00a0/g, ' ').trim();
              return title ? {
                title: title.slice(0, 140),
                artist: artist || 'Spotify',
                searchQuery: `${artist} ${title}`.trim(),
                url: t.uri ? `https://open.spotify.com/track/${t.uri.split(':').pop()}` : rawUrl,
                source: 'resolve',
                origin: 'spotify',
                durationSec: Math.floor((Number(t.duration) || 0) / 1000),
                live: false,
                thumbnail: cover,
                requestedBy,
              } : null;
            }).filter(Boolean);
          }
        }
      }
    }
  } catch {}

  // Fallback to Spotify public oEmbed for single tracks
  if (kind === 'track') {
    try {
      const r = await fetchAllowlisted(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(rawUrl)}`,
        ['open.spotify.com'],
        7_000,
      );
      if (r) {
        const d = await r.json().catch(() => ({}));
        if (d?.title) {
          return [{
            title: String(d.title).slice(0, 140),
            artist: 'Spotify',
            searchQuery: String(d.title),
            url: rawUrl,
            source: 'resolve',
            origin: 'spotify',
            durationSec: 0,
            live: false,
            thumbnail: d.thumbnail_url || null,
            requestedBy,
          }];
        }
      }
    } catch {}
  }
  return [];
}

async function resolveDeezer(rawUrl, requestedBy) {
  const u = new URL(rawUrl);
  const m = u.pathname.match(/\/(?:[a-z]{2}\/)?(track|album|playlist)\/(\d+)/i);
  if (!m) return [];
  const kind = m[1].toLowerCase();
  const id = m[2];
  const r = await fetchAllowlisted(`https://api.deezer.com/${kind}/${id}`, ['api.deezer.com'], 8_000);
  if (!r) return [];
  const d = await r.json().catch(() => null);
  if (!d || d.error) return [];
  const mapTrack = (t, cover) => ({
    title: String(t.title || 'Track').slice(0, 140),
    artist: String(t.artist?.name || 'Deezer').slice(0, 100),
    searchQuery: `${t.artist?.name || ''} ${t.title || ''}`.trim(),
    url: t.link || rawUrl,
    source: 'resolve',
    origin: 'deezer',
    durationSec: Number(t.duration) || 0,
    live: false,
    thumbnail: t.album?.cover_medium || cover || null,
    requestedBy,
  });
  if (kind === 'track') return [mapTrack(d, d.album?.cover_medium)];
  const list = Array.isArray(d.tracks?.data) ? d.tracks.data.slice(0, 25) : [];
  return list.map(t => mapTrack(t, d.cover_medium || d.picture_medium));
}

async function resolveAppleMusic(rawUrl, requestedBy) {
  const u = new URL(rawUrl);
  const trackIdParam = u.searchParams.get('i');
  const pathIdMatch = u.pathname.match(/\/(\d{6,14})(?:\/|$)/);
  const id = /^\d{6,14}$/.test(trackIdParam || '') ? trackIdParam : (pathIdMatch ? pathIdMatch[1] : '');
  if (!id) return [];
  const r = await fetchAllowlisted(`https://itunes.apple.com/lookup?id=${id}&entity=song`, ['itunes.apple.com'], 8_000);
  if (!r) return [];
  const d = await r.json().catch(() => null);
  const songs = (Array.isArray(d?.results) ? d.results : []).filter(x => x.wrapperType === 'track' && x.trackName).slice(0, 25);
  return songs.map(s => ({
    title: String(s.trackName).slice(0, 140),
    artist: String(s.artistName || 'Apple Music').slice(0, 100),
    searchQuery: `${s.artistName || ''} ${s.trackName}`.trim(),
    url: s.trackViewUrl || rawUrl,
    source: 'resolve',
    origin: 'apple-music',
    durationSec: Math.floor((Number(s.trackTimeMillis) || 0) / 1000),
    live: false,
    thumbnail: s.artworkUrl100 || null,
    requestedBy,
  }));
}

function formatSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function makeProgressBar(posSec, durSec, width = 14) {
  if (!durSec || durSec <= 0) return '🔴 LIVE';
  const ratio = Math.max(0, Math.min(1, posSec / durSec));
  const idx = Math.min(width - 1, Math.floor(ratio * width));
  let bar = '';
  for (let i = 0; i < width; i++) bar += i === idx ? '🔘' : '▬';
  return `${bar} \`${formatSec(posSec)} / ${formatSec(durSec)}\``;
}

function getState(guildId) {
  if (!states.has(guildId)) {
    const player = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
    });
    const st = {
      guildId,
      player,
      channelId: null,
      textChannelId: null,
      queue: [],
      current: null,
      resource: null,
      ffmpegProc: null,
      volume: 80, // 0..150
      loop: 'off', // 'off' | 'track' | 'queue'
      paused: false,
      startedAt: null,
      pausedAt: null,
      accumulatedPausedMs: 0,
      lastError: '',
      transitioning: false,
      onFinishCallback: null,
      logFn: null,
    };
    player.on('error', err => {
      st.lastError = err?.message || 'Playback error';
      st.logFn?.(`Music error (${guildId}): ${st.lastError}`, 'error');
      killFfmpeg(st);
      if (!st.transitioning) playNext(st, true).catch(() => {});
    });
    player.on(AudioPlayerStatus.Idle, () => {
      killFfmpeg(st);
      if (!st.transitioning) playNext(st, false).catch(() => {});
    });
    states.set(guildId, st);
  }
  return states.get(guildId);
}

function killFfmpeg(st) {
  if (st.ffmpegProc) {
    try { st.ffmpegProc.kill('SIGKILL'); } catch {}
    st.ffmpegProc = null;
  }
}

function isMusicActive(guildId) {
  const st = states.get(guildId);
  return Boolean(st && (st.current || st.queue.length > 0 || st.transitioning));
}

function getPositionMs(st) {
  if (!st.current || !st.startedAt) return 0;
  const now = st.paused && st.pausedAt ? st.pausedAt : Date.now();
  return Math.max(0, now - st.startedAt - st.accumulatedPausedMs);
}

function summaryForGuild(guildId) {
  const st = states.get(guildId);
  if (!st) {
    return { active: false, paused: false, volume: 80, loop: 'off', queue: [], current: null, channelId: null };
  }
  const posMs = getPositionMs(st);
  return {
    active: Boolean(st.current),
    paused: Boolean(st.paused),
    channelId: st.channelId,
    volume: st.volume,
    loop: st.loop,
    lastError: st.lastError || '',
    positionSec: Math.floor(posMs / 1000),
    current: st.current ? {
      title: st.current.title,
      artist: st.current.artist || '',
      url: st.current.url,
      durationSec: st.current.durationSec || 0,
      live: Boolean(st.current.live),
      source: st.current.source,
      thumbnail: st.current.thumbnail || null,
      requestedBy: st.current.requestedBy || 'User',
    } : null,
    queue: st.queue.slice(0, 25).map((t, i) => ({
      index: i + 1,
      title: t.title,
      artist: t.artist || '',
      durationSec: t.durationSec || 0,
      live: Boolean(t.live),
      source: t.source,
      requestedBy: t.requestedBy || 'User',
    })),
    queueLength: st.queue.length,
  };
}

async function resolveTracks(query, requestedBy = 'User', limit = 1) {
  const q = String(query || '').trim();
  if (!q) return [];

  // 1. Direct HTTP(S) audio / radio stream URL
  if (isDirectAudioPath(q)) {
    const urlObj = new URL(q);
    const tail = decodeURIComponent(urlObj.pathname.split('/').pop() || urlObj.hostname);
    return [{
      title: tail.replace(/\.[^.]+$/, '') || urlObj.hostname,
      artist: urlObj.hostname,
      url: q,
      source: 'direct',
      durationSec: 0,
      live: !/\.(mp3|ogg|oga|wav|flac|m4a|aac|opus|webm)(\?.*)?$/i.test(urlObj.pathname),
      thumbnail: null,
      requestedBy,
    }];
  }

  // 2. Spotify URL (track, album, or playlist — no API key needed!)
  if (/^https?:\/\/open\.spotify\.com\//i.test(q)) {
    const sp = await resolveSpotify(q, requestedBy);
    if (sp.length) return sp;
  }

  // 3. Deezer URL (track, album, or playlist)
  if (/^https?:\/\/(?:www\.)?deezer\.com\//i.test(q)) {
    const dz = await resolveDeezer(q, requestedBy);
    if (dz.length) return dz;
  }

  // 4. Apple Music URL (song or album)
  if (/^https?:\/\/music\.apple\.com\//i.test(q)) {
    const am = await resolveAppleMusic(q, requestedBy);
    if (am.length) return am;
  }

  // 5. YouTube URL or playlist via play-dl
  const ytType = play.yt_validate(q);
  if (ytType === 'video') {
    const info = await play.video_basic_info(q);
    const v = info.video_details;
    return [{
      title: String(v.title || 'YouTube Track').slice(0, 140),
      artist: v.channel?.name || 'YouTube',
      url: v.url,
      source: 'youtube',
      durationSec: Number(v.durationInSec) || 0,
      live: Boolean(v.live),
      thumbnail: v.thumbnails?.[v.thumbnails.length - 1]?.url || null,
      requestedBy,
    }];
  }
  if (ytType === 'playlist') {
    try {
      const pl = await play.playlist_info(q, { incomplete: true });
      const vids = (await pl.all_videos()).slice(0, 25);
      if (vids.length) {
        return vids.map(v => ({
          title: String(v.title || 'YouTube Track').slice(0, 140),
          artist: v.channel?.name || 'YouTube',
          url: v.url,
          source: 'youtube',
          durationSec: Number(v.durationInSec) || 0,
          live: Boolean(v.live),
          thumbnail: v.thumbnails?.[v.thumbnails.length - 1]?.url || null,
          requestedBy,
        }));
      }
    } catch {}
  }

  // 6. SoundCloud URL
  if (/soundcloud\.com\//i.test(q) && await ensureSoundCloud()) {
    try {
      const soType = await play.so_validate(q);
      if (soType === 'track') {
        const track = await play.soundcloud(q);
        return [{
          title: String(track.name || 'SoundCloud Track').slice(0, 140),
          artist: track.user?.name || 'SoundCloud',
          url: track.url,
          source: 'soundcloud',
          durationSec: Math.floor((Number(track.durationInMs) || 0) / 1000),
          live: false,
          thumbnail: track.thumbnail || null,
          requestedBy,
        }];
      }
    } catch {}
  }

  // 4. Plain text search: try YouTube first, then fall back to SoundCloud
  try {
    const ytResults = await play.search(q, { limit: Math.min(5, Math.max(1, limit)), source: { youtube: 'video' } });
    if (Array.isArray(ytResults) && ytResults.length) {
      return ytResults.map(v => ({
        title: String(v.title || 'Untitled').slice(0, 140),
        artist: v.channel?.name || 'YouTube',
        url: v.url,
        source: 'youtube',
        durationSec: Number(v.durationInSec) || 0,
        live: Boolean(v.live),
        thumbnail: v.thumbnails?.[v.thumbnails.length - 1]?.url || null,
        requestedBy,
      }));
    }
  } catch {}

  if (await ensureSoundCloud()) {
    try {
      const scResults = await play.search(q, { limit: Math.min(5, Math.max(1, limit)), source: { soundcloud: 'tracks' } });
      if (Array.isArray(scResults) && scResults.length) {
        return scResults.map(t => ({
          title: String(t.name || 'Untitled').slice(0, 140),
          artist: t.user?.name || 'SoundCloud',
          url: t.url,
          source: 'soundcloud',
          durationSec: Math.floor((Number(t.durationInMs) || 0) / 1000),
          live: false,
          thumbnail: t.thumbnail || null,
          requestedBy,
        }));
      }
    } catch {}
  }

  return [];
}

async function createResourceForTrack(st, track) {
  killFfmpeg(st);

  if (track.source === 'direct') {
    if (!isSafeDirectAudioUrl(track.url)) throw new Error('Blocked unsafe audio URL.');
    const proc = spawn(ffmpegPath, [
      '-loglevel', 'error',
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_delay_max', '5',
      '-i', track.url,
      '-f', 's16le',
      '-ar', '48000',
      '-ac', '2',
      'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'ignore'] });
    st.ffmpegProc = proc;
    proc.on('error', () => {});
    return createAudioResource(proc.stdout, {
      inputType: StreamType.Raw,
      inlineVolume: true,
    });
  }

  if (track.source === 'youtube') {
    const streamInfo = await play.stream(track.url, { discordPlayerCompatibility: true });
    return createAudioResource(streamInfo.stream, {
      inputType: streamInfo.type,
      inlineVolume: true,
    });
  }

  if (track.source === 'soundcloud') {
    await ensureSoundCloud();
    const streamInfo = await play.stream(track.url);
    return createAudioResource(streamInfo.stream, {
      inputType: streamInfo.type,
      inlineVolume: true,
    });
  }

  if (track.source === 'resolve') {
    const found = await resolveTracks(track.searchQuery || `${track.artist || ''} ${track.title}`.trim(), track.requestedBy, 1);
    const playable = found.find(t => t.source === 'youtube' || t.source === 'soundcloud');
    if (!playable) throw new Error(`Could not find playable audio for "${track.title}".`);
    if (!track.durationSec && playable.durationSec) track.durationSec = playable.durationSec;
    if (!track.thumbnail && playable.thumbnail) track.thumbnail = playable.thumbnail;
    track.resolvedUrl = playable.url;
    track.resolvedSource = playable.source;
    return createResourceForTrack(st, { ...track, url: playable.url, source: playable.source });
  }

  throw new Error('Unsupported track source.');
}

async function connectForMusic(guild, voiceChannel, st) {
  const perms = voiceChannel.permissionsFor(guild.members.me);
  if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
    throw new Error(`I need View Channel, Connect, and Speak permissions in #${voiceChannel.name}.`);
  }
  let conn = getVoiceConnection(guild.id);
  const sameChannel = conn && guild.members.me?.voice?.channelId === voiceChannel.id;
  if (!sameChannel || !conn || conn.state.status === VoiceConnectionStatus.Destroyed) {
    conn?.destroy();
    conn = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfMute: false,
      selfDeaf: true,
    });
    await entersState(conn, VoiceConnectionStatus.Ready, 15_000);
  } else {
    // Switching from muted AFK mode in the same VC: unmute self while keeping self-deafened (and never clearing server-deafen)
    const meVoice = guild.members.me?.voice;
    if (meVoice?.selfMute !== false || meVoice?.selfDeaf !== true) {
      conn.rejoin({
        channelId: voiceChannel.id,
        selfMute: false,
        selfDeaf: true,
      });
      await entersState(conn, VoiceConnectionStatus.Ready, 10_000).catch(() => {});
    }
  }
  st.channelId = voiceChannel.id;
  conn.subscribe(st.player);
  return conn;
}

async function playNext(st, wasError = false) {
  if (st.transitioning) return;
  st.transitioning = true;
  try {
    const prev = st.current;
    if (!wasError && prev) {
      if (st.loop === 'track') {
        st.queue.unshift(prev);
      } else if (st.loop === 'queue') {
        st.queue.push(prev);
      }
    }

    const next = st.queue.shift() || null;
    st.current = next;
    st.resource = null;
    st.paused = false;
    st.pausedAt = null;
    st.accumulatedPausedMs = 0;

    if (!next) {
      st.startedAt = null;
      st.player.stop(true);
      st.onFinishCallback?.(st.guildId);
      return;
    }

    try {
      const resource = await createResourceForTrack(st, next);
      resource.volume?.setVolume(Math.max(0, Math.min(1.5, st.volume / 100)));
      st.resource = resource;
      st.startedAt = Date.now();
      st.lastError = '';
      st.player.play(resource);
      st.logFn?.(`Now playing "${next.title}" (${next.source})`, 'voice');
    } catch (err) {
      st.lastError = err?.message || 'Could not stream track.';
      st.logFn?.(`Failed to play "${next.title}": ${st.lastError}`, 'error');
      // If YouTube blocked a cloud IP, try a quick SoundCloud fallback for non-direct tracks
      if (next.source === 'youtube' && await ensureSoundCloud()) {
        try {
          const alt = await play.search(`${next.title} ${next.artist || ''}`.trim(), { limit: 1, source: { soundcloud: 'tracks' } });
          if (alt?.[0]?.url) {
            const scTrack = {
              title: String(alt[0].name || next.title).slice(0, 140),
              artist: alt[0].user?.name || 'SoundCloud',
              url: alt[0].url,
              source: 'soundcloud',
              durationSec: Math.floor((Number(alt[0].durationInMs) || 0) / 1000),
              live: false,
              thumbnail: alt[0].thumbnail || next.thumbnail,
              requestedBy: next.requestedBy,
            };
            const resource = await createResourceForTrack(st, scTrack);
            resource.volume?.setVolume(Math.max(0, Math.min(1.5, st.volume / 100)));
            st.current = scTrack;
            st.resource = resource;
            st.startedAt = Date.now();
            st.lastError = '';
            st.player.play(resource);
            st.logFn?.(`Playing SoundCloud fallback for "${scTrack.title}"`, 'voice');
            return;
          }
        } catch {}
      }
      st.current = null;
      st.transitioning = false;
      if (st.queue.length > 0) await playNext(st, true);
      else st.onFinishCallback?.(st.guildId);
    }
  } finally {
    st.transitioning = false;
  }
}

function buildControls(guildId, st) {
  const paused = st.paused;
  const loopLabel = st.loop === 'track' ? 'Loop: Track' : st.loop === 'queue' ? 'Loop: Queue' : 'Loop: Off';
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`music:act:toggle:${guildId}`).setLabel(paused ? 'Resume' : 'Pause').setStyle(paused ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji(paused ? '▶️' : '⏸️'),
    new ButtonBuilder().setCustomId(`music:act:skip:${guildId}`).setLabel('Skip').setStyle(ButtonStyle.Primary).setEmoji('⏭️'),
    new ButtonBuilder().setCustomId(`music:act:stop:${guildId}`).setLabel('Stop').setStyle(ButtonStyle.Danger).setEmoji('⏹️'),
    new ButtonBuilder().setCustomId(`music:act:shuffle:${guildId}`).setLabel('Shuffle').setStyle(ButtonStyle.Secondary).setEmoji('🔀'),
    new ButtonBuilder().setCustomId(`music:act:loop:${guildId}`).setLabel(loopLabel).setStyle(st.loop === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success).setEmoji('🔁'),
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`music:act:voldown:${guildId}`).setLabel('Vol -15%').setStyle(ButtonStyle.Secondary).setEmoji('🔉'),
    new ButtonBuilder().setCustomId(`music:act:volup:${guildId}`).setLabel('Vol +15%').setStyle(ButtonStyle.Secondary).setEmoji('🔊'),
    new ButtonBuilder().setCustomId(`music:act:queue:${guildId}`).setLabel(`Queue (${st.queue.length})`).setStyle(ButtonStyle.Secondary).setEmoji('📜'),
    new ButtonBuilder().setCustomId(`music:act:lyrics:${guildId}`).setLabel('Lyrics').setStyle(ButtonStyle.Secondary).setEmoji('📝'),
  );
  return [row1, row2];
}

function buildNowPlayingEmbed(st) {
  const t = st.current;
  if (!t) {
    return new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Music Player')
      .setDescription('Nothing is playing right now. Use `/music play <song>` or `/music radio`.');
  }
  const posSec = Math.floor(getPositionMs(st) / 1000);
  const emb = new EmbedBuilder()
    .setColor(st.paused ? 0xf59e0b : 0x22c55e)
    .setTitle(st.paused ? '⏸️ Paused' : '🎵 Now Playing')
    .setDescription(`**[${t.title}](${t.url})**\n${t.artist ? `${t.artist}\n` : ''}${makeProgressBar(posSec, t.live ? 0 : t.durationSec)}`)
    .addFields(
      { name: 'Requested by', value: String(t.requestedBy || 'User'), inline: true },
      { name: 'Volume', value: `${st.volume}%`, inline: true },
      { name: 'Loop', value: st.loop === 'off' ? 'Off' : st.loop === 'track' ? 'Track' : 'Queue', inline: true },
      { name: 'Source', value: String(t.origin || t.source).toUpperCase(), inline: true },
      { name: 'Up Next', value: `${st.queue.length} track${st.queue.length === 1 ? '' : 's'}`, inline: true },
    );
  if (t.thumbnail && /^https?:\/\//i.test(t.thumbnail)) emb.setThumbnail(t.thumbnail);
  return emb;
}

function buildQueueEmbed(st) {
  const lines = [];
  if (st.current) {
    lines.push(`**Now:** ${st.current.title} (${st.current.live ? 'LIVE' : formatSec(st.current.durationSec)})`);
  }
  if (!st.queue.length) {
    lines.push('\nQueue is empty. Add songs with `/music play <song>`!');
  } else {
    const shown = st.queue.slice(0, 12).map((t, idx) =>
      `\`${idx + 1}.\` ${t.title.slice(0, 64)} · \`${t.live ? 'LIVE' : formatSec(t.durationSec)}\` (${t.requestedBy})`
    );
    lines.push('\n**Up Next:**\n' + shown.join('\n'));
    if (st.queue.length > 12) lines.push(`\n*…and ${st.queue.length - 12} more track(s).*`);
  }
  const totalSec = st.queue.reduce((sum, t) => sum + (t.live ? 0 : (t.durationSec || 0)), 0);
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('Music Queue')
    .setDescription(lines.join('\n').slice(0, 4000))
    .setFooter({ text: `Volume ${st.volume}% · Loop: ${st.loop} · Total upcoming: ${formatSec(totalSec)}` });
}

function applyControl(st, action, value) {
  if (action === 'pause') {
    if (!st.current) return 'Nothing is playing.';
    if (!st.paused) {
      st.player.pause(true);
      st.paused = true;
      st.pausedAt = Date.now();
    }
    return 'Paused playback.';
  }
  if (action === 'resume') {
    if (!st.current) return 'Nothing is playing.';
    if (st.paused) {
      if (st.pausedAt) st.accumulatedPausedMs += Date.now() - st.pausedAt;
      st.pausedAt = null;
      st.paused = false;
      st.player.unpause();
    }
    return 'Resumed playback.';
  }
  if (action === 'toggle') {
    return st.paused ? applyControl(st, 'resume') : applyControl(st, 'pause');
  }
  if (action === 'skip') {
    if (!st.current) return 'Nothing to skip.';
    const skipped = st.current.title;
    st.loop = st.loop === 'track' ? 'off' : st.loop;
    st.player.stop(true);
    return `Skipped **${skipped}**.`;
  }
  if (action === 'stop') {
    st.queue = [];
    st.current = null;
    st.startedAt = null;
    st.paused = false;
    st.pausedAt = null;
    st.accumulatedPausedMs = 0;
    st.loop = 'off';
    killFfmpeg(st);
    st.player.stop(true);
    st.onFinishCallback?.(st.guildId);
    return 'Stopped playback and cleared the queue.';
  }
  if (action === 'clear') {
    st.queue = [];
    return 'Cleared the upcoming queue.';
  }
  if (action === 'shuffle') {
    if (st.queue.length < 2) return 'Need at least 2 queued tracks to shuffle.';
    for (let i = st.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [st.queue[i], st.queue[j]] = [st.queue[j], st.queue[i]];
    }
    return `Shuffled **${st.queue.length}** queued tracks.`;
  }
  if (action === 'loop') {
    const allowed = ['off', 'track', 'queue'];
    if (allowed.includes(value)) st.loop = value;
    else st.loop = st.loop === 'off' ? 'track' : st.loop === 'track' ? 'queue' : 'off';
    return `Loop mode set to **${st.loop}**.`;
  }
  if (action === 'volume' || action === 'volup' || action === 'voldown') {
    const next = action === 'volup'
      ? st.volume + 15
      : action === 'voldown'
        ? st.volume - 15
        : Number(value);
    if (!Number.isFinite(next)) return 'Volume must be 0–150.';
    st.volume = Math.max(0, Math.min(150, Math.round(next)));
    st.resource?.volume?.setVolume(st.volume / 100);
    return `Volume set to **${st.volume}%**.`;
  }
  if (action === 'remove') {
    const pos = Number(value);
    if (!Number.isInteger(pos) || pos < 1 || pos > st.queue.length) {
      return `Pick a queue position from 1 to ${st.queue.length || 1}.`;
    }
    const [removed] = st.queue.splice(pos - 1, 1);
    return `Removed **${removed.title}** from the queue.`;
  }
  return 'Unknown music control.';
}

async function enqueueAndPlay({ guild, voiceChannel, track, textChannelId = null, logFn = null, onFinishCallback = null }) {
  const st = getState(guild.id);
  if (logFn) st.logFn = logFn;
  if (onFinishCallback) st.onFinishCallback = onFinishCallback;
  if (textChannelId) st.textChannelId = textChannelId;
  if (st.queue.length >= MAX_QUEUE) {
    throw new Error(`Queue is full (max ${MAX_QUEUE} tracks).`);
  }
  await connectForMusic(guild, voiceChannel, st);
  const wasIdle = !st.current;
  st.queue.push(track);
  if (wasIdle) {
    await playNext(st, false);
    if (!st.current) {
      throw new Error(st.lastError || 'Could not play that track (YouTube may be blocking this server IP — try /music radio or set YOUTUBE_COOKIE).');
    }
    return { queued: false, state: st, track: st.current };
  }
  return { queued: true, position: st.queue.length, state: st, track };
}

async function enqueueManyAndPlay({ guild, voiceChannel, tracks, textChannelId = null, logFn = null, onFinishCallback = null }) {
  const list = (Array.isArray(tracks) ? tracks : []).filter(Boolean);
  if (!list.length) throw new Error('No tracks to play.');
  const st = getState(guild.id);
  if (logFn) st.logFn = logFn;
  if (onFinishCallback) st.onFinishCallback = onFinishCallback;
  if (textChannelId) st.textChannelId = textChannelId;
  const space = Math.max(0, MAX_QUEUE - st.queue.length);
  if (space <= 0) throw new Error(`Queue is full (max ${MAX_QUEUE} tracks).`);
  const toAdd = list.slice(0, space);
  await connectForMusic(guild, voiceChannel, st);
  const wasIdle = !st.current;
  const startPos = st.queue.length + 1;
  st.queue.push(...toAdd);
  if (wasIdle) {
    await playNext(st, false);
    if (!st.current) {
      throw new Error(st.lastError || 'Could not play that track (YouTube may be blocking this server IP — try /music radio or set YOUTUBE_COOKIE).');
    }
    return { queued: false, added: toAdd.length, state: st, track: st.current };
  }
  return { queued: true, added: toAdd.length, position: startPos, state: st, track: toAdd[0] };
}

const musicCommand = new SlashCommandBuilder()
  .setName('music')
  .setDescription('Play music, radio stations, and manage the voice channel queue')
  .addSubcommand(sc => sc.setName('play').setDescription('Play a song by name, YouTube/SoundCloud link, or audio URL')
    .addStringOption(o => o.setName('query').setDescription('Song title or URL').setRequired(true).setMaxLength(300)))
  .addSubcommand(sc => sc.setName('search').setDescription('Search songs and pick one from a dropdown menu')
    .addStringOption(o => o.setName('query').setDescription('Song title or artist').setRequired(true).setMaxLength(200)))
  .addSubcommand(sc => sc.setName('radio').setDescription('Play a 24/7 live chill/ambient radio station')
    .addStringOption(o => o.setName('station').setDescription('Pick a radio station').setRequired(true)
      .addChoices(...RADIO_STATIONS.map(r => ({ name: r.name, value: r.key })))))
  .addSubcommand(sc => sc.setName('pause').setDescription('Pause the current track'))
  .addSubcommand(sc => sc.setName('resume').setDescription('Resume playback'))
  .addSubcommand(sc => sc.setName('skip').setDescription('Skip to the next track'))
  .addSubcommand(sc => sc.setName('stop').setDescription('Stop music and clear the queue'))
  .addSubcommand(sc => sc.setName('queue').setDescription('Show the upcoming music queue'))
  .addSubcommand(sc => sc.setName('nowplaying').setDescription('Show the current track and interactive player buttons'))
  .addSubcommand(sc => sc.setName('volume').setDescription('Adjust playback volume (0–150%)')
    .addIntegerOption(o => o.setName('level').setDescription('Volume percentage').setRequired(true).setMinValue(0).setMaxValue(150)))
  .addSubcommand(sc => sc.setName('loop').setDescription('Set loop mode')
    .addStringOption(o => o.setName('mode').setDescription('Loop mode').setRequired(true).addChoices(
      { name: 'Off', value: 'off' },
      { name: 'Track', value: 'track' },
      { name: 'Queue', value: 'queue' },
    )))
  .addSubcommand(sc => sc.setName('shuffle').setDescription('Shuffle the upcoming queue'))
  .addSubcommand(sc => sc.setName('remove').setDescription('Remove a track from the queue by position')
    .addIntegerOption(o => o.setName('position').setDescription('Queue number').setRequired(true).setMinValue(1).setMaxValue(MAX_QUEUE)))
  .addSubcommand(sc => sc.setName('clear').setDescription('Clear upcoming songs without stopping current track'))
  .addSubcommand(sc => sc.setName('lyrics').setDescription('Look up lyrics for the current song or any song title')
    .addStringOption(o => o.setName('query').setDescription('Song title or Artist - Title (defaults to now playing)').setMaxLength(200)));

async function handleSlash(i, { log, onFinishCallback }) {
  const sub = i.options.getSubcommand();
  const guild = i.guild;
  const st = getState(guild.id);
  st.logFn = log;
  st.onFinishCallback = onFinishCallback;

  if (sub === 'play' || sub === 'search' || sub === 'radio') {
    const vc = i.member?.voice?.channel;
    if (!vc) {
      return i.reply({ content: 'Join a voice channel first so I know where to play music!', flags: MessageFlags.Ephemeral });
    }
    await i.deferReply();
    await i.editReply({ content: sub === 'search' ? 'Searching for songs… 🎧' : 'Tuning up the music player… 🎵', allowedMentions: { parse: [] } }).catch(() => {});

    try {
      if (sub === 'radio') {
        const key = i.options.getString('station', true);
        const station = RADIO_STATIONS.find(r => r.key === key) || RADIO_STATIONS[0];
        const track = {
          title: station.name,
          artist: station.artist,
          url: station.url,
          source: 'direct',
          durationSec: 0,
          live: true,
          thumbnail: null,
          requestedBy: i.user.displayName,
        };
        const res = await enqueueAndPlay({ guild, voiceChannel: vc, track, textChannelId: i.channelId, logFn: log, onFinishCallback });
        if (res.queued) {
          return i.editReply({ content: `Queued **${track.title}** at #${res.position}.`, allowedMentions: { parse: [] } });
        }
        return i.editReply({ content: '', embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st), allowedMentions: { parse: [] } });
      }

      const query = i.options.getString('query', true);
      if (sub === 'search') {
        const results = await resolveTracks(query, i.user.displayName, 5);
        if (!results.length) {
          return i.editReply({ content: 'No matching tracks found. Try a different search or a direct audio/YouTube URL.' });
        }
        searchCache.set(guild.id, { at: Date.now(), userId: i.user.id, tracks: results, channelId: vc.id });
        const menu = new StringSelectMenuBuilder()
          .setCustomId(`music:pick:${guild.id}`)
          .setPlaceholder('Choose a song to play or queue…')
          .addOptions(results.map((t, idx) => ({
            label: t.title.slice(0, 100),
            description: `${t.artist || t.source} · ${t.live ? 'LIVE' : formatSec(t.durationSec)}`.slice(0, 100),
            value: String(idx),
          })));
        const emb = new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(`Results for "${query.slice(0, 80)}"`)
          .setDescription(results.map((t, idx) => `\`${idx + 1}.\` **${t.title}** — ${t.artist || t.source} (\`${t.live ? 'LIVE' : formatSec(t.durationSec)}\`)`).join('\n'));
        return i.editReply({ content: '', embeds: [emb], components: [new ActionRowBuilder().addComponents(menu)], allowedMentions: { parse: [] } });
      }

      const tracks = await resolveTracks(query, i.user.displayName, 1);
      if (!tracks.length) {
        return i.editReply({ content: 'Could not find a playable track for that query. Try `/music radio` or paste a YouTube, Spotify, Deezer, Apple Music, or SoundCloud link.' });
      }
      const res = await enqueueManyAndPlay({ guild, voiceChannel: vc, tracks, textChannelId: i.channelId, logFn: log, onFinishCallback });
      if (res.added > 1) {
        const msg = res.queued
          ? `➕ Added **${res.added}** tracks starting at **#${res.position}**.`
          : `🎵 Added **${res.added}** tracks from **${tracks[0].origin ? tracks[0].origin.toUpperCase() : 'playlist'}**!`;
        return i.editReply({ content: msg, embeds: res.queued ? [] : [buildNowPlayingEmbed(st)], components: res.queued ? [] : buildControls(guild.id, st), allowedMentions: { parse: [] } });
      }
      if (res.queued) {
        return i.editReply({ content: `➕ Queued **${tracks[0].title}** at position **#${res.position}** (\`${tracks[0].live ? 'LIVE' : formatSec(tracks[0].durationSec)}\`).`, allowedMentions: { parse: [] } });
      }
      return i.editReply({ content: '', embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st), allowedMentions: { parse: [] } });
    } catch (err) {
      return i.editReply({ content: err.message || 'Could not start playback.', allowedMentions: { parse: [] } });
    }
  }

  if (sub === 'lyrics') {
    const query = i.options.getString('query') || st.current?.title || '';
    if (!query) return i.reply({ content: 'Nothing is playing — pass a song name like `/music lyrics Bohemian Rhapsody`.', flags: MessageFlags.Ephemeral });
    await i.deferReply();
    const info = await fetchLyrics(query, i.options.getString('query') ? '' : (st.current?.artist || ''));
    if (!info) return i.editReply({ content: `Could not find lyrics for **${query.slice(0, 80)}**. Try \`Artist - Title\`.` });
    return i.editReply({ embeds: [buildLyricsEmbed(info)], allowedMentions: { parse: [] } });
  }

  if (sub === 'queue') {
    return i.reply({ embeds: [buildQueueEmbed(st)], allowedMentions: { parse: [] } });
  }
  if (sub === 'nowplaying') {
    return i.reply({ embeds: [buildNowPlayingEmbed(st)], components: st.current ? buildControls(guild.id, st) : [], allowedMentions: { parse: [] } });
  }

  if (sub === 'volume') {
    const msg = applyControl(st, 'volume', i.options.getInteger('level', true));
    return i.reply({ content: msg, allowedMentions: { parse: [] } });
  }
  if (sub === 'loop') {
    const msg = applyControl(st, 'loop', i.options.getString('mode', true));
    return i.reply({ content: msg, allowedMentions: { parse: [] } });
  }
  if (sub === 'remove') {
    const msg = applyControl(st, 'remove', i.options.getInteger('position', true));
    return i.reply({ content: msg, allowedMentions: { parse: [] } });
  }

  const msg = applyControl(st, sub);
  return i.reply({ content: msg, allowedMentions: { parse: [] } });
}

async function handleComponent(i, { log, onFinishCallback }) {
  if (!i.customId?.startsWith('music:')) return false;
  const parts = i.customId.split(':');
  const kind = parts[1];
  const guild = i.guild;
  if (!guild) return true;
  const st = getState(guild.id);
  st.logFn = log;
  st.onFinishCallback = onFinishCallback;

  if (kind === 'pick') {
    const cached = searchCache.get(guild.id);
    if (!cached || Date.now() - cached.at > 120_000) {
      await i.update({ content: 'Search expired — run `/music search` again.', embeds: [], components: [] });
      return true;
    }
    const idx = Number(i.values?.[0]);
    const track = cached.tracks[idx];
    if (!track) return true;
    const vc = i.member?.voice?.channel || guild.channels.cache.get(cached.channelId);
    if (!vc) {
      await i.reply({ content: 'Join a voice channel first.', flags: MessageFlags.Ephemeral });
      return true;
    }
    await i.deferUpdate();
    try {
      const res = await enqueueAndPlay({ guild, voiceChannel: vc, track: { ...track, requestedBy: i.user.displayName }, textChannelId: i.channelId, logFn: log, onFinishCallback });
      searchCache.delete(guild.id);
      if (res.queued) {
        await i.editReply({ content: `➕ Queued **${track.title}** at **#${res.position}**.`, embeds: [], components: [] });
      } else {
        await i.editReply({ content: '', embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st) });
      }
    } catch (err) {
      await i.editReply({ content: err.message || 'Could not play that track.', embeds: [], components: [] });
    }
    return true;
  }

  if (kind === 'act') {
    const action = parts[2];
    if (action === 'queue') {
      await i.reply({ embeds: [buildQueueEmbed(st)], flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === 'lyrics') {
      if (!st.current) {
        await i.reply({ content: 'Nothing is playing right now.', flags: MessageFlags.Ephemeral });
        return true;
      }
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const info = await fetchLyrics(st.current.title, st.current.artist || '');
      if (!info) {
        await i.editReply({ content: `No lyrics found for **${st.current.title}**.` });
        return true;
      }
      await i.editReply({ embeds: [buildLyricsEmbed(info)], allowedMentions: { parse: [] } });
      return true;
    }
    const msg = applyControl(st, action);
    if (!st.current) {
      await i.update({ content: msg, embeds: [], components: [] });
    } else {
      await i.update({ content: '', embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st) });
    }
    return true;
  }

  return false;
}

async function handlePrefix(message, cmd, argsText, { log, onFinishCallback }) {
  const guild = message.guild;
  const st = getState(guild.id);
  st.logFn = log;
  st.onFinishCallback = onFinishCallback;
  const reply = payload => message.reply(typeof payload === 'string'
    ? { content: payload, allowedMentions: { parse: [], repliedUser: false } }
    : { allowedMentions: { parse: [], repliedUser: false }, ...payload });

  const c = String(cmd || '').toLowerCase();
  if (c === 'play' || c === 'p') {
    const vc = message.member?.voice?.channel;
    if (!vc) return reply('Join a voice channel first so I know where to play music!');
    if (!argsText) return reply('Provide a song title or YouTube / Spotify / Deezer / Apple Music / SoundCloud link.');
    const wait = await reply('Tuning up the music player… 🎵').catch(() => null);
    try {
      const tracks = await resolveTracks(argsText, message.member?.displayName || message.author.username, 1);
      if (!tracks.length) {
        const msg = 'No playable track found. Try another search or paste a YouTube, Spotify, Deezer, Apple Music, or SoundCloud link.';
        return wait ? wait.edit({ content: msg }) : reply(msg);
      }
      const res = await enqueueManyAndPlay({ guild, voiceChannel: vc, tracks, textChannelId: message.channelId, logFn: log, onFinishCallback });
      if (res.queued) {
        const msg = res.added > 1
          ? `➕ Added **${res.added}** tracks starting at **#${res.position}**.`
          : `➕ Queued **${tracks[0].title}** at **#${res.position}**.`;
        return wait ? wait.edit({ content: msg }) : reply(msg);
      }
      const payload = { content: res.added > 1 ? `Added **${res.added}** tracks!` : '', embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st) };
      return wait ? wait.edit(payload) : reply(payload);
    } catch (err) {
      const msg = err.message || 'Could not play that track.';
      return wait ? wait.edit({ content: msg }) : reply(msg);
    }
  }
  if (c === 'radio') {
    const vc = message.member?.voice?.channel;
    if (!vc) return reply('Join a voice channel first!');
    const station = RADIO_STATIONS.find(r => r.key === argsText.toLowerCase()) || RADIO_STATIONS[0];
    try {
      const track = { title: station.name, artist: station.artist, url: station.url, source: 'direct', durationSec: 0, live: true, thumbnail: null, requestedBy: message.member?.displayName || message.author.username };
      const res = await enqueueAndPlay({ guild, voiceChannel: vc, track, textChannelId: message.channelId, logFn: log, onFinishCallback });
      if (res.queued) return reply(`Queued **${track.title}** at #${res.position}.`);
      return reply({ embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st) });
    } catch (err) {
      return reply(err.message || 'Could not start radio.');
    }
  }
  if (c === 'lyrics' || c === 'ly') {
    const query = argsText || st.current?.title || '';
    if (!query) return reply('Nothing is playing — try `lyrics Artist - Title`.');
    const wait = await reply('Searching for lyrics… 📝').catch(() => null);
    const info = await fetchLyrics(query, argsText ? '' : (st.current?.artist || ''));
    if (!info) {
      const msg = `Could not find lyrics for **${query.slice(0, 80)}**. Try \`Artist - Title\`.`;
      return wait ? wait.edit({ content: msg }) : reply(msg);
    }
    return wait ? wait.edit({ content: '', embeds: [buildLyricsEmbed(info)] }) : reply({ embeds: [buildLyricsEmbed(info)] });
  }
  if (c === 'pause') return reply(applyControl(st, 'pause'));
  if (c === 'resume' || c === 'unpause') return reply(applyControl(st, 'resume'));
  if (c === 'skip' || c === 's' || c === 'next') return reply(applyControl(st, 'skip'));
  if (c === 'stop' || c === 'dc') return reply(applyControl(st, 'stop'));
  if (c === 'queue' || c === 'q') return reply({ embeds: [buildQueueEmbed(st)] });
  if (c === 'np' || c === 'nowplaying') return reply({ embeds: [buildNowPlayingEmbed(st)], components: st.current ? buildControls(guild.id, st) : [] });
  if (c === 'vol' || c === 'volume') return reply(applyControl(st, 'volume', argsText));
  if (c === 'loop') return reply(applyControl(st, 'loop', argsText.toLowerCase()));
  if (c === 'shuffle') return reply(applyControl(st, 'shuffle'));
  if (c === 'clear') return reply(applyControl(st, 'clear'));
  if (c === 'remove' || c === 'rm') return reply(applyControl(st, 'remove', argsText));
  return false;
}

module.exports = {
  RADIO_STATIONS,
  musicCommand,
  isMusicActive,
  isSafeDirectAudioUrl,
  fetchLyrics,
  buildLyricsEmbed,
  getState,
  summaryForGuild,
  resolveTracks,
  enqueueAndPlay,
  enqueueManyAndPlay,
  applyControl,
  handleSlash,
  handleComponent,
  handlePrefix,
};
