'use strict';

var net = require('net');
var express = require('express');
var configModule = require('./config');
var authModule = require('./ewelink-auth');
var ewelinkService = require('./ewelink-service');

var CONFIG = configModule.CONFIG;
var app = express();

app.disable('x-powered-by');
app.set('trust proxy', 'loopback');

/* Bezpečnostní hlavičky bez ukládání odpovědí do cache prohlížeče */
app.use(function (req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

/* ==========================================================================
   Ochrana lokálních endpointů (/api/ewelink/*) – povoleny jen ověřené LAN IP
   ========================================================================== */
function normalizeIpAddress(rawIp) {
  if (typeof rawIp !== 'string') {
    return '';
  }
  var cleaned = rawIp.trim();
  if (!cleaned) {
    return '';
  }
  /* Odstranění IPv6 zóny (např. fe80::1%eth0) */
  var zoneIdx = cleaned.indexOf('%');
  if (zoneIdx !== -1) {
    cleaned = cleaned.slice(0, zoneIdx);
  }
  /* Odstranění hranatých závorek [::1] */
  if (cleaned.charAt(0) === '[' && cleaned.charAt(cleaned.length - 1) === ']') {
    cleaned = cleaned.slice(1, -1);
  }
  /* Převod IPv4-mapped IPv6 adresy ::ffff:192.168.1.10 na 192.168.1.10 */
  var lower = cleaned.toLowerCase();
  if (lower.indexOf('::ffff:') === 0) {
    var mappedV4 = cleaned.slice(7);
    if (net.isIP(mappedV4) === 4) {
      return mappedV4;
    }
  }
  return net.isIP(cleaned) ? lower : '';
}

function ipv4ToUint32(ipv4) {
  var parts = ipv4.split('.');
  if (parts.length !== 4) {
    return null;
  }
  var result = 0;
  for (var i = 0; i < 4; i++) {
    var octet = Number(parts[i]);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    result = ((result << 8) | octet) >>> 0;
  }
  return result;
}

function expandIpv6ToBigInt(ipv6) {
  var parts = ipv6.split('::');
  if (parts.length > 2) {
    return null;
  }
  var left = parts[0] ? parts[0].split(':') : [];
  var right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];

  /* Podpora vnořené IPv4 na konci IPv6 */
  if (right.length > 0 && right[right.length - 1].indexOf('.') !== -1) {
    var v4 = ipv4ToUint32(right.pop());
    if (v4 === null) {
      return null;
    }
    right.push(((v4 >>> 16) & 0xffff).toString(16));
    right.push((v4 & 0xffff).toString(16));
  }

  var missing = 8 - (left.length + right.length);
  if (parts.length === 1 && missing !== 0) {
    return null;
  }
  if (parts.length === 2 && missing < 1) {
    return null;
  }

  var full = left.slice();
  for (var m = 0; m < missing; m++) {
    full.push('0');
  }
  for (var r = 0; r < right.length; r++) {
    full.push(right[r]);
  }
  if (full.length !== 8) {
    return null;
  }

  var value = 0n;
  for (var i = 0; i < 8; i++) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(full[i])) {
      return null;
    }
    value = (value << 16n) | BigInt(parseInt(full[i], 16));
  }
  return value;
}

function ipMatchesCidr(normalizedIp, cidrEntry) {
  if (!normalizedIp || typeof cidrEntry !== 'string') {
    return false;
  }
  var ipVersion = net.isIP(normalizedIp);
  if (!ipVersion) {
    return false;
  }

  var slashIdx = cidrEntry.indexOf('/');
  var rawNet = slashIdx === -1 ? cidrEntry.trim() : cidrEntry.slice(0, slashIdx).trim();
  var netIp = normalizeIpAddress(rawNet);
  var netVersion = net.isIP(netIp);
  if (!netVersion || netVersion !== ipVersion) {
    return false;
  }

  var maxBits = ipVersion === 4 ? 32 : 128;
  var prefixLen = slashIdx === -1 ? maxBits : parseInt(cidrEntry.slice(slashIdx + 1), 10);
  if (!Number.isInteger(prefixLen) || prefixLen < 0 || prefixLen > maxBits) {
    return false;
  }

  if (ipVersion === 4) {
    var ipInt = ipv4ToUint32(normalizedIp);
    var netInt = ipv4ToUint32(netIp);
    if (ipInt === null || netInt === null) {
      return false;
    }
    if (prefixLen === 0) {
      return true;
    }
    var mask = (0xffffffff << (32 - prefixLen)) >>> 0;
    return (ipInt & mask) === (netInt & mask);
  }

  var ipBig = expandIpv6ToBigInt(normalizedIp);
  var netBig = expandIpv6ToBigInt(netIp);
  if (ipBig === null || netBig === null) {
    return false;
  }
  if (prefixLen === 0) {
    return true;
  }
  var shift = BigInt(128 - prefixLen);
  return (ipBig >> shift) === (netBig >> shift);
}

function isAllowedLanIp(rawIp) {
  var normalized = normalizeIpAddress(rawIp);
  if (!normalized) {
    return false;
  }
  for (var i = 0; i < CONFIG.allowedLanCidrs.length; i++) {
    if (ipMatchesCidr(normalized, CONFIG.allowedLanCidrs[i])) {
      return true;
    }
  }
  return false;
}

function isTrustedProxyIp(rawIp) {
  var normalized = normalizeIpAddress(rawIp);
  if (!normalized) {
    return false;
  }
  for (var i = 0; i < CONFIG.trustedProxies.length; i++) {
    if (ipMatchesCidr(normalized, CONFIG.trustedProxies[i])) {
      return true;
    }
  }
  return false;
}

function extractRightmostForwardedIp(xffHeader) {
  if (typeof xffHeader !== 'string' || !xffHeader.trim()) {
    return '';
  }
  /* Bereme výhradně poslední (nejpravější) záznam přidaný důvěryhodnou Synology proxy */
  var parts = xffHeader.split(',');
  for (var i = parts.length - 1; i >= 0; i--) {
    var candidate = parts[i].trim();
    if (candidate) {
      return normalizeIpAddress(candidate);
    }
  }
  return '';
}

function extractHostnameFromHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) {
    return '';
  }
  var trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.charAt(0) === '[') {
    var endBracket = trimmed.indexOf(']');
    return endBracket !== -1 ? trimmed.slice(1, endBracket) : '';
  }
  var colonIdx = trimmed.indexOf(':');
  return colonIdx !== -1 ? trimmed.slice(0, colonIdx) : trimmed;
}

function requireLanAccess(req, res, next) {
  var socketIp = normalizeIpAddress(req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : '');
  if (!socketIp) {
    res.status(403).json({
      ok: false,
      code: 'LAN_ONLY_ACCESS',
      error: 'Přístup zamítnut: neznámý původ požadavku.'
    });
    return;
  }

  /* Přímé připojení mimo důvěryhodnou proxy: ignorujeme hlavičky a ověříme přímo socket IP */
  if (!isTrustedProxyIp(socketIp)) {
    if (isAllowedLanIp(socketIp)) {
      next();
      return;
    }
    res.status(403).json({
      ok: false,
      code: 'LAN_ONLY_ACCESS',
      error: 'Přístup k API zařízení je povolen pouze z domácí sítě (LAN).'
    });
    return;
  }

  /* Požadavek přišel z důvěryhodné lokální proxy (127.0.0.1 / ::1) nebo přímo z NAS */
  var xffRaw = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : '';
  var xRealIpRaw = typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'] : '';
  var hasProxyIndicators = Boolean(
    xffRaw ||
    xRealIpRaw ||
    req.headers['forwarded'] ||
    req.headers['x-forwarded-proto'] ||
    req.headers['x-forwarded-host'] ||
    req.headers['via']
  );

  if (hasProxyIndicators) {
    /* Požadavek prošel přes Reverse Proxy: musíme spolehlivě ověřit IP původního klienta */
    var checkedCount = 0;

    if (xffRaw) {
      var xffClientIp = extractRightmostForwardedIp(xffRaw);
      if (!xffClientIp || !isAllowedLanIp(xffClientIp)) {
        res.status(403).json({
          ok: false,
          code: 'LAN_ONLY_ACCESS',
          error: 'Přístup k API zařízení z veřejné nebo nepovolené adresy je zakázán.'
        });
        return;
      }
      checkedCount++;
    }

    if (xRealIpRaw) {
      var realClientIp = normalizeIpAddress(xRealIpRaw);
      if (!realClientIp || !isAllowedLanIp(realClientIp)) {
        res.status(403).json({
          ok: false,
          code: 'LAN_ONLY_ACCESS',
          error: 'Přístup k API zařízení z veřejné nebo nepovolené adresy je zakázán.'
        });
        return;
      }
      checkedCount++;
    }

    /* Fail-closed: proxy hlavičky jsou přítomné, ale neobsahují ověřitelnou IP klienta */
    if (checkedCount === 0) {
      res.status(403).json({
        ok: false,
        code: 'LAN_ONLY_ACCESS',
        error: 'Přístup zamítnut: proxy nepředala ověřitelnou IP adresu klienta.'
      });
      return;
    }

    next();
    return;
  }

  /* Bez proxy hlaviček: ochrana proti chybně nastavené proxy bez X-Forwarded-For na veřejné doméně */
  var reqHost = extractHostnameFromHostHeader(req.headers.host);
  if (CONFIG.publicHostname && reqHost === CONFIG.publicHostname) {
    res.status(403).json({
      ok: false,
      code: 'LAN_ONLY_ACCESS',
      error: 'Přístup k API zařízení přes veřejnou doménu bez ověřené LAN IP je zakázán.'
    });
    return;
  }

  if (isAllowedLanIp(socketIp)) {
    next();
    return;
  }

  res.status(403).json({
    ok: false,
    code: 'LAN_ONLY_ACCESS',
    error: 'Přístup k API zařízení je povolen pouze z domácí sítě (LAN).'
  });
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderStatusHtml(title, message, isError) {
  var accent = isError ? '#f87171' : '#4ade80';
  return '<!DOCTYPE html><html lang="cs"><head><meta charset="UTF-8" />' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />' +
    '<title>' + escapeHtml(title) + '</title>' +
    '<style>body{font-family:Arial,sans-serif;background:#0b111c;color:#edf2f7;padding:24px;}' +
    '.box{max-width:560px;margin:40px auto;background:#131e30;border:1px solid #23344f;border-radius:10px;padding:20px;}' +
    'h1{margin:0 0 12px 0;font-size:20px;color:' + accent + ';}' +
    'p{margin:0 0 12px 0;line-height:1.5;color:#cbd5e1;}' +
    'a{color:#38bdf8;}</style></head><body><div class="box">' +
    '<h1>' + escapeHtml(title) + '</h1>' +
    '<p>' + escapeHtml(message) + '</p>' +
    '<p><a href="/ewelink/status">Zobrazit stav serveru (/ewelink/status)</a></p>' +
    '</div></body></html>';
}

/* ==========================================================================
   1. Stavový endpoint (chráněno jen pro LAN, bez citlivých a interních údajů)
   ========================================================================== */
app.get('/ewelink/status', requireLanAccess, function (req, res) {
  var credStatus = configModule.checkCredentialsLoaded();
  var authStatus = authModule.getPublicAuthStatus();
  var cacheStatus = ewelinkService.getCacheStatus();

  res.json({
    ok: credStatus.loaded,
    serverRunning: true,
    readOnlyMode: true,
    port: CONFIG.port,
    credentialsLoaded: credStatus.loaded,
    region: authStatus.region,
    oauth: {
      authorized: authStatus.authorized,
      hasRefreshToken: authStatus.hasRefreshToken,
      accessTokenExpiresAt: authStatus.accessTokenExpiresAt,
      accessTokenExpiryKnown: authStatus.accessTokenExpiryKnown,
      refreshTokenExpiresAt: authStatus.refreshTokenExpiresAt,
      refreshTokenExpiryKnown: authStatus.refreshTokenExpiryKnown,
      lastRefreshedAt: authStatus.lastRefreshedAt,
      needsReauth: authStatus.needsReauth,
      callbackUrl: CONFIG.redirectUrl
    },
    cache: cacheStatus,
    serverTime: new Date().toISOString()
  });
});

/* ==========================================================================
   2. Spuštění OAuth 2.0 přihlášení eWeLink (EU) – chráněno jen pro LAN
   ========================================================================== */
app.get('/ewelink/login', requireLanAccess, function (req, res) {
  try {
    var authStatus = authModule.getPublicAuthStatus();
    var forceReauth = req.query.force === '1';

    if (authStatus.authorized && !forceReauth) {
      res.status(200).send(renderStatusHtml(
        'eWeLink je již autorizován',
        'Účet eWeLink má na serveru uložený platný token (oblast: ' +
          authStatus.region.toUpperCase() + '). Pokud chcete autorizaci vědomě obnovit, otevřete /ewelink/login?force=1.',
        false
      ));
      return;
    }

    var credentials = configModule.loadCredentials();
    var loginUrl = authModule.buildLoginUrl(credentials);
    res.redirect(302, loginUrl);
  } catch (err) {
    res.status(500).send(renderStatusHtml(
      'Chyba konfigurace eWeLink',
      'Nepodařilo se připravit přihlášení. Zkontrolujte soubor credentials.json na serveru.',
      true
    ));
  }
});

/* ==========================================================================
   3. OAuth 2.0 callback – veřejně dostupný pro přesměrování z eWeLink
   ========================================================================== */
app.get('/ewelink/callback', async function (req, res) {
  var code = typeof req.query.code === 'string' ? req.query.code : '';
  var region = typeof req.query.region === 'string' ? req.query.region : CONFIG.defaultRegion;
  var state = typeof req.query.state === 'string' ? req.query.state : '';

  if (!code) {
    res.status(400).send(renderStatusHtml(
      'Autorizace nebyla dokončena',
      'V odpovědi z eWeLink chybí autorizační kód (code). Zkuste přihlášení spustit znovu přes /ewelink/login.',
      true
    ));
    return;
  }

  if (!authModule.consumeState(state)) {
    res.status(400).send(renderStatusHtml(
      'Neplatný nebo vypršelý stav (state)',
      'Bezpečnostní ověření OAuth požadavku selhalo nebo vypršel jeho časový limit. Spusťte přihlášení znovu přes /ewelink/login.',
      true
    ));
    return;
  }

  try {
    var credentials = configModule.loadCredentials();
    var info = await authModule.exchangeCodeForTokens(credentials, code, region);
    ewelinkService.clearCache();

    var expiryText = info.accessTokenExpiresAt
      ? 'platnost přístupového tokenu do: ' + info.accessTokenExpiresAt
      : 'datum expirace přístupového tokenu API neuvedlo';

    res.status(200).send(renderStatusHtml(
      'eWeLink úspěšně propojen',
      'Přístupové tokeny byly bezpečně uloženy na Synology NAS (oblast: ' +
        info.region.toUpperCase() + ', ' + expiryText + ').',
      false
    ));
  } catch (err) {
    res.status(502).send(renderStatusHtml(
      'Chyba při výměně OAuth kódu',
      err.message,
      true
    ));
  }
});

/* ==========================================================================
   4. Pouze čtení (chráněno jen pro LAN): zařízení a normalizované stavy
   ========================================================================== */
app.get('/api/ewelink/devices', requireLanAccess, async function (req, res) {
  var forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

  try {
    var result = await ewelinkService.getDevicesSnapshot({ forceRefresh: forceRefresh });
    res.json({
      ok: true,
      fromCache: result.fromCache,
      stale: result.stale,
      warning: result.warning || null,
      cacheAgeSeconds: result.cacheAgeSeconds,
      data: result.snapshot
    });
  } catch (err) {
    var isAuthErr = err && (err.code === 'NOT_AUTHORIZED' || err.code === 'REAUTH_REQUIRED');
    var statusCode = isAuthErr ? 401 : 502;
    res.status(statusCode).json({
      ok: false,
      code: (err && err.code) || 'EWELINK_FETCH_ERROR',
      error: err.message
    });
  }
});

app.get('/api/ewelink/sensors', requireLanAccess, async function (req, res) {
  var forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

  try {
    var result = await ewelinkService.getDevicesSnapshot({ forceRefresh: forceRefresh });
    res.json({
      ok: true,
      fromCache: result.fromCache,
      stale: result.stale,
      warning: result.warning || null,
      cacheAgeSeconds: result.cacheAgeSeconds,
      fetchedAt: result.snapshot.fetchedAt,
      sensors: result.snapshot.sensors
    });
  } catch (err) {
    var isAuthErr = err && (err.code === 'NOT_AUTHORIZED' || err.code === 'REAUTH_REQUIRED');
    var statusCode = isAuthErr ? 401 : 502;
    res.status(statusCode).json({
      ok: false,
      code: (err && err.code) || 'EWELINK_FETCH_ERROR',
      error: err.message
    });
  }
});

/* Globální zachycení neočekávaných chyb bez výpisu citlivých údajů */
app.use(function (err, req, res, next) {
  res.status(500).json({
    ok: false,
    error: 'Interní chyba serveru.'
  });
});

app.listen(CONFIG.port, CONFIG.host, function () {
  var credStatus = configModule.checkCredentialsLoaded();
  console.log('[DomaciPanel eWeLink Backend] Server běží na ' + CONFIG.host + ':' + CONFIG.port);
  console.log('[DomaciPanel eWeLink Backend] Přihlašovací údaje načteny: ' + (credStatus.loaded ? 'ANO' : 'NE'));
  console.log('[DomaciPanel eWeLink Backend] Režim: pouze čtení (read-only), oblast: ' + CONFIG.defaultRegion.toUpperCase());
  console.log('[DomaciPanel eWeLink Backend] Ochrana LAN: /ewelink/status, /ewelink/login, /api/ewelink/* (veřejný pouze /ewelink/callback)');
});
