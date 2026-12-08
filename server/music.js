// ==========================================================================
// Domácí panel – Hudba (Spotify a mediální přehrávače v Home Assistantu)
// Žádné smyšlené názvy entit ani předpokládané funkce:
// - entity jsou načítány dynamicky z HA (/api/states) nebo z .env
// - podporované akce se odvozují výhradně z bitové masky supported_features
// ==========================================================================

const ENTITY_ID_REGEX = /^media_player\.[a-z0-9_]+$/;

// Standardní bitové příznaky Home Assistant MediaPlayerEntityFeature
export const MEDIA_PLAYER_FEATURES = {
  PAUSE: 1,
  SEEK: 2,
  VOLUME_SET: 4,
  VOLUME_MUTE: 8,
  PREVIOUS_TRACK: 16,
  NEXT_TRACK: 32,
  TURN_ON: 128,
  TURN_OFF: 256,
  PLAY_MEDIA: 512,
  VOLUME_STEP: 1024,
  SELECT_SOURCE: 2048,
  STOP: 4096,
  PLAY: 16384
};

const ALLOWED_ARTWORK_HOSTS = new Set([
  'i.scdn.co',
  'mosaic.scdn.co',
  'image-cdn-ak.spotifycdn.com',
  'image-cdn-fa.spotifycdn.com',
  'lineup-images.scdn.co',
  'seeded-session-images.scdn.co',
  'thisis-images.spotifycdn.com'
]);

export function isValidMediaPlayerEntityId(entityId) {
  return typeof entityId === 'string' && ENTITY_ID_REGEX.test(entityId);
}

function normalizeForMatch(value) {
  if (!value) {
    return '';
  }
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function decodeSupportedFeatures(bitmask) {
  const mask = Number.isFinite(Number(bitmask)) ? Number(bitmask) : 0;
  return {
    raw: mask,
    canPause: (mask & MEDIA_PLAYER_FEATURES.PAUSE) !== 0,
    canPlay: (mask & MEDIA_PLAYER_FEATURES.PLAY) !== 0,
    canPlayPause: (mask & (MEDIA_PLAYER_FEATURES.PLAY | MEDIA_PLAYER_FEATURES.PAUSE)) !== 0,
    canStop: (mask & MEDIA_PLAYER_FEATURES.STOP) !== 0,
    canPrev: (mask & MEDIA_PLAYER_FEATURES.PREVIOUS_TRACK) !== 0,
    canNext: (mask & MEDIA_PLAYER_FEATURES.NEXT_TRACK) !== 0,
    canVolumeSet: (mask & MEDIA_PLAYER_FEATURES.VOLUME_SET) !== 0,
    canVolumeStep: (mask & MEDIA_PLAYER_FEATURES.VOLUME_STEP) !== 0,
    canVolumeControl: (mask & (MEDIA_PLAYER_FEATURES.VOLUME_SET | MEDIA_PLAYER_FEATURES.VOLUME_STEP)) !== 0,
    canVolumeMute: (mask & MEDIA_PLAYER_FEATURES.VOLUME_MUTE) !== 0,
    canSelectSource: (mask & MEDIA_PLAYER_FEATURES.SELECT_SOURCE) !== 0,
    canTurnOn: (mask & MEDIA_PLAYER_FEATURES.TURN_ON) !== 0,
    canTurnOff: (mask & MEDIA_PLAYER_FEATURES.TURN_OFF) !== 0,
    canPlayMedia: (mask & MEDIA_PLAYER_FEATURES.PLAY_MEDIA) !== 0
  };
}

export function translatePlaybackState(state) {
  const map = {
    playing: 'Přehrává se',
    paused: 'Pozastaveno',
    idle: 'Nečinný',
    standby: 'Pohotovost',
    off: 'Vypnuto',
    on: 'Zapnuto',
    buffering: 'Načítá se',
    unavailable: 'Nedostupný',
    unknown: 'Neznámý stav'
  };
  return map[state] || state || 'Neznámý stav';
}

export function normalizeMediaPlayer(entity, roleKey, displayLabel) {
  if (!entity || !isValidMediaPlayerEntityId(entity.entity_id)) {
    return null;
  }

  const attrs = entity.attributes || {};
  const state = typeof entity.state === 'string' ? entity.state : 'unknown';
  const online = state !== 'unavailable' && state !== 'unknown';
  const features = decodeSupportedFeatures(attrs.supported_features);
  const rawVol = typeof attrs.volume_level === 'number' && Number.isFinite(attrs.volume_level)
    ? Math.max(0, Math.min(1, attrs.volume_level))
    : null;
  const volumePct = rawVol !== null ? Math.round(rawVol * 100) : null;
  const hasArtwork = Boolean(
    typeof attrs.entity_picture === 'string' && attrs.entity_picture.trim() !== ''
  );

  return {
    role: roleKey || 'other',
    label: displayLabel || attrs.friendly_name || entity.entity_id,
    entityId: entity.entity_id,
    friendlyName: attrs.friendly_name || entity.entity_id,
    state: state,
    stateLabel: translatePlaybackState(state),
    online: online,
    mediaTitle: attrs.media_title || '',
    mediaArtist: attrs.media_artist || attrs.media_series_title || '',
    mediaAlbum: attrs.media_album_name || '',
    appName: attrs.app_name || '',
    source: attrs.source || '',
    sourceList: Array.isArray(attrs.source_list) ? attrs.source_list.filter((s) => typeof s === 'string') : [],
    volumePct: volumePct,
    isVolumeMuted: typeof attrs.is_volume_muted === 'boolean' ? attrs.is_volume_muted : null,
    hasArtwork: hasArtwork,
    artworkUrl: hasArtwork
      ? '/api/ha/music/artwork?entityId=' + encodeURIComponent(entity.entity_id) + '&v=' + encodeURIComponent(entity.last_updated || '')
      : '',
    features: features,
    lastUpdated: entity.last_updated || null
  };
}

function findPlayerByEnvOrPredicate(mediaEntities, envEntityId, predicate) {
  const configured = typeof envEntityId === 'string' ? envEntityId.trim() : '';
  if (configured && isValidMediaPlayerEntityId(configured)) {
    const exact = mediaEntities.find((e) => e.entity_id === configured);
    if (exact) {
      return { entity: exact, matchedBy: 'env' };
    }
    return { entity: null, matchedBy: 'env_missing', configuredEntityId: configured };
  }

  const auto = mediaEntities.find(predicate);
  if (auto) {
    return { entity: auto, matchedBy: 'auto' };
  }
  return { entity: null, matchedBy: 'none' };
}

function isSpotifyEntity(entity) {
  const id = normalizeForMatch(entity.entity_id);
  const name = normalizeForMatch(entity.attributes && entity.attributes.friendly_name);
  const app = normalizeForMatch(entity.attributes && entity.attributes.app_name);
  return id.includes('spotify') || name.includes('spotify') || app === 'spotify';
}

function isKitchenSpeakerEntity(entity) {
  if (isSpotifyEntity(entity)) {
    return false;
  }
  const combined = normalizeForMatch(
    entity.entity_id + ' ' + ((entity.attributes && entity.attributes.friendly_name) || '')
  );
  return (
    combined.includes('kuchyn') ||
    combined.includes('kitchen') ||
    combined.includes('google_home') ||
    combined.includes('google home') ||
    combined.includes('nest_mini') ||
    combined.includes('nest_audio')
  );
}

function isKenwoodEntity(entity) {
  if (isSpotifyEntity(entity)) {
    return false;
  }
  const combined = normalizeForMatch(
    entity.entity_id + ' ' + ((entity.attributes && entity.attributes.friendly_name) || '')
  );
  return (
    combined.includes('kenwood') ||
    combined.includes('m9000') ||
    combined.includes('m_9000') ||
    combined.includes('m-9000')
  );
}

// Najde odpovídající název výstupního zařízení v Spotify source_list (pokud existuje)
export function matchSpotifySourceForTarget(spotifyPlayer, targetPlayer, targetKey, envSourceOverride) {
  if (!spotifyPlayer || !Array.isArray(spotifyPlayer.sourceList) || spotifyPlayer.sourceList.length === 0) {
    return null;
  }

  const explicit = typeof envSourceOverride === 'string' ? envSourceOverride.trim() : '';
  if (explicit) {
    const foundExplicit = spotifyPlayer.sourceList.find(
      (s) => normalizeForMatch(s) === normalizeForMatch(explicit)
    );
    if (foundExplicit) {
      return foundExplicit;
    }
  }

  const candidates = [];
  if (targetPlayer && targetPlayer.friendlyName) {
    candidates.push(normalizeForMatch(targetPlayer.friendlyName));
  }
  if (targetKey === 'kitchen') {
    candidates.push('google home', 'google_home', 'kuchyn', 'kitchen');
  } else if (targetKey === 'kenwood') {
    candidates.push('kenwood', 'm-9000', 'm9000', 'obyvak');
  }

  for (const src of spotifyPlayer.sourceList) {
    const normSrc = normalizeForMatch(src);
    for (const cand of candidates) {
      if (cand && (normSrc === cand || normSrc.includes(cand) || cand.includes(normSrc))) {
        return src;
      }
    }
  }

  return null;
}

export function discoverMusicEntities(haStates, env = {}) {
  const allMediaEntities = (Array.isArray(haStates) ? haStates : []).filter(
    (e) => e && isValidMediaPlayerEntityId(e.entity_id)
  );

  const spotifyMatch = findPlayerByEnvOrPredicate(
    allMediaEntities,
    env.HA_SPOTIFY_ENTITY,
    isSpotifyEntity
  );

  const kitchenMatch = findPlayerByEnvOrPredicate(
    allMediaEntities,
    env.HA_SPEAKER_KITCHEN_ENTITY,
    isKitchenSpeakerEntity
  );

  const kenwoodMatch = findPlayerByEnvOrPredicate(
    allMediaEntities,
    env.HA_SPEAKER_KENWOOD_ENTITY,
    isKenwoodEntity
  );

  const spotify = normalizeMediaPlayer(spotifyMatch.entity, 'spotify', 'Spotify');
  const kenwood = normalizeMediaPlayer(kenwoodMatch.entity, 'kenwood', 'Obývák – Kenwood M-9000S');
  const kitchen = normalizeMediaPlayer(kitchenMatch.entity, 'kitchen', 'Kuchyň – Google Home');

  const kitchenSpotifySource = matchSpotifySourceForTarget(
    spotify,
    kitchen,
    'kitchen',
    env.HA_SPOTIFY_SOURCE_KITCHEN
  );
  const kenwoodSpotifySource = matchSpotifySourceForTarget(
    spotify,
    kenwood,
    'kenwood',
    env.HA_SPOTIFY_SOURCE_KENWOOD
  );

  // Určíme, na kterém zařízení zrovna hraje hudba / Spotify
  let activeTargetKey = null;
  if (spotify && spotify.source) {
    const normActiveSrc = normalizeForMatch(spotify.source);
    if (kenwoodSpotifySource && normalizeForMatch(kenwoodSpotifySource) === normActiveSrc) {
      activeTargetKey = 'kenwood';
    } else if (kitchenSpotifySource && normalizeForMatch(kitchenSpotifySource) === normActiveSrc) {
      activeTargetKey = 'kitchen';
    }
  }
  if (!activeTargetKey) {
    if (kenwood && kenwood.state === 'playing') {
      activeTargetKey = 'kenwood';
    } else if (kitchen && kitchen.state === 'playing') {
      activeTargetKey = 'kitchen';
    } else if (kenwood && kenwood.online) {
      activeTargetKey = 'kenwood';
    } else if (kitchen && kitchen.online) {
      activeTargetKey = 'kitchen';
    }
  }

  const allPlayers = allMediaEntities.map((entity) => normalizeMediaPlayer(entity, 'discovered', null));

  return {
    isDemo: false,
    haConnected: true,
    spotify: spotify,
    activeTargetKey: activeTargetKey,
    targets: [
      {
        key: 'kenwood',
        name: 'Obývák – Kenwood M-9000S',
        room: 'Obývák',
        discovered: Boolean(kenwood),
        matchedBy: kenwoodMatch.matchedBy,
        configuredEntityId: kenwoodMatch.configuredEntityId || null,
        spotifySourceName: kenwoodSpotifySource,
        player: kenwood
      },
      {
        key: 'kitchen',
        name: 'Kuchyň – Google Home',
        room: 'Kuchyň',
        discovered: Boolean(kitchen),
        matchedBy: kitchenMatch.matchedBy,
        configuredEntityId: kitchenMatch.configuredEntityId || null,
        spotifySourceName: kitchenSpotifySource,
        player: kitchen
      }
    ],
    discoveryMeta: {
      totalMediaPlayers: allPlayers.length,
      spotifyMatchedBy: spotifyMatch.matchedBy,
      spotifyConfiguredEntityId: spotifyMatch.configuredEntityId || null
    },
    allPlayers: allPlayers
  };
}

// Sestaví a ověří příkaz pro Home Assistant přísně podle skutečných supported_features
export function buildMusicCommandPayload(targetEntity, action, value) {
  if (!targetEntity || !isValidMediaPlayerEntityId(targetEntity.entity_id)) {
    return {
      ok: false,
      status: 404,
      error: 'Cílový mediální přehrávač nebyl v Home Assistantu nalezen.'
    };
  }

  const normalized = normalizeMediaPlayer(targetEntity, 'command', null);
  const f = normalized.features;
  const entityId = normalized.entityId;

  if (!normalized.online && action !== 'turnOn') {
    return {
      ok: false,
      status: 409,
      error: 'Zařízení „' + normalized.friendlyName + '“ je aktuálně nedostupné.'
    };
  }

  if (action === 'playPause') {
    if (!f.canPlayPause) {
      return {
        ok: false,
        status: 400,
        error: 'Zařízení „' + normalized.friendlyName + '“ nepodporuje přehrát/pozastavit.'
      };
    }
    if (normalized.state === 'playing' && f.canPause) {
      return { ok: true, service: 'media_pause', body: { entity_id: entityId }, message: 'Přehrávání pozastaveno.' };
    }
    if (normalized.state !== 'playing' && f.canPlay) {
      return { ok: true, service: 'media_play', body: { entity_id: entityId }, message: 'Přehrávání spuštěno.' };
    }
    return { ok: true, service: 'media_play_pause', body: { entity_id: entityId }, message: 'Stav přehrávání přepnut.' };
  }

  if (action === 'play') {
    if (!f.canPlay) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje příkaz Přehrát.' };
    }
    return { ok: true, service: 'media_play', body: { entity_id: entityId }, message: 'Přehrávání spuštěno.' };
  }

  if (action === 'pause') {
    if (!f.canPause) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje příkaz Pozastavit.' };
    }
    return { ok: true, service: 'media_pause', body: { entity_id: entityId }, message: 'Přehrávání pozastaveno.' };
  }

  if (action === 'previous') {
    if (!f.canPrev) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje přeskočení na předchozí skladbu.' };
    }
    return { ok: true, service: 'media_previous_track', body: { entity_id: entityId }, message: 'Předchozí skladba.' };
  }

  if (action === 'next') {
    if (!f.canNext) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje přeskočení na následující skladbu.' };
    }
    return { ok: true, service: 'media_next_track', body: { entity_id: entityId }, message: 'Následující skladba.' };
  }

  if (action === 'volumeSet') {
    if (!f.canVolumeSet) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje přímé nastavení hlasitosti.' };
    }
    const pct = Number(value);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return { ok: false, status: 400, error: 'Hlasitost musí být v rozsahu 0 až 100 %.' };
    }
    const level = Math.round(pct) / 100;
    return {
      ok: true,
      service: 'volume_set',
      body: { entity_id: entityId, volume_level: level },
      message: 'Hlasitost nastavena na ' + Math.round(pct) + ' %.'
    };
  }

  if (action === 'volumeUp' || action === 'volumeDown') {
    const delta = action === 'volumeUp' ? 5 : -5;
    if (f.canVolumeSet && typeof normalized.volumePct === 'number') {
      const nextPct = Math.max(0, Math.min(100, normalized.volumePct + delta));
      return {
        ok: true,
        service: 'volume_set',
        body: { entity_id: entityId, volume_level: Math.round(nextPct) / 100 },
        message: 'Hlasitost nastavena na ' + nextPct + ' %.'
      };
    }
    if (f.canVolumeStep) {
      return {
        ok: true,
        service: action === 'volumeUp' ? 'volume_up' : 'volume_down',
        body: { entity_id: entityId },
        message: action === 'volumeUp' ? 'Hlasitost zvýšena.' : 'Hlasitost snížena.'
      };
    }
    return { ok: false, status: 400, error: 'Zařízení nepodporuje ovládání hlasitosti.' };
  }

  if (action === 'volumeMute') {
    if (!f.canVolumeMute) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje ztlumení.' };
    }
    const desiredMute = typeof value === 'boolean' ? value : !normalized.isVolumeMuted;
    return {
      ok: true,
      service: 'volume_mute',
      body: { entity_id: entityId, is_volume_muted: desiredMute },
      message: desiredMute ? 'Zvuk ztlumen.' : 'Ztlumení vypnuto.'
    };
  }

  if (action === 'selectSource') {
    if (!f.canSelectSource) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje přepnutí zdroje/výstupu.' };
    }
    const sourceName = typeof value === 'string' ? value.trim() : '';
    if (!sourceName) {
      return { ok: false, status: 400, error: 'Chybí název cílového zdroje/výstupu.' };
    }
    if (normalized.sourceList.length > 0 && !normalized.sourceList.includes(sourceName)) {
      return {
        ok: false,
        status: 400,
        error: 'Zdroj „' + sourceName + '“ není v aktuálním seznamu dostupných výstupů zařízení.'
      };
    }
    return {
      ok: true,
      service: 'select_source',
      body: { entity_id: entityId, source: sourceName },
      message: 'Přehrávání přepnuto na „' + sourceName + '“.'
    };
  }

  if (action === 'turnOn') {
    if (!f.canTurnOn) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje vzdálené zapnutí.' };
    }
    return { ok: true, service: 'turn_on', body: { entity_id: entityId }, message: 'Zařízení zapnuto.' };
  }

  if (action === 'turnOff') {
    if (!f.canTurnOff) {
      return { ok: false, status: 400, error: 'Zařízení nepodporuje vzdálené vypnutí.' };
    }
    return { ok: true, service: 'turn_off', body: { entity_id: entityId }, message: 'Zařízení vypnuto.' };
  }

  return { ok: false, status: 400, error: 'Nepodporovaná akce přehrávače.' };
}

// Bezpečně vyhodnotí URL obalu alba z entity_picture (bez SSRF a bez úniku HA_TOKEN)
export function resolveSafeArtworkTarget(entityPicture, haBaseUrl) {
  if (typeof entityPicture !== 'string' || !entityPicture.trim()) {
    return null;
  }

  const trimmed = entityPicture.trim();

  // Relativní proxy cesta Home Assistantu (vyžaduje HA_TOKEN na backendu)
  if (trimmed.startsWith('/api/media_player_proxy/')) {
    const cleanBase = String(haBaseUrl || '').replace(/\/+$/, '');
    return {
      url: cleanBase + trimmed,
      useHaAuth: true
    };
  }

  // Povolené veřejné HTTPS CDN Spotify (NIKDY neposíláme HA_TOKEN!)
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && ALLOWED_ARTWORK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return {
        url: parsed.toString(),
        useHaAuth: false
      };
    }
  } catch (e) {
    return null;
  }

  return null;
}
