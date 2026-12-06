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
    camerasState: {
      cameras: [],
      runtime: {}
    },
    cameraModal: {
      open: false,
      mode: 'fullscreen',
      cameraId: null
    },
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

  function initCamerasList() {
    if (DomaciPanel.DemoData && typeof DomaciPanel.DemoData.getCamerasDemoData === 'function') {
      state.camerasState.cameras = DomaciPanel.DemoData.getCamerasDemoData();
    } else if (DomaciPanel.Config && DomaciPanel.Config.cameras) {
      state.camerasState.cameras = DomaciPanel.Config.cameras.slice(0);
    } else {
      state.camerasState.cameras = [];
    }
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
      DomaciPanel.UI.renderDashboard(snapshot, {
        camerasState: state.camerasState
      });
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

  /* ========================================================================
     OVLÁDÁNÍ KAMER NA STRÁNCE TOPENÍ + KAMERY (čistý ES5)
     ======================================================================== */
  function padTwoDigits(num) {
    return num < 10 ? ('0' + num) : String(num);
  }

  function formatCurrentCameraStamp() {
    var now = new Date();
    return padTwoDigits(now.getDate()) + '.' +
      padTwoDigits(now.getMonth() + 1) + '.' +
      now.getFullYear() + '  ' +
      padTwoDigits(now.getHours()) + ':' +
      padTwoDigits(now.getMinutes()) + ':' +
      padTwoDigits(now.getSeconds());
  }

  function findCameraById(cameraId) {
    var list = state.camerasState.cameras || [];
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === cameraId) {
        return list[i];
      }
    }
    return null;
  }

  function ensureCameraRuntime(cameraId) {
    if (!state.camerasState.runtime[cameraId]) {
      state.camerasState.runtime[cameraId] = {
        paused: false,
        pausedAt: '',
        recording: false
      };
    }
    return state.camerasState.runtime[cameraId];
  }

  function rerenderHeatingAndCameraModal() {
    if (state.snapshot && state.snapshot.heating) {
      DomaciPanel.UI.renderHeating(state.snapshot.heating, state.camerasState);
    }
    if (state.cameraModal.open) {
      DomaciPanel.UI.renderCameraModal(
        state.cameraModal,
        state.camerasState.cameras,
        state.camerasState.runtime
      );
    }
  }

  function closeCameraModal() {
    state.cameraModal.open = false;
    state.cameraModal.cameraId = null;
    DomaciPanel.UI.renderCameraModal(
      state.cameraModal,
      state.camerasState.cameras,
      state.camerasState.runtime
    );
  }

  function handleCameraAction(cameraId, action) {
    var camera = findCameraById(cameraId);

    if (action === 'addCamera') {
      state.cameraModal.open = true;
      state.cameraModal.mode = 'add';
      state.cameraModal.cameraId = cameraId;
      DomaciPanel.UI.renderCameraModal(
        state.cameraModal,
        state.camerasState.cameras,
        state.camerasState.runtime
      );
      return;
    }

    if (!camera) {
      return;
    }

    var runtime = ensureCameraRuntime(camera.id);

    if (action === 'fullscreen') {
      state.cameraModal.open = true;
      state.cameraModal.mode = 'fullscreen';
      state.cameraModal.cameraId = camera.id;
      DomaciPanel.UI.renderCameraModal(
        state.cameraModal,
        state.camerasState.cameras,
        state.camerasState.runtime
      );
      return;
    }

    if (action === 'togglePause') {
      runtime.paused = !runtime.paused;
      runtime.pausedAt = runtime.paused ? formatCurrentCameraStamp() : '';
      rerenderHeatingAndCameraModal();
      DomaciPanel.UI.showHeatingNotice(
        camera.name + ': ' + (runtime.paused ? 'obraz pozastaven.' : 'obnoven živý náhled.'),
        false
      );
      return;
    }

    if (action === 'snapshot') {
      if (camera.snapshotUrl && camera.online) {
        var link = document.createElement('a');
        link.href = camera.snapshotUrl;
        link.setAttribute('download', camera.id + '-snimek.jpg');
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        DomaciPanel.UI.showHeatingNotice(
          camera.name + ': pořízen snímek z kamery.',
          false
        );
      } else {
        DomaciPanel.UI.showHeatingNotice(
          camera.name + ': pořízení snímku bude dostupné po připojení živého obrazu kamery.',
          false
        );
      }
      return;
    }

    if (action === 'toggleRecord') {
      if (!camera.supportsRecording) {
        DomaciPanel.UI.showHeatingNotice(
          camera.name + ': nahrávání není u této kamery aktivováno (bude dostupné po připojení podporované kamery).',
          false
        );
        return;
      }
      runtime.recording = !runtime.recording;
      rerenderHeatingAndCameraModal();
      DomaciPanel.UI.showHeatingNotice(
        camera.name + ': ' + (runtime.recording ? 'nahrávání spuštěno.' : 'nahrávání zastaveno.'),
        false
      );
    }
  }

  function handleCameraModalClick(event) {
    if (!state.cameraModal.open) {
      return;
    }
    var e = event || global.event;
    var target = e.target || e.srcElement;

    if (target && target.id === 'camera-modal-container') {
      closeCameraModal();
      return;
    }

    var closeBtn = findAncestorWithAttr(target, 'data-camera-modal-action');
    if (closeBtn && closeBtn.getAttribute('data-camera-modal-action') === 'close') {
      closeCameraModal();
      return;
    }

    var camBtn = findAncestorWithAttr(target, 'data-camera-action');
    if (camBtn) {
      handleCameraAction(
        camBtn.getAttribute('data-camera-id'),
        camBtn.getAttribute('data-camera-action')
      );
    }
  }

  function handleHeatingClick(event) {
    var e = event || global.event;
    var target = e.target || e.srcElement;

    /* Ovládací prvky kamer v mřížce 2x2 */
    var cameraBtn = findAncestorWithAttr(target, 'data-camera-action');
    if (cameraBtn) {
      handleCameraAction(
        cameraBtn.getAttribute('data-camera-id'),
        cameraBtn.getAttribute('data-camera-action')
      );
      return;
    }

    /* Stávající ovládání pokojového termostatu přes Home Assistant (beze změny logiky) */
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
    } else if (action === 'power' || action === 'mode') {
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

      // Teplotu nebo režim aktualizujeme ihned po úspěšném příkazu.
      // Home Assistant může vrátit starší hodnotu kvůli zpoždění synchronizace.
      if (command.action === 'targetTemp') {
        thermostat.targetTempC = command.value;
        state.snapshot.heating.thermostat.targetTempC = command.value;

        DomaciPanel.UI.renderHeating(
          state.snapshot.heating,
          state.camerasState
        );
        return;
      }

      if (command.action === 'mode') {
        thermostat.mode = command.value;
        state.snapshot.heating.thermostat.mode = command.value;

        DomaciPanel.UI.renderHeating(
          state.snapshot.heating,
          state.camerasState
        );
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

        state.snapshot.heating = heatingData;
        DomaciPanel.UI.renderHeating(heatingData, state.camerasState);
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
    var cameraModalContainer = document.getElementById('camera-modal-container');

    addEvent(navTabs, 'click', handleNavClick);
    addEvent(refreshBtn, 'click', loadDashboard);
    addEvent(refreshClimateBtn, 'click', loadDashboard);
    addEvent(refreshHeatingBtn, 'click', loadDashboard);
    addEvent(devicesContainer, 'click', handleDeviceClick);
    addEvent(climateContainer, 'click', handleClimateClick);
    addEvent(heatingContainer, 'click', handleHeatingClick);
    addEvent(cameraModalContainer, 'click', handleCameraModalClick);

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
    initCamerasList();
    bindEvents();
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
