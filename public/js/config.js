/* ==========================================================================
   Domácí panel - Konfigurace aplikace (ES5)
   POZNÁMKA K BEZPEČNOSTI:
   Přístupové údaje, hesla ani API tokeny (eWeLink, počasí) se NIKDY nesmí
   ukládat do klientského JavaScriptu. Budoucí komunikace poběží výhradně
   přes zabezpečenou serverovou část (např. na Synology DS416j).
   ========================================================================== */
(function (global) {
  'use strict';

  var DomaciPanel = global.DomaciPanel || {};

  DomaciPanel.Config = {
    appName: 'Domácí panel',

    /* Přepínač testovacího režimu (true = pouze ukázková DEMO data) */
    demoMode: true,

    /* Intervaly automatického obnovování (v milisekundách) */
    clockIntervalMs: 1000,
    refreshIntervalMs: 60000,
    requestTimeoutMs: 10000,

    /* Výchozí stránka při otevření panelu */
    defaultPage: 'overview',

    /* Počet čidel a klimatizací na jeden řádek v horizontálním rozložení */
    sensorsPerRow: 3,
    climatePerRow: 3,

    /* Stav integrací – bez přístupových údajů v klientovi (vše poběží přes backend) */
    providers: {
      ewelink: {
        name: 'eWeLink',
        connected: false,
        demoMode: true
      },
      ewpeSmart: {
        name: 'EWPE Smart',
        connected: false,
        demoMode: true
      },
      smartLife: {
        name: 'Smart Life',
        connected: false,
        demoMode: true
      },
      weather: {
        name: 'Počasí API',
        connected: false,
        demoMode: true
      }
    },

    /* Připravené koncové body budoucí serverové vrstvy na Synology DS416j */
    endpoints: {
      dashboard: '/api/dashboard',
      sensors: '/api/sensors',
      weather: '/api/weather',
      devices: '/api/devices',
      deviceCommand: '/api/devices/{id}/command',
      history: '/api/history',
      energy: '/api/energy',

      /* Oddělené koncové body podle poskytovatelů */
      ewelinkSensors: '/api/ewelink/sensors',
      ewelinkDevices: '/api/ewelink/devices',
      ewelinkCommand: '/api/ewelink/devices/{id}/command',

      ewpeUnits: '/api/ewpe/units',
      ewpeCommand: '/api/ewpe/units/{id}/command',

      smartLifeThermostat: '/api/smartlife/thermostat',
      smartLifeCommand: '/api/smartlife/thermostat/command',
      smartLifeSchedule: '/api/smartlife/thermostat/schedule'
    },

    /* Připravené limity pro budoucí upozornění na teplotu a vlhkost */
    thresholds: {
      minTempC: 16.0,
      maxTempC: 27.5,
      minHumidityPct: 30,
      maxHumidityPct: 65
    },

    /* Limity nastavení teploty pro klimatizace a termostat */
    limits: {
      climateMinTempC: 16,
      climateMaxTempC: 30,
      climateStepC: 1,
      heatingMinTempC: 12.0,
      heatingMaxTempC: 28.0,
      heatingStepC: 0.5
    },

    /* Připravené sloty pro venkovní kamery na stránce Topení + kamery */
    cameras: [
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
    ],

    /* Připravené příznaky pro budoucí rozšiřující moduly */
    extensions: {
      alertsEnabled: true,
      historyEnabled: false,
      energyEnabled: false
    }
  };

  global.DomaciPanel = DomaciPanel;
}(window));
