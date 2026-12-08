// ==========================================================================
// Domácí panel – Spotify Web API + OAuth 2.0 (Authorization Code + PKCE)
// ==========================================================================
// - Všechny přístupové a obnovovací tokeny zůstávají výhradně na serveru.
// - Nikdy neukládáme žádné klíče ani tokeny do frontendového kódu.
// - Podporuje jak důvěrného klienta (SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET),
//   tak PKCE bez client secret (pouze SPOTIFY_CLIENT_ID).
// ==========================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TOKENS_FILE = path.resolve(__dirname, 'spotify-tokens.json');

const SPOTIFY_AUTH_ENDPOINT = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_ENDPOINT = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

export const SPOTIFY_SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-read-recently-played',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-read-private'
];

const ALLOWED_IMAGE_HOSTS = new Set([
  'i.scdn.co',
  'mosaic.scdn.co',
  'image-cdn-ak.spotifycdn.com',
  'image-cdn-fa.spotifycdn.com',
  'lineup-images.scdn.com',
  'seeded-session-images.scdn.com',
  'thisis-images.spotifycdn.com',
  'wrapped-images.spotifycdn.com',
  'pickasso.spotifycdn.com'
]);

const CONTEXT_URI_REGEX = /^spotify:(album|playlist|artist):[A-Za-z0-9]{10,40}$/;
const TRACK_URI_REGEX = /^spotify:track:[A-Za-z0-9]{10,40}$/;
const DEVICE_ID_REGEX = /^[A-Za-z0-9_-]{8,128}$/;

// Dočasná mapa aktivních OAuth state + PKCE verifiers (10 min TTL)
const pendingAuthStates = new Map();
const PENDING_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 50;

let inFlightRefresh = null;

function cleanPlaceholder(val) {
  const trimmed = typeof val === 'string' ? val.trim() : '';
  if (!trimmed || trimmed.startsWith('VLOZIT_') || trimmed === 'YOUR_CLIENT_ID' || trimmed === 'YOUR_CLIENT_SECRET') {
    return '';
  }
  return trimmed;
}

export function getSpotifyConfig(env = process.env) {
  const clientId = cleanPlaceholder(env.SPOTIFY_CLIENT_ID);
  const clientSecret = cleanPlaceholder(env.SPOTIFY_CLIENT_SECRET);
  const explicitRedirect = cleanPlaceholder(env.SPOTIFY_REDIRECT_URI);
  const appUrl = cleanPlaceholder(env.APP_URL).replace(/\/+$/, '');
  const port = Number(env.PORT) || 3004;

  let redirectUri = '';
  if (explicitRedirect) {
    redirectUri = explicitRedirect;
  } else if (appUrl) {
    redirectUri = appUrl + '/api/spotify/callback';
  } else {
    redirectUri = 'http://127.0.0.1:' + port + '/api/spotify/callback';
  }

  return {
    configured: Boolean(clientId),
    clientId,
    clientSecret,
    redirectUri
  };
}

export function sanitizeSpotifyImageUrl(url) {
  if (typeof url !== 'string' || !url.trim()) {
    return '';
  }
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'https:' && ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return parsed.toString();
    }
  } catch (e) {
    return '';
  }
  return '';
}

function pickBestImage(images) {
  if (!Array.isArray(images) || images.length === 0) {
    return '';
  }
  // Preferujeme střední obrázek (~300px) kvůli rychlosti načítání na tabletu
  let chosen = images[0];
  for (const img of images) {
    if (img && typeof img.width === 'number' && img.width >= 200 && img.width <= 400) {
      chosen = img;
      break;
    }
  }
  return sanitizeSpotifyImageUrl(chosen && chosen.url);
}

// Bezpečný atomický zápis tokenů na disk (včetně Windows retry)
function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch (e) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // fallback
    }
  }
}

function renameWithRetrySync(tmpPath, targetPath) {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (err) {
      const retryable = err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY');
      if (!retryable || attempt === maxAttempts) {
        try {
          if (fs.existsSync(tmpPath)) {
            fs.unlinkSync(tmpPath);
          }
        } catch (cleanupErr) {
          // ignore
        }
        throw err;
      }
      sleepSync(35 * attempt);
    }
  }
}

export function loadStoredSpotifyTokens() {
  try {
    if (!fs.existsSync(TOKENS_FILE)) {
      return null;
    }
    const raw = fs.readFileSync(TOKENS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.accessToken !== 'string') {
      return null;
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

export function saveStoredSpotifyTokens(tokenData) {
  const payload = {
    accessToken: String(tokenData.accessToken || ''),
    refreshToken: String(tokenData.refreshToken || ''),
    expiresAt: Number(tokenData.expiresAt) || 0,
    scope: String(tokenData.scope || ''),
    user: tokenData.user && typeof tokenData.user === 'object'
      ? {
          id: String(tokenData.user.id || ''),
          displayName: String(tokenData.user.displayName || ''),
          product: String(tokenData.user.product || '')
        }
      : null,
    updatedAt: new Date().toISOString()
  };

  const tmpPath = TOKENS_FILE + '.tmp.' + process.pid + '.' + Date.now();
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  renameWithRetrySync(tmpPath, TOKENS_FILE);
  try {
    fs.chmodSync(TOKENS_FILE, 0o600);
  } catch (e) {
    // na Windows může chmod selhat – nevadí
  }
  return payload;
}

export function clearStoredSpotifyTokens() {
  try {
    if (fs.existsSync(TOKENS_FILE)) {
      fs.unlinkSync(TOKENS_FILE);
    }
  } catch (e) {
    console.error('Chyba při mazání Spotify tokenů:', e.message);
  }
}

function prunePendingAuthStates() {
  const now = Date.now();
  for (const [key, entry] of pendingAuthStates.entries()) {
    if (!entry || now - entry.createdAt > PENDING_STATE_TTL_MS) {
      pendingAuthStates.delete(key);
    }
  }
  while (pendingAuthStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingAuthStates.keys().next().value;
    if (!oldestKey) {
      break;
    }
    pendingAuthStates.delete(oldestKey);
  }
}

export function createSpotifyAuthUrl(env = process.env) {
  const cfg = getSpotifyConfig(env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      error: 'Spotify OAuth není nakonfigurováno. Nastavte SPOTIFY_CLIENT_ID v proměnných prostředí (.env).'
    };
  }

  prunePendingAuthStates();

  const state = crypto.randomBytes(24).toString('hex');
  const codeVerifier = crypto.randomBytes(48).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');

  pendingAuthStates.set(state, {
    codeVerifier,
    redirectUri: cfg.redirectUri,
    createdAt: Date.now()
  });

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: 'code',
    redirect_uri: cfg.redirectUri,
    scope: SPOTIFY_SCOPES.join(' '),
    state: state,
    code_challenge_method: 'S256',
    code_challenge: codeChallenge,
    show_dialog: 'false'
  });

  return {
    ok: true,
    url: SPOTIFY_AUTH_ENDPOINT + '?' + params.toString(),
    redirectUri: cfg.redirectUri
  };
}

export async function exchangeSpotifyAuthCode(code, state, env = process.env) {
  const cfg = getSpotifyConfig(env);
  if (!cfg.configured) {
    return { ok: false, error: 'Spotify OAuth není na serveru nakonfigurováno.' };
  }

  const cleanCode = typeof code === 'string' ? code.trim() : '';
  const cleanState = typeof state === 'string' ? state.trim() : '';

  if (!cleanCode || cleanCode.length > 2048 || !cleanState || cleanState.length > 128) {
    return { ok: false, error: 'Neplatná odpověď autorizace Spotify (chybí kód nebo state).' };
  }

  prunePendingAuthStates();
  const pending = pendingAuthStates.get(cleanState);
  pendingAuthStates.delete(cleanState);

  if (!pending) {
    return { ok: false, error: 'Autorizační relace vypršela nebo byla již použita. Zkuste přihlášení znovu.' };
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: cleanCode,
    redirect_uri: pending.redirectUri,
    client_id: cfg.clientId,
    code_verifier: pending.codeVerifier
  });

  const headers = {
    'Content-Type': 'application/x-www-form-urlencoded'
  };
  if (cfg.clientSecret) {
    headers.Authorization = 'Basic ' + Buffer.from(cfg.clientId + ':' + cfg.clientSecret).toString('base64');
  }

  const response = await fetch(SPOTIFY_TOKEN_ENDPOINT, {
    method: 'POST',
    headers,
    body: form.toString()
  });

  const tokenJson = await response.json().catch(() => null);
  if (!response.ok || !tokenJson || !tokenJson.access_token) {
    const desc = (tokenJson && (tokenJson.error_description || tokenJson.error)) || ('HTTP ' + response.status);
    return {
      ok: false,
      error: 'Spotify odmítlo výměnu autorizačního kódu: ' + desc
    };
  }

  const expiresInSec = Number(tokenJson.expires_in) || 3600;
  let userProfile = null;
  try {
    const meResp = await fetch(SPOTIFY_API_BASE + '/me', {
      headers: { Authorization: 'Bearer ' + tokenJson.access_token }
    });
    if (meResp.ok) {
      const me = await meResp.json();
      userProfile = {
        id: me.id || '',
        displayName: me.display_name || me.id || 'Spotify účet',
        product: me.product || ''
      };
    }
  } catch (e) {
    // profil doplníme případně později
  }

  const saved = saveStoredSpotifyTokens({
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token || '',
    expiresAt: Date.now() + expiresInSec * 1000,
    scope: tokenJson.scope || SPOTIFY_SCOPES.join(' '),
    user: userProfile
  });

  return { ok: true, user: saved.user };
}

async function refreshAccessTokenInternal(env = process.env) {
  const cfg = getSpotifyConfig(env);
  const stored = loadStoredSpotifyTokens();
  if (!cfg.configured || !stored || !stored.refreshToken) {
    return null;
  }

  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: stored.refreshToken,
    client_id: cfg.clientId
  });

  const headers = {
    'Content-Type': 'application/x-www-form-urlencoded'
  };
  if (cfg.clientSecret) {
    headers.Authorization = 'Basic ' + Buffer.from(cfg.clientId + ':' + cfg.clientSecret).toString('base64');
  }

  const response = await fetch(SPOTIFY_TOKEN_ENDPOINT, {
    method: 'POST',
    headers,
    body: form.toString()
  });

  const data = await response.json().catch(() => null);
  if (!response.ok || !data || !data.access_token) {
    if (data && data.error === 'invalid_grant') {
      clearStoredSpotifyTokens();
    }
    return null;
  }

  const expiresInSec = Number(data.expires_in) || 3600;
  return saveStoredSpotifyTokens({
    accessToken: data.access_token,
    refreshToken: data.refresh_token || stored.refreshToken,
    expiresAt: Date.now() + expiresInSec * 1000,
    scope: data.scope || stored.scope,
    user: stored.user
  });
}

async function getValidAccessToken(forceRefresh = false, env = process.env) {
  const stored = loadStoredSpotifyTokens();
  if (!stored || !stored.accessToken) {
    return null;
  }

  const needsRefresh = forceRefresh || !stored.expiresAt || (stored.expiresAt - Date.now() < 60 * 1000);
  if (!needsRefresh) {
    return stored.accessToken;
  }

  if (!stored.refreshToken) {
    if (stored.expiresAt && stored.expiresAt > Date.now()) {
      return stored.accessToken;
    }
    clearStoredSpotifyTokens();
    return null;
  }

  if (!inFlightRefresh) {
    inFlightRefresh = refreshAccessTokenInternal(env).finally(() => {
      inFlightRefresh = null;
    });
  }

  const refreshed = await inFlightRefresh;
  return refreshed ? refreshed.accessToken : null;
}

export function mapSpotifyError(status, bodyJson) {
  const reason = bodyJson && bodyJson.error && bodyJson.error.reason ? String(bodyJson.error.reason) : '';
  const msg = bodyJson && bodyJson.error && bodyJson.error.message ? String(bodyJson.error.message) : '';

  if (status === 401) {
    return { status: 401, code: 'SPOTIFY_UNAUTHENTICATED', message: 'Přihlášení ke Spotify vypršelo. Přihlaste se znovu.' };
  }
  if (status === 403 && reason === 'PREMIUM_REQUIRED') {
    return { status: 403, code: 'PREMIUM_REQUIRED', message: 'Ovládání přehrávání vyžaduje aktivní předplatné Spotify Premium.' };
  }
  if (status === 403) {
    return { status: 403, code: 'SPOTIFY_FORBIDDEN', message: 'Spotify akci nepovolilo' + (msg ? (' (' + msg + ')') : '.') };
  }
  if (status === 404 || reason === 'NO_ACTIVE_DEVICE') {
    return {
      status: 404,
      code: 'NO_ACTIVE_DEVICE',
      message: 'Žádné aktivní zařízení Spotify Connect. Zapněte Kenwood M-9000S nebo Google Home a vyberte jej v seznamu Spotify Connect.'
    };
  }
  if (status === 429) {
    return { status: 429, code: 'RATE_LIMITED', message: 'Spotify dočasně omezilo požadavky. Zkuste to za pár sekund.' };
  }
  return {
    status: status >= 400 ? status : 502,
    code: 'SPOTIFY_API_ERROR',
    message: msg ? ('Chyba Spotify API: ' + msg) : ('Chyba komunikace se Spotify (HTTP ' + status + ').')
  };
}

export async function spotifyApiRequest(method, apiPath, bodyObj = null, env = process.env) {
  let token = await getValidAccessToken(false, env);
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: 'SPOTIFY_UNAUTHENTICATED',
      message: 'Účet Spotify není připojen.'
    };
  }

  const doFetch = async (accessToken) => {
    const opts = {
      method,
      headers: {
        Authorization: 'Bearer ' + accessToken
      }
    };
    if (bodyObj !== null && bodyObj !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(bodyObj);
    }
    return fetch(SPOTIFY_API_BASE + apiPath, opts);
  };

  let resp = await doFetch(token);
  if (resp.status === 401) {
    token = await getValidAccessToken(true, env);
    if (token) {
      resp = await doFetch(token);
    }
  }

  if (resp.status === 204) {
    return { ok: true, status: 204, data: null };
  }

  const text = await resp.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch (e) {
      json = null;
    }
  }

  if (!resp.ok) {
    const mapped = mapSpotifyError(resp.status, json);
    return { ok: false, ...mapped };
  }

  return { ok: true, status: resp.status, data: json };
}

export function getSpotifyStatus(env = process.env) {
  const cfg = getSpotifyConfig(env);
  const stored = loadStoredSpotifyTokens();
  const hasToken = Boolean(stored && (stored.accessToken || stored.refreshToken));

  return {
    configured: cfg.configured,
    authenticated: cfg.configured && hasToken,
    redirectUri: cfg.redirectUri,
    user: hasToken && stored.user ? stored.user : null
  };
}

export function normalizeSpotifyTrack(track) {
  if (!track || typeof track !== 'object') {
    return null;
  }
  const artists = Array.isArray(track.artists)
    ? track.artists.map((a) => (a && a.name ? String(a.name) : '')).filter(Boolean).join(', ')
    : '';
  const album = track.album && typeof track.album === 'object' ? track.album : null;

  return {
    id: String(track.id || ''),
    uri: String(track.uri || ''),
    name: String(track.name || ''),
    artist: artists,
    album: album ? String(album.name || '') : '',
    imageUrl: album ? pickBestImage(album.images) : '',
    durationMs: typeof track.duration_ms === 'number' ? track.duration_ms : 0
  };
}

export function normalizeSpotifyPlayerResponse(playerData, devicesData, storedUser) {
  const devices = Array.isArray(devicesData && devicesData.devices)
    ? devicesData.devices
        .filter((d) => d && typeof d.id === 'string' && d.id.trim() !== '')
        .map((d) => ({
          id: String(d.id),
          name: String(d.name || 'Zařízení Spotify'),
          type: String(d.type || 'Speaker'),
          isActive: Boolean(d.is_active),
          isRestricted: Boolean(d.is_restricted),
          volumePct: typeof d.volume_percent === 'number' ? d.volume_percent : null,
          supportsVolume: d.supports_volume !== false
        }))
    : [];

  const activeDevice = playerData && playerData.device
    ? {
        id: String(playerData.device.id || ''),
        name: String(playerData.device.name || ''),
        type: String(playerData.device.type || ''),
        isActive: Boolean(playerData.device.is_active),
        volumePct: typeof playerData.device.volume_percent === 'number' ? playerData.device.volume_percent : null,
        supportsVolume: playerData.device.supports_volume !== false
      }
    : (devices.find((d) => d.isActive) || null);

  const item = playerData && playerData.item && playerData.item.type === 'track'
    ? normalizeSpotifyTrack(playerData.item)
    : (playerData && playerData.item
      ? {
          id: String(playerData.item.id || ''),
          uri: String(playerData.item.uri || ''),
          name: String(playerData.item.name || ''),
          artist: (playerData.item.show && playerData.item.show.name) ? String(playerData.item.show.name) : '',
          album: '',
          imageUrl: pickBestImage(playerData.item.images),
          durationMs: typeof playerData.item.duration_ms === 'number' ? playerData.item.duration_ms : 0
        }
      : null);

  return {
    ok: true,
    authenticated: true,
    user: storedUser || null,
    isPlaying: Boolean(playerData && playerData.is_playing),
    progressMs: playerData && typeof playerData.progress_ms === 'number' ? playerData.progress_ms : 0,
    shuffleState: Boolean(playerData && playerData.shuffle_state),
    repeatState: (playerData && typeof playerData.repeat_state === 'string') ? playerData.repeat_state : 'off',
    track: item,
    activeDevice: activeDevice,
    devices: devices
  };
}

export async function fetchSpotifyPlayerState(env = process.env) {
  const status = getSpotifyStatus(env);
  if (!status.configured) {
    return { ok: true, configured: false, authenticated: false, redirectUri: status.redirectUri, devices: [] };
  }
  if (!status.authenticated) {
    return { ok: true, configured: true, authenticated: false, redirectUri: status.redirectUri, devices: [] };
  }

  const [playerRes, devicesRes] = await Promise.all([
    spotifyApiRequest('GET', '/me/player', null, env),
    spotifyApiRequest('GET', '/me/player/devices', null, env)
  ]);

  if (!playerRes.ok && playerRes.status === 401) {
    return { ok: true, configured: true, authenticated: false, redirectUri: status.redirectUri, devices: [] };
  }
  if (!devicesRes.ok && devicesRes.status === 401) {
    return { ok: true, configured: true, authenticated: false, redirectUri: status.redirectUri, devices: [] };
  }

  const normalized = normalizeSpotifyPlayerResponse(
    playerRes.ok ? playerRes.data : null,
    devicesRes.ok ? devicesRes.data : null,
    status.user
  );
  normalized.configured = true;
  normalized.redirectUri = status.redirectUri;
  return normalized;
}

export async function fetchSpotifyLibrary(env = process.env) {
  const [playlistsRes, recentRes] = await Promise.all([
    spotifyApiRequest('GET', '/me/playlists?limit=24', null, env),
    spotifyApiRequest('GET', '/me/player/recently-played?limit=10', null, env)
  ]);

  if (!playlistsRes.ok && playlistsRes.status === 401) {
    return playlistsRes;
  }

  const playlists = playlistsRes.ok && playlistsRes.data && Array.isArray(playlistsRes.data.items)
    ? playlistsRes.data.items
        .filter((p) => p && typeof p.uri === 'string')
        .map((p) => ({
          id: String(p.id || ''),
          uri: String(p.uri),
          name: String(p.name || 'Playlist'),
          owner: (p.owner && p.owner.display_name) ? String(p.owner.display_name) : '',
          tracksTotal: (p.tracks && typeof p.tracks.total === 'number') ? p.tracks.total : 0,
          imageUrl: pickBestImage(p.images)
        }))
    : [];

  const seenTrackUris = new Set();
  const recentTracks = [];
  if (recentRes.ok && recentRes.data && Array.isArray(recentRes.data.items)) {
    for (const entry of recentRes.data.items) {
      const tr = normalizeSpotifyTrack(entry && entry.track);
      if (tr && tr.uri && !seenTrackUris.has(tr.uri)) {
        seenTrackUris.add(tr.uri);
        recentTracks.push(tr);
      }
    }
  }

  return {
    ok: true,
    playlists,
    recentTracks
  };
}

export async function searchSpotifyCatalog(query, env = process.env) {
  const cleanQuery = typeof query === 'string' ? query.trim() : '';
  if (!cleanQuery) {
    return { ok: false, status: 400, message: 'Zadejte hledaný výraz.' };
  }
  if (cleanQuery.length > 120) {
    return { ok: false, status: 400, message: 'Hledaný výraz je příliš dlouhý (max 120 znaků).' };
  }

  const params = new URLSearchParams({
    q: cleanQuery,
    type: 'track,album,playlist',
    limit: '8'
  });

  const res = await spotifyApiRequest('GET', '/search?' + params.toString(), null, env);
  if (!res.ok) {
    return res;
  }

  const data = res.data || {};
  const tracks = (data.tracks && Array.isArray(data.tracks.items))
    ? data.tracks.items.map(normalizeSpotifyTrack).filter(Boolean)
    : [];
  const albums = (data.albums && Array.isArray(data.albums.items))
    ? data.albums.items
        .filter((a) => a && typeof a.uri === 'string')
        .map((a) => ({
          id: String(a.id || ''),
          uri: String(a.uri),
          name: String(a.name || ''),
          artist: Array.isArray(a.artists) ? a.artists.map((x) => x && x.name).filter(Boolean).join(', ') : '',
          releaseYear: typeof a.release_date === 'string' ? a.release_date.slice(0, 4) : '',
          imageUrl: pickBestImage(a.images)
        }))
    : [];
  const playlists = (data.playlists && Array.isArray(data.playlists.items))
    ? data.playlists.items
        .filter((p) => p && typeof p.uri === 'string')
        .map((p) => ({
          id: String(p.id || ''),
          uri: String(p.uri),
          name: String(p.name || ''),
          owner: (p.owner && p.owner.display_name) ? String(p.owner.display_name) : '',
          imageUrl: pickBestImage(p.images)
        }))
    : [];

  return {
    ok: true,
    query: cleanQuery,
    tracks,
    albums,
    playlists
  };
}

export function validateSpotifyCommand(payload) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, status: 400, message: 'Chybí parametry příkazu Spotify.' };
  }

  const action = typeof payload.action === 'string' ? payload.action.trim() : '';
  const deviceId = typeof payload.deviceId === 'string' && payload.deviceId.trim() !== ''
    ? payload.deviceId.trim()
    : null;

  if (deviceId && !DEVICE_ID_REGEX.test(deviceId)) {
    return { ok: false, status: 400, message: 'Neplatný identifikátor zařízení Spotify Connect.' };
  }

  const deviceQuery = deviceId ? ('?device_id=' + encodeURIComponent(deviceId)) : '';

  if (action === 'play') {
    const contextUri = typeof payload.contextUri === 'string' && payload.contextUri.trim() !== ''
      ? payload.contextUri.trim()
      : null;
    const trackUri = typeof payload.trackUri === 'string' && payload.trackUri.trim() !== ''
      ? payload.trackUri.trim()
      : null;

    let body = null;
    if (contextUri) {
      if (!CONTEXT_URI_REGEX.test(contextUri)) {
        return { ok: false, status: 400, message: 'Neplatný identifikátor alba/playlistu Spotify.' };
      }
      body = { context_uri: contextUri };
    } else if (trackUri) {
      if (!TRACK_URI_REGEX.test(trackUri)) {
        return { ok: false, status: 400, message: 'Neplatný identifikátor skladby Spotify.' };
      }
      body = { uris: [trackUri] };
    }

    return {
      ok: true,
      method: 'PUT',
      path: '/me/player/play' + deviceQuery,
      body,
      successMessage: body ? 'Přehrávání spuštěno ve Spotify.' : 'Přehrávání obnoveno.'
    };
  }

  if (action === 'pause') {
    return {
      ok: true,
      method: 'PUT',
      path: '/me/player/pause' + deviceQuery,
      body: null,
      successMessage: 'Přehrávání pozastaveno.'
    };
  }

  if (action === 'next') {
    return {
      ok: true,
      method: 'POST',
      path: '/me/player/next' + deviceQuery,
      body: null,
      successMessage: 'Další skladba.'
    };
  }

  if (action === 'previous') {
    return {
      ok: true,
      method: 'POST',
      path: '/me/player/previous' + deviceQuery,
      body: null,
      successMessage: 'Předchozí skladba.'
    };
  }

  if (action === 'volume') {
    const pct = Number(payload.value);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return { ok: false, status: 400, message: 'Hlasitost musí být číslo v rozsahu 0 až 100 %.' };
    }
    const rounded = Math.round(pct);
    const qs = '?volume_percent=' + rounded + (deviceId ? ('&device_id=' + encodeURIComponent(deviceId)) : '');
    return {
      ok: true,
      method: 'PUT',
      path: '/me/player/volume' + qs,
      body: null,
      successMessage: 'Hlasitost Spotify nastavena na ' + rounded + ' %.'
    };
  }

  if (action === 'transfer') {
    if (!deviceId) {
      return { ok: false, status: 400, message: 'Vyberte cílové zařízení Spotify Connect.' };
    }
    const play = payload.play === false ? false : true;
    return {
      ok: true,
      method: 'PUT',
      path: '/me/player',
      body: { device_ids: [deviceId], play },
      successMessage: 'Výstup Spotify Connect byl přepnut.'
    };
  }

  if (action === 'shuffle') {
    const desired = Boolean(payload.value);
    const qs = '?state=' + (desired ? 'true' : 'false') + (deviceId ? ('&device_id=' + encodeURIComponent(deviceId)) : '');
    return {
      ok: true,
      method: 'PUT',
      path: '/me/player/shuffle' + qs,
      body: null,
      successMessage: desired ? 'Náhodné přehrávání zapnuto.' : 'Náhodné přehrávání vypnuto.'
    };
  }

  if (action === 'repeat') {
    const mode = payload.value;
    if (mode !== 'off' && mode !== 'context' && mode !== 'track') {
      return { ok: false, status: 400, message: 'Neplatný režim opakování.' };
    }
    const qs = '?state=' + encodeURIComponent(mode) + (deviceId ? ('&device_id=' + encodeURIComponent(deviceId)) : '');
    return {
      ok: true,
      method: 'PUT',
      path: '/me/player/repeat' + qs,
      body: null,
      successMessage: 'Režim opakování byl změněn.'
    };
  }

  return { ok: false, status: 400, message: 'Nepodporovaná akce Spotify.' };
}

export async function executeSpotifyCommand(payload, env = process.env) {
  const validated = validateSpotifyCommand(payload);
  if (!validated.ok) {
    return validated;
  }

  const res = await spotifyApiRequest(validated.method, validated.path, validated.body, env);
  if (!res.ok) {
    return res;
  }

  return {
    ok: true,
    message: validated.successMessage
  };
}

function escapeHtmlBasic(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthCallbackHtml(success, message) {
  const payload = success
    ? { type: 'SPOTIFY_OAUTH_SUCCESS' }
    : { type: 'SPOTIFY_OAUTH_ERROR', error: String(message || 'Přihlášení ke Spotify se nezdařilo.') };

  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const title = success ? 'Spotify připojeno' : 'Chyba přihlášení ke Spotify';
  const bodyText = success
    ? 'Přihlášení ke Spotify proběhlo úspěšně. Toto okno se automaticky zavře.'
    : escapeHtmlBasic(message || 'Přihlášení ke Spotify se nezdařilo.');

  return '<!DOCTYPE html>' +
    '<html lang="cs"><head><meta charset="UTF-8" /><title>' + title + '</title>' +
    '<style>body{background:#0b1322;color:#e2eaf5;font-family:sans-serif;padding:24px;text-align:center;}' +
    '.box{max-width:460px;margin:40px auto;padding:20px;background:#132036;border:1px solid #263d5e;border-radius:10px;}' +
    'h2{margin:0 0 10px 0;color:' + (success ? '#4ade80' : '#fca5a5') + ';}</style></head>' +
    '<body><div class="box"><h2>' + title + '</h2><p>' + bodyText + '</p></div>' +
    '<script>(function(){var msg=' + safeJson + ';' +
    'try{if(window.opener&&!window.opener.closed){window.opener.postMessage(msg,"*");' +
    'setTimeout(function(){window.close();},450);return;}}catch(e){}' +
    'if(msg.type==="SPOTIFY_OAUTH_SUCCESS"){setTimeout(function(){window.location.href="/#music";},800);}' +
    '})();</script></body></html>';
}
