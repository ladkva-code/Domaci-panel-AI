/* ==========================================================================
   Domácí panel - Ukázková DEMO data pro první vizuální verzi (ES5)
   Obsahuje definované testovací údaje jasně označené jako DEMO.
   ========================================================================== */
(function (global) {
  'use strict';

  var DomaciPanel = global.DomaciPanel || {};

  function createRelativeDate(daysAhead) {
    var date = new Date();
    date.setDate(date.getDate() + daysAhead);
    return date;
  }

  function padTwo(num) {
    return num < 10 ? '0' + num : '' + num;
  }

  function formatShortTime(date) {
    return padTwo(date.getHours()) + ':' + padTwo(date.getMinutes());
  }

  function getDashboardSnapshot() {
    var now = new Date();
    var twoMinutesAgo = new Date(now.getTime() - 2 * 60 * 1000);

    return {
      isDemo: true,
      sourceLabel: 'DEMO – Ukázková data',
      fetchedAt: formatShortTime(now),

      weather: {
        location: 'Venkovní čidlo · DEMO',
        temperatureC: 7.4,
        feelsLikeC: 4.8,
        conditionCode: 'partly-cloudy',
        conditionText: 'Polojasno',
        windSpeedKmh: 14,
        windDirection: 'ZSZ',
        rainProbabilityPct: 20,
        forecast: [
          {
            dateObj: createRelativeDate(1),
            conditionCode: 'partly-cloudy',
            conditionText: 'Polojasno',
            tempMaxC: 9,
            tempMinC: 2,
            rainProbabilityPct: 20,
            windSpeedKmh: 12,
            windDirection: 'Z'
          },
          {
            dateObj: createRelativeDate(2),
            conditionCode: 'rain',
            conditionText: 'Přeháňky',
            tempMaxC: 7,
            tempMinC: 3,
            rainProbabilityPct: 75,
            windSpeedKmh: 22,
            windDirection: 'JZ'
          },
          {
            dateObj: createRelativeDate(3),
            conditionCode: 'cloudy',
            conditionText: 'Zataženo',
            tempMaxC: 6,
            tempMinC: 1,
            rainProbabilityPct: 35,
            windSpeedKmh: 16,
            windDirection: 'SZ'
          },
          {
            dateObj: createRelativeDate(4),
            conditionCode: 'sun',
            conditionText: 'Jasno',
            tempMaxC: 10,
            tempMinC: 0,
            rainProbabilityPct: 10,
            windSpeedKmh: 9,
            windDirection: 'J'
          }
        ]
      },

      /* Připraveno pro libovolný počet budoucích čidel (eWeLink) */
      sensors: [
        {
          id: 'sensor-loznice-1',
          name: 'Ložnice č. 1',
          online: true,
          temperatureC: 22.3,
          humidityPct: 46,
          batteryPct: 86,
          lastUpdated: formatShortTime(twoMinutesAgo),
          isDemo: true
        },
        {
          id: 'sensor-dilna-2',
          name: 'Dílna č. 2',
          online: false,
          temperatureC: null,
          humidityPct: null,
          batteryPct: null,
          lastUpdated: 'Bez signálu',
          isDemo: true
        },
        {
          id: 'sensor-cidlo-3',
          name: 'Čidlo č. 3',
          online: false,
          temperatureC: null,
          humidityPct: null,
          batteryPct: null,
          lastUpdated: 'Bez signálu',
          isDemo: true
        }
      ],

      /* Připraveno pro libovolný počet budoucích chytrých zařízení (eWeLink) */
      devices: [
        {
          id: 'device-zasuvka',
          name: 'Zásuvka',
          subtitle: 'Chytrá zásuvka · DEMO',
          iconType: 'socket',
          online: true,
          powerState: 'off',
          controlReady: false,
          isDemo: true
        },
        {
          id: 'device-svetla-pergola',
          name: 'Světla v pergole',
          subtitle: 'Venkovní osvětlení · DEMO',
          iconType: 'pergola-lights',
          online: true,
          powerState: 'off',
          controlReady: false,
          isDemo: true
        }
      ],

      /* Klimatizace – EWPE Smart (DEMO) */
      climate: getClimateDemoData(),

      /* Topení – Smart Life pokojový termostat a plynový kotel (DEMO) */
      heating: getHeatingDemoData(),

      /* Připravená datová pole pro budoucí rozšíření */
      alerts: [],
      history: null,
      energy: null
    };
  }

  function getClimateDemoData() {
    return {
      provider: 'EWPE Smart',
      isDemo: true,
      units: [
        {
          id: 'ac-obyvak',
          name: 'Klimatizace obývák',
          provider: 'EWPE Smart',
          online: true,
          powerState: 'off',
          currentTempC: 23.1,
          targetTempC: 22,
          mode: 'cool',
          fanSpeed: 'auto',
          controlReady: false,
          isDemo: true
        },
        {
          id: 'ac-loznice',
          name: 'Klimatizace ložnice',
          provider: 'EWPE Smart',
          online: true,
          powerState: 'off',
          currentTempC: 22.3,
          targetTempC: 21,
          mode: 'auto',
          fanSpeed: 'low',
          controlReady: false,
          isDemo: true
        },
        {
          id: 'ac-dilna',
          name: 'Klimatizace dílna',
          provider: 'EWPE Smart',
          online: false,
          powerState: 'off',
          currentTempC: null,
          targetTempC: 20,
          mode: 'heat',
          fanSpeed: 'medium',
          controlReady: false,
          isDemo: true
        }
      ]
    };
  }

  function getHeatingDemoData() {
    return {
      provider: 'Smart Life',
      isDemo: true,
      thermostat: {
        id: 'thermostat-main',
        name: 'Pokojový termostat',
        systemLabel: 'Plynový kotel a ústřední topení',
        provider: 'Smart Life',
        online: true,
        powerState: 'on',
        isHeating: false,
        heatingStateLabel: 'Pohotovost (kotel netopí)',
        currentTempC: 21.4,
        targetTempC: 21.5,
        mode: 'auto',
        controlReady: false,
        isDemo: true,
        schedule: {
          weekdays: [
            { id: 'wd-1', start: '06:00', end: '08:00', label: 'Ráno', targetTempC: 21.5 },
            { id: 'wd-2', start: '08:00', end: '15:30', label: 'Přes den', targetTempC: 19.0 },
            { id: 'wd-3', start: '15:30', end: '22:00', label: 'Večer', targetTempC: 21.5 },
            { id: 'wd-4', start: '22:00', end: '06:00', label: 'Noc', targetTempC: 18.5 }
          ],
          weekend: [
            { id: 'we-1', start: '07:30', end: '12:00', label: 'Dopoledne', targetTempC: 21.5 },
            { id: 'we-2', start: '12:00', end: '17:00', label: 'Odpoledne', targetTempC: 21.0 },
            { id: 'we-3', start: '17:00', end: '22:30', label: 'Večer', targetTempC: 21.5 },
            { id: 'we-4', start: '22:30', end: '07:30', label: 'Noc', targetTempC: 18.5 }
          ]
        }
      }
    };
  }

  function getCamerasDemoData() {
    var configured = (DomaciPanel.Config && DomaciPanel.Config.cameras) || [];
    var out = [];
    var i;

    if (configured.length > 0) {
      for (i = 0; i < configured.length; i++) {
        var c = configured[i];
        out.push({
          id: c.id,
          name: c.name,
          location: c.location || '',
          configured: !!c.configured,
          online: !!c.online,
          streamUrl: c.streamUrl || '',
          snapshotUrl: c.snapshotUrl || '',
          supportsRecording: !!c.supportsRecording
        });
      }
      return out;
    }

    return [
      {
        id: 'cam-vchod',
        name: 'Kamera vchod',
        location: 'Venkovní kamera u vchodu',
        configured: true,
        online: false,
        streamUrl: '',
        snapshotUrl: '',
        supportsRecording: false
      },
      {
        id: 'cam-zahrada',
        name: 'Kamera zahrada',
        location: 'Venkovní kamera na zahradě',
        configured: true,
        online: false,
        streamUrl: '',
        snapshotUrl: '',
        supportsRecording: false
      },
      {
        id: 'cam-nahradni',
        name: 'Kamera (náhradní)',
        location: 'Volná pozice pro další kameru',
        configured: false,
        online: false,
        streamUrl: '',
        snapshotUrl: '',
        supportsRecording: false
      }
    ];
  }

  function formatDateKeyFromDate(date) {
    return date.getFullYear() + '-' + padTwo(date.getMonth() + 1) + '-' + padTwo(date.getDate());
  }

  function getMusicFallbackData() {
    return {
      isDemo: false,
      haConnected: false,
      spotify: null,
      activeTargetKey: null,
      targets: [],
      discoveryMeta: {
        totalMediaPlayers: 0,
        spotifyMatchedBy: 'none',
        spotifyConfiguredEntityId: null
      },
      allPlayers: []
    };
  }

  function makeDemoCalendarEvent(id, daysOffset, startTime, endTime, summary, location, allDay) {
    var d = createRelativeDate(daysOffset);
    var dateKey = formatDateKeyFromDate(d);
    var startMs;
    var endMs;

    if (allDay) {
      startMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
      endMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
    } else {
      var sParts = startTime.split(':');
      var eParts = endTime.split(':');
      startMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), parseInt(sParts[0], 10), parseInt(sParts[1], 10), 0, 0).getTime();
      endMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), parseInt(eParts[0], 10), parseInt(eParts[1], 10), 0, 0).getTime();
    }

    return {
      id: id,
      dedupeKey: id,
      calendarId: '',
      calendarName: 'Google Kalendář · DEMO',
      summary: summary,
      location: location || '',
      allDay: !!allDay,
      startDateKey: dateKey,
      endDateKey: dateKey,
      startIso: dateKey,
      endIso: dateKey,
      startTime: allDay ? '' : startTime,
      endTime: allDay ? '' : endTime,
      startMs: startMs,
      endMs: endMs
    };
  }

  function getCalendarFallbackData(year, month) {
    var now = new Date();
    var y = typeof year === 'number' ? year : now.getFullYear();
    var m = typeof month === 'number' ? month : (now.getMonth() + 1);
    var todayKey = formatDateKeyFromDate(now);

    var demoEvents = [
      makeDemoCalendarEvent('demo-cal-1', 0, '09:30', '10:30', 'Kontrola u lékaře (DEMO)', 'Hranice', false),
      makeDemoCalendarEvent('demo-cal-2', 0, '16:00', '17:00', 'Servis kotle – připomínka (DEMO)', 'Doma', false),
      makeDemoCalendarEvent('demo-cal-3', 1, '', '', 'Svoz komunálního odpadu (DEMO)', '', true),
      makeDemoCalendarEvent('demo-cal-4', 2, '14:00', '15:30', 'Rodinná návštěva (DEMO)', 'Obývák', false),
      makeDemoCalendarEvent('demo-cal-5', 5, '18:00', '19:30', 'Večeře s přáteli (DEMO)', '', false),
      makeDemoCalendarEvent('demo-cal-6', 8, '10:00', '11:00', 'Technická kontrola auta (DEMO)', '', false)
    ];

    var todayEvents = [];
    var i;
    for (i = 0; i < demoEvents.length; i++) {
      if (demoEvents[i].startDateKey === todayKey) {
        todayEvents.push(demoEvents[i]);
      }
    }

    return {
      isDemo: true,
      haConnected: false,
      year: y,
      month: m,
      todayKey: todayKey,
      calendars: [
        { entityId: '', name: 'Google Kalendář · DEMO' }
      ],
      events: demoEvents,
      todayEvents: todayEvents,
      upcomingEvents: demoEvents
    };
  }

  DomaciPanel.DemoData = {
    getDashboardSnapshot: getDashboardSnapshot,
    getClimateDemoData: getClimateDemoData,
    getHeatingDemoData: getHeatingDemoData,
    getCamerasDemoData: getCamerasDemoData,
    getMusicFallbackData: getMusicFallbackData,
    getCalendarFallbackData: getCalendarFallbackData
  };

  global.DomaciPanel = DomaciPanel;
}(window));


