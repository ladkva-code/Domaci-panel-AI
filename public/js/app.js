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
    music: {
      data: null,
      selectedTargetKey: null,
      isBusy: false
    },
    spotify: {
      loaded: false,
      configured: false,
      authenticated: false,
      redirectUri: '',
      user: null,
      player: null,
      playlists: [],
      recentTracks: [],
      libraryLoaded: false,
      activeTab: 'playlists',
      searchQuery: '',
      searchResults: null,
      isSearching: false,
      isBusy: false,
      loadError: ''
    },
    calendar: {
      year: (new Date()).getFullYear(),
      month: (new Date()).getMonth() + 1,
      selectedDateKey: null,
      data: null,
      ttsStatus: null,
      isLoading: false
    },
    isLoading: false,
    clockTimerId: null,
    refreshTimerId: null,
    spotifyTimerId: null
  };

  var VALID_PAGES = {
    overview: true,
    climate: true,
    heating: true,
    music: true,
    calendar: true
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
    if (hash === 'hudba' || hash === 'music') {
      return 'music';
    }
    if (hash === 'kalendar' || hash === 'calendar') {
      return 'calendar';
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

  function getTodayDateKey() {
    var now = new Date();
    return now.getFullYear() + '-' + padTwoDigits(now.getMonth() + 1) + '-' + padTwoDigits(now.getDate());
  }

  function switchPage(pageKey, updateHash) {
    if (!VALID_PAGES[pageKey]) {
      pageKey = 'overview';
    }
    state.activePage = pageKey;
    DomaciPanel.UI.setActivePage(pageKey);

    if (pageKey === 'music') {
      loadMusic();
    } else if (pageKey === 'calendar') {
      loadCalendar();
    }

    if (updateHash && global.location) {
      var hashMap = {
        overview: 'prehled',
        climate: 'klimatizace',
        heating: 'topeni',
        music: 'hudba',
        calendar: 'kalendar'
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

      if (state.activePage === 'music') {
        loadMusic();
      } else if (state.activePage === 'calendar') {
        loadCalendar();
      }
    });
  }

  /* ========================================================================
     STRÁNKA HUDBA – Spotify Web API + OAuth a reproduktory z Home Assistantu
     ======================================================================== */
  function renderMusicView(skipIfTyping) {
    if (skipIfTyping && document.activeElement && document.activeElement.id === 'spotify-search-input') {
      return;
    }
    DomaciPanel.UI.renderMusic(
      state.music.data,
      state.music.selectedTargetKey,
      state.music.isBusy,
      state.spotify
    );
  }

  function loadSpotifyLibrary() {
    if (!DomaciPanel.API || typeof DomaciPanel.API.fetchSpotifyPlaylists !== 'function') {
      return;
    }
    if (!state.spotify.authenticated) {
      return;
    }
    DomaciPanel.API.fetchSpotifyPlaylists(function (err, data) {
      if (err || !data) {
        return;
      }
      state.spotify.playlists = data.playlists || [];
      state.spotify.recentTracks = data.recentTracks || [];
      state.spotify.libraryLoaded = true;
      renderMusicView(true);
    });
  }

  function loadSpotifyPlayer(isBackgroundPoll) {
    if (!DomaciPanel.API || typeof DomaciPanel.API.fetchSpotifyPlayer !== 'function') {
      return;
    }
    DomaciPanel.API.fetchSpotifyPlayer(function (err, data) {
      if (err || !data) {
        if (!isBackgroundPoll && typeof DomaciPanel.API.fetchSpotifyStatus === 'function') {
          DomaciPanel.API.fetchSpotifyStatus(function (sErr, st) {
            if (!sErr && st) {
              state.spotify.loaded = true;
              state.spotify.configured = !!st.configured;
              state.spotify.authenticated = !!st.authenticated;
              state.spotify.redirectUri = st.redirectUri || '';
              state.spotify.user = st.user || null;
              state.spotify.loadError = st.loadError || '';
              renderMusicView(false);
            }
          });
        }
        return;
      }

      var wasAuthenticated = state.spotify.authenticated;
      state.spotify.loaded = true;
      state.spotify.configured = data.configured !== false;
      state.spotify.authenticated = data.authenticated === true;
      state.spotify.redirectUri = data.redirectUri || state.spotify.redirectUri;
      state.spotify.user = data.user || state.spotify.user;
      state.spotify.loadError = '';

      if (state.spotify.authenticated) {
        state.spotify.player = {
          isPlaying: data.isPlaying === true,
          progressMs: data.progressMs || 0,
          shuffleState: data.shuffleState === true,
          repeatState: data.repeatState || 'off',
          track: data.track || null,
          activeDevice: data.activeDevice || null,
          devices: data.devices || []
        };
        if (!state.spotify.libraryLoaded || !wasAuthenticated) {
          loadSpotifyLibrary();
        }
      } else {
        state.spotify.player = null;
        state.spotify.playlists = [];
        state.spotify.recentTracks = [];
        state.spotify.libraryLoaded = false;
      }

      renderMusicView(!!isBackgroundPoll);
    });
  }

  function loadMusic() {
    loadSpotifyPlayer(false);

    if (!DomaciPanel.API || typeof DomaciPanel.API.fetchMusicData !== 'function') {
      return;
    }

    DomaciPanel.API.fetchMusicData(function (err, data) {
      if (err || !data) {
        DomaciPanel.UI.showMusicNotice('Nepodařilo se načíst stav přehrávačů.', true);
        return;
      }

      state.music.data = data;
      if (!state.music.selectedTargetKey && data.activeTargetKey) {
        state.music.selectedTargetKey = data.activeTargetKey;
      }
      renderMusicView(false);
    });
  }

  function isAllowedOAuthOrigin(origin) {
    if (!origin || typeof origin !== 'string') {
      return false;
    }
    if (global.location && origin === global.location.origin) {
      return true;
    }
    if (origin.length >= 8 && origin.slice(-8) === '.run.app') {
      return true;
    }
    if (origin.indexOf('http://127.0.0.1') === 0 || origin.indexOf('http://localhost') === 0) {
      return true;
    }
    return false;
  }

  function handleSpotifyOAuthMessage(event) {
    var e = event || global.event;
    if (!e || !e.data || !isAllowedOAuthOrigin(e.origin)) {
      return;
    }
    if (e.data.type === 'SPOTIFY_OAUTH_SUCCESS') {
      state.spotify.libraryLoaded = false;
      DomaciPanel.UI.showMusicNotice('Účet Spotify byl úspěšně připojen.', false);
      loadSpotifyPlayer(false);
      return;
    }
    if (e.data.type === 'SPOTIFY_OAUTH_ERROR') {
      DomaciPanel.UI.showMusicNotice(
        e.data.error || 'Přihlášení ke Spotify se nezdařilo.',
        true
      );
    }
  }

  function startSpotifyConnectFlow() {
    if (!DomaciPanel.API || typeof DomaciPanel.API.fetchSpotifyAuthUrl !== 'function') {
      return;
    }
    state.spotify.isBusy = true;
    renderMusicView(false);

    DomaciPanel.API.fetchSpotifyAuthUrl(function (err, data) {
      state.spotify.isBusy = false;
      renderMusicView(false);

      if (err || !data || !data.url) {
        DomaciPanel.UI.showMusicNotice(
          (err && err.message) || 'Nepodařilo se spustit přihlášení ke Spotify.',
          true
        );
        return;
      }

      /* OAuth popup musí otevřít přímo autorizační URL Spotify (accounts.spotify.com) */
      var authWindow = global.open(
        data.url,
        'spotify_oauth_popup',
        'width=520,height=700,resizable=yes,scrollbars=yes'
      );

      if (!authWindow) {
        DomaciPanel.UI.showMusicNotice(
          'Prohlížeč zablokoval přihlašovací okno Spotify. Povolte vyskakovací okna pro tuto stránku a zkuste to znovu.',
          true
        );
      }
    });
  }

  function runSpotifyCommand(payload) {
    if (state.spotify.isBusy) {
      return;
    }
    state.spotify.isBusy = true;
    renderMusicView(false);

    DomaciPanel.API.sendSpotifyCommand(payload, function (err, result) {
      state.spotify.isBusy = false;

      if (err) {
        DomaciPanel.UI.showMusicNotice('Chyba Spotify: ' + err.message, true);
        renderMusicView(false);
        return;
      }

      if (result && result.ok === false) {
        DomaciPanel.UI.showMusicNotice(result.message, true);
        renderMusicView(false);
        return;
      }

      if (result && result.message) {
        DomaciPanel.UI.showMusicNotice(result.message, false);
      }

      setTimeout(function () {
        loadSpotifyPlayer(false);
      }, 450);
    });
  }

  function handleSpotifyAction(btn) {
    var action = btn.getAttribute('data-spotify-action');
    if (!action) {
      return;
    }

    if (action === 'connect') {
      startSpotifyConnectFlow();
      return;
    }

    if (action === 'logout') {
      if (state.spotify.isBusy) {
        return;
      }
      state.spotify.isBusy = true;
      renderMusicView(false);
      DomaciPanel.API.logoutSpotify(function (err, result) {
        state.spotify.isBusy = false;
        state.spotify.authenticated = false;
        state.spotify.user = null;
        state.spotify.player = null;
        state.spotify.playlists = [];
        state.spotify.recentTracks = [];
        state.spotify.searchResults = null;
        state.spotify.libraryLoaded = false;
        DomaciPanel.UI.showMusicNotice(
          err ? ('Chyba odpojení: ' + err.message) : ((result && result.message) || 'Účet Spotify byl odpojen.'),
          !!err
        );
        renderMusicView(false);
      });
      return;
    }

    var player = state.spotify.player || {};
    var activeDevice = player.activeDevice || null;
    var activeDeviceId = activeDevice && activeDevice.id ? activeDevice.id : undefined;

    if (action === 'playPause') {
      runSpotifyCommand({
        action: player.isPlaying ? 'pause' : 'play',
        deviceId: activeDeviceId
      });
      return;
    }

    if (action === 'previous' || action === 'next') {
      runSpotifyCommand({
        action: action,
        deviceId: activeDeviceId
      });
      return;
    }

    if (action === 'shuffle') {
      runSpotifyCommand({
        action: 'shuffle',
        value: !player.shuffleState,
        deviceId: activeDeviceId
      });
      return;
    }

    if (action === 'repeat') {
      var curRep = player.repeatState || 'off';
      var nextRep = curRep === 'off' ? 'context' : (curRep === 'context' ? 'track' : 'off');
      runSpotifyCommand({
        action: 'repeat',
        value: nextRep,
        deviceId: activeDeviceId
      });
      return;
    }

    if (action === 'volumeDown' || action === 'volumeUp') {
      var currentVol = (activeDevice && typeof activeDevice.volumePct === 'number') ? activeDevice.volumePct : 50;
      var delta = action === 'volumeUp' ? 5 : -5;
      var nextVol = Math.max(0, Math.min(100, currentVol + delta));
      runSpotifyCommand({
        action: 'volume',
        value: nextVol,
        deviceId: activeDeviceId
      });
      return;
    }

    if (action === 'transfer') {
      var targetDeviceId = btn.getAttribute('data-spotify-device-id');
      if (targetDeviceId) {
        runSpotifyCommand({
          action: 'transfer',
          deviceId: targetDeviceId,
          play: true
        });
      }
      return;
    }

    if (action === 'playContext') {
      var ctxUri = btn.getAttribute('data-spotify-uri');
      if (ctxUri) {
        runSpotifyCommand({
          action: 'play',
          contextUri: ctxUri,
          deviceId: activeDeviceId
        });
      }
      return;
    }

    if (action === 'playTrack') {
      var trUri = btn.getAttribute('data-spotify-uri');
      if (trUri) {
        runSpotifyCommand({
          action: 'play',
          trackUri: trUri,
          deviceId: activeDeviceId
        });
      }
    }
  }

  function handleMusicSubmit(event) {
    var e = event || global.event;
    var target = e.target || e.srcElement;
    var form = findAncestorWithAttr(target, 'data-spotify-search');
    if (!form) {
      return;
    }
    if (e.preventDefault) {
      e.preventDefault();
    } else {
      e.returnValue = false;
    }

    var input = document.getElementById('spotify-search-input');
    var query = input && typeof input.value === 'string' ? input.value.replace(/^\s+|\s+$/g, '') : '';
    state.spotify.searchQuery = query;

    if (!query) {
      DomaciPanel.UI.showMusicNotice('Zadejte název skladby, interpreta nebo alba.', false);
      return;
    }

    state.spotify.isSearching = true;
    renderMusicView(false);

    DomaciPanel.API.searchSpotify(query, function (err, data) {
      state.spotify.isSearching = false;
      if (err || !data) {
        DomaciPanel.UI.showMusicNotice(
          (err && err.message) || 'Vyhledávání ve Spotify se nezdařilo.',
          true
        );
        renderMusicView(false);
        return;
      }
      state.spotify.searchResults = data;
      renderMusicView(false);
    });
  }

  function handleMusicClick(event) {
    var e = event || global.event;
    var target = e.target || e.srcElement;

    var tabBtn = findAncestorWithAttr(target, 'data-spotify-tab');
    if (tabBtn) {
      var nextTab = tabBtn.getAttribute('data-spotify-tab');
      if (nextTab && nextTab !== state.spotify.activeTab) {
        state.spotify.activeTab = nextTab;
        if ((nextTab === 'playlists' || nextTab === 'recent') && !state.spotify.libraryLoaded) {
          loadSpotifyLibrary();
        }
        renderMusicView(false);
      }
      return;
    }

    var spotifyBtn = findAncestorWithAttr(target, 'data-spotify-action');
    if (spotifyBtn && !spotifyBtn.disabled) {
      handleSpotifyAction(spotifyBtn);
      return;
    }

    var btn = findAncestorWithAttr(target, 'data-music-action');
    if (!btn || btn.disabled) {
      return;
    }

    var action = btn.getAttribute('data-music-action');
    var entityId = btn.getAttribute('data-music-entity');
    var targetKey = btn.getAttribute('data-music-target-key');

    if (action === 'selectTarget') {
      if (targetKey) {
        state.music.selectedTargetKey = targetKey;
        renderMusicView(false);
      }
      return;
    }

    if (!state.music.data || state.music.data.haConnected !== true) {
      DomaciPanel.UI.showMusicNotice('Home Assistant není připojen. Ovládání není dostupné.', true);
      return;
    }

    if (state.music.isBusy) {
      return;
    }

    var commandAction = action;
    var commandValue;

    if (!entityId) {
      DomaciPanel.UI.showMusicNotice('Zařízení není v Home Assistantu dostupné.', true);
      return;
    }

    state.music.isBusy = true;
    renderMusicView(false);

    DomaciPanel.API.sendMusicCommand(entityId, commandAction, commandValue, function (err, result) {
      state.music.isBusy = false;

      if (err) {
        DomaciPanel.UI.showMusicNotice('Chyba ovládání hudby: ' + err.message, true);
        renderMusicView(false);
        return;
      }

      if (result && result.ok === false) {
        DomaciPanel.UI.showMusicNotice(result.message, false);
        renderMusicView(false);
        return;
      }

      if (result && result.message) {
        DomaciPanel.UI.showMusicNotice(result.message, false);
      }

      /* Krátká pauza pro synchronizaci stavu v HA a následné obnovení */
      setTimeout(loadMusic, 450);
    });
  }

  /* ========================================================================
     STRÁNKA KALENDÁŘ – Měsíční přehled (jen pro čtení) + stav TTS
     ======================================================================== */
  function loadCalendar() {
    if (!DomaciPanel.API || typeof DomaciPanel.API.fetchCalendarData !== 'function') {
      return;
    }
    if (!state.calendar.selectedDateKey) {
      state.calendar.selectedDateKey = getTodayDateKey();
    }

    var reqYear = state.calendar.year;
    var reqMonth = state.calendar.month;

    DomaciPanel.API.fetchCalendarData(reqYear, reqMonth, function (err, data) {
      if (!err && data) {
        state.calendar.data = data;
      }
      DomaciPanel.UI.renderCalendar(state.calendar.data, state.calendar, state.calendar.ttsStatus);
    });

    if (typeof DomaciPanel.API.fetchCalendarTtsStatus === 'function') {
      DomaciPanel.API.fetchCalendarTtsStatus(function (ttsErr, ttsData) {
        if (!ttsErr && ttsData) {
          state.calendar.ttsStatus = ttsData;
          DomaciPanel.UI.renderCalendar(state.calendar.data, state.calendar, state.calendar.ttsStatus);
        }
      });
    }
  }

  function handleCalendarClick(event) {
    var e = event || global.event;
    var target = e.target || e.srcElement;
    var el = findAncestorWithAttr(target, 'data-cal-action');
    if (!el) {
      return;
    }

    var action = el.getAttribute('data-cal-action');

    if (action === 'prevMonth') {
      state.calendar.month -= 1;
      if (state.calendar.month < 1) {
        state.calendar.month = 12;
        state.calendar.year -= 1;
      }
      loadCalendar();
      return;
    }

    if (action === 'nextMonth') {
      state.calendar.month += 1;
      if (state.calendar.month > 12) {
        state.calendar.month = 1;
        state.calendar.year += 1;
      }
      loadCalendar();
      return;
    }

    if (action === 'goToday') {
      var now = new Date();
      state.calendar.year = now.getFullYear();
      state.calendar.month = now.getMonth() + 1;
      state.calendar.selectedDateKey = getTodayDateKey();
      loadCalendar();
      return;
    }

    if (action === 'selectDay') {
      var dateKey = el.getAttribute('data-cal-date');
      if (dateKey) {
        state.calendar.selectedDateKey = dateKey;
        DomaciPanel.UI.renderCalendar(state.calendar.data, state.calendar, state.calendar.ttsStatus);
      }
      return;
    }

    if (action === 'testTts') {
      DomaciPanel.API.sendCalendarTtsTest(function (err, result) {
        if (err) {
          DomaciPanel.UI.showCalendarNotice('Chyba testovacího hlášení: ' + err.message, true);
          return;
        }
        DomaciPanel.UI.showCalendarNotice(
          (result && result.message) || 'Testovací hlášení bylo odesláno.',
          !(result && result.ok)
        );
      });
    }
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

    /* Živá synchronizace přehrávání Spotify každých 10 s, když je otevřena stránka Hudba */
    state.spotifyTimerId = setInterval(function () {
      if (state.activePage === 'music' && state.spotify.authenticated && !state.spotify.isBusy) {
        loadSpotifyPlayer(true);
      }
    }, 10000);
  }

  function bindEvents() {
    var navTabs = document.getElementById('nav-tabs');
    var refreshBtn = document.getElementById('btn-refresh');
    var refreshClimateBtn = document.getElementById('btn-refresh-climate');
    var refreshHeatingBtn = document.getElementById('btn-refresh-heating');
    var refreshMusicBtn = document.getElementById('btn-refresh-music');
    var refreshCalendarBtn = document.getElementById('btn-refresh-calendar');
    var devicesContainer = document.getElementById('devices-container');
    var climateContainer = document.getElementById('climate-container');
    var heatingContainer = document.getElementById('heating-container');
    var musicContainer = document.getElementById('music-container');
    var calendarContainer = document.getElementById('calendar-container');
    var cameraModalContainer = document.getElementById('camera-modal-container');

    addEvent(navTabs, 'click', handleNavClick);
    addEvent(refreshBtn, 'click', loadDashboard);
    addEvent(refreshClimateBtn, 'click', loadDashboard);
    addEvent(refreshHeatingBtn, 'click', loadDashboard);
    addEvent(refreshMusicBtn, 'click', loadMusic);
    addEvent(refreshCalendarBtn, 'click', loadCalendar);
    addEvent(devicesContainer, 'click', handleDeviceClick);
    addEvent(climateContainer, 'click', handleClimateClick);
    addEvent(heatingContainer, 'click', handleHeatingClick);
    addEvent(musicContainer, 'click', handleMusicClick);
    addEvent(musicContainer, 'submit', handleMusicSubmit);
    addEvent(calendarContainer, 'click', handleCalendarClick);
    addEvent(cameraModalContainer, 'click', handleCameraModalClick);
    addEvent(global, 'message', handleSpotifyOAuthMessage);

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
    state.calendar.selectedDateKey = getTodayDateKey();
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
