'use strict';

function toFiniteNumber(raw) {
  /* Odmítneme null, undefined, boolean, pole i objekty – nesmí se z nich stát 0 nebo 1 */
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  var trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  var lower = trimmed.toLowerCase();
  if (lower === 'unavailable' || lower === 'nan' || lower === 'null' ||
      lower === 'unknown' || lower === 'none' || lower === '--') {
    return null;
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return null;
  }
  var num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function hasDecimalPoint(raw) {
  if (typeof raw === 'string') {
    return raw.indexOf('.') !== -1;
  }
  if (typeof raw === 'number') {
    return !Number.isInteger(raw);
  }
  return false;
}

function normalizeOnline(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }
  if (typeof item.online === 'boolean') {
    return item.online;
  }
  if (item.online === 1 || item.online === 'true') {
    return true;
  }
  if (item.online === 0 || item.online === 'false') {
    return false;
  }
  return null;
}

function normalizeTemperature(params, customMap) {
  if (!params || typeof params !== 'object') {
    return null;
  }

  var hasExplicitScale = Boolean(customMap && typeof customMap.tempScale === 'number' && customMap.tempScale > 0);

  /* Wi-Fi čidla řady TH posílají currentTemperature přímo ve °C */
  var direct = toFiniteNumber(params.currentTemperature);
  if (direct !== null) {
    var directScaled = hasExplicitScale ? (direct * customMap.tempScale) : direct;
    if (directScaled >= -50 && directScaled <= 100) {
      return Math.round(directScaled * 10) / 10;
    }
    return null;
  }

  var rawSource = params.temperature !== undefined ? params.temperature : params.temp;
  var rawTemp = toFiniteNumber(rawSource);
  if (rawTemp === null) {
    return null;
  }

  /* Dělíme 100 jen při explicitním tempScale nebo když celočíselná hodnota zjevně odpovídá ×100 (např. 2230) */
  var scaled = rawTemp;
  if (hasExplicitScale) {
    scaled = rawTemp * customMap.tempScale;
  } else if (!hasDecimalPoint(rawSource) && Math.abs(rawTemp) > 100) {
    scaled = rawTemp / 100;
  }

  if (scaled < -50 || scaled > 100) {
    return null;
  }
  return Math.round(scaled * 10) / 10;
}

function normalizeHumidity(params, customMap) {
  if (!params || typeof params !== 'object') {
    return null;
  }

  var hasExplicitScale = Boolean(customMap && typeof customMap.humidityScale === 'number' && customMap.humidityScale > 0);

  var direct = toFiniteNumber(params.currentHumidity);
  if (direct !== null) {
    var directScaled = hasExplicitScale ? (direct * customMap.humidityScale) : direct;
    if (directScaled >= 0 && directScaled <= 100) {
      return Math.round(directScaled);
    }
    return null;
  }

  var rawSource = params.humidity !== undefined ? params.humidity : params.hum;
  var rawHum = toFiniteNumber(rawSource);
  if (rawHum === null) {
    return null;
  }

  /* Dělíme 100 jen při explicitním humidityScale nebo když celočíselná hodnota odpovídá ×100 (např. 4600) */
  var scaled = rawHum;
  if (hasExplicitScale) {
    scaled = rawHum * customMap.humidityScale;
  } else if (!hasDecimalPoint(rawSource) && rawHum > 100) {
    scaled = rawHum / 100;
  }

  /* Neplatnou hodnotu mimo 0..100 neomezujeme na 0 nebo 100 – vrátíme null (neznámá) */
  if (scaled < 0 || scaled > 100) {
    return null;
  }
  return Math.round(scaled);
}

function normalizeBattery(params) {
  if (!params || typeof params !== 'object') {
    return null;
  }

  var bat = toFiniteNumber(params.battery);
  if (bat === null) {
    return null;
  }

  /* Hodnotu mimo rozsah 0..100 (např. 255 nebo mV) nezaokrouhlujeme na 100 % – vrátíme null */
  if (bat < 0 || bat > 100) {
    return null;
  }
  return Math.round(bat);
}

function normalizeSingleSwitchValue(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  var val = raw.trim().toLowerCase();
  if (val === 'on' || val === 'off') {
    return val;
  }
  return null;
}

function normalizePowerState(params) {
  if (!params || typeof params !== 'object') {
    return {
      hasSwitch: false,
      powerState: null,
      channels: []
    };
  }

  if (Object.prototype.hasOwnProperty.call(params, 'switch')) {
    var singleState = normalizeSingleSwitchValue(params.switch);
    return {
      hasSwitch: true,
      powerState: singleState,
      channels: [{ outlet: 0, state: singleState }]
    };
  }

  if (Array.isArray(params.switches) && params.switches.length > 0) {
    var channels = [];
    var anyOn = false;
    var allKnownOff = true;
    var knownCount = 0;

    for (var i = 0; i < params.switches.length; i++) {
      var ch = params.switches[i];
      if (!ch || typeof ch !== 'object') {
        continue;
      }
      var chState = normalizeSingleSwitchValue(ch.switch);
      if (chState !== null) {
        knownCount++;
      }
      if (chState === 'on') {
        anyOn = true;
        allKnownOff = false;
      } else if (chState !== 'off') {
        allKnownOff = false;
      }
      channels.push({
        outlet: typeof ch.outlet === 'number' ? ch.outlet : i,
        state: chState
      });
    }

    if (channels.length > 0) {
      var aggregateState = null;
      if (anyOn) {
        aggregateState = 'on';
      } else if (knownCount === channels.length && allKnownOff) {
        aggregateState = 'off';
      }

      return {
        hasSwitch: true,
        powerState: aggregateState,
        channels: channels
      };
    }
  }

  return {
    hasSwitch: false,
    powerState: null,
    channels: []
  };
}

function normalizeTimestamp(itemData, params) {
  var candidates = [
    params && params.trigTime,
    params && params.updateTime,
    itemData && itemData.onlineTime,
    itemData && itemData.offlineTime
  ];

  for (var i = 0; i < candidates.length; i++) {
    var val = candidates[i];
    if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
      continue;
    }

    var parsedDate;
    if (typeof val === 'number' && Number.isFinite(val)) {
      parsedDate = new Date(val < 1e12 ? val * 1000 : val);
    } else if (typeof val === 'string' && /^\d{10,13}$/.test(val.trim())) {
      var numTs = Number(val.trim());
      parsedDate = new Date(numTs < 1e12 ? numTs * 1000 : numTs);
    } else if (typeof val === 'string') {
      parsedDate = new Date(val);
    } else {
      continue;
    }

    if (!isNaN(parsedDate.getTime())) {
      return parsedDate.toISOString();
    }
  }

  return null;
}

function formatTimeHM(isoString) {
  if (!isoString) {
    return null;
  }
  var d = new Date(isoString);
  if (isNaN(d.getTime())) {
    return null;
  }
  var h = d.getHours();
  var m = d.getMinutes();
  return (h < 10 ? '0' + h : '' + h) + ':' + (m < 10 ? '0' + m : '' + m);
}

function normalizeThingList(thingList, devicesMap) {
  var list = Array.isArray(thingList) ? thingList : [];
  var map = devicesMap && typeof devicesMap === 'object' ? devicesMap : {};

  var devices = [];
  var sensors = [];
  var switches = [];

  for (var i = 0; i < list.length; i++) {
    var entry = list[i];
    if (!entry || !entry.itemData || typeof entry.itemData !== 'object') {
      continue;
    }

    /* itemType 1 = vlastní zařízení, 2 = sdílené zařízení; skupiny (3) přeskočíme */
    if (entry.itemType && entry.itemType !== 1 && entry.itemType !== 2) {
      continue;
    }

    var item = entry.itemData;
    var deviceId = typeof item.deviceid === 'string' ? item.deviceid.trim() : '';
    if (!deviceId) {
      continue;
    }

    var params = item.params && typeof item.params === 'object' ? item.params : {};
    var customMap = map[deviceId] && typeof map[deviceId] === 'object' ? map[deviceId] : null;
    var uiid = (item.extra && typeof item.extra.uiid === 'number') ? item.extra.uiid : null;
    var online = normalizeOnline(item);

    var rawTemperatureC = normalizeTemperature(params, customMap);
    var rawHumidityPct = normalizeHumidity(params, customMap);
    var rawBatteryPct = normalizeBattery(params);
    var powerInfo = normalizePowerState(params);
    var updatedIso = normalizeTimestamp(item, params);

    var isOnline = online === true;
    var lastUpdated;
    if (online === false) {
      lastUpdated = 'Offline';
    } else if (online === null) {
      lastUpdated = 'Neznámý stav';
    } else {
      lastUpdated = formatTimeHM(updatedIso);
    }

    var hasEnvironmentData = rawTemperatureC !== null || rawHumidityPct !== null ||
      (customMap && customMap.role === 'sensor');
    var isSwitchDevice = powerInfo.hasSwitch || (customMap && customMap.role === 'switch');

    var displayName = (customMap && typeof customMap.name === 'string' && customMap.name.trim())
      ? customMap.name.trim()
      : (typeof item.name === 'string' && item.name.trim() ? item.name.trim() : deviceId);

    /* Pokud zařízení není prokazatelně online, neoznačujeme staré hodnoty za aktuální ani za vypnutý stav */
    var safeChannels = [];
    for (var c = 0; c < powerInfo.channels.length; c++) {
      safeChannels.push({
        outlet: powerInfo.channels[c].outlet,
        state: isOnline ? powerInfo.channels[c].state : null
      });
    }

    /* Přísný seznam povolených polí – nikdy nekopíruje apikey, devicekey, extra ani surové params */
    var normalized = {
      id: deviceId,
      name: displayName,
      originalName: typeof item.name === 'string' ? item.name : '',
      model: typeof item.productModel === 'string'
        ? item.productModel
        : (item.extra && typeof item.extra.model === 'string' ? item.extra.model : null),
      uiid: uiid,
      shared: entry.itemType === 2,
      online: online,
      temperatureC: isOnline ? rawTemperatureC : null,
      humidityPct: isOnline ? rawHumidityPct : null,
      batteryPct: isOnline ? rawBatteryPct : null,
      hasSwitch: isSwitchDevice,
      powerState: (isSwitchDevice && isOnline) ? powerInfo.powerState : null,
      channels: safeChannels,
      lastUpdated: lastUpdated,
      lastUpdatedIso: updatedIso
    };

    devices.push(normalized);

    if (hasEnvironmentData) {
      sensors.push({
        id: normalized.id,
        name: normalized.name,
        online: normalized.online,
        temperatureC: normalized.temperatureC,
        humidityPct: normalized.humidityPct,
        batteryPct: normalized.batteryPct,
        lastUpdated: normalized.lastUpdated,
        lastUpdatedIso: normalized.lastUpdatedIso,
        isDemo: false
      });
    }

    if (isSwitchDevice) {
      switches.push({
        id: normalized.id,
        name: normalized.name,
        subtitle: (customMap && typeof customMap.subtitle === 'string' && customMap.subtitle.trim())
          ? customMap.subtitle.trim()
          : 'eWeLink · Pouze čtení',
        iconType: (customMap && typeof customMap.iconType === 'string' && customMap.iconType.trim())
          ? customMap.iconType.trim()
          : 'generic-device',
        online: normalized.online,
        powerState: normalized.powerState,
        channels: normalized.channels,
        controlReady: false,
        isDemo: false
      });
    }
  }

  return {
    devices: devices,
    sensors: sensors,
    switches: switches
  };
}

module.exports = {
  normalizeThingList: normalizeThingList,
  normalizeOnline: normalizeOnline,
  normalizeTemperature: normalizeTemperature,
  normalizeHumidity: normalizeHumidity,
  normalizeBattery: normalizeBattery,
  normalizePowerState: normalizePowerState
};
