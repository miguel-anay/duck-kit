// Run: node --test plugins/duck/tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { GITHUB, proyecto, correr } = require('./helpers');

const duckJson = (raiz) => JSON.parse(fs.readFileSync(path.join(raiz, '.claude', 'duck.json'), 'utf8'));
const revision = (raiz, ...args) => correr('revision.js', raiz, null, { args });

const MULTI = { ...GITHUB, git: { ...GITHUB.git, repos: { api: {}, docs: {} } }, pruebas: { defecto: ['adversarial'], repos: { docs: [] }, cuando: 'riesgo' } };

test('revision sets pruebas.revision and keeps everything else in duck.json', () => {
  const raiz = proyecto(MULTI);
  const r = revision(raiz, 'duck');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(duckJson(raiz), { ...MULTI, pruebas: { ...MULTI.pruebas, revision: 'duck' } });
});

test('revision duck prints the gentle-ai disable command for every repo of the project', () => {
  const raiz = proyecto(MULTI);
  const r = revision(raiz, 'duck');
  for (const carpeta of ['api', 'docs']) {
    assert.ok(r.stdout.includes(`gentle-ai review mode disable --scope clone --cwd ${path.join(raiz, carpeta)}`), r.stdout);
  }
  assert.doesNotMatch(r.stdout, /mode enable/);
});

test('revision gentle-ai and auto print the gentle-ai enable command instead', () => {
  for (const valor of ['gentle-ai', 'auto']) {
    const raiz = proyecto(MULTI);
    const r = revision(raiz, valor);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(duckJson(raiz).pruebas.revision, valor);
    assert.ok(r.stdout.includes(`gentle-ai review mode enable --scope clone --cwd ${path.join(raiz, 'api')}`), r.stdout);
    assert.doesNotMatch(r.stdout, /mode disable/);
  }
});

test('revision uses the project root as the only repo when git.repos is empty', () => {
  const raiz = proyecto(GITHUB);
  const r = revision(raiz, 'duck');
  assert.ok(r.stdout.includes(`gentle-ai review mode disable --scope clone --cwd ${raiz}\n`), r.stdout);
});

test('revision duck warns when no repo runs adversarial', () => {
  const raiz = proyecto({ ...GITHUB, pruebas: { defecto: [] } });
  const r = revision(raiz, 'duck');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Ningún repo tiene `adversarial`/);
});

test('revision with no argument shows the current value and changes nothing', () => {
  const raiz = proyecto({ ...MULTI, pruebas: { ...MULTI.pruebas, revision: 'gentle-ai' } });
  const antes = fs.readFileSync(path.join(raiz, '.claude', 'duck.json'), 'utf8');
  const r = revision(raiz);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Revisión: gentle-ai/);
  assert.equal(fs.readFileSync(path.join(raiz, '.claude', 'duck.json'), 'utf8'), antes);
});

test('revision with no value in duck.json reports auto', () => {
  const raiz = proyecto(GITHUB);
  assert.match(revision(raiz).stdout, /Revisión: auto/);
});

test('revision rejects an unknown value and leaves duck.json untouched', () => {
  const raiz = proyecto(MULTI);
  const antes = fs.readFileSync(path.join(raiz, '.claude', 'duck.json'), 'utf8');
  const r = revision(raiz, 'nadie');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /duck \| gentle-ai \| auto/);
  assert.equal(fs.readFileSync(path.join(raiz, '.claude', 'duck.json'), 'utf8'), antes);
});

test('revision fails clearly outside a duck project', () => {
  const vacio = fs.mkdtempSync(path.join(os.tmpdir(), 'duck-sin-'));
  try {
    const r = correr('revision.js', vacio, null, { args: ['duck'] });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /duck\.json/);
  } finally {
    fs.rmSync(vacio, { recursive: true, force: true });
  }
});
