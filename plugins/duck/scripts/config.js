// Cargador unico de la configuracion de duck, y los pocos helpers que comparten
// los hooks. Cada script del plugin pasa por aca.
//
// La configuracion vive en el PROYECTO, no en el plugin: <proyecto>/.claude/duck.json
// (ver README.md, «Referencia de duck.json»). El plugin es el mismo para todos;
// lo que cambia entre proyectos —clave de Jira, ramas, repositorios— esta en ese archivo.
//
// REGLA CENTRAL: sin duck.json, duck no existe. Todo hook sale con 0 y sin escribir
// nada, para no estorbar a un proyecto que no adopto el flujo. Por eso ningun hook
// arranca por su cuenta: todos entran por hook(), que ya resuelve eso.
//
// Donde se busca el proyecto:
//   1. CLAUDE_PROJECT_DIR, si Claude Code lo puso (los hooks lo reciben siempre).
//      Si esta y no hay duck.json ahi, el proyecto no adopto duck: no se sigue buscando.
//   2. Sin esa variable (un comando lanzado desde Bash, el status line), se sube desde
//      el cwd hasta encontrar .claude/duck.json.

const fs = require('fs');
const path = require('path');

const RELATIVA = path.join('.claude', 'duck.json');

// Lo que vale cuando el archivo existe pero no dice nada. Genericos a proposito: la clave
// de Jira, la organizacion de GitHub y los repositorios no tienen un valor «razonable».
const DEFECTOS = {
  // De donde salen los tickets: 'jira' (MCP de Atlassian y acli) o 'github' (Issues + Projects v2).
  tickets: { proveedor: 'jira' },
  // Solo con proveedor 'github', que sigue la convencion de GitHub y no la de Jira: la clave es
  // #N (u owner/repo#N si el issue vive en otro repo) y la rama es <prefijo>/N-slug.
  // proyecto: el Project v2 cuyo campo campoEstado guarda el estado. estados: que opcion de ese
  // campo es cada momento del flujo (los de gestion-github.md por defecto). backlog: la otra
  // opcion «sin empezar» (el panel la pinta como pendiente); mismo defecto que mod/nombres.ts.
  github: {
    proyecto: { owner: null, numero: null },
    campoEstado: 'Status',
    historiaSigueSubtareas: true, // el recordatorio de mover la HU con sus sub-issues
    estados: {
      backlog: 'Backlog',
      pendiente: 'Ready',
      enProceso: 'In Progress',
      enRevision: 'In Review',
      pruebas: 'Testing', // la HU con todos sus sub-issues cerrados, como la historia en Pruebas de Jira
      finalizado: 'Done',
      bloqueado: 'Blocked',
    },
  },
  jira: {
    proyecto: null, // null = cualquier clave tipo ABC-123
    transiciones: { enProceso: [], finalizado: [], pendiente: [] }, // ids; solo sirven para reconocer
    nombresTransicion: { enProceso: ['empezar', 'en proceso'], finalizado: ['finalizar'], pendiente: ['backlog'] },
    estados: {
      enProceso: 'En Proceso',
      finalizado: 'Finalizado',
      pendiente: 'Pendiente',
      historiaDesarrollo: 'Diseño/Desarrollo',
      historiaPruebas: 'Pruebas',
      historiaOtros: ['Go Live'],
      historiaCerrada: 'Historia Cerrada',
    },
    historiaSigueSubtareas: true, // el recordatorio de mover la historia con sus sub-tareas
    prefijoAnalisis: '[ANALISIS]',
    prefijoBloqueo: '[BLOQ]',
  },
  git: {
    ramaBase: 'develop', // con proveedor github, main (ver cargar)
    prefijos: ['feature', 'bugfix', 'hotfix', 'spec'],
    prefijosLegados: [], // se reconocen al comparar nombres de rama, pero no se piden
    orgGithub: null,
    repos: {}, // carpeta -> nombre del repo en GitHub; vacio = el proyecto es un solo repo
    ignorarEnStatus: [], // rutas que no cuentan como «sucio» en el panel de spike
  },
  acli: 'acli',
  // Archivo con lo propio del proyecto que leen agentes y comandos (tipos de ticket, plan, reglas
  // de repositorio), relativo a la raiz. Solo lo leen los prompts; los hooks no lo usan.
  convenciones: null,
  // Convivencia con ODD de gentle-ai (METODO.md §7). tareas: carpeta del documento de feature de
  // ODD, relativa a la raiz y fuera de todo repo (null = ODD corre tal cual). diseno: el plan
  // versionado de la historia, que ODD no reemplaza ({historia} = la clave). versionado: true cuando
  // tareas ES el plan versionado (un solo documento, nombre propio, se archiva) en vez de bitacora local.
  odd: { tareas: null, diseno: null, versionado: false },
  // Carpeta de docs, relativa a la raiz (docs, o ../<repo>.docs). La elige /duck:iniciar y la lee
  // estructura-docs; null = la skill usa la docs/ o doc/ que exista, o crea docs/.
  docs: null,
  // Carpeta de los ADR, relativa a la raiz (docs/adr). Con valor, guard-adr.js no deja editar un ADR
  // aceptado en la rama base salvo su linea Status. null = sin guardia.
  adr: null,
  // Que tipos de prueba corre cada repositorio antes del merge (METODO.md §9): 'adversarial',
  // 'propiedades', 'fuzz'. defecto vale para el proyecto de un solo repo y para toda carpeta que
  // repos no nombre; repos: carpeta -> lista, y una lista vacia apaga las pruebas de ese repo.
  // Vacio = ninguna: los agentes de pruebas no se usan hasta que el proyecto los pide.
  // revision: quien hace la lectura a ciegas del cambio cuando el proyecto usa tambien gentle-ai
  // (METODO.md §7). 'duck' = duck:adversario; 'gentle-ai' = su revision nativa o Judgment Day, y
  // el tipo adversarial no corre en ningun repo; 'auto' = duck:adversario cede si gentle-ai revisa.
  // cuando: 'siempre' = todo cambio de codigo corre los agentes de su repo; 'riesgo' = solo el que
  // toca validaciones, calculos, permisos o entradas de afuera. riesgo: fragmentos de ruta propios
  // del proyecto que cuentan como riesgo ademas de los que duck reconoce solo (METODO.md §9).
  // e2e: el test de pantalla de cada repo (METODO.md §10), carpeta -> { comando, tests, pantalla };
  // '.' si el proyecto es un solo repo. comando: como se corre (duck no impone la herramienta).
  // tests: donde viven esos tests. pantalla: fragmentos de ruta que cuentan como pantalla. Sin
  // comando, ese repo no tiene el paso.
  pruebas: { defecto: [], repos: {}, revision: 'auto', cuando: 'siempre', riesgo: [], e2e: {} },
};

// Los tipos que duck conoce, en el orden en que corren, y el agente de cada uno.
const AGENTES_PRUEBA = { adversarial: 'duck:adversario', propiedades: 'duck:propiedades', fuzz: 'duck:fuzz' };

function existe(ruta) {
  try {
    return fs.statSync(ruta).isFile();
  } catch {
    return false;
  }
}

// Carpeta del proyecto que adopto duck, o null.
function buscarProyecto() {
  const env = process.env.CLAUDE_PROJECT_DIR;
  if (env) return existe(path.join(env, RELATIVA)) ? path.resolve(env) : null;

  let dir = path.resolve(process.cwd());
  for (let saltos = 0; saltos < 12; saltos++) {
    if (existe(path.join(dir, RELATIVA))) return dir;
    const padre = path.dirname(dir);
    if (padre === dir) return null;
    dir = padre;
  }
  return null;
}

// Mezcla en profundidad los objetos; los arreglos y los escalares del usuario reemplazan.
function mezclar(base, extra) {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return base;
  const salida = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    const b = base[k];
    salida[k] = b && typeof b === 'object' && !Array.isArray(b) ? mezclar(b, v) : v;
  }
  return salida;
}

function escapar(texto) {
  return String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Un nombre de estado como patron: «En Proceso» tambien reconoce «EnProceso».
function patronNombre(nombre) {
  return new RegExp(escapar(nombre).replace(/\s+/g, '\\s*'), 'i');
}

// Tipos de prueba de un repositorio (su carpeta, o '.' si el proyecto es un solo repo). Lo que
// duck.json diga de mas o repetido se descarta, y una entrada que no es lista cae en defecto.
function pruebasDe(cfg, carpeta) {
  const { defecto, repos } = cfg.pruebas || {};
  const propia = repos && repos[carpeta];
  const lista = Array.isArray(propia) ? propia : Array.isArray(defecto) ? defecto : [];
  const sinAdversarial = revisionDe(cfg) === 'gentle-ai';
  return Object.keys(AGENTES_PRUEBA).filter((tipo) => lista.includes(tipo) && !(sinAdversarial && tipo === 'adversarial'));
}

// Cuando corren los agentes de pruebas: 'riesgo' solo si el proyecto lo pide; todo lo demas es
// 'siempre', que es lo que duck hacia antes de que existiera el campo.
function cuandoDe(cfg) {
  const valor = cfg.pruebas && cfg.pruebas.cuando;
  return typeof valor === 'string' && valor.trim().toLowerCase() === 'riesgo' ? 'riesgo' : 'siempre';
}

// El test de pantalla de un repositorio: { comando, tests, pantalla }, o null si no tiene el paso
// (sin entrada, o sin comando). Lo que duck.json traiga de mas o mal formado se descarta.
function e2eDe(cfg, carpeta) {
  const propio = cfg.pruebas && cfg.pruebas.e2e && cfg.pruebas.e2e[carpeta];
  const texto = (valor) => (typeof valor === 'string' && valor.trim() ? valor.trim() : null);
  if (!propio || typeof propio !== 'object' || Array.isArray(propio) || !texto(propio.comando)) return null;
  return {
    comando: texto(propio.comando),
    tests: texto(propio.tests),
    pantalla: (Array.isArray(propio.pantalla) ? propio.pantalla : []).map(texto).filter(Boolean),
  };
}

// Quien hace la revision a ciegas: 'duck', 'gentle-ai' o 'auto'. Lo que no sea uno de los dos
// primeros es 'auto', que es lo que duck hacia antes de que existiera el campo.
function revisionDe(cfg) {
  const valor = cfg.pruebas && cfg.pruebas.revision;
  const elegido = typeof valor === 'string' ? valor.trim().toLowerCase() : '';
  return elegido === 'duck' || elegido === 'gentle-ai' ? elegido : 'auto';
}

// Devuelve la configuracion normalizada, o null si no hay duck.json legible.
function cargar() {
  const raiz = buscarProyecto();
  if (!raiz) return null;

  let crudo;
  try {
    crudo = JSON.parse(fs.readFileSync(path.join(raiz, RELATIVA), 'utf8').replace(/^﻿/, ''));
  } catch {
    return null; // un duck.json roto se trata como «no hay»: nunca se bloquea por esto
  }

  const cfg = mezclar(DEFECTOS, crudo);
  const proveedor = String(cfg.tickets.proveedor).toLowerCase() === 'github' ? 'github' : 'jira';
  const proyecto = cfg.jira.proyecto ? String(cfg.jira.proyecto) : null;
  const fuente = proyecto ? `${escapar(proyecto)}-\\d+` : '[A-Z][A-Z0-9]+-\\d+';
  const carpetas = Object.keys(cfg.git.repos);

  return {
    ...cfg,
    raiz,
    tickets: { ...cfg.tickets, proveedor },
    jira: {
      ...cfg.jira,
      proyecto,
      claveFuente: fuente, // para armar otras expresiones regulares
      reClave: new RegExp(fuente), // busca una clave dentro de un texto
      reClaveExacta: new RegExp(`^${fuente}$`),
    },
    git: {
      ...cfg.git,
      // GitHub va trunk-based sobre main; develop queda como defecto de Jira.
      ramaBase: crudo.git?.ramaBase ?? (proveedor === 'github' ? 'main' : cfg.git.ramaBase),
      carpetas: carpetas.length ? carpetas : ['.'],
      prefijosSlug: [...cfg.git.prefijos, ...cfg.git.prefijosLegados],
    },
    dirEstado: path.join(raiz, '.claude', 'estado', 'sesiones'),
  };
}

// Corre fn(evento, cfg, entradaCruda) con el JSON que Claude Code manda por stdin, y sale con 0.
// Sin duck.json no llama a fn: sale con 0 sin escribir nada. Una excepcion en fn no rompe el
// comando que observa —los guardias fallan abiertos—, pero se avisa a la persona: un guardia que
// deja pasar sin revisar no puede pasar en silencio.
function hook(fn) {
  let entrada = '';
  process.stdin.on('data', (c) => (entrada += c));
  process.stdin.on('end', () => {
    const cfg = cargar();
    if (!cfg) process.exit(0);
    let evento = {};
    try {
      evento = JSON.parse(entrada || '{}');
    } catch {
      /* JSON ilegible: no es tarea del hook opinar; evento queda vacio */
    }
    refrescarSesion(cfg, evento?.session_id);
    try {
      fn(evento, cfg, entrada);
    } catch (e) {
      const script = path.basename(process.argv[1] || 'hook');
      process.stdout.write(JSON.stringify({ systemMessage: `duck: ${script} falló (${e?.message ?? e}) y dejó pasar sin revisar.` }));
    }
    process.exit(0);
  });
}

// Un comando compuesto es varios comandos: cada uno se revisa por separado.
function partirEnTramos(comando) {
  return String(comando)
    .split(/&&|\|\||[;|\n]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

// Los tramos de un comando con la carpeta en que corre cada uno: un `cd <dir>` vale para los que le
// siguen. Sin esto un hook mira el cwd de la sesion, que con `cd repo && git push` no es el repo.
//
// Solo se sigue un cd que se puede resolver leyendo el texto: una ruta literal que existe. Con
// `cd -`, `~`, una variable, una sustitucion o una carpeta que no esta, se conserva la carpeta
// anterior: adivinar una que no existe dejaria el push sin revisar.
function tramosConCwd(comando, cwd) {
  let actual = cwd;
  return partirEnTramos(comando).map((tramo) => {
    const cd = tramo.match(/^cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*$/);
    const destino = cd && (cd[1] ?? cd[2] ?? cd[3]);
    if (destino && destino !== '-' && !/^~|[$`]/.test(destino)) {
      const carpeta = path.resolve(actual, destino);
      if (esCarpeta(carpeta)) actual = carpeta;
    }
    return { tramo, cwd: actual };
  });
}

function esCarpeta(ruta) {
  try {
    return fs.statSync(ruta).isDirectory();
  } catch {
    return false;
  }
}

// Estado en que aterrizo una transicion de Jira, con los NOMBRES de la configuracion
// (cfg.jira.estados), o null si no se puede saber.
//
// El estado real viene en la respuesta de la herramienta («Returns the status the issue
// actually landed in»); solo si no se puede leer se cae al mapeo de ids y nombres de
// transicion, que puede diferir entre tipos de issue.
//
// soloSubtareas: lo usa el recordatorio de la historia. Las transiciones de la historia
// (Diseño/Desarrollo, Pruebas...) no deben leerse como estados de sub-tarea, que es lo
// que evita que ese hook se responda a si mismo; y Pendiente no le interesa.
function deducirEstado(evento, cfg, { soloSubtareas = false } = {}) {
  const e = cfg.jira.estados;
  const respuesta = JSON.stringify(evento?.tool_response ?? '');

  if (soloSubtareas) {
    const deHistoria = [e.historiaDesarrollo, e.historiaPruebas, ...e.historiaOtros, e.historiaCerrada].filter(Boolean);
    if (deHistoria.some((n) => patronNombre(n).test(respuesta))) return null;
  }
  if (patronNombre(e.finalizado).test(respuesta)) return e.finalizado;
  if (patronNombre(e.enProceso).test(respuesta)) return e.enProceso;
  if (patronNombre(e.pendiente).test(respuesta)) return soloSubtareas ? null : e.pendiente;

  const id = String(evento?.tool_input?.transitionId ?? '');
  const nombre = String(evento?.tool_input?.transitionName ?? '').toLowerCase();
  const t = cfg.jira.transiciones;
  const n = cfg.jira.nombresTransicion;
  const porNombre = (lista) => lista.some((x) => nombre.includes(String(x).toLowerCase()));
  if (t.finalizado.map(String).includes(id) || porNombre(n.finalizado)) return e.finalizado;
  if (t.enProceso.map(String).includes(id) || porNombre(n.enProceso)) return e.enProceso;
  if (!soloSubtareas && (t.pendiente.map(String).includes(id) || porNombre(n.pendiente))) return e.pendiente;
  return null;
}

// Clave del ticket de una rama, o null. Jira: la clave donde aparezca (feature/ABC-12-slug).
// GitHub: el numero que sigue a un prefijo conocido (feat/12-slug -> #12); exigir el prefijo
// evita leer release/2026-10 como el issue #2026. Con carpeta, la clave es la canonica
// owner/repo#N del repo de esa carpeta; si no se sabe el repo queda #N.
function claveDeRama(rama, cfg, carpeta) {
  if (!rama) return null;
  if (cfg.tickets.proveedor !== 'github') return String(rama).match(cfg.jira.reClave)?.[0] ?? null;
  const prefijos = cfg.git.prefijosSlug.map(escapar).join('|');
  const m = String(rama).match(new RegExp(`^(?:${prefijos})/(\\d+)(?:-|$)`));
  return m ? `${(carpeta && repoDe(carpeta)) || ''}#${m[1]}` : null;
}

// Claves de ticket en un texto (commit, comando, respuesta), sin repetir y en orden.
// GitHub: #N y owner/repo#N; no cuenta &#123; (entidad HTML) ni x#5 (pegado a una palabra).
// Con carpeta, el #N suelto se completa con el repo de esa carpeta, como en claveDeRama.
function clavesEnTexto(texto, cfg, carpeta) {
  const github = cfg.tickets.proveedor === 'github';
  const patron = github ? /(?<![\w&#/.-])(?:[\w.-]+\/[\w.-]+)?#\d+\b/g : new RegExp(cfg.jira.claveFuente, 'g');
  // GitHub no distingue mayusculas en owner/repo: la clave canonica va en minusculas.
  const claves = (String(texto ?? '').match(patron) || []).map((c) => (github ? c.toLowerCase() : c));
  const repo = github && carpeta && claves.some((c) => c.startsWith('#')) ? repoDe(carpeta) : null;
  return [...new Set(claves.map((c) => (repo && c.startsWith('#') ? repo + c : c)))];
}

// Si un mensaje de commit referencia el issue N como lo hace GitHub: una palabra de cierre
// (close, fix, resolve en todas sus formas) o Refs antes de #N u owner/repo#N, o (#N). Sin
// distinguir mayusculas. Mencionar #N al pasar no cuenta. Lo comparten inventario y rama-reusada.
function referenciaIssue(mensaje, n) {
  const ref = `(?:[\\w.-]+/[\\w.-]+)?#${n}(?!\\d)`;
  return new RegExp(`\\b(?:refs|close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+${ref}|\\(${ref}\\)`, 'i').test(mensaje);
}

// Nombres de los estados de sub-tarea (enProceso, finalizado, pendiente) del proveedor activo:
// lo que se anota en el estado de sesion y lo que pintan sticker y titulo.
function estadosDe(cfg) {
  return cfg.tickets.proveedor === 'github' ? cfg.github.estados : cfg.jira.estados;
}

// Ruta del adaptador de GitHub para las instrucciones que se le inyectan al agente.
const TICKET_JS = path.join(__dirname, 'ticket.js').replace(/\\/g, '/');

// [ejecutable, argumentos] para correr gh con execFileSync. DUCK_GH lo reemplaza (los tests ponen un
// gh falso); si es un .js se corre con node, porque Windows no ejecuta un script por su shebang.
function comandoGh(args) {
  const gh = process.env.DUCK_GH || 'gh';
  return /\.js$/i.test(gh) ? [process.execPath, [gh, ...args]] : [gh, args];
}

// Movidas de GitHub que prueba un Bash: `ticket.js mover` y su linea de exito, una por issue.
// Como con acli, lo que cuenta es la linea impresa, no el comando: intentado no es movido.
// Devuelve [{clave, estado}] con la clave owner/repo#N y la opcion tal cual la imprimio ticket.js.
function movidasDeGithub(evento, cfg) {
  if (cfg.tickets.proveedor !== 'github' || evento?.tool_name !== 'Bash') return [];
  if (!/\bticket\.js["']?\s+mover\b/.test(evento?.tool_input?.command || '')) return [];
  // On PostToolUseFailure (the Bash ended non-zero after ticket.js succeeded, e.g. a later
  // command in the same line) there is no tool_response: the output comes in `error`.
  const r = evento?.tool_response ?? evento?.error;
  const salida = typeof r === 'string' ? r : [r?.stdout, r?.output].filter((t) => typeof t === 'string').join('\n');
  return [...salida.matchAll(/^Issue \(([\w.-]+\/[\w.-]+#\d+)\) movido a \(([^)\r\n]+)\)\r?$/gm)].map(
    ([, clave, estado]) => ({ clave, estado })
  );
}

// Directorio de git de la carpeta (o del repo que la contiene), o null. Sube por el arbol porque
// la sesion puede estar en un subdirectorio, y contempla worktrees, donde .git es un archivo que
// apunta al directorio real.
function dirGit(carpeta) {
  let actual = path.resolve(carpeta);
  for (let saltos = 0; saltos < 8; saltos++) {
    const gitDir = path.join(actual, '.git');
    try {
      if (!fs.statSync(gitDir).isFile()) return gitDir;
      const apunta = fs.readFileSync(gitDir, 'utf8').match(/gitdir:\s*(.+)/);
      return apunta ? path.resolve(actual, apunta[1].trim()) : null;
    } catch {
      const padre = path.dirname(actual);
      if (padre === actual) return null;
      actual = padre;
    }
  }
  return null;
}

// Rama actual de la carpeta. Lee .git/HEAD directo: un spawn de git en cada refresco del status
// line es caro.
function ramaDe(carpeta) {
  try {
    const head = fs.readFileSync(path.join(dirGit(carpeta), 'HEAD'), 'utf8').trim();
    return head.match(/^ref:\s*refs\/heads\/(.+)$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

// owner/repo de una URL de remoto de GitHub (https o ssh), o null.
function repoDeRemoto(url) {
  const m = String(url || '').trim().match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

// owner/repo de GitHub del origin de la carpeta, o null. Sin spawn, por lo mismo que ramaDe: lee
// el config de git; un worktree lo comparte con el repo principal (commondir).
function repoDe(carpeta) {
  try {
    const gitDir = dirGit(carpeta);
    let comun = gitDir;
    try {
      comun = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
    } catch {
      /* no es un worktree: el config esta en el mismo directorio */
    }
    const config = fs.readFileSync(path.join(comun, 'config'), 'utf8');
    const origin = config.match(/^\s*\[remote\s+"origin"\]([^[]*)/m)?.[1];
    return repoDeRemoto(origin?.match(/^\s*url\s*=\s*(.+)$/m)?.[1]);
  } catch {
    return null;
  }
}

// Escribe el titulo de la terminal (OSC 0). El stdout de un hook o del status line se lo queda
// Claude Code, asi que hay que ir al dispositivo de consola: CONOUT$ en Windows; en el resto
// /dev/tty (NO probado: solo se probo en Windows). Sin consola real no hay titulo que poner.
function ponerTituloTerminal(texto) {
  const secuencia = `\x1b]0;${String(texto).replace(/[\x00-\x1f]/g, ' ')}\x07`;
  const destino = process.platform === 'win32' ? '\\\\.\\CONOUT$' : '/dev/tty';
  try {
    fs.writeFileSync(destino, secuencia);
  } catch {
    /* sin consola real no hay titulo que poner */
  }
}

// Un ticket que no se toco en las ultimas 16 horas ya no es noticia. La aplican el hook que
// anota las transiciones y el sticker que las lee: si solo la aplicara el hook, un ticket de
// ayer seguiria en pantalla hasta la proxima transicion anotada, que puede no llegar nunca.
const VIGENCIA_HORAS = 16;

// Copia de `tareas` sin las que vencieron. Una fecha ilegible cuenta como vencida.
function tareasVigentes(tareas, ahora = Date.now()) {
  const limite = ahora - VIGENCIA_HORAS * 3600 * 1000;
  return Object.fromEntries(
    Object.entries(tareas || {}).filter(([, dato]) => Date.parse(dato?.desde) > limite)
  );
}

// Rama que crea un tramo de comando, o null. La usan rama-reusada y guard-sin-clave.
// Reconoce las formas de crear una rama y en que repositorio:
//   git [-C dir] switch -c|-C|--create <rama>
//   git [-C dir] checkout -b|-B <rama>
//   git [-C dir] worktree add ... -b|-B <rama> ...
// `git branch <rama>` a secas se deja fuera: es raro y choca con sus
// muchos otros usos (listar, -d, --list).
function ramaQueSeCrea(tramo, cwd, cfg) {
  const partes = tramo.split(/\s+/).map((p) => p.replace(/^["']|["']$/g, ''));
  const iGit = partes.findIndex((p) => p === 'git' || /[\\/]git(\.exe)?$/.test(p));
  if (iGit < 0) return null;

  let dir = cwd;
  let i = iGit + 1;
  while (partes[i] === '-C' && partes[i + 1]) {
    dir = path.resolve(dir, partes[i + 1]);
    i += 2;
  }

  const sub = partes[i];
  const resto = partes.slice(i + 1);
  let banderas;
  if (sub === 'switch') banderas = ['-c', '-C', '--create'];
  else if (sub === 'checkout') banderas = ['-b', '-B'];
  else if (sub === 'worktree' && resto[0] === 'add') banderas = ['-b', '-B'];
  else return null;

  const iBandera = resto.findIndex((p) => banderas.includes(p));
  let rama = iBandera >= 0 ? resto[iBandera + 1] : null;
  const pegada = resto.find((p) => p.startsWith('--create='));
  if (!rama && pegada) rama = pegada.slice('--create='.length);
  if (!rama) return null;

  return { rama, dir, repo: carpetaDe(dir, cfg) };
}

// El push de un tramo de comando, o null. La usan push-sobre-develop-al-dia y push-con-issue.
//   git [-C dir] push [opciones] [remoto] [rama | HEAD | local:remota]
// origen es lo que se empuja (la rama local); destino, la rama que queda en el remoto. Los dos
// salen sin resolver: HEAD queda HEAD, y refs/heads/ se quita del destino.
function pushDe(tramo, cwd) {
  const partes = tramo.split(/\s+/).map((p) => p.replace(/^["']|["']$/g, ''));
  const iGit = partes.findIndex((p) => p === 'git' || /[\\/]git(\.exe)?$/.test(p));
  if (iGit < 0) return null;

  let dir = cwd;
  let i = iGit + 1;
  while (partes[i] === '-C' && partes[i + 1]) {
    dir = path.resolve(dir, partes[i + 1]);
    i += 2;
  }
  if (partes[i] !== 'push') return null;

  const posicionales = partes.slice(i + 1).filter((p) => !p.startsWith('-'));
  const remoto = posicionales[0] || 'origin';
  const [origen, destino] = (posicionales[1] || 'HEAD').split(':');
  // `git push origin :rama` borra la rama remota: origen queda '' y nadie la revisa.
  return { dir, remoto, origen, destino: (destino ?? origen).replace(/^refs\/heads\//, '') };
}

// Carpeta del proyecto (una de cfg.git.carpetas) en que cae el directorio.
function carpetaDe(dir, cfg) {
  const relativo = path.relative(path.resolve(cfg.raiz), path.resolve(dir)).split(path.sep)[0];
  if (cfg.git.carpetas.includes(relativo)) return relativo;
  // Fuera de la raiz (../otro, /otro/repo) no es el proyecto, aunque el proyecto sea '.'.
  if (relativo === '..' || path.isAbsolute(relativo)) return null;
  return cfg.git.carpetas.includes('.') ? '.' : null;
}

// --- Pruebas corridas: .claude/estado/pruebas/<rama>/<tipo>.json = { fecha } ---
// Por rama y no por sesion: el push puede salir en otra sesion que la que corrio los agentes.
// Un archivo por rama y tipo, escrito con rename: los agentes de pruebas terminan a la vez, y con
// un solo archivo compartido el hook de uno pisaria la anotacion del otro.

const VIGENCIA_PRUEBAS_MS = 30 * 24 * 3600 * 1000;

function dirPruebas(cfg, rama) {
  const base = path.join(path.dirname(cfg.dirEstado), 'pruebas');
  return rama ? path.join(base, encodeURIComponent(rama)) : base;
}

// Tipos de prueba anotados para la rama y todavia vigentes: { <tipo>: fecha ISO }.
function leerPruebas(cfg, rama) {
  const corridos = {};
  const limite = Date.now() - VIGENCIA_PRUEBAS_MS;
  let archivos = [];
  try {
    archivos = fs.readdirSync(dirPruebas(cfg, rama));
  } catch {
    return corridos; // nada anotado para esta rama
  }
  for (const archivo of archivos) {
    if (!archivo.endsWith('.json')) continue;
    try {
      const { mtimeMs } = fs.statSync(path.join(dirPruebas(cfg, rama), archivo));
      if (mtimeMs > limite) corridos[archivo.slice(0, -5)] = new Date(mtimeMs).toISOString();
    } catch {
      /* se borro entre el listado y la lectura: no cuenta */
    }
  }
  return corridos;
}

// Anota que el agente de `tipo` corrio para `rama`, y barre lo que ya vencio.
function anotarPrueba(cfg, rama, tipo) {
  const dir = dirPruebas(cfg, rama);
  fs.mkdirSync(dir, { recursive: true });
  const destino = path.join(dir, `${tipo}.json`);
  const temporal = `${destino}.${process.pid}.tmp`;
  fs.writeFileSync(temporal, JSON.stringify({ fecha: new Date().toISOString() }) + '\n');
  fs.renameSync(temporal, destino);
  barrerPruebasViejas(cfg);
}

function barrerPruebasViejas(cfg) {
  const limite = Date.now() - VIGENCIA_PRUEBAS_MS;
  try {
    for (const rama of fs.readdirSync(dirPruebas(cfg))) {
      const dir = path.join(dirPruebas(cfg), rama);
      for (const archivo of fs.readdirSync(dir)) {
        const ruta = path.join(dir, archivo);
        if (fs.statSync(ruta).mtimeMs <= limite) fs.rmSync(ruta, { force: true });
      }
      if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
    }
  } catch {
    /* otro hook barre a la vez: lo que quede lo ignora leerPruebas por fecha */
  }
}

// --- Revision a ciegas: .claude/estado/revision/<rama>/<carpeta>/ (METODO.md §9) ---
// <foto>/foto.json + cambio/ y base/ por cada foto que saca revision-foto.js, y recibo.json con el
// resultado que registra revision-recibo.js. Por rama y repo, como las pruebas: el push puede salir
// en otra sesion.

// Las fotos viven dos niveles debajo de la raiz: <rama>/<repo>/<foto>.
const NIVEL_FOTO = 2;

function raizRevision(cfg) {
  return path.join(path.dirname(cfg.dirEstado), 'revision');
}

function dirRevision(cfg, rama, carpeta) {
  // '.' se escribe %2E: path.join lo borraria, y el proyecto de un solo repo quedaria un nivel mas arriba.
  const repo = carpeta === '.' ? '%2E' : encodeURIComponent(carpeta);
  return path.join(raizRevision(cfg), encodeURIComponent(rama), repo);
}

// La foto cuyo commit empieza con `sha` (7 caracteres o mas), o null.
function leerFoto(cfg, rama, carpeta, sha) {
  const corto = String(sha || '').trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(corto)) return null;
  const dir = dirRevision(cfg, rama, carpeta);
  let nombres = [];
  try {
    nombres = fs.readdirSync(dir).filter((n) => n.startsWith(corto.slice(0, 12)) || corto.startsWith(n));
  } catch {
    return null;
  }
  for (const nombre of nombres) {
    try {
      const foto = JSON.parse(fs.readFileSync(path.join(dir, nombre, 'foto.json'), 'utf8'));
      if (foto.candidato && foto.candidato.startsWith(corto)) return { ...foto, dir: path.join(dir, nombre) };
    } catch {
      /* no es una foto: se sigue */
    }
  }
  return null;
}

function leerRecibo(cfg, rama, carpeta) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dirRevision(cfg, rama, carpeta), 'recibo.json'), 'utf8'));
  } catch {
    return null;
  }
}

// --- Estado de la sesion: <dirEstado>/<session_id>.json = { tareas, modo, ... } ---

const ID_SESION = /^[A-Za-z0-9_-]+$/;

// Si la sesion esta en el modo flujo que la persona eligio. "modo": "flujo" solo no alcanza: lo que
// vale es la autorizacion que modo-elegido.js deja al lado, y que guard-modo.js retira cuando la
// sesion sale del flujo (METODO.md §3).
function enFlujo(almacen) {
  return almacen?.modo === 'flujo' && Boolean(almacen.flujoAutorizado);
}

// Las HU que la sesion tiene anotadas (<session_id>-historia.json), como owner/repo#N en minusculas.
function historiasDeSesion(cfg, sesion) {
  if (!sesion || !/^[A-Za-z0-9_-]+$/.test(sesion)) return [];
  let datos;
  try {
    datos = JSON.parse(fs.readFileSync(path.join(cfg.dirEstado, `${sesion}-historia.json`), 'utf8'));
  } catch {
    return []; // la sesion no tiene historia anotada
  }
  const bloques = Array.isArray(datos?.historias) ? datos.historias : [datos];
  return bloques.map((b) => String(b?.historia?.clave ?? '').toLowerCase()).filter(Boolean);
}

// Las HU de la sesion cuyo numero es `numero` y que viven en OTRO repo del proyecto que `repoPropio`,
// como owner/repo#N, la anotada mas tarde primero. Es el caso del PR de bitacora del plan: la rama del
// repo de docs lleva el numero de una HU que es un issue de otro repo. Dos repos pueden tener cada uno
// su #N (una HU vieja y la actual), asi que pueden ser varias. Una HU de un repo ajeno al proyecto no
// cuenta.
function historiasEnOtroRepo(cfg, sesion, numero, repoPropio) {
  const historias = historiasDeSesion(cfg, sesion);
  if (!historias.length) return [];
  const delProyecto = cfg.git.carpetas.map((carpeta) => repoDe(path.join(cfg.raiz, carpeta))).filter((r) => r && r !== repoPropio);
  return historias.filter((h) => delProyecto.some((repo) => h === `${repo}#${numero}`)).reverse();
}

// La HU anotada mas tarde de las que da historiasEnOtroRepo, o null.
function historiaEnOtroRepo(cfg, sesion, numero, repoPropio) {
  return historiasEnOtroRepo(cfg, sesion, numero, repoPropio)[0] ?? null;
}

// --- Pedido de modo al salir de un spike: <dirEstado>/<session_id>.pedido = { modo, fecha } ---
// Va en su propio archivo, y sin .json: /duck:tomar reescribe el estado de la sesion al salir del
// spike y se lo llevaria puesto, y las skills buscan el estado como «el .json mas reciente».

const VIGENCIA_PEDIDO_MS = 30 * 60 * 1000;
const archivoPedido = (cfg, sesion) => path.join(cfg.dirEstado, `${sesion}.pedido`);

function guardarPedido(cfg, sesion, modo) {
  fs.mkdirSync(cfg.dirEstado, { recursive: true });
  fs.writeFileSync(archivoPedido(cfg, sesion), JSON.stringify({ modo, fecha: new Date().toISOString() }) + '\n');
}

// El modo que la persona pidio hace poco para la salida del spike, o null.
function leerPedido(cfg, sesion) {
  try {
    const { modo, fecha } = JSON.parse(fs.readFileSync(archivoPedido(cfg, sesion), 'utf8'));
    return Date.now() - Date.parse(fecha) < VIGENCIA_PEDIDO_MS ? modo : null;
  } catch {
    return null;
  }
}

function borrarPedido(cfg, sesion) {
  fs.rmSync(archivoPedido(cfg, sesion), { force: true });
}

// Lo que la sesion tiene anotado, sin las tareas vencidas. Sin archivo: vacio, modo tarea.
function leerSesion(cfg, sesion) {
  let almacen = { tareas: {}, modo: 'tarea' };
  try {
    almacen = { ...almacen, ...JSON.parse(fs.readFileSync(path.join(cfg.dirEstado, `${sesion}.json`), 'utf8')) };
  } catch {
    /* primera vez en esta sesion */
  }
  return { ...almacen, tareas: tareasVigentes(almacen.tareas) };
}

function guardarSesion(cfg, sesion, almacen) {
  fs.mkdirSync(cfg.dirEstado, { recursive: true });
  fs.writeFileSync(path.join(cfg.dirEstado, `${sesion}.json`), JSON.stringify(almacen, null, 2) + '\n');
  barrerSesionesViejas(cfg.dirEstado);
}

// Las sesiones no avisan cuando terminan: sin esto la carpeta crece sola. Pero este barrido lo
// corre CUALQUIER sesion del proyecto sobre los archivos de todas, y «hace rato que no escribe» no
// es «termino»: una sesion larga, o retomada al dia siguiente, sigue viva sin haber guardado nada.
// Visto en un proyecto real con el limite en 16 horas: otra sesion borro el estado de una serie en
// curso, que perdio su modo flujo y su historia. Por eso el limite es de dias, y cada sesion
// refresca la fecha de sus propios archivos cada vez que corre un hook (refrescarSesion).
// No es VIGENCIA_HORAS: aquella dice cuando una TAREA deja de ser noticia, no cuando se borra el estado.
const VIGENCIA_ESTADO_DIAS = 14;

function barrerSesionesViejas(carpeta) {
  const limite = Date.now() - VIGENCIA_ESTADO_DIAS * 24 * 3600 * 1000;
  try {
    for (const archivo of fs.readdirSync(carpeta)) {
      const ruta = path.join(carpeta, archivo);
      if (fs.statSync(ruta).mtimeMs < limite) fs.unlinkSync(ruta);
    }
  } catch {
    /* si no se puede barrer, no es grave */
  }
}

// Marca como recien usados los archivos de estado de la sesion (el estado, y los del panel), para
// que el barrido de otra sesion no se los lleve mientras esta siga corriendo hooks. No crea nada:
// una sesion sin estado sigue sin estado.
function refrescarSesion(cfg, sesion) {
  if (!ID_SESION.test(sesion || '')) return;
  const ahora = new Date();
  for (const sufijo of ['.json', '-historia.json', '-vista.json']) {
    try {
      fs.utimesSync(path.join(cfg.dirEstado, `${sesion}${sufijo}`), ahora, ahora);
    } catch {
      /* ese archivo no existe para esta sesion */
    }
  }
}

// Una sesion continuada (compactada o retomada) arranca con otro session_id y sin estado: hereda
// tareas, modo y spike de la anterior, y su archivo de historia si no tiene uno. La anterior sale
// del resumen que Claude Code pone al principio del transcript.
// ponytail: depende del texto "read the full transcript at: .../<id>.jsonl" del resumen; si Claude
// Code lo cambia, la herencia deja de ocurrir (no rompe nada) y hay que volver a leer el formato.
function heredarSesionAnterior(cfg, sesion, transcript) {
  if (!ID_SESION.test(sesion || '') || !transcript) return;
  if (fs.existsSync(path.join(cfg.dirEstado, `${sesion}.json`))) return; // nunca pisa lo propio
  let inicio = '';
  try {
    const fd = fs.openSync(transcript, 'r');
    const buffer = Buffer.alloc(1024 * 1024);
    inicio = buffer.toString('utf8', 0, fs.readSync(fd, buffer, 0, buffer.length, 0));
    fs.closeSync(fd);
  } catch {
    return;
  }
  const anterior = inicio.match(/read the full transcript at:\s*\S*?[\\/]([A-Za-z0-9_-]+)\.jsonl/)?.[1];
  if (!anterior || anterior === sesion || !fs.existsSync(path.join(cfg.dirEstado, `${anterior}.json`))) return;

  // flujoAutorizado viaja con el modo: una sesion continuada sigue la serie que la persona eligio.
  const { tareas, modo, spike, flujoAutorizado } = leerSesion(cfg, anterior);
  guardarSesion(cfg, sesion, { tareas, modo, ...(spike ? { spike } : {}), ...(flujoAutorizado ? { flujoAutorizado } : {}) });
  const historia = (id) => path.join(cfg.dirEstado, `${id}-historia.json`);
  if (fs.existsSync(historia(anterior)) && !fs.existsSync(historia(sesion))) {
    fs.copyFileSync(historia(anterior), historia(sesion));
  }
}

// Lo que el archivo diria despues de la herramienta, o null si no se puede saber (Edit sobre un
// archivo ilegible o sin el texto a reemplazar: la herramienta misma va a fallar).
function textoResultante(herramienta, entrada) {
  if (herramienta === 'Write') return String(entrada.content ?? '');
  if (herramienta !== 'Edit') return null;
  let actual;
  try {
    actual = fs.readFileSync(entrada.file_path, 'utf8');
  } catch {
    return null;
  }
  const { old_string: viejo = '', new_string: nuevo = '' } = entrada;
  if (!viejo || !actual.includes(viejo)) return null;
  return entrada.replace_all ? actual.split(viejo).join(nuevo) : actual.replace(viejo, () => nuevo);
}
module.exports = {
  comandoGh,
  textoResultante,

  cargar,
  hook,
  partirEnTramos,
  tramosConCwd,
  historiaEnOtroRepo,
  historiasEnOtroRepo,
  historiasDeSesion,
  deducirEstado,
  claveDeRama,
  ramaQueSeCrea,
  pushDe,
  clavesEnTexto,
  pruebasDe,
  revisionDe,
  cuandoDe,
  e2eDe,
  leerPruebas,
  anotarPrueba,
  dirRevision,
  raizRevision,
  NIVEL_FOTO,
  leerFoto,
  leerRecibo,
  carpetaDe,
  AGENTES_PRUEBA,
  referenciaIssue,
  estadosDe,
  movidasDeGithub,
  TICKET_JS,
  ramaDe,
  repoDe,
  repoDeRemoto,
  ponerTituloTerminal,
  escapar,
  VIGENCIA_HORAS,
  tareasVigentes,
  leerSesion,
  enFlujo,
  guardarPedido,
  leerPedido,
  borrarPedido,
  guardarSesion,
  heredarSesionAnterior,
};
