/* ==========================================================================
   Domácí panel - Vykreslovací vrstva UI (ES5, Android 4.1.2 kompatibilní)
   Obsahuje formátování českého data/čísel, render sekcí a rozhraní pro
   budoucí rozšiřující moduly (upozornění, historie, spotřeba energie).
   ========================================================================== */
(function (global) {
  'use strict';

  var DomaciPanel = global.DomaciPanel || {};

  var DAYS_FULL_CS = [
    'Neděle',
    'Pondělí',
    'Úterý',
    'Středa',
    'Čtvrtek',
    'Pátek',
    'Sobota'
  ];

  var DAYS_SHORT_CS = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];

  var MONTHS_GENITIVE_CS = [
    'ledna',
    'února',
    'března',
    'dubna',
    'května',
    'června',
    'července',
    'srpna',
    'září',
    'října',
    'listopadu',
    'prosince'
  ];

  var MONTHS_NOMINATIVE_CS = [
    'Leden',
    'Únor',
    'Březen',
    'Duben',
    'Květen',
    'Červen',
    'Červenec',
    'Srpen',
    'Září',
    'Říjen',
    'Listopad',
    'Prosinec'
  ];

  var WEEKDAYS_MONDAY_CS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];

  var registeredExtensions = [];
  var noticeTimers = {};

  var CLIMATE_MODES = [
    { key: 'cool', label: 'Chlazení' },
    { key: 'heat', label: 'Topení' },
    { key: 'fan', label: 'Ventilace' },
    { key: 'auto', label: 'Auto' }
  ];

  var CLIMATE_FANS = [
    { key: 'auto', label: 'Auto' },
    { key: 'low', label: 'Nízká' },
    { key: 'medium', label: 'Střední' },
    { key: 'high', label: 'Vysoká' }
  ];

  function padTwo(num) {
    return num < 10 ? '0' + num : '' + num;
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatCzechDecimal(num, decimals) {
    if (typeof num !== 'number' || isNaN(num)) {
      return '--';
    }
    var places = typeof decimals === 'number' ? decimals : 1;
    return num.toFixed(places).replace('.', ',');
  }

  function formatCzechDate(date) {
    var dayName = DAYS_FULL_CS[date.getDay()];
    var dayNum = date.getDate();
    var monthName = MONTHS_GENITIVE_CS[date.getMonth()];
    var year = date.getFullYear();
    return dayName + ', ' + dayNum + '. ' + monthName + ' ' + year;
  }

  function evaluateSensorAlert(sensor) {
    var config = DomaciPanel.Config;
    if (!config || !config.extensions || !config.extensions.alertsEnabled) {
      return null;
    }
    if (!sensor || !sensor.online) {
      return null;
    }
    var t = config.thresholds;
    if (typeof sensor.temperatureC === 'number') {
      if (sensor.temperatureC < t.minTempC) {
        return 'Nízká teplota (< ' + formatCzechDecimal(t.minTempC, 1) + ' °C)';
      }
      if (sensor.temperatureC > t.maxTempC) {
        return 'Vysoká teplota (> ' + formatCzechDecimal(t.maxTempC, 1) + ' °C)';
      }
    }
    if (typeof sensor.humidityPct === 'number') {
      if (sensor.humidityPct < t.minHumidityPct) {
        return 'Nízká vlhkost (< ' + t.minHumidityPct + ' %)';
      }
      if (sensor.humidityPct > t.maxHumidityPct) {
        return 'Vysoká vlhkost (> ' + t.maxHumidityPct + ' %)';
      }
    }
    return null;
  }

  function formatCameraTimestamp(date) {
    return padTwo(date.getDate()) + '.' +
      padTwo(date.getMonth() + 1) + '.' +
      date.getFullYear() + '  ' +
      padTwo(date.getHours()) + ':' +
      padTwo(date.getMinutes()) + ':' +
      padTwo(date.getSeconds());
  }

  function updateCameraTimestamps(now) {
    var stamp = formatCameraTimestamp(now);
    var roots = [
      document.getElementById('heating-container'),
      document.getElementById('camera-modal-container')
    ];
    var r;
    var i;
    for (r = 0; r < roots.length; r++) {
      var root = roots[r];
      if (!root || !root.getElementsByTagName) {
        continue;
      }
      var spans = root.getElementsByTagName('span');
      for (i = 0; i < spans.length; i++) {
        if (spans[i].getAttribute('data-camera-ts') === 'live') {
          spans[i].innerHTML = stamp;
        }
      }
    }
  }

  function renderClock(now) {
    var hmEl = document.getElementById('clock-hm');
    var secEl = document.getElementById('clock-sec');
    var dateEl = document.getElementById('date-text');
    var navClockEl = document.getElementById('nav-clock-hm');
    var hmText = padTwo(now.getHours()) + ':' + padTwo(now.getMinutes());

    if (hmEl) {
      hmEl.innerHTML = hmText;
    }
    if (secEl) {
      secEl.innerHTML = ':' + padTwo(now.getSeconds());
    }
    if (dateEl) {
      dateEl.innerHTML = escapeHtml(formatCzechDate(now));
    }
    if (navClockEl) {
      navClockEl.innerHTML = hmText;
    }

    updateCameraTimestamps(now);
  }

  function renderHeaderMeta(snapshot) {
    var demoEl = document.getElementById('demo-badge');
    var navDemoEl = document.getElementById('nav-demo-label');
    var syncEl = document.getElementById('last-sync-text');

    if (demoEl) {
      if (snapshot.isDemo) {
        demoEl.className = 'demo-label';
        demoEl.innerHTML = 'DEMO &ndash; Ukázková data';
      } else {
        demoEl.className = 'live-label';
        demoEl.innerHTML = 'Živá data';
      }
    }

    if (navDemoEl) {
      if (snapshot.isDemo) {
        navDemoEl.className = 'demo-label';
        navDemoEl.innerHTML = 'DEMO';
      } else {
        navDemoEl.className = 'live-label';
        navDemoEl.innerHTML = 'ONLINE';
      }
    }

    if (syncEl) {
      syncEl.innerHTML = 'Aktualizováno ' + escapeHtml(snapshot.fetchedAt || '--:--');
    }
  }

  function renderCurrentWeather(weather, isDemo) {
    var container = document.getElementById('current-weather-container');
    if (!container) {
      return;
    }

    if (!weather) {
      container.innerHTML = '<div class="loading-placeholder">Počasí není dostupné.</div>';
      return;
    }

    var iconHtml = DomaciPanel.Icons.getWeatherIcon(weather.conditionCode, 58);
    var tempText = formatCzechDecimal(weather.temperatureC, 1);
    var feelsText = formatCzechDecimal(weather.feelsLikeC, 1);
    var windText = escapeHtml(weather.windSpeedKmh) + ' km/h ' + escapeHtml(weather.windDirection || '');
    var rainText = escapeHtml(weather.rainProbabilityPct) + ' %';
    var demoSuffix = isDemo ? ' &middot; DEMO' : '';

    var html = '' +
      '<div class="weather-top-table">' +
        '<div class="table-cell weather-icon-cell">' + iconHtml + '</div>' +
        '<div class="table-cell weather-main-cell">' +
          '<div class="weather-temp-line">' +
            '<span class="weather-temp-value">' + tempText + '</span>' +
            '<span class="weather-temp-unit">&deg;C</span>' +
          '</div>' +
          '<div class="weather-desc-line">' +
            escapeHtml(weather.conditionText) +
            ' <span class="weather-feels">&middot; Pocitově ' + feelsText + ' &deg;C' + demoSuffix + '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="weather-metrics-bar">' +
        'Vítr: <span class="weather-metric-val">' + windText + '</span>' +
        '<span class="meta-sep">&middot;</span>' +
        'Pravděpodobnost srážek: <span class="weather-metric-val">' + rainText + '</span>' +
      '</div>';

    container.innerHTML = html;
  }

  function renderSensors(sensors, isDemo) {
    var container = document.getElementById('sensors-container');
    var summaryEl = document.getElementById('sensors-summary');
    if (!container) {
      return;
    }

    if (!sensors || sensors.length === 0) {
      container.innerHTML = '<div class="card sensor-card"><div class="loading-placeholder">Žádná čidla nejsou nakonfigurována.</div></div>';
      if (summaryEl) {
        summaryEl.innerHTML = '0 čidel';
      }
      return;
    }

    var onlineCount = 0;
    var offlineCount = 0;
    var i;
    for (i = 0; i < sensors.length; i++) {
      if (sensors[i].online) {
        onlineCount += 1;
      } else {
        offlineCount += 1;
      }
    }

    if (summaryEl) {
      summaryEl.innerHTML = onlineCount + ' online &middot; ' + offlineCount + ' offline' + (isDemo ? ' &middot; DEMO' : '');
    }

    var perRow = (DomaciPanel.Config && DomaciPanel.Config.sensorsPerRow) || 3;
    var html = '';
    var rowStart;

    for (rowStart = 0; rowStart < sensors.length; rowStart += perRow) {
      var isLastRow = (rowStart + perRow) >= sensors.length;
      html += '<div class="sensors-row' + (isLastRow ? ' sensors-row-last' : '') + '">';

      for (var col = 0; col < perRow; col++) {
        var idx = rowStart + col;
        var isLastCol = col === (perRow - 1);
        html += '<div class="sensor-col' + (isLastCol ? ' sensor-col-last' : '') + '">';

        if (idx < sensors.length) {
          var s = sensors[idx];
          var isOnline = !!s.online;
          var alertText = evaluateSensorAlert(s);
          var cardClass = 'sensor-card' + (!isOnline ? ' sensor-card-offline' : '') + (alertText ? ' sensor-card-alert' : '');
          var statusClass = isOnline ? 'status-text-online' : 'status-text-offline';
          var dotClass = isOnline ? 'status-dot-online' : 'status-dot-offline';
          var statusLabel = isOnline ? 'Online' : 'Offline';

          var tempStr = isOnline ? formatCzechDecimal(s.temperatureC, 1) : '--,-';
          var humStr = isOnline && typeof s.humidityPct === 'number' ? (s.humidityPct + ' %') : '-- %';
          var batteryHasVal = isOnline && typeof s.batteryPct === 'number';
          var batteryText = batteryHasVal ? ('Baterie ' + s.batteryPct + ' %') : 'Baterie --';
          var batteryLowClass = (batteryHasVal && s.batteryPct <= 20) ? ' battery-low' : '';
          var batterySvg = DomaciPanel.Icons.getBatteryIcon(batteryHasVal ? s.batteryPct : null);
          var updatedText = s.lastUpdated ? escapeHtml(s.lastUpdated) : 'Nedostupné';

          html += '' +
            '<div class="' + cardClass + '">' +
              '<div class="sensor-top-table">' +
                '<div class="table-cell sensor-name-cell">' +
                  '<span class="sensor-name">' + escapeHtml(s.name) + '</span>' +
                '</div>' +
                '<div class="table-cell sensor-status-cell">' +
                  '<span class="' + statusClass + '">' +
                    '<span class="status-dot ' + dotClass + '"></span>' + statusLabel +
                  '</span>' +
                '</div>' +
              '</div>' +

              '<div class="sensor-metrics-table">' +
                '<div class="table-cell sensor-temp-cell">' +
                  '<span class="sensor-temp-val' + (!isOnline ? ' sensor-val-muted' : '') + '">' + tempStr + '</span>' +
                  '<span class="sensor-temp-unit">&deg;C</span>' +
                '</div>' +
                '<div class="table-cell sensor-hum-cell">' +
                  '<span class="sensor-hum-label">Vlhkost</span>' +
                  '<span class="sensor-hum-val' + (!isOnline ? ' sensor-val-muted' : '') + '">' + humStr + '</span>' +
                '</div>' +
              '</div>' +

              '<div class="sensor-footer-table">' +
                '<div class="table-cell sensor-battery-cell' + batteryLowClass + '">' +
                  '<span class="battery-icon-wrap">' + batterySvg + '</span>' +
                  '<span>' + batteryText + '</span>' +
                '</div>' +
                '<div class="table-cell sensor-updated-cell">' +
                  (isOnline ? ('Aktualizace ' + updatedText) : updatedText) +
                '</div>' +
              '</div>' +
              (alertText ? '<div class="sensor-alert-line">' + escapeHtml(alertText) + '</div>' : '') +
            '</div>';
        }

        html += '</div>';
      }

      html += '</div>';
    }

    container.innerHTML = html;
  }

  function renderForecast(weather, isDemo) {
    var container = document.getElementById('forecast-container');
    var metaEl = document.getElementById('forecast-wind-rain');
    if (!container) {
      return;
    }

    if (!weather || !weather.forecast || weather.forecast.length === 0) {
      container.innerHTML = '<div class="loading-placeholder">Předpověď počasí není k dispozici.</div>';
      return;
    }

    if (metaEl) {
      metaEl.innerHTML = 'Vítr ' + escapeHtml(weather.windSpeedKmh) + ' km/h ' +
        escapeHtml(weather.windDirection || '') + ' &middot; Srážky ' +
        escapeHtml(weather.rainProbabilityPct) + ' %' + (isDemo ? ' &middot; DEMO' : '');
    }

    var days = weather.forecast;
    var html = '<div class="forecast-grid">';
    var i;

    for (i = 0; i < days.length; i++) {
      var item = days[i];
      var isLast = i === (days.length - 1);
      var dateObj = item.dateObj instanceof Date ? item.dateObj : new Date(item.dateIso);
      var dayLabel = i === 0 ? 'Zítra' : DAYS_SHORT_CS[dateObj.getDay()];
      var dateLabel = dateObj.getDate() + '. ' + (dateObj.getMonth() + 1) + '.';
      var iconHtml = DomaciPanel.Icons.getWeatherIcon(item.conditionCode, 32);

      html += '' +
        '<div class="forecast-day-cell' + (isLast ? ' forecast-day-cell-last' : '') + '">' +
          '<div class="forecast-day-name">' + escapeHtml(dayLabel) + '</div>' +
          '<div class="forecast-day-date">' + escapeHtml(dateLabel) + '</div>' +
          '<div class="forecast-icon-wrap">' + iconHtml + '</div>' +
          '<div class="forecast-cond">' + escapeHtml(item.conditionText) + '</div>' +
          '<div class="forecast-temps">' +
            escapeHtml(item.tempMaxC) + '&deg; ' +
            '<span class="forecast-temp-min">/ ' + escapeHtml(item.tempMinC) + '&deg;</span>' +
          '</div>' +
          '<div class="forecast-extra">' +
            '<div class="forecast-rain">Srážky ' + escapeHtml(item.rainProbabilityPct) + ' %</div>' +
            '<div>' + escapeHtml(item.windSpeedKmh) + ' km/h ' + escapeHtml(item.windDirection || '') + '</div>' +
          '</div>' +
        '</div>';
    }

    html += '</div>';
    container.innerHTML = html;
  }

  function renderDevices(devices, isDemo) {
    var container = document.getElementById('devices-container');
    var metaEl = document.getElementById('devices-meta');
    if (!container) {
      return;
    }

    if (metaEl) {
      metaEl.innerHTML = isDemo ? 'DEMO &middot; Pouze grafický náhled' : (devices.length + ' zařízení');
    }

    if (!devices || devices.length === 0) {
      container.innerHTML = '<div class="loading-placeholder">Žádná zařízení k ovládání.</div>';
      return;
    }

    var html = '';
    var i;
    for (i = 0; i < devices.length; i++) {
      var dev = devices[i];
      var isLast = i === (devices.length - 1);
      var isOn = dev.powerState === 'on';
      var isOnline = dev.online !== false;

      var stateText = !isOnline ? 'Offline' : (isOn ? 'Zapnuto' : 'Vypnuto');
      var stateClass = !isOnline ? 'device-state-offline' : (isOn ? 'device-state-on' : 'device-state-off');
      var btnLabel = isOn ? 'Vypnout' : 'Zapnout';
      var nextState = isOn ? 'off' : 'on';
      var btnClass = 'btn-device-toggle' + (isOn ? ' btn-device-on' : '') + (isDemo || dev.controlReady === false ? ' btn-device-demo' : '');
      var iconHtml = DomaciPanel.Icons.getDeviceIcon(dev.iconType, isOn);

      html += '' +
        '<div class="device-row' + (isLast ? ' device-row-last' : '') + '">' +
          '<div class="table-cell device-icon-cell">' + iconHtml + '</div>' +
          '<div class="table-cell device-info-cell">' +
            '<div class="device-name">' + escapeHtml(dev.name) + '</div>' +
            '<div class="device-state-line">' +
              'Stav: <span class="' + stateClass + '">' + stateText + '</span>' +
              (dev.subtitle ? ' <span class="meta-sep">&middot;</span> ' + escapeHtml(dev.subtitle) : '') +
            '</div>' +
          '</div>' +
          '<div class="table-cell device-action-cell">' +
            '<button type="button" class="' + btnClass + '" data-device-id="' + escapeHtml(dev.id) + '" data-target-state="' + nextState + '">' +
              btnLabel +
            '</button>' +
          '</div>' +
        '</div>';
    }

    container.innerHTML = html;
  }

  function showNoticeInElement(elementId, message, isError) {
    var noticeEl = document.getElementById(elementId);
    if (!noticeEl) {
      return;
    }

    if (noticeTimers[elementId]) {
      clearTimeout(noticeTimers[elementId]);
      noticeTimers[elementId] = null;
    }

    noticeEl.className = 'device-notice' + (isError ? ' device-notice-error' : '');
    noticeEl.innerHTML = escapeHtml(message);

    noticeTimers[elementId] = setTimeout(function () {
      noticeEl.className = 'device-notice is-hidden';
      noticeEl.innerHTML = '';
      noticeTimers[elementId] = null;
    }, 7000);
  }

  function showDeviceNotice(message, isError) {
    showNoticeInElement('device-notice', message, isError);
  }

  function showClimateNotice(message, isError) {
    showNoticeInElement('climate-notice', message, isError);
  }

  function showHeatingNotice(message, isError) {
    showNoticeInElement('heating-notice', message, isError);
  }

  function showMusicNotice(message, isError) {
    showNoticeInElement('music-notice', message, isError);
  }

  function showCalendarNotice(message, isError) {
    showNoticeInElement('calendar-notice', message, isError);
  }

  function setRefreshBusy(isBusy) {
    var ids = [
      'btn-refresh',
      'btn-refresh-climate',
      'btn-refresh-heating',
      'btn-refresh-music',
      'btn-refresh-calendar'
    ];
    var i;
    for (i = 0; i < ids.length; i++) {
      var btn = document.getElementById(ids[i]);
      if (btn) {
        btn.disabled = !!isBusy;
        btn.className = 'btn-refresh' + (isBusy ? ' btn-refresh-busy' : '');
        btn.innerHTML = isBusy ? 'Obnovuji...' : 'Obnovit';
      }
    }
  }

  function setActivePage(pageKey) {
    var pages = ['overview', 'climate', 'heating', 'music', 'calendar'];
    var i;
    for (i = 0; i < pages.length; i++) {
      var key = pages[i];
      var el = document.getElementById('page-' + key);
      if (el) {
        el.className = 'page-view' + (key === pageKey ? '' : ' is-hidden');
      }
    }

    var tabsRoot = document.getElementById('nav-tabs');
    if (tabsRoot) {
      var buttons = tabsRoot.getElementsByTagName('button');
      for (i = 0; i < buttons.length; i++) {
        var btn = buttons[i];
        var btnPage = btn.getAttribute('data-page');
        var isActive = btnPage === pageKey;
        btn.className = 'nav-tab' + (isActive ? ' nav-tab-active' : '');
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      }
    }
  }

  /* ========================================================================
     STRÁNKA KLIMATIZACE – EWPE Smart
     ======================================================================== */
  function renderClimate(climateData) {
    var container = document.getElementById('climate-container');
    var summaryEl = document.getElementById('climate-summary');
    if (!container) {
      return;
    }

    if (!climateData || !climateData.units || climateData.units.length === 0) {
      container.innerHTML = '<div class="card climate-card"><div class="loading-placeholder">Žádné klimatizační jednotky nejsou nakonfigurovány.</div></div>';
      return;
    }

    var units = climateData.units;
    var isDemo = !!climateData.isDemo;
    var onlineCount = 0;
    var i;
    for (i = 0; i < units.length; i++) {
      if (units[i].online) {
        onlineCount += 1;
      }
    }

    if (summaryEl) {
      summaryEl.innerHTML = units.length + ' jednotky (' + onlineCount + ' online)' +
        (isDemo ? ' &middot; DEMO – Pouze grafický náhled' : '');
    }

    var perRow = (DomaciPanel.Config && DomaciPanel.Config.climatePerRow) || 3;
    var html = '';
    var rowStart;

    for (rowStart = 0; rowStart < units.length; rowStart += perRow) {
      var isLastRow = (rowStart + perRow) >= units.length;
      html += '<div class="climate-row' + (isLastRow ? ' climate-row-last' : '') + '">';

      for (var col = 0; col < perRow; col++) {
        var idx = rowStart + col;
        var isLastCol = col === (perRow - 1);
        html += '<div class="climate-col' + (isLastCol ? ' climate-col-last' : '') + '">';

        if (idx < units.length) {
          html += buildClimateCardHtml(units[idx], isDemo);
        }

        html += '</div>';
      }

      html += '</div>';
    }

    container.innerHTML = html;
  }

  function buildClimateCardHtml(unit, isDemo) {
    var isOnline = unit.online !== false;
    var isOn = unit.powerState === 'on';
    var hasCurrentTemp = typeof unit.currentTempC === 'number' && !isNaN(unit.currentTempC);
    var cardClass = 'card climate-card' + (!isOnline ? ' climate-card-offline' : '');
    var statusText = !isOnline ? 'Offline' : (isOn ? 'Zapnuto' : 'Vypnuto');
    var statusClass = !isOnline ? 'status-text-offline' : (isOn ? 'status-text-online' : 'device-state-off');
    var dotClass = !isOnline ? 'status-dot-offline' : (isOn ? 'status-dot-online' : 'status-dot-standby');
    var powerBtnLabel = isOn ? 'Vypnout' : 'Zapnout';
    var powerNext = isOn ? 'off' : 'on';
    var powerBtnClass = 'btn-climate-power' + (isOn ? ' btn-device-on' : '') + (isDemo || unit.controlReady === false ? ' btn-device-demo' : '');
    var unitDemoMark = (isDemo || unit.isDemo) ? 'EWPE Smart &middot; DEMO' : 'EWPE Smart';

    var currentTempHtml = hasCurrentTemp
      ? ('Aktuální teplota: <span class="climate-current-val">' + formatCzechDecimal(unit.currentTempC, 1) + ' &deg;C</span>')
      : ('Aktuální teplota: <span class="climate-current-na">Čidlo neposkytuje</span>');

    /* Tlačítka režimů (2x2 mřížka přes tabulku) */
    var modesHtml = '<div class="seg-grid">';
    var m;
    for (m = 0; m < CLIMATE_MODES.length; m += 2) {
      modesHtml += '<div class="seg-row">';
      for (var mc = 0; mc < 2; mc++) {
        var modeItem = CLIMATE_MODES[m + mc];
        var isModeActive = unit.mode === modeItem.key;
        var modeCellClass = 'seg-cell' + (mc === 1 ? ' seg-cell-last' : '');
        var modeBtnClass = 'seg-btn' + (isModeActive ? ' seg-btn-active' : '');
        modesHtml += '' +
          '<div class="' + modeCellClass + '">' +
            '<button type="button" class="' + modeBtnClass + '" data-climate-id="' + escapeHtml(unit.id) + '" data-climate-action="mode" data-climate-value="' + modeItem.key + '">' +
              escapeHtml(modeItem.label) +
            '</button>' +
          '</div>';
      }
      modesHtml += '</div>';
    }
    modesHtml += '</div>';

    /* Tlačítka rychlosti ventilátoru (4 tlačítka v řadě) */
    var fanHtml = '<div class="seg-grid"><div class="seg-row">';
    var f;
    for (f = 0; f < CLIMATE_FANS.length; f++) {
      var fanItem = CLIMATE_FANS[f];
      var isFanActive = unit.fanSpeed === fanItem.key;
      var fanCellClass = 'seg-cell' + (f === CLIMATE_FANS.length - 1 ? ' seg-cell-last' : '');
      var fanBtnClass = 'seg-btn seg-btn-compact' + (isFanActive ? ' seg-btn-active' : '');
      fanHtml += '' +
        '<div class="' + fanCellClass + '">' +
          '<button type="button" class="' + fanBtnClass + '" data-climate-id="' + escapeHtml(unit.id) + '" data-climate-action="fanSpeed" data-climate-value="' + fanItem.key + '">' +
            escapeHtml(fanItem.label) +
          '</button>' +
        '</div>';
    }
    fanHtml += '</div></div>';

    return '' +
      '<div class="' + cardClass + '">' +
        '<div class="climate-header-table">' +
          '<div class="table-cell climate-icon-cell">' + DomaciPanel.Icons.getClimateIcon(isOn) + '</div>' +
          '<div class="table-cell climate-title-cell">' +
            '<div class="climate-name">' + escapeHtml(unit.name) + '</div>' +
            '<div class="climate-sub">' + unitDemoMark + '</div>' +
          '</div>' +
          '<div class="table-cell climate-status-cell">' +
            '<span class="' + statusClass + '">' +
              '<span class="status-dot ' + dotClass + '"></span>' + statusText +
            '</span>' +
          '</div>' +
        '</div>' +

        '<div class="climate-current-line">' + currentTempHtml + '</div>' +

        '<div class="climate-temp-control">' +
          '<div class="temp-stepper-table">' +
            '<div class="table-cell stepper-btn-cell">' +
              '<button type="button" class="btn-stepper" data-climate-id="' + escapeHtml(unit.id) + '" data-climate-action="tempDown" aria-label="Snížit teplotu">&minus;</button>' +
            '</div>' +
            '<div class="table-cell stepper-val-cell">' +
              '<div class="stepper-label">Požadovaná</div>' +
              '<div class="stepper-value">' + escapeHtml(unit.targetTempC) + '<span class="stepper-unit">&deg;C</span></div>' +
            '</div>' +
            '<div class="table-cell stepper-btn-cell stepper-btn-right">' +
              '<button type="button" class="btn-stepper" data-climate-id="' + escapeHtml(unit.id) + '" data-climate-action="tempUp" aria-label="Zvýšit teplotu">+</button>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="climate-block">' +
          '<div class="control-label">Režim provozu</div>' +
          modesHtml +
        '</div>' +

        '<div class="climate-block">' +
          '<div class="control-label">Rychlost ventilátoru</div>' +
          fanHtml +
        '</div>' +

        '<div class="climate-footer">' +
          '<button type="button" class="' + powerBtnClass + '" data-climate-id="' + escapeHtml(unit.id) + '" data-climate-action="power" data-climate-value="' + powerNext + '">' +
            powerBtnLabel + ' klimatizaci' +
          '</button>' +
        '</div>' +
      '</div>';
  }

  /* ========================================================================
     STRÁNKA TOPENÍ + KAMERY – Mřížka 2x2 (termostat + 3 kamery)
     Týdenní program řídí aplikace Smart Life (bez editoru rozvrhu v panelu).
     ======================================================================== */
  function getDefaultCamerasList() {
    if (DomaciPanel.DemoData && typeof DomaciPanel.DemoData.getCamerasDemoData === 'function') {
      return DomaciPanel.DemoData.getCamerasDemoData();
    }
    return [
      { id: 'cam-vchod', name: 'Kamera vchod', location: 'Venkovní kamera u vchodu', configured: true, online: false, streamUrl: '', snapshotUrl: '', supportsRecording: false },
      { id: 'cam-zahrada', name: 'Kamera zahrada', location: 'Venkovní kamera na zahradě', configured: true, online: false, streamUrl: '', snapshotUrl: '', supportsRecording: false },
      { id: 'cam-nahradni', name: 'Kamera (náhradní)', location: 'Volná pozice pro další kameru', configured: false, online: false, streamUrl: '', snapshotUrl: '', supportsRecording: false }
    ];
  }

  function buildThermostatCardHtml(heatingData) {
    if (!heatingData || !heatingData.thermostat) {
      return '<div class="card hc-card"><div class="loading-placeholder">Pokojový termostat není nakonfigurován.</div></div>';
    }

    var t = heatingData.thermostat;
    var isDemo = !!(heatingData.isDemo || t.isDemo);
    var isOn = t.powerState === 'on';
    var isAuto = t.mode === 'auto';
    var isEco = t.mode === 'eco';

    // Pouze grafický odhad požadavku na topení.
    // Do termostatu ani kotle se žádný povel neposílá.
    var isHeating = !!isOn &&
      typeof t.currentTempC === 'number' &&
      typeof t.targetTempC === 'number' &&
      (t.targetTempC - t.currentTempC) >= 0.5;

    var boilerStateText = !isOn
      ? 'Termostat vypnutý'
      : (isHeating ? 'TOPENÍ ZAP (odhad)' : 'TOPENÍ VYP (odhad)');
    var boilerStateClass = (!isOn || !isHeating)
      ? 'thermo-state-idle'
      : 'thermo-state-heating';

    var modeLabel = isAuto ? 'Automatický' : (isEco ? 'ECO' : 'Ruční');
    var powerNext = isOn ? 'off' : 'on';
    var powerLabel = isOn ? 'Zapnuto' : 'Vypnuto';
    var powerTitle = isOn ? 'Vypnout termostat' : 'Zapnout termostat';
    var powerBtnClass = 'btn-thermo-toggle' +
      (isOn ? ' btn-thermo-toggle-on' : '') +
      (isDemo || t.controlReady === false ? ' btn-device-demo' : '');

    var autoNext = isAuto ? 'manual' : 'auto';
    var autoBtnLabel = isAuto ? 'Automatický' : (isEco ? 'ECO' : 'Ruční');
    var autoTitle = isAuto ? 'Přepnout na ruční režim' : 'Přepnout na automatický režim';
    var autoBtnClass = 'btn-thermo-toggle' +
      (isAuto ? ' btn-thermo-toggle-auto' : '') +
      (isDemo || t.controlReady === false ? ' btn-device-demo' : '');

    var stepBtnClass = 'btn-thermo-step' + (isDemo || t.controlReady === false ? ' btn-device-demo' : '');

    return '' +
      '<div class="hc-card-header-table">' +
        '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getThermostatIcon() + '</div>' +
        '<div class="table-cell hc-card-title-cell">' +
          '<h2 class="hc-card-title">' + escapeHtml(t.name || 'Pokojový termostat') + '</h2>' +
        '</div>' +
        '<div class="table-cell hc-card-right-cell">' +
          '<span class="card-meta">' + (isDemo ? 'Smart Life &middot; DEMO' : 'Smart Life') + '</span>' +
        '</div>' +
      '</div>' +

      '<div class="thermo-status-row">' +
        '<div class="table-cell thermo-flame-cell">' + DomaciPanel.Icons.getFlameIcon(isHeating) + '</div>' +
        '<div class="table-cell thermo-state-cell">' +
          '<div class="thermo-state-label">Stav topení a plynového kotle</div>' +
          '<div class="thermo-state-value ' + boilerStateClass + '">' + escapeHtml(boilerStateText) + '</div>' +
        '</div>' +
        '<div class="table-cell thermo-mode-cell">' +
          '<span class="thermo-mode-prefix">Režim: </span>' +
          '<span class="thermo-mode-val">' + escapeHtml(modeLabel) + '</span>' +
        '</div>' +
      '</div>' +

      '<div class="thermo-readings-table">' +
        '<div class="table-cell thermo-reading-cell thermo-reading-left">' +
          '<div class="thermo-reading-label">Aktuální pokojová teplota</div>' +
          '<div class="thermo-reading-val">' + formatCzechDecimal(t.currentTempC, 1) + '<span class="thermo-reading-unit">&deg;C</span></div>' +
        '</div>' +
        '<div class="table-cell thermo-reading-cell">' +
          '<div class="thermo-reading-label">Požadovaná teplota</div>' +
          '<div class="thermo-reading-val thermo-reading-target">' + formatCzechDecimal(t.targetTempC, 1) + '<span class="thermo-reading-unit">&deg;C</span></div>' +
        '</div>' +
      '</div>' +

      '<div class="thermo-controls-bar">' +
        '<div class="table-cell thermo-ctrl-cell thermo-ctrl-temp">' +
          '<button type="button" class="' + stepBtnClass + '" data-heating-action="tempDown" aria-label="Snížit požadovanou teplotu">&minus; 0,5 &deg;C</button>' +
        '</div>' +
        '<div class="table-cell thermo-ctrl-cell thermo-ctrl-toggle">' +
          '<button type="button" class="' + powerBtnClass + '" data-heating-action="power" data-heating-value="' + powerNext + '" title="' + escapeHtml(powerTitle) + '" aria-label="' + escapeHtml(powerTitle) + '">' +
            '<span class="btn-thermo-icon">' + DomaciPanel.Icons.getPowerIcon(isOn) + '</span>' +
            '<span class="btn-thermo-text">' + escapeHtml(powerLabel) + '</span>' +
          '</button>' +
        '</div>' +
        '<div class="table-cell thermo-ctrl-cell thermo-ctrl-toggle">' +
          '<button type="button" class="' + autoBtnClass + '" data-heating-action="mode" data-heating-value="' + autoNext + '" title="' + escapeHtml(autoTitle) + '" aria-label="' + escapeHtml(autoTitle) + '">' +
            '<span class="btn-thermo-icon">' + DomaciPanel.Icons.getAutoModeIcon(isAuto) + '</span>' +
            '<span class="btn-thermo-text">' + escapeHtml(autoBtnLabel) + '</span>' +
          '</button>' +
        '</div>' +
        '<div class="table-cell thermo-ctrl-cell-last thermo-ctrl-temp">' +
          '<button type="button" class="' + stepBtnClass + '" data-heating-action="tempUp" aria-label="Zvýšit požadovanou teplotu">+ 0,5 &deg;C</button>' +
        '</div>' +
      '</div>';
  }

  function buildCameraStageHtml(camera, runtimeState, nowStamp, isModal) {
    var runtime = runtimeState || {};
    var isPaused = !!runtime.paused;
    var isRecording = !!runtime.recording;
    var isGardenCamera = !!(camera && camera.id === 'cam-zahrada');
    var gardenStreamUrl = '/api/ha/camera/garden/stream';
    var hasStream = isGardenCamera || !!(camera && (camera.streamUrl || camera.snapshotUrl));
    var isOnline = isGardenCamera || !!(camera && camera.online);
    var supportsRec = !!(camera && camera.supportsRecording);
    var camId = escapeHtml(camera.id);
    var tsText = (isPaused && runtime.pausedAt) ? runtime.pausedAt : nowStamp;
    var tsAttr = isPaused ? 'paused' : 'live';

    var statusClass = 'camera-status-offline';
    var dotClass = 'camera-dot-offline';
    var statusLabel = 'Offline';

    if (isRecording) {
      statusClass = 'camera-status-rec';
      dotClass = 'camera-dot-rec';
      statusLabel = 'Nahrávání';
    } else if (isPaused) {
      statusClass = 'camera-status-paused';
      dotClass = 'camera-dot-paused';
      statusLabel = 'Pozastaveno';
    } else if (isOnline) {
      statusClass = 'camera-status-online';
      dotClass = 'camera-dot-online';
      statusLabel = 'Online';
    }

    var mediaHtml = '';
    if (hasStream && isOnline) {
      var imgSrc = isPaused && camera.snapshotUrl
        ? camera.snapshotUrl
        : (isGardenCamera ? gardenStreamUrl : (camera.streamUrl || camera.snapshotUrl));
      mediaHtml = '<img class="camera-stream-img" src="' + escapeHtml(imgSrc) + '" alt="' + escapeHtml(camera.name) + '" />';
    } else {
      var captionText = isPaused
        ? 'Obraz pozastaven'
        : (hasStream ? 'Kamera je aktuálně offline' : 'Připraveno pro živý obraz kamery');
      var subText = camera.location || 'Čeká na připojení streamu kamery';
      mediaHtml = '' +
        '<div class="camera-stage-placeholder">' +
          '<div class="camera-stage-placeholder-inner">' +
            DomaciPanel.Icons.getCameraIcon(isModal ? 54 : 38, '#4d6588') +
            '<div class="camera-stage-caption">' + escapeHtml(captionText) + '</div>' +
            '<div class="camera-stage-sub">' + escapeHtml(subText) + '</div>' +
          '</div>' +
        '</div>';
    }

    var pauseBtnClass = 'btn-cam-ctrl' + (isPaused ? ' btn-cam-ctrl-active' : '');
    var pauseTitle = isPaused ? 'Pokračovat v obraze' : 'Pozastavit obraz';
    var recBtnClass = 'btn-cam-ctrl' +
      (isRecording ? ' btn-cam-ctrl-rec' : '') +
      (!supportsRec ? ' btn-cam-ctrl-muted' : '');
    var recTitle = supportsRec
      ? (isRecording ? 'Zastavit nahrávání' : 'Spustit nahrávání')
      : 'Nahrávání bude dostupné po připojení kamery s podporou záznamu';

    var controlsHtml = '' +
      '<button type="button" class="' + pauseBtnClass + '" data-camera-id="' + camId + '" data-camera-action="togglePause" title="' + escapeHtml(pauseTitle) + '" aria-label="' + escapeHtml(pauseTitle) + '">' +
        DomaciPanel.Icons.getCameraControlIcon(isPaused ? 'play' : 'pause', isPaused) +
      '</button>' +
      '<button type="button" class="btn-cam-ctrl" data-camera-id="' + camId + '" data-camera-action="snapshot" title="Pořídit snímek" aria-label="Pořídit snímek">' +
        DomaciPanel.Icons.getCameraControlIcon('snapshot', false) +
      '</button>' +
      '<button type="button" class="' + recBtnClass + '" data-camera-id="' + camId + '" data-camera-action="toggleRecord" title="' + escapeHtml(recTitle) + '" aria-label="' + escapeHtml(recTitle) + '">' +
        DomaciPanel.Icons.getCameraControlIcon('record', isRecording) +
      '</button>';

    if (!isModal) {
      controlsHtml += '' +
        '<button type="button" class="btn-cam-ctrl" data-camera-id="' + camId + '" data-camera-action="fullscreen" title="Celá obrazovka" aria-label="Celá obrazovka">' +
          DomaciPanel.Icons.getCameraControlIcon('fullscreen', false) +
        '</button>';
    }

    return '' +
      '<div class="camera-stage' + (isModal ? ' camera-modal-stage' : '') + '">' +
        mediaHtml +
        '<span class="camera-timestamp" data-camera-ts="' + tsAttr + '">' + escapeHtml(tsText) + '</span>' +
        '<span class="camera-status-overlay ' + statusClass + '">' +
          '<span class="camera-dot ' + dotClass + '"></span>' + escapeHtml(statusLabel) +
        '</span>' +
        '<div class="camera-controls-overlay">' + controlsHtml + '</div>' +
      '</div>';
  }

  function buildCameraCardHtml(camera, runtimeState, nowStamp) {
    var camId = escapeHtml(camera.id);
    return '' +
      '<div class="hc-card-header-table">' +
        '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getCameraIcon(20, '#cbd5e1') + '</div>' +
        '<div class="table-cell hc-card-title-cell">' +
          '<h2 class="hc-card-title">' + escapeHtml(camera.name) + '</h2>' +
        '</div>' +
        '<div class="table-cell hc-card-right-cell hc-card-right-compact">' +
          '<button type="button" class="btn-camera-header-expand" data-camera-id="' + camId + '" data-camera-action="fullscreen" title="Celá obrazovka" aria-label="Zobrazit kameru na celou obrazovku">' +
            DomaciPanel.Icons.getCameraControlIcon('fullscreen', false) +
          '</button>' +
        '</div>' +
      '</div>' +
      buildCameraStageHtml(camera, runtimeState, nowStamp, false);
  }

  function buildSpareCameraCardHtml(camera) {
    var camId = escapeHtml(camera.id || 'cam-nahradni');
    return '' +
      '<div class="hc-card-header-table">' +
        '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getCameraIcon(20, '#cbd5e1') + '</div>' +
        '<div class="table-cell hc-card-title-cell">' +
          '<h2 class="hc-card-title">' + escapeHtml(camera.name || 'Kamera (náhradní)') + '</h2>' +
        '</div>' +
      '</div>' +
      '<div class="camera-empty-box">' +
        '<div class="camera-empty-inner">' +
          DomaciPanel.Icons.getCameraIcon(48, '#64748b') +
          '<div class="camera-empty-text">Kamera není nastavena</div>' +
          '<button type="button" class="btn-camera-add" data-camera-id="' + camId + '" data-camera-action="addCamera">+ Přidat kameru</button>' +
        '</div>' +
      '</div>';
  }

  function renderHeating(heatingData, cameraUiState) {
    var container = document.getElementById('heating-container');
    var summaryEl = document.getElementById('heating-summary');
    if (!container) {
      return;
    }

    var t = heatingData && heatingData.thermostat;
    var isDemo = !!(heatingData && (heatingData.isDemo || (t && t.isDemo)));

    if (summaryEl) {
      var label = (t && t.systemLabel) ? t.systemLabel : 'Plynový kotel a venkovní kamery';
      summaryEl.innerHTML = escapeHtml(label) + (isDemo ? ' &middot; DEMO – Pouze grafický náhled' : '');
    }

    var cameras = (cameraUiState && cameraUiState.cameras && cameraUiState.cameras.length)
      ? cameraUiState.cameras
      : getDefaultCamerasList();
    var runtimeMap = (cameraUiState && cameraUiState.runtime) || {};
    var nowStamp = formatCameraTimestamp(new Date());

    var camEntrance = cameras[0] || { id: 'cam-vchod', name: 'Kamera vchod', location: 'Venkovní kamera u vchodu', configured: true, online: false };
    var camGarden = cameras[1] || { id: 'cam-zahrada', name: 'Kamera zahrada', location: 'Venkovní kamera na zahradě', configured: true, online: false };
    var camSpare = cameras[2] || { id: 'cam-nahradni', name: 'Kamera (náhradní)', configured: false, online: false };

    var html = '' +
      /* Řádek 1: Vlevo nahoře Pokojový termostat | Vpravo nahoře Kamera vchod */
      '<div class="hc-grid-row">' +
        '<div class="hc-grid-cell card hc-card">' +
          buildThermostatCardHtml(heatingData) +
        '</div>' +
        '<div class="hc-grid-spacer" aria-hidden="true"></div>' +
        '<div class="hc-grid-cell card hc-card">' +
          buildCameraCardHtml(camEntrance, runtimeMap[camEntrance.id], nowStamp) +
        '</div>' +
      '</div>' +

      /* Řádek 2: Vlevo dole Kamera zahrada | Vpravo dole Kamera (náhradní) */
      '<div class="hc-grid-row hc-grid-row-last">' +
        '<div class="hc-grid-cell card hc-card">' +
          buildCameraCardHtml(camGarden, runtimeMap[camGarden.id], nowStamp) +
        '</div>' +
        '<div class="hc-grid-spacer" aria-hidden="true"></div>' +
        '<div class="hc-grid-cell card hc-card">' +
          (camSpare.configured
            ? buildCameraCardHtml(camSpare, runtimeMap[camSpare.id], nowStamp)
            : buildSpareCameraCardHtml(camSpare)) +
        '</div>' +
      '</div>';

    container.innerHTML = html;
  }

  /* ========================================================================
     MODÁLNÍ OKNO KAMERY (Celá obrazovka / Přidat kameru)
     ======================================================================== */
  function renderCameraModal(modalState, camerasList, runtimeMap) {
    var container = document.getElementById('camera-modal-container');
    if (!container) {
      return;
    }

    if (!modalState || !modalState.open) {
      container.className = 'modal-backdrop is-hidden';
      container.innerHTML = '';
      return;
    }

    var cameras = (camerasList && camerasList.length) ? camerasList : getDefaultCamerasList();
    var rMap = runtimeMap || {};
    var i;

    if (modalState.mode === 'fullscreen') {
      var targetCam = null;
      for (i = 0; i < cameras.length; i++) {
        if (cameras[i].id === modalState.cameraId) {
          targetCam = cameras[i];
          break;
        }
      }
      if (!targetCam) {
        container.className = 'modal-backdrop is-hidden';
        container.innerHTML = '';
        return;
      }

      var nowStamp = formatCameraTimestamp(new Date());
      container.className = 'modal-backdrop';
      container.innerHTML = '' +
        '<div class="camera-modal-dialog card" role="document">' +
          '<div class="schedule-modal-header-table">' +
            '<div class="table-cell schedule-modal-title-cell">' +
              '<h2 class="schedule-modal-title" id="camera-modal-title">' + escapeHtml(targetCam.name) + '</h2>' +
              '<div class="schedule-modal-sub">' + escapeHtml(targetCam.location || 'Venkovní kamera') + ' &middot; Zobrazení na celou obrazovku</div>' +
            '</div>' +
            '<div class="table-cell schedule-modal-close-cell">' +
              '<button type="button" class="btn-modal-close" data-camera-modal-action="close">Zavřít</button>' +
            '</div>' +
          '</div>' +
          buildCameraStageHtml(targetCam, rMap[targetCam.id], nowStamp, true) +
        '</div>';
      return;
    }

    /* Režim „Přidat kameru“ – přehled připravených slotů */
    var slotsListHtml = '';
    for (i = 0; i < cameras.length; i++) {
      var c = cameras[i];
      var slotStatus = !c.configured
        ? 'nenastaveno (volný slot)'
        : (c.online ? 'online' : 'připraveno (čeká na stream)');
      slotsListHtml += '<li><strong>' + escapeHtml(c.name) + '</strong> &ndash; ' + escapeHtml(slotStatus) + '</li>';
    }

    container.className = 'modal-backdrop';
    container.innerHTML = '' +
      '<div class="camera-modal-dialog card" role="document">' +
        '<div class="schedule-modal-header-table">' +
          '<div class="table-cell schedule-modal-title-cell">' +
            '<h2 class="schedule-modal-title" id="camera-modal-title">Přidat kameru</h2>' +
            '<div class="schedule-modal-sub">Příprava pro připojení další kamery do Domácího panelu</div>' +
          '</div>' +
          '<div class="table-cell schedule-modal-close-cell">' +
            '<button type="button" class="btn-modal-close" data-camera-modal-action="close">Zavřít</button>' +
          '</div>' +
        '</div>' +
        '<div class="camera-add-info-box">' +
          '<div class="camera-add-info-title">Volná pozice: Kamera (náhradní)</div>' +
          '<div>Tento slot je připravený pro doplnění další IP kamery nebo entity kamery z Home Assistantu (živý obraz, snímek, pozastavení, celá obrazovka a případné nahrávání).</div>' +
          '<ul class="camera-add-slots-list">' + slotsListHtml + '</ul>' +
        '</div>' +
        '<div class="schedule-modal-footer-table">' +
          '<div class="table-cell schedule-modal-add-cell"></div>' +
          '<div class="table-cell schedule-modal-actions-cell">' +
            '<button type="button" class="btn-modal-close" data-camera-modal-action="close">Zavřít</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ========================================================================
     STRÁNKA 4: HUDBA (Spotify + Reproduktor v kuchyni + Kenwood M-9000S)
     Všechny ovládací prvky respektují skutečné supported_features z HA.
     ======================================================================== */
  function findMusicTargetByKey(targets, key) {
    var i;
    if (!targets) {
      return null;
    }
    for (i = 0; i < targets.length; i++) {
      if (targets[i].key === key) {
        return targets[i];
      }
    }
    return targets.length > 0 ? targets[0] : null;
  }

  function findOtherMusicTarget(targets, selectedKey) {
    var i;
    if (!targets) {
      return null;
    }
    for (i = 0; i < targets.length; i++) {
      if (targets[i].key !== selectedKey) {
        return targets[i];
      }
    }
    return null;
  }

  function renderSpeakerVolumeBlock(player, isBusy) {
    if (!player || !player.online || !player.features || !player.features.canVolumeControl) {
      return '';
    }

    var entityId = player.entityId || '';
    if (!entityId) {
      return '';
    }

    var canVol = !isBusy;
    var canMute = !!(player.features.canVolumeMute && !isBusy);
    var volPct = typeof player.volumePct === 'number' ? player.volumePct : null;
    var isMuted = player.isVolumeMuted === true;
    var volBarWidth = volPct !== null ? Math.max(0, Math.min(100, volPct)) : 0;

    return '' +
      '<div class="music-volume-block music-speaker-volume">' +
        '<div class="music-volume-header-table">' +
          '<div class="table-cell music-vol-title-cell">Hlasitost (Home Assistant)</div>' +
          '<div class="table-cell music-vol-val-cell">' +
            (volPct !== null ? (isMuted ? 'Ztlumeno (' + volPct + ' %)' : (volPct + ' %')) : 'Skokové ovládání') +
          '</div>' +
        '</div>' +
        '<div class="music-volume-controls-table">' +
          '<div class="table-cell music-vol-btn-cell">' +
            '<button type="button" class="btn-music-vol' + (canVol ? '' : ' btn-music-disabled') + '"' +
              (canVol ? '' : ' disabled="disabled"') +
              ' data-music-action="volumeDown" data-music-entity="' + escapeHtml(entityId) + '" aria-label="Snížit hlasitost">&minus;</button>' +
          '</div>' +
          '<div class="table-cell music-vol-bar-cell">' +
            '<div class="music-vol-track"><div class="music-vol-fill" style="width:' + volBarWidth + '%;"></div></div>' +
          '</div>' +
          '<div class="table-cell music-vol-btn-cell">' +
            '<button type="button" class="btn-music-vol' + (canVol ? '' : ' btn-music-disabled') + '"' +
              (canVol ? '' : ' disabled="disabled"') +
              ' data-music-action="volumeUp" data-music-entity="' + escapeHtml(entityId) + '" aria-label="Zvýšit hlasitost">+</button>' +
          '</div>' +
          (player.features.canVolumeMute
            ? '<div class="table-cell music-vol-mute-cell">' +
                '<button type="button" class="btn-music-mute' + (isMuted ? ' btn-music-mute-active' : '') + (canMute ? '' : ' btn-music-disabled') + '"' +
                  (canMute ? '' : ' disabled="disabled"') +
                  ' data-music-action="volumeMute" data-music-entity="' + escapeHtml(entityId) + '" aria-label="Ztlumit zvuk">' +
                  DomaciPanel.Icons.getMediaControlIcon('mute', isMuted) +
                '</button>' +
              '</div>'
            : '') +
        '</div>' +
      '</div>';
  }

  function formatDurationMs(ms) {
    if (typeof ms !== 'number' || isNaN(ms) || ms < 0) {
      return '0:00';
    }
    var totalSec = Math.floor(ms / 1000);
    var mins = Math.floor(totalSec / 60);
    var secs = totalSec % 60;
    return mins + ':' + (secs < 10 ? '0' + secs : String(secs));
  }

  function translateSpotifyDeviceType(type) {
    var map = {
      Speaker: 'Reproduktor',
      AVR: 'Audio přijímač',
      Computer: 'Počítač',
      Smartphone: 'Telefon',
      Tablet: 'Tablet',
      TV: 'Televize',
      CastAudio: 'Chromecast / Google Home',
      CastVideo: 'Chromecast',
      AudioDongle: 'Audio adaptér'
    };
    return map[type] || type || 'Zařízení';
  }

  function renderSpotifyItemList(items, kind, isBusy) {
    if (!items || items.length === 0) {
      return '<div class="spotify-empty-hint">Žádné položky k zobrazení.</div>';
    }
    var html = '<div class="spotify-items-list">';
    var i;
    for (i = 0; i < items.length; i++) {
      var item = items[i];
      var action = kind === 'track' ? 'playTrack' : 'playContext';
      var subtitle = '';
      if (kind === 'track') {
        subtitle = (item.artist || '') + (item.album ? (' · ' + item.album) : '');
      } else if (kind === 'album') {
        subtitle = (item.artist || '') + (item.releaseYear ? (' · ' + item.releaseYear) : '');
      } else {
        subtitle = (item.owner ? item.owner : 'Playlist') +
          (typeof item.tracksTotal === 'number' && item.tracksTotal > 0 ? (' · ' + item.tracksTotal + ' skladeb') : '');
      }
      var thumbHtml = item.imageUrl
        ? '<img class="spotify-item-thumb" src="' + escapeHtml(item.imageUrl) + '" alt="" />'
        : '<div class="spotify-item-thumb-empty">' + DomaciPanel.Icons.getMusicNoteIcon(18, '#4ade80') + '</div>';

      html += '' +
        '<div class="spotify-item-row">' +
          '<div class="table-cell spotify-item-thumb-cell">' + thumbHtml + '</div>' +
          '<div class="table-cell spotify-item-info-cell">' +
            '<div class="spotify-item-title">' + escapeHtml(item.name || '') + '</div>' +
            (subtitle ? '<div class="spotify-item-sub">' + escapeHtml(subtitle) + '</div>' : '') +
          '</div>' +
          '<div class="table-cell spotify-item-act-cell">' +
            '<button type="button" class="btn-spotify-play-item' + (isBusy ? ' btn-music-disabled' : '') + '"' +
              (isBusy ? ' disabled="disabled"' : '') +
              ' data-spotify-action="' + action + '"' +
              ' data-spotify-uri="' + escapeHtml(item.uri || '') + '"' +
              ' aria-label="Přehrát ' + escapeHtml(item.name || '') + '">Přehrát</button>' +
          '</div>' +
        '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderSpotifyPanelHtml(spotifyState, isBusy) {
    var sp = spotifyState || {
      loaded: false,
      configured: false,
      authenticated: false,
      redirectUri: '',
      user: null,
      player: null,
      playlists: [],
      recentTracks: [],
      activeTab: 'playlists',
      searchQuery: '',
      searchResults: null,
      isSearching: false,
      libraryLoaded: false
    };

    var busy = !!(isBusy || sp.isBusy);

    /* 1) Stav: backend ještě načítá nebo není nakonfigurováno SPOTIFY_CLIENT_ID */
    if (!sp.configured) {
      var redirectHint = sp.redirectUri
        ? '<div class="spotify-redirect-box"><strong>Redirect URI pro Spotify Developer Dashboard:</strong><div class="spotify-redirect-code">' + escapeHtml(sp.redirectUri) + '</div></div>'
        : '';
      var errLine = sp.loadError
        ? '<p class="music-spotify-status-text">' + escapeHtml(sp.loadError) + '</p>'
        : '';

      return '' +
        '<div class="card music-card">' +
          '<div class="hc-card-header-table">' +
            '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getMusicNoteIcon(20, '#4ade80') + '</div>' +
            '<div class="table-cell hc-card-title-cell">' +
              '<h2 class="hc-card-title">Spotify Web API + OAuth</h2>' +
            '</div>' +
            '<div class="table-cell hc-card-right-cell">' +
              '<span class="card-meta">Vyžaduje nastavení</span>' +
            '</div>' +
          '</div>' +

          '<div class="music-spotify-status-box">' +
            '<div class="music-spotify-status-title">Doplňte přihlašovací údaje aplikace Spotify</div>' +
            errLine +
            '<p class="music-spotify-status-text">' +
              'Pro skutečné ovládání Spotify přímo uvnitř Domácího panelu nastavte na serveru proměnné ' +
              '<code>SPOTIFY_CLIENT_ID</code> a <code>SPOTIFY_CLIENT_SECRET</code> ze Spotify Developer Dashboard ' +
              '(<code>developer.spotify.com/dashboard</code>).' +
            '</p>' +
            redirectHint +
            '<p class="music-spotify-status-text">' +
              'Po doplnění údajů klikněte na <strong>Obnovit</strong> a přihlaste se ke svému účtu Spotify Premium.' +
            '</p>' +
          '</div>' +
        '</div>';
    }

    /* 2) Stav: nakonfigurováno, ale uživatel není přihlášen ke Spotify */
    if (!sp.authenticated) {
      return '' +
        '<div class="card music-card">' +
          '<div class="hc-card-header-table">' +
            '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getMusicNoteIcon(20, '#4ade80') + '</div>' +
            '<div class="table-cell hc-card-title-cell">' +
              '<h2 class="hc-card-title">Spotify Premium</h2>' +
            '</div>' +
            '<div class="table-cell hc-card-right-cell">' +
              '<span class="card-meta">Nepřihlášeno</span>' +
            '</div>' +
          '</div>' +

          '<div class="music-spotify-status-box">' +
            '<div class="music-spotify-status-title">Připojte svůj účet Spotify Premium</div>' +
            '<p class="music-spotify-status-text">' +
              'Po jednorázovém přihlášení budete moci vyhledávat skladby, alba i playlisty, ' +
              'ovládat přehrávání a přepínat výstup <strong>Spotify Connect</strong> (Kenwood M-9000S, Google Home) ' +
              'přímo uvnitř této stránky Domácího panelu.' +
            '</p>' +
            '<div class="spotify-auth-action-row">' +
              '<button type="button" class="btn-spotify-connect' + (busy ? ' btn-music-disabled' : '') + '"' +
                (busy ? ' disabled="disabled"' : '') +
                ' data-spotify-action="connect">' +
                '<span class="btn-music-ico">' + DomaciPanel.Icons.getMediaControlIcon('play', false) + '</span>' +
                '<span class="btn-music-lbl">Přihlásit se ke Spotify</span>' +
              '</button>' +
            '</div>' +
          '</div>' +
        '</div>';
    }

    /* 3) Stav: PŘIHLÁŠENO – živý přehrávač + knihovna + vyhledávání */
    var player = sp.player || {};
    var track = player.track || null;
    var activeDevice = player.activeDevice || null;
    var isPlaying = player.isPlaying === true;
    var shuffleOn = player.shuffleState === true;
    var repeatState = player.repeatState || 'off';
    var userLabel = (sp.user && sp.user.displayName) ? sp.user.displayName : 'Spotify Premium';
    var repeatLabel = repeatState === 'track'
      ? 'Opakovat: 1'
      : (repeatState === 'context' ? 'Opakovat: vše' : 'Opakovat: vyp.');

    var artHtml = (track && track.imageUrl)
      ? '<img class="music-art-img" src="' + escapeHtml(track.imageUrl) + '" alt="Obal alba" />'
      : '<div class="music-art-placeholder">' +
          DomaciPanel.Icons.getMusicNoteIcon(42, '#4ade80') +
          '<div class="music-art-caption">Spotify</div>' +
        '</div>';

    var trackTitle = track ? track.name : 'Momentálně nic nehraje';
    var trackArtist = track
      ? (track.artist || '')
      : 'Vyberte skladbu nebo playlist níže';
    var trackAlbum = (track && track.album) ? track.album : '';
    var progressHtml = '';
    if (track && track.durationMs > 0) {
      var pct = Math.max(0, Math.min(100, Math.round((player.progressMs / track.durationMs) * 100)));
      progressHtml = '' +
        '<div class="spotify-progress-wrap">' +
          '<div class="music-vol-track"><div class="music-vol-fill spotify-progress-fill" style="width:' + pct + '%;"></div></div>' +
          '<div class="spotify-progress-times">' +
            '<span>' + formatDurationMs(player.progressMs) + '</span>' +
            ' / ' +
            '<span>' + formatDurationMs(track.durationMs) + '</span>' +
          '</div>' +
        '</div>';
    }

    var spotifyVolHtml = '';
    if (activeDevice && activeDevice.supportsVolume && typeof activeDevice.volumePct === 'number') {
      var spVolPct = Math.max(0, Math.min(100, activeDevice.volumePct));
      spotifyVolHtml = '' +
        '<div class="music-volume-block">' +
          '<div class="music-volume-header-table">' +
            '<div class="table-cell music-vol-title-cell">Hlasitost Spotify &middot; ' + escapeHtml(activeDevice.name) + '</div>' +
            '<div class="table-cell music-vol-val-cell">' + spVolPct + ' %</div>' +
          '</div>' +
          '<div class="music-volume-controls-table">' +
            '<div class="table-cell music-vol-btn-cell">' +
              '<button type="button" class="btn-music-vol' + (busy ? ' btn-music-disabled' : '') + '"' +
                (busy ? ' disabled="disabled"' : '') +
                ' data-spotify-action="volumeDown" aria-label="Snížit hlasitost Spotify">&minus;</button>' +
            '</div>' +
            '<div class="table-cell music-vol-bar-cell">' +
              '<div class="music-vol-track"><div class="music-vol-fill" style="width:' + spVolPct + '%;"></div></div>' +
            '</div>' +
            '<div class="table-cell music-vol-btn-cell">' +
              '<button type="button" class="btn-music-vol' + (busy ? ' btn-music-disabled' : '') + '"' +
                (busy ? ' disabled="disabled"' : '') +
                ' data-spotify-action="volumeUp" aria-label="Zvýšit hlasitost Spotify">+</button>' +
            '</div>' +
          '</div>' +
        '</div>';
    }

    var activeTab = sp.activeTab || 'playlists';
    var browserBodyHtml = '';
    if (activeTab === 'playlists') {
      browserBodyHtml = sp.libraryLoaded
        ? renderSpotifyItemList(sp.playlists || [], 'playlist', busy)
        : '<div class="spotify-empty-hint">Načítání vašich playlistů ze Spotify...</div>';
    } else if (activeTab === 'recent') {
      browserBodyHtml = sp.libraryLoaded
        ? renderSpotifyItemList(sp.recentTracks || [], 'track', busy)
        : '<div class="spotify-empty-hint">Načítání naposledy přehraných skladeb...</div>';
    } else {
      var resultsHtml = '';
      if (sp.isSearching) {
        resultsHtml = '<div class="spotify-empty-hint">Vyhledávám ve Spotify...</div>';
      } else if (sp.searchResults) {
        var sr = sp.searchResults;
        var hasAny = (sr.tracks && sr.tracks.length > 0) ||
          (sr.albums && sr.albums.length > 0) ||
          (sr.playlists && sr.playlists.length > 0);
        if (!hasAny) {
          resultsHtml = '<div class="spotify-empty-hint">Pro dotaz „' + escapeHtml(sr.query || '') + '“ nebylo nic nalezeno.</div>';
        } else {
          if (sr.tracks && sr.tracks.length > 0) {
            resultsHtml += '<div class="spotify-section-label">Skladby</div>' + renderSpotifyItemList(sr.tracks, 'track', busy);
          }
          if (sr.albums && sr.albums.length > 0) {
            resultsHtml += '<div class="spotify-section-label">Alba</div>' + renderSpotifyItemList(sr.albums, 'album', busy);
          }
          if (sr.playlists && sr.playlists.length > 0) {
            resultsHtml += '<div class="spotify-section-label">Playlisty</div>' + renderSpotifyItemList(sr.playlists, 'playlist', busy);
          }
        }
      } else {
        resultsHtml = '<div class="spotify-empty-hint">Zadejte název skladby, interpreta, alba nebo playlistu.</div>';
      }

      browserBodyHtml = '' +
        '<form id="spotify-search-form" class="spotify-search-form" data-spotify-search="1">' +
          '<div class="spotify-search-table">' +
            '<div class="table-cell spotify-search-input-cell">' +
              '<input type="text" id="spotify-search-input" class="spotify-search-input" maxlength="120" ' +
                'placeholder="Hledat skladbu, interpreta, album..." value="' + escapeHtml(sp.searchQuery || '') + '" />' +
            '</div>' +
            '<div class="table-cell spotify-search-btn-cell">' +
              '<button type="submit" class="btn-spotify-search' + (sp.isSearching ? ' btn-music-disabled' : '') + '"' +
                (sp.isSearching ? ' disabled="disabled"' : '') + '>Hledat</button>' +
            '</div>' +
          '</div>' +
        '</form>' +
        resultsHtml;
    }

    return '' +
      '<div class="card music-card">' +
        '<div class="hc-card-header-table">' +
          '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getMusicNoteIcon(20, '#4ade80') + '</div>' +
          '<div class="table-cell hc-card-title-cell">' +
            '<h2 class="hc-card-title">Spotify &middot; ' + escapeHtml(userLabel) + '</h2>' +
          '</div>' +
          '<div class="table-cell hc-card-right-cell">' +
            '<span class="music-state-text ' + (isPlaying ? 'music-state-playing' : 'music-state-idle') + '">' +
              (isPlaying ? 'Přehrává se' : 'Pozastaveno') +
            '</span>' +
            ' <button type="button" class="btn-spotify-logout" data-spotify-action="logout">Odpojit</button>' +
          '</div>' +
        '</div>' +

        '<div class="music-now-table">' +
          '<div class="table-cell music-art-cell">' +
            '<div class="music-art-box">' + artHtml + '</div>' +
          '</div>' +
          '<div class="table-cell music-meta-cell">' +
            '<div class="music-source-line">' +
              (activeDevice ? ('Spotify Connect &middot; ' + escapeHtml(activeDevice.name)) : 'Spotify Connect &middot; Žádné aktivní zařízení') +
            '</div>' +
            '<div class="music-track-title">' + escapeHtml(trackTitle) + '</div>' +
            (trackArtist ? '<div class="music-track-artist">' + escapeHtml(trackArtist) + '</div>' : '') +
            (trackAlbum ? '<div class="music-track-album">' + escapeHtml(trackAlbum) + '</div>' : '') +
            progressHtml +
          '</div>' +
        '</div>' +

        '<div class="music-transport-table">' +
          '<div class="table-cell music-transport-cell">' +
            '<button type="button" class="btn-music-ctrl' + (busy ? ' btn-music-disabled' : '') + '"' +
              (busy ? ' disabled="disabled"' : '') +
              ' data-spotify-action="previous" aria-label="Předchozí skladba">' +
              '<span class="btn-music-ico">' + DomaciPanel.Icons.getMediaControlIcon('prev', false) + '</span>' +
              '<span class="btn-music-lbl">Předchozí</span>' +
            '</button>' +
          '</div>' +
          '<div class="table-cell music-transport-cell music-transport-main">' +
            '<button type="button" class="btn-music-ctrl btn-music-primary' + (isPlaying ? ' btn-music-playing' : '') + (busy ? ' btn-music-disabled' : '') + '"' +
              (busy ? ' disabled="disabled"' : '') +
              ' data-spotify-action="playPause" aria-label="' + (isPlaying ? 'Pozastavit' : 'Přehrát') + '">' +
              '<span class="btn-music-ico">' + DomaciPanel.Icons.getMediaControlIcon(isPlaying ? 'pause' : 'play', false) + '</span>' +
              '<span class="btn-music-lbl">' + (isPlaying ? 'Pozastavit' : 'Přehrát') + '</span>' +
            '</button>' +
          '</div>' +
          '<div class="table-cell music-transport-cell-last">' +
            '<button type="button" class="btn-music-ctrl' + (busy ? ' btn-music-disabled' : '') + '"' +
              (busy ? ' disabled="disabled"' : '') +
              ' data-spotify-action="next" aria-label="Následující skladba">' +
              '<span class="btn-music-ico">' + DomaciPanel.Icons.getMediaControlIcon('next', false) + '</span>' +
              '<span class="btn-music-lbl">Další</span>' +
            '</button>' +
          '</div>' +
        '</div>' +

        '<div class="spotify-modes-table">' +
          '<div class="table-cell music-target-act-cell">' +
            '<button type="button" class="btn-spotify-mode' + (shuffleOn ? ' btn-spotify-mode-active' : '') + (busy ? ' btn-music-disabled' : '') + '"' +
              (busy ? ' disabled="disabled"' : '') +
              ' data-spotify-action="shuffle">Náhodně: ' + (shuffleOn ? 'zap.' : 'vyp.') + '</button>' +
          '</div>' +
          '<div class="table-cell music-target-act-cell-last">' +
            '<button type="button" class="btn-spotify-mode' + (repeatState !== 'off' ? ' btn-spotify-mode-active' : '') + (busy ? ' btn-music-disabled' : '') + '"' +
              (busy ? ' disabled="disabled"' : '') +
              ' data-spotify-action="repeat">' + escapeHtml(repeatLabel) + '</button>' +
          '</div>' +
        '</div>' +

        spotifyVolHtml +

        '<div class="spotify-browser-block">' +
          '<div class="spotify-tabs-table">' +
            '<div class="table-cell spotify-tab-cell">' +
              '<button type="button" class="btn-spotify-tab' + (activeTab === 'playlists' ? ' btn-spotify-tab-active' : '') + '" data-spotify-tab="playlists">Moje playlisty</button>' +
            '</div>' +
            '<div class="table-cell spotify-tab-cell">' +
              '<button type="button" class="btn-spotify-tab' + (activeTab === 'recent' ? ' btn-spotify-tab-active' : '') + '" data-spotify-tab="recent">Naposledy přehrané</button>' +
            '</div>' +
            '<div class="table-cell spotify-tab-cell-last">' +
              '<button type="button" class="btn-spotify-tab' + (activeTab === 'search' ? ' btn-spotify-tab-active' : '') + '" data-spotify-tab="search">Hledat ve Spotify</button>' +
            '</div>' +
          '</div>' +
          browserBodyHtml +
        '</div>' +
      '</div>';
  }

  function renderSpotifyConnectDevicesCard(spotifyState, isBusy) {
    if (!spotifyState || !spotifyState.authenticated) {
      return '';
    }
    var busy = !!(isBusy || spotifyState.isBusy);
    var devices = (spotifyState.player && spotifyState.player.devices) ? spotifyState.player.devices : [];
    var bodyHtml = '';

    if (devices.length === 0) {
      bodyHtml = '' +
        '<div class="spotify-empty-hint">' +
          'Nebylo nalezeno žádné aktivní zařízení Spotify Connect. ' +
          'Zapněte Kenwood M-9000S níže nebo probuďte Google Home a klikněte na <strong>Obnovit</strong>.' +
        '</div>';
    } else {
      var i;
      for (i = 0; i < devices.length; i++) {
        var dev = devices[i];
        var devStatus = (dev.isActive ? 'Aktivní výstup' : 'Dostupné') +
          ' · ' + translateSpotifyDeviceType(dev.type) +
          (typeof dev.volumePct === 'number' ? (' · ' + dev.volumePct + ' %') : '');
        bodyHtml += '' +
          '<div class="music-target-item' + (dev.isActive ? ' music-target-selected' : '') + '">' +
            '<div class="music-target-row">' +
              '<div class="table-cell music-target-icon-cell">' +
                DomaciPanel.Icons.getSpeakerIcon(dev.isActive, 22) +
              '</div>' +
              '<div class="table-cell music-target-info-cell">' +
                '<div class="music-target-name">' + escapeHtml(dev.name) + '</div>' +
                '<div class="music-target-status ' + (dev.isActive ? 'music-state-playing' : 'music-state-idle') + '">' + escapeHtml(devStatus) + '</div>' +
              '</div>' +
              '<div class="table-cell spotify-dev-btn-cell">' +
                (dev.isActive
                  ? '<span class="spotify-dev-active-badge">Hraje zde</span>'
                  : '<button type="button" class="btn-spotify-transfer' + (busy || dev.isRestricted ? ' btn-music-disabled' : '') + '"' +
                      (busy || dev.isRestricted ? ' disabled="disabled"' : '') +
                      ' data-spotify-action="transfer" data-spotify-device-id="' + escapeHtml(dev.id) + '">Přepnout sem</button>') +
              '</div>' +
            '</div>' +
          '</div>';
      }
    }

    return '' +
      '<div class="card music-card spotify-connect-card">' +
        '<div class="hc-card-header-table">' +
          '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getSpeakerIcon(true, 20) + '</div>' +
          '<div class="table-cell hc-card-title-cell">' +
            '<h2 class="hc-card-title">Spotify Connect – výstupy</h2>' +
          '</div>' +
          '<div class="table-cell hc-card-right-cell">' +
            '<span class="card-meta">' + devices.length + ' zařízení</span>' +
          '</div>' +
        '</div>' +
        bodyHtml +
      '</div>';
  }

  function renderMusic(musicData, selectedTargetKey, isBusy, spotifyState) {
    var container = document.getElementById('music-container');
    var summaryEl = document.getElementById('music-summary');
    if (!container) {
      return;
    }

    var data = musicData || {
      isDemo: false,
      haConnected: false,
      spotify: null,
      targets: [],
      allPlayers: []
    };
    var haConnected = data.haConnected === true;
    var targets = haConnected && data.targets ? data.targets : [];

    var kenwoodTarget = findMusicTargetByKey(targets, 'kenwood');
    var kitchenTarget = findMusicTargetByKey(targets, 'kitchen');
    var hasKitchenAvailable = !!(
      kitchenTarget &&
      kitchenTarget.discovered &&
      kitchenTarget.player &&
      kitchenTarget.player.online
    );

    if (summaryEl) {
      var spLabel = (spotifyState && spotifyState.authenticated)
        ? ('Spotify: ' + escapeHtml((spotifyState.user && spotifyState.user.displayName) || 'přihlášeno'))
        : (spotifyState && spotifyState.configured ? 'Spotify: nepřihlášeno' : 'Spotify: nenastaveno');
      var haLabel = haConnected ? 'HA připojeno' : 'HA odpojeno';
      summaryEl.innerHTML = spLabel + ' &middot; ' + haLabel;
    }

    var spotifyCardHtml = renderSpotifyPanelHtml(spotifyState, isBusy);
    var spotifyConnectCardHtml = renderSpotifyConnectDevicesCard(spotifyState, isBusy);

    /* ========================================================================
       PRAVÝ SLOUPEC: REPRODUKTORY (výhradně skutečný stav z Home Assistantu)
       ======================================================================== */
    var devicesBodyHtml = '';

    if (!haConnected) {
      var errDetail = data.loadError
        ? (' (' + escapeHtml(data.loadError) + ')')
        : '';
      devicesBodyHtml = '' +
        '<div class="music-ha-offline-box">' +
          '<div class="music-ha-offline-title">Home Assistant není připojen</div>' +
          '<div class="music-ha-offline-text">' +
            'Nepodařilo se načíst skutečný stav reproduktorů z Home Assistantu' + errDetail + '. ' +
            'Ovládání napájení a hlasitosti Kenwood M-9000S a zobrazení stavu Google Home bude dostupné po připojení k Home Assistantu v domácí síti.' +
          '</div>' +
        '</div>';
    } else {
      /* 1) Obývák – Kenwood M-9000S (vždy vyhodnotíme reálný stav z HA) */
      var kwPlayer = (kenwoodTarget && kenwoodTarget.discovered && kenwoodTarget.player) ? kenwoodTarget.player : null;
      var kwFeatures = (kwPlayer && kwPlayer.features) || {};
      var kwEntityId = (kwPlayer && kwPlayer.entityId) ? kwPlayer.entityId : '';
      var kwPlaying = !!(kwPlayer && kwPlayer.state === 'playing');
      var kwPoweredOn = !!(kwPlayer && kwPlayer.online && kwPlayer.state !== 'off' && kwPlayer.state !== 'standby');
      var kwStatusClass = kwPlaying
        ? 'music-state-playing'
        : (kwPlayer && kwPlayer.online ? 'music-state-idle' : 'music-state-offline');
      var kwStatusText = kwPlayer
        ? (kwPlayer.stateLabel + (typeof kwPlayer.volumePct === 'number' ? (' · Hlasitost ' + kwPlayer.volumePct + ' %') : ''))
        : 'Entita nebyla v Home Assistantu nalezena';

      var kwCanTurnOn = !!(kwEntityId && kwFeatures.canTurnOn && !isBusy);
      var kwCanTurnOff = !!(kwEntityId && kwPlayer && kwPlayer.online && kwFeatures.canTurnOff && !isBusy);
      var kwPowerHtml = '';
      if (kwPlayer && (kwFeatures.canTurnOn || kwFeatures.canTurnOff)) {
        kwPowerHtml = '' +
          '<div class="music-power-table">' +
            (kwFeatures.canTurnOn
              ? '<div class="table-cell music-target-act-cell">' +
                  '<button type="button" class="btn-music-power-on' + (kwPoweredOn ? ' btn-music-power-active' : '') + (kwCanTurnOn ? '' : ' btn-music-disabled') + '"' +
                    (kwCanTurnOn ? '' : ' disabled="disabled"') +
                    ' data-music-action="turnOn" data-music-entity="' + escapeHtml(kwEntityId) + '" aria-label="Zapnout Kenwood M-9000S">' +
                    '<span class="btn-music-ico">' + DomaciPanel.Icons.getPowerIcon(true) + '</span>' +
                    '<span class="btn-music-lbl">Zapnout</span>' +
                  '</button>' +
                '</div>'
              : '') +
            (kwFeatures.canTurnOff
              ? '<div class="table-cell music-target-act-cell-last">' +
                  '<button type="button" class="btn-music-power-off' + (kwCanTurnOff ? '' : ' btn-music-disabled') + '"' +
                    (kwCanTurnOff ? '' : ' disabled="disabled"') +
                    ' data-music-action="turnOff" data-music-entity="' + escapeHtml(kwEntityId) + '" aria-label="Vypnout Kenwood M-9000S">' +
                    '<span class="btn-music-ico">' + DomaciPanel.Icons.getPowerIcon(false) + '</span>' +
                    '<span class="btn-music-lbl">Vypnout</span>' +
                  '</button>' +
                '</div>'
              : '') +
          '</div>';
      }

      devicesBodyHtml += '' +
        '<div class="music-target-item' + (kwPoweredOn ? ' music-target-selected' : '') + '">' +
          '<div class="music-target-row">' +
            '<div class="table-cell music-target-icon-cell">' +
              DomaciPanel.Icons.getSpeakerIcon(kwPoweredOn || kwPlaying, 24) +
            '</div>' +
            '<div class="table-cell music-target-info-cell">' +
              '<div class="music-target-name">Obývák – Kenwood M-9000S</div>' +
              '<div class="music-target-status ' + kwStatusClass + '">' + escapeHtml(kwStatusText) + '</div>' +
              (kwEntityId ? '<div class="music-entity-hint">HA: ' + escapeHtml(kwEntityId) + '</div>' : '') +
            '</div>' +
          '</div>' +
          kwPowerHtml +
          renderSpeakerVolumeBlock(kwPlayer, isBusy) +
        '</div>';

      /* 2) Kuchyň – Google Home (zobrazujeme POUZE pokud je jeho stav skutečně dostupný v HA) */
      if (hasKitchenAvailable) {
        var ghPlayer = kitchenTarget.player;
        var ghPlaying = ghPlayer.state === 'playing';
        var ghStatusClass = ghPlaying ? 'music-state-playing' : 'music-state-idle';
        var ghStatusText = ghPlayer.stateLabel +
          (typeof ghPlayer.volumePct === 'number' ? (' · Hlasitost ' + ghPlayer.volumePct + ' %') : '');

        devicesBodyHtml += '' +
          '<div class="music-target-item' + (ghPlaying ? ' music-target-selected' : '') + '">' +
            '<div class="music-target-row">' +
              '<div class="table-cell music-target-icon-cell">' +
                DomaciPanel.Icons.getSpeakerIcon(ghPlaying, 24) +
              '</div>' +
              '<div class="table-cell music-target-info-cell">' +
                '<div class="music-target-name">Kuchyň – Google Home</div>' +
                '<div class="music-target-status ' + ghStatusClass + '">' + escapeHtml(ghStatusText) + '</div>' +
                '<div class="music-entity-hint">HA: ' + escapeHtml(ghPlayer.entityId) + '</div>' +
              '</div>' +
            '</div>' +
            renderSpeakerVolumeBlock(ghPlayer, isBusy) +
          '</div>';
      }

      /* Pokud není Kenwood nalezen, vypíšeme skutečně dostupné media_player entity v HA pro diagnostiku */
      if (!kwPlayer && data.allPlayers && data.allPlayers.length > 0) {
        var discoveredListHtml = '';
        var dIdx;
        var maxList = Math.min(6, data.allPlayers.length);
        for (dIdx = 0; dIdx < maxList; dIdx++) {
          discoveredListHtml += '<li>' + escapeHtml(data.allPlayers[dIdx].friendlyName) + ' (' + escapeHtml(data.allPlayers[dIdx].entityId) + ')</li>';
        }
        devicesBodyHtml += '' +
          '<div class="music-discovery-box">' +
            '<div class="music-discovery-title">Nalezené přehrávače v HA (lze přiřadit v .env)</div>' +
            '<ul class="music-discovery-list">' + discoveredListHtml + '</ul>' +
          '</div>';
      }
    }

    var devicesCardHtml = '' +
      '<div class="card music-card">' +
        '<div class="hc-card-header-table">' +
          '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getSpeakerIcon(haConnected, 20) + '</div>' +
          '<div class="table-cell hc-card-title-cell">' +
            '<h2 class="hc-card-title">Reproduktory (Home Assistant)</h2>' +
          '</div>' +
          '<div class="table-cell hc-card-right-cell">' +
            '<span class="card-meta">' + (haConnected ? 'Připojeno' : 'Odpojeno') + '</span>' +
          '</div>' +
        '</div>' +
        devicesBodyHtml +
        '<div class="music-conn-info">' +
          '<div><strong>Bluetooth:</strong> alternativně lze zvuk přesměrovat v systémovém nastavení ASUS Chromebooku.</div>' +
        '</div>' +
      '</div>';

    container.innerHTML = '' +
      '<div class="music-layout-table">' +
        '<div class="table-cell music-left-cell">' + spotifyCardHtml + '</div>' +
        '<div class="table-cell music-spacer-cell" aria-hidden="true"></div>' +
        '<div class="table-cell music-right-cell">' + spotifyConnectCardHtml + devicesCardHtml + '</div>' +
      '</div>';
  }

  /* ========================================================================
     STRÁNKA 5: GOOGLE KALENDÁŘ (měsíční přehled + dnešní + nadcházející + TTS)
     Čistě zobrazovací kalendář bez vytváření nebo úprav událostí.
     ======================================================================== */
  function formatDateKey(year, month, day) {
    return year + '-' + padTwo(month) + '-' + padTwo(day);
  }

  function formatDateKeyCzechShort(dateKey) {
    if (!dateKey || dateKey.length < 10) {
      return '';
    }
    var parts = dateKey.split('-');
    if (parts.length !== 3) {
      return dateKey;
    }
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    var d = parseInt(parts[2], 10);
    if (isNaN(y) || isNaN(m) || isNaN(d)) {
      return dateKey;
    }
    var dt = new Date(y, m - 1, d);
    return DAYS_SHORT_CS[dt.getDay()] + ' ' + d + '. ' + m + '.';
  }

  function getEventsForDateKey(events, dateKey) {
    var out = [];
    var i;
    if (!events || !dateKey) {
      return out;
    }
    for (i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev.startDateKey <= dateKey && ev.endDateKey >= dateKey) {
        out.push(ev);
      }
    }
    return out;
  }

  function buildEventListHtml(events, emptyText, includeDate) {
    if (!events || events.length === 0) {
      return '<div class="cal-empty-text">' + escapeHtml(emptyText) + '</div>';
    }

    var html = '';
    var i;
    for (i = 0; i < events.length; i++) {
      var ev = events[i];
      var timeText = ev.allDay
        ? 'Celý den'
        : (ev.startTime + (ev.endTime && ev.endTime !== ev.startTime ? ('–' + ev.endTime) : ''));
      var datePrefix = includeDate ? (formatDateKeyCzechShort(ev.startDateKey) + ' · ') : '';
      var metaLine = datePrefix + timeText;
      if (ev.location) {
        metaLine += ' · ' + ev.location;
      }

      html += '' +
        '<div class="cal-event-row' + (i === events.length - 1 ? ' cal-event-row-last' : '') + '">' +
          '<div class="cal-event-time">' + escapeHtml(metaLine) + '</div>' +
          '<div class="cal-event-title">' + escapeHtml(ev.summary) + '</div>' +
          (ev.calendarName ? '<div class="cal-event-source">' + escapeHtml(ev.calendarName) + '</div>' : '') +
        '</div>';
    }
    return html;
  }

  function renderCalendar(calendarData, uiState, ttsStatus) {
    var container = document.getElementById('calendar-container');
    var summaryEl = document.getElementById('calendar-summary');
    if (!container) {
      return;
    }

    var now = new Date();
    var todayKey = formatDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
    var data = calendarData || {
      isDemo: true,
      haConnected: false,
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      todayKey: todayKey,
      calendars: [],
      events: [],
      todayEvents: [],
      upcomingEvents: []
    };

    var year = (uiState && uiState.year) || data.year || now.getFullYear();
    var month = (uiState && uiState.month) || data.month || (now.getMonth() + 1);
    var selectedDateKey = (uiState && uiState.selectedDateKey) || todayKey;
    var events = data.events || [];
    var todayEvents = data.todayEvents || getEventsForDateKey(events, todayKey);
    var upcomingEvents = data.upcomingEvents || [];

    if (summaryEl) {
      if (!data.haConnected) {
        summaryEl.innerHTML = 'DEMO &ndash; Ukázkové události &middot; Dnes: ' + todayEvents.length + ' událostí';
      } else {
        var calCount = data.calendars ? data.calendars.length : 0;
        summaryEl.innerHTML = calCount + ' kalendář(e) &middot; Dnes: ' + todayEvents.length + ' událostí';
      }
    }

    /* Výpočet měsíční mřížky (Pondělí až Neděle) */
    var firstOfMonth = new Date(year, month - 1, 1);
    var startOffset = (firstOfMonth.getDay() + 6) % 7;
    var gridStart = new Date(year, month - 1, 1 - startOffset);

    var headerCellsHtml = '';
    var dIdx;
    for (dIdx = 0; dIdx < 7; dIdx++) {
      var isWeekendCol = dIdx >= 5;
      headerCellsHtml += '<th class="cal-th' + (isWeekendCol ? ' cal-th-weekend' : '') + '">' + WEEKDAYS_MONDAY_CS[dIdx] + '</th>';
    }

    var rowsHtml = '';
    var week;
    var col;
    for (week = 0; week < 6; week++) {
      var rowCells = '';
      var weekHasCurrentMonth = false;

      for (col = 0; col < 7; col++) {
        var cellDate = new Date(
          gridStart.getFullYear(),
          gridStart.getMonth(),
          gridStart.getDate() + (week * 7 + col)
        );
        var cellYear = cellDate.getFullYear();
        var cellMonth = cellDate.getMonth() + 1;
        var cellDay = cellDate.getDate();
        var cellKey = formatDateKey(cellYear, cellMonth, cellDay);
        var isCurrentMonth = (cellYear === year && cellMonth === month);
        if (isCurrentMonth) {
          weekHasCurrentMonth = true;
        }
        var isToday = cellKey === todayKey;
        var isSelected = cellKey === selectedDateKey;
        var dayEvents = getEventsForDateKey(events, cellKey);

        var cellClass = 'cal-cell' +
          (isCurrentMonth ? '' : ' cal-cell-outside') +
          (col >= 5 ? ' cal-cell-weekend' : '') +
          (isToday ? ' cal-cell-today' : '') +
          (isSelected ? ' cal-cell-selected' : '');

        var chipsHtml = '';
        var maxChips = 2;
        var evIdx;
        for (evIdx = 0; evIdx < dayEvents.length && evIdx < maxChips; evIdx++) {
          var chipEv = dayEvents[evIdx];
          var chipText = (!chipEv.allDay && chipEv.startTime ? (chipEv.startTime + ' ') : '') + chipEv.summary;
          chipsHtml += '<div class="cal-event-chip">' + escapeHtml(chipText) + '</div>';
        }
        if (dayEvents.length > maxChips) {
          chipsHtml += '<div class="cal-event-more">+' + (dayEvents.length - maxChips) + ' další</div>';
        }

        rowCells += '' +
          '<td class="' + cellClass + '" data-cal-action="selectDay" data-cal-date="' + escapeHtml(cellKey) + '">' +
            '<div class="cal-day-num-row">' +
              '<span class="cal-day-num">' + cellDay + '</span>' +
              (isToday ? '<span class="cal-today-tag">Dnes</span>' : '') +
            '</div>' +
            '<div class="cal-day-events">' + chipsHtml + '</div>' +
          '</td>';
      }

      if (week === 5 && !weekHasCurrentMonth) {
        break;
      }
      rowsHtml += '<tr>' + rowCells + '</tr>';
    }

    var monthTitle = MONTHS_NOMINATIVE_CS[month - 1] + ' ' + year;
    var leftGridHtml = '' +
      '<div class="card cal-grid-card">' +
        '<div class="cal-nav-table">' +
          '<div class="table-cell cal-nav-left-cell">' +
            '<button type="button" class="btn-cal-nav" data-cal-action="prevMonth" aria-label="Předchozí měsíc">&lsaquo; Předchozí</button>' +
          '</div>' +
          '<div class="table-cell cal-nav-title-cell">' +
            '<span class="cal-month-title">' + escapeHtml(monthTitle) + '</span>' +
          '</div>' +
          '<div class="table-cell cal-nav-right-cell">' +
            '<button type="button" class="btn-cal-nav btn-cal-today" data-cal-action="goToday">Dnes</button>' +
            '<button type="button" class="btn-cal-nav" data-cal-action="nextMonth" aria-label="Další měsíc">Další &rsaquo;</button>' +
          '</div>' +
        '</div>' +
        '<table class="cal-grid-table" cellspacing="0" cellpadding="0">' +
          '<thead><tr>' + headerCellsHtml + '</tr></thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +
      '</div>';

    /* Pravý sloupec: Dnešní (nebo vybrané) události + Nejbližší nadcházející + Stav TTS */
    var showingToday = selectedDateKey === todayKey;
    var dayPanelTitle = showingToday
      ? 'Dnešní události'
      : ('Události dne ' + formatDateKeyCzechShort(selectedDateKey));
    var dayPanelEvents = showingToday ? todayEvents : getEventsForDateKey(events, selectedDateKey);

    var tts = ttsStatus || { enabled: false, ready: false, leadMinutes: 15, language: 'cs' };
    var ttsStateLabel = !data.haConnected
      ? ('DEMO režim · V domácí síti hlásí ' + (tts.leadMinutes || 15) + ' min předem (CZ)')
      : (!tts.ready
        ? 'Čeká na nastavení entity Chromebooku v .env'
        : (tts.enabled
          ? ('Aktivní · ' + (tts.leadMinutes || 15) + ' min předem (CZ)')
          : ('Připraveno (vypnuto v .env) · ' + (tts.leadMinutes || 15) + ' min předem')));
    var ttsStateClass = (tts.enabled && tts.ready) ? 'cal-tts-active' : 'cal-tts-standby';

    var rightSideHtml = '' +
      '<div class="card cal-side-card">' +
        '<div class="hc-card-header-table">' +
          '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getCalendarIcon(18, '#38bdf8') + '</div>' +
          '<div class="table-cell hc-card-title-cell"><h2 class="cal-side-title">' + escapeHtml(dayPanelTitle) + '</h2></div>' +
          '<div class="table-cell hc-card-right-cell">' +
            (!showingToday
              ? '<button type="button" class="btn-cal-mini" data-cal-action="goToday">Zpět na dnešek</button>'
              : '<span class="card-meta">' + escapeHtml(formatDateKeyCzechShort(todayKey)) + '</span>') +
          '</div>' +
        '</div>' +
        '<div class="cal-events-box">' +
          buildEventListHtml(
            dayPanelEvents,
            data.haConnected ? 'Pro tento den nejsou žádné události.' : 'Po připojení Home Assistantu se zde zobrazí události z Google Kalendáře.',
            false
          ) +
        '</div>' +
      '</div>' +

      '<div class="card cal-side-card">' +
        '<div class="hc-card-header-table">' +
          '<div class="table-cell hc-card-icon-cell">' + DomaciPanel.Icons.getCalendarIcon(18, '#60a5fa') + '</div>' +
          '<div class="table-cell hc-card-title-cell"><h2 class="cal-side-title">Nejbližší nadcházející</h2></div>' +
          '<div class="table-cell hc-card-right-cell"><span class="card-meta">14 dní</span></div>' +
        '</div>' +
        '<div class="cal-events-box cal-events-upcoming">' +
          buildEventListHtml(
            upcomingEvents,
            data.haConnected ? 'Žádné nadcházející události v příštích 14 dnech.' : 'Čeká na připojení Google Kalendáře přes Home Assistant.',
            true
          ) +
        '</div>' +
      '</div>' +

      '<div class="card cal-side-card cal-side-card-last">' +
        '<div class="cal-tts-row">' +
          '<div class="table-cell cal-tts-icon-cell">' + DomaciPanel.Icons.getBellIcon(!!(tts.enabled && tts.ready), 18) + '</div>' +
          '<div class="table-cell cal-tts-info-cell">' +
            '<div class="cal-tts-title">Hlasová upozornění (ASUS Chromebook)</div>' +
            '<div class="cal-tts-status ' + ttsStateClass + '">' + escapeHtml(ttsStateLabel) + '</div>' +
            (tts.playerEntity ? '<div class="music-entity-hint">Výstup: ' + escapeHtml(tts.playerEntity) + '</div>' : '') +
          '</div>' +
          (tts.ready
            ? '<div class="table-cell cal-tts-action-cell"><button type="button" class="btn-cal-mini" data-cal-action="testTts">Test CZ</button></div>'
            : '') +
        '</div>' +
      '</div>';

    container.innerHTML = '' +
      '<div class="cal-layout-table">' +
        '<div class="table-cell cal-left-cell">' + leftGridHtml + '</div>' +
        '<div class="table-cell cal-spacer-cell" aria-hidden="true"></div>' +
        '<div class="table-cell cal-right-cell">' + rightSideHtml + '</div>' +
      '</div>';
  }

  /* Rozšiřovací bod pro budoucí moduly (historie hodnot, spotřeba energie, upozornění) */
  function registerExtension(id, renderFn) {
    if (typeof renderFn === 'function') {
      registeredExtensions.push({ id: id, render: renderFn });
    }
  }

  function renderExtensions(snapshot) {
    var container = document.getElementById('extensions-container');
    if (!container) {
      return;
    }
    if (registeredExtensions.length === 0) {
      container.className = 'section-block extensions-section is-hidden';
      container.innerHTML = '';
      return;
    }

    var html = '';
    var i;
    for (i = 0; i < registeredExtensions.length; i++) {
      var part = registeredExtensions[i].render(snapshot);
      if (part) {
        html += part;
      }
    }

    if (html) {
      container.className = 'section-block extensions-section';
      container.innerHTML = html;
    } else {
      container.className = 'section-block extensions-section is-hidden';
      container.innerHTML = '';
    }
  }

  function renderDashboard(snapshot, uiState) {
    var cameraUiState = (uiState && uiState.camerasState) || null;
    renderHeaderMeta(snapshot);
    renderCurrentWeather(snapshot.weather, typeof snapshot.weather.isDemo === 'boolean' ? snapshot.weather.isDemo : snapshot.isDemo);
    renderSensors(snapshot.sensors, snapshot.isDemo);
    renderForecast(snapshot.weather, typeof snapshot.weather.isDemo === 'boolean' ? snapshot.weather.isDemo : snapshot.isDemo);
    renderDevices(snapshot.devices, snapshot.isDemo);
    renderClimate(snapshot.climate);
    renderHeating(snapshot.heating, cameraUiState);
    renderExtensions(snapshot);
  }

  DomaciPanel.UI = {
    renderClock: renderClock,
    renderDashboard: renderDashboard,
    renderClimate: renderClimate,
    renderHeating: renderHeating,
    renderMusic: renderMusic,
    renderCalendar: renderCalendar,
    renderCameraModal: renderCameraModal,
    setActivePage: setActivePage,
    showDeviceNotice: showDeviceNotice,
    showClimateNotice: showClimateNotice,
    showHeatingNotice: showHeatingNotice,
    showMusicNotice: showMusicNotice,
    showCalendarNotice: showCalendarNotice,
    setRefreshBusy: setRefreshBusy,
    registerExtension: registerExtension
  };

  global.DomaciPanel = DomaciPanel;
}(window));

