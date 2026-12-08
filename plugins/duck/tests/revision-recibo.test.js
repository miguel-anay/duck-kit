// Run: node --test plugins/duck/tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JIRA, proyecto, correr, git, repo } = require('./helpers');

const RAMA = 'feature/ABC-1-x';
const reciboPath = (raiz) => path.join(raiz, '.claude', 'estado', 'revision', encodeURIComponent(RAMA), '%2E', 'recibo.json');
const fotoDe = (raiz, ...args) => {
  const r = correr('revision-foto.js', raiz, null, { args });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(fs.readFileSync(path.join(r.stdout.match(/^Foto: (.+)$/m)[1], 'foto.json'), 'utf8'));
};
const recibo = (raiz, datos) => correr('revision-recibo.js', raiz, null, { args: [escribir(raiz, datos)] });
function escribir(raiz, datos) {
  const archivo = path.join(raiz, '.claude', 'resultado.json');
  fs.writeFileSync(archivo, JSON.stringify(datos));
  return archivo;
}

// A single-repo project on RAMA whose a.js changed against main.
function proyectoConCambio() {
  const raiz = proyecto(JIRA);
  fs.writeFileSync(path.join(raiz, '.gitignore'), '.claude/\n');
  fs.writeFileSync(path.join(raiz, 'a.js'), 'base\n');
  repo(raiz, 'main', []);
  git(raiz, 'add', '.');
  git(raiz, 'commit', '-q', '-m', 'inicio');
  git(raiz, 'checkout', '-q', '-b', RAMA);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'cambio\n');
  return raiz;
}

const H = (id, veredicto, extra = {}) => ({ id, ruta: 'a.js:1', gravedad: 'Alta', veredicto, motivo: `motivo ${id}`, ...extra });

test('revision-recibo approves a review with no accepted findings and records the reviewed tree', () => {
  const raiz = proyectoConCambio();
  const foto = fotoDe(raiz);
  const r = recibo(raiz, { candidato: foto.candidato, hallazgos: [H('H1', 'rechazado'), H('H2', 'refutado')] });
  assert.equal(r.status, 0, r.stderr);
  const guardado = JSON.parse(fs.readFileSync(reciboPath(raiz), 'utf8'));
  assert.equal(guardado.estado, 'aprobado');
  assert.equal(guardado.arbol, foto.arbol);
  assert.equal(guardado.candidato, foto.candidato);
  assert.equal(guardado.rama, RAMA);
  assert.match(r.stdout, /Estado: aprobado/);
});

test('revision-recibo keeps the review open while an accepted finding has no validated correction', () => {
  const raiz = proyectoConCambio();
  const foto = fotoDe(raiz);
  const r = recibo(raiz, { candidato: foto.candidato, hallazgos: [H('H1', 'aceptado')] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(reciboPath(raiz), 'utf8')).estado, 'abierto');
  assert.match(r.stdout, /H1/);
});

test('revision-recibo closes a corrected review on the tree of the correction', () => {
  const raiz = proyectoConCambio();
  const foto = fotoDe(raiz);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'corregido\n');
  const correccion = fotoDe(raiz, '--desde', foto.candidato);
  const r = recibo(raiz, {
    candidato: foto.candidato,
    correcciones: [correccion.candidato],
    hallazgos: [H('H1', 'aceptado', { resultado: 'corregido' }), H('H2', 'previo')],
  });
  assert.equal(r.status, 0, r.stderr);
  const guardado = JSON.parse(fs.readFileSync(reciboPath(raiz), 'utf8'));
  assert.equal(guardado.estado, 'aprobado');
  assert.equal(guardado.arbol, correccion.arbol);
  assert.match(r.stdout, /H2/); // pre-existing findings are listed as follow-ups
});

test('revision-recibo leaves a finding that still fails open, and inconclusive ones go to the person', () => {
  const raiz = proyectoConCambio();
  const foto = fotoDe(raiz);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'corregido\n');
  const correccion = fotoDe(raiz, '--desde', foto.candidato);
  const r = recibo(raiz, { candidato: foto.candidato, correcciones: [correccion.candidato], hallazgos: [H('H1', 'aceptado', { resultado: 'sigue' })] });
  assert.equal(JSON.parse(fs.readFileSync(reciboPath(raiz), 'utf8')).estado, 'abierto');
  const dudoso = recibo(raiz, { candidato: foto.candidato, hallazgos: [H('H3', 'no-concluyente')] });
  assert.equal(dudoso.status, 0, dudoso.stderr);
  assert.equal(JSON.parse(fs.readFileSync(reciboPath(raiz), 'utf8')).estado, 'abierto');
  assert.match(dudoso.stdout, /H3/);
  assert.equal(r.status, 0);
});

test('revision-recibo allows a second correction only for a finding that still failed after the first', () => {
  const raiz = proyectoConCambio();
  const foto = fotoDe(raiz);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'uno\n');
  const primera = fotoDe(raiz, '--desde', foto.candidato);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'dos\n');
  const segunda = fotoDe(raiz, '--desde', primera.candidato);
  const correcciones = [primera.candidato, segunda.candidato];

  const sinMotivo = recibo(raiz, { candidato: foto.candidato, correcciones, hallazgos: [H('H1', 'aceptado', { resultado: 'corregido' })] });
  assert.equal(sinMotivo.status, 2);
  assert.match(sinMotivo.stderr, /segunda/i);

  const conMotivo = recibo(raiz, {
    candidato: foto.candidato,
    correcciones,
    hallazgos: [H('H1', 'aceptado', { trasPrimera: 'sigue', resultado: 'corregido' })],
  });
  assert.equal(conMotivo.status, 0, conMotivo.stderr);
  assert.equal(JSON.parse(fs.readFileSync(reciboPath(raiz), 'utf8')).arbol, segunda.arbol);

  fs.writeFileSync(path.join(raiz, 'a.js'), 'tres\n');
  const tercera = fotoDe(raiz, '--desde', segunda.candidato);
  const demas = recibo(raiz, {
    candidato: foto.candidato,
    correcciones: [...correcciones, tercera.candidato],
    hallazgos: [H('H1', 'aceptado', { trasPrimera: 'sigue', resultado: 'corregido' })],
  });
  assert.equal(demas.status, 2);
});

test('revision-recibo rejects an unknown snapshot, a broken correction chain and malformed findings, writing nothing', () => {
  const raiz = proyectoConCambio();
  const foto = fotoDe(raiz);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'otra\n');
  const suelta = fotoDe(raiz); // a new snapshot against the base, not a correction of `foto`
  const casos = [
    { candidato: 'abcdef123456', hallazgos: [] },
    { candidato: foto.candidato, correcciones: [suelta.candidato], hallazgos: [H('H1', 'aceptado', { resultado: 'corregido' })] },
    { candidato: foto.candidato, hallazgos: [H('H1', 'quizas')] },
    { candidato: foto.candidato, hallazgos: [H('H1', 'rechazado', { motivo: '' })] },
    { candidato: foto.candidato, hallazgos: [H('H1', 'aceptado', { resultado: 'tal vez' })] },
    { candidato: foto.candidato, hallazgos: 'nada' },
  ];
  for (const datos of casos) {
    const r = recibo(raiz, datos);
    assert.equal(r.status, 2, JSON.stringify(datos));
    assert.equal(fs.existsSync(reciboPath(raiz)), false, JSON.stringify(datos));
  }
});

test('revision-recibo counts a finding the first correction fixed as fixed after a second correction', () => {
  const raiz = proyectoConCambio();
  const foto = fotoDe(raiz);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'uno\n');
  const primera = fotoDe(raiz, '--desde', foto.candidato);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'dos\n');
  const segunda = fotoDe(raiz, '--desde', primera.candidato);
  const r = recibo(raiz, {
    candidato: foto.candidato,
    correcciones: [primera.candidato, segunda.candidato],
    hallazgos: [H('H1', 'aceptado', { trasPrimera: 'corregido' }), H('H2', 'aceptado', { trasPrimera: 'sigue', resultado: 'corregido' })],
  });
  assert.equal(r.status, 0, r.stderr);
  const guardado = JSON.parse(fs.readFileSync(reciboPath(raiz), 'utf8'));
  assert.equal(guardado.estado, 'aprobado');
  assert.deepEqual(guardado.abiertos, []);
  assert.equal(guardado.revisado, segunda.candidato);
});

test('revision-recibo rejects a result that is not a JSON object', () => {
  const raiz = proyectoConCambio();
  for (const crudo of ['null', '42', '[]']) {
    const archivo = path.join(raiz, '.claude', 'resultado.json');
    fs.writeFileSync(archivo, crudo);
    const r = correr('revision-recibo.js', raiz, null, { args: [archivo] });
    assert.equal(r.status, 2, crudo);
    assert.doesNotMatch(r.stderr, /TypeError/, crudo);
  }
});
