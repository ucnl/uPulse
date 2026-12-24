const UWApp = (() => {
  const APP_VERSION = '1.0.0';
  let port, deviceManager;
  let isConnected = false;
  let pollTimer = null, ageTimer = null, watchdogTimer = null;
  let cycleIndex = 0, diverIndex = 0;
  let divers = [];
  let activeAddress = null;
  let isPolling = false;

  // DOM
  let connIndicator, statusText, deviceLabel, btnConnect, diversBar;

  function init() {
	  
    window.UWApp = UWApp;
    connIndicator = document.getElementById('conn-indicator');
    statusText = document.getElementById('status-text');
    deviceLabel = document.getElementById('device-label');
    btnConnect = document.getElementById('btn-connect');
    diversBar = document.getElementById('divers-bar');

    document.getElementById('btn-theme').onclick = cycleTheme;
	document.getElementById('btn-lang').onclick = toggleLang;
    btnConnect.onclick = toggleConnection;
    document.getElementById('btn-settings').onclick = openSettings;

    port = new UWPort(9600);
    deviceManager = new UWDeviceManager();

    port.addEventListener('stateChanged', updateButtons);
    port.addEventListener('deviceInfo', (e) => onDeviceInfo(e.detail));
    port.addEventListener('ptITG3VResponse', (e) => onITGResponse(e.detail));
	port.addEventListener('packetResponse', (e) => onITGResponse(e.detail));
    port.addEventListener('packetRequestTimeout', onITGTimeout);
	port.addEventListener('ambData', (e) => onAmbData(e.detail));
    port.addEventListener('timeout', onPortTimeout);
    port.addEventListener('error', e => setStatus('Ошибка: ' + e.detail.message));
	port.addEventListener('log', (e) => console.log('[PORT]', e.detail.message));

    deviceManager.addEventListener('deviceUpdated', () => renderDivers());
    deviceManager.addEventListener('deviceTimeout', () => renderDivers());
    deviceManager.addEventListener('ageUpdated', () => renderDivers());

    loadSettings();
    I18N.apply();
	document.getElementById('btn-lang').textContent = I18N.getLang().toUpperCase();
    updateButtons();
    renderDivers();

    ageTimer = setInterval(() => {
      deviceManager.tickAge();
    }, 1000);
  }

  // ===== Настройки =====
  function loadSettings() {
    const addrs = localStorage.getItem('uw.addresses') || '1,2';
    document.getElementById('cfg-addresses').value = addrs;
    document.getElementById('cfg-tx').value = localStorage.getItem('uw.tx') || '0';
    document.getElementById('cfg-rx').value = localStorage.getItem('uw.rx') || '0';
    document.getElementById('cfg-salinity').value = localStorage.getItem('uw.salinity') || '0';
    document.getElementById('cfg-gravity').value = localStorage.getItem('uw.gravity') || '9.8';
    document.getElementById('cfg-dpt-every').value = localStorage.getItem('uw.dptEvery') || '3';
    document.getElementById('cfg-bat-every').value = localStorage.getItem('uw.batEvery') || '10';
    const theme = localStorage.getItem('uw.theme') || 'dark';
    document.documentElement.setAttribute('data-theme', theme);

    divers = parseAddresses(addrs);
    divers.forEach(a => deviceManager.getOrCreateDevice(a, 'logical'));
  }

  function parseAddresses(str) {
    return str.split(',').map(s => parseInt(s.trim(), 10))
      .filter(n => !isNaN(n) && n >= 1 && n <= 254);
  }

  function applySettings() {
    const addrs = document.getElementById('cfg-addresses').value;
    localStorage.setItem('uw.addresses', addrs);
    localStorage.setItem('uw.tx', document.getElementById('cfg-tx').value);
    localStorage.setItem('uw.rx', document.getElementById('cfg-rx').value);
    localStorage.setItem('uw.salinity', document.getElementById('cfg-salinity').value);
    localStorage.setItem('uw.gravity', document.getElementById('cfg-gravity').value);
    localStorage.setItem('uw.dptEvery', document.getElementById('cfg-dpt-every').value);
    localStorage.setItem('uw.batEvery', document.getElementById('cfg-bat-every').value);

    divers = parseAddresses(addrs);
    divers.forEach(a => deviceManager.getOrCreateDevice(a, 'logical'));
    renderDivers();
    closeSettings();
    setStatus('Настройки применены');
  }

  function openSettings() { document.getElementById('settings-overlay').style.display = 'flex'; }
  function closeSettings() { document.getElementById('settings-overlay').style.display = 'none'; }

  function cycleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('uw.theme', next);
  }

  function toggleLang() {
    const next = I18N.getLang() === 'ru' ? 'en' : 'ru';
    I18N.setLang(next);
    document.getElementById('btn-lang').textContent = next.toUpperCase();
    updateButtons();
    renderDivers();
    setStatus(isConnected ? I18N.t('connected') : I18N.t('not_connected'));
  }

  // ===== Подключение =====
  async function toggleConnection() {
    if (isConnected) await disconnect();
    else await connect();
  }

  async function connect() {
    try {
      setStatus(I18N.t('connecting'));
      await port.open();
    } catch (e) {
      setStatus('Ошибка: ' + e.message);
    }
  }

  async function disconnect() {
    stopPolling();
    isConnected = false;
    connIndicator.className = '';
    deviceLabel.textContent = 'uWave';
    await port.close();
    setStatus(I18N.t('disconnected'));
    updateButtons();
  }

  function onDeviceInfo(info) {
    isConnected = true;
    connIndicator.className = 'connected';
    deviceLabel.textContent = `uWave [${info.serialNumber}]`;
    setStatus(I18N.t('connected'));
    updateButtons();

    const tx = parseInt(localStorage.getItem('uw.tx') || '0', 10);
    const rx = parseInt(localStorage.getItem('uw.rx') || '0', 10);
    const sal = parseFloat(localStorage.getItem('uw.salinity') || '0');
    const g = parseFloat(localStorage.getItem('uw.gravity') || '9.8');

    // Шаг 1: settingsWrite
    port.querySettingsWrite(tx, rx, sal, true, false, g);

    // Ждём ACK на settingsWrite → шлём ambCfgWrite
    const onAck1 = (e) => {
        if (e.detail.sentenceID === UWProtocol.ICs.IC_H2D_SETTINGS_WRITE &&
            e.detail.errorID === UWProtocol.LOC_ERR.LOC_ERR_NO_ERROR) {
            port.removeEventListener('ackReceived', onAck1);
            // Шаг 2: ambCfgWrite
            port.queryAmbCfgWrite(false, 1, true, true, true, false);
            const onAck2 = (e2) => {
                if (e2.detail.sentenceID === UWProtocol.ICs.IC_H2D_AMB_DTA_CFG &&
                    e2.detail.errorID === UWProtocol.LOC_ERR.LOC_ERR_NO_ERROR) {
                    port.removeEventListener('ackReceived', onAck2);
                    // Шаг 3: ptSettingsWrite
					port.queryPTSettingsWrite(false, true, 0);

					// Ждём ptSettings (E) — модем отвечает не ACK, а PT_SETTINGS
					const onPTSettings = (e) => {
						port.removeEventListener('ptSettings', onPTSettings);
						startPolling();
					};
					port.addEventListener('ptSettings', onPTSettings);
                }
            };
            port.addEventListener('ackReceived', onAck2);
        }
    };
    port.addEventListener('ackReceived', onAck1);
  }

  // ===== Опрос =====
  function startPolling() {
    if (isPolling) return;
    isPolling = true;
    cycleIndex = 0;
    diverIndex = 0;
    pollNext();
  }

  function stopPolling() {
    isPolling = false;
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
    activeAddress = null;
    renderDivers();
  }

  function pollNext() {
    if (!isPolling || !isConnected || divers.length === 0) return;

    const addr = divers[diverIndex];
    activeAddress = addr;
    renderDivers();

    // Выбираем DataID
    let dataId = 3; // CU1 всегда
    const dptEvery = parseInt(localStorage.getItem('uw.dptEvery') || '3', 10);
    const batEvery = parseInt(localStorage.getItem('uw.batEvery') || '10', 10);

    // Если на этом цикле нужен DPT/BAT — шлём их вместо CU1?
    // Нет: CU1 всегда, DPT/BAT — дополнительно. Но порт блокирует,
    // пока ждём ответ. Поэтому чередуем: на одном проходе — один запрос.
    // Логика: cycleIndex % dptEvery === 0 && diverIndex === 0 → DPT для всех?
    // Проще: для каждого водолаза — CU1; раз в dptEvery циклов — DPT;
    // раз в batEvery — BAT. Но так как в один момент один запрос,
    // выбираем DataID по счётчику.
    const totalRequests = cycleIndex * divers.length + diverIndex;
    if (totalRequests % batEvery === 0 && totalRequests > 0) dataId = 2;
    else if (totalRequests % dptEvery === 0 && totalRequests > 0) dataId = 0;

    const sent = port.queryPTITG(addr, dataId);
    if (!sent) {
      // Порт занят — подождём
      pollTimer = setTimeout(pollNext, 100);
      return;
    }

    resetWatchdog();
  }

  function onITGResponse(r) {
    const dev = deviceManager.processResponse({
        address: r.targetPtAddress,
        type: 'logical',
        dataId: r.dataId,
        dataValue: r.dataValue,
        dataValue1: r.dataValue1,
        dataValue2: r.dataValue2,
        propTimeS: r.propTimeS,
        azimuthDeg: r.azimuthDeg
    });
	
    if (dev) {
		let slant = NaN;
		let horiz = NaN;
		if (Number.isFinite(r.propTimeS) && r.propTimeS >= 0) {
			const c = SoundSpeed.calc(getLocalTemp(), getSalinity(), 0);
			if (Number.isFinite(c)) {
				slant = r.propTimeS * c;
				const dz = (Number.isFinite(dev.depthM) ? dev.depthM : 0) - getLocalDepth();
				const s2 = slant * slant - dz * dz;
				horiz = s2 > 0 ? Math.sqrt(s2) : 0;
			}
		}
		dev.slantRangeM = slant;
		dev.horizontalRangeM = horiz;
    }

    renderDivers();
    advance();
  }

  function onAmbData(sensors) {
    const t = sensors.temperatureC;
    const d = sensors.depthM;
    document.getElementById('local-temp').textContent =
        (t !== null && t !== undefined && !isNaN(t)) ? t.toFixed(1) : '--';
    document.getElementById('local-depth').textContent =
        (d !== null && d !== undefined && !isNaN(d)) ? d.toFixed(1) : '--';
  }

  function onITGTimeout(e) {
    deviceManager.processTimeout(e.detail.targetPtAddress, 'logical');
    advance();
  }

  function onPortTimeout(e) {
    if (activeAddress !== null) {
      deviceManager.processTimeout(activeAddress, 'logical');
    }
    advance();
  }

  function advance() {
    if (!isPolling) return;
    clearWatchdog();
    diverIndex++;
    if (diverIndex >= divers.length) {
      diverIndex = 0;
      cycleIndex++;
    }
    pollNext();
  }

  function resetWatchdog() {
    clearWatchdog();
    watchdogTimer = setTimeout(() => {
      // Принудительный переход
      if (port) {
        port.isWaitingLocal = false;
        port.isWaitingRemote = false;
        port._stopTimer();
      }
      advance();
    }, 8000);
  }

  function clearWatchdog() {
    if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
  }

  function getLocalTemp() {
	return port.sensors.temperatureC ?? 15;
  }
  function getLocalDepth() {
	return port.sensors.depthM ?? 0;
  }
  function getSalinity() {
	return parseFloat(localStorage.getItem('uw.salinity') || '0');
  }

  // ===== UI =====
  function updateButtons() {
    if (isConnected) {
      btnConnect.textContent = '⏏ uWave';
      btnConnect.className = 'top-btn btn-disconnect';
    } else {
      btnConnect.textContent = '🔌 uWave';
      btnConnect.className = 'top-btn btn-connect';
    }
  }

  function setStatus(msg) { statusText.textContent = msg; }

  function fmt(v, digits) {
    if (v === null || v === undefined || isNaN(v)) return null;
    return Number(v).toFixed(digits);
  }

  function renderDivers() {
    if (!divers.length) {
      diversBar.classList.add('empty');
      diversBar.setAttribute('data-empty-text', I18N.t('no_divers'));
      diversBar.innerHTML = '';
      return;
    }
    diversBar.classList.remove('empty');

    let html = '';
    divers.forEach(addr => {
      const d = deviceManager.getDevice(addr, 'logical');
      if (!d) return;
      const age = d.dataAge || 0;
      const ageClass = age > 20 ? 'stale' : age > 10 ? 'old' : 'fresh';
      const active = addr === activeAddress ? 'active' : '';
      const timeout = d.isTimeout ? 'timeout' : '';

      const temp = fmt(d.skinTemperatureC, 1);
      const spo2 = fmt(d.spo2, 0);
      const pulse = fmt(d.pulse, 0);
      const depth = fmt(d.depthM, 1);
      const volt = fmt(d.voltageV, 2);
	  const range = fmt(d.slantRangeM, 1);
	  const hrange = fmt(d.horizontalRangeM, 1);

      html += `<div class="diver-card ${active} ${timeout}" data-addr="${addr}">
        <div class="dc-header">
          <span class="dc-addr">🤿 #${addr}</span>
          <span class="dc-age ${ageClass}">⏱ ${age}${I18N.t('age')}</span>
        </div>
        <div class="dc-row">
          <span class="dc-item">🌡 <span class="dc-value ${temp===null?'empty':''}">${temp ?? '--'}</span></span>
          <span class="dc-item">🫁 <span class="dc-value ${spo2===null?'empty':''}">${spo2 ?? '--'}</span></span>
          <span class="dc-item">❤️ <span class="dc-value ${pulse===null?'empty':''}">${pulse ?? '--'}</span></span>
        </div>
        <div class="dc-row">
          <span class="dc-item">🌊 <span class="dc-value ${depth===null?'empty':''}">${depth ?? '--'}</span></span>
          <span class="dc-item">🔋 <span class="dc-value ${volt===null?'empty':''}">${volt ?? '--'}</span></span>
        </div>
		<div class="dc-row">
		  <span class="dc-item">📏 <span class="dc-value ${range===null?'empty':''}">${range ?? '--'}</span></span>
		  <span class="dc-item">📐 <span class="dc-value ${hrange===null?'empty':''}">${hrange ?? '--'}</span></span>
		</div>
      </div>`;
    });
    diversBar.innerHTML = html;
  }

  return {
    init, openSettings, closeSettings, applySettings,
    toggleConnection, cycleTheme, toggleLang,
    getState: () => ({ isConnected, divers, cycleIndex })
  };
})();

document.addEventListener('DOMContentLoaded', () => UWApp.init());