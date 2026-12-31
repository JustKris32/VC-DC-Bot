const { spawn, spawnSync } = require('child_process');
const { Readable } = require('stream');
const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder,
  ButtonStyle, StringSelectMenuBuilder, MessageFlags, PermissionFlagsBits,
} = require('discord.js');
const {
  joinVoiceChannel, getVoiceConnection, createAudioPlayer, createAudioResource,
  AudioPlayerStatus, NoSubscriberBehavior, StreamType, VoiceConnectionStatus, entersState,
} = require('@discordjs/voice');
const play = require('play-dl');

const fs = require('fs');

function probeFfmpeg(candidate) {
  if (!candidate) return null;
  try {
    const res = spawnSync(candidate, ['-version'], {
      encoding: 'utf8',
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (!res.error && res.status === 0 && !res.signal) {
      const firstLine = String(res.stdout || '').split(/\r?\n/)[0] || '';
      return { path: candidate, version: firstLine.trim() };
    }
  } catch {}
  return null;
}

function resolveFfmpeg() {
  const candidates = [];
  if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
  // Prefer native system ffmpeg (avoids static-binary glibc DNS/TLS crashes & OOM issues on cloud hosts)
  candidates.push('ffmpeg', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/nix/var/nix/profiles/default/bin/ffmpeg');
  try {
    const staticPath = require('ffmpeg-static');
    if (staticPath) {
      fs.accessSync(staticPath, fs.constants.X_OK);
      candidates.push(staticPath);
    }
  } catch {}
  const seen = new Set();
  for (const c of candidates) {
    if (!c || seen.has(c)) continue;
    seen.add(c);
    const ok = probeFfmpeg(c);
    if (ok) {
      process.env.FFMPEG_PATH = ok.path;
      return ok;
    }
  }
  return { path: 'ffmpeg', version: 'not found' };
}

const ffmpegInfo = resolveFfmpeg();
const ffmpegPath = ffmpegInfo.path;
console.log(`[music] Using ffmpeg: ${ffmpegPath} (${ffmpegInfo.version})`);

// Optional YouTube cookie for cloud hosts (e.g., Railway) where datacenter IPs are challenged
if (process.env.YOUTUBE_COOKIE) {
  try {
    play.setToken({ youtube: { cookie: process.env.YOUTUBE_COOKIE } });
  } catch (err) {
    console.warn('Could not configure YOUTUBE_COOKIE:', err.message);
  }
}

const AUDIO_FILTERS = {
  off: '',
  bassboost: 'bass=g=10,dynaudnorm=f=200',
  nightcore: 'aresample=48000,asetrate=48000*1.22,aresample=48000',
  vaporwave: 'aresample=48000,asetrate=48000*0.84,aresample=48000,aecho=0.8:0.88:60:0.4',
  '8d': 'apulsator=hz=0.125',
  karaoke: 'stereotools=mlev=0.03',
  treble: 'treble=g=6',
  slowed: 'aresample=48000,asetrate=48000*0.88,aresample=48000',
};

let scClientIdCache = null;
let scClientIdAt = 0;
async function scrapeSoundCloudClientId() {
  try {
    const home = await fetch('https://soundcloud.com/', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!home.ok) return null;
    const html = await home.text();
    const scripts = [...html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(m => m[1]).reverse().slice(0, 6);
    for (const src of scripts) {
      try {
        const jsRes = await fetch(src, { signal: AbortSignal.timeout(7_000) });
        if (!jsRes.ok) continue;
        const js = await jsRes.text();
        const m = js.match(/client_id\s*:\s*"([A-Za-z0-9]{24,40})"/);
        if (m?.[1]) return m[1];
      } catch {}
    }
  } catch {}
  return null;
}

async function getSoundCloudClientId(forceRefresh = false) {
  if (!forceRefresh && scClientIdCache && Date.now() - scClientIdAt < 6 * 3600_000) return scClientIdCache;
  let cid = null;
  try {
    cid = await play.getFreeClientID();
  } catch {}
  if (!cid) {
    cid = await scrapeSoundCloudClientId();
  }
  if (cid) {
    scClientIdCache = cid;
    scClientIdAt = Date.now();
    try { await play.setToken({ soundcloud: { client_id: cid } }); } catch {}
    return cid;
  }
  return scClientIdCache || null;
}

const UNWANTED_VARIANT_RE = /\b(nightcore|slowed|reverb|sped\s*up|speed\s*up|bass\s*boost(?:ed)?|8d|karaoke|instrumental|cover|remix|bootleg|flip|mashup|edit|live|acoustic|parody|tribute|piano\s*version|guitar\s*version|chipmunk|earrape|loop|1\s*hour|10\s*hour)\b/i;

function normTokens(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(w => w.length >= 2);
}

function scoreTrackCandidate(cand, wantedTitle, wantedArtist = '', wantedDurSec = 0) {
  let score = 0;
  const candTitle = String(cand.title || '').toLowerCase();
  const candArtist = String(cand.artist || '').toLowerCase();
  const candAll = `${candTitle} ${candArtist}`;
  const queryText = `${wantedTitle || ''} ${wantedArtist || ''}`.toLowerCase();

  if (!cand.snipped) score += 100;
  else score -= 80;

  // Penalize variants unless the user explicitly asked for that variant
  const wantedVariants = new Set(queryText.match(new RegExp(UNWANTED_VARIANT_RE.source, 'gi'))?.map(s => s.toLowerCase()) || []);
  const candVariants = candAll.match(new RegExp(UNWANTED_VARIANT_RE.source, 'gi'))?.map(s => s.toLowerCase()) || [];
  for (const v of candVariants) {
    if (!wantedVariants.has(v)) score -= 35;
  }

  // Token overlap with title & artist
  const titleTokens = normTokens(wantedTitle);
  for (const tok of titleTokens) {
    if (candTitle.includes(tok)) score += 14;
    else if (candAll.includes(tok)) score += 6;
  }
  const artistTokens = normTokens(wantedArtist).filter(t => !['vevo', 'official', 'topic', 'music', 'records', 'youtube', 'spotify', 'deezer', 'apple'].includes(t));
  for (const tok of artistTokens) {
    if (candArtist.includes(tok) || candTitle.includes(tok)) score += 16;
  }

  // Duration proximity bonus
  if (wantedDurSec > 0 && cand.durationSec > 0) {
    const diff = Math.abs(cand.durationSec - wantedDurSec);
    if (diff <= 5) score += 40;
    else if (diff <= 15) score += 25;
    else if (diff <= 30) score += 10;
    else if (diff > 120) score -= 25;
  }

  // Avoid overly short preview/snippet clips (< 45s) unless wanted track is short
  if (cand.durationSec > 0 && cand.durationSec < 45 && (!wantedDurSec || wantedDurSec >= 60)) {
    score -= 60;
  }

  return score;
}

function rankCandidates(items, wantedTitle, wantedArtist = '', wantedDurSec = 0) {
  return [...items]
    .map(item => ({ item, score: scoreTrackCandidate(item, wantedTitle, wantedArtist, wantedDurSec) }))
    .sort((a, b) => b.score - a.score)
    .map(x => x.item);
}

async function resolveSoundCloudUrl(rawUrl) {
  // Follow short on.soundcloud.com redirects safely
  if (/^https?:\/\/on\.soundcloud\.com\//i.test(rawUrl)) {
    try {
      const r = await fetch(rawUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(6_000),
      });
      const finalUrl = r.url || rawUrl;
      r.body?.cancel?.().catch(() => {});
      if (/^https?:\/\/(?:m\.|www\.)?soundcloud\.com\//i.test(finalUrl)) return finalUrl;
    } catch {}
  }
  return rawUrl;
}

async function resolveSoundCloudV2Track(queryOrUrl, requestedBy = 'User', limit = 1, matchMeta = null) {
  const cid = await getSoundCloudClientId();
  if (!cid) return [];
  let raw = String(queryOrUrl || '').trim();
  if (/^https?:\/\/on\.soundcloud\.com\//i.test(raw)) {
    raw = await resolveSoundCloudUrl(raw);
  }
  const isUrl = /^https?:\/\/(?:m\.|www\.)?soundcloud\.com\//i.test(raw);
  try {
    let items = [];
    if (isUrl) {
      const u = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(raw)}&client_id=${encodeURIComponent(cid)}`;
      const r = await fetchAllowlisted(u, ['api-v2.soundcloud.com'], 8_000);
      if (r) {
        const d = await r.json().catch(() => null);
        if (d?.kind === 'track') items = [d];
        else if (Array.isArray(d?.tracks)) items = d.tracks.slice(0, 25);
      }
    } else {
      const u = `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(raw)}&limit=${Math.max(12, limit * 4)}&client_id=${encodeURIComponent(cid)}`;
      const r = await fetchAllowlisted(u, ['api-v2.soundcloud.com'], 8_000);
      if (r) {
        const d = await r.json().catch(() => null);
        items = Array.isArray(d?.collection) ? d.collection : [];
      }
    }
    const usable = items.filter(t => t?.media?.transcodings?.some(tr => tr?.format?.protocol === 'progressive' || tr?.format?.protocol === 'hls'));
    const mapped = usable.map(t => ({
      title: String(t.title || 'SoundCloud Track').slice(0, 140),
      artist: String(t.user?.username || 'SoundCloud').slice(0, 100),
      url: t.permalink_url || raw,
      source: 'soundcloud_v2',
      scId: t.id,
      scTranscodings: t.media.transcodings,
      scAuth: t.track_authorization || '',
      durationSec: Math.floor((Number(t.full_duration || t.duration) || 0) / 1000),
      live: false,
      snipped: t.policy !== 'ALLOW' || !t.media.transcodings.some(tr => !tr.snipped),
      thumbnail: t.artwork_url ? String(t.artwork_url).replace('-large', '-t300x300') : null,
      requestedBy,
    }));
    const ranked = isUrl
      ? mapped
      : rankCandidates(mapped, matchMeta?.title || raw, matchMeta?.artist || '', matchMeta?.durationSec || 0);
    return ranked.slice(0, isUrl ? 25 : Math.max(1, limit));
  } catch {
    return [];
  }
}

async function getSoundCloudStreamUrl(track, retriedAuth = false) {
  const cid = await getSoundCloudClientId(retriedAuth);
  if (!cid) return null;
  let transcodings = track.scTranscodings;
  let auth = track.scAuth || '';
  if (!transcodings?.length) {
    const resolved = await resolveSoundCloudV2Track(track.url || `${track.artist || ''} ${track.title}`, track.requestedBy, 1);
    if (!resolved.length) return null;
    transcodings = resolved[0].scTranscodings;
    auth = resolved[0].scAuth || '';
    if (!track.durationSec && resolved[0].durationSec) track.durationSec = resolved[0].durationSec;
    if (!track.thumbnail && resolved[0].thumbnail) track.thumbnail = resolved[0].thumbnail;
  }
  const ordered = [
    ...transcodings.filter(tr => tr.format?.protocol === 'progressive' && !tr.snipped),
    ...transcodings.filter(tr => tr.format?.protocol === 'hls' && /mp4|aac/i.test(tr.format?.mime_type || '') && !tr.snipped),
    ...transcodings.filter(tr => tr.format?.protocol === 'hls' && !/mp4|aac/i.test(tr.format?.mime_type || '') && !tr.snipped),
    ...transcodings.filter(tr => tr.snipped && tr.format?.protocol === 'progressive'),
    ...transcodings.filter(tr => tr.snipped && tr.format?.protocol === 'hls'),
  ];
  const tried = new Set();
  let sawAuthError = false;
  for (const tr of ordered) {
    if (!tr?.url || tried.has(tr.url)) continue;
    tried.add(tr.url);
    try {
      const mediaUrl = `${tr.url}${tr.url.includes('?') ? '&' : '?'}client_id=${encodeURIComponent(cid)}${auth ? '&track_authorization=' + encodeURIComponent(auth) : ''}`;
      const u = new URL(mediaUrl);
      if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== 'api-v2.soundcloud.com') continue;
      const r = await fetch(u.toString(), {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8_000),
      });
      if (r.status === 401 || r.status === 403) { sawAuthError = true; continue; }
      if (!r.ok) continue;
      const d = await r.json().catch(() => null);
      if (d?.url && isSafeDirectAudioUrl(d.url)) return d.url;
    } catch {}
  }
  if (sawAuthError && !retriedAuth) {
    return getSoundCloudStreamUrl(track, true);
  }
  return null;
}

async function resolveAudiusTracks(query, requestedBy = 'User', limit = 1) {
  try {
    const u = `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=${Math.max(5, limit * 2)}`;
    const r = await fetchAllowlisted(u, ['discoveryprovider.audius.co'], 8_000);
    if (!r) return [];
    const d = await r.json().catch(() => null);
    const items = Array.isArray(d?.data) ? d.data.filter(t => t?.id && t?.is_streamable !== false) : [];
    const mapped = items.map(t => ({
      title: String(t.title || 'Audius Track').slice(0, 140),
      artist: String(t.user?.name || 'Audius').slice(0, 100),
      url: t.permalink ? `https://audius.co${t.permalink}` : `https://discoveryprovider.audius.co/v1/tracks/${t.id}/stream`,
      streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(t.id)}/stream`,
      source: 'audius',
      origin: 'audius',
      durationSec: Number(t.duration) || 0,
      live: false,
      snipped: false,
      thumbnail: t.artwork?.['480x480'] || t.artwork?.['150x150'] || null,
      requestedBy,
    }));
    return rankCandidates(mapped, query, '', 0).slice(0, Math.max(1, limit));
  } catch {
    return [];
  }
}

async function resolveAudiusUrl(rawUrl, requestedBy = 'User') {
  try {
    const u = `https://discoveryprovider.audius.co/v1/resolve?url=${encodeURIComponent(rawUrl)}`;
    const r = await fetchAllowlisted(u, ['discoveryprovider.audius.co'], 8_000);
    if (!r) return [];
    const d = await r.json().catch(() => null);
    const data = d?.data;
    const items = Array.isArray(data) ? data : (data?.tracks ? data.tracks : (data?.id ? [data] : []));
    return items.filter(t => t?.id && t?.is_streamable !== false).slice(0, 25).map(t => ({
      title: String(t.title || 'Audius Track').slice(0, 140),
      artist: String(t.user?.name || 'Audius').slice(0, 100),
      url: t.permalink ? `https://audius.co${t.permalink}` : rawUrl,
      streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(t.id)}/stream`,
      source: 'audius',
      origin: 'audius',
      durationSec: Number(t.duration) || 0,
      live: false,
      snipped: false,
      thumbnail: t.artwork?.['480x480'] || t.artwork?.['150x150'] || null,
      requestedBy,
    }));
  } catch {
    return [];
  }
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function extractYouTubeVideoId(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    const h = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
    if (h === 'youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (h === 'youtube.com' || h === 'music.youtube.com') {
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:\/|$)/);
      if (m) return m[1];
    }
  } catch {}
  return null;
}

function extractYouTubePlaylistId(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    const h = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
    if (h === 'youtube.com' || h === 'music.youtube.com' || h === 'youtu.be') {
      const list = u.searchParams.get('list');
      if (list && /^[A-Za-z0-9_-]{10,64}$/.test(list) && !/^WL$|^LL$/i.test(list)) {
        return list;
      }
    }
  } catch {}
  return null;
}

function parseDurationText(txt) {
  const s = String(txt || '').trim();
  const parts = s.split(':').map(Number);
  if (!parts.length || parts.some(n => !Number.isFinite(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

async function resolveYouTubeVideo(rawUrl, requestedBy = 'User') {
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) return [];
  const isYtMusic = /music\.youtube\.com/i.test(String(rawUrl || ''));
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

  // 1. Official YouTube oEmbed (fast, free, works on YouTube & YouTube Music, zero bot blocks!)
  try {
    const r = await fetchAllowlisted(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(canonicalUrl)}`,
      ['www.youtube.com'],
      7_000,
    );
    if (r) {
      const d = await r.json().catch(() => null);
      if (d?.title) {
        const rawTitle = String(d.title).trim();
        const author = String(d.author_name || '').replace(/\s*-\s*topic$/i, '').trim();
        const cleanTitle = cleanTrackTitle(rawTitle);
        const searchQuery = rawTitle.includes(' - ')
          ? cleanTitle
          : `${author} ${cleanTitle}`.trim();
        const track = {
          title: rawTitle.slice(0, 140),
          artist: author || (isYtMusic ? 'YouTube Music' : 'YouTube'),
          searchQuery: searchQuery || rawTitle,
          url: canonicalUrl,
          youtubeUrl: canonicalUrl,
          source: 'resolve',
          origin: isYtMusic ? 'youtube-music' : 'youtube',
          durationSec: 0,
          live: false,
          thumbnail: d.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          requestedBy,
        };
        return [track];
      }
    }
  } catch {}

  // 2. Fallback: play-dl basic info (may work on residential IPs or with YOUTUBE_COOKIE)
  try {
    const info = await play.video_basic_info(canonicalUrl);
    const v = info?.video_details;
    if (v?.title) {
      return [{
        title: String(v.title).slice(0, 140),
        artist: String(v.channel?.name || '').replace(/\s*-\s*topic$/i, '') || (isYtMusic ? 'YouTube Music' : 'YouTube'),
        searchQuery: cleanTrackTitle(v.title),
        url: canonicalUrl,
        youtubeUrl: canonicalUrl,
        source: 'resolve',
        origin: isYtMusic ? 'youtube-music' : 'youtube',
        durationSec: Number(v.durationInSec) || 0,
        live: Boolean(v.live),
        thumbnail: v.thumbnails?.[v.thumbnails.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        requestedBy,
      }];
    }
  } catch {}

  return [];
}

async function resolveYouTubePlaylist(rawUrl, requestedBy = 'User') {
  const listId = extractYouTubePlaylistId(rawUrl);
  if (!listId) return [];
  const isYtMusic = /music\.youtube\.com/i.test(String(rawUrl || ''));

  // 1. Official YouTube RSS XML feed (zero bot blocks, works for both YT & YT Music playlists!)
  try {
    const r = await fetchAllowlisted(
      `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(listId)}`,
      ['www.youtube.com'],
      8_000,
    );
    if (r) {
      const xml = await r.text();
      const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, 25);
      const tracks = entries.map(e => {
        const vid = (e[1].match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1];
        const rawTitle = decodeXmlEntities((e[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').trim();
        const author = decodeXmlEntities((e[1].match(/<name>([\s\S]*?)<\/name>/) || [])[1] || '').replace(/\s*-\s*topic$/i, '').trim();
        if (!vid || !rawTitle) return null;
        const cleanTitle = cleanTrackTitle(rawTitle);
        const searchQuery = rawTitle.includes(' - ') ? cleanTitle : `${author} ${cleanTitle}`.trim();
        return {
          title: rawTitle.slice(0, 140),
          artist: author || (isYtMusic ? 'YouTube Music' : 'YouTube'),
          searchQuery: searchQuery || rawTitle,
          url: `https://www.youtube.com/watch?v=${vid}`,
          youtubeUrl: `https://www.youtube.com/watch?v=${vid}`,
          source: 'resolve',
          origin: isYtMusic ? 'youtube-music' : 'youtube',
          durationSec: 0,
          live: false,
          thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
          requestedBy,
        };
      }).filter(Boolean);
      if (tracks.length) return tracks;
    }
  } catch {}

  // 2. Fallback: play-dl playlist_info
  try {
    const pl = await play.playlist_info(`https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`, { incomplete: true });
    const vids = (await pl.all_videos()).slice(0, 25);
    if (vids.length) {
      return vids.map(v => {
        const rawTitle = String(v.title || 'YouTube Track').trim();
        const author = String(v.channel?.name || '').replace(/\s*-\s*topic$/i, '').trim();
        const cleanTitle = cleanTrackTitle(rawTitle);
        return {
          title: rawTitle.slice(0, 140),
          artist: author || (isYtMusic ? 'YouTube Music' : 'YouTube'),
          searchQuery: rawTitle.includes(' - ') ? cleanTitle : `${author} ${cleanTitle}`.trim(),
          url: v.url,
          youtubeUrl: v.url,
          source: 'resolve',
          origin: isYtMusic ? 'youtube-music' : 'youtube',
          durationSec: Number(v.durationInSec) || 0,
          live: Boolean(v.live),
          thumbnail: v.thumbnails?.[v.thumbnails.length - 1]?.url || null,
          requestedBy,
        };
      });
    }
  } catch {}

  return [];
}

async function searchYouTubeMetadata(query, requestedBy = 'User', limit = 5) {
  try {
    const r = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!r.ok) return [];
    const html = await r.text();
    const m = html.match(/var ytInitialData = (\{.+?\});<\/script>/s);
    if (!m) return [];
    const data = JSON.parse(m[1]);
    const secs = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    const out = [];
    for (const sec of secs) {
      for (const it of (sec?.itemSectionRenderer?.contents || [])) {
        const vr = it?.videoRenderer;
        if (!vr?.videoId) continue;
        const rawTitle = vr.title?.runs?.map(x => x.text).join('') || '';
        if (!rawTitle) continue;
        const author = (vr.ownerText?.runs?.[0]?.text || '').replace(/\s*-\s*topic$/i, '').trim();
        const durSec = parseDurationText(vr.lengthText?.simpleText || '');
        const cleanTitle = cleanTrackTitle(rawTitle);
        out.push({
          title: rawTitle.slice(0, 140),
          artist: author || 'YouTube',
          searchQuery: rawTitle.includes(' - ') ? cleanTitle : `${author} ${cleanTitle}`.trim(),
          url: `https://www.youtube.com/watch?v=${vr.videoId}`,
          youtubeUrl: `https://www.youtube.com/watch?v=${vr.videoId}`,
          source: 'resolve',
          origin: 'youtube',
          durationSec: durSec,
          live: !vr.lengthText?.simpleText,
          thumbnail: `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`,
          requestedBy,
        });
        if (out.length >= Math.max(1, limit)) return out;
      }
    }
    return out;
  } catch {
    return [];
  }
}

function isHlsUrl(raw) {
  return /\.m3u8(\?|$)|\/hls\/|playlist\.m3u8/i.test(String(raw || ''));
}

async function openNodeHttpStream(url, { isLive = false } = {}) {
  const controller = new AbortController();
  const connectTimer = setTimeout(() => controller.abort(new Error('Audio HTTP connection timed out.')), isLive ? 10_000 : 8_000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        'Accept': '*/*',
        'Icy-MetaData': '0',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(connectTimer);
    if (!res.ok) {
      res.body?.cancel?.().catch(() => {});
      throw new Error(`Audio server returned HTTP ${res.status}.`);
    }
    const ctype = String(res.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('text/html')) {
      res.body?.cancel?.().catch(() => {});
      throw new Error('Audio URL returned an HTML page instead of audio.');
    }
    if (!res.body) throw new Error('Audio server returned an empty response body.');
    const nodeStream = Readable.fromWeb(res.body);
    return { nodeStream, controller };
  } catch (err) {
    clearTimeout(connectTimer);
    controller.abort();
    throw err;
  }
}

async function spawnFfmpegPcm(st, inputUrlOrStream, { seekSec = 0, isLive = false, verifyFirstByte = true } = {}) {
  killFfmpeg(st);

  let streamInput = inputUrlOrStream;
  let fetchController = null;
  let directUrl = false;

  // Fetch non-HLS HTTP(S) audio via Node's native DNS/TLS stack and pipe bytes to ffmpeg stdin.
  // This avoids static ffmpeg DNS/TLS segfaults (code null) in minimal Linux containers like Railway.
  if (typeof inputUrlOrStream === 'string' && /^https?:\/\//i.test(inputUrlOrStream)) {
    if (isHlsUrl(inputUrlOrStream)) {
      directUrl = true;
    } else {
      const opened = await openNodeHttpStream(inputUrlOrStream, { isLive });
      streamInput = opened.nodeStream;
      fetchController = opened.controller;
      st.streamAbort = fetchController;
    }
  }

  // Keep memory footprint minimal for constrained containers (Railway hobby/trial RAM limits)
  const args = ['-loglevel', 'warning', '-threads', '1', '-probesize', '128k', '-analyzeduration', '1000000'];
  if (directUrl) {
    args.push('-user_agent', 'Mozilla/5.0');
    args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    if (seekSec > 0 && !isLive) {
      args.push('-ss', String(Math.floor(seekSec)));
    }
    args.push('-i', inputUrlOrStream);
  } else {
    args.push('-i', 'pipe:0');
    if (seekSec > 0 && !isLive) {
      args.push('-ss', String(Math.floor(seekSec)));
    }
  }
  const af = AUDIO_FILTERS[st.filter || 'off'];
  if (af) args.push('-af', af);
  args.push('-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1');

  let proc;
  try {
    proc = spawn(ffmpegPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (err) {
    try { fetchController?.abort(); } catch {}
    if (st.streamAbort === fetchController) st.streamAbort = null;
    throw new Error(`ffmpeg failed to start (${ffmpegPath}): ${err.message}`);
  }
  st.ffmpegProc = proc;
  let lastStderr = '';
  proc.stderr?.on('data', chunk => {
    const text = String(chunk || '').trim();
    if (text) lastStderr = text.slice(-240);
  });
  proc.on('error', err => {
    st.lastError = `ffmpeg error (${ffmpegPath}): ${err.message}`;
  });
  proc.on('close', (code, signal) => {
    if (fetchController && st.streamAbort === fetchController) {
      try { fetchController.abort(); } catch {}
      st.streamAbort = null;
    }
    if ((signal && signal !== 'SIGKILL') || (code && code !== 0 && code !== 255)) {
      const reason = signal ? `signal ${signal}` : `code ${code}`;
      st.logFn?.(`ffmpeg exited (${reason}, ${ffmpegPath})${lastStderr ? `: ${lastStderr}` : ''}`, 'error');
    }
  });
  if (!directUrl && streamInput?.pipe) {
    streamInput.on('error', () => { try { proc.stdin.end(); } catch {} });
    streamInput.pipe(proc.stdin).on('error', () => {});
  } else {
    try { proc.stdin.end(); } catch {}
  }

  // Wait for first real PCM chunk so broken/404 streams trigger automatic fallback instead of silent playback
  if (verifyFirstByte) {
    await new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        proc.stdout.removeListener('data', onData);
        proc.removeListener('error', onErr);
        proc.removeListener('close', onClose);
        if (err) {
          try { fetchController?.abort(); } catch {}
          if (st.streamAbort === fetchController) st.streamAbort = null;
          try { proc.kill('SIGKILL'); } catch {}
          if (st.ffmpegProc === proc) st.ffmpegProc = null;
          reject(err);
        } else {
          resolve();
        }
      };
      const onData = chunk => {
        // Put the first chunk right back so zero audio is lost
        proc.stdout.pause();
        proc.stdout.unshift(chunk);
        done(null);
      };
      const onErr = err => done(new Error(`ffmpeg failed to start (${ffmpegPath}): ${err.message}`));
      const onClose = (code, signal) => {
        const why = signal ? `signal ${signal}` : `code ${code}`;
        done(new Error(lastStderr || `Stream ended before audio started (${why}, ffmpeg=${ffmpegPath}).`));
      };
      const timer = setTimeout(() => done(new Error('Audio stream timed out before producing sound.')), isLive ? 10_000 : 8_000);
      proc.stdout.once('data', onData);
      proc.once('error', onErr);
      proc.once('close', onClose);
    });
  }

  return createAudioResource(proc.stdout, {
    inputType: StreamType.Raw,
    inlineVolume: true,
  });
}

function parseSeekSeconds(raw) {
  const s = String(raw || '').trim();
  if (/^\d+$/.test(s)) return Number(s);
  const m = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]);
}

const RADIO_STATIONS = [
  { key: 'chillhop', name: 'Chillhop / Lofi Beats', url: 'https://streams.fluxfm.de/Chillhop/mp3-128/streams.fluxfm.de/', artist: 'FluxFM · 24/7 Live' },
  { key: 'chillsynth', name: 'Chillsynth (Dreamy Synthwave)', url: 'https://stream.nightride.fm/chillsynth.mp3', artist: 'Nightride FM · 24/7 Live' },
  { key: 'nightride', name: 'Nightride (Retrowave / Drive)', url: 'https://stream.nightride.fm/nightride.mp3', artist: 'Nightride FM · 24/7 Live' },
  { key: 'listenmoe', name: 'LISTEN.moe (J-Pop / Anime)', url: 'https://listen.moe/stream', artist: 'LISTEN.moe · 24/7 Live' },
  { key: 'paradise', name: 'Radio Paradise (Eclectic / Chill)', url: 'https://stream.radioparadise.com/aac-128', artist: 'Radio Paradise · 24/7 Live' },
  { key: 'kexp', name: 'KEXP (Indie / Alternative)', url: 'https://kexp-mp3-128.streamguys1.com/kexp128.mp3', artist: 'KEXP · 24/7 Live' },
  { key: 'ibiza', name: 'Ibiza Global (House / Electronic)', url: 'https://listenssl.ibizaglobalradio.com:8024/ibizaglobalradio.mp3', artist: 'Ibiza Global · 24/7 Live' },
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
      // Keep playing smoothly during brief voice state updates (e.g. unmuting from AFK mode)
      behaviors: { noSubscriber: NoSubscriberBehavior.Play },
    });
    const st = {
      guildId,
      player,
      channelId: null,
      textChannelId: null,
      queue: [],
      history: [],
      current: null,
      resource: null,
      ffmpegProc: null,
      streamAbort: null,
      volume: 80, // 0..150
      loop: 'off', // 'off' | 'track' | 'queue'
      filter: 'off',
      autoplay: false,
      stay247: false,
      paused: false,
      seekOffsetSec: 0,
      startedAt: null,
      pausedAt: null,
      accumulatedPausedMs: 0,
      lastError: '',
      transitioning: false,
      suppressNextAnnounce: false,
      onFinishCallback: null,
      announceFn: null,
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
  if (st.streamAbort) {
    try { st.streamAbort.abort(); } catch {}
    st.streamAbort = null;
  }
  if (st.ffmpegProc) {
    try { st.ffmpegProc.kill('SIGKILL'); } catch {}
    st.ffmpegProc = null;
  }
}

function isMusicActive(guildId) {
  const st = states.get(guildId);
  return Boolean(st && (st.current || st.queue.length > 0 || st.transitioning || st.stay247));
}

function is247(guildId) {
  return Boolean(states.get(guildId)?.stay247);
}

function getPositionMs(st) {
  if (!st.current || !st.startedAt) return 0;
  const now = st.paused && st.pausedAt ? st.pausedAt : Date.now();
  return Math.max(0, (st.seekOffsetSec || 0) * 1000 + (now - st.startedAt - st.accumulatedPausedMs));
}

function summaryForGuild(guildId) {
  const st = states.get(guildId);
  if (!st) {
    return { active: false, paused: false, volume: 80, loop: 'off', filter: 'off', autoplay: false, stay247: false, queue: [], current: null, channelId: null };
  }
  const posMs = getPositionMs(st);
  return {
    active: Boolean(st.current),
    paused: Boolean(st.paused),
    channelId: st.channelId,
    volume: st.volume,
    loop: st.loop,
    filter: st.filter || 'off',
    autoplay: Boolean(st.autoplay),
    stay247: Boolean(st.stay247),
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

  // 5. Audius URL (direct track/playlist)
  if (/^https?:\/\/(?:www\.)?audius\.co\//i.test(q)) {
    const aud = await resolveAudiusUrl(q, requestedBy);
    if (aud.length) return aud;
  }

  // 6. YouTube & YouTube Music playlists (via RSS XML — zero bot blocks!)
  const ytPlaylistId = extractYouTubePlaylistId(q);
  const ytVideoId = extractYouTubeVideoId(q);
  if (ytPlaylistId && (!ytVideoId || /\/playlist\b/i.test(q))) {
    const plTracks = await resolveYouTubePlaylist(q, requestedBy);
    if (plTracks.length) return plTracks;
  }

  // 7. YouTube & YouTube Music video URL (oEmbed — zero bot blocks!)
  if (ytVideoId) {
    const ytTrack = await resolveYouTubeVideo(q, requestedBy);
    if (ytTrack.length) return ytTrack;
    if (ytPlaylistId) {
      const plTracks = await resolveYouTubePlaylist(q, requestedBy);
      if (plTracks.length) return plTracks;
    }
  }

  // 8. SoundCloud URL (direct v2 API + on.soundcloud.com short links)
  if (/^https?:\/\/(?:m\.|www\.|on\.)?soundcloud\.com\//i.test(q)) {
    const sc = await resolveSoundCloudV2Track(q, requestedBy, limit);
    if (sc.length) return sc;
  }

  // 9. Plain text search: YouTube metadata (accurate song titles) or SoundCloud full-length -> Audius
  if (limit > 1) {
    const ytMeta = await searchYouTubeMetadata(q, requestedBy, limit);
    if (ytMeta.length) return ytMeta;
  }

  const scSearch = await resolveSoundCloudV2Track(q, requestedBy, Math.max(limit, 3));
  if (scSearch.length && scSearch.some(t => !t.snipped)) {
    return scSearch.slice(0, Math.max(1, limit));
  }

  const ytMeta = await searchYouTubeMetadata(q, requestedBy, limit);
  if (ytMeta.length) return ytMeta;

  if (scSearch.length) return scSearch.slice(0, Math.max(1, limit));

  const audius = await resolveAudiusTracks(q, requestedBy, limit);
  if (audius.length) return audius;

  return [];
}

async function tryPlayResolvedCandidates(st, track, seekSec = 0) {
  const q = track.searchQuery || `${track.artist || ''} ${cleanTrackTitle(track.title)}`.trim();
  const meta = { title: cleanTrackTitle(track.title), artist: track.artist || '', durationSec: track.durationSec || 0 };

  // If YOUTUBE_COOKIE is configured and we have a YouTube URL, try YouTube directly first
  if (process.env.YOUTUBE_COOKIE && (track.youtubeUrl || extractYouTubeVideoId(track.url))) {
    try {
      const ytUrl = track.youtubeUrl || track.url;
      const streamInfo = await play.stream(ytUrl, { discordPlayerCompatibility: true });
      track.resolvedSource = 'youtube';
      return await spawnFfmpegPcm(st, streamInfo.stream, { seekSec, isLive: Boolean(track.live) });
    } catch {}
  }

  // 1. Try top ranked full-length SoundCloud v2 candidates (artist+title, then title-only if needed)
  const titleOnly = cleanTrackTitle(track.title);
  const queries = [q];
  if (titleOnly && titleOnly.toLowerCase() !== q.toLowerCase()) queries.push(titleOnly);

  let scCandidates = [];
  for (const searchQ of queries) {
    const found = await resolveSoundCloudV2Track(searchQ, track.requestedBy, 5, meta);
    if (!found.length) {
      st.logFn?.(`SoundCloud search returned no results for "${searchQ}".`, 'voice');
    }
    if (found.length) scCandidates = [...scCandidates, ...found];
    const fullSc = found.filter(c => !c.snipped);
    for (const cand of fullSc) {
      const streamUrl = await getSoundCloudStreamUrl(cand);
      if (!streamUrl) {
        st.logFn?.(`SoundCloud stream URL unavailable for "${cand.title}".`, 'voice');
        continue;
      }
      try {
        const res = await spawnFfmpegPcm(st, streamUrl, { seekSec, isLive: false });
        if (!track.durationSec && cand.durationSec) track.durationSec = cand.durationSec;
        if (!track.thumbnail && cand.thumbnail) track.thumbnail = cand.thumbnail;
        track.resolvedSource = 'soundcloud';
        return res;
      } catch (err) {
        st.logFn?.(`SoundCloud candidate failed (${cand.title}): ${err.message}`, 'voice');
      }
    }
  }

  // 2. Try Audius full-length streams with live first-byte verification
  const audCandidates = await resolveAudiusTracks(q, track.requestedBy, 2);
  for (const cand of audCandidates) {
    try {
      const res = await spawnFfmpegPcm(st, cand.streamUrl, { seekSec, isLive: false });
      if (!track.durationSec && cand.durationSec) track.durationSec = cand.durationSec;
      if (!track.thumbnail && cand.thumbnail) track.thumbnail = cand.thumbnail;
      track.resolvedSource = 'audius';
      return res;
    } catch (err) {
      st.logFn?.(`Audius candidate failed (${cand.title}): ${err.message}`, 'voice');
    }
  }

  // 3. Last resort: any remaining SoundCloud match (even if flagged snipped)
  for (const cand of scCandidates.filter(c => c.snipped).slice(0, 2)) {
    const streamUrl = await getSoundCloudStreamUrl(cand);
    if (!streamUrl) continue;
    try {
      const res = await spawnFfmpegPcm(st, streamUrl, { seekSec, isLive: false });
      track.resolvedSource = 'soundcloud';
      return res;
    } catch {}
  }

  throw new Error(`Could not find playable audio for "${track.title}".${scCandidates.length ? '' : ' (No matching SoundCloud/Audius stream found — check Railway logs for details.)'}`);
}

async function createResourceForTrack(st, track, seekSec = 0) {
  killFfmpeg(st);

  if (track.source === 'direct') {
    if (!isSafeDirectAudioUrl(track.url)) throw new Error('Blocked unsafe audio URL.');
    return await spawnFfmpegPcm(st, track.url, { seekSec, isLive: Boolean(track.live) });
  }

  if (track.source === 'audius') {
    const streamUrl = track.streamUrl || track.url;
    if (!isSafeDirectAudioUrl(streamUrl)) throw new Error('Invalid Audius stream URL.');
    return await spawnFfmpegPcm(st, streamUrl, { seekSec, isLive: false });
  }

  if (track.source === 'soundcloud_v2' || track.source === 'soundcloud') {
    const streamUrl = await getSoundCloudStreamUrl(track);
    if (!streamUrl) throw new Error('Could not obtain SoundCloud audio stream.');
    return await spawnFfmpegPcm(st, streamUrl, { seekSec, isLive: false });
  }

  if (track.source === 'youtube') {
    if (process.env.YOUTUBE_COOKIE) {
      const streamInfo = await play.stream(track.url, { discordPlayerCompatibility: true });
      return await spawnFfmpegPcm(st, streamInfo.stream, { seekSec, isLive: Boolean(track.live) });
    }
    return await tryPlayResolvedCandidates(st, track, seekSec);
  }

  if (track.source === 'resolve') {
    return await tryPlayResolvedCandidates(st, track, seekSec);
  }

  throw new Error('Unsupported track source.');
}

async function createResourceWithFallback(st, track, seekSec = 0) {
  try {
    return await createResourceForTrack(st, track, seekSec);
  } catch (err) {
    if (track.source === 'youtube' || track.source === 'soundcloud_v2' || track.source === 'soundcloud' || track.source === 'audius') {
      st.logFn?.(`Primary stream failed for "${track.title}" (${err.message}); trying backup sources…`, 'voice');
      try {
        return await tryPlayResolvedCandidates(st, track, seekSec);
      } catch {}
    }
    throw err;
  }
}

async function connectForMusic(guild, voiceChannel, st) {
  const perms = voiceChannel.permissionsFor(guild.members.me);
  if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
    throw new Error(`I need View Channel, Connect, and Speak permissions in #${voiceChannel.name}.`);
  }
  const attachConnError = c => {
    if (!c || c.__musicErrAttached) return;
    c.__musicErrAttached = true;
    c.on('error', err => st.logFn?.(`Voice connection error in ${guild.name}: ${err.message}`, 'error'));
  };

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
    attachConnError(conn);
    await entersState(conn, VoiceConnectionStatus.Ready, 15_000);
  } else {
    attachConnError(conn);
    if (conn.state.status !== VoiceConnectionStatus.Ready) {
      try {
        await entersState(conn, VoiceConnectionStatus.Ready, 10_000);
      } catch {
        conn.destroy();
        conn = joinVoiceChannel({
          channelId: voiceChannel.id,
          guildId: guild.id,
          adapterCreator: guild.voiceAdapterCreator,
          selfMute: false,
          selfDeaf: true,
        });
        attachConnError(conn);
        await entersState(conn, VoiceConnectionStatus.Ready, 15_000);
      }
    }
    // Switching from muted AFK mode in the same VC: send gateway op4 directly to avoid dropping UDP packets
    const meVoice = guild.members.me?.voice;
    if (meVoice?.selfMute !== false || meVoice?.selfDeaf !== true) {
      try {
        guild.shard?.send({
          op: 4,
          d: { guild_id: guild.id, channel_id: voiceChannel.id, self_mute: false, self_deaf: true },
        });
      } catch {
        conn.rejoin({ channelId: voiceChannel.id, selfMute: false, selfDeaf: true });
      }
    }
  }
  // If placed in a Stage channel, request/unsuppress speaking if allowed
  if (guild.members.me?.voice?.suppress) {
    await guild.members.me.voice.setSuppressed(false).catch(() => {});
  }
  if (guild.members.me?.voice?.serverMute) {
    st.logFn?.(`Warning: bot is server-muted in ${guild.name} — audio won't be heard until unmuted!`, 'error');
  }
  st.channelId = voiceChannel.id;
  conn.subscribe(st.player);
  return conn;
}

async function announceTrack(st, track, isFallback = false) {
  if (!st.announceFn || !st.textChannelId || !track) return;
  try {
    await st.announceFn(st.guildId, st.textChannelId, {
      content: `🎶 **${track.title}** is playing now!${isFallback ? ' *(via backup stream)*' : ''}`,
      embeds: [buildNowPlayingEmbed(st)],
      components: buildControls(st.guildId, st),
    });
  } catch {}
}

async function tryAutoplayNext(st, lastTrack) {
  if (!st.autoplay || !lastTrack) return null;
  const seed = cleanTrackTitle(lastTrack.artist || lastTrack.title);
  if (!seed) return null;
  const recentTitles = new Set((st.history || []).slice(-10).map(t => t.title.toLowerCase()));
  recentTitles.add(String(lastTrack.title || '').toLowerCase());
  const candidates = await resolveSoundCloudV2Track(seed, 'Autoplay', 6);
  const pick = candidates.find(t => !t.snipped && !recentTitles.has(t.title.toLowerCase()))
    || candidates.find(t => !recentTitles.has(t.title.toLowerCase()));
  return pick || null;
}

async function playNext(st, wasError = false, opts = {}) {
  if (st.transitioning) return;
  st.transitioning = true;
  try {
    const prev = st.current;
    if (!wasError && prev && !opts.keepCurrent) {
      if (st.loop === 'track') {
        st.queue.unshift(prev);
      } else {
        st.history = [...(st.history || []), prev].slice(-25);
        if (st.loop === 'queue') st.queue.push(prev);
      }
    }

    let next = opts.keepCurrent ? prev : (st.queue.shift() || null);
    if (!next && !wasError && st.autoplay && prev) {
      next = await tryAutoplayNext(st, prev);
    }

    st.current = next;
    st.resource = null;
    st.paused = false;
    st.pausedAt = null;
    st.accumulatedPausedMs = 0;
    st.seekOffsetSec = Number(opts.seekSec) || 0;

    if (!next) {
      st.startedAt = null;
      st.player.stop(true);
      if (st.announceFn && st.textChannelId && prev) {
        st.announceFn(st.guildId, st.textChannelId, { content: 'Queue finished — add more songs with `play`!' }).catch(() => {});
      }
      if (!st.stay247) st.onFinishCallback?.(st.guildId);
      return;
    }

    try {
      const resource = await createResourceWithFallback(st, next, st.seekOffsetSec);
      resource.volume?.setVolume(Math.max(0, Math.min(1.5, st.volume / 100)));
      st.resource = resource;
      st.startedAt = Date.now();
      st.lastError = '';
      st.player.play(resource);
      st.logFn?.(`Now playing "${next.title}" (${next.resolvedSource || next.origin || next.source})`, 'voice');
      if (st.suppressNextAnnounce) {
        st.suppressNextAnnounce = false;
      } else if (!opts.silent) {
        announceTrack(st, next, Boolean(next.resolvedSource));
      }
    } catch (err) {
      st.lastError = err?.message || 'Could not stream track.';
      st.logFn?.(`Failed to play "${next.title}": ${st.lastError}`, 'error');
      const wasSuppressed = st.suppressNextAnnounce;
      st.suppressNextAnnounce = false;
      if (!wasSuppressed && st.announceFn && st.textChannelId && st.queue.length === 0) {
        st.announceFn(st.guildId, st.textChannelId, { content: `Could not play **${next.title}**: ${st.lastError}` }).catch(() => {});
      }
      st.current = null;
      st.transitioning = false;
      if (st.queue.length > 0) await playNext(st, true);
      else if (!st.stay247) st.onFinishCallback?.(st.guildId);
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
    new ButtonBuilder().setCustomId(`music:act:previous:${guildId}`).setLabel('Prev').setStyle(ButtonStyle.Secondary).setEmoji('⏮️').setDisabled(!(st.history?.length)),
    new ButtonBuilder().setCustomId(`music:act:skip:${guildId}`).setLabel('Skip').setStyle(ButtonStyle.Primary).setEmoji('⏭️'),
    new ButtonBuilder().setCustomId(`music:act:stop:${guildId}`).setLabel('Stop').setStyle(ButtonStyle.Danger).setEmoji('⏹️'),
    new ButtonBuilder().setCustomId(`music:act:shuffle:${guildId}`).setLabel('Shuffle').setStyle(ButtonStyle.Secondary).setEmoji('🔀'),
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`music:act:loop:${guildId}`).setLabel(loopLabel).setStyle(st.loop === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success).setEmoji('🔁'),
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
      .setDescription('Nothing is playing right now. Use `/music play <song>` or `!play <song>`.');
  }
  const posSec = Math.floor(getPositionMs(st) / 1000);
  const emb = new EmbedBuilder()
    .setColor(st.paused ? 0xf59e0b : 0x22c55e)
    .setTitle(st.paused ? '⏸️ Paused' : `🎶 ${t.title} is playing now!`.slice(0, 256))
    .setDescription(`**[${t.title}](${t.url})**\n${t.artist ? `${t.artist}\n` : ''}${makeProgressBar(posSec, t.live ? 0 : t.durationSec)}`)
    .addFields(
      { name: 'Requested by', value: String(t.requestedBy || 'User'), inline: true },
      { name: 'Volume', value: `${st.volume}%`, inline: true },
      { name: 'Loop / Filter', value: `${st.loop === 'off' ? 'Off' : st.loop} · ${st.filter && st.filter !== 'off' ? st.filter : 'None'}`, inline: true },
      { name: 'Source', value: String(t.resolvedSource || t.origin || t.source).toUpperCase().replace('_V2', ''), inline: true },
      { name: 'Autoplay / 24-7', value: `${st.autoplay ? 'On' : 'Off'} / ${st.stay247 ? 'On' : 'Off'}`, inline: true },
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
  if (action === 'previous' || action === 'back') {
    if (!st.history?.length) return 'No previous track in history yet.';
    const prev = st.history.pop();
    if (st.current) st.queue.unshift(st.current);
    st.queue.unshift(prev);
    st.player.stop(true);
    return `Going back to **${prev.title}**.`;
  }
  if (action === 'replay' || action === 'restart') {
    if (!st.current) return 'Nothing is playing.';
    playNext(st, false, { keepCurrent: true, seekSec: 0, silent: true }).catch(() => {});
    return `Replaying **${st.current.title}** from the start.`;
  }
  if (action === 'skipto' || action === 'jump') {
    const pos = Number(value);
    if (!Number.isInteger(pos) || pos < 1 || pos > st.queue.length) {
      return `Pick a queue position from 1 to ${st.queue.length || 1}.`;
    }
    st.queue.splice(0, pos - 1);
    const target = st.queue[0];
    st.player.stop(true);
    return `Jumping to **${target.title}**!`;
  }
  if (action === 'move') {
    const [fromStr, toStr] = String(value || '').split(/[\s,:]+/);
    const from = Number(fromStr), to = Number(toStr);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < 1 || from > st.queue.length || to > st.queue.length) {
      return `Use two positions between 1 and ${st.queue.length || 1}.`;
    }
    const [item] = st.queue.splice(from - 1, 1);
    st.queue.splice(to - 1, 0, item);
    return `Moved **${item.title}** from #${from} to #${to}.`;
  }
  if (action === 'removedupes' || action === 'dedupe') {
    const seen = new Set(st.current ? [st.current.title.toLowerCase()] : []);
    const before = st.queue.length;
    st.queue = st.queue.filter(t => {
      const k = t.title.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const removed = before - st.queue.length;
    return removed ? `Removed **${removed}** duplicate track(s) from the queue.` : 'No duplicate tracks found.';
  }
  if (action === 'filter') {
    const preset = String(value || 'off').toLowerCase().trim();
    if (!(preset in AUDIO_FILTERS)) {
      return `Available filters: ${Object.keys(AUDIO_FILTERS).map(k => `\`${k}\``).join(', ')}`;
    }
    st.filter = preset;
    if (st.current) {
      const curSec = Math.floor(getPositionMs(st) / 1000);
      playNext(st, false, { keepCurrent: true, seekSec: st.current.live ? 0 : curSec, silent: true }).catch(() => {});
    }
    return preset === 'off' ? 'Audio filters turned **off**.' : `Audio filter set to **${preset}**!`;
  }
  if (action === 'seek') {
    if (!st.current || st.current.live) return 'Seeking is only available for non-live tracks.';
    const sec = parseSeekSeconds(value);
    if (sec === null || sec < 0 || (st.current.durationSec && sec > st.current.durationSec)) {
      return `Provide a valid time (e.g. \`1:30\` or \`90\`).`;
    }
    playNext(st, false, { keepCurrent: true, seekSec: sec, silent: true }).catch(() => {});
    return `Seeked to **${formatSec(sec)}**.`;
  }
  if (action === 'autoplay') {
    const v = String(value || '').toLowerCase();
    st.autoplay = v === 'on' ? true : v === 'off' ? false : !st.autoplay;
    return `Autoplay is now **${st.autoplay ? 'ON' : 'OFF'}**.`;
  }
  if (action === '247') {
    const v = String(value || '').toLowerCase();
    st.stay247 = v === 'on' ? true : v === 'off' ? false : !st.stay247;
    return `24/7 Music Mode is now **${st.stay247 ? 'ON' : 'OFF'}**.`;
  }
  return 'Unknown music control.';
}

async function enqueueAndPlay({ guild, voiceChannel, track, textChannelId = null, logFn = null, onFinishCallback = null, announceFn = null, suppressAnnounce = false }) {
  const st = getState(guild.id);
  if (logFn) st.logFn = logFn;
  if (onFinishCallback) st.onFinishCallback = onFinishCallback;
  if (announceFn) st.announceFn = announceFn;
  if (textChannelId) st.textChannelId = textChannelId;
  if (st.queue.length >= MAX_QUEUE) {
    throw new Error(`Queue is full (max ${MAX_QUEUE} tracks).`);
  }
  await connectForMusic(guild, voiceChannel, st);
  const wasIdle = !st.current;
  st.queue.push(track);
  if (wasIdle) {
    st.suppressNextAnnounce = Boolean(suppressAnnounce);
    await playNext(st, false);
    if (!st.current) {
      throw new Error(st.lastError || 'Could not play that track — try a different song or `/music radio`.');
    }
    return { queued: false, state: st, track: st.current };
  }
  return { queued: true, position: st.queue.length, state: st, track };
}

async function enqueueManyAndPlay({ guild, voiceChannel, tracks, textChannelId = null, logFn = null, onFinishCallback = null, announceFn = null, suppressAnnounce = false }) {
  const list = (Array.isArray(tracks) ? tracks : []).filter(Boolean);
  if (!list.length) throw new Error('No tracks to play.');
  const st = getState(guild.id);
  if (logFn) st.logFn = logFn;
  if (onFinishCallback) st.onFinishCallback = onFinishCallback;
  if (announceFn) st.announceFn = announceFn;
  if (textChannelId) st.textChannelId = textChannelId;
  const space = Math.max(0, MAX_QUEUE - st.queue.length);
  if (space <= 0) throw new Error(`Queue is full (max ${MAX_QUEUE} tracks).`);
  const toAdd = list.slice(0, space);
  await connectForMusic(guild, voiceChannel, st);
  const wasIdle = !st.current;
  const startPos = st.queue.length + 1;
  st.queue.push(...toAdd);
  if (wasIdle) {
    st.suppressNextAnnounce = Boolean(suppressAnnounce);
    await playNext(st, false);
    if (!st.current) {
      throw new Error(st.lastError || 'Could not play that track — try a different song or `/music radio`.');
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
    .addStringOption(o => o.setName('query').setDescription('Song title or Artist - Title (defaults to now playing)').setMaxLength(200)))
  .addSubcommand(sc => sc.setName('previous').setDescription('Go back to the previous track'))
  .addSubcommand(sc => sc.setName('replay').setDescription('Restart the current track from 0:00'))
  .addSubcommand(sc => sc.setName('skipto').setDescription('Jump to a specific track number in the queue')
    .addIntegerOption(o => o.setName('position').setDescription('Queue number').setRequired(true).setMinValue(1).setMaxValue(MAX_QUEUE)))
  .addSubcommand(sc => sc.setName('move').setDescription('Move a song to a different position in the queue')
    .addIntegerOption(o => o.setName('from').setDescription('Current position').setRequired(true).setMinValue(1).setMaxValue(MAX_QUEUE))
    .addIntegerOption(o => o.setName('to').setDescription('New position').setRequired(true).setMinValue(1).setMaxValue(MAX_QUEUE)))
  .addSubcommand(sc => sc.setName('removedupes').setDescription('Remove duplicate songs from the queue'))
  .addSubcommand(sc => sc.setName('seek').setDescription('Seek to a timestamp (e.g. 1:30 or 90)')
    .addStringOption(o => o.setName('time').setDescription('mm:ss or seconds').setRequired(true).setMaxLength(10)))
  .addSubcommand(sc => sc.setName('filter').setDescription('Apply a live audio effect filter')
    .addStringOption(o => o.setName('preset').setDescription('Filter preset').setRequired(true)
      .addChoices(...Object.keys(AUDIO_FILTERS).map(k => ({ name: k, value: k })))))
  .addSubcommand(sc => sc.setName('autoplay').setDescription('Toggle automatic related songs when queue finishes')
    .addStringOption(o => o.setName('mode').setDescription('On or Off').addChoices({ name: 'On', value: 'on' }, { name: 'Off', value: 'off' })))
  .addSubcommand(sc => sc.setName('247').setDescription('Toggle staying in the voice channel 24/7 after queue ends')
    .addStringOption(o => o.setName('mode').setDescription('On or Off').addChoices({ name: 'On', value: 'on' }, { name: 'Off', value: 'off' })))
  .addSubcommand(sc => sc.setName('grab').setDescription('DM yourself the current track link and details'));

async function handleSlash(i, { log, onFinishCallback, announceFn }) {
  const sub = i.options.getSubcommand();
  const guild = i.guild;
  const st = getState(guild.id);
  st.logFn = log;
  st.onFinishCallback = onFinishCallback;
  if (announceFn) st.announceFn = announceFn;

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
        const res = await enqueueAndPlay({ guild, voiceChannel: vc, track, textChannelId: i.channelId, logFn: log, onFinishCallback, announceFn, suppressAnnounce: true });
        if (res.queued) {
          return i.editReply({ content: `Queued **${track.title}** at #${res.position}.`, allowedMentions: { parse: [] } });
        }
        return i.editReply({ content: `🎶 **${track.title}** is playing now!`, embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st), allowedMentions: { parse: [] } });
      }

      const query = i.options.getString('query', true);
      if (sub === 'search') {
        const results = await resolveTracks(query, i.user.displayName, 5);
        if (!results.length) {
          return i.editReply({ content: 'No matching tracks found. Try a different search or paste a URL.' });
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
      const res = await enqueueManyAndPlay({ guild, voiceChannel: vc, tracks, textChannelId: i.channelId, logFn: log, onFinishCallback, announceFn, suppressAnnounce: true });
      if (res.added > 1) {
        const msg = res.queued
          ? `➕ Added **${res.added}** tracks starting at **#${res.position}**.`
          : `🎶 **${st.current.title}** is playing now! *(Added ${res.added} tracks)*`;
        return i.editReply({ content: msg, embeds: res.queued ? [] : [buildNowPlayingEmbed(st)], components: res.queued ? [] : buildControls(guild.id, st), allowedMentions: { parse: [] } });
      }
      if (res.queued) {
        return i.editReply({ content: `➕ Queued **${tracks[0].title}** at position **#${res.position}** (\`${tracks[0].live ? 'LIVE' : formatSec(tracks[0].durationSec)}\`).`, allowedMentions: { parse: [] } });
      }
      return i.editReply({ content: `🎶 **${st.current.title}** is playing now!`, embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st), allowedMentions: { parse: [] } });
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

  if (sub === 'grab') {
    if (!st.current) return i.reply({ content: 'Nothing is playing right now.', flags: MessageFlags.Ephemeral });
    try {
      await i.user.send({ embeds: [buildNowPlayingEmbed(st)] });
      return i.reply({ content: `📬 Sent **${st.current.title}** to your DMs!`, flags: MessageFlags.Ephemeral });
    } catch {
      return i.reply({ content: `I couldn't DM you — here's the link: ${st.current.url}`, flags: MessageFlags.Ephemeral });
    }
  }

  if (sub === 'queue') return i.reply({ embeds: [buildQueueEmbed(st)], allowedMentions: { parse: [] } });
  if (sub === 'nowplaying') return i.reply({ embeds: [buildNowPlayingEmbed(st)], components: st.current ? buildControls(guild.id, st) : [], allowedMentions: { parse: [] } });
  if (sub === 'volume') return i.reply({ content: applyControl(st, 'volume', i.options.getInteger('level', true)), allowedMentions: { parse: [] } });
  if (sub === 'loop') return i.reply({ content: applyControl(st, 'loop', i.options.getString('mode', true)), allowedMentions: { parse: [] } });
  if (sub === 'remove') return i.reply({ content: applyControl(st, 'remove', i.options.getInteger('position', true)), allowedMentions: { parse: [] } });
  if (sub === 'skipto') return i.reply({ content: applyControl(st, 'skipto', i.options.getInteger('position', true)), allowedMentions: { parse: [] } });
  if (sub === 'move') return i.reply({ content: applyControl(st, 'move', `${i.options.getInteger('from', true)} ${i.options.getInteger('to', true)}`), allowedMentions: { parse: [] } });
  if (sub === 'seek') return i.reply({ content: applyControl(st, 'seek', i.options.getString('time', true)), allowedMentions: { parse: [] } });
  if (sub === 'filter') return i.reply({ content: applyControl(st, 'filter', i.options.getString('preset', true)), allowedMentions: { parse: [] } });
  if (sub === 'autoplay') return i.reply({ content: applyControl(st, 'autoplay', i.options.getString('mode') || ''), allowedMentions: { parse: [] } });
  if (sub === '247') return i.reply({ content: applyControl(st, '247', i.options.getString('mode') || ''), allowedMentions: { parse: [] } });

  return i.reply({ content: applyControl(st, sub), allowedMentions: { parse: [] } });
}

async function handleComponent(i, { log, onFinishCallback, announceFn }) {
  if (!i.customId?.startsWith('music:')) return false;
  const parts = i.customId.split(':');
  const kind = parts[1];
  const guild = i.guild;
  if (!guild) return true;
  const st = getState(guild.id);
  st.logFn = log;
  st.onFinishCallback = onFinishCallback;
  if (announceFn) st.announceFn = announceFn;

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
      const res = await enqueueAndPlay({ guild, voiceChannel: vc, track: { ...track, requestedBy: i.user.displayName }, textChannelId: i.channelId, logFn: log, onFinishCallback, announceFn, suppressAnnounce: true });
      searchCache.delete(guild.id);
      if (res.queued) {
        await i.editReply({ content: `➕ Queued **${track.title}** at **#${res.position}**.`, embeds: [], components: [] });
      } else {
        await i.editReply({ content: `🎶 **${st.current.title}** is playing now!`, embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st) });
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
      await i.update({ content: `🎶 **${st.current.title}** is playing now!`, embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st) });
    }
    return true;
  }

  return false;
}

async function handlePrefix(message, cmd, argsText, { log, onFinishCallback, announceFn }) {
  const guild = message.guild;
  const st = getState(guild.id);
  st.logFn = log;
  st.onFinishCallback = onFinishCallback;
  if (announceFn) st.announceFn = announceFn;
  const reply = async payload => {
    const body = typeof payload === 'string'
      ? { content: payload, allowedMentions: { parse: [], repliedUser: false } }
      : { allowedMentions: { parse: [], repliedUser: false }, ...payload };
    try {
      return await message.reply(body);
    } catch {
      return message.channel.send(body).catch(err => {
        log?.(`Music prefix reply failed: ${err.message}`, 'error');
        return null;
      });
    }
  };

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
      const res = await enqueueManyAndPlay({ guild, voiceChannel: vc, tracks, textChannelId: message.channelId, logFn: log, onFinishCallback, announceFn, suppressAnnounce: true });
      if (res.queued) {
        const msg = res.added > 1
          ? `➕ Added **${res.added}** tracks starting at **#${res.position}**.`
          : `➕ Queued **${tracks[0].title}** at **#${res.position}**.`;
        return wait ? wait.edit({ content: msg }) : reply(msg);
      }
      const payload = {
        content: `🎶 **${st.current.title}** is playing now!${res.added > 1 ? ` *(Added ${res.added} tracks)*` : ''}`,
        embeds: [buildNowPlayingEmbed(st)],
        components: buildControls(guild.id, st),
      };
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
      const res = await enqueueAndPlay({ guild, voiceChannel: vc, track, textChannelId: message.channelId, logFn: log, onFinishCallback, announceFn, suppressAnnounce: true });
      if (res.queued) return reply(`Queued **${track.title}** at #${res.position}.`);
      return reply({ content: `🎶 **${track.title}** is playing now!`, embeds: [buildNowPlayingEmbed(st)], components: buildControls(guild.id, st) });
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
  if (c === 'grab' || c === 'save') {
    if (!st.current) return reply('Nothing is playing right now.');
    try {
      await message.author.send({ embeds: [buildNowPlayingEmbed(st)] });
      return reply(`📬 Sent **${st.current.title}** to your DMs!`);
    } catch {
      return reply(`Here's the song link: ${st.current.url}`);
    }
  }
  if (c === 'pause') return reply(applyControl(st, 'pause'));
  if (c === 'resume' || c === 'unpause') return reply(applyControl(st, 'resume'));
  if (c === 'skip' || c === 's' || c === 'next') return reply(applyControl(st, 'skip'));
  if (c === 'previous' || c === 'prev' || c === 'back') return reply(applyControl(st, 'previous'));
  if (c === 'replay' || c === 'restart') return reply(applyControl(st, 'replay'));
  if (c === 'stop' || c === 'dc' || c === 'disconnect' || c === 'leave') return reply(applyControl(st, 'stop'));
  if (c === 'queue' || c === 'q') return reply({ embeds: [buildQueueEmbed(st)] });
  if (c === 'np' || c === 'nowplaying') return reply({ embeds: [buildNowPlayingEmbed(st)], components: st.current ? buildControls(guild.id, st) : [] });
  if (c === 'vol' || c === 'volume') return reply(applyControl(st, 'volume', argsText));
  if (c === 'loop') return reply(applyControl(st, 'loop', argsText.toLowerCase()));
  if (c === 'shuffle') return reply(applyControl(st, 'shuffle'));
  if (c === 'clear' || c === 'clearqueue') return reply(applyControl(st, 'clear'));
  if (c === 'remove' || c === 'rm') return reply(applyControl(st, 'remove', argsText));
  if (c === 'skipto' || c === 'jump') return reply(applyControl(st, 'skipto', argsText));
  if (c === 'move') return reply(applyControl(st, 'move', argsText));
  if (c === 'removedupes' || c === 'dedupe') return reply(applyControl(st, 'removedupes'));
  if (c === 'seek') return reply(applyControl(st, 'seek', argsText));
  if (c === 'filter' || c === 'fx') return reply(applyControl(st, 'filter', argsText));
  if (c === 'autoplay') return reply(applyControl(st, 'autoplay', argsText));
  if (c === '247' || c === '24/7') return reply(applyControl(st, '247', argsText));
  return false;
}

module.exports = {
  RADIO_STATIONS,
  AUDIO_FILTERS,
  musicCommand,
  isMusicActive,
  is247,
  isSafeDirectAudioUrl,
  extractYouTubeVideoId,
  extractYouTubePlaylistId,
  scoreTrackCandidate,
  fetchLyrics,
  buildLyricsEmbed,
  getState,
  summaryForGuild,
  resolveTracks,
  resolveYouTubeVideo,
  resolveYouTubePlaylist,
  searchYouTubeMetadata,
  resolveSoundCloudV2Track,
  resolveAudiusTracks,
  resolveAudiusUrl,
  createResourceWithFallback,
  enqueueAndPlay,
  enqueueManyAndPlay,
  applyControl,
  handleSlash,
  handleComponent,
  handlePrefix,
};
