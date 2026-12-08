'use strict';

var fs = require('fs');
var path = require('path');

var ALLOWED_REGIONS = {
  eu: 'https://eu-apia.coolkit.cc',
  us: 'https://us-apia.coolkit.cc',
  as: 'https://as-apia.coolkit.cc',
  cn: 'https://cn-apia.coolkit.cn'
};

var DEFAULT_TRUSTED_PROXIES = ['127.0.0.1', '::1'];

var DEFAULT_ALLOWED_LAN_CIDRS = [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10'
];

function parseCsvEnv(envValue, fallbackList) {
  if (typeof envValue !== 'string' || !envValue.trim()) {
    return fallbackList.slice();
  }
  var parts = envValue.split(',');
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var trimmed = parts[i].trim();
    if (trimmed) {
      out.push(trimmed);
    }
  }
  return out.length > 0 ? out : fallbackList.slice();
}

function extractHostname(urlString) {
  try {
    return new URL(urlString).hostname.toLowerCase();
  } catch (err) {
    return '';
  }
}

var publicBaseUrl = process.env.PUBLIC_BASE_URL || 'https://domacipanel-ladis.synology.me';

var CONFIG = {
  port: parseInt(process.env.PORT, 10) || 3001,
  host: process.env.HOST || '127.0.0.1',

  /* Veřejná HTTPS adresa Synology NAS */
  publicBaseUrl: publicBaseUrl,
  publicHostname: extractHostname(publicBaseUrl),
  redirectUrl: process.env.EWELINK_REDIRECT_URL || 'https://domacipanel-ladis.synology.me/ewelink/callback',

  /* Ochrana lokálních API endpointů (/api/ewelink/*) */
  trustedProxies: parseCsvEnv(process.env.EWELINK_TRUSTED_PROXIES, DEFAULT_TRUSTED_PROXIES),
  allowedLanCidrs: parseCsvEnv(process.env.EWELINK_ALLOWED_LAN_CIDRS, DEFAULT_ALLOWED_LAN_CIDRS),

  /* Evropská oblast eWeLink Open API v2 */
  defaultRegion: 'eu',
  oauthAuthorizeUrl: 'https://c2ccdn.coolkit.cc/oauth/index.html',
  allowedRegions: ALLOWED_REGIONS,

  /* Soubory uložené bezpečně mimo veřejný web */
  credentialsPath: process.env.EWELINK_CREDENTIALS_PATH || path.join(__dirname, 'credentials.json'),
  tokensPath: process.env.EWELINK_TOKENS_PATH || path.join(__dirname, 'tokens.json'),
  devicesMapPath: process.env.EWELINK_DEVICES_MAP_PATH || path.join(__dirname, 'devices-map.json'),

  /* Časové limity, stránkování a cache */
  requestTimeoutMs: parseInt(process.env.EWELINK_TIMEOUT_MS, 10) || 12000,
  cacheTtlMs: parseInt(process.env.EWELINK_CACHE_TTL_MS, 10) || 45000,
  minManualRefreshIntervalMs: 10000,
  tokenRefreshBeforeExpiryMs: 24 * 60 * 60 * 1000,
  oauthStateTtlMs: 10 * 60 * 1000,
  defaultBeginIndex: -9999999,
  maxThingPages: 10,
  thingsPerPage: 30
};

function resolveRegion(region) {
  var normalized = typeof region === 'string' ? region.trim().toLowerCase() : '';
  if (normalized && Object.prototype.hasOwnProperty.call(ALLOWED_REGIONS, normalized)) {
    return normalized;
  }
  return CONFIG.defaultRegion;
}

function getApiBaseUrl(region) {
  var safeRegion = resolveRegion(region);
  return ALLOWED_REGIONS[safeRegion];
}

function loadCredentials() {
  if (!fs.existsSync(CONFIG.credentialsPath)) {
    throw new Error('Soubor credentials.json nebyl nalezen.');
  }

  var raw = fs.readFileSync(CONFIG.credentialsPath, 'utf8');
  var parsed = JSON.parse(raw);

  var appId = typeof parsed.appId === 'string' ? parsed.appId.trim() : '';
  var appSecret = typeof parsed.appSecret === 'string' ? parsed.appSecret.trim() : '';

  if (!appId || !appSecret) {
    throw new Error('Soubor credentials.json musí obsahovat neprázdná pole appId a appSecret.');
  }

  return {
    appId: appId,
    appSecret: appSecret
  };
}

function checkCredentialsLoaded() {
  try {
    loadCredentials();
    return { loaded: true, error: null };
  } catch (err) {
    return { loaded: false, error: err.message };
  }
}

function loadOptionalDevicesMap() {
  try {
    if (!fs.existsSync(CONFIG.devicesMapPath)) {
      return {};
    }
    var raw = fs.readFileSync(CONFIG.devicesMapPath, 'utf8');
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    return {};
  }
}

module.exports = {
  CONFIG: CONFIG,
  resolveRegion: resolveRegion,
  getApiBaseUrl: getApiBaseUrl,
  loadCredentials: loadCredentials,
  checkCredentialsLoaded: checkCredentialsLoaded,
  loadOptionalDevicesMap: loadOptionalDevicesMap
};
