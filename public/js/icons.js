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
    var color = isHeating ? '#f59e0b' : '#64748b';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M12 3c.5 3.2-2.2 4.8-2.2 7.4 0 1.4 1 2.4 2.2 2.4 1.5 0 2.5-1.3 2.3-3.1 1.8 1.5 2.7 3.5 2.7 5.6 0 3.2-2.3 5.7-5.2 5.7-3.1 0-5.8-2.5-5.8-6 0-4.2 3.3-7.6 6-12z" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linejoin="round" />' +
      '</svg>';
  }

  DomaciPanel.Icons = {
    getWeatherIcon: getWeatherIcon,
    getBatteryIcon: getBatteryIcon,
    getDeviceIcon: getDeviceIcon,
    getClimateIcon: getClimateIcon,
    getFlameIcon: getFlameIcon
  };

  global.DomaciPanel = DomaciPanel;
}(window));
