/* ==========================================================================
   Domácí panel - Jednoduché inline SVG ikony (ES5, Android 4.1.2 kompatibilní)
   Bez složitých filtrů a bez externích závislostí.
   ========================================================================== */
(function (global) {
  'use strict';

  var DomaciPanel = global.DomaciPanel || {};

  function getWeatherIcon(code, size) {
    var s = size || 48;
    var open = '<svg xmlns="http://www.w3.org/2000/svg" width="' + s + '" height="' + s + '" viewBox="0 0 48 48" aria-hidden="true">';
    var close = '</svg>';

    if (code === 'sun') {
      return open +
        '<circle cx="24" cy="24" r="9" fill="#fbbf24" />' +
        '<g stroke="#fbbf24" stroke-width="2.6" stroke-linecap="round">' +
        '<line x1="24" y1="5" x2="24" y2="10" />' +
        '<line x1="24" y1="38" x2="24" y2="43" />' +
        '<line x1="5" y1="24" x2="10" y2="24" />' +
        '<line x1="38" y1="24" x2="43" y2="24" />' +
        '<line x1="10.6" y1="10.6" x2="14.1" y2="14.1" />' +
        '<line x1="33.9" y1="33.9" x2="37.4" y2="37.4" />' +
        '<line x1="37.4" y1="10.6" x2="33.9" y2="14.1" />' +
        '<line x1="14.1" y1="33.9" x2="10.6" y2="37.4" />' +
        '</g>' + close;
    }

    if (code === 'partly-cloudy') {
      return open +
        '<circle cx="19" cy="18" r="7" fill="#fbbf24" />' +
        '<g stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round">' +
        '<line x1="19" y1="6" x2="19" y2="9" />' +
        '<line x1="7" y1="18" x2="10" y2="18" />' +
        '<line x1="10.5" y1="9.5" x2="12.7" y2="11.7" />' +
        '<line x1="27.5" y1="9.5" x2="25.3" y2="11.7" />' +
        '</g>' +
        '<path d="M16 36h18c4.4 0 8-3.4 8-7.6 0-3.9-3-7.1-6.9-7.5C33.8 16.8 30 14 25.5 14c-4.9 0-9 3.5-9.8 8.2C12.4 22.8 10 25.6 10 29c0 3.9 2.7 7 6 7z" fill="#cbd5e1" />' +
        close;
    }

    if (code === 'rain') {
      return open +
        '<path d="M13 29h21c4.1 0 7.5-3.2 7.5-7.2 0-3.7-2.8-6.7-6.5-7.1C33.8 10.9 30.2 8 25.9 8c-4.7 0-8.6 3.3-9.3 7.8C13.5 16.4 11 19 11 22.3c0 3.7 2.8 6.7 6.5 6.7z" fill="#94a3b8" />' +
        '<g stroke="#38bdf8" stroke-width="2.6" stroke-linecap="round">' +
        '<line x1="17" y1="33" x2="14.5" y2="41" />' +
        '<line x1="24.5" y1="33" x2="22" y2="41" />' +
        '<line x1="32" y1="33" x2="29.5" y2="41" />' +
        '</g>' + close;
    }

    if (code === 'storm') {
      return open +
        '<path d="M13 28h21c4.1 0 7.5-3.2 7.5-7.2 0-3.7-2.8-6.7-6.5-7.1C33.8 9.9 30.2 7 25.9 7c-4.7 0-8.6 3.3-9.3 7.8C13.5 15.4 11 18 11 21.3c0 3.7 2.8 6.7 6.5 6.7z" fill="#94a3b8" />' +
        '<polygon points="25,28 19,37 24,37 21.5,44 30,34 25,34" fill="#fbbf24" />' +
        close;
    }

    if (code === 'snow') {
      return open +
        '<path d="M13 29h21c4.1 0 7.5-3.2 7.5-7.2 0-3.7-2.8-6.7-6.5-7.1C33.8 10.9 30.2 8 25.9 8c-4.7 0-8.6 3.3-9.3 7.8C13.5 16.4 11 19 11 22.3c0 3.7 2.8 6.7 6.5 6.7z" fill="#cbd5e1" />' +
        '<circle cx="17" cy="36" r="2.2" fill="#e2e8f0" />' +
        '<circle cx="24" cy="39" r="2.2" fill="#e2e8f0" />' +
        '<circle cx="31" cy="36" r="2.2" fill="#e2e8f0" />' +
        close;
    }

    /* Výchozí: zataženo */
    return open +
      '<path d="M13 35h22c4.4 0 8-3.4 8-7.6 0-3.9-3-7.1-6.9-7.5C34.8 15.8 31 13 26.5 13c-4.9 0-9 3.5-9.8 8.2C13.4 21.8 11 24.6 11 28c0 3.9 2.7 7 6 7z" fill="#94a3b8" />' +
      close;
  }

  function getBatteryIcon(batteryPct) {
    var hasValue = typeof batteryPct === 'number' && !isNaN(batteryPct);
    var level = hasValue ? Math.max(0, Math.min(100, batteryPct)) : 0;
    var fillWidth = Math.round((level / 100) * 14);
    var fillColor = '#4ade80';

    if (!hasValue) {
      fillColor = '#475569';
    } else if (level <= 20) {
      fillColor = '#f87171';
    } else if (level <= 45) {
      fillColor = '#fbbf24';
    }

    var body = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="12" viewBox="0 0 22 12" aria-hidden="true">' +
      '<rect x="1" y="1.5" width="18" height="9" rx="1.5" ry="1.5" fill="none" stroke="' + (hasValue ? '#8a9bb5' : '#475569') + '" stroke-width="1.4" />' +
      '<rect x="19.5" y="4" width="2" height="4" rx="0.6" ry="0.6" fill="' + (hasValue ? '#8a9bb5' : '#475569') + '" />';

    if (hasValue && fillWidth > 0) {
      body += '<rect x="3" y="3.5" width="' + fillWidth + '" height="5" rx="0.5" ry="0.5" fill="' + fillColor + '" />';
    }

    body += '</svg>';
    return body;
  }

  function getDeviceIcon(iconType, isOn) {
    var stroke = isOn ? '#4ade80' : '#7d91ad';
    var accent = isOn ? '#fbbf24' : '#7d91ad';
    var open = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">';
    var close = '</svg>';

    if (iconType === 'socket') {
      return open +
        '<rect x="4" y="4" width="20" height="20" rx="4" ry="4" fill="none" stroke="' + stroke + '" stroke-width="2" />' +
        '<circle cx="10.5" cy="14" r="1.6" fill="' + stroke + '" />' +
        '<circle cx="17.5" cy="14" r="1.6" fill="' + stroke + '" />' +
        '<line x1="14" y1="8.5" x2="14" y2="11" stroke="' + stroke + '" stroke-width="1.8" stroke-linecap="round" />' +
        close;
    }

    if (iconType === 'pergola-lights') {
      return open +
        '<path d="M14 5c-4 0-7 3-7 6.8 0 2.5 1.3 4.6 3.2 5.8.5.4.8 1 .8 1.6V20h6v-.8c0-.6.3-1.2.8-1.6 1.9-1.2 3.2-3.3 3.2-5.8C21 8 18 5 14 5z" fill="none" stroke="' + accent + '" stroke-width="2" />' +
        '<line x1="11" y1="23" x2="17" y2="23" stroke="' + accent + '" stroke-width="2" stroke-linecap="round" />' +
        close;
    }

    /* Výchozí ikona vypínače pro budoucí zařízení */
    return open +
      '<circle cx="14" cy="14" r="9" fill="none" stroke="' + stroke + '" stroke-width="2" />' +
      '<line x1="14" y1="8" x2="14" y2="15" stroke="' + stroke + '" stroke-width="2" stroke-linecap="round" />' +
      close;
  }

  function getClimateIcon(isOn) {
    var stroke = isOn ? '#38bdf8' : '#7d91ad';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">' +
      '<rect x="2" y="4" width="20" height="10" rx="2" ry="2" fill="none" stroke="' + stroke + '" stroke-width="1.8" />' +
      '<line x1="6" y1="11" x2="18" y2="11" stroke="' + stroke + '" stroke-width="1.6" stroke-linecap="round" />' +
      '<line x1="7" y1="17" x2="6" y2="20" stroke="' + stroke + '" stroke-width="1.6" stroke-linecap="round" />' +
      '<line x1="12" y1="17" x2="12" y2="20.5" stroke="' + stroke + '" stroke-width="1.6" stroke-linecap="round" />' +
      '<line x1="17" y1="17" x2="18" y2="20" stroke="' + stroke + '" stroke-width="1.6" stroke-linecap="round" />' +
      '</svg>';
  }

  function getFlameIcon(isHeating) {
    var color = isHeating ? '#f97316' : '#64748b';
    var fill = isHeating ? '#f97316' : 'none';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M12.5 2.5c.6 3.4-2.3 5.1-2.3 7.8 0 1.4 1 2.4 2.2 2.4 1.5 0 2.4-1.3 2.2-3.1 2 1.6 3 3.7 3 6 0 3.4-2.5 6-5.7 6-3.3 0-6.2-2.6-6.2-6.3 0-4.4 3.6-8 6.8-12.8z" fill="' + fill + '" stroke="' + color + '" stroke-width="1.6" stroke-linejoin="round" />' +
      '</svg>';
  }

  function getThermostatIcon() {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M14 14.76V5a2 2 0 1 0-4 0v9.76a4 4 0 1 0 4 0z" fill="none" stroke="#60a5fa" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />' +
      '<circle cx="12" cy="17.5" r="1.6" fill="#60a5fa" />' +
      '</svg>';
  }

  function getPowerIcon(isOn) {
    var color = isOn ? '#4ade80' : '#94a3b8';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M18.36 6.64a9 9 0 1 1-12.73 0" fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linecap="round" />' +
      '<line x1="12" y1="2.5" x2="12" y2="11.5" stroke="' + color + '" stroke-width="2.2" stroke-linecap="round" />' +
      '</svg>';
  }

  function getAutoModeIcon(isAuto) {
    var color = isAuto ? '#38bdf8' : '#94a3b8';
    var letter = isAuto ? 'A' : 'R';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9.5" fill="none" stroke="' + color + '" stroke-width="1.9" />' +
      '<text x="12" y="16" text-anchor="middle" fill="' + color + '" font-size="11.5" font-weight="bold" font-family="Arial, sans-serif">' + letter + '</text>' +
      '</svg>';
  }

  function getCameraIcon(size, color) {
    var w = size || 20;
    var h = Math.round(w * 0.78);
    var stroke = color || '#cbd5e1';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 28 22" aria-hidden="true">' +
      '<rect x="1.5" y="3.5" width="17" height="15" rx="2.5" ry="2.5" fill="none" stroke="' + stroke + '" stroke-width="2" />' +
      '<polygon points="19,8.5 26.5,4.5 26.5,17.5 19,13.5" fill="none" stroke="' + stroke + '" stroke-width="2" stroke-linejoin="round" />' +
      '</svg>';
  }

  function getCameraControlIcon(type, isActive) {
    var open = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">';
    var close = '</svg>';

    if (type === 'pause') {
      return open +
        '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="#f1f5f9" />' +
        '<rect x="14" y="4.5" width="4" height="15" rx="1" fill="#f1f5f9" />' +
        close;
    }

    if (type === 'play') {
      return open +
        '<polygon points="7,4.5 19,12 7,19.5" fill="#38bdf8" />' +
        close;
    }

    if (type === 'snapshot') {
      return open +
        '<path d="M4 7.5h3l1.6-2.2h6.8L17 7.5h3a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9.5a2 2 0 0 1 2-2z" fill="none" stroke="#f1f5f9" stroke-width="1.9" stroke-linejoin="round" />' +
        '<circle cx="12" cy="13.5" r="3.4" fill="none" stroke="#f1f5f9" stroke-width="1.9" />' +
        close;
    }

    if (type === 'record') {
      var recColor = isActive ? '#ef4444' : '#dc2626';
      return open +
        '<circle cx="12" cy="12" r="5.5" fill="' + recColor + '" />' +
        (isActive ? '<circle cx="12" cy="12" r="9.2" fill="none" stroke="#fca5a5" stroke-width="1.6" />' : '') +
        close;
    }

    /* fullscreen */
    return open +
      '<polyline points="4,9 4,4 9,4" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />' +
      '<polyline points="15,4 20,4 20,9" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />' +
      '<polyline points="20,15 20,20 15,20" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />' +
      '<polyline points="9,20 4,20 4,15" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />' +
      close;
  }

  function getMusicNoteIcon(size, color) {
    var s = size || 24;
    var stroke = color || '#38bdf8';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M9 18V5l12-2v13" fill="none" stroke="' + stroke + '" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />' +
      '<circle cx="6" cy="18" r="3" fill="none" stroke="' + stroke + '" stroke-width="1.9" />' +
      '<circle cx="18" cy="16" r="3" fill="none" stroke="' + stroke + '" stroke-width="1.9" />' +
      '</svg>';
  }

  function getSpeakerIcon(isActive, size) {
    var s = size || 22;
    var stroke = isActive ? '#38bdf8' : '#7d91ad';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<rect x="5" y="2.5" width="14" height="19" rx="2.5" ry="2.5" fill="none" stroke="' + stroke + '" stroke-width="1.8" />' +
      '<circle cx="12" cy="7.5" r="1.4" fill="' + stroke + '" />' +
      '<circle cx="12" cy="15" r="3.6" fill="none" stroke="' + stroke + '" stroke-width="1.8" />' +
      '<circle cx="12" cy="15" r="1.1" fill="' + stroke + '" />' +
      '</svg>';
  }

  function getMediaControlIcon(type, isActive) {
    var s = 18;
    var color = isActive ? '#38bdf8' : '#eef4fc';
    var open = '<svg xmlns="http://www.w3.org/2000/svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">';
    var close = '</svg>';

    if (type === 'play') {
      return open + '<polygon points="7,4.5 20,12 7,19.5" fill="' + color + '" />' + close;
    }
    if (type === 'pause') {
      return open +
        '<rect x="6" y="4.5" width="4.2" height="15" rx="1" fill="' + color + '" />' +
        '<rect x="13.8" y="4.5" width="4.2" height="15" rx="1" fill="' + color + '" />' +
        close;
    }
    if (type === 'prev') {
      return open +
        '<rect x="5" y="5" width="2.6" height="14" rx="0.8" fill="' + color + '" />' +
        '<polygon points="19,5 9.5,12 19,19" fill="' + color + '" />' +
        close;
    }
    if (type === 'next') {
      return open +
        '<polygon points="5,5 14.5,12 5,19" fill="' + color + '" />' +
        '<rect x="16.4" y="5" width="2.6" height="14" rx="0.8" fill="' + color + '" />' +
        close;
    }
    if (type === 'mute') {
      var mColor = isActive ? '#f87171' : '#cbd5e1';
      return open +
        '<polygon points="4,9 9,9 14,5 14,19 9,15 4,15" fill="none" stroke="' + mColor + '" stroke-width="1.8" stroke-linejoin="round" />' +
        (isActive
          ? '<line x1="17" y1="9" x2="21.5" y2="15" stroke="' + mColor + '" stroke-width="2" stroke-linecap="round" />' +
            '<line x1="21.5" y1="9" x2="17" y2="15" stroke="' + mColor + '" stroke-width="2" stroke-linecap="round" />'
          : '<path d="M17.5 8.5a5 5 0 0 1 0 7" fill="none" stroke="' + mColor + '" stroke-width="1.8" stroke-linecap="round" />') +
        close;
    }
    /* switch */
    return open +
      '<polyline points="16,3 20,7 16,11" fill="none" stroke="' + color + '" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />' +
      '<line x1="4" y1="7" x2="20" y2="7" stroke="' + color + '" stroke-width="1.9" stroke-linecap="round" />' +
      '<polyline points="8,13 4,17 8,21" fill="none" stroke="' + color + '" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />' +
      '<line x1="20" y1="17" x2="4" y2="17" stroke="' + color + '" stroke-width="1.9" stroke-linecap="round" />' +
      close;
  }

  function getCalendarIcon(size, color) {
    var s = size || 20;
    var stroke = color || '#38bdf8';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5" ry="2.5" fill="none" stroke="' + stroke + '" stroke-width="1.8" />' +
      '<line x1="3" y1="9.5" x2="21" y2="9.5" stroke="' + stroke + '" stroke-width="1.6" />' +
      '<line x1="8" y1="2.5" x2="8" y2="6" stroke="' + stroke + '" stroke-width="1.8" stroke-linecap="round" />' +
      '<line x1="16" y1="2.5" x2="16" y2="6" stroke="' + stroke + '" stroke-width="1.8" stroke-linecap="round" />' +
      '</svg>';
  }

  function getBellIcon(isActive, size) {
    var s = size || 18;
    var stroke = isActive ? '#4ade80' : '#8a9bb5';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8.5-3 8.5h18s-3-1.5-3-8.5" fill="none" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round" />' +
      '<path d="M10 20a2.2 2.2 0 0 0 4 0" fill="none" stroke="' + stroke + '" stroke-width="1.8" stroke-linecap="round" />' +
      '</svg>';
  }

  DomaciPanel.Icons = {
    getWeatherIcon: getWeatherIcon,
    getBatteryIcon: getBatteryIcon,
    getDeviceIcon: getDeviceIcon,
    getClimateIcon: getClimateIcon,
    getFlameIcon: getFlameIcon,
    getThermostatIcon: getThermostatIcon,
    getPowerIcon: getPowerIcon,
    getAutoModeIcon: getAutoModeIcon,
    getCameraIcon: getCameraIcon,
    getCameraControlIcon: getCameraControlIcon,
    getMusicNoteIcon: getMusicNoteIcon,
    getSpeakerIcon: getSpeakerIcon,
    getMediaControlIcon: getMediaControlIcon,
    getCalendarIcon: getCalendarIcon,
    getBellIcon: getBellIcon
  };

  global.DomaciPanel = DomaciPanel;
}(window));

