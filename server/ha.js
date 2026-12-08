
import express from 'express';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import {
  loadHeatingSchedule,
  updateHeatingSchedule
} from './heating-schedule.js';
import {
  isValidMediaPlayerEntityId,
  discoverMusicEntities,
  buildMusicCommandPayload,
  resolveSafeArtworkTarget
} from './music.js';
import {
  getSpotifyStatus,
  createSpotifyAuthUrl,
  exchangeSpotifyAuthCode,
  clearStoredSpotifyTokens,
  fetchSpotifyPlayerState,
  fetchSpotifyLibrary,
  searchSpotifyCatalog,
  executeSpotifyCommand,
  renderOAuthCallbackHtml
} from './spotify.js';
import {
  buildCalendarFetchWindow,
  filterConfiguredCalendars,
  normalizeCalendarEvents,
  buildCalendarViewModel,
  getTtsConfigFromEnv,
  discoverTtsCapabilities,
  loadTtsAnnouncedState,
  saveTtsAnnouncedState,
  evaluateDueReminders,
  buildHaTtsServiceCall
} from './calendar-tts.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const app = express();
app.use(express.json());

const HA_URL = (process.env.HA_URL || '').trim().replace(/\/+$/, '');
const HA_TOKEN = (process.env.HA_TOKEN || '').trim();
const HA_CONFIGURED = Boolean(
  HA_URL &&
  HA_TOKEN &&
  HA_TOKEN !== 'VLOZIT_VLASTNI_TOKEN'
);

if (!HA_CONFIGURED) {
  console.log('Domácí panel backend běží v DEMO režimu (HA_URL / HA_TOKEN nejsou nastaveny v lokálním .env).');
}

// Naše tři klimatizace v Home Assistantu
const CLIMATE_UNITS = [
  { id: 'climate.9424b80b52db', name: 'Klimatizace ložnice' },
  { id: 'climate.obyvak_klimatizace', name: 'Klimatizace obývák' },
  { id: 'climate.pracovna_9424b80b5596', name: 'Klimatizace pracovna' }
];

// Naše tři teplotní a vlhkostní čidla
const SENSOR_UNITS = [
  {
    id: 'pergola',
    name: 'Pergola',
    temperature: 'sensor.pergola_teplota_pergola_temperature',
    humidity: 'sensor.c_3_sonoff_a48006c241_humidity',
    battery: 'sensor.c_3_sonoff_a48006c241_battery'
  },
  {
    id: 'pracovna',
    name: 'Pracovna',
    temperature: 'sensor.dilna_c_2_sonoff_a4800706f2_temperature',
    humidity: 'sensor.dilna_c_2_sonoff_a4800706f2_humidity',
    battery: 'sensor.dilna_c_2_sonoff_a4800706f2_battery'
  },
  {
    id: 'loznice',
    name: 'Ložnice',
    temperature: 'sensor.loznice_c_1_sonoff_a480160633_temperature',
    humidity: 'sensor.loznice_c_1_sonoff_a480160633_humidity',
    battery: 'sensor.loznice_c_1_sonoff_a480160633_battery'
  }
];


// Skutečná zařízení – povoleny jsou pouze tyto dvě entity
const SWITCH_UNITS = [
  {
    id: 'switch.zasuvka_sonoff_10011a7a73',
    name: 'Zásuvka',
    subtitle: 'Chytrá zásuvka',
    iconType: 'socket'
  },
  {
    id: 'switch.svetla_v_pergole_sonoff_100117519e',
    name: 'Světlo v pergole',
    subtitle: 'Osvětlení pergoly',
    iconType: 'pergola-lights'
  }
];

// Komunikace s Home Assistantem
async function haRequest(endpoint) {
  if (!HA_CONFIGURED) {
    throw new Error('Home Assistant není nakonfigurován (DEMO režim).');
  }

  const response = await fetch(HA_URL + endpoint, {
    headers: {
      Authorization: 'Bearer ' + HA_TOKEN,
      'Content-Type': 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error('Home Assistant HTTP ' + response.status);
  }

  return response.json();
}

// Pomocná funkce pro převod hodnot ze stavů HA
function numericState(entity) {
  if (!entity || entity.state === 'unknown' ||
      entity.state === 'unavailable') {
    return null;
  }

  const value = Number(entity.state);
  return Number.isFinite(value) ? value : null;
}
// Pokojový termostat Smart Life / Tuya
const THERMOSTAT_ENTITY = 'climate.obyvak_pokojovy_termostat';
const THERMOSTAT_CORRECTION =
  'number.obyvak_pokojovy_termostat_korekce_teploty';
const THERMOSTAT_CHILD_LOCK =
  'switch.obyvak_pokojovy_termostat_detsky_zamek';

// Načtení skutečných údajů pokojového termostatu
app.get('/api/ha/thermostat', async (req, res) => {
  try {
    const entity = await haRequest(
      '/api/states/' + encodeURIComponent(THERMOSTAT_ENTITY)
    );

    const correctionEntity = await haRequest(
      '/api/states/' + encodeURIComponent(THERMOSTAT_CORRECTION)
    );

    const childLockEntity = await haRequest(
      '/api/states/' + encodeURIComponent(THERMOSTAT_CHILD_LOCK)
    );

    const a = entity.attributes || {};

    const online = entity.state !== 'unavailable' &&
                   entity.state !== 'unknown';

    res.set('Cache-Control', 'no-store');

    res.json({
      isDemo: false,
      thermostat: {
        id: THERMOSTAT_ENTITY,
        name: 'Pokojový termostat',
        systemLabel: 'Plynový kotel a ústřední topení',
        provider: 'Smart Life',
        online: online,
        powerState: entity.state === 'off' ? 'off' : 'on',
        currentTempC: numericState({
          state: a.current_temperature
        }),
        targetTempC: numericState({
          state: a.temperature
        }),
        mode: a.preset_mode || 'auto',
        controlReady: online,
        isDemo: false,
        schedule: loadHeatingSchedule(),
        correction: numericState(correctionEntity),
        childLock: childLockEntity.state === 'on',
        availableModes: a.hvac_modes || [],
        presetModes: a.preset_modes || [],
        minTemp: a.min_temp,
        maxTemp: a.max_temp,
        tempStep: a.target_temp_step
      }
    });

  } catch (error) {
    console.error('Chyba načítání pokojového termostatu:', error.message);

    res.status(502).json({
      error: 'Nepodařilo se načíst pokojový termostat z Home Assistantu.'
    });
  }
});

// Evidenční časový rozvrh vytápění Domácího panelu (nezávislý na Smart Life / HA)
app.get('/api/ha/thermostat/schedule', (req, res) => {
  try {
    const schedule = loadHeatingSchedule();
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      schedule: schedule
    });
  } catch (error) {
    console.error('Chyba načítání rozvrhu vytápění:', error.message);
    res.status(500).json({
      ok: false,
      error: 'Nepodařilo se načíst uložený časový rozvrh vytápění.'
    });
  }
});

// Uložení vybraného profilu a/nebo časových bloků rozvrhu pouze na serveru panelu.
// Nikdy neodesílá žádný příkaz do Home Assistantu ani termostatu Smart Life.
app.post('/api/ha/thermostat/schedule', (req, res) => {
  try {
    const saved = updateHeatingSchedule(req.body);
    const profileLabel = saved.activeProfile === 'weekend'
      ? 'Víkend (So–Ne)'
      : 'Pracovní dny (Po–Pá)';
    const editedBlocks = !!(
      req.body &&
      (req.body.weekdays !== undefined ||
        req.body.weekend !== undefined ||
        req.body.slotUpdate !== undefined ||
        req.body.slotAdd !== undefined ||
        req.body.slotDelete !== undefined)
    );

    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      success: true,
      schedule: saved,
      message: editedBlocks
        ? 'Týdenní rozvrh vytápění byl uložen v panelu. Automatický režim Smart Life zůstal beze změny.'
        : 'Rozvrh „' + profileLabel + '“ byl uložen v panelu. Automatický režim Smart Life zůstal beze změny.'
    });
  } catch (error) {
    const statusCode = error && error.statusCode ? error.statusCode : 500;
    console.error('Chyba ukládání rozvrhu vytápění:', error.message);
    res.status(statusCode).json({
      ok: false,
      error: statusCode < 500
        ? error.message
        : 'Nepodařilo se uložit časový rozvrh vytápění na server.'
    });
  }
});

// Ovládání pokojového termostatu přes Home Assistant
app.post('/api/ha/thermostat/command', async (req, res) => {
  try {
    const { action, value } = req.body;

    let domain = 'climate';
    let service;
    let data = {
      entity_id: THERMOSTAT_ENTITY
    };

    if (action === 'targetTemp') {
      const temperature = Number(value);

      if (!Number.isFinite(temperature) ||
          temperature < 12 || temperature > 28 ||
          Math.round(temperature * 2) !== temperature * 2) {
        return res.status(400).json({
          error: 'Teplota musí být v rozsahu 12 až 28 °C po 0,5 °C.'
        });
      }

      service = 'set_temperature';
      data.temperature = temperature;

    } else if (action === 'power') {
      if (value !== 'on' && value !== 'off') {
        return res.status(400).json({
          error: 'Neplatný požadovaný stav termostatu.'
        });
      }

      service = value === 'on' ? 'turn_on' : 'turn_off';

    } else if (action === 'mode') {
      const modes = ['auto', 'eco', 'manual'];

      if (modes.indexOf(value) === -1) {
        return res.status(400).json({
          error: 'Neplatný režim termostatu.'
        });
      }

      service = 'set_preset_mode';
      data.preset_mode = value;

    } else {
      return res.status(400).json({
        error: 'Nepovolený příkaz termostatu.'
      });
    }

    if (!HA_CONFIGURED) {
      return res.status(503).json({
        ok: false,
        demoMode: true,
        error: 'Home Assistant není připojen (DEMO režim bez lokálního .env).'
      });
    }

    const response = await fetch(
      HA_URL + '/api/services/' + domain + '/' + service,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + HA_TOKEN,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(data)
      }
    );

    if (!response.ok) {
      const detail = await response.text();
      console.error('HA příkaz termostatu odmítnut:', detail);

      return res.status(response.status).json({
        error: 'Home Assistant příkaz odmítl.'
      });
    }

    res.json({
      success: true,
      ok: true,
      message: 'Příkaz termostatu byl odeslán.'
    });

  } catch (error) {
    console.error('Chyba ovládání termostatu:', error.message);

    res.status(502).json({
      error: 'Nepodařilo se ovládat termostat v Home Assistantu.'
    });
  }
});

// Dosavadní endpoint – seznam všech entit
app.get('/api/ha/states', async (req, res) => {
  try {
    res.json(await haRequest('/api/states'));
  } catch (error) {
    console.error('Chyba spojení s HA:', error.message);
    res.status(502).json({ error: 'Home Assistant není dostupný.' });
  }
});

// Skutečná data tří čidel z Home Assistantu
app.get('/api/ha/sensors', async (req, res) => {
  try {
    const sensors = [];

    for (const sensor of SENSOR_UNITS) {
      const temperatureEntity = await haRequest(
        '/api/states/' + encodeURIComponent(sensor.temperature)
      );

      const humidityEntity = await haRequest(
        '/api/states/' + encodeURIComponent(sensor.humidity)
      );

      const batteryEntity = await haRequest(
        '/api/states/' + encodeURIComponent(sensor.battery)
      );

      const temperature = numericState(temperatureEntity);
      const humidity = numericState(humidityEntity);
      const battery = numericState(batteryEntity);

      sensors.push({
        id: sensor.id,
        name: sensor.name,
        online: temperature !== null &&
                humidity !== null,
        temperature: temperature,
        humidity: humidity,
        battery: battery
      });
    }

    res.json({
      isDemo: false,
      sensors: sensors
    });

  } catch (error) {
    console.error('Chyba načítání čidel:', error.message);
    res.status(502).json({
      error: 'Nepodařilo se načíst čidla z Home Assistantu.'
    });
  }
});

// Skutečné stavy zásuvky a světla
app.get('/api/ha/devices', async (req, res) => {
  try {
    const devices = [];

    for (const device of SWITCH_UNITS) {
      const entity = await haRequest(
        '/api/states/' + encodeURIComponent(device.id)
      );

      const online = entity.state !== 'unavailable' &&
                     entity.state !== 'unknown';

      devices.push({
        id: device.id,
        name: device.name,
        subtitle: device.subtitle,
        iconType: device.iconType,
        online: online,
        powerState: entity.state === 'on' ? 'on' : 'off',
        controlReady: online,
        isDemo: false
      });
    }

    res.json({
      isDemo: false,
      devices: devices
    });

  } catch (error) {
    console.error('Chyba načítání zařízení:', error.message);
    res.status(502).json({
      error: 'Nepodařilo se načíst zařízení z Home Assistantu.'
    });
  }
});

// Ovládání zásuvky a světla přes Home Assistant
app.post('/api/ha/devices/:id/command', async (req, res) => {
  try {
    const device = SWITCH_UNITS.find(
      item => item.id === req.params.id
    );

    if (!device) {
      return res.status(404).json({
        error: 'Neznámé nebo nepovolené zařízení.'
      });
    }

    const powerState = req.body.powerState;

    if (powerState !== 'on' && powerState !== 'off') {
      return res.status(400).json({
        error: 'Neplatný požadovaný stav.'
      });
    }

    const service = powerState === 'on'
      ? 'turn_on'
      : 'turn_off';

    if (!HA_CONFIGURED) {
      return res.status(503).json({
        ok: false,
        demoMode: true,
        error: 'Home Assistant není připojen (DEMO režim bez lokálního .env).'
      });
    }

    const response = await fetch(
      HA_URL + '/api/services/switch/' + service,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + HA_TOKEN,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          entity_id: device.id
        })
      }
    );

    if (!response.ok) {
      const detail = await response.text();
      console.error('HA příkaz odmítnut:', detail);

      return res.status(response.status).json({
        error: 'Home Assistant příkaz odmítl.'
      });
    }

    res.json({
      success: true,
      ok: true,
      message: device.name + ': příkaz ' +
        (powerState === 'on' ? 'zapnutí' : 'vypnutí') +
        ' byl odeslán.'
    });

  } catch (error) {
    console.error('Chyba ovládání zařízení:', error.message);
    res.status(502).json({
      error: 'Nepodařilo se odeslat příkaz do Home Assistantu.'
    });
  }
});

// Klimatizace ve formátu pro náš panel
app.get('/api/ha/climate', async (req, res) => {
  try {
    const units = [];

    for (const unit of CLIMATE_UNITS) {
      const entity = await haRequest(
        '/api/states/' + encodeURIComponent(unit.id)
      );

      const a = entity.attributes || {};

      units.push({
        id: unit.id,
        name: unit.name,
        online: entity.state !== 'unavailable' &&
                entity.state !== 'unknown',
        powerState: entity.state === 'off' ? 'off' : 'on',
        mode: a.hvac_mode === 'fan_only' ? 'fan' : a.hvac_mode,
        currentTempC: typeof a.current_temperature === 'number'
          ? a.current_temperature : null,
        targetTempC: typeof a.temperature === 'number'
          ? a.temperature : null,
        fanSpeed: a.fan_mode || 'auto',
        controlReady: true,
        availableModes: a.hvac_modes || [],
        availableFanModes: a.fan_modes || [],
        presetModes: a.preset_modes || [],
        minTemp: a.min_temp,
        maxTemp: a.max_temp,
        tempStep: a.target_temp_step
      });
    }

    res.json({
      isDemo: false,
      units: units
    });

  } catch (error) {
    console.error('Chyba načítání klimatizací:', error.message);
    res.status(502).json({
      error: 'Nepodařilo se načíst klimatizace z Home Assistantu.'
    });
  }
});

// Ovládání klimatizací přes Home Assistant
app.post('/api/ha/climate/:id/command', async (req, res) => {
  try {
    const unit = CLIMATE_UNITS.find(
      item => item.id === req.params.id
    );

    if (!unit) {
      return res.status(404).json({
        error: 'Neznámá klimatizace.'
      });
    }

    const { action, value } = req.body;
    let service;
    let data = { entity_id: unit.id };

    if (action === 'power') {
      if (value === 'on') {
        service = 'turn_on';
      } else if (value === 'off') {
        service = 'turn_off';
      } else {
        return res.status(400).json({ error: 'Neplatný stav.' });
      }

    } else if (action === 'targetTemp') {
      const temperature = Number(value);

      if (!Number.isFinite(temperature) ||
          temperature < 8 || temperature > 30) {
        return res.status(400).json({ error: 'Neplatná teplota.' });
      }

      service = 'set_temperature';
      data.temperature = temperature;

    } else if (action === 'mode') {
      const modes = ['auto', 'cool', 'dry', 'fan', 'heat', 'off'];

      if (modes.indexOf(value) === -1) {
        return res.status(400).json({ error: 'Neplatný režim.' });
      }

      service = 'set_hvac_mode';
      data.hvac_mode = value === 'fan' ? 'fan_only' : value;

    } else if (action === 'fanSpeed') {
      const speeds = [
        'auto', 'low', 'medium', 'medium low',
        'medium high', 'high'
      ];

      if (speeds.indexOf(value) === -1) {
        return res.status(400).json({ error: 'Neplatná rychlost ventilátoru.' });
      }

      service = 'set_fan_mode';
      data.fan_mode = value;

    } else {
      return res.status(400).json({ error: 'Neznámý příkaz.' });
    }

    if (!HA_CONFIGURED) {
      return res.status(503).json({
        ok: false,
        demoMode: true,
        error: 'Home Assistant není připojen (DEMO režim bez lokálního .env).'
      });
    }

    const response = await fetch(
      HA_URL + '/api/services/climate/' + service,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + HA_TOKEN,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(data)
      }
    );

    if (!response.ok) {
      const detail = await response.text();
      console.error('HA příkaz odmítnut:', detail);

      return res.status(response.status).json({
        error: 'Home Assistant příkaz odmítl.'
      });
    }

    res.json({
      success: true,
      message: 'Příkaz byl odeslán.'
    });

  } catch (error) {
    console.error('Chyba ovládání klimatizace:', error.message);
    res.status(502).json({
      error: 'Nepodařilo se odeslat příkaz do Home Assistantu.'
    });
  }
});

// --------------------------------------------------------------------------
// Aktuální počasí a předpověď pro Bělotín (Open-Meteo, bez API klíče)
// --------------------------------------------------------------------------

const WEATHER_LOCATION = {
  name: 'Bělotín',
  latitude: 49.59120,
  longitude: 17.80654
};

function weatherCondition(code) {
  if (code === 0) {
    return { code: 'sun', text: 'Jasno' };
  }

  if (code === 1) {
    return { code: 'partly-cloudy', text: 'Převážně jasno' };
  }

  if (code === 2) {
    return { code: 'partly-cloudy', text: 'Polojasno' };
  }

  if (code === 3) {
    return { code: 'cloudy', text: 'Zataženo' };
  }

  if (code === 45 || code === 48) {
    return { code: 'cloudy', text: 'Mlha' };
  }

  if (code >= 51 && code <= 67) {
    return { code: 'rain', text: 'Mrholení nebo déšť' };
  }

  if (code >= 71 && code <= 77) {
    return { code: 'cloudy', text: 'Sněžení' };
  }

  if (code >= 80 && code <= 82) {
    return { code: 'rain', text: 'Dešťové přeháňky' };
  }

  if (code === 85 || code === 86) {
    return { code: 'cloudy', text: 'Sněhové přeháňky' };
  }

  if (code >= 95) {
    return { code: 'rain', text: 'Bouřka' };
  }

  return { code: 'cloudy', text: 'Proměnlivé počasí' };
}

function windDirection(degrees) {
  if (typeof degrees !== 'number' || !Number.isFinite(degrees)) {
    return '—';
  }

  const directions = ['S', 'SV', 'V', 'JV', 'J', 'JZ', 'Z', 'SZ'];
  return directions[Math.round(degrees / 45) % 8];
}

app.get('/api/weather', async (req, res) => {
  try {
    const params = new URLSearchParams({
      latitude: String(WEATHER_LOCATION.latitude),
      longitude: String(WEATHER_LOCATION.longitude),
      current: [
        'temperature_2m',
        'apparent_temperature',
        'weather_code',
        'wind_speed_10m',
        'wind_direction_10m'
      ].join(','),
      hourly: 'precipitation_probability',
      daily: [
        'weather_code',
        'temperature_2m_max',
        'temperature_2m_min',
        'precipitation_probability_max',
        'wind_speed_10m_max',
        'wind_direction_10m_dominant'
      ].join(','),
      timezone: 'Europe/Prague',
      forecast_days: '5'
    });

    const response = await fetch(
      'https://api.open-meteo.com/v1/forecast?' + params.toString()
    );

    if (!response.ok) {
      throw new Error('Open-Meteo HTTP ' + response.status);
    }

    const data = await response.json();

    if (!data.current || !data.daily || !data.hourly) {
      throw new Error('Open-Meteo vrátilo neúplná data.');
    }

    // Najdeme hodinovou předpověď s časem nejbližším aktuálnímu času.
    let hourlyIndex = 0;
    if (Array.isArray(data.hourly.time)) {
      const currentTime = new Date(data.current.time).getTime();
      let smallestDifference = Infinity;

      data.hourly.time.forEach((time, index) => {
        const difference = Math.abs(new Date(time).getTime() - currentTime);
        if (difference < smallestDifference) {
          smallestDifference = difference;
          hourlyIndex = index;
        }
      });
    }

    const currentCondition = weatherCondition(data.current.weather_code);
    const rainProbability = data.hourly.precipitation_probability &&
      data.hourly.precipitation_probability[hourlyIndex] !== undefined
      ? data.hourly.precipitation_probability[hourlyIndex]
      : null;

    const forecast = [];

    // Dnešek je v aktuálních údajích; do přehledu přidáme další čtyři dny.
    for (let i = 1; i < data.daily.time.length && i <= 4; i++) {
      const condition = weatherCondition(data.daily.weather_code[i]);

      forecast.push({
        dateObj: data.daily.time[i] + 'T12:00:00',
        conditionCode: condition.code,
        conditionText: condition.text,
        tempMaxC: data.daily.temperature_2m_max[i],
        tempMinC: data.daily.temperature_2m_min[i],
        rainProbabilityPct: data.daily.precipitation_probability_max[i],
        windSpeedKmh: data.daily.wind_speed_10m_max[i],
        windDirection: windDirection(data.daily.wind_direction_10m_dominant[i])
      });
    }

    res.set('Cache-Control', 'no-store');
    res.json({
      isDemo: false,
      weather: {
        location: WEATHER_LOCATION.name,
        temperatureC: data.current.temperature_2m,
        feelsLikeC: data.current.apparent_temperature,
        conditionCode: currentCondition.code,
        conditionText: currentCondition.text,
        windSpeedKmh: data.current.wind_speed_10m,
        windDirection: windDirection(data.current.wind_direction_10m),
        rainProbabilityPct: rainProbability,
        forecast: forecast
      }
    });

  } catch (error) {
    console.error('Chyba načítání počasí:', error.message);
    res.status(502).json({
      error: 'Nepodařilo se načíst aktuální počasí pro Bělotín.'
    });
  }
});


// Živý obraz kamery zahrada z Home Assistantu
const CAMERA_ENTITIES = {
  garden: 'camera.pracovna_kamera_zahrada_profile_000'
};

app.get('/api/ha/camera/:cameraId/stream', async (req, res) => {
  const entityId = CAMERA_ENTITIES[req.params.cameraId];

  if (!entityId) {
    return res.status(404).json({ error: 'Neznámá kamera.' });
  }

  if (!HA_CONFIGURED) {
    return res.status(503).json({
      demoMode: true,
      error: 'Home Assistant není připojen (DEMO režim bez lokálního .env).'
    });
  }

  try {
    const response = await fetch(
      HA_URL + '/api/camera_proxy_stream/' + encodeURIComponent(entityId),
      { headers: { Authorization: 'Bearer ' + HA_TOKEN } }
    );

    if (!response.ok || !response.body) {
      return res.status(response.status || 502).json({
        error: 'Home Assistant neposkytl obraz kamery.'
      });
    }

    res.status(200);
    res.set({
      'Content-Type': response.headers.get('content-type') || 'multipart/x-mixed-replace',
      'Cache-Control': 'no-store, no-cache',
      'X-Accel-Buffering': 'no'
    });

    const stream = Readable.fromWeb(response.body);
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.pipe(res);

  } catch (error) {
    console.error('Chyba obrazu kamery:', error.message);
    if (!res.headersSent) {
      res.status(502).json({ error: 'Nepodařilo se načíst obraz kamery.' });
    }
  }
});

// ==========================================================================
// HUDBA – Spotify a mediální přehrávače v Home Assistantu
// Entity a podporované funkce se načítají dynamicky z Home Assistantu.
// ==========================================================================
async function haPostService(endpoint, body) {
  if (!HA_CONFIGURED) {
    throw new Error('Home Assistant není nakonfigurován (DEMO režim).');
  }

  const response = await fetch(HA_URL + endpoint, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + HA_TOKEN,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body || {})
  });

  if (!response.ok) {
    throw new Error('Home Assistant HTTP ' + response.status);
  }

  return response;
}

// Diagnostika skutečných media_player.* entit a jejich supported_features v HA
app.get('/api/ha/music/discover', async (req, res) => {
  try {
    const states = await haRequest('/api/states');
    const discovered = discoverMusicEntities(states, process.env);

    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      discoveryMeta: discovered.discoveryMeta,
      spotify: discovered.spotify,
      targets: discovered.targets,
      allPlayers: discovered.allPlayers
    });
  } catch (error) {
    console.error('Chyba zjišťování hudebních entit:', error.message);
    res.status(502).json({
      ok: false,
      error: 'Nepodařilo se načíst seznam mediálních přehrávačů z Home Assistantu.'
    });
  }
});

// Aktuální stav Spotify a cílových reproduktorů (Kuchyně, Kenwood M-9000S)
app.get('/api/ha/music', async (req, res) => {
  try {
    const states = await haRequest('/api/states');
    const musicData = discoverMusicEntities(states, process.env);

    res.set('Cache-Control', 'no-store');
    res.json(musicData);
  } catch (error) {
    console.error('Chyba načítání hudby:', error.message);
    res.status(502).json({
      error: 'Nepodařilo se načíst stav hudby z Home Assistantu.'
    });
  }
});

// Bezpečná proxy pro obal alba (HA_TOKEN zůstává výhradně na serveru)
app.get('/api/ha/music/artwork', async (req, res) => {
  const entityId = typeof req.query.entityId === 'string' ? req.query.entityId.trim() : '';

  if (!isValidMediaPlayerEntityId(entityId)) {
    return res.status(400).json({ error: 'Neplatný identifikátor přehrávače.' });
  }

  try {
    const entity = await haRequest('/api/states/' + encodeURIComponent(entityId));
    const entityPicture = entity && entity.attributes && entity.attributes.entity_picture;
    const target = resolveSafeArtworkTarget(entityPicture, HA_URL);

    if (!target) {
      return res.status(404).end();
    }

    const headers = target.useHaAuth ? { Authorization: 'Bearer ' + HA_TOKEN } : {};
    const imgResponse = await fetch(target.url, { headers });

    if (!imgResponse.ok) {
      return res.status(404).end();
    }

    const contentType = imgResponse.headers.get('content-type') || 'image/jpeg';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return res.status(415).end();
    }

    const buffer = Buffer.from(await imgResponse.arrayBuffer());
    res.set({
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=120'
    });
    res.send(buffer);
  } catch (error) {
    console.error('Chyba načítání obalu alba:', error.message);
    res.status(502).end();
  }
});

// Ovládání hudby – každá akce se před odesláním ověřuje proti skutečným supported_features
app.post('/api/ha/music/command', async (req, res) => {
  try {
    const body = req.body || {};
    const entityId = typeof body.entityId === 'string' ? body.entityId.trim() : '';
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const value = body.value;

    if (!isValidMediaPlayerEntityId(entityId)) {
      return res.status(400).json({
        ok: false,
        error: 'Neplatný identifikátor cílového přehrávače.'
      });
    }

    const entity = await haRequest('/api/states/' + encodeURIComponent(entityId));
    const cmd = buildMusicCommandPayload(entity, action, value);

    if (!cmd.ok) {
      return res.status(cmd.status || 400).json({
        ok: false,
        error: cmd.error
      });
    }

    await haPostService('/api/services/media_player/' + encodeURIComponent(cmd.service), cmd.body);

    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      success: true,
      message: cmd.message
    });
  } catch (error) {
    console.error('Chyba ovládání hudby:', error.message);
    res.status(502).json({
      ok: false,
      error: 'Nepodařilo se odeslat příkaz přehrávači v Home Assistantu.'
    });
  }
});

// ==========================================================================
// SPOTIFY WEB API + OAUTH 2.0 (PKCE) – přímé ovládání v Domácím panelu
// ==========================================================================
app.get('/api/spotify/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(getSpotifyStatus(process.env));
});

app.get('/api/spotify/auth-url', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const result = createSpotifyAuthUrl(process.env);
  if (!result.ok) {
    return res.status(result.status || 503).json({
      ok: false,
      error: result.error
    });
  }
  res.json({
    ok: true,
    url: result.url,
    redirectUri: result.redirectUri
  });
});

async function handleSpotifyCallback(req, res) {
  res.set('Cache-Control', 'no-store');
  const oauthError = typeof req.query.error === 'string' ? req.query.error.trim() : '';
  if (oauthError) {
    const msg = oauthError === 'access_denied'
      ? 'Přihlášení ke Spotify bylo zrušeno uživatelem.'
      : ('Spotify vrátilo chybu autorizace: ' + oauthError);
    return res.status(400).type('html').send(renderOAuthCallbackHtml(false, msg));
  }

  try {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const result = await exchangeSpotifyAuthCode(code, state, process.env);
    if (!result.ok) {
      return res.status(400).type('html').send(renderOAuthCallbackHtml(false, result.error));
    }
    return res.status(200).type('html').send(renderOAuthCallbackHtml(true, ''));
  } catch (error) {
    console.error('Chyba OAuth callbacku Spotify:', error.message);
    return res.status(500).type('html').send(
      renderOAuthCallbackHtml(false, 'Nepodařilo se dokončit přihlášení ke Spotify.')
    );
  }
}

app.get(['/api/spotify/callback', '/api/spotify/callback/'], handleSpotifyCallback);

app.post('/api/spotify/logout', (req, res) => {
  clearStoredSpotifyTokens();
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, message: 'Účet Spotify byl odpojen.' });
});

app.get('/api/spotify/player', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const data = await fetchSpotifyPlayerState(process.env);
    res.json(data);
  } catch (error) {
    console.error('Chyba načítání Spotify přehrávače:', error.message);
    res.status(502).json({
      ok: false,
      error: 'Nepodařilo se načíst aktuální stav přehrávání ze Spotify.'
    });
  }
});

app.get('/api/spotify/playlists', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const data = await fetchSpotifyLibrary(process.env);
    if (!data.ok) {
      return res.status(data.status || 401).json({
        ok: false,
        error: data.message || 'Nepodařilo se načíst knihovnu Spotify.'
      });
    }
    res.json(data);
  } catch (error) {
    console.error('Chyba načítání Spotify knihovny:', error.message);
    res.status(502).json({
      ok: false,
      error: 'Nepodařilo se načíst playlisty ze Spotify.'
    });
  }
});

app.get('/api/spotify/search', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const data = await searchSpotifyCatalog(q, process.env);
    if (!data.ok) {
      return res.status(data.status || 400).json({
        ok: false,
        error: data.message || 'Vyhledávání ve Spotify selhalo.'
      });
    }
    res.json(data);
  } catch (error) {
    console.error('Chyba vyhledávání ve Spotify:', error.message);
    res.status(502).json({
      ok: false,
      error: 'Nepodařilo se vyhledat skladby ve Spotify.'
    });
  }
});

app.post('/api/spotify/command', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const result = await executeSpotifyCommand(req.body, process.env);
    if (!result.ok) {
      return res.status(result.status || 400).json({
        ok: false,
        code: result.code || 'SPOTIFY_COMMAND_FAILED',
        error: result.message || 'Příkaz Spotify se nepodařilo provést.'
      });
    }
    res.json({
      ok: true,
      message: result.message
    });
  } catch (error) {
    console.error('Chyba příkazu Spotify:', error.message);
    res.status(502).json({
      ok: false,
      error: 'Chyba komunikace se Spotify Web API.'
    });
  }
});

// ==========================================================================
// GOOGLE KALENDÁŘ (jen pro čtení přes Home Assistant) + ČESKÁ TTS UPOZORNĚNÍ
// ==========================================================================
async function fetchCalendarEventsFromHa(startIso, endIso) {
  const haCalendars = await haRequest('/api/calendars');
  const activeCalendars = filterConfiguredCalendars(haCalendars, process.env.HA_CALENDAR_ENTITIES);

  const allEvents = [];
  for (const cal of activeCalendars) {
    try {
      const endpoint =
        '/api/calendars/' +
        encodeURIComponent(cal.entityId) +
        '?start=' +
        encodeURIComponent(startIso) +
        '&end=' +
        encodeURIComponent(endIso);
      const rawEvents = await haRequest(endpoint);
      const normalized = normalizeCalendarEvents(rawEvents, cal);
      for (const ev of normalized) {
        allEvents.push(ev);
      }
    } catch (calErr) {
      console.error('Chyba načítání kalendáře ' + cal.entityId + ':', calErr.message);
    }
  }

  return { calendars: activeCalendars, events: allEvents };
}

// Seznam skutečných kalendářů v Home Assistantu
app.get('/api/ha/calendar/discover', async (req, res) => {
  try {
    const haCalendars = await haRequest('/api/calendars');
    const configured = filterConfiguredCalendars(haCalendars, process.env.HA_CALENDAR_ENTITIES);

    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      allCalendars: Array.isArray(haCalendars) ? haCalendars : [],
      activeCalendars: configured
    });
  } catch (error) {
    console.error('Chyba zjišťování kalendářů:', error.message);
    res.status(502).json({
      ok: false,
      error: 'Nepodařilo se načíst seznam kalendářů z Home Assistantu.'
    });
  }
});

// Události Google Kalendáře pro měsíční přehled, dnešek a nejbližší události (jen pro čtení)
app.get('/api/ha/calendar', async (req, res) => {
  const now = new Date();
  const parsedYear = Number(req.query.year);
  const parsedMonth = Number(req.query.month);

  const year = Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
    ? parsedYear
    : now.getFullYear();
  const month = Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12
    ? parsedMonth
    : (now.getMonth() + 1);

  try {
    const win = buildCalendarFetchWindow(year, month, now);
    const { calendars, events } = await fetchCalendarEventsFromHa(win.startIso, win.endIso);
    const viewModel = buildCalendarViewModel(events, year, month, calendars, now);

    res.set('Cache-Control', 'no-store');
    res.json(viewModel);
  } catch (error) {
    console.error('Chyba načítání kalendáře:', error.message);
    res.status(502).json({
      error: 'Nepodařilo se načíst události kalendáře z Home Assistantu.'
    });
  }
});

// Stav a bezpečná kontrola českých TTS upozornění (ASUS Chromebook, 15 min předem)
const ttsRuntime = {
  lastCheckAt: null,
  lastAnnouncedAt: null,
  lastAnnouncedSummary: null,
  lastError: null,
  isRunningCheck: false
};

async function runCalendarTtsCheckOnce() {
  const ttsConfig = getTtsConfigFromEnv(process.env);
  if (!ttsConfig.enabled || !ttsConfig.ready || ttsRuntime.isRunningCheck) {
    return;
  }

  ttsRuntime.isRunningCheck = true;
  try {
    const now = new Date();
    const nowMs = now.getTime();
    const startIso = new Date(nowMs - 5 * 60 * 1000).toISOString();
    const endIso = new Date(nowMs + (ttsConfig.leadMinutes + 10) * 60 * 1000).toISOString();

    const { events } = await fetchCalendarEventsFromHa(startIso, endIso);
    const stateObj = loadTtsAnnouncedState();
    const dueList = evaluateDueReminders(events, nowMs, ttsConfig, stateObj.announced);

    for (const item of dueList) {
      const call = buildHaTtsServiceCall(ttsConfig, item.message);
      if (!call.ok) {
        ttsRuntime.lastError = call.error;
        continue;
      }

      // Označíme jako hlášené ještě před dalším cyklem, aby se hlášení nikdy neopakovalo
      stateObj.announced[item.event.dedupeKey] = {
        summary: item.event.summary,
        startIso: item.event.startIso,
        announcedAtMs: nowMs,
        announcedAt: now.toISOString()
      };
      saveTtsAnnouncedState(stateObj, undefined, nowMs);

      await haPostService(call.endpoint, call.body);
      ttsRuntime.lastAnnouncedAt = now.toISOString();
      ttsRuntime.lastAnnouncedSummary = item.event.summary;
      ttsRuntime.lastError = null;
    }

    ttsRuntime.lastCheckAt = now.toISOString();
  } catch (error) {
    ttsRuntime.lastError = error.message;
    console.error('Chyba kontroly TTS upozornění kalendáře:', error.message);
  } finally {
    ttsRuntime.isRunningCheck = false;
  }
}

app.get('/api/ha/calendar/tts/status', async (req, res) => {
  const config = getTtsConfigFromEnv(process.env);
  const announcedState = loadTtsAnnouncedState();
  let discovered = null;

  if (HA_CONFIGURED) {
    try {
      const [states, services] = await Promise.all([
        haRequest('/api/states'),
        haRequest('/api/services')
      ]);
      discovered = discoverTtsCapabilities(states, services);
    } catch (error) {
      discovered = null;
    }
  }

  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    demoMode: !HA_CONFIGURED,
    haConnected: HA_CONFIGURED && discovered !== null,
    enabled: config.enabled,
    ready: HA_CONFIGURED && config.ready,
    leadMinutes: config.leadMinutes,
    language: config.language,
    playerEntity: config.playerEntity || null,
    ttsService: config.ttsService || null,
    ttsEntityId: config.ttsEntityId || null,
    announcedCount: Object.keys(announcedState.announced || {}).length,
    lastCheckAt: ttsRuntime.lastCheckAt,
    lastAnnouncedAt: ttsRuntime.lastAnnouncedAt,
    lastAnnouncedSummary: ttsRuntime.lastAnnouncedSummary,
    lastError: ttsRuntime.lastError,
    discovered: discovered
  });
});

// Testovací české hlasové hlášení na nastavený reproduktor Chromebooku
app.post('/api/ha/calendar/tts/test', async (req, res) => {
  if (!HA_CONFIGURED) {
    return res.status(503).json({
      ok: false,
      demoMode: true,
      error: 'DEMO režim: Hlasové hlášení je aktivní až po spuštění backendu v domácí síti s .env.'
    });
  }

  const config = getTtsConfigFromEnv(process.env);
  if (!config.ready) {
    return res.status(400).json({
      ok: false,
      error: 'Hlasové hlášení není nakonfigurováno v souboru .env (nastavte HA_TTS_PLAYER_ENTITY a HA_TTS_SERVICE).'
    });
  }

  const testMessage = 'Test hlasového upozornění Domácího panelu. Kalendář je připravený k hlášení událostí.';
  const call = buildHaTtsServiceCall(config, testMessage);

  if (!call.ok) {
    return res.status(400).json({ ok: false, error: call.error });
  }

  try {
    await haPostService(call.endpoint, call.body);
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      message: 'Testovací české hlášení bylo odesláno přes Home Assistant.'
    });
  } catch (error) {
    console.error('Chyba testovacího TTS hlášení:', error.message);
    res.status(502).json({
      ok: false,
      error: 'Nepodařilo se odeslat testovací hlášení do Home Assistantu.'
    });
  }
});

// Periodická kontrola TTS upozornění každých 60 s (aktivní pouze v domácí síti při TTS_REMINDER_ENABLED=true)
const initialTtsConfig = getTtsConfigFromEnv(process.env);
if (HA_CONFIGURED && initialTtsConfig.enabled && initialTtsConfig.ready) {
  setInterval(() => {
    runCalendarTtsCheckOnce();
  }, 60 * 1000);
}

export { app };
export default app;

const isDirectExecution = Boolean(
  process.argv[1] && path.resolve(process.argv[1]) === __filename
);

if (isDirectExecution) {
  const listenPort = Number(process.env.PORT) || 3004;
  app.listen(listenPort, '0.0.0.0', () => {
    console.log(
      'Domácí panel server běží na portu ' + listenPort + ' (' +
      (HA_CONFIGURED ? 'Home Assistant připojen' : 'DEMO režim bez HA .env') +
      ')'
    );
  });
}
