
/* ==========================================================================
   Domácí panel - Oddělená vrstva pro získávání dat a ovládání zařízení (ES5)
   Používá výhradně XMLHttpRequest (kompatibilní s Android 4.1.2).
   Neobsahuje žádné přístupové údaje ani API klíče – budoucí komunikace s
   eWeLinkem a meteorologickým API probíhá přes zabezpečený backend.
   ========================================================================== */
(function (global) {
  'use strict';

  var DomaciPanel = global.DomaciPanel || {};

  function requestJson(method, url, payload, callback) {
    var xhr = new XMLHttpRequest();
    var config = DomaciPanel.Config || {};
    var timeoutMs = config.requestTimeoutMs || 10000;
    var done = false;
    var timerId = null;

    function finish(err, data) {
      if (done) {
        return;
      }
      done = true;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      callback(err, data);
    }

    try {
      xhr.open(method, url, true);
      xhr.setRequestHeader('Accept', 'application/json');
      if (method === 'POST' || method === 'PUT') {
        xhr.setRequestHeader('Content-Type', 'application/json; charset=UTF-8');
      }
    } catch (openErr) {
      finish(new Error('Nelze otevřít síťový požadavek.'), null);
      return;
    }

    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) {
        return;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          var parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
          finish(null, parsed);
        } catch (parseErr) {
          finish(new Error('Neplatná JSON odpověď ze serveru.'), null);
        }
      } else {
        var serverMsg = '';
        try {
          var errBody = xhr.responseText ? JSON.parse(xhr.responseText) : null;
          if (errBody && (errBody.error || errBody.message)) {
            serverMsg = errBody.error || errBody.message;
          }
        } catch (errParse) {
          serverMsg = '';
        }
        finish(new Error(serverMsg || ('Chyba komunikace se serverem (HTTP ' + xhr.status + ').')), null);
      }
    };

    xhr.onerror = function () {
      finish(new Error('Server je nedostupný.'), null);
    };

    /* Manuální timeout kompatibilní i se starým Android 4.1.2 WebKit */
    timerId = setTimeout(function () {
      try {
        xhr.abort();
      } catch (abortErr) {
        /* ignorovat */
      }
      finish(new Error('Vypršel časový limit požadavku.'), null);
    }, timeoutMs);

    try {
      xhr.send(payload ? JSON.stringify(payload) : null);
    } catch (sendErr) {
      finish(new Error('Odeslání požadavku selhalo.'), null);
    }
  }

  function fetchDashboardData(callback) {
    var config = DomaciPanel.Config;

    if (config && config.demoMode) {
      setTimeout(function () {
        var snapshot = DomaciPanel.DemoData.getDashboardSnapshot();

        // Skutečné údaje klimatizací načteme z Home Assistantu.
        requestJson('GET', '/api/ha/climate', null, function (climateErr, climateData) {
          if (!climateErr && climateData && climateData.units) {
            snapshot.climate = climateData;
          }

          // Skutečné údaje teplotních a vlhkostních čidel načteme z Home Assistantu.
          // Odpojené čidlo zůstane v seznamu s hodnotami null.
          requestJson('GET', '/api/ha/sensors', null, function (sensorsErr, sensorsData) {
            if (!sensorsErr && sensorsData && sensorsData.sensors) {
              // Převod formátu Home Assistant API na formát, který očekává renderSensors().
              snapshot.sensors = sensorsData.sensors.map(function (sensor) {
                return {
                  id: sensor.id,
                  name: sensor.name,
                  online: sensor.online,
                  temperatureC: sensor.temperature,
                  humidityPct: sensor.humidity,
                  batteryPct: sensor.battery,
                  lastUpdated: sensor.lastUpdated || null
                };
              });
            }

            // Skutečné stavy zásuvky a světla načteme z Home Assistantu.
            // Při chybě načtení zůstanou původní bezpečná DEMO zařízení.
            
requestJson('GET', '/api/ha/devices', null, function (devicesErr, devicesData) {
  if (!devicesErr && devicesData && devicesData.devices) {
    snapshot.devices = devicesData.devices;
  }

  // Skutečné počasí pro Bělotín z Open-Meteo.
  requestJson('GET', '/api/weather', null, function (weatherErr, weatherData) {
    if (!weatherErr && weatherData && weatherData.weather) {
      snapshot.weather = weatherData.weather;
      snapshot.weather.isDemo = false;

      // Převod data předpovědi do formátu očekávaného vykreslováním.
      if (snapshot.weather.forecast) {
        snapshot.weather.forecast = snapshot.weather.forecast.map(function (item) {
          item.dateIso = item.dateObj;
          delete item.dateObj;
          return item;
        });
      }
    }

    // Skutečný pokojový termostat z Home Assistantu (včetně evidenčního rozvrhu ze serveru).
    requestJson('GET', '/api/ha/thermostat', null, function (heatingErr, heatingData) {
      if (!heatingErr && heatingData && heatingData.thermostat) {
        var oldHeating = snapshot.heating;
        var hasServerSchedule = !!(
          heatingData.thermostat.schedule &&
          (heatingData.thermostat.schedule.weekdays || heatingData.thermostat.schedule.weekend)
        );

        if (!hasServerSchedule && oldHeating && oldHeating.thermostat && oldHeating.thermostat.schedule) {
          heatingData.thermostat.schedule = oldHeating.thermostat.schedule;
        }

        snapshot.heating = heatingData;
        callback(null, snapshot);
        return;
      }

      // Při výpadku HA zkusíme načíst alespoň samostatně uložený evidenční rozvrh ze serveru.
      requestJson('GET', '/api/ha/thermostat/schedule', null, function (schedErr, schedData) {
        if (!schedErr && schedData && schedData.schedule && snapshot.heating && snapshot.heating.thermostat) {
          snapshot.heating.thermostat.schedule = schedData.schedule;
        }
        callback(null, snapshot);
      });
    });
  });
});

          });
        });
      }, 40);
      return;
    }

    requestJson('GET', config.endpoints.dashboard, null, callback);
  }

  function sendDeviceCommand(device, desiredState, callback) {
    var config = DomaciPanel.Config;
    var deviceName = device && device.name ? device.name : 'zařízení';

    // V DEMO režimu povolíme skutečné ovládání pouze těchto dvou
    // výslovně schválených zařízení připojených přes Home Assistant.
    var allowedHaDeviceIds = [
      'switch.zasuvka_sonoff_10011a7a73',
      'switch.svetla_v_pergole_sonoff_100117519e'
    ];

    var isHaDevice = !!(
      device &&
      device.controlReady === true &&
      allowedHaDeviceIds.indexOf(device.id) !== -1
    );

    if (isHaDevice) {
      if (desiredState !== 'on' && desiredState !== 'off') {
        callback(null, {
          ok: false,
          simulated: false,
          code: 'INVALID_DEVICE_STATE',
          message: 'Neplatný požadovaný stav zařízení.'
        });
        return;
      }

      var haUrl = '/api/ha/devices/' +
        encodeURIComponent(device.id) + '/command';

      requestJson('POST', haUrl, { powerState: desiredState }, function (err, response) {
        if (err) {
          callback(err, null);
          return;
        }

        callback(null, {
          ok: !!(response && (response.ok || response.success)),
          simulated: false,
          message: response && response.message
            ? response.message
            : 'Příkaz byl odeslán do Home Assistantu.'
        });
      });
      return;
    }

    /* DŮLEŽITÉ: V testovacím režimu NESMÍ simulovat úspěšné zapnutí zařízení */
    if ((config && config.demoMode) || (device && device.controlReady === false)) {
      callback(null, {
        ok: false,
        simulated: false,
        code: 'DEMO_MODE_READONLY',
        message: 'DEMO režim: Ovládání zařízení „' + deviceName + '“ zatím není připojeno k zabezpečenému serveru eWeLink. Skutečný stav nebyl změněn.'
      });
      return;
    }

    var url = config.endpoints.deviceCommand.replace('{id}', encodeURIComponent(device.id));
    requestJson('POST', url, { powerState: desiredState }, function (err, response) {
      if (err) {
        callback(err, null);
        return;
      }
      callback(null, response);
    });
  }

  function describeClimateCommand(command) {
    if (!command) {
      return 'změna nastavení';
    }
    if (command.action === 'power') {
      return command.value === 'on' ? 'zapnutí' : 'vypnutí';
    }
    if (command.action === 'targetTemp') {
      return 'nastavení teploty na ' + command.value + ' °C';
    }
    if (command.action === 'mode') {
      var modeLabels = {
        cool: 'režim Chlazení',
        heat: 'režim Topení',
        fan: 'režim Ventilace',
        auto: 'režim Automat'
      };
      return modeLabels[command.value] || ('režim ' + command.value);
    }
    if (command.action === 'fanSpeed') {
      var fanLabels = {
        auto: 'ventilátor Auto',
        low: 'ventilátor Nízká',
        medium: 'ventilátor Střední',
        high: 'ventilátor Vysoká'
      };
      return fanLabels[command.value] || ('ventilátor ' + command.value);
    }
    return 'změna nastavení';
  }

  function describeHeatingCommand(command) {
    if (!command) {
      return 'změna nastavení';
    }
    if (command.action === 'power') {
      return command.value === 'on' ? 'zapnutí termostatu' : 'vypnutí termostatu';
    }
    if (command.action === 'targetTemp') {
      var formatted = typeof command.value === 'number'
        ? command.value.toFixed(1).replace('.', ',')
        : command.value;
      return 'nastavení požadované teploty na ' + formatted + ' °C';
    }
    if (command.action === 'mode') {
      return command.value === 'auto' ? 'přepnutí na automatický režim' : 'přepnutí na ruční režim';
    }
    if (command.action === 'schedule') {
      return 'aktivace časového rozvrhu (' + (command.value === 'weekend' ? 'Víkend' : 'Pracovní dny') + ')';
    }
    return 'změna nastavení';
  }

  function fetchClimateData(callback) {
    var config = DomaciPanel.Config;
    var isDemo = !config || config.demoMode ||
      (config.providers && config.providers.ewpeSmart && config.providers.ewpeSmart.demoMode);

    if (isDemo) {
      setTimeout(function () {
        callback(null, DomaciPanel.DemoData.getClimateDemoData());
      }, 40);
      return;
    }

    requestJson('GET', config.endpoints.ewpeUnits, null, callback);
  }

  function sendClimateCommand(unit, command, callback) {
    var unitName = unit && unit.name ? unit.name : 'klimatizace';

    if (!unit || !unit.id || !command || !command.action) {
      callback(null, {
        ok: false,
        message: 'Chybí údaje pro ovládání klimatizace.'
      });
      return;
    }

    if (unit.controlReady === false) {
      callback(null, {
        ok: false,
        simulated: false,
        code: 'CONTROL_NOT_READY',
        message: 'Ovládání klimatizace „' + unitName + '“ zatím není připravené.'
      });
      return;
    }

    var url = '/api/ha/climate/' +
      encodeURIComponent(unit.id) + '/command';

    requestJson('POST', url, command, function (err, result) {
      if (err) {
        callback(err, result);
        return;
      }

      callback(null, {
        ok: true,
        message: result && result.message
          ? result.message
          : 'Příkaz byl odeslán.'
      });
    });
  }

  
function fetchHeatingData(callback) {
  // Pokojový termostat načítáme skutečně z Home Assistantu,
  // i když zbytek panelu zůstává v DEMO režimu.
  requestJson('GET', '/api/ha/thermostat', null, function (error, data) {
    if (!error && data && data.thermostat) {
      callback(null, data);
      return;
    }

    // Při nedostupnosti HA ponecháme původní DEMO data.
    callback(null, DomaciPanel.DemoData.getHeatingDemoData());
  });
}


  
function sendHeatingCommand(thermostat, command, callback) {
  if (!thermostat ||
      thermostat.id !== 'climate.obyvak_pokojovy_termostat' ||
      thermostat.controlReady !== true) {
    callback(null, {
      ok: false,
      code: 'THERMOSTAT_NOT_READY',
      message: 'Pokojový termostat není dostupný.'
    });
    return;
  }

  requestJson(
    'POST',
    '/api/ha/thermostat/command',
    command,
    callback
  );
}


  function fetchHeatingSchedule(callback) {
    requestJson('GET', '/api/ha/thermostat/schedule', null, callback);
  }

  /* Evidenční uložení vybraného profilu / časových bloků na serveru panelu (bez volání termostatu) */
  function saveHeatingSchedule(payload, callback) {
    if (!payload || typeof payload !== 'object') {
      callback(null, {
        ok: false,
        message: 'Chybí data pro uložení časového rozvrhu.'
      });
      return;
    }

    requestJson(
      'POST',
      '/api/ha/thermostat/schedule',
      payload,
      callback
    );
  }

  /* ========================================================================
     HUDBA – Spotify a mediální přehrávače přes Home Assistant backend
     ======================================================================== */
  function fetchMusicData(callback) {
    requestJson('GET', '/api/ha/music', null, function (err, data) {
      if (!err && data && data.haConnected === true && data.targets) {
        callback(null, data);
        return;
      }
      var fallback = (DomaciPanel.DemoData && DomaciPanel.DemoData.getMusicFallbackData)
        ? DomaciPanel.DemoData.getMusicFallbackData()
        : { isDemo: false, haConnected: false, spotify: null, targets: [], allPlayers: [] };
      fallback.isDemo = false;
      fallback.haConnected = false;
      fallback.loadError = (data && data.error)
        ? data.error
        : (err ? err.message : 'Home Assistant není připojen.');
      callback(null, fallback);
    });
  }

  function sendMusicCommand(entityId, action, value, callback) {
    if (!entityId || !action) {
      callback(null, {
        ok: false,
        message: 'Není vybrán žádný připojený přehrávač z Home Assistantu.'
      });
      return;
    }

    var body = {
      entityId: entityId,
      action: action
    };
    if (value !== undefined) {
      body.value = value;
    }

    requestJson('POST', '/api/ha/music/command', body, function (err, result) {
      if (err) {
        callback(err, null);
        return;
      }
      callback(null, {
        ok: !!(result && (result.ok || result.success)),
        message: (result && (result.message || result.error)) || 'Příkaz byl odeslán.'
      });
    });
  }

  /* ========================================================================
     SPOTIFY WEB API + OAUTH (přímé ovládání ze stránky Hudba)
     ======================================================================== */
  function fetchSpotifyStatus(callback) {
    requestJson('GET', '/api/spotify/status', null, function (err, data) {
      if (!err && data) {
        callback(null, data);
        return;
      }
      callback(null, {
        configured: false,
        authenticated: false,
        redirectUri: '',
        user: null,
        loadError: err ? err.message : 'Backend Spotify není dostupný.'
      });
    });
  }

  function fetchSpotifyAuthUrl(callback) {
    requestJson('GET', '/api/spotify/auth-url', null, function (err, data) {
      if (err) {
        callback(err, null);
        return;
      }
      if (!data || !data.ok || !data.url) {
        callback(new Error((data && data.error) || 'Nepodařilo se získat přihlašovací adresu Spotify.'), null);
        return;
      }
      callback(null, data);
    });
  }

  function logoutSpotify(callback) {
    requestJson('POST', '/api/spotify/logout', {}, function (err, data) {
      if (err) {
        callback(err, null);
        return;
      }
      callback(null, data || { ok: true, message: 'Účet Spotify byl odpojen.' });
    });
  }

  function fetchSpotifyPlayer(callback) {
    requestJson('GET', '/api/spotify/player', null, function (err, data) {
      if (!err && data) {
        callback(null, data);
        return;
      }
      callback(err || new Error('Nepodařilo se načíst stav Spotify.'), null);
    });
  }

  function fetchSpotifyPlaylists(callback) {
    requestJson('GET', '/api/spotify/playlists', null, function (err, data) {
      if (!err && data && data.ok) {
        callback(null, data);
        return;
      }
      callback(err || new Error((data && data.error) || 'Nepodařilo se načíst knihovnu Spotify.'), null);
    });
  }

  function searchSpotify(query, callback) {
    var url = '/api/spotify/search?q=' + encodeURIComponent(String(query || ''));
    requestJson('GET', url, null, function (err, data) {
      if (!err && data && data.ok) {
        callback(null, data);
        return;
      }
      callback(err || new Error((data && data.error) || 'Vyhledávání ve Spotify se nezdařilo.'), null);
    });
  }

  function sendSpotifyCommand(payload, callback) {
    requestJson('POST', '/api/spotify/command', payload || {}, function (err, result) {
      if (err) {
        callback(err, null);
        return;
      }
      callback(null, {
        ok: !!(result && result.ok),
        code: (result && result.code) || '',
        message: (result && (result.message || result.error)) || 'Příkaz Spotify byl proveden.'
      });
    });
  }

  /* ========================================================================
     GOOGLE KALENDÁŘ (jen pro čtení) + ČESKÁ TTS UPOZORNĚNÍ
     ======================================================================== */
  function fetchCalendarData(year, month, callback) {
    var now = new Date();
    var y = typeof year === 'number' ? year : now.getFullYear();
    var m = typeof month === 'number' ? month : (now.getMonth() + 1);
    var url = '/api/ha/calendar?year=' + encodeURIComponent(String(y)) +
      '&month=' + encodeURIComponent(String(m));

    requestJson('GET', url, null, function (err, data) {
      if (!err && data && data.events) {
        callback(null, data);
        return;
      }
      var fallback = (DomaciPanel.DemoData && DomaciPanel.DemoData.getCalendarFallbackData)
        ? DomaciPanel.DemoData.getCalendarFallbackData(y, m)
        : { isDemo: true, haConnected: false, year: y, month: m, calendars: [], events: [], todayEvents: [], upcomingEvents: [] };
      fallback.loadError = err ? err.message : 'Home Assistant není dostupný.';
      callback(null, fallback);
    });
  }

  function fetchCalendarTtsStatus(callback) {
    requestJson('GET', '/api/ha/calendar/tts/status', null, function (err, data) {
      if (!err && data) {
        callback(null, data);
        return;
      }
      callback(null, {
        ok: false,
        enabled: false,
        ready: false,
        leadMinutes: 15,
        language: 'cs',
        playerEntity: null,
        ttsService: null,
        loadError: err ? err.message : 'Server není dostupný.'
      });
    });
  }

  function sendCalendarTtsTest(callback) {
    requestJson('POST', '/api/ha/calendar/tts/test', {}, function (err, result) {
      if (err) {
        callback(err, null);
        return;
      }
      callback(null, {
        ok: !!(result && result.ok),
        message: (result && (result.message || result.error)) || 'Testovací hlášení bylo odesláno.'
      });
    });
  }

  /* Připravené metody pro budoucí rozšíření (historie a spotřeba energie) */
  function fetchHistory(sensorId, rangeKey, callback) {
    var config = DomaciPanel.Config;
    if (config && config.demoMode) {
      callback(null, { isDemo: true, items: [] });
      return;
    }
    var url = config.endpoints.history +
      '?sensorId=' + encodeURIComponent(sensorId) +
      '&range=' + encodeURIComponent(rangeKey || '24h');
    requestJson('GET', url, null, callback);
  }

  function fetchEnergyOverview(callback) {
    var config = DomaciPanel.Config;
    if (config && config.demoMode) {
      callback(null, { isDemo: true, currentWatts: null, dailyKwh: null });
      return;
    }
    requestJson('GET', config.endpoints.energy, null, callback);
  }

  DomaciPanel.API = {
    requestJson: requestJson,
    fetchDashboardData: fetchDashboardData,
    sendDeviceCommand: sendDeviceCommand,
    fetchClimateData: fetchClimateData,
    sendClimateCommand: sendClimateCommand,
    fetchHeatingData: fetchHeatingData,
    sendHeatingCommand: sendHeatingCommand,
    fetchHeatingSchedule: fetchHeatingSchedule,
    saveHeatingSchedule: saveHeatingSchedule,
    fetchMusicData: fetchMusicData,
    sendMusicCommand: sendMusicCommand,
    fetchSpotifyStatus: fetchSpotifyStatus,
    fetchSpotifyAuthUrl: fetchSpotifyAuthUrl,
    logoutSpotify: logoutSpotify,
    fetchSpotifyPlayer: fetchSpotifyPlayer,
    fetchSpotifyPlaylists: fetchSpotifyPlaylists,
    searchSpotify: searchSpotify,
    sendSpotifyCommand: sendSpotifyCommand,
    fetchCalendarData: fetchCalendarData,
    fetchCalendarTtsStatus: fetchCalendarTtsStatus,
    sendCalendarTtsTest: sendCalendarTtsTest,
    fetchHistory: fetchHistory,
    fetchEnergyOverview: fetchEnergyOverview,

    /* Přehledné oddělení datové vrstvy podle budoucích integrací */
    ewelink: {
      sendDeviceCommand: sendDeviceCommand
    },
    ewpeSmart: {
      fetchUnits: fetchClimateData,
      sendCommand: sendClimateCommand
    },
    smartLife: {
      fetchThermostat: fetchHeatingData,
      sendCommand: sendHeatingCommand,
      fetchSchedule: fetchHeatingSchedule,
      saveSchedule: saveHeatingSchedule
    },
    music: {
      fetchState: fetchMusicData,
      sendCommand: sendMusicCommand
    },
    spotify: {
      fetchStatus: fetchSpotifyStatus,
      fetchAuthUrl: fetchSpotifyAuthUrl,
      logout: logoutSpotify,
      fetchPlayer: fetchSpotifyPlayer,
      fetchPlaylists: fetchSpotifyPlaylists,
      search: searchSpotify,
      sendCommand: sendSpotifyCommand
    },
    calendar: {
      fetchMonth: fetchCalendarData,
      fetchTtsStatus: fetchCalendarTtsStatus,
      sendTtsTest: sendCalendarTtsTest
    }
  };

  global.DomaciPanel = DomaciPanel;
}(window));

