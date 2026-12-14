(function () {
'use strict';
var LS_CFG = 'cartera_cfg', LS_DATA = 'cartera_data', LS_Q = 'cartera_cola';
var $ = function (i) { return document.getElementById(i); };
function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

var cfg = lsGet(LS_CFG, null);
var D = lsGet(LS_DATA, { aportes: [], compras: [], titulos: [], config: {} });
var cola = lsGet(LS_Q, []);
var ultSync = null, estadoClave = false, enLinea = true, bombeando = false, leyendo = false, tm = {};

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function n2(x) { return x == null || isNaN(x) ? '-' : x.toLocaleString('es-AR', { maximumFractionDigits: 2, minimumFractionDigits: 2 }); }
function n0(x) { return x == null || isNaN(x) ? '-' : x.toLocaleString('es-AR', { maximumFractionDigits: 2 }); }
function pc(x) { return x == null || isNaN(x) ? '-' : (x * 100).toLocaleString('es-AR', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + ' %'; }
function num(s) { if (s == null) return NaN; s = String(s).trim().replace(/\s/g, ''); if (s === '') return NaN; if (s.indexOf(',') > -1) s = s.replace(/\./g, '').replace(',', '.'); return parseFloat(s); }
function fd(s) { if (!s) return '-'; var p = String(s).split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
function dt(s) { return new Date(s + 'T12:00:00'); }
function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function uid() { return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function cls(x) { return x > 0 ? 'pos' : x < 0 ? 'neg' : ''; }
function sgn(x) { return (x > 0 ? '+' : '') + n2(x); }
function tf(x) { return x == null ? '' : esc(String(x).replace('.', ',')); }
function toast(m) { var t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(function () { t.hidden = true; }, 4500); }

function xirr(fl) {
  if (fl.length < 2) return null;
  var pos = fl.some(function (f) { return f.a > 0; }), ng = fl.some(function (f) { return f.a < 0; });
  if (!pos || !ng) return null;
  var d0 = Math.min.apply(null, fl.map(function (f) { return f.d.getTime(); }));
  function v(r) { return fl.reduce(function (s, f) { return s + f.a / Math.pow(1 + r, (f.d.getTime() - d0) / 31536000000); }, 0); }
  var lo = -0.99, hi = 10, flo = v(lo), fhi = v(hi);
  if (flo * fhi > 0) return null;
  for (var i = 0; i < 200; i++) { var m = (lo + hi) / 2, fm = v(m); if (flo * fm <= 0) { hi = m; fhi = fm; } else { lo = m; flo = fm; } }
  return (lo + hi) / 2;
}

/* ---------- cálculos ---------- */
function costo(c) { var k = c.tipo === 'ON' ? 100 : 1; return (c.cantidad != null && c.precio != null) ? c.cantidad * c.precio / k : null; }
function posiciones(tipo) {
  var o = {};
  D.compras.filter(function (c) { return c.tipo === tipo; }).forEach(function (c) {
    var p = o[c.ticker] || (o[c.ticker] = { ticker: c.ticker, cant: 0, inv: 0, falta: 0 });
    p.cant += c.cantidad || 0; var k = costo(c); if (k == null) p.falta++; else p.inv += k;
  });
  return Object.keys(o).sort().map(function (k) { return o[k]; });
}
function valPos(p, tipo) { var t = tm[p.ticker] || {}; if (t.precio_actual == null) return null; return tipo === 'ON' ? p.cant * t.precio_actual / 100 : p.cant * t.precio_actual; }
function valMan(tipo) { var v = D.config[tipo === 'ON' ? 'val_on' : 'val_ce']; return v == null || v === '' ? null : +v; }
function valCash() { var v = D.config.val_cash; return v == null || v === '' ? 0 : +v; }
function modTot(tipo) { var ps = posiciones(tipo), inv = 0, val = 0, ok = ps.length > 0; ps.forEach(function (p) { inv += p.inv; var v = valPos(p, tipo); if (v == null) ok = false; else val += v; }); var okp = ok, m = valMan(tipo); if (m != null) { val = m; ok = true; } return { ps: ps, inv: inv, val: val, ok: ok, okp: okp }; }
function posPeso(tipo) {
  var m = modTot(tipo), map = {}, tot = 0, base = m.okp ? 'valorizado' : 'invertido';
  m.ps.forEach(function (p) { var x = m.okp ? valPos(p, tipo) : p.inv; map[p.ticker] = x; tot += x; });
  Object.keys(map).forEach(function (k) { map[k] = tot > 0 ? map[k] / tot : null; });
  return { map: map, base: base, items: m.ps.map(function (p) { return { ticker: p.ticker, f: map[p.ticker] }; }).sort(function (a, b) { return (b.f || 0) - (a.f || 0); }) };
}
function tirVto() {
  var fl = [], pdef = D.config.pagos_default || 2;
  D.compras.filter(function (c) { return c.tipo === 'ON' && c.fecha && costo(c) != null; }).forEach(function (c) {
    var t = tm[c.ticker] || {}; if (t.cupon_pct == null || !t.vencimiento) return;
    var frec = t.pagos_por_anio || pdef, d0 = dt(c.fecha), v = dt(t.vencimiento); if (v <= d0) return;
    fl.push({ d: d0, a: -costo(c) });
    var m = 12 / frec, k = 0, cd = new Date(v.getTime());
    while (cd > d0 && k < 400) { fl.push({ d: new Date(cd.getTime()), a: c.cantidad * t.cupon_pct / 100 / frec }); k++; cd = new Date(v.getFullYear(), v.getMonth() - m * k, v.getDate(), 12); }
    fl.push({ d: v, a: c.cantidad });
  });
  return xirr(fl);
}
function resumenMod(tipo, el) {
  var ps = posiciones(tipo), inv = 0, val = 0, falta = 0, sinPrecio = 0, cup = 0;
  ps.forEach(function (p) { inv += p.inv; falta += p.falta; var v = valPos(p, tipo); if (v == null) sinPrecio++; else val += v; var t = tm[p.ticker] || {}; if (tipo === 'ON' && t.cupon_pct != null) cup += p.cant * t.cupon_pct / 100; });
  var comp = ps.filter(function (p) { return valPos(p, tipo) != null && p.falta === 0; }), valC = 0, flC = [];
  comp.forEach(function (p) { valC += valPos(p, tipo); });
  D.compras.filter(function (c) { return c.tipo === tipo && c.fecha && costo(c) != null && comp.some(function (p) { return p.ticker === c.ticker; }); }).forEach(function (c) { flC.push({ d: dt(c.fecha), a: -costo(c) }); });
  if (valC > 0) flC.push({ d: new Date(), a: valC });
  var man = valMan(tipo), tir, g;
  if (man != null) { val = man; sinPrecio = 0; var flM = []; D.compras.filter(function (c) { return c.tipo === tipo && c.fecha && costo(c) != null; }).forEach(function (c) { flM.push({ d: dt(c.fecha), a: -costo(c) }); }); flM.push({ d: D.config.fecha_valorizado ? dt(D.config.fecha_valorizado) : new Date(), a: man }); tir = falta === 0 ? xirr(flM) : null; g = (falta === 0 && ps.length) ? man - inv : null; }
  else { tir = xirr(flC); g = (sinPrecio === 0 && falta === 0 && ps.length) ? val - inv : null; }
  var h = '<div class="m"><small>Invertido</small><b>' + n2(inv) + '</b></div><div class="m"><small>Valorizado</small><b>' + (!ps.length || sinPrecio === ps.length ? '-' : n2(val)) + '</b></div>';
  h += '<div class="m"><small>Ganancia</small><b class="' + cls(g) + '">' + (g == null ? '-' : sgn(g)) + '</b></div><div class="m"><small>TIR no periódica</small><b>' + pc(tir) + '</b></div>';
  if (tipo === 'ON') h += '<div class="m"><small>Cupones por año</small><b>' + n2(cup) + '</b></div><div class="m"><small>TIR al vencimiento</small><b>' + pc(tirVto()) + '</b></div>';
  var av = []; if (falta) av.push(falta + ' compra(s) sin fecha o precio'); if (sinPrecio) av.push(sinPrecio + ' título(s) sin precio actual');
  el.innerHTML = h + (av.length ? '<div style="grid-column:1/-1"><span class="tag">Faltan datos: ' + esc(av.join(', ')) + '. Los totales y la TIR usan solo lo completo.</span></div>' : '');
}
function barra(lbl, f, color) { var w = f == null ? 0 : Math.max(0, Math.min(100, f * 100)); return '<div class="bar"><div class="bar-t"><span>' + esc(lbl) + '</span><b>' + pc(f) + '</b></div><div class="bar-b"><div style="width:' + w + '%;background:' + color + '"></div></div></div>'; }
function renderComp() {
  var a = modTot('ON'), b = modTot('CEDEAR'), useVal = (a.ps.length === 0 || a.ok) && (b.ps.length === 0 || b.ok) && (a.ps.length + b.ps.length > 0);
  var x = useVal ? a.val : a.inv, y = useVal ? b.val : b.inv, t = x + y;
  $('compBase').textContent = 'Calculado sobre lo ' + (useVal ? 'valorizado' : 'invertido') + (useVal ? '' : ' (faltan precios actuales)');
  $('compMain').innerHTML = barra('Obligaciones negociables · ' + n2(x), t > 0 ? x / t : null, 'var(--ac)') + barra('Cedears · ' + n2(y), t > 0 ? y / t : null, 'var(--ok)');
  var pw = posPeso('CEDEAR');
  $('compCe').innerHTML = pw.items.length ? pw.items.map(function (i) { return barra(i.ticker, i.f, 'var(--ok)'); }).join('') + '<p class="note">Porcentaje sobre el total de cedears, calculado sobre lo ' + pw.base + '.</p>' : '<p class="note">Todavía no hay cedears.</p>';
}

/* ---------- pantalla ---------- */
var comTodas = {}, comAbierta = null;
var APP_VER = 'v8';
function render() {
  tm = {}; D.titulos.forEach(function (t) { tm[t.ticker] = t; });
  var tot = 0, leo = 0, emi = 0;
  D.aportes.forEach(function (a) { tot += a.monto_usd || 0; leo += a.leo || 0; emi += a.emi || 0; });
  var vo = valMan('ON'), vc = valMan('CEDEAR'), val = (vo != null && vc != null && ('val_cash' in D.config)) ? vo + vc + valCash() : D.config.valorizado, g = val != null ? val - tot : null;
  var fl = D.aportes.filter(function (a) { return a.fecha; }).map(function (a) { return { d: dt(a.fecha), a: -a.monto_usd }; });
  var tir = null; if (val != null) { fl.push({ d: D.config.fecha_valorizado ? dt(D.config.fecha_valorizado) : new Date(), a: val }); tir = xirr(fl); }
  $('resumen').innerHTML = '<div class="m"><small>Total aportado</small><b>' + n2(tot) + '</b></div><div class="m"><small>Valorizado actual</small><b>' + (val == null ? '-' : n2(val)) + '</b></div><div class="m"><small>Ganancia</small><b class="' + cls(g) + '">' + (g == null ? '-' : sgn(g)) + '</b></div><div class="m"><small>TIR no periódica</small><b>' + pc(tir) + '</b></div><div class="m"><small>Leo</small><b>' + n2(leo) + '</b></div><div class="m"><small>Emi</small><b>' + n2(emi) + '</b></div>';
  $('valFecha').textContent = D.config.fecha_valorizado ? 'Actualizado el ' + fd(D.config.fecha_valorizado) : '';
  if (document.activeElement !== $('valOn')) $('valOn').value = vo == null ? '' : String(vo).replace('.', ',');
  if (document.activeElement !== $('valCash')) $('valCash').value = D.config.val_cash == null || D.config.val_cash === '' ? '' : String(D.config.val_cash).replace('.', ',');
  if (document.activeElement !== $('valCe')) $('valCe').value = vc == null ? '' : String(vc).replace('.', ',');
  var as = D.aportes.slice().sort(function (a, b) { return (b.fecha || '').localeCompare(a.fecha || ''); });
  function filaAp(a) { return '<tr><td>' + fd(a.fecha) + '</td><td class="r">' + n2(a.monto_usd) + '</td><td class="r">' + n2(a.leo) + '</td><td class="r">' + n2(a.emi) + '</td><td class="r"><button class="lnk" data-e="ap" data-id="' + esc(a.id) + '">editar</button><button class="lnk" data-d="Aportes" data-id="' + esc(a.id) + '">borrar</button></td></tr>'; }
  $('tbAp').innerHTML = as.slice(0, 3).map(filaAp).join('') || '<tr><td colspan="5" class="note">Todavía no hay aportes.</td></tr>';
  $('tbApAll').innerHTML = as.map(filaAp).join('');
  $('verAp').hidden = as.length <= 3; $('verAp').textContent = 'Ver todos (' + as.length + ')';
  if (as.length <= 3 && $('dlgAp').open) $('dlgAp').close();
  resumenMod('ON', $('resOn')); resumenMod('CEDEAR', $('resCe')); renderComp();
  ['ON', 'CEDEAR'].forEach(function (tipo) {
    var ps = posiciones(tipo), isOn = tipo === 'ON', pw = posPeso(tipo);
    $(isOn ? 'tbOnT' : 'tbCeT').innerHTML = ps.map(function (p) {
      var t = tm[p.ticker] || {}, v = valPos(p, tipo), sd = '<span class="tag">sin dato</span>';
      var h = '<tr><td>' + esc(p.ticker) + '</td><td class="r">' + n0(p.cant) + '</td><td class="r">' + n2(p.inv) + (p.falta ? ' <span class="tag">falta</span>' : '') + '</td>';
      if (isOn) h += '<td class="r">' + (t.cupon_pct == null ? sd : n2(t.cupon_pct) + ' %') + '</td><td>' + (t.vencimiento ? fd(t.vencimiento) : sd) + '</td><td class="r">' + (t.cupon_pct == null ? '-' : n2(p.cant * t.cupon_pct / 100)) + '</td>';
      h += '<td class="r">' + (t.precio_actual == null ? sd : n2(t.precio_actual) + (isOn ? ' %' : '')) + '</td><td class="r">' + (v == null ? '-' : n2(v)) + '</td>';
      if (!isOn) h += '<td class="r">' + pc(pw.map[p.ticker]) + '</td>';
      return h + '<td class="r"><button class="lnk" data-e="ti" data-id="' + esc(p.ticker) + '">editar título</button></td></tr>';
    }).join('') || '<tr><td colspan="9" class="note">Todavía no hay compras.</td></tr>';
    var cs = D.compras.filter(function (c) { return c.tipo === tipo; }).sort(function (a, b) { return (b.fecha || '').localeCompare(a.fecha || ''); });
    function filaCo(c) {
      var k = costo(c);
      return '<tr><td>' + (c.fecha ? fd(c.fecha) : '<span class="tag">sin fecha</span>') + '</td><td>' + esc(c.ticker) + '</td><td class="r">' + n0(c.cantidad) + '</td><td class="r">' + (c.precio == null ? '<span class="tag">sin precio</span>' : n2(c.precio)) + '</td><td class="r">' + (k == null ? '-' : n2(k)) + '</td><td class="r"><button class="lnk" data-e="co" data-id="' + esc(c.id) + '">editar</button><button class="lnk" data-d="Compras" data-id="' + esc(c.id) + '">borrar</button></td></tr>';}
    $(isOn ? 'tbOnC' : 'tbCeC').innerHTML = cs.slice(0, 3).map(filaCo).join('') || '<tr><td colspan="6" class="note">Todavía no hay compras.</td></tr>';
    comTodas[tipo] = cs.map(filaCo).join('');
    var bv = $(isOn ? 'verOn' : 'verCe'); bv.hidden = cs.length <= 3; bv.textContent = 'Ver todas (' + cs.length + ')';
    if (cs.length <= 3 && comAbierta === tipo && $('dlgCo').open) $('dlgCo').close();
    if (comAbierta === tipo && $('dlgCo').open) $('tbCoAll').innerHTML = comTodas[tipo];
  });
  $('ver').textContent = APP_VER;
  setEstado();
}
function setEstado() {
  var el = $('estado'), txt, mal = false;
  if (!cfg) txt = 'Falta configurar la conexión';
  else if (estadoClave) { txt = 'Clave incorrecta. Revisá Ajustes.'; mal = true; }
  else if (bombeando || leyendo) txt = 'Sincronizando…';
  else if (cola.length) { txt = 'Cambios pendientes: ' + cola.length + (enLinea ? '' : ' (sin conexión)'); mal = !enLinea; }
  else if (!enLinea) { txt = 'Sin conexión, mostrando datos guardados'; mal = true; }
  else if (ultSync) txt = 'Sincronizado ' + ultSync.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  else txt = 'Datos guardados en este dispositivo';
  el.textContent = txt; el.className = 'estado' + (mal ? ' mal' : '');
}

/* ---------- servidor ---------- */
function conTiempo(url, opts) {
  var ac = new AbortController(), h = setTimeout(function () { ac.abort(); }, 25000);
  opts = opts || {}; opts.signal = ac.signal;
  return fetch(url, opts).then(function (r) { clearTimeout(h); return r.json(); }, function (e) { clearTimeout(h); throw e; });
}
function leer() {
  if (!cfg || leyendo || cola.length) return Promise.resolve();
  leyendo = true; setEstado();
  return conTiempo(cfg.url + '?accion=leer&clave=' + encodeURIComponent(cfg.clave)).then(function (r) {
    if (r && r.ok) {
      D = { aportes: r.aportes || [], compras: r.compras || [], titulos: r.titulos || [], config: r.config || {} };
      lsSet(LS_DATA, D); ultSync = new Date(); estadoClave = false; enLinea = true;
    } else if (r && /Clave/.test(r.error || '')) { estadoClave = true; }
    else if (r) toast('Error del servidor: ' + (r.error || 'desconocido'));
  }).catch(function () { enLinea = false; }).then(function () { leyendo = false; render(); });
}
function pump() {
  if (bombeando || !cfg || estadoClave) return Promise.resolve();
  bombeando = true; setEstado();
  function paso() {
    if (!cola.length) return Promise.resolve();
    var op = cola[0], cuerpo = Object.assign({ clave: cfg.clave }, op);
    return conTiempo(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(cuerpo) }).then(function (r) {
      if (r && r.ok) { cola.shift(); lsSet(LS_Q, cola); enLinea = true; return paso(); }
      if (r && /Clave/.test(r.error || '')) { estadoClave = true; return; }
      toast('El servidor rechazó un cambio: ' + ((r && r.error) || 'error'));
      cola.shift(); lsSet(LS_Q, cola); return paso();
    });
  }
  return paso().catch(function () { enLinea = false; }).then(function () {
    bombeando = false; setEstado();
    if (!cola.length && !estadoClave && enLinea) return leer();
    render();
  });
}
function aplicar(op) {
  var arr, k;
  if (op.accion === 'guardar') {
    arr = op.hoja === 'Aportes' ? D.aportes : op.hoja === 'Compras' ? D.compras : D.titulos; k = op.hoja === 'Titulos' ? 'ticker' : 'id';
    var i = arr.findIndex(function (x) { return x[k] === op.fila[k]; });
    if (i >= 0) arr[i] = Object.assign({}, arr[i], op.fila); else arr.push(Object.assign({}, op.fila));
  } else if (op.accion === 'borrar') {
    if (op.hoja === 'Aportes') D.aportes = D.aportes.filter(function (x) { return x.id !== op.id; });
    else if (op.hoja === 'Compras') D.compras = D.compras.filter(function (x) { return x.id !== op.id; });
  } else if (op.accion === 'config') D.config = Object.assign({}, D.config, op.config);
}
function enviar(op) { aplicar(op); cola.push(op); lsSet(LS_Q, cola); lsSet(LS_DATA, D); render(); pump(); }

/* ---------- formularios ---------- */
var cb = null;
function dlg(titulo, html, ok) { $('dT').textContent = titulo; $('dB').innerHTML = html; $('dE').textContent = ''; cb = ok; $('dX').hidden = !cfg && titulo === 'Conexión'; $('dlg').showModal(); }
$('dX').onclick = function () { $('dlg').close(); };
$('frm').onsubmit = function (e) { e.preventDefault(); if (cb && cb() === true) $('dlg').close(); };
function f(id) { return $(id).value; }
function err(m) { $('dE').textContent = m; return false; }

function formAporte(a) {
  a = a || {}; var pctDef = D.config.pct_leo != null ? D.config.pct_leo : 66.67;
  dlg(a.id ? 'Editar aporte' : 'Agregar aporte', '<label>Fecha</label><input type="date" id="fF" value="' + esc(a.fecha || today()) + '"><label>Monto (USD)</label><input id="fM" inputmode="decimal" value="' + tf(a.monto_usd) + '"><label>Parte de Leo (%)</label><input id="fP" inputmode="decimal" value="' + (a.monto_usd ? tf(Math.round(a.leo / a.monto_usd * 10000) / 100) : tf(pctDef)) + '">', function () {
    var m = num(f('fM')), p = num(f('fP'));
    if (!f('fF') || isNaN(m) || m <= 0 || isNaN(p) || p < 0 || p > 100) return err('Completá fecha, monto y porcentaje válidos.');
    var leo = Math.round(m * p) / 100;
    enviar({ accion: 'guardar', hoja: 'Aportes', fila: { id: a.id || uid(), fecha: f('fF'), monto_usd: m, leo: leo, emi: Math.round((m - leo) * 100) / 100, nota: a.nota || null } });
    return true;
  });
}
function formCompra(tipo, c) {
  c = c || {}; var isOn = tipo === 'ON';
  var tks = D.titulos.filter(function (t) { return t.tipo === tipo; }).map(function (t) { return t.ticker; }).sort();
  dlg(c.id ? 'Editar compra' : 'Agregar compra', '<label>Fecha</label><input type="date" id="fF" value="' + esc(c.fecha || today()) + '"><label>Título (ticker)</label><input id="fT" list="dl" autocapitalize="characters" value="' + esc(c.ticker || '') + '"><datalist id="dl">' + tks.map(function (k) { return '<option value="' + esc(k) + '">'; }).join('') + '</datalist><label>' + (isOn ? 'Nominales (USD)' : 'Cantidad') + '</label><input id="fC" inputmode="decimal" value="' + tf(c.cantidad) + '"><label>' + (isOn ? 'Precio (% del nominal, ej. 102)' : 'Precio por unidad (USD)') + '</label><input id="fP" inputmode="decimal" value="' + tf(c.precio) + '">', function () {
    var tk = f('fT').trim().toUpperCase(), q = num(f('fC')), p = num(f('fP'));
    if (!/^[A-Z0-9]{1,12}$/.test(tk)) return err('El ticker debe tener letras y números, sin espacios.');
    if (isNaN(q) || q <= 0 || isNaN(p) || p <= 0) return err('Completá cantidad y precio válidos.');
    if (!tm[tk]) enviar({ accion: 'guardar', hoja: 'Titulos', fila: { ticker: tk, tipo: tipo, nombre: '', cupon_pct: null, vencimiento: null, pagos_por_anio: isOn ? (D.config.pagos_default || 2) : null, precio_actual: null, fecha_precio: null } });
    enviar({ accion: 'guardar', hoja: 'Compras', fila: { id: c.id || uid(), fecha: f('fF'), tipo: tipo, ticker: tk, cantidad: q, precio: p, nota: c.nota || null } });
    return true;
  });
}
function formTitulo(tk) {
  var t = tm[tk]; if (!t) return; var isOn = t.tipo === 'ON';
  dlg('Título ' + tk, '<label>Precio actual ' + (isOn ? '(% del nominal)' : '(USD por unidad)') + '</label><input id="fP" inputmode="decimal" value="' + tf(t.precio_actual) + '">' + (isOn ? '<label>Cupón anual (%)</label><input id="fCu" inputmode="decimal" value="' + tf(t.cupon_pct) + '"><label>Vencimiento</label><input type="date" id="fV" value="' + esc(t.vencimiento || '') + '"><label>Pagos de cupón por año</label><select id="fQ"><option value="1">1 (anual)</option><option value="2">2 (semestral)</option><option value="4">4 (trimestral)</option><option value="12">12 (mensual)</option></select>' : ''), function () {
    var p = num(f('fP')), fila = { ticker: tk, tipo: t.tipo, nombre: t.nombre || '', precio_actual: isNaN(p) ? null : p, fecha_precio: today() };
    if (isOn) { var cu = num(f('fCu')); fila.cupon_pct = isNaN(cu) ? null : cu; fila.vencimiento = f('fV') || null; fila.pagos_por_anio = parseInt(f('fQ'), 10); }
    enviar({ accion: 'guardar', hoja: 'Titulos', fila: fila });
    return true;
  });
  if (isOn) $('fQ').value = String(t.pagos_por_anio || D.config.pagos_default || 2);
}
function formAjustes() {
  dlg(cfg ? 'Ajustes' : 'Conexión', '<label>Dirección del servidor (termina en /exec)</label><input id="fU" autocapitalize="off" autocorrect="off" spellcheck="false" value="' + esc(cfg ? cfg.url : '') + '"><label>Clave</label><input id="fK" type="password" autocomplete="off" value="' + esc(cfg ? cfg.clave : '') + '"><p class="note">Se guardan solo en este dispositivo.</p>' + (cfg ? '<div class="row" style="justify-content:flex-start"><button type="button" class="b" id="bOlvidar">Olvidar conexión y datos de este dispositivo</button></div>' : ''), function () {
    var u = f('fU').trim(), k = f('fK');
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_\-]+\/exec$/.test(u)) return err('La dirección debe ser la de la aplicación web, terminada en /exec.');
    if (!k) return err('Falta la clave.');
    var cambio = !cfg || cfg.url !== u || cfg.clave !== k;
    cfg = { url: u, clave: k }; lsSet(LS_CFG, cfg); estadoClave = false;
    if (cambio) { D = { aportes: [], compras: [], titulos: [], config: {} }; cola = []; lsSet(LS_Q, cola); lsSet(LS_DATA, D); }
    render(); leer();
    return true;
  });
  var o = $('bOlvidar');
  if (o) o.onclick = function () { try { localStorage.removeItem(LS_CFG); localStorage.removeItem(LS_DATA); localStorage.removeItem(LS_Q); } catch (e) {} location.reload(); };
}

/* ---------- eventos ---------- */
$('addAp').onclick = function () { formAporte(); };
$('addOn').onclick = function () { formCompra('ON'); };
$('addCe').onclick = function () { formCompra('CEDEAR'); };
$('verAp').onclick = function () { $('dlgAp').showModal(); };
function abrirCo(t) { comAbierta = t; $('coTit').textContent = t === 'ON' ? 'Todas las compras de obligaciones negociables' : 'Todas las compras de cedears'; $('coCant').textContent = t === 'ON' ? 'Nominales' : 'Cantidad'; $('coPre').textContent = t === 'ON' ? 'Precio (%)' : 'Precio USD'; $('tbCoAll').innerHTML = comTodas[t]; $('dlgCo').showModal(); }
$('verOn').onclick = function () { abrirCo('ON'); };
$('verCe').onclick = function () { abrirCo('CEDEAR'); };
$('cerrarCo').onclick = function () { $('dlgCo').close(); };
$('cerrarAp').onclick = function () { $('dlgAp').close(); };
$('bSet').onclick = formAjustes;
$('bSync').onclick = function () { estadoClave = false; enLinea = true; (cola.length ? pump() : leer()); };
$('valBtn').onclick = function () {
  var o = $('valOn').value.trim(), c = $('valCe').value.trim(), cf = { fecha_valorizado: today() };
  var ca = $('valCash').value.trim(), vo = o === '' ? null : num(o), vc = c === '' ? null : num(c), vk = ca === '' ? 0 : num(ca);
  if (isNaN(vk) || vk < 0) { $('valCash').focus(); return; }
  if ((vo != null && (isNaN(vo) || vo < 0))) { $('valOn').focus(); return; }
  if ((vc != null && (isNaN(vc) || vc < 0))) { $('valCe').focus(); return; }
  if (vo == null && vc == null && ca === '') { $('valOn').focus(); return; }
  cf.val_cash = vk;
  if (vo != null) cf.val_on = vo; if (vc != null) cf.val_ce = vc;
  var fo = vo != null ? vo : valMan('ON'), fc = vc != null ? vc : valMan('CEDEAR');
  if (fo != null && fc != null) cf.valorizado = fo + fc + vk;
  enviar({ accion: 'config', config: cf });
};
document.addEventListener('click', function (e) {
  var b = e.target.closest('button[data-id]'); if (!b) return; var id = b.getAttribute('data-id');
  if (b.dataset.d) {
    if (b.dataset.arm === id) { enviar({ accion: 'borrar', hoja: b.dataset.d, id: id }); }
    else { b.dataset.arm = id; b.textContent = 'confirmar'; setTimeout(function () { if (b.isConnected) { b.textContent = 'borrar'; delete b.dataset.arm; } }, 3000); }
    return;
  }
  var k = b.dataset.e;
  if (k === 'ap') formAporte(D.aportes.find(function (a) { return a.id === id; }));
  if (k === 'co') { var c = D.compras.find(function (a) { return a.id === id; }); if (c) formCompra(c.tipo, c); }
  if (k === 'ti') formTitulo(id);
});
$('tR').onclick = function () { $('vR').hidden = false; $('vF').hidden = true; $('tR').className = 'on'; $('tF').className = ''; };
$('tF').onclick = function () { $('vR').hidden = true; $('vF').hidden = false; $('tF').className = 'on'; $('tR').className = ''; };
window.addEventListener('online', function () { enLinea = true; setEstado(); cola.length ? pump() : leer(); });
window.addEventListener('offline', function () { enLinea = false; setEstado(); });
var ultVista = Date.now();
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible' && Date.now() - ultVista > 30000 && cfg) { cola.length ? pump() : leer(); }
  ultVista = Date.now();
});

/* ---------- inicio ---------- */
render();
if (cfg) { cola.length ? pump() : leer(); } else formAjustes();
if ('serviceWorker' in navigator) { window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(function(r){r.update();}).catch(function () {}); var hubo=!!navigator.serviceWorker.controller; navigator.serviceWorker.addEventListener('controllerchange',function(){ if(hubo){ location.reload(); } hubo=true; }); }); }
})();
