/* ===== Parser core (no DOM) ===== */
'use strict';

const td = new TextDecoder('utf-8');

/* ---------- 値の正規化 ---------- */
// 正規化後の値: { arr: string[], vec: boolean }
function cUnescape(s) {
  // Bambu/Slic3r の C 風エスケープを戻す
  if (s.indexOf('\\') < 0) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      const n = s[++i];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else out += n; // \\ \" など
    } else out += c;
  }
  return out;
}

// "a";"b c";"d" 形式を分解。失敗したら null
function parseQuotedList(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] !== '"') return null;
    i++;
    let cur = '';
    let closed = false;
    while (i < s.length) {
      const c = s[i];
      if (c === '\\' && i + 1 < s.length) {
        const n = s[i + 1];
        cur += n === 'n' ? '\n' : n === 'r' ? '\r' : n === 't' ? '\t' : n;
        i += 2;
        continue;
      }
      if (c === '"') { closed = true; i++; break; }
      cur += c; i++;
    }
    if (!closed) return null;
    out.push(cur);
    if (i < s.length) {
      if (s[i] !== ';' && s[i] !== ',') return null;
      i++;
      if (i >= s.length) return null;
    }
  }
  return out;
}

// typeHint: 'vec' | 'scalar' | undefined
function normGcodeValue(key, raw, typeHint) {
  if (raw.length && raw[0] === '"') {
    const q = parseQuotedList(raw);
    if (q) {
      if (typeHint === 'scalar' && q.length === 1) return { arr: q, vec: false };
      return { arr: q, vec: typeHint !== 'scalar' };
    }
  }
  if (typeHint === 'scalar') return { arr: [cUnescape(raw)], vec: false };
  if (typeHint === 'vec') {
    if (raw === '') return { arr: [], vec: true };
    if (raw.indexOf(';') < 0 && raw.indexOf(',') >= 0) return { arr: raw.split(','), vec: true };
    return { arr: raw.split(';').map(cUnescape), vec: true };
  }
  // 型不明（未知のキー）
  if (/^[^\s,;"]+(,[^\s,;"]+)+$/.test(raw)) return { arr: raw.split(','), vec: true };
  if (/^filament_/.test(key) && /^[^\s;"]+(;[^\s;"]+)+$/.test(raw)) return { arr: raw.split(';'), vec: true };
  return { arr: [cUnescape(raw)], vec: false };
}

function normJsonValue(v) {
  if (Array.isArray(v)) return { arr: v.map(x => (x == null ? '' : String(x))), vec: true };
  if (v && typeof v === 'object') return { arr: [JSON.stringify(v)], vec: false };
  return { arr: [v == null ? '' : String(v)], vec: false };
}

function elemEq(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  const na = Number(a), nb = Number(b);
  if (a.trim() !== '' && b.trim() !== '' && isFinite(na) && isFinite(nb)) return na === nb;
  // 改行コードの差は無視
  return a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');
}
function isEmptyVal(v) { return v.arr.length === 0 || (v.arr.length === 1 && v.arr[0] === '' && v.vec); }
function valEq(a, b) {
  if (!a || !b) return a === b;
  if (a.vec && b.vec && a.arr.length === 0 && b.arr.length === 0) return true;
  if (a.vec !== b.vec || a.arr.length !== b.arr.length) {
    // 空配列と空文字1要素の配列は同一扱い
    if (a.arr.length === 0 && b.arr.length === 1 && b.arr[0] === '') return true;
    if (b.arr.length === 0 && a.arr.length === 1 && a.arr[0] === '') return true;
  }
  if (a.arr.length !== b.arr.length) return false;
  for (let i = 0; i < a.arr.length; i++) if (!elemEq(a.arr[i], b.arr[i])) return false;
  return true;
}
function valToText(v) {
  if (!v) return '';
  return v.arr.join(' ; ');
}

/* ---------- G-code ---------- */
function findBlock(text, start, end) {
  const s = text.indexOf(start);
  if (s < 0) return null;
  const e = text.indexOf(end, s);
  if (e < 0) return null;
  return text.slice(s + start.length, e);
}

function parseHeader(block) {
  const h = { raw: {} };
  if (!block) return h;
  for (const line of block.split('\n')) {
    const m = line.match(/^;\s*([^:]+?)\s*:\s*(.*)$/);
    if (!m) {
      const v = line.match(/^;\s*(BambuStudio|OrcaSlicer|PrusaSlicer)\s+(\S+)/);
      if (v) { h.slicer = v[1]; h.slicerVersion = v[2]; }
      continue;
    }
    const k = m[1], val = m[2].trim();
    h.raw[k] = val;
  }
  const r = h.raw;
  // "model printing time: 1h 20m 29s; total estimated time: 1h 27m 5s"
  for (const k of Object.keys(r)) {
    if (k === 'model printing time') {
      const mm = (r[k] + '').split(';');
      h.modelTime = parseDuration(mm[0]);
      const t = (r[k] + '').match(/total estimated time:\s*(.*)$/);
      if (t) h.totalTime = parseDuration(t[1]);
    }
  }
  if (r['total layer number']) h.layers = parseInt(r['total layer number'], 10);
  if (r['total filament length [mm] ']) h.filamentLengthMm = parseFloat(r['total filament length [mm] ']);
  for (const k of Object.keys(r)) {
    if (/^total filament length/.test(k)) h.filamentLengthMm = parseFloat(r[k]);
    if (/^total filament weight/.test(k)) h.filamentWeightG = parseFloat(r[k]);
    if (/^total filament volume/.test(k)) h.filamentVolume = parseFloat(r[k]);
  }
  if (r['max_z_height']) h.maxZ = parseFloat(r['max_z_height']);
  if (r['model label id']) h.labelIds = r['model label id'].split(',').map(s => s.trim()).filter(Boolean);
  if (r['object max height']) h.objectHeights = r['object max height'].split(',').map(s => parseFloat(s));
  return h;
}

function parseDuration(s) {
  if (!s) return null;
  let t = 0, ok = false;
  const re = /(\d+(?:\.\d+)?)\s*([dhms])/g;
  let m;
  while ((m = re.exec(s))) {
    ok = true;
    const n = parseFloat(m[1]);
    t += m[2] === 'd' ? n * 86400 : m[2] === 'h' ? n * 3600 : m[2] === 'm' ? n * 60 : n;
  }
  return ok ? t : null;
}

function typeHintFor(key, jsonTypes) {
  if (jsonTypes && jsonTypes[key]) return jsonTypes[key];
  if (KNOWN_VEC.has(key)) return 'vec';
  if (KNOWN_SCALAR.has(key)) return 'scalar';
  return undefined;
}

function parseConfigBlock(block, jsonTypes) {
  const cfg = new Map();
  const rawMap = new Map();
  if (!block) return { cfg, rawMap };
  for (const line of block.split('\n')) {
    const m = line.match(/^;\s*([A-Za-z0-9_\-\[\]\.]+)\s=\s?(.*?)\r?$/);
    if (!m) continue;
    const k = m[1], raw = m[2];
    rawMap.set(k, raw);
    cfg.set(k, normGcodeValue(k, raw, typeHintFor(k, jsonTypes)));
  }
  return { cfg, rawMap };
}



// G-code テキスト全体から必要な情報を抽出
// Streaming G-code parser: feed text chunks with push(), then call finish().
// Only the header, CONFIG_BLOCK, the first thumbnail and per-layer heights are kept;
// the toolpath itself is discarded as it streams by, so memory stays small even for huge files.
class GcodeStreamParser {
  constructor(jsonTypes) {
    this.jsonTypes = jsonTypes;
    this.carry = '';
    this.mode = null;          // 'header' | 'config' | 'thumb'
    this.header = [];
    this.config = [];
    this.thumb = [];
    this.thumbDone = false;
    this.hasHeader = false;
    this.hasConfig = false;
    this.afterZ = false;
    this.firstLayer = true;
    this.lmin = Infinity;
    this.lmax = -Infinity;
    this.lcount = 0;
  }
  push(text) {
    const s = this.carry ? this.carry + text : text;
    let start = 0, nl;
    while ((nl = s.indexOf('\n', start)) >= 0) {
      if (s.charCodeAt(start) === 59 /* ; */ || this.mode) this.line(s, start, nl);
      else this.afterZ = false;
      start = nl + 1;
    }
    this.carry = start < s.length ? s.slice(start) : '';
  }
  line(s, a, b) {
    if (b > a && s.charCodeAt(b - 1) === 13) b--; // CRLF
    const l = s.slice(a, b);
    const m = this.mode;
    if (m) {
      if (m === 'header' && l.startsWith('; HEADER_BLOCK_END')) { this.mode = null; return; }
      if (m === 'config' && l.startsWith('; CONFIG_BLOCK_END')) { this.mode = null; return; }
      if (m === 'thumb' && /^; (thumbnail(_PNG)? end|THUMBNAIL_BLOCK_END)/.test(l)) { this.mode = null; this.thumbDone = true; return; }
      (m === 'header' ? this.header : m === 'config' ? this.config : this.thumb).push(l);
      return;
    }
    if (l.startsWith('; Z_HEIGHT:')) { this.afterZ = true; return; }
    if (this.afterZ && l.startsWith('; LAYER_HEIGHT:')) {
      this.afterZ = false;
      this.lcount++;
      if (this.firstLayer) { this.firstLayer = false; return; } // skip the first layer
      const v = Math.round(parseFloat(l.slice(15)) * 1000) / 1000;
      if (v < this.lmin) this.lmin = v;
      if (v > this.lmax) this.lmax = v;
      return;
    }
    this.afterZ = false;
    if (l.startsWith('; HEADER_BLOCK_START')) { this.mode = 'header'; this.hasHeader = true; return; }
    if (l.startsWith('; CONFIG_BLOCK_START')) { this.mode = 'config'; this.hasConfig = true; return; }
    if (!this.thumbDone && /^; thumbnail(_PNG)? begin /.test(l)) { this.mode = 'thumb'; return; }
  }
  finish() {
    if (this.carry) { const c = this.carry + '\n'; this.carry = ''; this.push(c); }
    // join() makes fresh strings, so nothing keeps the big input chunks alive
    const header = parseHeader(this.hasHeader ? '\n' + this.header.join('\n') + '\n' : null);
    const { cfg, rawMap } = parseConfigBlock(this.hasConfig ? '\n' + this.config.join('\n') + '\n' : null, this.jsonTypes);
    let thumb = null;
    if (this.thumb.length) thumb = 'data:image/png;base64,' + this.thumb.join('').replace(/^;\s?/gm, '').replace(/;\s?/g, '').replace(/\s+/g, '');
    const layers = this.lcount > 1 && this.lmin !== Infinity
      ? { min: this.lmin, max: this.lmax, variable: this.lmax - this.lmin > 0.002, count: this.lcount }
      : null;
    return { header, config: cfg, configRaw: rawMap, hasConfigBlock: this.hasConfig, layers, thumb };
  }
}

const yieldUI = () => new Promise(r => setTimeout(r, 0));

// Parse a G-code given as a whole string (kept for tests and small inputs)
function parseGcodeText(text, jsonTypes) {
  const ps = new GcodeStreamParser(jsonTypes);
  ps.push(text);
  return ps.finish();
}

// Inflate one zip entry in slices and stream it through the parser
async function parseGcodeFromZip(u8, entryName, jsonTypes, onProgress) {
  const ps = new GcodeStreamParser(jsonTypes);
  const dec = new TextDecoder('utf-8');
  let found = false, err = null;
  const uz = new fflate.Unzip(f => {
    if (f.name !== entryName) return;
    found = true;
    f.ondata = (e, dat, final) => {
      if (e) { err = e; return; }
      ps.push(dec.decode(dat, { stream: !final }));
    };
    f.start();
  });
  uz.register(fflate.UnzipInflate);
  const STEP = 256 * 1024; // compressed bytes per slice
  for (let i = 0; i < u8.length; i += STEP) {
    const end = Math.min(i + STEP, u8.length);
    uz.push(u8.subarray(i, end), end >= u8.length);
    if (err) throw err;
    if (onProgress) onProgress(end / u8.length);
    if ((i / STEP) % 8 === 7) await yieldUI();
  }
  if (!found) throw new Error('entry not found: ' + entryName);
  return ps.finish();
}

// Stream a plain .gcode given as a Blob/File (or a Uint8Array in tests)
async function parseGcodeFromBlob(src, onProgress) {
  const ps = new GcodeStreamParser(null);
  const dec = new TextDecoder('utf-8');
  const size = src.size != null ? src.size : src.length;
  const STEP = 4 * 1024 * 1024;
  for (let i = 0; i < size; i += STEP) {
    const end = Math.min(i + STEP, size);
    const chunk = src.slice(i, end);
    const bytes = chunk.arrayBuffer ? new Uint8Array(await chunk.arrayBuffer()) : chunk;
    ps.push(dec.decode(bytes, { stream: end < size }));
    if (onProgress) onProgress(end / size);
    await yieldUI();
  }
  return ps.finish();
}

/* ---------- XML ---------- */
function attrs(tag) {
  const o = {};
  const re = /([A-Za-z_:][\w:.\-]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(tag))) o[m[1]] = xmlUnescape(m[2]);
  return o;
}
function xmlUnescape(s) {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, e) =>
    e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'" :
    e[1] === 'x' ? String.fromCodePoint(parseInt(e.slice(2), 16)) : String.fromCodePoint(parseInt(e.slice(1), 10)));
}
function splitPlates(xml) {
  const out = [];
  const re = /<plate>([\s\S]*?)<\/plate>/g;
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}
function metaMap(chunk) {
  const o = {};
  const re = /<metadata\s+([^>]*?)\/?>/g;
  let m;
  while ((m = re.exec(chunk))) {
    const a = attrs(m[1]);
    if (a.key != null) o[a.key] = a.value;
  }
  return o;
}
function parseModelSettings(xml) {
  return splitPlates(xml).map(c => metaMap(c));
}
function parseSliceInfo(xml) {
  const res = { header: {}, plates: [] };
  const hm = xml.match(/<header>([\s\S]*?)<\/header>/);
  if (hm) {
    const re = /<header_item\s+([^>]*?)\/?>/g;
    let m;
    while ((m = re.exec(hm[1]))) { const a = attrs(m[1]); res.header[a.key] = a.value; }
  }
  for (const c of splitPlates(xml)) {
    const p = { meta: metaMap(c), objects: [], filaments: [], nozzles: [], warnings: [] };
    let m;
    const ro = /<object\s+([^>]*?)\/?>/g;
    while ((m = ro.exec(c))) p.objects.push(attrs(m[1]));
    const rf = /<filament\s+([^>]*?)\/?>/g;
    while ((m = rf.exec(c))) p.filaments.push(attrs(m[1]));
    const rn = /<nozzle\s+([^>]*?)\/?>/g;
    while ((m = rn.exec(c))) p.nozzles.push(attrs(m[1]));
    const rw = /<warning\s+([^>]*?)\/?>/g;
    while ((m = rw.exec(c))) p.warnings.push(attrs(m[1]));
    res.plates.push(p);
  }
  return res;
}

/* ---------- different_settings_to_system ---------- */
function parseDiffSys(jsonVal, gcodeVal) {
  // 戻り値: { process:Set, filaments:Set[], printer:Set, all:Set, structured:bool }
  const res = { process: new Set(), filaments: [], printer: new Set(), all: new Set(), structured: false };
  const split = s => (s || '').split(';').map(x => x.trim()).filter(Boolean);
  if (Array.isArray(jsonVal) && jsonVal.length >= 2) {
    res.structured = true;
    split(jsonVal[0]).forEach(k => res.process.add(k));
    split(jsonVal[jsonVal.length - 1]).forEach(k => res.printer.add(k));
    for (let i = 1; i < jsonVal.length - 1; i++) res.filaments.push(new Set(split(jsonVal[i])));
  } else if (gcodeVal) {
    // G-code では要素の区切りも ';' のため構造が失われる
    gcodeVal.arr.forEach(s => split(s).forEach(k => res.all.add(k)));
  }
  res.process.forEach(k => res.all.add(k));
  res.printer.forEach(k => res.all.add(k));
  res.filaments.forEach(s => s.forEach(k => res.all.add(k)));
  return res;
}
function diffSysCategory(ds, key) {
  if (!ds) return null;
  // 表示文字列は UI 側で翻訳する
  if (ds.process.has(key)) return { type: 'process' };
  if (ds.printer.has(key)) return { type: 'printer' };
  for (let i = 0; i < ds.filaments.length; i++) if (ds.filaments[i].has(key)) return { type: 'filament', n: i + 1 };
  if (ds.all.has(key)) return { type: 'changed' };
  return null;
}

/* ---------- 3MF / G-code ファイル読み込み ---------- */
let fileSeq = 0;

function makePlateFromGcode(p, g) {
  p.sliced = true;
  p.gcode = g;
  p.config = g.config;
  p.configSource = 'gcode';
  return p;
}

async function loadGcodeFile(name, src, opts) {
  const g = await parseGcodeFromBlob(src, opts && opts.onProgress);
  const file = {
    id: ++fileSeq, name, kind: 'gcode', size: src.size != null ? src.size : src.length,
    slicerVersion: g.header.slicerVersion || '', project: null, projectRaw: null,
    presets: [], plates: [], warnings: [], hasLayerProfile: false,
  };
  if (!g.hasConfigBlock) file.warnings.push({ key: 'warn.noConfigBlockFile' });
  const p = makePlateFromGcode({ index: 1, name: '', thumbs: {}, slice: null, bbox: null }, g);
  if (g.thumb) p.thumbs.main = g.thumb;
  file.plates.push(p);
  finalizeFile(file);
  return file;
}

async function loadThreeMf(name, buf, opts) {
  const u8 = new Uint8Array(buf);
  const urlFor = (opts && opts.urlFor) || (() => null);
  // 1回目：G-code 以外（PNG は pick を除く）
  const files = fflate.unzipSync(u8, {
    filter: f => {
      const n = f.name;
      if (/\.gcode$/i.test(n)) return false;
      if (/pick_\d+\.png$/i.test(n)) return false;
      return /^(Metadata\/|3D\/3dmodel\.model$)/.test(n);
    },
  });
  const listing = [];
  fflate.unzipSync(u8, { filter: f => { listing.push(f.name); return false; } });
  const get = n => (files[n] ? td.decode(files[n]) : null);

  const file = {
    id: ++fileSeq, name, kind: '3mf', size: u8.length,
    slicerVersion: '', project: null, projectRaw: null, projectTypes: null,
    presets: [], plates: [], warnings: [], hasLayerProfile: false, entries: listing,
  };

  // プロジェクト設定
  const ps = get('Metadata/project_settings.config');
  if (ps) {
    try {
      const j = JSON.parse(ps);
      file.projectRaw = j;
      file.project = new Map();
      file.projectTypes = {};
      for (const k of Object.keys(j)) {
        file.project.set(k, normJsonValue(j[k]));
        file.projectTypes[k] = Array.isArray(j[k]) ? 'vec' : 'scalar';
      }
      file.slicerVersion = j.version || '';
    } catch (e) {
      file.warnings.push({ key: 'warn.badProjectJson', vars: { msg: e.message } });
    }
  } else {
    file.warnings.push({ key: 'warn.noProjectJson' });
  }

  // 同梱プリセット
  for (const n of Object.keys(files)) {
    const m = n.match(/^Metadata\/(filament|print|machine)_settings_(\d+)\.config$/);
    if (!m) continue;
    try {
      const j = JSON.parse(td.decode(files[n]));
      file.presets.push({ kind: m[1], file: n, name: j.name || '', inherits: j.inherits || '', keys: Object.keys(j).filter(k => !['name', 'inherits', 'from', 'version'].includes(k)), raw: j });
    } catch (e) { /* ignore */ }
  }

  // 3dmodel.model からアプリ版
  const model = get('3D/3dmodel.model');
  if (model) {
    const am = model.match(/<metadata name="Application">([^<]*)<\/metadata>/);
    if (am) file.application = am[1];
  }
  file.hasLayerProfile = !!files['Metadata/layer_heights_profile.txt'];

  const ms = get('Metadata/model_settings.config');
  const si = get('Metadata/slice_info.config');
  const sliceInfo = si ? parseSliceInfo(si) : { header: {}, plates: [] };
  if (!file.slicerVersion && sliceInfo.header['X-BBL-Client-Version']) file.slicerVersion = sliceInfo.header['X-BBL-Client-Version'];
  let platesMeta = ms ? parseModelSettings(ms) : [];
  if (!platesMeta.length) {
    // model_settings が無ければ G-code / 画像から推定
    const idx = new Set();
    listing.forEach(n => { const m = n.match(/^Metadata\/plate_(\d+)\.(gcode|png|json)$/); if (m) idx.add(+m[1]); });
    platesMeta = [...idx].sort((a, b) => a - b).map(i => ({ plater_id: String(i), gcode_file: listing.includes(`Metadata/plate_${i}.gcode`) ? `Metadata/plate_${i}.gcode` : '' }));
  }

  for (const meta of platesMeta) {
    const index = parseInt(meta.plater_id || meta.index || '0', 10);
    const p = {
      index, name: meta.plater_name || '', meta, sliced: false, config: null, configSource: 'json',
      thumbs: {}, slice: null, bbox: null, gcode: null,
    };
    p.slice = sliceInfo.plates.find(sp => parseInt(sp.meta.index, 10) === index) || null;
    const bj = get(meta.pattern_bbox_file || `Metadata/plate_${index}.json`);
    if (bj) { try { p.bbox = JSON.parse(bj); } catch (e) { /* ignore */ } }
    const thumbPath = (meta.thumbnail_file || `Metadata/plate_${index}.png`).replace(/^\//, '');
    const topPath = (meta.top_file || `Metadata/top_${index}.png`).replace(/^\//, '');
    const nlPath = (meta.thumbnail_no_light_file || `Metadata/plate_no_light_${index}.png`).replace(/^\//, '');
    if (files[thumbPath]) p.thumbs.main = urlFor(files[thumbPath]);
    if (files[topPath]) p.thumbs.top = urlFor(files[topPath]);
    if (files[nlPath]) p.thumbs.nolight = urlFor(files[nlPath]);

    const gpath = (meta.gcode_file || '').replace(/^\//, '');
    if (gpath && listing.includes(gpath)) {
      const prog = opts && opts.onProgress;
      const g = await parseGcodeFromZip(u8, gpath, file.projectTypes, prog ? r => prog(r, index) : null);
      makePlateFromGcode(p, g);
      if (!g.hasConfigBlock) file.warnings.push({ key: 'warn.noConfigBlockPlate', vars: { n: index } });
    } else {
      p.config = file.project;
      p.configSource = 'json';
    }
    file.plates.push(p);
  }
  if (!file.plates.length && file.project) {
    file.plates.push({ index: 1, name: '', sliced: false, config: file.project, configSource: 'json', thumbs: {}, slice: null, bbox: null });
  }
  finalizeFile(file);
  return file;
}

function finalizeFile(file) {
  // 変更キー
  const jv = file.projectRaw ? file.projectRaw.different_settings_to_system : null;
  const sliced = file.plates.find(p => p.sliced);
  const gv = sliced ? sliced.config.get('different_settings_to_system') : null;
  file.diffSys = parseDiffSys(jv, gv);

  // 使用中プリセット判定
  const fids = (sliced ? sliced.config.get('filament_settings_id') : null) || (file.project ? file.project.get('filament_settings_id') : null);
  const used = new Set(fids ? fids.arr : []);
  const pid = (sliced && sliced.config.get('print_settings_id')) || (file.project && file.project.get('print_settings_id'));
  const mid = (sliced && sliced.config.get('printer_settings_id')) || (file.project && file.project.get('printer_settings_id'));
  if (pid) pid.arr.forEach(x => used.add(x));
  if (mid) mid.arr.forEach(x => used.add(x));
  file.presets.forEach(pr => { pr.used = used.has(pr.name); });

  // プレート概要
  for (const p of file.plates) p.summary = buildSummary(file, p);

  // Per-variant values: learn from the first sliced plate, then resolve the JSON for unsliced plates
  file.projectResolved = file.project;
  if (file.project && sliced) {
    file.variantSel = variantSelections(file.project, sliced.config);
    file.variantKinds = learnVariantKeys(file.project, sliced.config, file.variantSel);
    file.projectResolved = resolveProject(file.project, file.variantSel, file.variantKinds);
    for (const p of file.plates) if (!p.sliced && p.config === file.project) p.config = file.projectResolved;
  }

  // JSON と G-code の差異（スライス済みプレートそれぞれ）
  for (const p of file.plates) {
    if (p.sliced && file.project) {
      const sel = variantSelections(file.project, p.config);
      p.jsonDiff = compareJsonGcode(file.project, p.config, p.gcode.configRaw, file.projectRaw, learnVariantKeys(file.project, p.config, sel));
    }
  }
}

function cfgGet(p, key) {
  const v = p.config && p.config.get(key);
  return v ? v.arr : null;
}
function cfgFirst(p, key) {
  const a = cfgGet(p, key);
  return a ? a[0] : '';
}

function buildSummary(file, p) {
  const s = {};
  const h = p.gcode ? p.gcode.header : null;
  const sm = p.slice ? p.slice.meta : {};
  s.printer = cfgFirst(p, 'printer_model') || cfgFirst(p, 'printer_settings_id');
  s.printerPreset = cfgFirst(p, 'printer_settings_id');
  s.process = cfgFirst(p, 'print_settings_id');
  s.nozzle = (cfgGet(p, 'nozzle_diameter') || []).join(' / ');
  s.slicerVersion = (h && h.slicerVersion) || file.slicerVersion || '';
  s.bedType = cfgFirst(p, 'curr_bed_type');
  s.layerHeight = cfgFirst(p, 'layer_height');
  s.firstLayer = cfgFirst(p, 'initial_layer_print_height');
  s.time = sm.prediction ? parseFloat(sm.prediction) : (h && h.totalTime) || null;
  s.modelTime = h ? h.modelTime : null;
  s.weight = sm.weight ? parseFloat(sm.weight) : (h && h.filamentWeightG) || null;
  s.lengthM = h && h.filamentLengthMm != null ? h.filamentLengthMm / 1000 : null;
  s.layers = h ? h.layers : null;
  s.maxZ = h ? h.maxZ : null;
  s.supportUsed = sm.support_used;
  s.labelObject = sm.label_object_enabled;
  s.layerInfo = p.gcode ? p.gcode.layers : null;
  s.variableLayer = s.layerInfo ? s.layerInfo.variable : null;

  // フィラメント
  const fsid = cfgGet(p, 'filament_settings_id') || [];
  const ftype = cfgGet(p, 'filament_type') || [];
  const fcol = cfgGet(p, 'filament_colour') || [];
  if (p.slice && p.slice.filaments.length) {
    s.filaments = p.slice.filaments.map(f => {
      const i = parseInt(f.id, 10) - 1;
      return { slot: f.id, type: f.type || ftype[i] || '', color: f.color || fcol[i] || '', preset: fsid[i] || '', usedG: f.used_g, usedM: f.used_m, support: f.used_for_support === 'true' };
    });
  } else {
    s.filaments = fsid.map((name, i) => ({ slot: String(i + 1), type: ftype[i] || '', color: fcol[i] || '', preset: name }));
  }

  // オブジェクト
  const objs = [];
  if (p.slice && p.slice.objects.length) {
    const bboxObjs = p.bbox && p.bbox.bbox_objects ? p.bbox.bbox_objects.slice() : [];
    const used = new Set();
    p.slice.objects.forEach(o => {
      const bi = bboxObjs.findIndex((b, i) => !used.has(i) && b.name === o.name);
      let w = null, d = null, area = null;
      if (bi >= 0) {
        used.add(bi);
        const b = bboxObjs[bi].bbox;
        w = b[2] - b[0]; d = b[3] - b[1]; area = bboxObjs[bi].area;
      }
      let hgt = null;
      if (h && h.labelIds && h.objectHeights) {
        const li = h.labelIds.indexOf(o.identify_id);
        if (li >= 0) hgt = h.objectHeights[li];
      }
      if (hgt == null && p.slice.objects.length === 1 && h && h.maxZ != null) hgt = h.maxZ;
      objs.push({ name: o.name, skipped: o.skipped === 'true', w, d, h: hgt, area });
    });
  } else if (p.bbox && p.bbox.bbox_objects) {
    p.bbox.bbox_objects.forEach(b => objs.push({ name: b.name, w: b.bbox[2] - b.bbox[0], d: b.bbox[3] - b.bbox[1], h: null, area: b.area }));
  }
  s.objects = objs;
  s.warnings = p.slice ? p.slice.warnings.map(w => w.msg) : [];
  return s;
}

function flatKeys(v) {
  const s = new Set();
  v.arr.forEach(x => x.split(';').map(y => y.trim()).filter(Boolean).forEach(y => s.add(y)));
  return [...s].sort().join(';');
}
/* ---------- extruder variants (X1C/H2D etc.) ----------
 * Newer Bambu Studio versions store some settings once per extruder *variant* in the project JSON
 * (e.g. "Direct Drive Standard" and "Direct Drive High Flow"), while the G-code only keeps the
 * values for the variant actually used. We build index selections for the three layouts
 * (process: per print_extruder_variant, filament: per filament_extruder_variant + filament_self_index,
 * machine limits: 2 values (normal/silent) per printer_extruder_variant) and, per key, keep the
 * selection that reproduces the G-code of a sliced plate.
 */
function variantSelections(json, gcode) {
  const arr = k => (json.get(k) ? json.get(k).arr : []);
  const PV = arr('print_extruder_variant'), MV = arr('printer_extruder_variant');
  const FV = arr('filament_extruder_variant'), FSI = arr('filament_self_index');
  const used = gcode && gcode.get('print_extruder_variant') ? gcode.get('print_extruder_variant').arr : null;
  if (!used || !used.length) return null;
  const fmap = (gcode.get('filament_map') || json.get('filament_map') || { arr: [] }).arr;
  const nFil = (json.get('filament_settings_id') || { arr: [] }).arr.length;
  const sel = {};
  if (PV.length > used.length) sel.process = used.map(v => PV.indexOf(v));
  if (MV.length > used.length) sel.machine = used.flatMap(v => { const k = MV.indexOf(v); return [2 * k, 2 * k + 1]; });
  if (FV.length > nFil && FSI.length === FV.length) {
    sel.filament = [];
    for (let f = 1; f <= nFil; f++) {
      const e = Math.max(1, parseInt(fmap[f - 1] || '1', 10)) - 1;
      const v = used[e] || used[0];
      sel.filament.push(FSI.findIndex((x, i) => String(x) === String(f) && FV[i] === v));
    }
  }
  for (const k of Object.keys(sel)) if (sel[k].some(i => i < 0)) delete sel[k];
  return Object.keys(sel).length ? sel : null;
}
function applySel(v, idx) {
  if (!v || !v.vec || idx.some(i => i >= v.arr.length)) return null;
  return { arr: idx.map(i => v.arr[i]), vec: true };
}
// For each JSON key whose expanded value matches the G-code once a selection is applied, remember the selection kind
function learnVariantKeys(json, gcode, sel) {
  const kinds = {};
  if (!sel) return kinds;
  const nFV = json.get('filament_extruder_variant') ? json.get('filament_extruder_variant').arr.length : 0;
  for (const [k, jv] of json) {
    const gv = gcode.get(k);
    // filament overrides that never reach the G-code but are stored per filament variant
    if (!gv && sel.filament && jv.vec && k.startsWith('filament_') && nFV > sel.filament.length && jv.arr.length === nFV) { kinds[k] = 'filament'; continue; }
    if (!gv || !jv.vec || jv.arr.length <= gv.arr.length || valEq(jv, gv)) continue;
    for (const kind of ['filament', 'process', 'machine']) {
      if (!sel[kind]) continue;
      const r = applySel(jv, sel[kind]);
      if (r && valEq(r, gv)) { kinds[k] = kind; break; }
    }
  }
  return kinds;
}
// Project JSON with the variant-expanded values reduced to the used variant
function resolveProject(json, sel, kinds) {
  if (!sel || !Object.keys(kinds).length) return json;
  const out = new Map(json);
  for (const k of Object.keys(kinds)) { const r = applySel(json.get(k), sel[kinds[k]]); if (r) out.set(k, r); }
  return out;
}

function compareJsonGcode(json, gcode, gcodeRaw, jsonRaw, kinds) {
  const rows = [];
  let formatOnly = 0;
  for (const [k, jv] of json) {
    const gv = gcode.get(k);
    if (!gv) { rows.push({ key: k, kind: 'jsonOnly', json: jv, gcode: null }); continue; }
    const same = k === 'different_settings_to_system' ? flatKeys(jv) === flatKeys(gv) : valEq(jv, gv);
    if (!same && kinds && kinds[k]) { formatOnly++; continue; } // per-variant values, the used one matches
    if (!same) { rows.push({ key: k, kind: 'diff', json: jv, gcode: gv }); continue; }
    const jr = jsonRaw ? jsonRaw[k] : null;
    const naive = Array.isArray(jr) ? jr.join(';') : String(jr);
    if (gcodeRaw && gcodeRaw.get(k) !== naive) formatOnly++;
  }
  for (const [k, gv] of gcode) if (!json.has(k)) rows.push({ key: k, kind: 'gcodeOnly', json: null, gcode: gv });
  return { rows, formatOnly };
}

/* ---------- 比較 ---------- */
// columns: [{file, plate, source:'gcode'|'json'}]
function columnSource(col, source) {
  return source === 'json' && col.file.project ? 'json' : col.plate.configSource;
}
function columnConfig(col, source) {
  if (source === 'json') return col.file.projectResolved || col.file.project || col.plate.config;
  return col.plate.config;
}

function buildCompareRows(columns, source) {
  const keys = new Set();
  const cfgs = columns.map(c => columnConfig(c, source) || new Map());
  cfgs.forEach(m => m.forEach((_, k) => keys.add(k)));
  const srcs = columns.map(c => columnSource(c, source));
  const rows = [];
  for (const k of [...keys].sort()) {
    const vals = cfgs.map(m => m.get(k) || null);
    // a key missing only because the column comes from the other source (G-code vs project JSON) is "not applicable"
    const na = vals.map((v, i) => !v && vals.some((w, j) => w && srcs[j] !== srcs[i]) && !vals.some((w, j) => w && srcs[j] === srcs[i]));
    const changed = columns.map(c => c.file.diffSys && c.file.diffSys.all.has(k));
    rows.push({ key: k, vals, na, changed, anyChanged: changed.some(Boolean) });
  }
  return rows;
}
function rowDiffers(row, baseIdx) {
  return row.vals.some((v, i) => cellDiffers(row, i, baseIdx));
}
function cellDiffers(row, i, baseIdx) {
  if (i === baseIdx || (row.na && (row.na[i] || row.na[baseIdx]))) return false;
  return !valEq(row.vals[i], row.vals[baseIdx]);
}

if (typeof module !== 'undefined') module.exports = { normGcodeValue, normJsonValue, valEq, parseGcodeText, loadThreeMf, loadGcodeFile, buildCompareRows, rowDiffers, parseDiffSys };
