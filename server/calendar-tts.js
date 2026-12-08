// ==========================================================================
// Domácí panel – Google Kalendář (jen pro čtení) a česká TTS upozornění
// Komunikuje výhradně přes Home Assistant backend, bez tajných údajů ve FE.
// Upozornění na blížící se událost (~15 min předem) mají trvalou deduplikaci,
// aby jedna událost nikdy nebyla hlášena opakovaně.
// ==========================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const TTS_STATE_FILE = path.resolve(__dirname, 'calendar-tts-state.json');

const CALENDAR_ENTITY_REGEX = /^calendar\.[a-z0-9_]+$/;
const MEDIA_PLAYER_REGEX = /^media_player\.[a-z0-9_]+$/;
const TTS_ENTITY_REGEX = /^tts\.[a-z0-9_]+$/;
const SERVICE_NAME_REGEX = /^[a-z0-9_]+$/;

const MAX_ANNOUNCED_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function isValidCalendarEntityId(entityId) {
  return typeof entityId === 'string' && CALENDAR_ENTITY_REGEX.test(entityId);
}

function normalizeText(value) {
  if (!value) {
    return '';
  }
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function padTwo(n) {
  return n < 10 ? '0' + n : String(n);
}

export function formatLocalDateKey(date) {
  return (
    date.getFullYear() +
    '-' +
    padTwo(date.getMonth() + 1) +
    '-' +
    padTwo(date.getDate())
  );
}

export function formatLocalTimeHm(date) {
  return padTwo(date.getHours()) + ':' + padTwo(date.getMinutes());
}

// Vypočte rozsah pro měsíční mřížku (včetně dnů z předchozího/dalšího týdne) + 14 dnů dopředu
export function buildCalendarFetchWindow(year, month, nowDate = new Date()) {
  const firstOfMonth = new Date(year, month - 1, 1, 0, 0, 0, 0);
  const lastOfMonth = new Date(year, month, 0, 23, 59, 59, 999);

  // Pondělí = 0 ... Neděle = 6
  const startDow = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(firstOfMonth.getTime());
  gridStart.setDate(gridStart.getDate() - startDow);

  const endDow = (lastOfMonth.getDay() + 6) % 7;
  const gridEnd = new Date(lastOfMonth.getTime());
  gridEnd.setDate(gridEnd.getDate() + (6 - endDow));

  const todayStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate(), 0, 0, 0, 0);
  const upcomingEnd = new Date(todayStart.getTime());
  upcomingEnd.setDate(upcomingEnd.getDate() + 14);
  upcomingEnd.setHours(23, 59, 59, 999);

  const rangeStart = gridStart.getTime() < todayStart.getTime() ? gridStart : todayStart;
  const rangeEnd = gridEnd.getTime() > upcomingEnd.getTime() ? gridEnd : upcomingEnd;

  return {
    startIso: rangeStart.toISOString(),
    endIso: rangeEnd.toISOString(),
    gridStartKey: formatLocalDateKey(gridStart),
    gridEndKey: formatLocalDateKey(gridEnd),
    todayKey: formatLocalDateKey(todayStart),
    upcomingEndMs: upcomingEnd.getTime()
  };
}

export function filterConfiguredCalendars(haCalendars, envCalendarsValue) {
  const list = (Array.isArray(haCalendars) ? haCalendars : [])
    .filter((c) => c && isValidCalendarEntityId(c.entity_id))
    .map((c) => ({
      entityId: c.entity_id,
      name: c.name || c.entity_id
    }));

  const rawFilter = typeof envCalendarsValue === 'string' ? envCalendarsValue.trim() : '';
  if (!rawFilter) {
    return list;
  }

  const wanted = rawFilter
    .split(',')
    .map((s) => s.trim())
    .filter((s) => isValidCalendarEntityId(s));

  if (wanted.length === 0) {
    return list;
  }

  return list.filter((c) => wanted.includes(c.entityId));
}

// Normalizuje syrové události z HA /api/calendars/<entity_id>
export function normalizeCalendarEvents(rawEvents, calendarInfo) {
  if (!Array.isArray(rawEvents)) {
    return [];
  }

  const calendarId = (calendarInfo && calendarInfo.entityId) || 'calendar.unknown';
  const calendarName = (calendarInfo && calendarInfo.name) || 'Kalendář';
  const out = [];

  for (const raw of rawEvents) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }

    const startObj = raw.start || {};
    const endObj = raw.end || {};
    const isAllDay = Boolean(startObj.date && !startObj.dateTime);

    let startDateKey = '';
    let endDateKey = '';
    let startIso = '';
    let endIso = '';
    let startTime = '';
    let endTime = '';
    let startMs = null;
    let endMs = null;

    if (isAllDay) {
      startDateKey = String(startObj.date).slice(0, 10);
      startIso = startDateKey;
      const startParts = startDateKey.split('-').map(Number);
      if (startParts.length === 3 && startParts.every(Number.isFinite)) {
        startMs = new Date(startParts[0], startParts[1] - 1, startParts[2], 0, 0, 0, 0).getTime();
      }
      if (endObj.date) {
        // U celodenních událostí je end.date v iCal/Google exkluzivní (další den)
        const endParts = String(endObj.date).slice(0, 10).split('-').map(Number);
        if (endParts.length === 3 && endParts.every(Number.isFinite)) {
          const inclusiveEnd = new Date(endParts[0], endParts[1] - 1, endParts[2], 0, 0, 0, 0);
          inclusiveEnd.setDate(inclusiveEnd.getDate() - 1);
          endDateKey = formatLocalDateKey(inclusiveEnd);
          if (endDateKey < startDateKey) {
            endDateKey = startDateKey;
          }
          endMs = new Date(
            inclusiveEnd.getFullYear(),
            inclusiveEnd.getMonth(),
            inclusiveEnd.getDate(),
            23,
            59,
            59,
            999
          ).getTime();
        }
      }
      if (!endDateKey) {
        endDateKey = startDateKey;
      }
      endIso = endDateKey;
    } else if (startObj.dateTime) {
      const sDate = new Date(startObj.dateTime);
      if (Number.isNaN(sDate.getTime())) {
        continue;
      }
      startIso = sDate.toISOString();
      startMs = sDate.getTime();
      startDateKey = formatLocalDateKey(sDate);
      startTime = formatLocalTimeHm(sDate);

      if (endObj.dateTime) {
        const eDate = new Date(endObj.dateTime);
        if (!Number.isNaN(eDate.getTime())) {
          endIso = eDate.toISOString();
          endMs = eDate.getTime();
          endDateKey = formatLocalDateKey(eDate);
          endTime = formatLocalTimeHm(eDate);
        }
      }
      if (!endDateKey) {
        endDateKey = startDateKey;
        endIso = startIso;
        endMs = startMs;
      }
    } else {
      continue;
    }

    const summary = String(raw.summary || 'Událost bez názvu').trim();
    const uidPart = raw.uid ? String(raw.uid) : normalizeText(summary).slice(0, 64);
    const dedupeKey = calendarId + '|' + uidPart + '|' + startIso;

    out.push({
      id: dedupeKey,
      dedupeKey: dedupeKey,
      calendarId: calendarId,
      calendarName: calendarName,
      summary: summary,
      location: raw.location ? String(raw.location).trim() : '',
      allDay: isAllDay,
      startDateKey: startDateKey,
      endDateKey: endDateKey,
      startIso: startIso,
      endIso: endIso,
      startTime: startTime,
      endTime: endTime,
      startMs: startMs,
      endMs: endMs
    });
  }

  return out;
}

export function sortCalendarEvents(events) {
  return [...events].sort((a, b) => {
    const aMs = typeof a.startMs === 'number' ? a.startMs : 0;
    const bMs = typeof b.startMs === 'number' ? b.startMs : 0;
    if (aMs !== bMs) {
      return aMs - bMs;
    }
    if (a.allDay !== b.allDay) {
      return a.allDay ? -1 : 1;
    }
    return String(a.summary || '').localeCompare(String(b.summary || ''), 'cs');
  });
}

export function buildCalendarViewModel(allEvents, year, month, calendars, nowDate = new Date()) {
  const sorted = sortCalendarEvents(allEvents);
  const todayKey = formatLocalDateKey(nowDate);
  const nowMs = nowDate.getTime();

  const todayEvents = sorted.filter(
    (ev) => ev.startDateKey <= todayKey && ev.endDateKey >= todayKey
  );

  // Nejbližší nadcházející události (od teď dále, vč. pozdějších dnešních a budoucích)
  const upcomingEvents = sorted
    .filter((ev) => {
      if (ev.allDay) {
        return ev.endDateKey >= todayKey;
      }
      const endCheck = typeof ev.endMs === 'number' ? ev.endMs : ev.startMs;
      return typeof endCheck === 'number' && endCheck >= nowMs;
    })
    .slice(0, 12);

  return {
    isDemo: false,
    haConnected: true,
    year: year,
    month: month,
    todayKey: todayKey,
    calendars: calendars,
    events: sorted,
    todayEvents: todayEvents,
    upcomingEvents: upcomingEvents
  };
}

// ==========================================================================
// ČESKÁ HLASOVÁ UPOZORNĚNÍ (TTS) S DEDUPLIKACÍ
// ==========================================================================

export function getTtsConfigFromEnv(env = {}) {
  const enabled = String(env.TTS_REMINDER_ENABLED || '').toLowerCase() === 'true';
  const rawLead = Number(env.TTS_LEAD_MINUTES);
  const leadMinutes = Number.isFinite(rawLead) && rawLead >= 1 && rawLead <= 120
    ? Math.round(rawLead)
    : 15;
  const language = (typeof env.HA_TTS_LANGUAGE === 'string' && env.HA_TTS_LANGUAGE.trim())
    ? env.HA_TTS_LANGUAGE.trim()
    : 'cs';

  const playerEntity = typeof env.HA_TTS_PLAYER_ENTITY === 'string' ? env.HA_TTS_PLAYER_ENTITY.trim() : '';
  const ttsService = typeof env.HA_TTS_SERVICE === 'string' ? env.HA_TTS_SERVICE.trim() : '';
  const ttsEntityId = typeof env.HA_TTS_ENTITY_ID === 'string' ? env.HA_TTS_ENTITY_ID.trim() : '';

  const validPlayer = MEDIA_PLAYER_REGEX.test(playerEntity) ? playerEntity : '';
  const validService = SERVICE_NAME_REGEX.test(ttsService) ? ttsService : '';
  const validTtsEntity = TTS_ENTITY_REGEX.test(ttsEntityId) ? ttsEntityId : '';

  const ready = Boolean(
    validPlayer &&
    validService &&
    (validService !== 'speak' || validTtsEntity)
  );

  return {
    enabled: enabled,
    ready: ready,
    leadMinutes: leadMinutes,
    language: language,
    playerEntity: validPlayer,
    ttsService: validService,
    ttsEntityId: validTtsEntity
  };
}

export function discoverTtsCapabilities(haStates, haServices) {
  const states = Array.isArray(haStates) ? haStates : [];
  const mediaPlayers = states
    .filter((e) => e && MEDIA_PLAYER_REGEX.test(e.entity_id))
    .map((e) => {
      const friendlyName = (e.attributes && e.attributes.friendly_name) || e.entity_id;
      const combined = normalizeText(e.entity_id + ' ' + friendlyName);
      const isChromebookCandidate =
        combined.includes('chromebook') ||
        combined.includes('asus') ||
        combined.includes('tablet') ||
        combined.includes('browser_mod');
      return {
        entityId: e.entity_id,
        friendlyName: friendlyName,
        state: e.state,
        isChromebookCandidate: isChromebookCandidate
      };
    });

  const ttsEntities = states
    .filter((e) => e && TTS_ENTITY_REGEX.test(e.entity_id))
    .map((e) => ({
      entityId: e.entity_id,
      friendlyName: (e.attributes && e.attributes.friendly_name) || e.entity_id
    }));

  const ttsDomain = (Array.isArray(haServices) ? haServices : []).find(
    (d) => d && d.domain === 'tts'
  );
  const ttsServices = ttsDomain && ttsDomain.services
    ? Object.keys(ttsDomain.services)
    : [];

  return {
    mediaPlayers: mediaPlayers,
    chromebookCandidates: mediaPlayers.filter((p) => p.isChromebookCandidate),
    ttsEntities: ttsEntities,
    ttsServices: ttsServices
  };
}

export function buildCzechReminderMessage(event, minutesUntilStart) {
  const mins = Math.max(1, Math.round(Number(minutesUntilStart) || 15));
  const title = event && event.summary ? String(event.summary).trim() : 'nadcházející událost';
  const timePart = event && event.startTime ? ' v ' + event.startTime : '';

  let minWord = 'minut';
  if (mins === 1) {
    minWord = 'minutu';
  } else if (mins >= 2 && mins <= 4) {
    minWord = 'minuty';
  }

  return 'Upozornění z kalendáře. Za ' + mins + ' ' + minWord + ' začíná událost ' + title + timePart + '.';
}

// Bezpečné načtení a atomický zápis deduplikace (s Windows retry)
export function loadTtsAnnouncedState(stateFilePath = TTS_STATE_FILE) {
  try {
    if (!fs.existsSync(stateFilePath)) {
      return { announced: {} };
    }
    const raw = fs.readFileSync(stateFilePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.announced && typeof parsed.announced === 'object') {
      return { announced: parsed.announced };
    }
  } catch (err) {
    // Pokud je soubor poškozený, začneme čistým stavem
  }
  return { announced: {} };
}

function renameSyncWithRetry(tmpPath, targetPath) {
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (err) {
      const code = err && err.code;
      const retryable = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      if (!retryable || attempt === maxAttempts) {
        try {
          if (fs.existsSync(tmpPath)) {
            fs.unlinkSync(tmpPath);
          }
        } catch (cleanupErr) {
          // ignorovat
        }
        throw err;
      }
      // Krátká synchronní pauza (Windows antivirus / file lock)
      const waitUntil = Date.now() + attempt * 25;
      while (Date.now() < waitUntil) {
        // čekání
      }
    }
  }
}

export function saveTtsAnnouncedState(stateObj, stateFilePath = TTS_STATE_FILE, nowMs = Date.now()) {
  const announced = (stateObj && stateObj.announced) || {};
  const pruned = {};
  for (const key of Object.keys(announced)) {
    const entry = announced[key];
    const ts = entry && typeof entry.announcedAtMs === 'number' ? entry.announcedAtMs : nowMs;
    if (nowMs - ts <= MAX_ANNOUNCED_AGE_MS) {
      pruned[key] = entry;
    }
  }

  const payload = JSON.stringify({ announced: pruned, updatedAt: new Date(nowMs).toISOString() }, null, 2);
  const tmpPath = stateFilePath + '.tmp.' + process.pid + '.' + Date.now();
  fs.writeFileSync(tmpPath, payload, 'utf8');
  renameSyncWithRetry(tmpPath, stateFilePath);
  return { announced: pruned };
}

// Vrátí pouze ty události, které začínají přibližně za leadMinutes a ještě nebyly hlášeny
export function evaluateDueReminders(events, nowMs, config, announcedMap = {}) {
  const leadMinutes = (config && config.leadMinutes) || 15;
  const leadMs = leadMinutes * 60 * 1000;
  // Okno: událost začíná za (0 až leadMinutes + 1 min) – tedy nikdy nehlásíme pozdě ani příliš brzy
  // a deduplikace zaručí přesně 1 hlášení (typicky v ~15. minutě před začátkem)
  const upperWindowMs = leadMs + 60 * 1000;
  const lowerWindowMs = 60 * 1000;

  const due = [];
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.allDay || typeof ev.startMs !== 'number' || !ev.dedupeKey) {
      continue;
    }
    if (announcedMap[ev.dedupeKey]) {
      continue;
    }
    const diffMs = ev.startMs - nowMs;
    if (diffMs >= lowerWindowMs && diffMs <= upperWindowMs) {
      const minutesLeft = Math.max(1, Math.round(diffMs / 60000));
      due.push({
        event: ev,
        minutesLeft: minutesLeft,
        message: buildCzechReminderMessage(ev, minutesLeft)
      });
    }
  }
  return due;
}

export function buildHaTtsServiceCall(ttsConfig, message) {
  if (!ttsConfig || !ttsConfig.ready) {
    return {
      ok: false,
      error: 'Hlasová upozornění (TTS) nejsou kompletně nakonfigurována v .env (chybí HA_TTS_PLAYER_ENTITY nebo HA_TTS_SERVICE).'
    };
  }

  const cleanMsg = String(message || '').trim().slice(0, 240);
  if (!cleanMsg) {
    return { ok: false, error: 'Chybí text hlášení.' };
  }

  // Moderní služba Home Assistantu: tts.speak
  if (ttsConfig.ttsService === 'speak') {
    return {
      ok: true,
      endpoint: '/api/services/tts/speak',
      body: {
        entity_id: ttsConfig.ttsEntityId,
        media_player_entity_id: ttsConfig.playerEntity,
        message: cleanMsg,
        language: ttsConfig.language
      }
    };
  }

  // Starší / specifické služby HA (např. tts.google_translate_say, tts.cloud_say)
  return {
    ok: true,
    endpoint: '/api/services/tts/' + encodeURIComponent(ttsConfig.ttsService),
    body: {
      entity_id: ttsConfig.playerEntity,
      message: cleanMsg,
      language: ttsConfig.language
    }
  };
}
