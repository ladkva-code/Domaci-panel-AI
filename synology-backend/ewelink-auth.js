'use strict';

var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var configModule = require('./config');

var CONFIG = configModule.CONFIG;
var resolveRegion = configModule.resolveRegion;
var getApiBaseUrl = configModule.getApiBaseUrl;

/* Dočasné úložiště OAuth state hodnot proti CSRF útokům */
var pendingStates = new Map();

/* Zámek proti souběžnému obnovování tokenu */
var refreshInFlight = null;

function generateNonce() {
  /* 8znakový náhodný hex řetězec pro X-CK-Nonce */
  return crypto.randomBytes(4).toString('hex');
}

function generateState() {
  return crypto.randomBytes(24).toString('hex');
}

function cleanupExpiredStates() {
  var now = Date.now();
  pendingStates.forEach(function (expiresAt, key) {
    if (expiresAt <= now) {
      pendingStates.delete(key);
    }
  });
}

function createState() {
  cleanupExpiredStates();
  if (pendingStates.size >= 50) {
    var oldestKey = pendingStates.keys().next().value;
    if (oldestKey) {
      pendingStates.delete(oldestKey);
    }
  }
  var state = generateState();
  pendingStates.set(state, Date.now() + CONFIG.oauthStateTtlMs);
  return state;
}

function consumeState(state) {
  cleanupExpiredStates();
  if (typeof state !== 'string' || !state) {
    return false;
  }
  var expiresAt = pendingStates.get(state);
  if (!expiresAt) {
    return false;
  }
  pendingStates.delete(state);
  return expiresAt > Date.now();
}

function signOAuthAuthorize(appId, seq, appSecret) {
  return crypto
    .createHmac('sha256', appSecret)
    .update(Buffer.from(appId + '_' + seq, 'utf8'))
    .digest('base64');
}

function signRequestBody(rawJsonBody, appSecret) {
  return crypto
    .createHmac('sha256', appSecret)
    .update(Buffer.from(rawJsonBody, 'utf8'))
    .digest('base64');
}

/* Zpracuje skutečný čas expirace z API (s/ms); nikdy si nevymýšlí náhradní datum */
function parseOptionalExpiryMs(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '' || typeof rawValue === 'boolean') {
    return null;
  }

  var num;
  if (typeof rawValue === 'number') {
    num = rawValue;
  } else if (typeof rawValue === 'string' && /^\d{10,13}$/.test(rawValue.trim())) {
    num = Number(rawValue.trim());
  } else {
    return null;
  }

  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }

  /* 10místný Unix timestamp v sekundách převedeme na milisekundy */
  return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
}

function isRefreshInvalidApiError(apiErrorCode) {
  return apiErrorCode === 401 || apiErrorCode === 402 || apiErrorCode === 403 || apiErrorCode === 406;
}

function buildLoginUrl(credentials) {
  var seq = String(Date.now());
  var nonce = generateNonce();
  var state = createState();
  var authorization = signOAuthAuthorize(credentials.appId, seq, credentials.appSecret);

  var params = new URLSearchParams({
    clientId: credentials.appId,
    seq: seq,
    authorization: authorization,
    redirectUrl: CONFIG.redirectUrl,
    grantType: 'authorization_code',
    state: state,
    nonce: nonce
  });

  return CONFIG.oauthAuthorizeUrl + '?' + params.toString();
}

function loadTokens() {
  try {
    if (!fs.existsSync(CONFIG.tokensPath)) {
      return null;
    }
    var raw = fs.readFileSync(CONFIG.tokensPath, 'utf8');
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.accessToken !== 'string' || !parsed.accessToken) {
      return null;
    }
    return parsed;
  } catch (err) {
    return null;
  }
}

function saveTokens(tokenRecord) {
  var dir = path.dirname(CONFIG.tokensPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  /* Atomický zápis přes dočasný soubor + omezená práva 600 */
  var tmpPath = CONFIG.tokensPath + '.tmp.' + process.pid + '.' + crypto.randomBytes(4).toString('hex');
  var serialized = JSON.stringify(tokenRecord, null, 2);

  try {
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, CONFIG.tokensPath);
  } catch (writeErr) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch (cleanupErr) {
      /* Ignorovat chybu úklidu dočasného souboru */
    }
    throw writeErr;
  }

  try {
    fs.chmodSync(CONFIG.tokensPath, 0o600);
  } catch (chmodErr) {
    /* Na některých souborových systémech NAS lze chmod ignorovat */
  }
}

function markTokensReauthRequired(existing) {
  if (!existing || typeof existing !== 'object') {
    return;
  }
  try {
    var updated = Object.assign({}, existing, {
      reauthRequired: true,
      reauthRequiredAt: new Date().toISOString()
    });
    saveTokens(updated);
  } catch (err) {
    /* Nepropagovat sekundární chybu zápisu */
  }
}

async function fetchJsonWithTimeout(url, options) {
  var controller = new AbortController();
  var timer = setTimeout(function () {
    controller.abort();
  }, CONFIG.requestTimeoutMs);

  try {
    var response = await fetch(url, Object.assign({}, options, {
      signal: controller.signal
    }));
    var text = await response.text();
    var data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (parseErr) {
      throw new Error('Neplatná JSON odpověď z eWeLink API (HTTP ' + response.status + ').');
    }
    return {
      httpStatus: response.status,
      body: data
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Vypršel časový limit komunikace s eWeLink API.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function exchangeCodeForTokens(credentials, code, callbackRegion) {
  if (typeof code !== 'string' || !code.trim()) {
    throw new Error('Chybí autorizační kód (code).');
  }

  var region = resolveRegion(callbackRegion);
  var apiBaseUrl = getApiBaseUrl(region);
  var endpoint = apiBaseUrl + '/v2/user/oauth/token';

  var payload = {
    code: code.trim(),
    redirectUrl: CONFIG.redirectUrl,
    grantType: 'authorization_code'
  };
  var rawBody = JSON.stringify(payload);
  var signature = signRequestBody(rawBody, credentials.appSecret);

  var result = await fetchJsonWithTimeout(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CK-Appid': credentials.appId,
      'X-CK-Nonce': generateNonce(),
      'Authorization': 'Sign ' + signature
    },
    body: rawBody
  });

  var json = result.body;
  if (!json || json.error !== 0 || !json.data || typeof json.data.accessToken !== 'string' || !json.data.accessToken) {
    var apiMsg = (json && json.msg) ? json.msg : 'Neznámá chyba API';
    var apiCode = (json && typeof json.error !== 'undefined') ? json.error : result.httpStatus;
    throw new Error('Výměna OAuth kódu selhala (kód ' + apiCode + ': ' + apiMsg + ').');
  }

  var now = Date.now();
  var tokenData = json.data;
  var atExpiredTime = parseOptionalExpiryMs(tokenData.atExpiredTime);
  var rtExpiredTime = parseOptionalExpiryMs(tokenData.rtExpiredTime);

  var tokenRecord = {
    region: region,
    accessToken: tokenData.accessToken,
    refreshToken: typeof tokenData.refreshToken === 'string' ? tokenData.refreshToken : '',
    atExpiredTime: atExpiredTime,
    rtExpiredTime: rtExpiredTime,
    obtainedAt: new Date(now).toISOString(),
    refreshedAt: null,
    reauthRequired: false
  };

  saveTokens(tokenRecord);

  return {
    region: tokenRecord.region,
    accessTokenExpiresAt: atExpiredTime !== null ? new Date(atExpiredTime).toISOString() : null,
    refreshTokenExpiresAt: rtExpiredTime !== null ? new Date(rtExpiredTime).toISOString() : null
  };
}

async function performRefresh(credentials) {
  var existing = loadTokens();
  if (!existing || !existing.refreshToken) {
    var noRtErr = new Error('Refresh token není k dispozici. Proveďte nové přihlášení přes /ewelink/login?force=1.');
    noRtErr.code = 'REAUTH_REQUIRED';
    throw noRtErr;
  }

  var now = Date.now();
  var knownRtExpiry = parseOptionalExpiryMs(existing.rtExpiredTime);
  if (knownRtExpiry !== null && knownRtExpiry <= now) {
    markTokensReauthRequired(existing);
    var expiredRtErr = new Error('Refresh token vypršel. Proveďte nové přihlášení přes /ewelink/login?force=1.');
    expiredRtErr.code = 'REAUTH_REQUIRED';
    throw expiredRtErr;
  }

  var region = resolveRegion(existing.region);
  var apiBaseUrl = getApiBaseUrl(region);
  var endpoint = apiBaseUrl + '/v2/user/refresh';

  var payload = {
    rt: existing.refreshToken
  };
  var rawBody = JSON.stringify(payload);
  var signature = signRequestBody(rawBody, credentials.appSecret);

  var result = await fetchJsonWithTimeout(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CK-Appid': credentials.appId,
      'X-CK-Nonce': generateNonce(),
      'Authorization': 'Sign ' + signature
    },
    body: rawBody
  });

  var json = result.body;
  var newAccessToken = json && json.data ? (json.data.at || json.data.accessToken) : '';
  var newRefreshToken = json && json.data ? (json.data.rt || json.data.refreshToken) : '';

  if (!json || json.error !== 0 || typeof newAccessToken !== 'string' || !newAccessToken) {
    var apiMsg = (json && json.msg) ? json.msg : 'Neznámá chyba API';
    var apiCode = (json && typeof json.error !== 'undefined') ? json.error : result.httpStatus;
    var refreshErr = new Error('Obnovení tokenu selhalo (kód ' + apiCode + ': ' + apiMsg + ').');
    if (isRefreshInvalidApiError(apiCode)) {
      markTokensReauthRequired(existing);
      refreshErr.code = 'REAUTH_REQUIRED';
    }
    throw refreshErr;
  }

  var refreshedNow = Date.now();
  /* Respektujeme pouze skutečné časy expirace vrácené API; chybějící hodnota zůstane null */
  var parsedNewAtExpiry = parseOptionalExpiryMs(json.data.atExpiredTime);
  var parsedNewRtExpiry = parseOptionalExpiryMs(json.data.rtExpiredTime);

  var effectiveRt = (typeof newRefreshToken === 'string' && newRefreshToken)
    ? newRefreshToken
    : existing.refreshToken;
  var rtRotated = effectiveRt !== existing.refreshToken;

  var effectiveRtExpiry;
  if (parsedNewRtExpiry !== null) {
    effectiveRtExpiry = parsedNewRtExpiry;
  } else if (!rtRotated) {
    /* Pokud se refresh token nezměnil, zachováme původní API údaj (nebo null) */
    effectiveRtExpiry = knownRtExpiry;
  } else {
    /* Nový refresh token bez udané expirace – nepodsouváme vymyšlené datum */
    effectiveRtExpiry = null;
  }

  var updated = {
    region: region,
    accessToken: newAccessToken,
    refreshToken: effectiveRt,
    atExpiredTime: parsedNewAtExpiry,
    rtExpiredTime: effectiveRtExpiry,
    obtainedAt: existing.obtainedAt || new Date(refreshedNow).toISOString(),
    refreshedAt: new Date(refreshedNow).toISOString(),
    reauthRequired: false
  };

  saveTokens(updated);
  return updated;
}

async function refreshAccessToken(credentials) {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = performRefresh(credentials).finally(function () {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

async function getValidAuthContext(credentials, forceRefresh) {
  var tokens = loadTokens();
  if (!tokens || !tokens.accessToken) {
    var notAuthErr = new Error('Účet eWeLink zatím není autorizován. Otevřete /ewelink/login.');
    notAuthErr.code = 'NOT_AUTHORIZED';
    throw notAuthErr;
  }

  if (tokens.reauthRequired) {
    var reauthErr = new Error('Autorizace eWeLink vypršela nebo byla odvolána. Otevřete /ewelink/login?force=1.');
    reauthErr.code = 'REAUTH_REQUIRED';
    throw reauthErr;
  }

  var now = Date.now();
  var knownAtExpiry = parseOptionalExpiryMs(tokens.atExpiredTime);
  var knownRtExpiry = parseOptionalExpiryMs(tokens.rtExpiredTime);

  var isAtExpired = knownAtExpiry !== null && knownAtExpiry <= now;
  var isAtExpiringSoon = knownAtExpiry !== null && (knownAtExpiry - now) <= CONFIG.tokenRefreshBeforeExpiryMs;
  var isRtKnownExpired = knownRtExpiry !== null && knownRtExpiry <= now;

  if (forceRefresh || isAtExpired) {
    tokens = await refreshAccessToken(credentials);
  } else if (isAtExpiringSoon && tokens.refreshToken && !isRtKnownExpired) {
    /* Preventivní obnova jen pokud známe blížící se expiraci AT a RT není prokazatelně expirovaný */
    try {
      tokens = await refreshAccessToken(credentials);
    } catch (proactiveErr) {
      if (proactiveErr && proactiveErr.code === 'REAUTH_REQUIRED') {
        throw proactiveErr;
      }
      /* Při přechodném výpadku sítě ještě zkusíme platný access token */
    }
  }

  var region = resolveRegion(tokens.region);
  return {
    region: region,
    apiBaseUrl: getApiBaseUrl(region),
    accessToken: tokens.accessToken
  };
}

function getPublicAuthStatus() {
  var tokens = loadTokens();
  if (!tokens) {
    return {
      authorized: false,
      region: CONFIG.defaultRegion,
      hasRefreshToken: false,
      accessTokenExpiresAt: null,
      accessTokenExpiryKnown: false,
      refreshTokenExpiresAt: null,
      refreshTokenExpiryKnown: false,
      lastRefreshedAt: null,
      needsReauth: true
    };
  }

  var now = Date.now();
  var knownAtExpiry = parseOptionalExpiryMs(tokens.atExpiredTime);
  var knownRtExpiry = parseOptionalExpiryMs(tokens.rtExpiredTime);

  var atKnownExpired = knownAtExpiry !== null && knownAtExpiry <= now;
  var rtKnownExpired = knownRtExpiry !== null && knownRtExpiry <= now;

  var atUsable = !tokens.reauthRequired && Boolean(tokens.accessToken) && !atKnownExpired;
  var rtUsable = !tokens.reauthRequired && Boolean(tokens.refreshToken) && !rtKnownExpired;
  var authorized = atUsable || rtUsable;

  return {
    authorized: authorized,
    region: resolveRegion(tokens.region),
    hasRefreshToken: Boolean(tokens.refreshToken),
    accessTokenExpiresAt: knownAtExpiry !== null ? new Date(knownAtExpiry).toISOString() : null,
    accessTokenExpiryKnown: knownAtExpiry !== null,
    refreshTokenExpiresAt: knownRtExpiry !== null ? new Date(knownRtExpiry).toISOString() : null,
    refreshTokenExpiryKnown: knownRtExpiry !== null,
    lastRefreshedAt: tokens.refreshedAt || null,
    needsReauth: !authorized
  };
}

module.exports = {
  generateNonce: generateNonce,
  createState: createState,
  consumeState: consumeState,
  buildLoginUrl: buildLoginUrl,
  exchangeCodeForTokens: exchangeCodeForTokens,
  refreshAccessToken: refreshAccessToken,
  getValidAuthContext: getValidAuthContext,
  getPublicAuthStatus: getPublicAuthStatus,
  fetchJsonWithTimeout: fetchJsonWithTimeout
};
