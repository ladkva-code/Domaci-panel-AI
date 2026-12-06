'use strict';

var configModule = require('./config');
var authModule = require('./ewelink-auth');
var normalizer = require('./ewelink-normalizer');

var CONFIG = configModule.CONFIG;

var cache = {
  data: null,
  fetchedAtMs: 0,
  lastManualRefreshMs: 0,
  lastError: null
};

var fetchInFlight = null;

function isTokenExpiredApiError(apiErrorCode) {
  return apiErrorCode === 401 || apiErrorCode === 402;
}

function isAuthBlockingError(err) {
  return Boolean(err && (err.code === 'NOT_AUTHORIZED' || err.code === 'REAUTH_REQUIRED'));
}

async function fetchAllThingsFromApi(credentials, authContext) {
  var allItems = [];
  var beginIndex = CONFIG.defaultBeginIndex; /* -9999999 dle oficiální dokumentace eWeLink */
  var page;

  for (page = 0; page < CONFIG.maxThingPages; page++) {
    var query = new URLSearchParams({
      num: String(CONFIG.thingsPerPage),
      beginIndex: String(beginIndex)
    });
    var url = authContext.apiBaseUrl + '/v2/device/thing?' + query.toString();

    var result = await authModule.fetchJsonWithTimeout(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-CK-Appid': credentials.appId,
        'X-CK-Nonce': authModule.generateNonce(),
        'Authorization': 'Bearer ' + authContext.accessToken
      }
    });

    var json = result.body;
    if (!json || typeof json.error !== 'number') {
      throw new Error('Neočekávaná odpověď eWeLink API (HTTP ' + result.httpStatus + ').');
    }

    if (json.error !== 0) {
      var apiErr = new Error('eWeLink API chyba ' + json.error + ': ' + (json.msg || 'Neznámá chyba'));
      apiErr.apiErrorCode = json.error;
      throw apiErr;
    }

    var pageList = (json.data && Array.isArray(json.data.thingList)) ? json.data.thingList : [];
    for (var i = 0; i < pageList.length; i++) {
      allItems.push(pageList[i]);
    }

    var total = (json.data && typeof json.data.total === 'number') ? json.data.total : allItems.length;
    if (pageList.length === 0 || allItems.length >= total || pageList.length < CONFIG.thingsPerPage) {
      break;
    }

    var lastItem = pageList[pageList.length - 1];
    if (lastItem && typeof lastItem.index === 'number' && lastItem.index !== beginIndex) {
      beginIndex = lastItem.index;
    } else {
      break;
    }
  }

  return allItems;
}

async function fetchFreshDevicesData() {
  var credentials = configModule.loadCredentials();
  var authContext = await authModule.getValidAuthContext(credentials, false);
  var rawThings;

  try {
    rawThings = await fetchAllThingsFromApi(credentials, authContext);
  } catch (err) {
    /* Pokud eWeLink hlásí expirovaný token, zkusíme jednorázové obnovení a opakování požadavku */
    if (err && isTokenExpiredApiError(err.apiErrorCode)) {
      authContext = await authModule.getValidAuthContext(credentials, true);
      rawThings = await fetchAllThingsFromApi(credentials, authContext);
    } else {
      throw err;
    }
  }

  var nowMs = Date.now();
  var fetchedAtIso = new Date(nowMs).toISOString();
  var devicesMap = configModule.loadOptionalDevicesMap();
  var normalized = normalizer.normalizeThingList(rawThings, devicesMap);

  var snapshot = {
    provider: 'eWeLink',
    region: authContext.region,
    readOnly: true,
    fetchedAt: fetchedAtIso,
    counts: {
      totalDevices: normalized.devices.length,
      sensors: normalized.sensors.length,
      switches: normalized.switches.length
    },
    sensors: normalized.sensors,
    switches: normalized.switches,
    devices: normalized.devices
  };

  cache.data = snapshot;
  cache.fetchedAtMs = nowMs;
  cache.lastError = null;

  return snapshot;
}

async function getDevicesSnapshot(options) {
  var opts = options || {};
  var now = Date.now();
  var cacheAgeMs = cache.fetchedAtMs ? (now - cache.fetchedAtMs) : Infinity;
  var cacheValid = Boolean(cache.data && cacheAgeMs < CONFIG.cacheTtlMs);

  var allowForceRefresh = Boolean(opts.forceRefresh) &&
    ((now - cache.lastManualRefreshMs) >= CONFIG.minManualRefreshIntervalMs);

  if (cacheValid && !allowForceRefresh) {
    return {
      snapshot: cache.data,
      fromCache: true,
      stale: false,
      cacheAgeSeconds: Math.round(cacheAgeMs / 1000)
    };
  }

  if (allowForceRefresh) {
    cache.lastManualRefreshMs = now;
  }

  if (!fetchInFlight) {
    fetchInFlight = fetchFreshDevicesData().finally(function () {
      fetchInFlight = null;
    });
  }

  try {
    var fresh = await fetchInFlight;
    return {
      snapshot: fresh,
      fromCache: false,
      stale: false,
      cacheAgeSeconds: 0
    };
  } catch (err) {
    cache.lastError = {
      message: err.message,
      at: new Date().toISOString()
    };

    /* Při dočasném výpadku eWeLink cloudu vrátíme poslední platnou cache s příznakem stale */
    if (cache.data && !isAuthBlockingError(err)) {
      return {
        snapshot: cache.data,
        fromCache: true,
        stale: true,
        warning: err.message,
        cacheAgeSeconds: Math.round((Date.now() - cache.fetchedAtMs) / 1000)
      };
    }

    throw err;
  }
}

function getCacheStatus() {
  return {
    hasCachedData: Boolean(cache.data),
    cacheTtlSeconds: Math.round(CONFIG.cacheTtlMs / 1000),
    lastFetchedAt: cache.fetchedAtMs ? new Date(cache.fetchedAtMs).toISOString() : null,
    cachedDeviceCount: cache.data ? cache.data.counts.totalDevices : 0,
    hasLastError: Boolean(cache.lastError),
    lastErrorAt: cache.lastError ? cache.lastError.at : null
  };
}

function clearCache() {
  cache.data = null;
  cache.fetchedAtMs = 0;
  cache.lastError = null;
}

module.exports = {
  getDevicesSnapshot: getDevicesSnapshot,
  getCacheStatus: getCacheStatus,
  clearCache: clearCache
};
