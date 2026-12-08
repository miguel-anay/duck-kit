// Hook SessionStart: al arrancar la sesion, deja en contexto que trabajo quedo
// abierto, para no repetir "en que estaba" cada vez.
//
// Restriccion de diseno, a proposito: este hook es un proceso de shell, SIN
// acceso al MCP de Atlassian -- no puede consultar Jira. Lo unico que puede
// hacer es (a) juntar los hechos locales que si puede ver -- ramas con clave en
// los repos del proyecto, y los merges que cierre-finalizado.js ya anoto
// pero que todavia no se transicionaron -- y (b) pedirle al agente que complete
// con Jira lo que solo el puede traer. Por eso la salida termina siempre en una
// instruccion para el agente, nunca en una conclusion sobre el estado real del
// ticket: ese estado solo lo tiene Jira.

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { hook, claveDeRama, TICKET_JS, heredarSesionAnterior, pruebasDe, revisionDe, cuandoDe, e2eDe, AGENTES_PRUEBA } = require('./config');

const VIGENCIA_HORAS = 16; // mismo criterio que estado-tarea.js: un merge de ayer ya no es noticia

hook((evento, cfg) => {
  // Antes que nada: una sesion continuada recupera las tareas de la anterior (ver config.js).
  heredarSesionAnterior(cfg, evento?.session_id, evento?.transcript_path);
  procesar(cfg);
});

function procesar(cfg) {
  const ramas = ramasAbiertas(cfg);
  const pendientes = pendientesDeCerrar(cfg);
  const reglas = [...reglaOdd(cfg), ...reglaPruebas(cfg), ...reglaE2e(cfg)];

  // Sesion limpia y sin reglas del proyecto: nada de ruido en el contexto.
  if (!ramas.length && !pendientes.length && !reglas.length) return;

  const lineas = [...reglas];
  if (!ramas.length && !pendientes.length) {
    escribir(lineas);
    return;
  }
  for (const { repo, rama, clave } of ramas) {
    lineas.push(`${repo}: ${rama} -> ${clave}`);
  }
  if (cfg.tickets.proveedor === 'github') {
    lineas.push(...instruccionGithub(cfg, pendientes));
    escribir(lineas);
    return;
  }
  if (pendientes.length) {
    lineas.push(
      `Mergeado segun esta maquina pero sin transicionar en Jira todavia: ${pendientes.join(', ')}.`
    );
  }
  const proyecto = cfg.jira.proyecto ? `project = ${cfg.jira.proyecto} AND ` : '';
  lineas.push(
    `Corre la JQL ${proyecto}assignee = currentUser() AND status = "${cfg.jira.estados.enProceso}" ` +
      'con searchJiraIssuesUsingJql y reporta en una linea que tareas estan abiertas, ' +
      'senalando cualquier ticket abierto que no tenga rama local (puede estar abandonado).'
  );

  escribir(lineas);
}

// Lo mismo con GitHub: la lista sale de gh y el estado (campo del Project) de ticket.js ver.
function instruccionGithub(cfg, pendientes) {
  const owner = cfg.github.proyecto.owner || cfg.git.orgGithub;
  const listar = owner
    ? `\`gh search issues --owner ${owner} --assignee @me --state open\``
    : '`gh issue list --assignee @me --state open` en cada repo';
  return [
    ...(pendientes.length
      ? [`Mergeado segun esta maquina pero sin mover en el Project de GitHub todavia: ${pendientes.join(', ')}.`]
      : []),
    `Lista tus issues abiertos con ${listar}, lee el estado de cada uno con ` +
      `\`node "${TICKET_JS}" ver <clave>\` y reporta en una linea cuales estan en ` +
      `${cfg.github.estados.enProceso}, senalando cualquier issue abierto que no tenga rama local ` +
      '(puede estar abandonado).',
  ];
}

function escribir(lineas) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: lineas.join('\n'),
      },
    })
  );
}

// ODD de gentle-ai se instala en el CLAUDE.md global, que gentle-ai reescribe en cada sync: no se
// puede ajustar ahi. Este hook es el canal que si sobrevive, y le dice al orquestador como encaja
// ODD con duck (METODO.md §7). Sin odd.tareas en duck.json, no dice nada y ODD corre tal cual.
//
// La ruta se da ABSOLUTA a proposito: ODD resuelve odd/tasks/ desde el cwd de la sesion, y una sesion
// abierta dentro de un repo lo crearia ahi, versionado.
//
// odd.versionado: el proyecto tiene UN documento de feature versionado (en su repo de docs, con nombre
// propio y archivo al cerrar) en vez de bitacora local + diseno. Entonces no se dice "sin versionar",
// el nombre lo fijan sus convenciones y la entrega (PR encadenados o no) la decide el proyecto.
function reglaOdd(cfg) {
  const tareas = cfg.odd && cfg.odd.tareas;
  if (!tareas) return [];
  const carpeta = path.join(cfg.raiz, tareas);
  const { diseno, versionado } = cfg.odd;
  return [
    'ODD con duck (METODO.md §7). Prevalece sobre las rutas por defecto de ODD:',
    versionado
      ? `- El documento de feature de ODD va SIEMPRE en ${carpeta}${path.sep}<feature>.md, sin importar ` +
        'el cwd: nunca dentro de un repositorio de codigo. Es el plan de la historia, versionado en el ' +
        'repositorio que contiene esa carpeta; <feature> sigue el nombre que fijan las convenciones del ' +
        'proyecto, y al cerrar se archiva, no se descarta.'
      : `- El documento de feature de ODD va SIEMPRE en ${carpeta}${path.sep}<feature>.md, sin importar ` +
        'el cwd: nunca dentro de un repositorio. Es la bitacora de ejecucion, local y sin versionar. ' +
        'Con historia de Jira, <feature> es su clave; en un spike, spike-<tema>.',
    ...(diseno
      ? [
          `- No reemplaza al diseño de la historia (${diseno}): las decisiones que cambian el plan se ` +
            'escriben TAMBIEN en su Bitacora de decisiones, que es lo que ve el otro carril.',
        ]
      : []),
    ...(versionado
      ? []
      : [
          '- Estrategia de entrega de ODD: single-pr por rama de tarea. No se encadenan PR: la rama y el PR ' +
            'los define el modo activo (tarea, flujo, spike o historia).',
        ]),
    '- ODD decide CUANDO delegar; duck decide A QUIEN: mapear -> duck:explorador, escribir -> ' +
      'duck:escritor, verificador independiente -> duck:verificador, decidir enfoque o escribir el ' +
      'diseño -> duck:analista.',
    '- La rama la crea /duck:tomar con la clave; ODD no crea la suya. Los commits de unidad de ' +
      'trabajo van en esa rama; push, PR y merge siguen el cierre de METODO.md §2 y el modo activo.',
  ];
}

// Que agentes de pruebas corre cada repositorio antes del merge (METODO.md §9). Sale de
// pruebas en duck.json; un repo sin tipos no se nombra, y sin ninguno no se dice nada.
function reglaPruebas(cfg) {
  const porRepo = cfg.git.carpetas
    .map((repo) => ({ repo, agentes: pruebasDe(cfg, repo).map((tipo) => AGENTES_PRUEBA[tipo]) }))
    .filter(({ agentes }) => agentes.length);
  // Con revision 'gentle-ai' el tipo adversarial ya no figura en ningun repo: si era lo unico
  // que el proyecto pedia, igual hay que decir quien revisa.
  if (!porRepo.length) return pideAdversarial(cfg) ? reglaRevision(cfg, porRepo) : [];
  return [
    'Pruebas por repositorio (METODO.md §9). Con el cambio implementado y su suite en verde, antes del ' +
      'cierre, un cambio de codigo corre solo los agentes de su repositorio; los demas no se lanzan:',
    ...porRepo.map(({ repo, agentes }) => `- ${repo}: ${agentes.join(', ')}`),
    '- Ninguno corrige codigo de la aplicacion: lo que encuentran lo reproduce la sesion principal y lo ' +
      'arregla duck:escritor, con un test por fallo aceptado.',
    ...(porRepo.some(({ agentes }) => agentes.includes(AGENTES_PRUEBA.adversarial))
      ? [
          '- duck:adversario (METODO.md §9): primero revision-foto.js congela el cambio y los dos adversarios leen esa foto; ' +
            'los hallazgos Alta/Media van a un duck:refutador; vos juzgas (aceptado, rechazado, refutado, previo, no-concluyente); ' +
            'una correccion con duck:escritor, foto --desde y duck:validador, y una segunda solo para lo que SIGUE; ' +
            'cierra revision-recibo.js. Los scripts estan en ' + __dirname + '.',
        ]
      : []),
    ...(cuandoDe(cfg) === 'riesgo'
      ? [
          '- No en todo cambio (pruebas.cuando = riesgo): corren solo si el cambio toca validaciones, parseo, ' +
            'calculos, permisos o datos que entran de afuera. Si no toca nada de eso no se lanzan, y lo decis ' +
            'en el reporte. Si toca, elegi de los agentes de ese repo los que apliquen a lo que cambio.',
        ]
      : []),
    ...reglaRevision(cfg, porRepo),
  ];
}

// El test de pantalla de cada repositorio que tiene uno (METODO.md §10). duck no impone la
// herramienta: el comando sale de pruebas.e2e. Sin ninguno, no se dice nada.
function reglaE2e(cfg) {
  const porRepo = cfg.git.carpetas.map((repo) => ({ repo, e2e: e2eDe(cfg, repo) })).filter(({ e2e }) => e2e);
  if (!porRepo.length) return [];
  return [
    'Test de pantalla (METODO.md §10). Una tarea que toca pantalla escribe PRIMERO un test E2E por cada S# con flujo ' +
      'visible, solo el camino principal, desde los Specs y no desde el codigo; lo ve fallar, y es lo ultimo en pasar. ' +
      'Los casos borde van en los tests unitarios o de feature. Con el E2E en verde se abre el PR, que lo lleva adentro:',
    ...porRepo.map(({ repo, e2e }) => `- ${repo}: ${e2e.comando}${e2e.tests ? ` (tests en ${e2e.tests})` : ''}`),
    '- No es la prueba humana: la historia en pruebas la prueba y la firma una persona.',
  ];
}

// Si duck.json nombra el tipo adversarial en alguna lista, corra o no.
function pideAdversarial(cfg) {
  const { defecto, repos } = cfg.pruebas || {};
  return [defecto, ...Object.values(repos || {})].some((lista) => Array.isArray(lista) && lista.includes('adversarial'));
}

// Una sola lectura a ciegas por cambio (METODO.md §7). pruebas.revision dice quien la hace; sin
// elegir, duck:adversario cede ante gentle-ai, y eso solo se dice si el proyecto usa ODD.
function reglaRevision(cfg, porRepo) {
  const revision = revisionDe(cfg);
  if (revision === 'gentle-ai') {
    return [
      '- La revision a ciegas de este proyecto la hace gentle-ai (pruebas.revision): su revision nativa o ' +
        'Judgment Day. duck:adversario no se lanza. Los demas agentes corren antes de esa revision.',
    ];
  }
  if (!porRepo.some(({ agentes }) => agentes.includes(AGENTES_PRUEBA.adversarial))) return [];
  if (revision === 'duck') {
    return [
      '- La revision a ciegas de este proyecto la hace duck:adversario (pruebas.revision): no inicies la ' +
        'revision nativa de gentle-ai ni Judgment Day sobre el mismo cambio. Si gentle-ai la pide igual, no la ' +
        'apagues vos: decile a la persona que el interruptor es gentle-ai review mode disable --scope clone.',
    ];
  }
  if (!(cfg.odd && cfg.odd.tareas)) return [];
  return [
    '- Si ese cambio va a pasar por la revision nativa de gentle-ai o Judgment Day, duck:adversario no se lanza: ' +
      'es la misma lectura a ciegas. duck:propiedades y duck:fuzz corren igual, y antes de esa revision.',
  ];
}

// Rama actual de cada repo, solo si lleva una clave de trabajo: la rama base y
// main nunca son "trabajo abierto", y el regex los descarta solo porque no la tienen.
function ramasAbiertas(cfg) {
  const resultado = [];
  for (const repo of cfg.git.carpetas) {
    const cwd = path.join(cfg.raiz, repo);
    try {
      const rama = execSync('git rev-parse --abbrev-ref HEAD', {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      const clave = claveDeRama(rama, cfg, cwd);
      if (clave) resultado.push({ repo, rama, clave });
    } catch {
      // repo ausente o no es un checkout de git: no es trabajo abierto
    }
  }
  return resultado;
}

// Un "Mergeado" en el estado de sesion es un hecho local (lo dejo
// cierre-finalizado.js al ver el merge real, no una promesa del agente) que
// todavia puede no estar reflejado en Jira: la transicion la hace el agente con
// el MCP, que este hook no tiene.
function pendientesDeCerrar(cfg) {
  const limite = Date.now() - VIGENCIA_HORAS * 3600 * 1000;
  const claves = new Set();
  let archivos = [];
  try {
    archivos = fs.readdirSync(cfg.dirEstado).filter((a) => a.endsWith('.json'));
  } catch {
    return []; // sin carpeta de estado no hay pendientes que reportar
  }
  for (const archivo of archivos) {
    try {
      const almacen = JSON.parse(fs.readFileSync(path.join(cfg.dirEstado, archivo), 'utf8'));
      for (const [clave, dato] of Object.entries(almacen?.tareas || {})) {
        // los archivos "-vista.json" del sticker y "-historia.json" del panel no tienen "tareas": el
        // encadenado de arriba simplemente no entra en el for y se ignoran solos
        if (dato?.estado === 'Mergeado' && Date.parse(dato?.desde) > limite) {
          claves.add(clave);
        }
      }
    } catch {
      // archivo que no parsea (corrupto, formato distinto, etc.): se ignora
    }
  }
  return [...claves];
}
