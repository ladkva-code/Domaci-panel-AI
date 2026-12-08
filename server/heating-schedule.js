import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SCHEDULE_FILE_PATH = path.resolve(__dirname, 'heating-schedule.json');

const VALID_PROFILES = ['weekdays', 'weekend'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SLOT_ID_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const MIN_TEMP_C = 12.0;
const MAX_TEMP_C = 28.0;
const MAX_SLOTS_PER_PROFILE = 12;

/* Výchozí časové bloky převzaté z public/js/demo-data.js */
const DEFAULT_WEEKDAYS_SLOTS = [
  { id: 'wd-1', start: '06:00', end: '08:00', label: 'Ráno', targetTempC: 21.5 },
  { id: 'wd-2', start: '08:00', end: '15:30', label: 'Přes den', targetTempC: 19.0 },
  { id: 'wd-3', start: '15:30', end: '22:00', label: 'Večer', targetTempC: 21.5 },
  { id: 'wd-4', start: '22:00', end: '06:00', label: 'Noc', targetTempC: 18.5 }
];

const DEFAULT_WEEKEND_SLOTS = [
  { id: 'we-1', start: '07:30', end: '12:00', label: 'Dopoledne', targetTempC: 21.5 },
  { id: 'we-2', start: '12:00', end: '17:00', label: 'Odpoledne', targetTempC: 21.0 },
  { id: 'we-3', start: '17:00', end: '22:30', label: 'Večer', targetTempC: 21.5 },
  { id: 'we-4', start: '22:30', end: '07:30', label: 'Noc', targetTempC: 18.5 }
];

function cloneSlots(slots) {
  return slots.map((slot) => ({
    id: slot.id,
    start: slot.start,
    end: slot.end,
    label: slot.label,
    targetTempC: slot.targetTempC
  }));
}

function getDefaultActiveProfile() {
  const day = new Date().getDay();
  return (day === 0 || day === 6) ? 'weekend' : 'weekdays';
}

export function createDefaultHeatingSchedule() {
  return {
    version: 1,
    source: 'panel',
    independentFromSmartLife: true,
    activeProfile: getDefaultActiveProfile(),
    updatedAt: null,
    weekdays: cloneSlots(DEFAULT_WEEKDAYS_SLOTS),
    weekend: cloneSlots(DEFAULT_WEEKEND_SLOTS)
  };
}

function validateTemperature(rawValue) {
  if (typeof rawValue === 'boolean' || rawValue === null || rawValue === undefined || rawValue === '') {
    return null;
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num)) {
    return null;
  }
  if (num < MIN_TEMP_C || num > MAX_TEMP_C) {
    return null;
  }
  const roundedHalf = Math.round(num * 2) / 2;
  if (Math.abs(num - roundedHalf) > 1e-6) {
    return null;
  }
  return roundedHalf;
}

function validateSlot(rawSlot, index, profileKey) {
  if (!rawSlot || typeof rawSlot !== 'object') {
    throw new Error('Neplatný časový blok v profilu ' + profileKey + ' (položka ' + (index + 1) + ').');
  }

  const rawId = typeof rawSlot.id === 'string' && rawSlot.id.trim()
    ? rawSlot.id.trim()
    : (profileKey === 'weekend' ? 'we-' : 'wd-') + (index + 1);
  if (!SLOT_ID_RE.test(rawId)) {
    throw new Error('Neplatné ID časového bloku: ' + rawId + '.');
  }

  const start = typeof rawSlot.start === 'string' ? rawSlot.start.trim() : '';
  const end = typeof rawSlot.end === 'string' ? rawSlot.end.trim() : '';
  if (!TIME_RE.test(start) || !TIME_RE.test(end)) {
    throw new Error('Čas v bloku „' + rawId + '“ musí být ve formátu HH:MM.');
  }

  const label = typeof rawSlot.label === 'string' ? rawSlot.label.trim() : '';
  if (!label || label.length > 40) {
    throw new Error('Název časového bloku „' + rawId + '“ musí mít 1 až 40 znaků.');
  }

  const temp = validateTemperature(rawSlot.targetTempC);
  if (temp === null) {
    throw new Error('Teplota v bloku „' + label + '“ musí být v rozsahu 12 až 28 °C po 0,5 °C.');
  }

  return {
    id: rawId,
    start: start,
    end: end,
    label: label,
    targetTempC: temp
  };
}

function validateSlotsArray(rawSlots, profileKey) {
  if (!Array.isArray(rawSlots) || rawSlots.length === 0 || rawSlots.length > MAX_SLOTS_PER_PROFILE) {
    throw new Error('Profil ' + profileKey + ' musí obsahovat 1 až ' + MAX_SLOTS_PER_PROFILE + ' časových bloků.');
  }

  const seenIds = new Set();
  const normalized = [];

  for (let i = 0; i < rawSlots.length; i++) {
    const valid = validateSlot(rawSlots[i], i, profileKey);
    if (seenIds.has(valid.id)) {
      throw new Error('Duplicitní ID časového bloku: ' + valid.id + '.');
    }
    seenIds.add(valid.id);
    normalized.push(valid);
  }

  return normalized;
}

function sleepSyncMs(ms) {
  try {
    const sab = new SharedArrayBuffer(4);
    const view = new Int32Array(sab);
    Atomics.wait(view, 0, 0, ms);
  } catch (e) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      /* Krátká synchronní prodleva při dočasném zámku souboru ve Windows */
    }
  }
}

function renameFileWithRetry(tmpPath, filePath) {
  const maxAttempts = 5;
  const retryableCodes = ['EPERM', 'EBUSY', 'EACCES'];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      const code = err && err.code ? err.code : '';
      if (attempt < maxAttempts && retryableCodes.includes(code)) {
        sleepSyncMs(40 * attempt);
        continue;
      }
      throw err;
    }
  }
}

function writeScheduleFileAtomically(filePath, scheduleObj) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const tmpPath = filePath + '.tmp.' + process.pid + '.' + crypto.randomBytes(4).toString('hex');
  const serialized = JSON.stringify(scheduleObj, null, 2) + '\n';

  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    renameFileWithRetry(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch (cleanupErr) {
      /* Ignorovat chybu úklidu dočasného souboru */
    }
    throw err;
  }
}

function normalizeStoredSchedule(parsed) {
  const fallback = createDefaultHeatingSchedule();
  if (!parsed || typeof parsed !== 'object') {
    return fallback;
  }

  const activeProfile = VALID_PROFILES.includes(parsed.activeProfile)
    ? parsed.activeProfile
    : fallback.activeProfile;

  let weekdays = fallback.weekdays;
  let weekend = fallback.weekend;

  try {
    if (Array.isArray(parsed.weekdays)) {
      weekdays = validateSlotsArray(parsed.weekdays, 'weekdays');
    }
  } catch (err) {
    weekdays = fallback.weekdays;
  }

  try {
    if (Array.isArray(parsed.weekend)) {
      weekend = validateSlotsArray(parsed.weekend, 'weekend');
    }
  } catch (err) {
    weekend = fallback.weekend;
  }

  const updatedAt = (typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim())
    ? parsed.updatedAt.trim()
    : null;

  return {
    version: 1,
    source: 'panel',
    independentFromSmartLife: true,
    activeProfile: activeProfile,
    updatedAt: updatedAt,
    weekdays: weekdays,
    weekend: weekend
  };
}

export function loadHeatingSchedule(filePath = SCHEDULE_FILE_PATH) {
  try {
    if (!fs.existsSync(filePath)) {
      const initial = createDefaultHeatingSchedule();
      try {
        writeScheduleFileAtomically(filePath, initial);
      } catch (initWriteErr) {
        console.error('Upozornění: nepodařilo se vytvořit výchozí soubor rozvrhu:', initWriteErr.message);
      }
      return initial;
    }

    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return normalizeStoredSchedule(parsed);
  } catch (err) {
    console.error('Chyba načítání uloženého rozvrhu vytápění, použit výchozí rozvrh:', err.message);
    return createDefaultHeatingSchedule();
  }
}

/* Aktualizuje vybraný profil a/nebo jednotlivé časové bloky – nikdy nevolá Home Assistant */
export function updateHeatingSchedule(payload, filePath = SCHEDULE_FILE_PATH) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const err = new Error('Neplatný požadavek pro uložení časového rozvrhu.');
    err.statusCode = 400;
    throw err;
  }

  const current = loadHeatingSchedule(filePath);
  const next = {
    version: 1,
    source: 'panel',
    independentFromSmartLife: true,
    activeProfile: current.activeProfile,
    updatedAt: new Date().toISOString(),
    weekdays: cloneSlots(current.weekdays),
    weekend: cloneSlots(current.weekend)
  };

  let changed = false;

  if (payload.activeProfile !== undefined) {
    if (typeof payload.activeProfile !== 'string' || !VALID_PROFILES.includes(payload.activeProfile)) {
      const err = new Error('Neplatný profil rozvrhu. Povolené hodnoty jsou weekdays nebo weekend.');
      err.statusCode = 400;
      throw err;
    }
    next.activeProfile = payload.activeProfile;
    changed = true;
  }

  if (payload.weekdays !== undefined) {
    try {
      next.weekdays = validateSlotsArray(payload.weekdays, 'weekdays');
    } catch (validationErr) {
      validationErr.statusCode = 400;
      throw validationErr;
    }
    changed = true;
  }

  if (payload.weekend !== undefined) {
    try {
      next.weekend = validateSlotsArray(payload.weekend, 'weekend');
    } catch (validationErr) {
      validationErr.statusCode = 400;
      throw validationErr;
    }
    changed = true;
  }

  /* Úprava jednoho konkrétního časového bloku */
  if (payload.slotUpdate !== undefined) {
    const upd = payload.slotUpdate;
    if (!upd || typeof upd !== 'object' || !VALID_PROFILES.includes(upd.profile)) {
      const err = new Error('Neplatná úprava časového bloku: chybí platný profil (weekdays/weekend).');
      err.statusCode = 400;
      throw err;
    }
    const targetList = next[upd.profile];
    const slotId = typeof upd.id === 'string' ? upd.id.trim() : '';
    const idx = targetList.findIndex((item) => item.id === slotId);
    if (idx === -1) {
      const err = new Error('Časový blok s ID „' + slotId + '“ nebyl nalezen.');
      err.statusCode = 404;
      throw err;
    }

    const merged = {
      id: targetList[idx].id,
      start: upd.start !== undefined ? upd.start : targetList[idx].start,
      end: upd.end !== undefined ? upd.end : targetList[idx].end,
      label: upd.label !== undefined ? upd.label : targetList[idx].label,
      targetTempC: upd.targetTempC !== undefined ? upd.targetTempC : targetList[idx].targetTempC
    };

    try {
      targetList[idx] = validateSlot(merged, idx, upd.profile);
    } catch (slotErr) {
      slotErr.statusCode = 400;
      throw slotErr;
    }
    changed = true;
  }

  /* Přidání jednoho časového bloku */
  if (payload.slotAdd !== undefined) {
    const add = payload.slotAdd;
    if (!add || typeof add !== 'object' || !VALID_PROFILES.includes(add.profile)) {
      const err = new Error('Neplatné přidání časového bloku: chybí platný profil (weekdays/weekend).');
      err.statusCode = 400;
      throw err;
    }
    const targetList = next[add.profile];
    if (targetList.length >= MAX_SLOTS_PER_PROFILE) {
      const err = new Error('Profil může obsahovat maximálně ' + MAX_SLOTS_PER_PROFILE + ' časových bloků.');
      err.statusCode = 400;
      throw err;
    }

    const prefix = add.profile === 'weekend' ? 'we-' : 'wd-';
    let generatedId = typeof add.id === 'string' ? add.id.trim() : '';
    if (!generatedId) {
      let seq = targetList.length + 1;
      while (targetList.some((item) => item.id === prefix + seq)) {
        seq += 1;
      }
      generatedId = prefix + seq;
    } else if (targetList.some((item) => item.id === generatedId)) {
      const err = new Error('Duplicitní ID časového bloku: ' + generatedId + '.');
      err.statusCode = 400;
      throw err;
    }

    try {
      const validAdded = validateSlot({
        id: generatedId,
        start: add.start,
        end: add.end,
        label: add.label,
        targetTempC: add.targetTempC
      }, targetList.length, add.profile);
      targetList.push(validAdded);
    } catch (addErr) {
      addErr.statusCode = 400;
      throw addErr;
    }
    changed = true;
  }

  /* Odstranění jednoho časového bloku (vždy musí zůstat alespoň 1 blok) */
  if (payload.slotDelete !== undefined) {
    const del = payload.slotDelete;
    if (!del || typeof del !== 'object' || !VALID_PROFILES.includes(del.profile)) {
      const err = new Error('Neplatné smazání časového bloku: chybí platný profil (weekdays/weekend).');
      err.statusCode = 400;
      throw err;
    }
    const targetList = next[del.profile];
    const slotId = typeof del.id === 'string' ? del.id.trim() : '';
    const idx = targetList.findIndex((item) => item.id === slotId);
    if (idx === -1) {
      const err = new Error('Časový blok s ID „' + slotId + '“ nebyl nalezen.');
      err.statusCode = 404;
      throw err;
    }
    if (targetList.length <= 1) {
      const err = new Error('V profilu musí zůstat alespoň 1 časový blok.');
      err.statusCode = 400;
      throw err;
    }
    targetList.splice(idx, 1);
    changed = true;
  }

  if (!changed) {
    const err = new Error('Požadavek neobsahuje žádnou změnu rozvrhu (activeProfile, weekdays, weekend, slotUpdate, slotAdd ani slotDelete).');
    err.statusCode = 400;
    throw err;
  }

  writeScheduleFileAtomically(filePath, next);
  return next;
}
