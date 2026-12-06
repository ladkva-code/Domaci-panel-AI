
import express from 'express';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import {
  loadHeatingSchedule,
  updateHeatingSchedule
} from './heating-schedule.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const app = express();
app.use(express.json());

const HA_URL = process.env.HA_URL;
const HA_TOKEN = process.env.HA_TOKEN;

if (!HA_URL || !HA_TOKEN) {
  console.error('Chybí HA_URL nebo HA_TOKEN v souboru .env');
  process.exit(1);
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
    temperature: 'sensor.c_3_sonoff_a48006c241_temperature',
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

app.listen(3004, '0.0.0.0', () => {
  console.log('Domácí panel server běží na portu 3004');
});

