const I18N = (() => {
  const dict = {
    ru: {
      settings: '⚙ Настройки', divers: 'Водолазы', addresses: 'Адреса:',
      localmodem: 'Локальный модем', txch: 'TX канал:', rxch: 'RX канал:',
      salinity: 'Солёность:', gravity: 'g (м/с²):', polling: 'Опрос',
      dpt_every: 'Глубина каждые:', bat_every: 'Напряжение каждые:',
      cycles: 'циклов', apply: 'Применить', close: 'Закрыть',
      not_connected: 'Не подключено', connecting: 'Подключение...',
      connected: 'Подключено', disconnected: 'Отключено',
      no_divers: 'Нет водолазов. Добавьте адреса в настройках.',
      age: 'с'
    },
    en: {
      settings: '⚙ Settings', divers: 'Divers', addresses: 'Addresses:',
      localmodem: 'Local modem', txch: 'TX channel:', rxch: 'RX channel:',
      salinity: 'Salinity:', gravity: 'g (m/s²):', polling: 'Polling',
      dpt_every: 'Depth every:', bat_every: 'Voltage every:',
      cycles: 'cycles', apply: 'Apply', close: 'Close',
      not_connected: 'Not connected', connecting: 'Connecting...',
      connected: 'Connected', disconnected: 'Disconnected',
      no_divers: 'No divers. Add addresses in settings.',
      age: 's'
    }
  };
  let lang = localStorage.getItem('uw.lang') || 'ru';
  function t(key) { return (dict[lang] && dict[lang][key]) || key; }
  function setLang(l) { lang = l; localStorage.setItem('uw.lang', l); apply(); }
  function getLang() { return lang; }
  function apply() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
      el.textContent = t(el.dataset.i18n);
    });
  }
  return { t, setLang, getLang, apply };
})();