const $ = s => document.querySelector(s);

let DATA = null;
let currentTab = 'dash';
let version = 'B'; // 'A' = antes (errores clásicos), 'B' = internacionalizado
let searchQuery = '';
let selectedTicker = 'BVN';
let orderQty = 1500;
let lastOrderMsg = null;
const auditLog = [];

const SUPPORTED_LOCALES = ['es-PE', 'en-US', 'ar-EG', 'ja-JP', 'qu-PE'];
const ENDONYMS = {
  'es-PE': 'Español (Perú)',
  'en-US': 'English (US)',
  'ar-EG': 'العربية (مصر)',
  'ja-JP': '日本語 (日本)',
  'qu-PE': 'Runasimi (Qichwa · borrador)'
};

async function init() {
  // Carga los 5 diccionarios de locales
  const dictEntries = await Promise.all(
    SUPPORTED_LOCALES.map(async code => {
      const res = await fetch(`investing_i18n_kit/locales/${code}.json`);
      return [code, await res.json()];
    })
  );
  I18N.load(Object.fromEntries(dictEntries));

  // Carga los datos sintéticos desde data/investing_data.json
  const dataRes = await fetch('data/investing_data.json');
  DATA = await dataRes.json();

  // Llena el selector de idioma usando endónimos (nunca banderas)
  const selLoc = $('#sel_locale');
  selLoc.innerHTML = SUPPORTED_LOCALES.map(code => {
    const label = ENDONYMS[code] || I18N.names(code);
    return `<option value="${code}">${label}</option>`;
  }).join('');

  bindEvents();
  syncState();
}

function bindEvents() {
  $('#sel_locale').addEventListener('change', syncState);
  $('#sel_tz').addEventListener('change', syncState);
  $('#chk_pseudo').addEventListener('change', syncState);

  $('#btn_ver_a').addEventListener('click', () => {
    version = 'A';
    $('#btn_ver_a').setAttribute('aria-pressed', 'true');
    $('#btn_ver_b').setAttribute('aria-pressed', 'false');
    render();
  });

  $('#btn_ver_b').addEventListener('click', () => {
    version = 'B';
    $('#btn_ver_b').setAttribute('aria-pressed', 'true');
    $('#btn_ver_a').setAttribute('aria-pressed', 'false');
    render();
  });

  $('#btn_audit').addEventListener('click', runDomAudit);
  $('#btn_csv').addEventListener('click', exportAuditCsv);
}

function syncState() {
  I18N.set({
    locale: $('#sel_locale').value,
    tz: $('#sel_tz').value,
    pseudo: $('#chk_pseudo').checked
  });
  render();
}

function fmtMoney(val, cur = 'USD') {
  if (version === 'A') return '$' + Number(val).toFixed(2);
  return I18N.money(val, cur);
}

function fmtPct(val) {
  if (version === 'A') return (val * 100).toFixed(2) + '%';
  const sign = val > 0 ? '▲ ' : val < 0 ? '▼ ' : '■ ';
  return sign + I18N.pct(val);
}

function fmtDate(iso) {
  if (version === 'A') {
    const d = new Date(iso);
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()} 16:00 (Lima)`;
  }
  return I18N.dt(iso);
}

function wrapFix(txt) {
  return version === 'A' ? `<span class="fixed-a">${txt}</span>` : txt;
}

function getSortedAssets() {
  const filtered = DATA.assets.filter(a =>
    a.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    a.ticker.toLowerCase().includes(searchQuery.toLowerCase())
  );
  if (version === 'A') {
    return filtered.slice().sort((a, b) => (a.name < b.name ? -1 : 1));
  }
  return I18N.sort(filtered, a => a.name);
}

function render() {
  const st = I18N.state();
  const t = I18N.t;
  const isA = version === 'A';

  document.documentElement.lang = isA ? 'es-PE' : st.locale;
  document.documentElement.dir = isA ? 'ltr' : st.dir;
  $('#lbl_lang').textContent = t('lang_label');
  $('#lbl_tz').textContent = t('tz_label');

  const tabs = [
    ['dash', 'nav_dash'],
    ['watch', 'nav_watch'],
    ['trade', 'nav_trade'],
    ['class', 'nav_class'],
    ['reg', 'nav_reg'],
    ['opt', 'nav_opt'],
    ['port', 'nav_port'],
    ['back', 'nav_back']
  ];

  const navHtml = `
    <nav class="navbar" aria-label="Módulos del sistema">
      <span class="brand">${t('brand')}</span>
      <div class="nav-tabs">
        ${tabs.map(([id, key]) => `
          <button type="button" class="nav-btn ${currentTab === id ? 'active' : ''}" data-tab="${id}">
            ${t(key)}
          </button>
        `).join('')}
      </div>
      <span class="locale-badge">${ENDONYMS[st.locale]} · ${st.dir.toUpperCase()}</span>
    </nav>
  `;

  const kpiHtml = `
    <div class="grid">
      <div class="card kpi">
        <span class="mut">${wrapFix(t('portfolio'))}</span>
        <b>${fmtMoney(DATA.meta.portfolio_value, DATA.meta.currency)}</b>
      </div>
      <div class="card kpi">
        <span class="mut">${wrapFix(t('change_today'))}</span>
        <b class="up">${fmtPct(DATA.meta.daily_change)}</b>
      </div>
      <div class="card kpi">
        <span class="mut">${t('updated', { time: fmtDate(DATA.meta.last_update_utc) })}</span>
        <b>${isA ? `Tienes ${DATA.meta.active_alerts} alertas` : t('alerts', { n: DATA.meta.active_alerts })}</b>
      </div>
      <div class="card kpi">
        <span class="mut">${t('close_time', { time: fmtDate(DATA.meta.nyse_close_utc) })}</span>
        <div><span class="pill">${t('market_open')}</span> <span class="mut">${isA ? '' : I18N.rel(-5, 'minute')}</span></div>
      </div>
    </div>
  `;

  let viewHtml = '';
  if (currentTab === 'dash' || currentTab === 'watch') viewHtml = renderMarketView(currentTab === 'watch');
  else if (currentTab === 'trade') viewHtml = renderTradeView();
  else if (currentTab === 'class') viewHtml = renderClassificationView();
  else if (currentTab === 'reg') viewHtml = renderRegressionView();
  else if (currentTab === 'opt') viewHtml = renderOptimizerView();
  else if (currentTab === 'port') viewHtml = renderPortfoliosView();
  else if (currentTab === 'back') viewHtml = renderBacktestingView();

  $('#app').innerHTML = `
    <div class="${isA ? 'mode-A' : ''}">
      ${navHtml}
      ${kpiHtml}
      ${viewHtml}
      <p class="mut">${t('tip')}</p>
      <p class="aviso">${t('disclaimer')}</p>
    </div>
  `;

  // Eventos internos tras renderizar
  $('#app').querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      currentTab = btn.dataset.tab;
      render();
    });
  });

  const inpSearch = $('#inp_search');
  if (inpSearch) {
    inpSearch.addEventListener('input', e => {
      searchQuery = e.target.value;
      render();
      const el = $('#inp_search');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  }

  const btnOrder = $('#btn_send_order');
  if (btnOrder) {
    btnOrder.addEventListener('click', () => {
      selectedTicker = $('#sel_ticker').value;
      orderQty = Math.max(1, Number($('#inp_qty').value) || 1);
      const asset = DATA.assets.find(a => a.ticker === selectedTicker);
      const sharesTxt = version === 'A'
        ? `${orderQty} acciones`
        : I18N.t('shares', { n: orderQty }).replace('{n}', I18N.num(orderQty));
      lastOrderMsg = I18N.t('order_ok', {
        qty: sharesTxt,
        ticker: asset.ticker,
        price: fmtMoney(asset.price, 'USD')
      });
      render();
    });
  }
}

function renderMarketView(showFilter) {
  const t = I18N.t;
  const rows = getSortedAssets().map(a => `
    <tr>
      <td><strong>${wrapFix(a.ticker)}</strong></td>
      <td>${wrapFix(a.name)}</td>
      <td>${fmtMoney(a.price, 'USD')}</td>
      <td class="${a.change >= 0 ? 'up' : 'dn'}">${fmtPct(a.change)}</td>
      <td><span class="pill">${wrapFix(t(a.signal))}</span></td>
    </tr>
  `).join('');

  return `
    <section class="card">
      <div style="display:flex;flex-wrap:wrap;gap:0.75rem;justify-content:space-between;align-items:center;margin-block-end:0.75rem">
        <span class="mut">${t('sort_by')}</span>
        ${showFilter ? `<input id="inp_search" type="text" value="${searchQuery}" placeholder="${t('search_ph')}">` : ''}
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${t('ticker')}</th>
              <th>${t('name')}</th>
              <th>${t('price')}</th>
              <th>${t('change')}</th>
              <th>${t('signal')}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}

function renderTradeView() {
  const t = I18N.t;
  return `
    <section class="card">
      <h2 style="margin-block-start:0">${t('order_title')}</h2>
      <div style="display:flex;flex-wrap:wrap;gap:0.75rem;align-items:end">
        <label>${t('ticker')}<br>
          <select id="sel_ticker" class="field">
            ${DATA.assets.map(a => `<option value="${a.ticker}" ${a.ticker === selectedTicker ? 'selected' : ''}>${a.ticker} — ${a.name}</option>`).join('')}
          </select>
        </label>
        <label>${wrapFix(t('qty'))}<br>
          <input id="inp_qty" type="number" min="1" value="${orderQty}">
        </label>
        <button id="btn_send_order" class="primary" type="button">${t('place_order')}</button>
      </div>
      ${lastOrderMsg ? `<p style="margin-block-start:0.8rem"><strong>${lastOrderMsg}</strong></p>` : ''}
      <p class="mut" style="margin-block-start:0.8rem">${t('risk')}: ${t('conservative')} · ${t('moderate')} · ${t('aggressive')}</p>
    </section>
  `;
}

function renderClassificationView() {
  const t = I18N.t;
  const rows = getSortedAssets().map(a => `
    <tr>
      <td><strong>${a.ticker}</strong></td>
      <td>${wrapFix(a.name)}</td>
      <td>
        <div style="display:flex;align-items:center;gap:0.5rem">
          <div class="bar-bg"><div class="bar-fill" style="width:${Math.round(a.prob_up * 100)}%"></div></div>
          <span>${version === 'A' ? (a.prob_up * 100).toFixed(0) + '%' : I18N.num(a.prob_up, { style: 'percent' })}</span>
        </div>
      </td>
      <td>${version === 'A' ? (a.volatility * 100).toFixed(1) + '%' : I18N.num(a.volatility, { style: 'percent', minimumFractionDigits: 1 })}</td>
      <td><span class="pill">${t(a.signal)}</span></td>
    </tr>
  `).join('');

  return `
    <section class="card">
      <h2 style="margin-block-start:0">${t('class_title')}</h2>
      <p class="mut">${t('class_desc')}</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${t('ticker')}</th>
              <th>${t('name')}</th>
              <th>${t('prob_up')}</th>
              <th>${t('volatility')}</th>
              <th>${t('signal')}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}

function renderRegressionView() {
  const t = I18N.t;
  const rows = getSortedAssets().map(a => `
    <tr>
      <td><strong>${a.ticker}</strong></td>
      <td>${wrapFix(a.name)}</td>
      <td>${fmtMoney(a.price, 'USD')}</td>
      <td><strong>${fmtMoney(a.pred_30d, 'USD')}</strong></td>
      <td>[${fmtMoney(a.ci_low, 'USD')} – ${fmtMoney(a.ci_high, 'USD')}]</td>
    </tr>
  `).join('');

  return `
    <section class="card">
      <h2 style="margin-block-start:0">${t('reg_title')}</h2>
      <p class="mut">${t('reg_desc')}</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${t('ticker')}</th>
              <th>${t('name')}</th>
              <th>${t('price')}</th>
              <th>${t('pred_30d')}</th>
              <th>${t('conf_interval')}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}

function renderOptimizerView() {
  const t = I18N.t;
  const rows = DATA.optimizer.map(o => `
    <tr>
      <td><strong>${o.id}</strong></td>
      <td>${wrapFix(o.method)}</td>
      <td class="up">${fmtPct(o.expected_return)}</td>
      <td>${version === 'A' ? (o.risk_std * 100).toFixed(1) + '%' : I18N.num(o.risk_std, { style: 'percent', minimumFractionDigits: 1 })}</td>
      <td>${version === 'A' ? o.sharpe.toFixed(2) : I18N.num(o.sharpe, { minimumFractionDigits: 2 })}</td>
      <td>${o.weights}</td>
    </tr>
  `).join('');

  return `
    <section class="card">
      <h2 style="margin-block-start:0">${t('opt_title')}</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>${t('method')}</th>
              <th>${t('exp_return')}</th>
              <th>${t('risk_std')}</th>
              <th>Sharpe</th>
              <th>${t('weights')}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}

function renderPortfoliosView() {
  const t = I18N.t;
  const cards = DATA.portfolios.map(p => `
    <div class="card">
      <h3 style="margin-block-start:0">${t(p.level)}</h3>
      <p><span class="mut">${t('capital')}:</span> <strong>${fmtMoney(p.capital, 'USD')}</strong></p>
      <p><span class="mut">${t('exp_return')}:</span> <span class="up">${fmtPct(p.expected_return)}</span></p>
      <p><span class="mut">${t('max_dd')}:</span> <span class="dn">${fmtPct(p.max_drawdown)}</span></p>
      <p class="mut">${t('allocation')}: ${p.allocation}</p>
    </div>
  `).join('');

  return `
    <section>
      <h2>${t('port_title')}</h2>
      <div class="grid">${cards}</div>
    </section>
  `;
}

function renderBacktestingView() {
  const t = I18N.t;
  const rows = DATA.backtesting.map(b => {
    const tradesTxt = version === 'A'
      ? `${b.trades} ops`
      : I18N.t('trades_count', { n: b.trades }).replace('{n}', I18N.num(b.trades));
    return `
      <tr>
        <td><strong>${wrapFix(b.strategy)}</strong></td>
        <td>${b.period}</td>
        <td>${fmtMoney(b.initial_cap, 'USD')}</td>
        <td><strong>${fmtMoney(b.final_cap, 'USD')}</strong></td>
        <td class="up">${fmtPct(b.total_return)}</td>
        <td>${version === 'A' ? (b.win_rate * 100).toFixed(0) + '%' : I18N.num(b.win_rate, { style: 'percent' })}</td>
        <td>${tradesTxt}</td>
      </tr>
    `;
  }).join('');

  return `
    <section class="card">
      <h2 style="margin-block-start:0">${t('back_title')}</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${t('strategy')}</th>
              <th>${t('period')}</th>
              <th>${t('initial_cap')}</th>
              <th>${t('final_cap')}</th>
              <th>${t('total_return')}</th>
              <th>${t('win_rate')}</th>
              <th>#</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}

// Auditoría del DOM (misma lógica del Ejercicio 13.2 para comparar A vs B)
function runDomAudit() {
  const app = $('#app');
  const els = [...app.querySelectorAll('*')];
  const trunc = els.filter(e =>
    getComputedStyle(e).overflow !== 'visible' &&
    e.scrollWidth > e.clientWidth + 1 &&
    e.clientWidth > 0
  ).length;

  const vw = document.documentElement.clientWidth;
  const over = els.filter(e => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > vw + 1 || r.left < -1);
  }).length;

  const st = I18N.state();
  const row = {
    hora: new Date().toISOString().slice(11, 19),
    modulo: currentTab,
    locale: st.locale,
    version: version,
    pseudo: st.pseudo ? 'sí' : 'no',
    truncados: trunc,
    desbordes: over,
    lang_ok: document.documentElement.lang === st.locale ? 'sí' : 'no',
    dir_ok: document.documentElement.dir === st.dir ? 'sí' : 'no',
    caracteres: app.innerText.length
  };

  auditLog.push(row);
  $('#audit_table tbody').insertAdjacentHTML('beforeend', `
    <tr>
      <td>${row.hora}</td>
      <td>${row.modulo}</td>
      <td>${row.locale}</td>
      <td>${row.version}</td>
      <td>${row.pseudo}</td>
      <td class="${row.truncados ? 'bad' : 'ok'}">${row.truncados}</td>
      <td class="${row.desbordes ? 'bad' : 'ok'}">${row.desbordes}</td>
      <td>${row.lang_ok}</td>
      <td>${row.dir_ok}</td>
      <td>${row.caracteres}</td>
    </tr>
  `);
}

function exportAuditCsv() {
  if (!auditLog.length) runDomAudit();
  const cols = ['hora', 'modulo', 'locale', 'version', 'pseudo', 'truncados', 'desbordes', 'lang_ok', 'dir_ok', 'caracteres'];
  const csv = '\uFEFF' + cols.join(',') + '\n' + auditLog.map(r => cols.map(c => r[c]).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'investing_ai_auditoria_dom_A_vs_B.csv';
  a.click();
}

init();