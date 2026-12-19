/* ===== UI ===== */
'use strict';

/* ---------- i18n ---------- */
// Locale files (src/locales/*.js) call registerLocale() and are inlined by build.js.
let lang = 'en';
function pickLang() {
  let saved = null;
  try { saved = localStorage.getItem('g3v.lang'); } catch (e) { /* file:// may block storage */ }
  if (saved && LOCALES[saved]) return saved;
  const prefs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en']);
  for (const p of prefs) {
    const code = String(p).toLowerCase();
    if (LOCALES[code]) return code;
    const base = code.split('-')[0];
    if (LOCALES[base]) return base;
  }
  return 'en';
}
function setLang(code) {
  lang = LOCALES[code] ? code : 'en';
  try { localStorage.setItem('g3v.lang', lang); } catch (e) { /* ignore */ }
  document.documentElement.lang = lang;
  applyStaticTexts();
  render();
}
// t('key', {var: value}) — "{var}" placeholders are replaced. Falls back to English, then to the key.
function t(key, vars) {
  const L = LOCALES[lang], E = LOCALES.en;
  let s = (L && L.strings[key] != null) ? L.strings[key] : (E && E.strings[key] != null ? E.strings[key] : key);
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
  return s;
}
// Minimal inline markup for locale text: `code`, **bold** and https:// links (built as DOM, never innerHTML)
function rich(str) {
  const out = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|https:\/\/[^\s)'"]+)/g;
  let last = 0, m;
  while ((m = re.exec(str))) {
    if (m.index > last) out.push(str.slice(last, m.index));
    const tok = m[0];
    if (tok[0] === '`') out.push(h('code', null, tok.slice(1, -1)));
    else if (tok[0] === '*') out.push(h('b', null, tok.slice(2, -2)));
    else out.push(h('a', { href: tok, target: '_blank', rel: 'noopener noreferrer' }, tok));
    last = m.index + tok.length;
  }
  if (last < str.length) out.push(str.slice(last));
  return out;
}

/* ---------- state ---------- */
const state = {
  files: [],
  mode: 'single',           // 'single' | 'compare'
  single: { fileId: null, plateIdx: 0, source: 'gcode', filter: 'all', q: '', thumb: 'main' },
  compare: { cols: [], base: 0, source: 'gcode', filter: 'diff', q: '', linkPlates: true },
};
const LETTERS = 'ABCDE';
const MAX_COLS = 5;

const $ = (s, el = document) => el.querySelector(s);
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) for (const k of Object.keys(attrs)) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return el;
}

/* ---------- formatting ---------- */
function fmtDur(sec) {
  if (sec == null || !isFinite(sec)) return '—';
  sec = Math.round(sec);
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  if (hh) return t('dur.hm', { h: hh, m: mm });
  if (mm) return t('dur.ms', { m: mm, s: ss });
  return t('dur.s', { s: ss });
}
const fmtNum = (n, d = 2) => (n == null || !isFinite(n) ? '—' : (Math.round(n * 10 ** d) / 10 ** d).toString());
const fmtBool = v => (v === 'true' ? t('val.yes') : v === 'false' ? t('val.no') : '—');
const fmtSize = b => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1024).toFixed(0) + ' KB');

function plateTitle(file, p) {
  return p.name ? t('plate.named', { n: p.index, name: p.name }) : t('plate.num', { n: p.index });
}
function colTitle(c) {
  return `${c.file.name.replace(/\.gcode\.3mf$|\.3mf$|\.gcode$/i, '')} / ${plateTitle(c.file, c.plate)}`;
}
function catLabel(cat) {
  if (!cat) return null;
  if (cat.type === 'filament') return t('cat.filament', { n: cat.n });
  return t('cat.' + cat.type);
}
const warnText = w => (typeof w === 'string' ? w : t(w.key, w.vars));

/* ---------- loading ---------- */
function setStatus(msg, isErr) {
  const el = $('#status');
  el.textContent = msg || '';
  el.className = isErr ? 'status err' : 'status';
}

async function handleFiles(list) {
  const arr = [...list];
  let hadErr = false;
  for (const f of arr) {
    if (!/\.(3mf|gcode)$/i.test(f.name)) { setStatus(t('status.unsupported', { name: f.name }), true); hadErr = true; continue; }
    setStatus(t('status.loading', { name: f.name }));
    await new Promise(r => setTimeout(r, 20));
    try {
      let lastPct = -1;
      const onProgress = (r, plate) => {
        const pct = Math.floor(r * 100);
        if (pct === lastPct) return;
        lastPct = pct;
        setStatus(plate ? t('status.loadingPlate', { name: f.name, n: plate, pct }) : t('status.loadingPct', { name: f.name, pct }));
      };
      const file = /\.gcode$/i.test(f.name)
        ? await loadGcodeFile(f.name, f, { onProgress })
        : await loadThreeMf(f.name, await f.arrayBuffer(), { onProgress, urlFor: bytes => URL.createObjectURL(new Blob([bytes], { type: 'image/png' })) });
      state.files.push(file);
      if (state.single.fileId == null) {
        state.single.fileId = file.id;
        state.single.plateIdx = firstSliced(file);
      }
    } catch (e) {
      console.error(e);
      setStatus(t('status.failed', { name: f.name, msg: e.message }), true);
      hadErr = true;
    }
  }
  if (!hadErr) setStatus('');
  autoColumns();
  if (state.files.length >= 2 && arr.length >= 2 && state.mode === 'single') state.mode = 'compare';
  render();
}
function firstSliced(file) {
  const i = file.plates.findIndex(p => p.sliced);
  return i < 0 ? 0 : i;
}

function removeFile(id) {
  const f = state.files.find(x => x.id === id);
  if (f) f.plates.forEach(p => Object.values(p.thumbs || {}).forEach(u => { if (u && u.startsWith('blob:')) URL.revokeObjectURL(u); }));
  state.files = state.files.filter(x => x.id !== id);
  state.compare.cols = state.compare.cols.filter(c => c.file.id !== id);
  if (state.single.fileId === id) {
    state.single.fileId = state.files[0] ? state.files[0].id : null;
    state.single.plateIdx = state.files[0] ? firstSliced(state.files[0]) : 0;
  }
  if (state.compare.base >= state.compare.cols.length) state.compare.base = 0;
  autoColumns();
  render();
}

/* ---------- compare columns & plate mapping ---------- */
function autoColumns() {
  const cmp = state.compare;
  cmp.cols = cmp.cols.filter(c => state.files.includes(c.file));
  if (cmp.cols.length >= 2) {
    for (const f of state.files) {
      if (cmp.cols.length >= MAX_COLS) break;
      if (!cmp.cols.some(c => c.file === f)) cmp.cols.push({ file: f, plate: mapPlate(cmp.cols[cmp.base] || cmp.cols[0], f, 'name') });
    }
    return;
  }
  cmp.cols = [];
  if (state.files.length >= 2) {
    const base = state.files[0];
    cmp.cols.push({ file: base, plate: base.plates[firstSliced(base)] });
    for (const f of state.files.slice(1, MAX_COLS)) cmp.cols.push({ file: f, plate: mapPlate(cmp.cols[0], f, 'name') });
  } else if (state.files.length === 1) {
    const f = state.files[0];
    const sl = f.plates.filter(p => p.sliced);
    (sl.length >= 2 ? sl : f.plates).slice(0, MAX_COLS).forEach(p => cmp.cols.push({ file: f, plate: p }));
  }
  cmp.base = 0;
}

function plateByName(file, name) {
  if (!name) return null;
  return file.plates.find(p => p.name === name && p.sliced) || file.plates.find(p => p.name === name) || null;
}
// plate of `file` that corresponds to baseCol ('name' tries the plate name first, then the number)
function mapPlate(baseCol, file, how) {
  const plates = file.plates;
  const sliced = plates.filter(p => p.sliced);
  if (baseCol) {
    if (how === 'name') {
      const byName = plateByName(file, baseCol.plate.name);
      if (byName) return byName;
    }
    const byNum = plates.find(p => p.index === baseCol.plate.index && p.sliced);
    if (byNum) return byNum;
  }
  return sliced[0] || plates[0];
}
function alignColumns(how) {
  const cmp = state.compare;
  const base = cmp.cols[cmp.base];
  cmp.cols.forEach((c, i) => {
    if (i === cmp.base || c.file === base.file) return;
    c.plate = mapPlate(base, c.file, how);
  });
  render();
}
// When one column switches plate, columns of other files follow if they have a plate with the same name
function onColumnPlateChange(col, plate) {
  col.plate = plate;
  if (state.compare.linkPlates && plate.name) {
    for (const c of state.compare.cols) {
      if (c === col || c.file === col.file) continue;
      const p = plateByName(c.file, plate.name);
      if (p) c.plate = p;
    }
  }
  render();
}

/* ---------- value cells ---------- */
function elemIndexLabel(key, i) {
  return /^filament_|_filament$|^nozzle_temperature|^hot_plate_temp|^cool_plate_temp|^textured_plate_temp|^eng_plate_temp|^supertack_plate_temp/.test(key) ? 'F' + (i + 1) : '#' + (i + 1);
}
function renderLongText(s) {
  const lines = s.split('\n');
  const first = lines[0].length > 80 ? lines[0].slice(0, 80) + '…' : lines[0];
  return h('details', { class: 'long' },
    h('summary', null, first, h('span', { class: 'muted' }, t('val.longInfo', { lines: lines.length, chars: s.length }))),
    h('pre', null, s));
}
function renderElem(s) {
  if (s === '') return h('span', { class: 'empty' }, t('val.empty'));
  if (s.indexOf('\n') >= 0 || s.length > 140) return renderLongText(s);
  return h('span', { class: 'v' }, s);
}
// v: normalized value; other: reference value for per-element highlighting
function renderValue(key, v, other) {
  if (!v) return h('span', { class: 'missing' }, t('val.missing'));
  if (!v.vec || v.arr.length === 1) return renderElem(v.arr[0] == null ? '' : v.arr[0]);
  if (v.arr.length === 0) return h('span', { class: 'empty' }, t('val.emptyArray'));
  return h('div', { class: 'vec' }, v.arr.map((x, i) => {
    const diff = other && other.vec && (other.arr[i] === undefined || !elemEq(other.arr[i], x));
    return h('div', { class: 'el' + (diff ? ' eldiff' : '') }, h('span', { class: 'idx' }, elemIndexLabel(key, i)), renderElem(x));
  }));
}
function keyCell(key, cats) {
  const cs = [...new Set((cats || []).map(catLabel).filter(Boolean))];
  return h('td', { class: 'key', title: key },
    h('span', { class: 'kname' }, key),
    cs.length ? h('span', { class: 'badges' }, cs.map(c => h('span', { class: 'badge', title: t('badge.title') }, c))) : null);
}
function matchesQuery(key, vals, q) {
  if (!q) return true;
  q = q.toLowerCase();
  if (key.toLowerCase().includes(q)) return true;
  return vals.some(v => v && v.arr.some(x => x.toLowerCase().includes(q)));
}

/* ---------- shared parts ---------- */
function thumbBox(p, which, small) {
  const src = (which === 'top' ? p.thumbs.top : p.thumbs.main) || p.thumbs.main || p.thumbs.top;
  if (!src) return h('div', { class: 'thumb none' + (small ? ' small' : '') }, t('thumb.none'));
  return h('div', { class: 'thumb' + (small ? ' small' : '') }, h('img', { src, alt: '' }));
}
function swatch(color) {
  return h('span', { class: 'sw', style: { background: color || 'transparent' }, title: color || '' });
}
function filamentList(s) {
  if (!s.filaments || !s.filaments.length) return h('span', { class: 'muted' }, '—');
  return h('div', { class: 'fils' }, s.filaments.map(f =>
    h('div', { class: 'fil' }, swatch(f.color), h('b', null, `${f.slot}: ${f.type}`), ' ',
      h('span', { class: 'muted' }, f.preset), f.usedG ? h('span', { class: 'use' }, ` ${f.usedG} g / ${f.usedM} m`) : null)));
}
// Estimate a scale ratio by comparing with the same-named object (by occurrence) in the base column
function scaleRatio(o, b) {
  if (!b || o.w == null || b.w == null || !b.w || !b.d) return null;
  const rw = o.w / b.w, rd = o.d / b.d;
  const rh = o.h != null && b.h ? o.h / b.h : null;
  if (Math.abs(rw - 1) < 0.002 && Math.abs(rd - 1) < 0.002) return null;
  return { rw, rd, rh, uniform: Math.abs(rw - rd) < 0.005 };
}
const pct = r => (r * 100).toFixed(1) + '%';
function objectList(s, baseS) {
  if (!s.objects || !s.objects.length) return h('span', { class: 'muted' }, '—');
  const seen = {};
  return h('div', { class: 'objs' }, s.objects.map(o => {
    const n = seen[o.name] = (seen[o.name] || 0) + 1;
    let b = null;
    if (baseS && baseS.objects) b = baseS.objects.filter(x => x.name === o.name)[n - 1] || null;
    const r = baseS ? scaleRatio(o, b) : null;
    return h('div', { class: 'obj' }, h('span', null, o.name), ' ',
      h('span', { class: 'muted' }, [o.w != null ? fmtNum(o.w, 1) : '?', o.d != null ? fmtNum(o.d, 1) : '?', o.h != null ? fmtNum(o.h, 2) : '?'].join(' × ') + ' mm'),
      r ? h('div', { class: 'scale', title: t('scale.title') },
        r.uniform ? t('scale.uniform', { p: pct((r.rw + r.rd) / 2) }) : t('scale.nonUniform', { x: pct(r.rw), y: pct(r.rd) }),
        r.rh != null ? t('scale.z', { z: pct(r.rh) }) : '') : null,
      baseS && !b ? h('div', { class: 'scale' }, t('scale.noMatch')) : null);
  }));
}
function layerText(s) {
  if (!s.layerHeight) return '—';
  let txt = t('layer.base', { h: s.layerHeight, first: s.firstLayer || '?' });
  if (s.layerInfo && s.layerInfo.variable) {
    const lh = parseFloat(s.layerHeight);
    txt += t('layer.variable', { min: s.layerInfo.min, max: s.layerInfo.max });
    if (lh && s.layerInfo.min < lh * 0.5) txt += t('layer.mixed');
  } else if (s.layerInfo) txt += t('layer.uniform');
  return txt;
}

// Summary rows: [labelKey, render(summary, baseSummary), compareKey(summary)]
const SUMMARY_FIELDS = [
  ['sum.printer', s => s.printer, s => s.printer],
  ['sum.printerPreset', s => s.printerPreset, s => s.printerPreset],
  ['sum.nozzle', s => (s.nozzle ? s.nozzle + ' mm' : '—'), s => s.nozzle],
  ['sum.process', s => s.process, s => s.process],
  ['sum.filament', s => filamentList(s), s => (s.filaments || []).map(f => [f.slot, f.type, f.color, f.preset].join(':')).join('|')],
  ['sum.time', s => fmtDur(s.time) + (s.modelTime ? t('sum.modelTime', { t: fmtDur(s.modelTime) }) : ''), s => Math.round(s.time || 0)],
  ['sum.weight', s => (s.weight != null ? fmtNum(s.weight) + ' g' : '—'), s => s.weight],
  ['sum.length', s => (s.lengthM != null ? fmtNum(s.lengthM) + ' m' : '—'), s => (s.lengthM != null ? fmtNum(s.lengthM) : null)],
  ['sum.layers', s => (s.layers != null ? String(s.layers) : '—'), s => s.layers],
  ['sum.maxZ', s => (s.maxZ != null ? s.maxZ + ' mm' : '—'), s => s.maxZ],
  ['sum.layerHeight', s => layerText(s), s => [s.layerHeight, s.firstLayer, s.layerInfo && s.layerInfo.variable, s.layerInfo && s.layerInfo.min, s.layerInfo && s.layerInfo.max].join('|')],
  ['sum.bed', s => s.bedType || '—', s => s.bedType],
  ['sum.support', s => fmtBool(s.supportUsed), s => s.supportUsed],
  ['sum.label', s => fmtBool(s.labelObject), s => s.labelObject],
  ['sum.objects', (s, b) => objectList(s, b), s => (s.objects || []).map(o => o.name + ':' + fmtNum(o.w, 1) + 'x' + fmtNum(o.d, 1) + 'x' + fmtNum(o.h, 2)).join('|')],
  ['sum.slicer', s => s.slicerVersion || '—', s => s.slicerVersion],
];

/* ---------- single mode ---------- */
function renderSingle() {
  const st = state.single;
  const file = state.files.find(f => f.id === st.fileId);
  if (!file) return h('div', { class: 'emptybox' }, t('single.empty'));
  if (st.plateIdx >= file.plates.length) st.plateIdx = 0;
  const p = file.plates[st.plateIdx];
  const s = p.summary;

  const fileSel = h('select', {
    onchange: e => {
      const prev = file.plates[st.plateIdx];
      const nf = state.files.find(f => f.id === +e.target.value);
      st.fileId = nf.id;
      const same = prev && plateByName(nf, prev.name);
      st.plateIdx = same ? nf.plates.indexOf(same) : firstSliced(nf);
      render();
    },
  }, state.files.map(f => h('option', { value: f.id, selected: f.id === file.id }, f.name)));
  const plateTabs = h('div', { class: 'tabs' }, file.plates.map((pl, i) =>
    h('button', { class: 'tab' + (i === st.plateIdx ? ' on' : '') + (pl.sliced ? '' : ' unsliced'), onclick: () => { st.plateIdx = i; render(); }, title: pl.sliced ? '' : t('plate.unslicedTitle') },
      plateTitle(file, pl), pl.sliced ? null : h('span', { class: 'tag' }, t('plate.unsliced')))));

  const left = h('div', { class: 'side' },
    h('div', { class: 'thumbwrap' },
      thumbBox(p, st.thumb),
      (p.thumbs.top && p.thumbs.main) ? h('div', { class: 'seg' },
        h('button', { class: st.thumb === 'main' ? 'on' : '', onclick: () => { st.thumb = 'main'; render(); } }, t('thumb.iso')),
        h('button', { class: st.thumb === 'top' ? 'on' : '', onclick: () => { st.thumb = 'top'; render(); } }, t('thumb.top'))) : null),
    p.sliced ? null : h('div', { class: 'note warn' }, t('single.unslicedNote')),
    h('table', { class: 'summary' }, h('tbody', null, SUMMARY_FIELDS.map(([label, fn]) => {
      const v = fn(s, null);
      return h('tr', null, h('th', null, t(label)), h('td', null, v == null || v === '' ? '—' : v));
    }))),
    fileInfo(file));

  return h('div', null,
    h('div', { class: 'bar' }, h('label', null, t('single.file'), ' ', fileSel), plateTabs),
    h('div', { class: 'single' }, left, h('div', { class: 'main' }, settingsPanelSingle(file, p))));
}

function fileInfo(file) {
  const items = [];
  items.push(h('div', null, h('b', null, t('info.file')), ' ', file.name, h('span', { class: 'muted' }, ` (${fmtSize(file.size)})`)));
  if (file.kind === '3mf') {
    const sliced = file.plates.filter(p => p.sliced).length;
    items.push(h('div', null, h('b', null, t('info.plates')), ' ', t('info.platesVal', { n: file.plates.length, sliced })));
    items.push(h('div', null, h('b', null, t('info.layerProfile')), ' ', file.hasLayerProfile ? t('info.layerProfileYes') : t('val.no')));
  } else {
    items.push(h('div', null, h('b', null, t('info.format')), ' ', t('info.gcodeOnly')));
  }
  if (file.presets.length) {
    items.push(h('div', null, h('b', null, t('info.presets')),
      h('ul', null, file.presets.map(pr => h('li', null, pr.name, ' ',
        h('span', { class: pr.used ? 'tag ok' : 'tag' }, pr.used ? t('info.used') : t('info.unused')),
        h('div', { class: 'muted small' }, t('info.presetDetail', { inherits: pr.inherits || '—', keys: pr.keys.join(', ') })))))));
  }
  if (file.diffSys) {
    const ds = file.diffSys;
    const list = set => (set.size ? [...set].join(', ') : '—');
    const parts = [];
    if (ds.structured) {
      parts.push(h('div', null, t('cat.process'), ': ', list(ds.process)));
      ds.filaments.forEach((f, i) => parts.push(h('div', null, t('cat.filament', { n: i + 1 }), ': ', list(f))));
      parts.push(h('div', null, t('cat.printer'), ': ', list(ds.printer)));
    } else parts.push(h('div', null, list(ds.all)));
    items.push(h('div', null, h('b', null, t('info.changed')), h('div', { class: 'small' }, parts)));
  }
  if (file.warnings.length) items.push(h('div', { class: 'note warn' }, file.warnings.map(warnText).join(' / ')));
  return h('div', { class: 'fileinfo' }, items);
}

function settingsPanelSingle(file, p) {
  const st = state.single;
  const hasJson = !!file.project;
  if (!hasJson && st.source !== 'gcode') st.source = 'gcode';
  if (!p.sliced && st.source !== 'gcode') st.source = 'gcode';

  const srcSel = h('select', { onchange: e => { st.source = e.target.value; render(); } },
    h('option', { value: 'gcode', selected: st.source === 'gcode' }, p.sliced ? t('src.gcode') : t('src.json')),
    hasJson && p.sliced ? h('option', { value: 'json', selected: st.source === 'json' }, t('src.jsonRef')) : null,
    hasJson && p.sliced ? h('option', { value: 'jsondiff', selected: st.source === 'jsondiff' }, t('src.jsondiff')) : null);

  if (st.source === 'jsondiff') {
    const jd = p.jsonDiff;
    const rows = jd.rows.filter(r => matchesQuery(r.key, [r.json, r.gcode], st.q));
    return h('div', null,
      h('div', { class: 'tools' }, h('label', null, t('tools.view'), ' ', srcSel), searchBox(st)),
      h('div', { class: 'note' }, t('jsondiff.note', { n: jd.formatOnly })),
      h('table', { class: 'grid' },
        h('thead', null, h('tr', null, h('th', null, t('col.key')), h('th', null, t('col.kind')), h('th', null, t('col.json')), h('th', null, t('col.gcode')))),
        h('tbody', null, rows.map(r => h('tr', { class: r.kind === 'diff' ? 'hl' : '' },
          keyCell(r.key), h('td', null, t('kind.' + r.kind)),
          h('td', null, r.json ? renderValue(r.key, r.json, r.gcode) : h('span', { class: 'missing' }, t('val.none'))),
          h('td', null, r.gcode ? renderValue(r.key, r.gcode, r.json) : h('span', { class: 'missing' }, t('val.none'))))))));
  }

  const cfg = st.source === 'json' ? (file.projectResolved || file.project) : p.config;
  const ds = file.diffSys;
  let keys = [...cfg.keys()].sort();
  const total = keys.length;
  if (st.filter === 'changed') keys = keys.filter(k => ds && ds.all.has(k));
  keys = keys.filter(k => matchesQuery(k, [cfg.get(k)], st.q));
  const filterSel = h('select', { onchange: e => { st.filter = e.target.value; render(); } },
    h('option', { value: 'all', selected: st.filter === 'all' }, t('filter.all')),
    h('option', { value: 'changed', selected: st.filter === 'changed' }, t('filter.changedSingle')));
  return h('div', null,
    h('div', { class: 'tools' }, h('label', null, t('tools.view'), ' ', srcSel), h('label', null, t('tools.filter'), ' ', filterSel), searchBox(st),
      h('span', { class: 'count' }, t('count.single', { shown: keys.length, total }))),
    h('table', { class: 'grid' },
      h('thead', null, h('tr', null, h('th', null, t('col.keyRaw')), h('th', null, t('col.value')))),
      h('tbody', null, keys.map(k => {
        const cat = diffSysCategory(ds, k);
        return h('tr', { class: cat ? 'chg' : '' }, keyCell(k, [cat]), h('td', null, renderValue(k, cfg.get(k))));
      }))));
}

function searchBox(st) {
  const inp = h('input', { type: 'search', placeholder: t('tools.search'), value: st.q });
  inp.addEventListener('input', e => {
    st.q = e.target.value;
    clearTimeout(searchBox.timer);
    searchBox.timer = setTimeout(() => { render(); const el = $('input[type=search]'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 200);
  });
  return inp;
}

/* ---------- compare mode ---------- */
const FILTERS = ['diff', 'changedDiff', 'changed', 'all'];

function renderCompare() {
  const cmp = state.compare;
  if (!state.files.length) return h('div', { class: 'emptybox' }, t('cmp.empty'));
  if (cmp.base >= cmp.cols.length) cmp.base = 0;
  const cols = cmp.cols;

  const mapping = h('div', { class: 'mapping' },
    h('b', null, t('cmp.mapping')),
    cols.map((c, i) => [i ? h('span', { class: 'arrow' }, ' ⇔ ') : null,
      h('span', { class: 'mapitem' + (i === cmp.base ? ' base' : '') }, h('b', null, LETTERS[i] + ': '), colTitle(c))]),
    h('span', { class: 'mapbtns' },
      h('label', { class: 'small', title: t('cmp.linkTitle') },
        h('input', { type: 'checkbox', checked: cmp.linkPlates, onchange: e => { cmp.linkPlates = e.target.checked; } }), ' ', t('cmp.link')),
      h('button', { onclick: () => alignColumns('number'), title: t('cmp.alignNumTitle') }, t('cmp.alignNum')),
      h('button', { onclick: () => alignColumns('name'), title: t('cmp.alignNameTitle') }, t('cmp.alignName')),
      cols.length < MAX_COLS ? h('button', { onclick: addColumn }, t('cmp.addCol')) : null));

  if (cols.length < 2) return h('div', null, mapping, h('div', { class: 'emptybox' }, t('cmp.needTwo')));

  const srcSel = h('select', { onchange: e => { cmp.source = e.target.value; render(); } },
    h('option', { value: 'gcode', selected: cmp.source === 'gcode' }, t('src.cmpGcode')),
    h('option', { value: 'json', selected: cmp.source === 'json' }, t('src.jsonRef')));
  const filterSel = h('select', { onchange: e => { cmp.filter = e.target.value; render(); } },
    FILTERS.map(v => h('option', { value: v, selected: cmp.filter === v }, t('filter.' + v))));

  const rows = buildCompareRows(cols, cmp.source);
  const total = rows.length;
  const nDiff = rows.filter(r => rowDiffers(r, cmp.base)).length;
  let shown = rows.filter(r => {
    const d = rowDiffers(r, cmp.base);
    if (cmp.filter === 'changedDiff') return d && r.anyChanged;
    if (cmp.filter === 'diff') return d;
    if (cmp.filter === 'changed') return r.anyChanged;
    return true;
  });
  shown = shown.filter(r => matchesQuery(r.key, r.vals, cmp.q));

  const headRow = h('tr', null, h('th', { class: 'corner' }, t('col.item')), cols.map((c, i) => h('th', { class: i === cmp.base ? 'basecol' : '' },
    h('div', { class: 'colhead' },
      h('div', { class: 'colrow' }, h('span', { class: 'letter' }, LETTERS[i]),
        h('label', { class: 'baseradio', title: t('cmp.baseTitle') },
          h('input', { type: 'radio', name: 'base', checked: i === cmp.base, onchange: () => { cmp.base = i; render(); } }), t('cmp.base')),
        h('button', { class: 'x', title: t('cmp.removeCol'), onclick: () => { cols.splice(i, 1); if (cmp.base >= cols.length) cmp.base = 0; else if (i < cmp.base) cmp.base--; render(); } }, '×')),
      h('select', { onchange: e => { const f = state.files.find(x => x.id === +e.target.value); c.file = f; c.plate = plateByName(f, c.plate.name) || mapPlate(cols[cmp.base] === c ? null : cols[cmp.base], f, 'number'); render(); } },
        state.files.map(f => h('option', { value: f.id, selected: f === c.file }, f.name))),
      h('select', { onchange: e => onColumnPlateChange(c, c.file.plates[+e.target.value]) },
        c.file.plates.map((p, pi) => h('option', { value: pi, selected: p === c.plate }, plateTitle(c.file, p) + (p.sliced ? '' : t('plate.unslicedSuffix'))))),
      thumbBox(c.plate, 'main', true)))));

  const sums = cols.map(c => c.plate.summary);
  const summaryRows = SUMMARY_FIELDS.map(([label, fn, key]) => {
    const bk = key(sums[cmp.base]);
    return h('tr', null, h('td', { class: 'key' }, t(label)), sums.map((s, i) => {
      const differs = i !== cmp.base && String(key(s)) !== String(bk);
      const v = fn(s, i === cmp.base ? null : sums[cmp.base]);
      return h('td', { class: (differs ? 'diff' : '') + (i === cmp.base ? ' basecol' : '') }, v == null || v === '' ? '—' : v);
    }));
  });

  // settings identical but results differ
  let noDiffWarn = null;
  const b0 = sums[cmp.base];
  const resultDiff = sums.some((s, i) => i !== cmp.base && (Math.abs((s.weight || 0) - (b0.weight || 0)) > 0.005 || Math.round(s.time || 0) !== Math.round(b0.time || 0)));
  if (nDiff === 0 && resultDiff) noDiffWarn = h('div', { class: 'note warn' }, t('cmp.noDiffWarn'));

  const srcs = cols.map(c => (cmp.source === 'json' && c.file.project ? 'json' : c.plate.configSource));
  const mixed = srcs.includes('json') && srcs.includes('gcode');
  const mixedNote = mixed ? h('div', { class: 'note warn' }, t('cmp.mixedNote', { cols: cols.map((c, i) => (srcs[i] === 'json' ? LETTERS[i] : null)).filter(Boolean).join(', ') })) : null;

  const settingRows = shown.map(r => {
    const base = r.vals[cmp.base];
    return h('tr', null, keyCell(r.key, r.changed.map((ch, i) => (ch ? diffSysCategory(cols[i].file.diffSys, r.key) : null))),
      r.vals.map((v, i) => h('td', { class: (cellDiffers(r, i, cmp.base) ? 'diff' : '') + (i === cmp.base ? ' basecol' : '') },
        r.na[i] ? h('span', { class: 'missing' }, t('val.na')) : renderValue(r.key, v, i === cmp.base ? null : base))));
  });

  const ncol = cols.length + 1;
  return h('div', null,
    mapping,
    h('div', { class: 'tools' }, h('label', null, t('tools.compareSrc'), ' ', srcSel), h('label', null, t('tools.filter'), ' ', filterSel), searchBox(cmp),
      h('span', { class: 'count' }, t('count.compare', { shown: shown.length, diff: nDiff, total }))),
    noDiffWarn, mixedNote,
    h('div', { class: 'cmpwrap' },
      h('table', { class: 'grid cmp', style: { minWidth: (180 + cols.length * 240) + 'px' } },
        h('thead', null, headRow),
        h('tbody', null,
          h('tr', { class: 'section' }, h('td', { colspan: ncol }, t('cmp.sectionSummary'))),
          summaryRows,
          h('tr', { class: 'section' }, h('td', { colspan: ncol }, t('cmp.sectionSettings', { filter: t('filter.' + cmp.filter) }))),
          settingRows.length ? settingRows : h('tr', null, h('td', { colspan: ncol, class: 'muted center' }, nDiff === 0 ? t('cmp.noSettingDiff') : t('cmp.noMatchFilter')))))));
}

function addColumn() {
  const cmp = state.compare;
  const used = new Set(cmp.cols.map(c => c.plate));
  for (const f of state.files) {
    const p = f.plates.find(pl => pl.sliced && !used.has(pl)) || f.plates.find(pl => !used.has(pl));
    if (p) { cmp.cols.push({ file: f, plate: p }); render(); return; }
  }
  const f = state.files[0];
  cmp.cols.push({ file: f, plate: f.plates[0] });
  render();
}

/* ---------- page ---------- */
function applyStaticTexts() {
  document.title = t('app.title');
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = ''; rich(t(el.dataset.i18n)).forEach(n => el.append(n)); });
  document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
  const about = $('#aboutbody');
  about.textContent = '';
  about.appendChild(h('p', null, rich(t('about.intro'))));
  const items = [];
  for (let i = 1; t('about.li' + i) !== 'about.li' + i; i++) items.push(h('li', null, rich(t('about.li' + i))));
  about.appendChild(h('ul', null, items));
  about.appendChild(h('p', { class: 'small muted' }, rich(t('about.license', { fflate: FFLATE_VERSION }))));
  const sel = $('#langsel');
  sel.textContent = '';
  Object.keys(LOCALES).forEach(code => sel.appendChild(h('option', { value: code, selected: code === lang }, LOCALES[code].name)));
}

function render() {
  const root = $('#app');
  const scrollY = window.scrollY;
  root.textContent = '';
  const fl = $('#filelist');
  fl.textContent = '';
  state.files.forEach(f => fl.appendChild(h('span', { class: 'chip' }, f.name, h('button', { title: t('header.close'), onclick: () => removeFile(f.id) }, '×'))));
  document.querySelectorAll('.modebtn').forEach(b => b.classList.toggle('on', b.dataset.mode === state.mode));
  root.appendChild(state.mode === 'single' ? renderSingle() : renderCompare());
  window.scrollTo(0, scrollY);
}

function init() {
  lang = pickLang();
  document.documentElement.lang = lang;
  applyStaticTexts();
  $('#langsel').addEventListener('change', e => setLang(e.target.value));
  const input = $('#fileinput');
  input.addEventListener('change', e => { handleFiles(e.target.files); input.value = ''; });
  $('#openbtn').addEventListener('click', () => input.click());
  document.querySelectorAll('.modebtn').forEach(b => b.addEventListener('click', () => { state.mode = b.dataset.mode; render(); }));
  let depth = 0;
  window.addEventListener('dragenter', e => { e.preventDefault(); depth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', e => { e.preventDefault(); if (--depth <= 0) { depth = 0; document.body.classList.remove('dragging'); } });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => {
    e.preventDefault(); depth = 0; document.body.classList.remove('dragging');
    if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  });
  $('#aboutbtn').addEventListener('click', () => $('#about').toggleAttribute('open'));
  render();
}
document.addEventListener('DOMContentLoaded', init);
