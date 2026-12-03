/* ==========================================================================
   Domácí panel - Hlavní řídicí skript aplikace (ES5)
   Zajišťuje automatické obnovení po načtení, periodický refresh dat,
   živé hodiny a obsluhu ovládacích tlačítek bez moderní syntaxe.
   ========================================================================== */
(function (global) {
  'use strict';

  var DomaciPanel = global.DomaciPanel || {};

  var state = {
    snapshot: null,
    activePage: 'overview',
    scheduleTab: 'weekdays',
    isLoading: false,
    clockTimerId: null,
    refreshTimerId: null
  };

  var VALID_PAGES = {
    overview: true,
    climate: true,
    heating: true
  };

  function addEvent(element, eventName, handler) {
    if (!element) {
      return;
    }
    if (element.addEventListener) {
      element.addEventListener(eventName, handler, false);
    } else if (element.attachEvent) {
      element.attachEvent('on' + eventName, handler);
    }
  }

  /* Náhrada za Element.closest() pro kompatibilitu s Android 4.1.2 */
  function findAncestorWithAttr(node, attrName) {
    var current = node;
    while (current && current !== document) {
      if (current.getAttribute && current.getAttribute(attrName) !== null) {
        return current;
      }
      current = current.parentNode;
    }
    return null;
  }

  function findDeviceById(deviceId) {
    if (!state.snapshot || !state.snapshot.devices) {
      return null;
    }
    var list = state.snapshot.devices;
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === deviceId) {
        return list[i];
      }
    }
    return null;
  }

  function findClimateUnitById(unitId) {
    if (!state.snapshot || !state.snapshot.climate || !state.snapshot.climate.units) {
      return null;
    }
    var list = state.snapshot.climate.units;
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === unitId) {
        return list[i];
      }
    }
    return null;
  }

  function resolveInitialPage() {
    var hash = (global.location && global.location.hash) ? global.location.hash.replace('#', '') : '';
    if (hash === 'klimatizace' || hash === 'climate') {
      return 'climate';
    }
    if (hash === 'topeni' || hash === 'heating') {
      return 'heating';
    }
    return (DomaciPanel.Config && DomaciPanel.Config.defaultPage) || 'overview';
  }

  function resolveDefaultScheduleTab() {
    var day = new Date().getDay();
    return (day === 0 || day === 6) ? 'weekend' : 'weekdays';
  }

  function switchPage(pageKey, updateHash) {
    if (!VALID_PAGES[pageKey]) {
      pageKey = 'overview';
    }
    state.activePage = pageKey;
    DomaciPanel.UI.setActivePage(pageKey);

    if (updateHash && global.location) {
      var hashMap = {
        overview: 'prehled',
        climate: 'klimatizace',
        heating: 'topeni'
      };
      try {
        global.location.hash = hashMap[pageKey] || 'prehled';
      } catch (e) {
        /* ignorovat na omezených WebView */
      }
    }
  }

  function updateClockTick() {
    DomaciPanel.UI.renderClock(new Date());
  }

  function loadDashboard() {
    if (state.isLoading) {
      return;
    }
    state.isLoading = true;
    DomaciPanel.UI.setRefreshBusy(true);

    DomaciPanel.API.fetchDashboardData(function (err, snapshot) {
      state.isLoading = false;
      DomaciPanel.UI.setRefreshBusy(false);

      if (err || !snapshot) {
        var msg = 'Nepodařilo se načíst aktuální data ze serveru. Zkusím to znovu při příští aktualizaci.';
        DomaciPanel.UI.showDeviceNotice(msg, true);
        DomaciPanel.UI.showClimateNotice(msg, true);
        DomaciPanel.UI.showHeatingNotice(msg, true);
        return;
      }

      state.snapshot = snapshot;
      DomaciPanel.UI.renderDashboard(snapshot, { scheduleTab: state.scheduleTab });
    });
  }

  function handleNavClick(event) {
    var e = event || global.event;
    var target = e.target || e.srcElement;
    var tabBtn = findAncestorWithAttr(target, 'data-page');
    if (!tabBtn) {
      return;
    }
    var pageKey = tabBtn.getAttribute('data-page');
    switchPage(pageKey, true);
  }

  function handleDeviceClick(event) {
    var e = event || global.event;
    var target = e.target || e.srcElement;
    var button = findAncestorWithAttr(target, 'data-device-id');

    if (!button) {
      return;
    }

    var deviceId = button.getAttribute('data-device-id');
    var targetState = button.getAttribute('data-target-state');
    var device = findDeviceById(deviceId);

    if (!device) {
      return;
    }

    DomaciPanel.API.sendDeviceCommand(device, targetState, function (err, result) {
      if (err) {
        DomaciPanel.UI.showDeviceNotice(
          'Chyba při komunikaci se zařízením „' + device.name + '“: ' + err.message,
          true
        );
        return;
      }

      if (result && result.ok === false) {
        DomaciPanel.UI.showDeviceNotice(result.message, false);
        return;
      }

      /* V ostrém provozu po úspěšné odpovědi ze serveru načte skutečný stav */
      loadDashboard();
    });
  }

  function handleClimateClick(event) {
    var e = event || global.event;
    var target = e.target || e.srcElement;
    var button = findAncestorWithAttr(target, 'data-climate-action');
    if (!button) {
      return;
    }

    var unitId = button.getAttribute('data-climate-id');
    var action = button.getAttribute('data-climate-action');
    var value = button.getAttribute('data-climate-value');
    var unit = findClimateUnitById(unitId);

    if (!unit) {
      return;
    }

    var limits = (DomaciPanel.Config && DomaciPanel.Config.limits) || {};
    var minTemp = typeof limits.climateMinTempC === 'number' ? limits.climateMinTempC : 16;
    var maxTemp = typeof limits.climateMaxTempC === 'number' ? limits.climateMaxTempC : 30;
    var step = typeof limits.climateStepC === 'number' ? limits.climateStepC : 1;
    var command = null;

    if (action === 'tempUp') {
      command = { action: 'targetTemp', value: Math.min(maxTemp, unit.targetTempC + step) };
    } else if (action === 'tempDown') {
      command = { action: 'targetTemp', value: Math.max(minTemp, unit.targetTempC - step) };
    } else if (action === 'power' || action === 'mode' || action === 'fanSpeed') {
      command = { action: action, value: value };
    }

    if (!command) {
      return;
    }

    DomaciPanel.API.sendClimateCommand(unit, command, function (err, result) {
      if (err) {
        DomaciPanel.UI.showClimateNotice(
          'Chyba při komunikaci s jednotkou „' + unit.name + '“: ' + err.message,
          true
        );
        return;
      }

      if (result && result.ok === false) {
        DomaciPanel.UI.showClimateNotice(result.message, false);
        return;
      }

      loadDashboard();
    });
  }

  function handleHeatingClick(event) {
    var e = event || global.event;
    var target = e.target || e.srcElement;

    /* Přepnutí zobrazení rozvrhu Pracovní dny / Víkend (pouze čtení v UI) */
    var scheduleTabBtn = findAncestorWithAttr(target, 'data-schedule-tab');
    console.log('KLIK NA ROZVRH:', target, scheduleTabBtn);
    if (scheduleTabBtn) {
      var nextTab = scheduleTabBtn.getAttribute('data-schedule-tab');
      if (nextTab === 'weekdays' || nextTab === 'weekend') {
        state.scheduleTab = nextTab;
        if (state.snapshot && state.snapshot.heating) {
          DomaciPanel.UI.renderHeating(state.snapshot.heating, state.scheduleTab);
        }
      }
      return;
    }

    var actionBtn = findAncestorWithAttr(target, 'data-heating-action');
    if (!actionBtn || !state.snapshot || !state.snapshot.heating || !state.snapshot.heating.thermostat) {
      return;
    }

    var thermostat = state.snapshot.heating.thermostat;
    var action = actionBtn.getAttribute('data-heating-action');
    var value = actionBtn.getAttribute('data-heating-value');
    var limits = (DomaciPanel.Config && DomaciPanel.Config.limits) || {};
    var minTemp = typeof limits.heatingMinTempC === 'number' ? limits.heatingMinTempC : 12.0;
    var maxTemp = typeof limits.heatingMaxTempC === 'number' ? limits.heatingMaxTempC : 28.0;
    var step = typeof limits.heatingStepC === 'number' ? limits.heatingStepC : 0.5;
    var command = null;

    if (action === 'tempUp') {
      var upVal = Math.round((thermostat.targetTempC + step) * 10) / 10;
      command = { action: 'targetTemp', value: Math.min(maxTemp, upVal) };
    } else if (action === 'tempDown') {
      var downVal = Math.round((thermostat.targetTempC - step) * 10) / 10;
      command = { action: 'targetTemp', value: Math.max(minTemp, downVal) };
    } else if (action === 'power' || action === 'mode' || action === 'schedule') {
      command = { action: action, value: value };
    }

    if (!command) {
      return;
    }

    DomaciPanel.API.sendHeatingCommand(thermostat, command, function (err, result) {
      if (err) {
        DomaciPanel.UI.showHeatingNotice(
          'Chyba při komunikaci s termostatem: ' + err.message,
          true
        );
        return;
      }

            if (result && result.ok === false) {
        DomaciPanel.UI.showHeatingNotice(result.message, false);
        return;
      }

      // Teplotu aktualizujeme ihned po úspěšném příkazu.
      // Home Assistant může vrátit starší hodnotu kvůli zpoždění synchronizace.
      // Okamžitá aktualizace teploty nebo režimu v panelu.
if (command.action === 'targetTemp') {
  thermostat.targetTempC = command.value;
  state.snapshot.heating.thermostat.targetTempC = command.value;

  DomaciPanel.UI.renderHeating(
    state.snapshot.heating,
    state.scheduleTab
  );
  return;
}

if (command.action === 'mode') {
  console.log('PŘEPNUTÍ REŽIMU:', command.value);
  thermostat.mode = command.value;
  state.snapshot.heating.thermostat.mode = command.value;

  DomaciPanel.UI.renderHeating(
    state.snapshot.heating,
    state.scheduleTab
  );
  console.log('REŽIM V PANELU AKTUALIZOVÁN:', thermostat.mode);
  return;
}

      DomaciPanel.API.fetchHeatingData(function (heatingErr, heatingData) {
  if (heatingErr || !heatingData ||
      !heatingData.thermostat || heatingData.isDemo) {
    DomaciPanel.UI.showHeatingNotice(
      'Nepodařilo se obnovit skutečný stav termostatu.',
      true
    );
    return;
  }

  // Zachováme časový rozvrh z původních dat panelu.
  // Home Assistant zatím vrací pouze skutečné údaje termostatu.
  var previousHeating = state.snapshot && state.snapshot.heating;

  if (previousHeating &&
      previousHeating.thermostat &&
      previousHeating.thermostat.schedule) {
    heatingData.thermostat.schedule =
      previousHeating.thermostat.schedule;
  }

  state.snapshot.heating = heatingData;
  DomaciPanel.UI.renderHeating(heatingData, state.scheduleTab);
});

    });
  }

  function startTimers() {
    var config = DomaciPanel.Config;

    updateClockTick();
    state.clockTimerId = setInterval(updateClockTick, config.clockIntervalMs || 1000);

    if (config.refreshIntervalMs && config.refreshIntervalMs > 0) {
      state.refreshTimerId = setInterval(loadDashboard, config.refreshIntervalMs);
    }
  }

  function bindEvents() {
    var navTabs = document.getElementById('nav-tabs');
    var refreshBtn = document.getElementById('btn-refresh');
    var refreshClimateBtn = document.getElementById('btn-refresh-climate');
    var refreshHeatingBtn = document.getElementById('btn-refresh-heating');
    var devicesContainer = document.getElementById('devices-container');
    var climateContainer = document.getElementById('climate-container');
    var heatingContainer = document.getElementById('heating-container');

    addEvent(navTabs, 'click', handleNavClick);
    addEvent(refreshBtn, 'click', loadDashboard);
    addEvent(refreshClimateBtn, 'click', loadDashboard);
    addEvent(refreshHeatingBtn, 'click', loadDashboard);
    addEvent(devicesContainer, 'click', handleDeviceClick);
    addEvent(climateContainer, 'click', handleClimateClick);
    addEvent(heatingContainer, 'click', handleHeatingClick);

    addEvent(global, 'hashchange', function () {
      switchPage(resolveInitialPage(), false);
    });

    /* Obnovení dat při návratu prohlížeče do popředí (pokud zařízení podporuje) */
    addEvent(global, 'focus', function () {
      updateClockTick();
      loadDashboard();
    });
  }

  function init() {
    state.scheduleTab = resolveDefaultScheduleTab();
    bindEvents();
    console.log('DOMÁCÍ PANEL: události připojeny');
    switchPage(resolveInitialPage(), false);
    startTimers();
    /* Automatické načtení a vykreslení obrazovky ihned po načtení stránky */
    loadDashboard();
  }

  DomaciPanel.App = {
    init: init,
    reload: loadDashboard,
    switchPage: switchPage
  };

  global.DomaciPanel = DomaciPanel;

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    init();
  } else {
    addEvent(global, 'load', init);
  }
}(window));
