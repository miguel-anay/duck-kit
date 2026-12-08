// Run: node --test plugins/duck/tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JIRA, proyecto, correr, contexto, git, repo, bash, negado } = require('./helpers');

const PRUEBAS = { defecto: ['adversarial', 'fuzz'] };

// A repo on `rama`, branched from main, whose only change is `archivo`.
function ramaCon(dir, rama, archivo, contenido = 'x\n') {
  fs.mkdirSync(dir, { recursive: true });
  repo(dir, 'main');
  git(dir, 'checkout', '-q', '-b', rama);
  fs.mkdirSync(path.dirname(path.join(dir, archivo)), { recursive: true });
  fs.writeFileSync(path.join(dir, archivo), contenido);
  git(dir, 'add', archivo);
  git(dir, 'commit', '-q', '-m', 'cambio');
}

const lanzar = (agente, respuesta = 'done') => ({
  session_id: 's1',
  tool_name: 'Agent',
  tool_input: { subagent_type: agente, prompt: 'p' },
  tool_response: { content: [{ type: 'text', text: respuesta }] },
});
const dirPruebas = (raiz, rama) => path.join(raiz, '.claude', 'estado', 'pruebas', encodeURIComponent(rama));
// Test types recorded for a branch, sorted.
function anotado(raiz, rama) {
  try {
    return fs.readdirSync(dirPruebas(raiz, rama)).map((f) => f.replace(/\.json$/, '')).sort();
  } catch {
    return [];
  }
}

// --- pruebas-anota ---

test('pruebas-anota records which test agents ran for the current work branch', () => {
  const raiz = proyecto({ ...JIRA, pruebas: PRUEBAS });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  correr('pruebas-anota.js', raiz, lanzar('duck:fuzz'));
  assert.deepEqual(anotado(raiz, 'feature/ABC-1-x'), ['adversarial', 'fuzz']);
});

test('pruebas-anota keeps one file per branch and type, so agents finishing together cannot lose a record', () => {
  const raiz = proyecto({ ...JIRA, pruebas: { defecto: ['adversarial', 'propiedades', 'fuzz'] } });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  const { spawn } = require('child_process');
  const { SCRIPTS } = require('./helpers');
  const hijos = ['duck:adversario', 'duck:propiedades', 'duck:fuzz', 'duck:adversario'].map(
    (agente) =>
      new Promise((listo) => {
        const hijo = spawn('node', [path.join(SCRIPTS, 'pruebas-anota.js')], { cwd: raiz, env: { ...process.env, CLAUDE_PROJECT_DIR: raiz } });
        hijo.on('close', listo);
        hijo.stdin.end(JSON.stringify(lanzar(agente)));
      })
  );
  return Promise.all(hijos).then(() => assert.deepEqual(anotado(raiz, 'feature/ABC-1-x'), ['adversarial', 'fuzz', 'propiedades']));
});

test('pruebas-anota does not record an agent that returned blocked, nor a same-named agent that is not duck\'s', () => {
  const raiz = proyecto({ ...JIRA, pruebas: PRUEBAS });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  correr('pruebas-anota.js', raiz, lanzar('duck:fuzz', 'No hay arnes de fuzzing en el repo.\n\n`blocked`'));
  correr('pruebas-anota.js', raiz, lanzar('fuzz'));
  correr('pruebas-anota.js', raiz, lanzar('otro:adversario'));
  assert.deepEqual(anotado(raiz, 'feature/ABC-1-x'), []);
  correr('pruebas-anota.js', raiz, lanzar('duck:fuzz', 'Corri 60 s por objetivo, sin caidas. `done`'));
  assert.deepEqual(anotado(raiz, 'feature/ABC-1-x'), ['fuzz']);
});

test('pruebas-anota records for the work branch of every repo and drops records older than 30 days', () => {
  const raiz = proyecto({ ...JIRA, git: { ramaBase: 'main', repos: { api: 'x-api', web: 'x-web' } }, pruebas: PRUEBAS });
  ramaCon(path.join(raiz, 'api'), 'feature/ABC-1-x', 'a.js');
  ramaCon(path.join(raiz, 'web'), 'feature/ABC-2-y', 'b.js');
  const vieja = path.join(dirPruebas(raiz, 'feature/ABC-0-vieja'), 'fuzz.json');
  fs.mkdirSync(path.dirname(vieja), { recursive: true });
  fs.writeFileSync(vieja, '{}');
  const hace40dias = new Date(Date.now() - 40 * 24 * 3600 * 1000);
  fs.utimesSync(vieja, hace40dias, hace40dias);

  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  assert.deepEqual(anotado(raiz, 'feature/ABC-1-x'), ['adversarial']);
  assert.deepEqual(anotado(raiz, 'feature/ABC-2-y'), ['adversarial']);
  assert.equal(fs.existsSync(vieja), false);
});

test('pruebas-anota ignores other agents and the base branch', () => {
  const raiz = proyecto({ ...JIRA, pruebas: PRUEBAS });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  correr('pruebas-anota.js', raiz, lanzar('duck:escritor'));
  git(raiz, 'checkout', '-q', 'main');
  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  assert.equal(fs.existsSync(path.join(raiz, '.claude', 'estado', 'pruebas')), false);
});

test('pruebas-anota records a finished run whose report merely uses the word blocked', () => {
  const informes = [
    'The traversal is blocked by the validator; no crash in 60 s. `done`',
    'No blocked requests were found.',
    'Possible states are `blocked` or `partial`; this run covered two of three targets. `partial`',
  ];
  for (const informe of informes) {
    const raiz = proyecto({ ...JIRA, pruebas: PRUEBAS });
    ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
    correr('pruebas-anota.js', raiz, lanzar('duck:fuzz', informe));
    assert.deepEqual(anotado(raiz, 'feature/ABC-1-x'), ['fuzz'], informe);
  }
});

// --- push-con-pruebas ---

test('push-con-pruebas warns, never denies, naming the agents that have not run for the branch', () => {
  const raiz = proyecto({ ...JIRA, pruebas: PRUEBAS });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  for (const c of ['git push -u origin feature/ABC-1-x', 'git push', 'git push origin HEAD']) {
    const r = correr('push-con-pruebas.js', raiz, bash(c, raiz));
    assert.ok(!negado(r), c);
    assert.match(contexto(r), /feature\/ABC-1-x.*duck:adversario, duck:fuzz/, c);
  }

  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  const falta = contexto(correr('push-con-pruebas.js', raiz, bash('git push', raiz)));
  assert.match(falta, /duck:fuzz/);
  assert.doesNotMatch(falta, /duck:adversario,/);

  correr('pruebas-anota.js', raiz, lanzar('duck:fuzz'));
  reciboPara(raiz, 'feature/ABC-1-x');
  assert.equal(correr('push-con-pruebas.js', raiz, bash('git push', raiz)).stdout, '');
});

test('push-con-pruebas is silent for a docs-only branch, the base branch and a project without test types', () => {
  const docs = proyecto({ ...JIRA, pruebas: PRUEBAS });
  ramaCon(docs, 'feature/ABC-2-docs', 'README.md');
  assert.equal(correr('push-con-pruebas.js', docs, bash('git push', docs)).stdout, '');
  assert.equal(correr('push-con-pruebas.js', docs, bash('git push origin main', docs)).stdout, '');

  const sin = proyecto(JIRA);
  ramaCon(sin, 'feature/ABC-3-x', 'a.js');
  assert.equal(correr('push-con-pruebas.js', sin, bash('git push', sin)).stdout, '');
});

test('push-con-pruebas uses the test types of the repo being pushed in a multi-repo project', () => {
  const raiz = proyecto({
    ...JIRA,
    git: { ramaBase: 'main', repos: { api: 'x-api', web: 'x-web' } },
    pruebas: { repos: { api: ['propiedades'], web: [] } },
  });
  ramaCon(path.join(raiz, 'api'), 'feature/ABC-4-x', 'a.js');
  ramaCon(path.join(raiz, 'web'), 'feature/ABC-4-x', 'b.js');
  assert.match(contexto(correr('push-con-pruebas.js', raiz, bash('git -C api push', raiz))), /duck:propiedades/);
  assert.equal(correr('push-con-pruebas.js', raiz, bash('git -C web push', raiz)).stdout, '');
});

test('push-con-pruebas follows a cd in the command to find the repo being pushed', () => {
  const raiz = proyecto({ ...JIRA, git: { ramaBase: 'main', repos: { api: 'x-api' } }, pruebas: { repos: { api: ['fuzz'] } } });
  ramaCon(path.join(raiz, 'api'), 'feature/ABC-4-x', 'a.js');
  assert.match(contexto(correr('push-con-pruebas.js', raiz, bash('cd api && git commit -qm x --allow-empty && git push', raiz))), /feature\/ABC-4-x.*duck:fuzz/);
});

test('push-con-pruebas tells an auto project that a gentle-ai review stands in for duck:adversario', () => {
  const raiz = proyecto({ ...JIRA, odd: { tareas: 'odd/tasks' }, pruebas: { defecto: ['adversarial'] } });
  ramaCon(raiz, 'feature/ABC-5-x', 'a.js');
  assert.match(contexto(correr('push-con-pruebas.js', raiz, bash('git push', raiz))), /gentle-ai/);
  const deDuck = proyecto({ ...JIRA, odd: { tareas: 'odd/tasks' }, pruebas: { defecto: ['adversarial'], revision: 'duck' } });
  ramaCon(deDuck, 'feature/ABC-5-x', 'a.js');
  assert.doesNotMatch(contexto(correr('push-con-pruebas.js', deDuck, bash('git push', deDuck))), /gentle-ai/);
});

test('push-con-pruebas ignores a record older than 30 days', () => {
  const raiz = proyecto({ ...JIRA, pruebas: { defecto: ['fuzz'] } });
  ramaCon(raiz, 'feature/ABC-6-x', 'a.js');
  correr('pruebas-anota.js', raiz, lanzar('duck:fuzz'));
  assert.equal(correr('push-con-pruebas.js', raiz, bash('git push', raiz)).stdout, '');
  const hace40dias = new Date(Date.now() - 40 * 24 * 3600 * 1000);
  fs.utimesSync(path.join(dirPruebas(raiz, 'feature/ABC-6-x'), 'fuzz.json'), hace40dias, hace40dias);
  assert.match(contexto(correr('push-con-pruebas.js', raiz, bash('git push', raiz))), /duck:fuzz/);
});

test('push-con-pruebas counts requirements.txt and an svg as code, and a branch it cannot compare as code', () => {
  for (const archivo of ['requirements.txt', 'icono.svg']) {
    const raiz = proyecto({ ...JIRA, pruebas: PRUEBAS });
    ramaCon(raiz, 'feature/ABC-7-x', archivo);
    assert.match(contexto(correr('push-con-pruebas.js', raiz, bash('git push', raiz))), /duck:adversario/, archivo);
  }
  const sinBase = proyecto({ ...JIRA, git: { ramaBase: 'develop' }, pruebas: PRUEBAS });
  ramaCon(sinBase, 'feature/ABC-8-x', 'README.md');
  assert.match(contexto(correr('push-con-pruebas.js', sinBase, bash('git push', sinBase))), /duck:adversario/);
});

test('push-con-pruebas checks the branch named in the push, not the one checked out', () => {
  const raiz = proyecto({ ...JIRA, pruebas: PRUEBAS });
  ramaCon(raiz, 'feature/ABC-9-x', 'a.js');
  git(raiz, 'checkout', '-q', 'main');
  assert.match(contexto(correr('push-con-pruebas.js', raiz, bash('git push origin feature/ABC-9-x', raiz))), /feature\/ABC-9-x/);
});

// --- push-con-pruebas and the review receipt ---

// Writes the receipt revision-recibo.js would leave for `rama` in the single-repo project.
function reciboPara(raiz, rama, datos = {}) {
  const dir = path.join(raiz, '.claude', 'estado', 'revision', encodeURIComponent(rama), '%2E');
  fs.mkdirSync(dir, { recursive: true });
  const revisado = git(raiz, 'rev-parse', rama).trim();
  fs.writeFileSync(path.join(dir, 'recibo.json'), JSON.stringify({ carpeta: '.', rama, revisado, estado: 'aprobado', abiertos: [], hallazgos: [], ...datos }));
}
const SOLO_ADV = { defecto: ['adversarial'] };

test('push-con-pruebas warns when duck:adversario ran but the review has no receipt', () => {
  const raiz = proyecto({ ...JIRA, pruebas: SOLO_ADV });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  const r = correr('push-con-pruebas.js', raiz, bash('git push', raiz));
  assert.ok(!negado(r));
  assert.match(contexto(r), /sin recibo/i);
  assert.match(contexto(r), /revision-recibo\.js/);
});

test('push-con-pruebas is silent with an approved receipt for the exact tree being pushed', () => {
  const raiz = proyecto({ ...JIRA, pruebas: SOLO_ADV });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  reciboPara(raiz, 'feature/ABC-1-x');
  assert.equal(correr('push-con-pruebas.js', raiz, bash('git push', raiz)).stdout, '');
});

test('push-con-pruebas warns about an open review, naming its open findings', () => {
  const raiz = proyecto({ ...JIRA, pruebas: SOLO_ADV });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  reciboPara(raiz, 'feature/ABC-1-x', {
    estado: 'abierto',
    abiertos: ['H1', 'H3'],
    correcciones: ['c'],
    hallazgos: [
      { id: 'H1', veredicto: 'aceptado', resultado: 'sigue', motivo: 'm' },
      { id: 'H2', veredicto: 'aceptado', resultado: 'corregido', motivo: 'm' },
      { id: 'H3', veredicto: 'no-concluyente', motivo: 'm' },
    ],
  });
  const r = correr('push-con-pruebas.js', raiz, bash('git push', raiz));
  assert.ok(!negado(r));
  assert.match(contexto(r), /abierta.*H1, H3/);
  assert.doesNotMatch(contexto(r), /H2/);
});

test('push-con-pruebas warns when the branch changed after the review', () => {
  const raiz = proyecto({ ...JIRA, pruebas: SOLO_ADV });
  ramaCon(raiz, 'feature/ABC-1-x', 'a.js');
  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  reciboPara(raiz, 'feature/ABC-1-x');
  fs.writeFileSync(path.join(raiz, 'b.js'), 'y\n');
  git(raiz, 'add', 'b.js');
  git(raiz, 'commit', '-q', '-m', 'despues');
  const r = correr('push-con-pruebas.js', raiz, bash('git push', raiz));
  assert.ok(!negado(r));
  assert.match(contexto(r), /cambió después de la revisión: b\.js/);
});

// --- pruebas.cuando: 'riesgo' ---

const RIESGO = { cuando: 'riesgo', defecto: ['adversarial', 'fuzz'] };
const avisoDe = (pruebas, archivo, contenido) => {
  const raiz = proyecto({ ...JIRA, pruebas });
  ramaCon(raiz, 'feature/ABC-1-x', archivo, contenido);
  return correr('push-con-pruebas.js', raiz, bash('git push', raiz));
};

test('with cuando riesgo, push-con-pruebas is silent for a change that touches nothing risky', () => {
  assert.equal(avisoDe(RIESGO, 'src/ui/saludo.js', "export const saludo = 'hola';\n").stdout, '');
  assert.match(contexto(avisoDe({ ...RIESGO, cuando: 'siempre' }, 'src/ui/saludo.js', "export const saludo = 'hola';\n")), /duck:adversario/);
});

test('with cuando riesgo, push-con-pruebas warns and says why: a risky path, risky code, or a project path', () => {
  const porRuta = contexto(avisoDe(RIESGO, 'src/validators/monto.js', 'export const ok = true;\n'));
  assert.match(porRuta, /duck:adversario, duck:fuzz/);
  assert.match(porRuta, /Motivo: .*src\/validators\/monto\.js/);

  const porCodigo = contexto(avisoDe(RIESGO, 'src/util/carga.js', 'export const leer = (t) => JSON.parse(t);\n'));
  assert.match(porCodigo, /Motivo: .*src\/util\/carga\.js.*JSON\.parse/);

  const delProyecto = contexto(avisoDe({ ...RIESGO, riesgo: ['src/mesas'] }, 'src/mesas/abrir.js', 'export const abrir = 1;\n'));
  assert.match(delProyecto, /Motivo: .*src\/mesas\/abrir\.js.*pruebas\.riesgo/);
});

test('with cuando riesgo, a branch that cannot be compared with the base still warns', () => {
  const raiz = proyecto({ ...JIRA, git: { ramaBase: 'develop' }, pruebas: RIESGO });
  ramaCon(raiz, 'feature/ABC-1-x', 'src/ui/saludo.js');
  assert.match(contexto(correr('push-con-pruebas.js', raiz, bash('git push', raiz))), /Motivo: no se pudo comparar/);
});

// --- pruebas.e2e: a screen change without its screen test ---

const E2E = { e2e: { '.': { comando: 'npx playwright test', tests: 'e2e', pantalla: ['resources/views', '.vue'] } } };

// A repo on `rama` whose change is every file in `archivos`.
function ramaConVarios(dir, rama, archivos) {
  ramaCon(dir, rama, archivos[0]);
  for (const archivo of archivos.slice(1)) {
    fs.mkdirSync(path.dirname(path.join(dir, archivo)), { recursive: true });
    fs.writeFileSync(path.join(dir, archivo), 'x\n');
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'mas');
}
const pushDe = (pruebas, archivos) => {
  const raiz = proyecto({ ...JIRA, pruebas });
  ramaConVarios(raiz, 'feature/ABC-1-x', archivos);
  return correr('push-con-pruebas.js', raiz, bash('git push', raiz));
};

test('push-con-pruebas warns, never denies, when a branch touches screen files and adds or changes no screen test', () => {
  for (const archivo of ['src/Pantalla.vue', 'resources/views/mesas/index.blade.php']) {
    const r = pushDe(E2E, [archivo]);
    assert.ok(!negado(r), archivo);
    assert.match(contexto(r), new RegExp(`toca pantalla \\(${archivo.replace(/[.\/]/g, '\\$&')}\\).*ningún test en e2e`), archivo);
    assert.match(contexto(r), /npx playwright test/);
  }
});

test('push-con-pruebas says nothing about the screen test when it is there, when no screen changed, or with no e2e configured', () => {
  assert.equal(pushDe(E2E, ['src/Pantalla.vue', 'e2e/pantalla.spec.ts']).stdout, '');
  assert.equal(pushDe(E2E, ['app/Servicio.php']).stdout, '');
  assert.equal(pushDe({}, ['src/Pantalla.vue']).stdout, '');
  // Without `pantalla` patterns duck cannot tell a screen file: the step still applies, the warning does not.
  assert.equal(pushDe({ e2e: { '.': { comando: 'npx playwright test', tests: 'e2e' } } }, ['src/Pantalla.vue']).stdout, '');
});

test('push-con-pruebas gives the screen-test warning next to the missing test agents', () => {
  const texto = contexto(pushDe({ ...E2E, defecto: ['fuzz'] }, ['src/Pantalla.vue']));
  assert.match(texto, /duck:fuzz/);
  assert.match(texto, /toca pantalla/);
});

// The real chain: snapshot, receipt, commit, push.
function cadenaReal() {
  const raiz = proyecto({ ...JIRA, pruebas: { defecto: ['adversarial'] } });
  fs.writeFileSync(path.join(raiz, '.gitignore'), '.claude/\n');
  repo(raiz, 'main', []);
  git(raiz, 'add', '.gitignore');
  git(raiz, 'commit', '-q', '-m', 'inicio');
  git(raiz, 'checkout', '-q', '-b', 'feature/ABC-1-x');
  fs.writeFileSync(path.join(raiz, 'a.js'), 'x\n');
  fs.writeFileSync(path.join(raiz, 'borrador.txt'), 'notas sueltas\n'); // reviewed, never committed
  const f = correr('revision-foto.js', raiz, null);
  assert.equal(f.status, 0, f.stderr);
  const candidato = JSON.parse(fs.readFileSync(path.join(f.stdout.match(/^Foto: (.+)$/m)[1], 'foto.json'), 'utf8')).candidato;
  const archivo = path.join(raiz, '.claude', 'resultado.json');
  fs.writeFileSync(archivo, JSON.stringify({ candidato, hallazgos: [] }));
  const r = correr('revision-recibo.js', raiz, null, { args: [archivo] });
  assert.equal(r.status, 0, r.stderr);
  correr('pruebas-anota.js', raiz, lanzar('duck:adversario'));
  git(raiz, 'add', 'a.js');
  git(raiz, 'commit', '-q', '-m', 'cambio');
  return raiz;
}

test('push-con-pruebas accepts a reviewed change committed without the scratch files that were in the snapshot', () => {
  const raiz = cadenaReal();
  assert.equal(correr('push-con-pruebas.js', raiz, bash('git push', raiz)).stdout, '');
});

test('push-con-pruebas names the file that changed after the review in the real chain', () => {
  const raiz = cadenaReal();
  fs.writeFileSync(path.join(raiz, 'a.js'), 'otra cosa\n');
  git(raiz, 'commit', '-qam', 'despues');
  const r = correr('push-con-pruebas.js', raiz, bash('git push', raiz));
  assert.ok(!negado(r));
  assert.match(contexto(r), /cambió después de la revisión.*a\.js/s);
});
