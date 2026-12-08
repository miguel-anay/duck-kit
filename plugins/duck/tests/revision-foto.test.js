// Run: node --test plugins/duck/tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { JIRA, proyecto, correr, git, repo } = require('./helpers');

const foto = (raiz, ...args) => correr('revision-foto.js', raiz, null, { args });
const leer = (...partes) => fs.readFileSync(path.join(...partes), 'utf8');
function fotoJson(r) {
  const dir = r.stdout.match(/^Foto: (.+)$/m)[1];
  return { ...JSON.parse(leer(dir, 'foto.json')), dir };
}

// A single-repo project on feature/ABC-1-x: a.js and gone.js come from main, then a.js is committed
// on the branch and edited again without staging, c.js is staged, b.js is untracked, gone.js deleted.
function proyectoConCambios() {
  const raiz = proyecto(JIRA);
  fs.writeFileSync(path.join(raiz, '.gitignore'), '*.log\n.claude/\n');
  fs.writeFileSync(path.join(raiz, 'a.js'), 'base\n');
  fs.writeFileSync(path.join(raiz, 'gone.js'), 'old\n');
  repo(raiz, 'main', []);
  git(raiz, 'add', '.gitignore', 'a.js', 'gone.js');
  git(raiz, 'commit', '-q', '-m', 'inicio');
  git(raiz, 'checkout', '-q', '-b', 'feature/ABC-1-x');
  fs.writeFileSync(path.join(raiz, 'a.js'), 'commit\n');
  git(raiz, 'commit', '-qam', 'cambio');
  fs.writeFileSync(path.join(raiz, 'a.js'), 'sin stage\n');
  fs.writeFileSync(path.join(raiz, 'c.js'), 'staged\n');
  git(raiz, 'add', 'c.js');
  fs.writeFileSync(path.join(raiz, 'b.js'), 'nuevo\n');
  fs.writeFileSync(path.join(raiz, 'debug.log'), 'ignorado\n');
  fs.rmSync(path.join(raiz, 'gone.js'));
  return raiz;
}

test('revision-foto freezes committed, unstaged, staged and untracked changes against the base', () => {
  const raiz = proyectoConCambios();
  const r = foto(raiz);
  assert.equal(r.status, 0, r.stderr);
  const f = fotoJson(r);
  assert.equal(f.rama, 'feature/ABC-1-x');
  assert.equal(f.carpeta, '.');
  assert.equal(f.base, git(raiz, 'rev-parse', 'main').trim());
  assert.deepEqual(f.archivos, [
    { ruta: 'a.js', estado: 'M' },
    { ruta: 'b.js', estado: 'A' },
    { ruta: 'c.js', estado: 'A' },
    { ruta: 'gone.js', estado: 'D' },
  ]);
  assert.equal(git(raiz, 'cat-file', '-t', f.candidato).trim(), 'commit');
  assert.equal(git(raiz, 'rev-parse', `${f.candidato}^{tree}`).trim(), f.arbol);
  assert.equal(leer(f.dir, 'cambio', 'a.js'), 'sin stage\n');
  assert.equal(leer(f.dir, 'cambio', 'b.js'), 'nuevo\n');
  assert.equal(leer(f.dir, 'base', 'a.js'), 'base\n');
  assert.equal(leer(f.dir, 'base', 'gone.js'), 'old\n');
  assert.equal(fs.existsSync(path.join(f.dir, 'cambio', 'gone.js')), false);
  assert.equal(fs.existsSync(path.join(f.dir, 'base', 'b.js')), false);
  assert.match(r.stdout, /^ {2}M a\.js$/m);
});

test('revision-foto leaves the index, the working tree and ignored files alone', () => {
  const raiz = proyectoConCambios();
  const antes = { estado: git(raiz, 'status', '--porcelain'), index: git(raiz, 'diff', '--cached', '--name-status') };
  const r = foto(raiz);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual({ estado: git(raiz, 'status', '--porcelain'), index: git(raiz, 'diff', '--cached', '--name-status') }, antes);
  const f = fotoJson(r);
  assert.ok(!f.archivos.some((a) => a.ruta.endsWith('.log') || a.ruta.startsWith('.claude/')), JSON.stringify(f.archivos));
});

test('revision-foto keeps the snapshot reachable so git gc cannot drop it', () => {
  const raiz = proyectoConCambios();
  const f = fotoJson(foto(raiz));
  assert.equal(git(raiz, 'rev-parse', `refs/duck/revision/${f.candidato}`).trim(), f.candidato);
});

test('revision-foto --desde snapshots only what changed since an earlier snapshot', () => {
  const raiz = proyectoConCambios();
  const primera = fotoJson(foto(raiz));
  fs.writeFileSync(path.join(raiz, 'a.js'), 'corregido\n');
  const r = foto(raiz, '--desde', primera.candidato.slice(0, 12));
  assert.equal(r.status, 0, r.stderr);
  const segunda = fotoJson(r);
  assert.equal(segunda.base, primera.candidato);
  assert.deepEqual(segunda.archivos, [{ ruta: 'a.js', estado: 'M' }]);
  assert.equal(leer(segunda.dir, 'base', 'a.js'), 'sin stage\n');
  assert.equal(leer(segunda.dir, 'cambio', 'a.js'), 'corregido\n');
});

test('revision-foto refuses the base branch, a change with nothing to review, an unknown --desde and a missing repo', () => {
  const raiz = proyectoConCambios();
  assert.equal(foto(raiz, '--desde', 'abcdef123456').status, 2);

  const limpio = proyecto(JIRA);
  fs.writeFileSync(path.join(limpio, '.gitignore'), '.claude/\n');
  repo(limpio, 'main', []);
  git(limpio, 'add', '.gitignore');
  git(limpio, 'commit', '-q', '-m', 'inicio');
  const enBase = foto(limpio);
  assert.equal(enBase.status, 2);
  assert.match(enBase.stderr, /rama base/);
  git(limpio, 'checkout', '-q', '-b', 'feature/ABC-2-y');
  const sinCambio = foto(limpio);
  assert.equal(sinCambio.status, 2);
  assert.match(sinCambio.stderr, /nada que revisar/i);

  const multi = proyecto({ ...JIRA, git: { ramaBase: 'main', repos: { api: 'x-api', web: 'x-web' } } });
  assert.equal(foto(multi).status, 2);
  assert.equal(foto(multi, 'otro').status, 2);
});

test('revision-foto takes the repo folder in a multi-repo project', () => {
  const raiz = proyecto({ ...JIRA, git: { ramaBase: 'main', repos: { api: 'x-api', web: 'x-web' } } });
  const api = path.join(raiz, 'api');
  fs.mkdirSync(api);
  repo(api, 'main');
  git(api, 'checkout', '-q', '-b', 'feature/ABC-3-z');
  fs.writeFileSync(path.join(api, 'x.js'), 'x\n');
  const r = foto(raiz, 'api');
  assert.equal(r.status, 0, r.stderr);
  const f = fotoJson(r);
  assert.equal(f.carpeta, 'api');
  assert.ok(f.dir.startsWith(path.join(raiz, '.claude', 'estado', 'revision')), f.dir);
  assert.equal(leer(f.dir, 'cambio', 'x.js'), 'x\n');
});

test('revision-foto sweeps snapshots and refs older than 30 days', () => {
  const raiz = proyectoConCambios();
  const vieja = fotoJson(foto(raiz));
  const hace40dias = new Date(Date.now() - 40 * 24 * 3600 * 1000);
  fs.utimesSync(vieja.dir, hace40dias, hace40dias);
  const fecha = `${Math.floor(hace40dias.getTime() / 1000)} +0000`;
  const viejo = execFileSync('git', ['commit-tree', vieja.arbol, '-m', 'old'], {
    cwd: raiz,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_COMMITTER_DATE: fecha },
  }).trim();
  git(raiz, 'update-ref', `refs/duck/revision/${viejo}`, viejo);
  fs.writeFileSync(path.join(raiz, 'a.js'), 'otra vez\n');
  const nueva = fotoJson(foto(raiz));
  assert.equal(fs.existsSync(vieja.dir), false);
  assert.ok(fs.existsSync(nueva.dir));
  assert.equal(git(raiz, 'for-each-ref', `refs/duck/revision/${viejo}`), '');
  assert.notEqual(git(raiz, 'for-each-ref', `refs/duck/revision/${nueva.candidato}`), '');
});


test('revision-foto leaves untracked secret files out of the snapshot and says so', () => {
  const raiz = proyectoConCambios();
  fs.writeFileSync(path.join(raiz, '.env'), 'TOKEN=secreto\n');
  fs.mkdirSync(path.join(raiz, 'conf'));
  fs.writeFileSync(path.join(raiz, 'conf', 'server.pem'), 'llave\n');
  const r = foto(raiz);
  assert.equal(r.status, 0, r.stderr);
  const f = fotoJson(r);
  assert.ok(!f.archivos.some((a) => a.ruta === '.env' || a.ruta === 'conf/server.pem'), JSON.stringify(f.archivos));
  assert.equal(git(raiz, 'ls-tree', '-r', '--name-only', f.candidato).split('\n').includes('.env'), false);
  assert.match(r.stdout, /\.env/);
  assert.match(r.stdout, /conf\/server\.pem/);
});

test('revision-foto lists a submodule pointer change without trying to copy it', () => {
  const raiz = proyectoConCambios();
  const lib = path.join(raiz, 'vendor', 'lib');
  fs.mkdirSync(lib, { recursive: true });
  repo(lib, 'main');
  git(raiz, 'add', 'vendor/lib'); // an embedded repo is staged as a gitlink
  const r = foto(raiz);
  assert.equal(r.status, 0, r.stderr);
  const f = fotoJson(r);
  assert.ok(f.archivos.some((a) => a.ruta === 'vendor/lib'), JSON.stringify(f.archivos));
  assert.equal(fs.existsSync(path.join(f.dir, 'cambio', 'vendor', 'lib')), false);
});
