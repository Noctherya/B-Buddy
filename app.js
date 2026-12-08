/* ================= Bewerbungs-Tracker ================= */

const LS_JOBS = 'bt.jobs.v1';
const LS_SET = 'bt.settings.v1';

const STATUS = {
  entwurf:   { label: 'Entwurf' },
  beworben:  { label: 'Beworben' },
  gespraech: { label: 'Einladung Gespräch' },
  angebot:   { label: 'Angebot' },
  zusage:    { label: 'Zusage' },
  absage:    { label: 'Absage' },
  ghosting:  { label: 'Keine Antwort' }
};
const RESPONDED = ['gespraech', 'angebot', 'zusage', 'absage'];
const POSITIVE  = ['gespraech', 'angebot', 'zusage'];

let state = {
  jobs: [],
  settings: { apiKey: '', profil: '', model: 'deepseek-chat' }
};
let filter = 'alle';
let currentId = null;

/* ---------------- Storage ---------------- */
function load() {
  try { state.jobs = JSON.parse(localStorage.getItem(LS_JOBS) || '[]'); } catch { state.jobs = []; }
  try { Object.assign(state.settings, JSON.parse(localStorage.getItem(LS_SET) || '{}')); } catch {}
}
function saveJobs() { localStorage.setItem(LS_JOBS, JSON.stringify(state.jobs)); }
function saveSettings() { localStorage.setItem(LS_SET, JSON.stringify(state.settings)); }

/* ---------------- Helpers ---------------- */
const $ = (s) => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toISOString().slice(0, 10);

function fmtDate(d) {
  if (!d) return '—';
  const p = d.split('-');
  if (p.length !== 3) return d;
  return `${p[2]}.${p[1]}.${p[0]}`;
}
function daysBetween(a, b) {
  if (!a || !b) return null;
  const d = (new Date(b) - new Date(a)) / 86400000;
  return d >= 0 ? Math.round(d) : null;
}
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._t);
  t._t = setTimeout(() => { t.hidden = true; }, ms);
}

/* ---------------- Statistics ---------------- */
function stats() {
  const all = state.jobs;
  const submitted = all.filter(j => j.status !== 'entwurf');
  const responded = submitted.filter(j => RESPONDED.includes(j.status));
  const positive = submitted.filter(j => POSITIVE.includes(j.status)).length;
  const rejections = submitted.filter(j => j.status === 'absage').length;
  const open = submitted.filter(j => j.status === 'beworben').length;
  const rate = submitted.length ? Math.round(responded.length / submitted.length * 100) : 0;

  const times = submitted
    .map(j => daysBetween(j.datum, j.antwort))
    .filter(v => v !== null);
  const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;

  // letzte 6 Monate
  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    months.push({
      key,
      label: d.toLocaleDateString('de-DE', { month: 'short' }).replace('.', ''),
      n: submitted.filter(j => (j.datum || '').startsWith(key)).length
    });
  }
  const max = Math.max(1, ...months.map(m => m.n));

  return { total: submitted.length, open, positive, rejections, rate, avg, months, max, drafts: all.length - submitted.length };
}

function renderStats() {
  const s = stats();
  const chart = s.months.map(m =>
    `<div class="bar" title="${m.n} Bewerbungen"><i style="height:${Math.max(4, m.n / s.max * 56)}px"></i><span>${esc(m.label)}</span></div>`
  ).join('');

  $('#stats').innerHTML = `
    <div class="stat pink">
      <div class="k">${s.total}</div>
      <div class="l">Bewerbungen gesamt</div>
    </div>
    <div class="stat">
      <div class="k">${s.open}</div>
      <div class="l">Offen / ohne Antwort</div>
    </div>
    <div class="stat green">
      <div class="k">${s.positive}</div>
      <div class="l">Einladungen</div>
    </div>
    <div class="stat rose">
      <div class="k">${s.rejections}</div>
      <div class="l">Absagen</div>
    </div>
    <div class="stat bars">
      <div class="l" style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 10px;font-size:12px">
        <span>Letzte 6 Monate · Quote <strong style="color:var(--pink)">${s.rate}%</strong></span>
        <span>${s.avg !== null ? `Ø Antwort: ${s.avg} Tage` : ''}</span>
      </div>
      <div class="bars">${chart}</div>
    </div>`;
}

/* ---------------- Chips ---------------- */
function renderChips() {
  const counts = { alle: state.jobs.length };
  Object.keys(STATUS).forEach(k => counts[k] = state.jobs.filter(j => j.status === k).length);
  const items = [['alle', 'Alle'], ...Object.entries(STATUS).map(([k, v]) => [k, v.label])];
  $('#chips').innerHTML = items.map(([k, label]) =>
    `<button class="chip ${filter === k ? 'active' : ''}" data-filter="${k}">${esc(label)}${counts[k] ? ` · ${counts[k]}` : ''}</button>`
  ).join('');
}

/* ---------------- List ---------------- */
function visibleJobs() {
  const q = $('#search').value.trim().toLowerCase();
  let list = state.jobs.filter(j => {
    if (filter !== 'alle' && j.status !== filter) return false;
    if (!q) return true;
    return [j.titel, j.firma, j.ort, j.notizen, j.kontakt].join(' ').toLowerCase().includes(q);
  });
  const sort = $('#sort').value;
  const order = Object.keys(STATUS);
  list.sort((a, b) => {
    if (sort === 'neu') return (b.datum || '').localeCompare(a.datum || '');
    if (sort === 'alt') return (a.datum || '').localeCompare(b.datum || '');
    if (sort === 'firma') return (a.firma || '').localeCompare(b.firma || '', 'de');
    return order.indexOf(a.status) - order.indexOf(b.status);
  });
  return list;
}

function renderList() {
  const list = visibleJobs();
  $('#count').textContent = `${list.length} von ${state.jobs.length} Einträgen`;
  $('#empty').hidden = state.jobs.length > 0;

  $('#list').innerHTML = list.map(j => {
    const st = STATUS[j.status] || STATUS.entwurf;
    const resp = j.antwort ? `Rückmeldung ${fmtDate(j.antwort)}` : '';
    return `
      <article class="job s-${j.status}" data-id="${j.id}">
        <div class="job-main">
          <h3>${esc(j.titel || 'Ohne Titel')}</h3>
          <div class="sub">${esc([j.firma, j.ort].filter(Boolean).join(' · ') || '—')}</div>
          <div class="meta">
            <span class="badge b-${j.status}">${esc(st.label)}</span>
            <span class="date">${j.datum ? (j.status === 'entwurf' ? 'Angelegt ' : 'Beworben ') + fmtDate(j.datum) : 'kein Datum'}</span>
            ${resp ? `<span class="date">· ${resp}</span>` : ''}
            ${j.ai && j.ai.text ? `<span class="ai-tag">KI</span>` : ''}
          </div>
        </div>
      </article>`;
  }).join('');
}

function render() {
  renderChips();
  renderStats();
  renderList();
}

/* ---------------- Modals ---------------- */
function openModal(id) { const m = $(id); m.hidden = false; }
function closeModal(m) { m.hidden = true; }
document.addEventListener('click', (e) => {
  if (e.target.matches('[data-close]')) {
    const m = e.target.closest('.modal');
    if (m) closeModal(m);
  }
  if (e.target.classList.contains('modal')) closeModal(e.target);
});

/* ---------------- Form ---------------- */
function openForm(job) {
  $('#jobModalTitle').textContent = job ? 'Bewerbung bearbeiten' : 'Neue Bewerbung';
  $('#f_id').value = job ? job.id : '';
  $('#f_titel').value = job ? job.titel || '' : '';
  $('#f_firma').value = job ? job.firma || '' : '';
  $('#f_ort').value = job ? job.ort || '' : '';
  $('#f_link').value = job ? job.link || '' : '';
  $('#f_datum').value = job ? job.datum || '' : today();
  $('#f_status').value = job ? job.status || 'beworben' : 'beworben';
  $('#f_kontakt').value = job ? job.kontakt || '' : '';
  $('#f_notizen').value = job ? job.notizen || '' : '';
  openModal('#jobModal');
  setTimeout(() => $('#f_titel').focus(), 120);
}

$('#jobForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = $('#f_id').value;
  const titel = $('#f_titel').value.trim();
  const firma = $('#f_firma').value.trim();
  if (!titel || !firma) { toast('Stelle und Firma sind Pflicht'); return; }

  const data = {
    titel,
    firma,
    ort: $('#f_ort').value.trim(),
    link: $('#f_link').value.trim(),
    datum: $('#f_datum').value || '',
    status: $('#f_status').value,
    kontakt: $('#f_kontakt').value.trim(),
    notizen: $('#f_notizen').value.trim()
  };

  if (id) {
    const job = state.jobs.find(j => j.id === id);
    const oldStatus = job.status;
    Object.assign(job, data);
    if (oldStatus !== data.status) {
      job.events = job.events || [];
      job.events.push({ d: today(), text: `Status: ${STATUS[oldStatus]?.label || oldStatus} → ${STATUS[data.status].label}` });
      if (RESPONDED.includes(data.status) && !job.antwort) job.antwort = today();
      if (!RESPONDED.includes(data.status)) job.antwort = '';
    }
    job.updated = new Date().toISOString();
  } else {
    state.jobs.push({
      id: uid(),
      ...data,
      antwort: RESPONDED.includes(data.status) ? today() : '',
      ai: null,
      events: [{ d: today(), text: 'Eintrag erstellt' }],
      created: new Date().toISOString()
    });
  }
  saveJobs();
  closeModal($('#jobModal'));
  render();
  toast(id ? 'Gespeichert' : 'Bewerbung hinzugefügt');
});

/* ---------------- Detail ---------------- */
function openDetail(id) {
  const j = state.jobs.find(x => x.id === id);
  if (!j) return;
  currentId = id;
  const st = STATUS[j.status] || STATUS.entwurf;
  const d = daysBetween(j.datum, j.antwort);
  const events = (j.events || []).slice().reverse();

  $('#d_titel').textContent = j.titel || 'Ohne Titel';
  $('#detailBody').innerHTML = `
    <div class="row"><span>Firma</span><span>${esc(j.firma || '—')}</span></div>
    <div class="row"><span>Ort</span><span>${esc(j.ort || '—')}</span></div>
    <div class="row"><span>Status</span><span><span class="badge b-${j.status}">${esc(st.label)}</span></span></div>
    <div class="row"><span>${j.status === 'entwurf' ? 'Angelegt am' : 'Beworben am'}</span><span>${fmtDate(j.datum)}</span></div>
    <div class="row"><span>Rückmeldung am</span><span>${fmtDate(j.antwort)}${d !== null ? ` · nach ${d} Tagen` : ''}</span></div>
    ${j.kontakt ? `<div class="row"><span>Kontakt</span><span>${esc(j.kontakt)}</span></div>` : ''}
    ${j.link ? `<div class="row"><span>Anzeige</span><span><a href="${esc(j.link)}" target="_blank" rel="noopener">öffnen ↗</a></span></div>` : ''}
    ${j.notizen ? `<h4>Notizen</h4><div class="note">${esc(j.notizen)}</div>` : ''}
    ${j.ai && j.ai.text ? `<h4>KI-Zusammenfassung</h4><div class="note">${esc(j.ai.text)}</div>` : ''}
    ${events.length ? `<h4>Verlauf</h4><ul class="timeline">${events.map(ev => `<li>${fmtDate(ev.d)} · ${esc(ev.text)}</li>`).join('')}</ul>` : ''}
  `;
  openModal('#detailModal');
}

$('#btnEdit').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === currentId);
  closeModal($('#detailModal'));
  openForm(j);
});

$('#btnDelete').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === currentId);
  if (!j) return;
  if (!confirm(`"${j.titel}" bei ${j.firma} wirklich löschen?`)) return;
  state.jobs = state.jobs.filter(x => x.id !== currentId);
  saveJobs();
  closeModal($('#detailModal'));
  render();
  toast('Gelöscht');
});

/* ---------------- KI ---------------- */
$('#btnAI').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === currentId);
  if (!j) return;
  $('#aiSource').textContent = j.link ? `Quelle: ${j.link}` : 'Kein Link hinterlegt – Text bitte einfügen.';
  $('#aiText').value = (j.ai && j.ai.raw) || '';
  $('#aiOut').hidden = !(j.ai && j.ai.text);
  $('#aiOut').textContent = (j.ai && j.ai.text) || '';
  closeModal($('#detailModal'));
  openModal('#aiModal');
});

$('#btnFetch').addEventListener('click', async () => {
  const j = state.jobs.find(x => x.id === currentId);
  if (!j || !j.link) { toast('Kein Link hinterlegt'); return; }
  const btn = $('#btnFetch');
  btn.disabled = true; btn.textContent = 'Lade …';
  try {
    const res = await fetch('https://r.jina.ai/' + j.link);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = (await res.text()).slice(0, 8000);
    $('#aiText').value = text;
    toast('Anzeige geladen');
  } catch (err) {
    toast('Seite konnte nicht geladen werden – Text bitte einfügen', 4000);
  } finally {
    btn.disabled = false; btn.textContent = 'Seite laden';
  }
});

$('#btnRun').addEventListener('click', async () => {
  const j = state.jobs.find(x => x.id === currentId);
  const text = $('#aiText').value.trim();
  if (!text) { toast('Bitte erst den Anzeigentext einfügen oder Seite laden'); return; }
  if (!state.settings.apiKey) { toast('Kein API-Key – bitte in den Einstellungen eintragen', 4000); return; }

  const btn = $('#btnRun');
  const out = $('#aiOut');
  btn.disabled = true; btn.textContent = 'Denke …';
  out.hidden = false; out.innerHTML = '<span class="loading">Die KI liest die Anzeige …</span>';

  const system = 'Du bist ein nüchterner, hilfreicher Assistent für Jobsuche. Antworte auf Deutsch, kompakt, ohne Floskeln.';
  const user = `Stellenanzeige:\n"""\n${text}\n"""\n\n`
    + (state.settings.profil ? `Mein Profil:\n${state.settings.profil}\n\n` : '')
    + `Erstelle:\n`
    + `1) Firma & Jobtitel\n`
    + `2) Aufgaben in 2-3 Stichpunkten\n`
    + `3) Muss-Anforderungen in 2-3 Stichpunkten\n`
    + `4) Gehalt, Arbeitszeit, Remote – falls genannt, sonst "nicht genannt"\n`
    + (state.settings.profil ? `5) 2 Sätze: wie gut passt die Stelle zu meinem Profil und was sollte ich im Anschreiben betonen\n` : '')
    + `Maximal 180 Wörter. Nutze kurze Stichpunkte mit "- ".`;

  try {
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + state.settings.apiKey
      },
      body: JSON.stringify({
        model: state.settings.model || 'deepseek-chat',
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        temperature: 0.4,
        max_tokens: 800
      })
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`API-Fehler ${res.status}: ${t.slice(0, 160)}`);
    }
    const data = await res.json();
    const answer = data?.choices?.[0]?.message?.content?.trim() || 'Keine Antwort erhalten.';
    out.textContent = answer;

    if (j) {
      j.ai = { text: answer, raw: text, date: today() };
      j.events = j.events || [];
      j.events.push({ d: today(), text: 'KI-Zusammenfassung erstellt' });
      saveJobs();
      render();
    }
  } catch (err) {
    const msg = String(err.message || err);
    out.innerHTML = `<span style="color:var(--rose)">Fehler: ${esc(msg)}</span>`
      + (/Failed to fetch|NetworkError/i.test(msg)
        ? `<br><br><span class="small muted">Das ist meist ein CORS-/Netzwerk-Problem. Prüf den Key und deine Verbindung.</span>`
        : '');
  } finally {
    btn.disabled = false; btn.textContent = 'Zusammenfassen';
  }
});

/* ---------------- Settings ---------------- */
$('#btnSettings').addEventListener('click', () => {
  $('#s_key').value = state.settings.apiKey || '';
  $('#s_profil').value = state.settings.profil || '';
  openModal('#settingsModal');
});

$('#btnSaveSettings').addEventListener('click', () => {
  state.settings.apiKey = $('#s_key').value.trim();
  state.settings.profil = $('#s_profil').value.trim();
  saveSettings();
  closeModal($('#settingsModal'));
  toast('Einstellungen gespeichert');
});

$('#btnExport').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ jobs: state.jobs, settings: { profil: state.settings.profil } }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bewerbungen-backup-${today()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$('#btnImport').addEventListener('click', () => $('#fileImport').click());

$('#fileImport').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const jobs = Array.isArray(data) ? data : data.jobs;
    if (!Array.isArray(jobs)) throw new Error('Format unbekannt');
    state.jobs = jobs;
    saveJobs();
    render();
    closeModal($('#settingsModal'));
    toast(`${jobs.length} Einträge importiert`);
  } catch (err) {
    toast('Import fehlgeschlagen: ' + err.message, 4000);
  }
  e.target.value = '';
});

/* ---------------- Events ---------------- */
$('#fabAdd').addEventListener('click', () => openForm(null));
$('#search').addEventListener('input', renderList);
$('#sort').addEventListener('change', renderList);

$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  filter = b.dataset.filter;
  renderChips();
  renderList();
});

$('#list').addEventListener('click', (e) => {
  const card = e.target.closest('.job');
  if (card) openDetail(card.dataset.id);
});

/* ---------------- Start ---------------- */
load();
render();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
