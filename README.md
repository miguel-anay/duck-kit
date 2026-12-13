<p align="center">
  <img src="assets/duck-hero.svg" alt="duck: yellow rubber duck debugger wearing an AI hero cape" width="220">
</p>

# duck-kit

**duck** es un plugin de Claude Code que pone orden en el trabajo diario con tickets y git. Le decís qué
ticket vas a hacer; duck crea la rama correcta, mueve el ticket a «en proceso», no te deja romper la rama
base y, cuando terminás, te pide **una sola autorización** para subir el código, abrir el PR, mergear y
cerrar el ticket.

Funciona con **Jira** o con **GitHub Issues + Projects**.

## Qué problema resuelve

Sin una regla compartida, cada persona (y cada agente) trabaja distinto: ramas con nombres inventados,
pushes directos a `develop`, tickets que quedan «en proceso» semanas después del merge, PRs que nadie sabe
a qué ticket pertenecen. duck convierte esas costumbres en reglas que se cumplen solas:

| Regla | Qué la hace cumplir |
|---|---|
| Una rama por ticket, creada desde la base al día | `/duck:tomar` crea la rama; un hook avisa si reusás la clave con otro nombre |
| Nadie empuja ni mergea a mano sobre la rama base | Un hook bloquea `git push` a la base, el merge local y `git branch -D` |
| Una sola puerta hacia el remoto | Push, PR y merge se piden juntos, una vez, al final |
| El ticket sigue al código | Pasa a «en proceso» al tomarlo y a «finalizado» al mergear, sin que lo pidas |
| Solo la persona autoriza una serie sin pausas | El modo flujo lo marca tu elección en `/duck:tomar`; un hook impide que el agente se lo active solo |

## Cómo se ve un día con duck

```text
/duck:tomar PROJ-123        # lee el ticket, crea feature/PROJ-123-slug, lo pasa a En Proceso
... trabajás con Claude ...  # commits locales, tests; nada sale de tu máquina
"listo, cerralo"             # duck corre la suite, rebasea sobre la base y te pide UN sí
sí                           # push, PR, merge y ticket en Finalizado
```

Mientras tanto ves:

- **Status line**: la tarea de esta sesión y su estado.
- **Panel lateral** (`/duck`): las historias, sus sub-tareas, en qué rama está el código de cada una y
  alertas (rama atrasada, clave reusada, sub-tarea bloqueada). Un pato 🦆 nada en el panel mientras
  Claude está procesando.

¿Querés probar una idea sin ticket? `/duck:spike <tema>` crea una rama `spike/<tema>` local: sin push, sin
PR y sin tocar Jira. Si sale bien, `/duck:tomar <clave> desde-spike` la convierte en una tarea real.

### Una tarea o la historia entera

Al tomar una historia, `/duck:tomar` pregunta cómo seguir:

- **Modo tarea** (el de por defecto): una puerta por sub-tarea. duck llega al push, te reporta y espera tu sí.
- **Modo flujo**: una sola puerta para toda la serie. Con tu sí, encadena push, PR y merge de cada
  sub-tarea, y reporta al final o al primer tropiezo.

El flujo lo activa solo tu respuesta a esa pregunta, o `flujo` como argumento (`/duck:tomar PROJ-123 flujo`).
El agente no puede activárselo: si escribe el modo a mano, un hook lo deniega o lo devuelve a tarea.
Tampoco se hereda: la próxima conversación vuelve a modo tarea.

Si la historia tiene plan, la serie termina con un PR en el repo de docs que anota en el plan lo que se
hizo (la bitácora). Ese PR no crea issue ni finaliza la historia: la nombra con `Refs`, nunca con `Closes`.
Si el cambio toca los planes de varias historias que comparten archivo, va un solo PR que las nombra a
todas; duck avisa si falta alguna.

## Instalación

Requisitos: Claude Code ≥ 2.1.287, `node` y `git`. Según el proveedor: el MCP de Atlassian (y opcionalmente
`acli`) para Jira, o `gh` con el scope `project` para GitHub.

```bash
git clone https://github.com/miguel-anay/duck-kit.git
cd duck-kit
bash instalar.sh          # Linux y macOS
pwsh -File instalar.ps1   # Windows
```

El instalador se puede correr varias veces: registra el marketplace, instala `duck@duck-kit` y configura
el status line.

## Activarlo en un proyecto

duck no hace nada en un proyecto hasta que lo adoptás. Abrí Claude Code en el proyecto y corré:

```text
/duck:iniciar
```

Detecta los repos, la rama base y el proveedor de tickets, te pregunta lo que no puede adivinar (de a una
pregunta) y te muestra los dos archivos que va a escribir antes de hacerlo:

- `.claude/duck.json`: configuración (clave de Jira o Project de GitHub, estados, rama base, repos).
- `.claude/duck/convenciones.md`: lo propio del proyecto que leen los agentes (comandos de test, reglas).

También te dice qué le falta a la carpeta de docs del proyecto y la crea solo si aceptás (ver
«Documentación y base de conocimiento»). Después: `/reload-plugins` y `/duck:tomar <clave>`.

## Cómo detecta la forma de trabajar del equipo

`/duck:iniciar` no parte de una plantilla fija: primero mira lo que el equipo ya hace, y solo pregunta lo
que no se puede leer. Nunca lee archivos con secretos (`.env` y parecidos) ni hace `fetch`.

| Qué detecta | De dónde lo saca |
|---|---|
| Repos del proyecto | La raíz, o cada subcarpeta que es un repo git, con su nombre en GitHub sacado del remoto |
| Rama base | `develop` si existe; si no, `origin/HEAD` (`main` o `master`) |
| Prefijos de rama | Los que ya usan las ramas remotas (`feature/`, `bugfix/`, `feat/`…) |
| Clave de Jira | El patrón `ABC-123` que más se repite en ramas y en los últimos 50 commits |
| Estados y transiciones | Una sub-tarea y una historia reales, por el MCP de Atlassian o `acli` |
| Project de GitHub | `gh project list` y el campo de estado (`Status`) con sus opciones |
| Borrado de ramas al mergear | `delete_branch_on_merge` de cada repo, por la API de GitHub |
| Reglas que ya existen | Los `CLAUDE.md` de los repos: lo que ya dicen no se copia, se cita |
| Carpeta de docs | La skill `estructura-docs` en modo prueba: el layout y qué carpetas faltan |

Lo que no sale de una respuesta real queda con el valor por defecto y se marca «sin verificar». Después
pregunta, de a una, lo propio del proyecto: tipos de ticket y su repo, orden de la serie, si cada historia
lleva un plan, comandos de test por repo y quién lee los comentarios de cierre.

## Documentación y base de conocimiento

duck no reemplaza la documentación del proyecto: la lee y escribe en ella. Todo es Markdown versionado.

| Qué | Dónde | Quién lo usa |
|---|---|---|
| Reglas del repositorio | `CLAUDE.md` de cada repo | Los cuatro agentes lo leen antes de empezar |
| Lo propio del proyecto | `.claude/duck/convenciones.md` | Agentes y `/duck:tomar`; manda sobre los ejemplos del kit |
| Plan de cada historia | La ruta de `odd.diseno` (por ejemplo `docs/disenos/{historia}.md`) | `analista` lo escribe; las decisiones que cambian el plan se agregan ahí |
| Bitácora de la feature | La carpeta de `odd.tareas` (por ejemplo `odd/tasks/`) | El seguimiento de tareas y la evidencia de cada una |
| El método | [`plugins/duck/METODO.md`](plugins/duck/METODO.md) | La referencia de cómo se trabaja |
| Comentario de cierre | El ticket | La skill `evidencia-de-pruebas`: solo lo que otra persona debe saber o hacer |

### La carpeta de docs

La skill `estructura-docs` arma la misma serie en cualquier proyecto, sin pisar nada de lo que ya existe.
Solo cambia dónde vive:

| Proyecto | Dónde |
|---|---|
| `mono-repo`: un repo, con o sin workspaces | `docs/` dentro del repo, con `CHANGELOG.md`; o un repo aparte `<repo>.docs` al lado |
| `multi-repo`: varios repos en una carpeta madre | `docs/` al lado de los repos, como repo git propio (`<carpeta-madre>.docs` en GitHub), con `changelog/<repo>.md` y `repositories.md` |

El nombre es siempre `docs`, el que GitHub reconoce. `/duck:iniciar` pregunta dónde y lo guarda como `"docs"`
en `duck.json`; un proyecto que ya usa `doc/` sigue funcionando, y duck avisa el `git mv doc docs`.

La serie, con nombres y plantillas en inglés: `PRD.md`, `TECH-DESIGN.md`, `SECURITY.md`, `DEPLOY.md`, `adr/`,
`specs/`, `templates/`, `manuals/`, `guides/`, `conventions/` (cada regla con quién la hace cumplir), `ai/` y
`odd/`. Si el proyecto ya tiene una carpeta con el nombre viejo en español (`guias/`, `ia/`…), no se duplica:
duck avisa el rename.

**Agentes propios del proyecto.** Se escriben en `ai/agents/` (la fuente versionada, a partir de
`templates/ai-agent.md`) y se instalan en `.claude/agents/` de la raíz del proyecto, donde Claude los lee:

```sh
sh docs/ai/install-agents.sh                                        # Linux, macOS
powershell -ExecutionPolicy Bypass -File docs/ai/install-agents.ps1 # Windows
```

Se vuelve a correr al clonar, al crear un agente o al traer cambios de otro: refresca la copia. Los cuatro
agentes de duck no van ahí: los trae el plugin.

Si el proyecto tiene una base de conocimiento (decisiones de arquitectura, guías del equipo), citala desde
`convenciones.md` y los agentes la siguen. Si contradice al método, gana la regla del proyecto, con una
excepción: en modo flujo, una regla de merge a pedido («mergealo») no frena los PRs de la serie, porque
elegir el flujo ya autorizó esos merges (`METODO.md`, «El merge»).

## Buenas prácticas que aplica

- **Una clave, un trabajo.** Un trabajo distinto lleva su propia sub-tarea; dos ramas bajo una clave
  rompen la trazabilidad.
- **Suite en verde antes de integrar**, y otra vez después de rebasear sobre la base.
- **Rebase antes del push, nunca después.** Una rama publicada no se reescribe.
- **El merge se hace sobre el PR**, nunca con `git merge` local ni `git push` a la base.
- **Varios repos, varios PR unidos por la clave**, en orden (backend antes que frontend, o el que fije el
  proyecto).
- **Una historia vive donde está su código.** Si toca un solo repo, el issue va en ese repo; solo la que
  cruza varios repos vive en el de docs, con un sub-issue por repo.
- **Un PR de plan o de bitácora referencia, no cierra.** Nombra cada historia con `Refs owner/repo#N` y no
  crea un issue para juntarlas; a una historia la cierra una persona.
- **El agente reporta evidencia; no confirma.** La casilla de «confirmo el correcto funcionamiento» la firma
  una persona, con nombre y fecha.
- **Probar sin comprometer.** Una idea dudosa va a un spike local antes de tener ticket.
- **Pedir permiso una vez.** Todo lo local corre sin preguntar; la única pregunta es la puerta al remoto.

**Límites.** Los hooks leen el texto del comando: un `sh -c`, un alias o un script propio los esquivan. Son
una red para el trabajo de todos los días, no un sandbox. Sí siguen un `cd <carpeta>` del mismo comando
(`cd api && git push`) cuando la carpeta existe: revisan el repo de esa carpeta. Si un guardia no puede revisar (sin red, `gh`
caído), deja pasar el comando y lo avisa.

## Comandos y skills

Los comandos son skills del plugin que solo invocás vos; `/duck:estado` también lo puede usar Claude.

| Comando | Para qué |
|---|---|
| `/duck:iniciar` | Configura duck en el proyecto. |
| `/duck:tomar <clave>` | Arranca una tarea (o una historia entera con sus sub-tareas). |
| `/duck:estado` | Muestra cómo va la historia: sub-tareas, ramas, repos y alertas. |
| `/duck:spike <tema>` | Rama local de prueba, sin ticket ni remoto. |
| `/duck` | Abre o cierra el panel lateral. |

Dos skills más que Claude carga sola cuando hacen falta: `evidencia-de-pruebas` (el comentario de cierre
del ticket) y `estructura-docs` (dónde va cada documento y la carpeta de docs).

## Agentes

Claude los usa solo; no hace falta invocarlos. Cada uno hace una cosa y devuelve un reporte.

| Agente | Qué hace | ¿Escribe? |
|---|---|---|
| `duck:analista` | Lee el ticket, decide el alcance y el enfoque, y escribe el plan de la historia. | Solo el plan |
| `duck:explorador` | Mapea cómo funciona hoy el código y devuelve un mapa corto. | No |
| `duck:escritor` | Implementa un cambio ya decidido, con sus tests. | Código y tests |
| `duck:verificador` | Corre la suite y contrasta el resultado con lo que pedía el ticket. | No |
| `duck:adversario` | Busca la entrada que rompe el código y los tests que pasan sin probar nada. | No |
| `duck:refutador` | Intenta tumbar los hallazgos graves del adversario y separa los del cambio de los que ya estaban. | No |
| `duck:validador` | Comprueba que cada hallazgo corregido quedó cubierto por un test, y que la corrección no tocó de más. | No |
| `duck:propiedades` | Escribe tests basados en propiedades con la librería que el repo ya tiene. | Solo tests |
| `duck:fuzz` | Corre fuzzing local, en tiempo acotado, sobre lo que recibe datos de afuera. | Solo arnés y casos de regresión |

### Pruebas por repositorio

Los tres últimos son agentes de pruebas. Corren antes del merge, con la suite del cambio en verde, y
**cada repositorio elige cuáles usa**. En un proyecto de varios repos, la API puede correr los tres
y el repo de docs ninguno:

```json
"pruebas": {
  "defecto": ["adversarial"],
  "repos": { "api": ["adversarial", "propiedades", "fuzz"], "docs": [] }
}
```

- `defecto` vale para el proyecto de un solo repo y para todo repo que `repos` no nombre.
- Una lista vacía apaga las pruebas de ese repo.
- Sin `pruebas` en `duck.json` no corre ninguno. `/duck:iniciar` lo pregunta al configurar.

No hace falta correrlos en todo cambio. Con `"cuando": "riesgo"` corren solo cuando el cambio toca
validaciones, cálculos, permisos o datos que entran de afuera; un cambio de texto en un mensaje no
lanza nada:

```json
"pruebas": {
  "cuando": "riesgo",
  "riesgo": ["src/mesas", "src/cobros"],
  "defecto": ["adversarial"]
}
```

`riesgo` es opcional: son las carpetas que tu proyecto sabe que son delicadas, además de las que duck
reconoce por el nombre (`validators/`, `pagos/`, `auth`…) o por el código que se agrega. Sin `cuando`,
vale `"siempre"`.

Qué tener en cuenta:

- **Ninguno corrige el código de la aplicación.** Lo que encuentran lo arregla `duck:escritor`, con un
  test por cada fallo.
- **`duck:adversario` corre dos veces en paralelo**, sin ver la conversación, sobre una foto congelada
  del cambio (`revision-foto.js`), para no heredar los puntos ciegos de quien escribió el código. Los
  hallazgos graves pasan por `duck:refutador`, la sesión principal reproduce lo que se sostuvo, y lo
  aceptado se corrige una vez (dos como mucho) y lo valida `duck:validador`. `revision-recibo.js`
  registra cómo terminó, y el push avisa si falta el recibo, quedó abierto o la rama cambió después.
  El detalle está en METODO.md §9.
- **`duck:propiedades` y `duck:fuzz` no instalan nada.** Si el repo no tiene la librería o el arnés,
  avisan y proponen cuál agregar; sumarla es decisión del proyecto.
- **Si te olvidás de alguno, duck avisa en el push.** No lo bloquea: te dice qué agentes de los que
  pide ese repo no corrieron para la rama.
- **No reemplazan la prueba en vivo.** Corren en local, sobre el código; probar la aplicación desplegada
  es otro paso.

- **Con gentle-ai no se revisa dos veces.** Cada proyecto elige quién hace la revisión: ver
  [duck y gentle-ai trabajan juntos](#duck-y-gentle-ai-trabajan-juntos).

El detalle está en [METODO.md §9](plugins/duck/METODO.md), y el encaje con gentle-ai en §7.

## duck y gentle-ai trabajan juntos

No son rivales ni hacen lo mismo: cada uno cubre una capa, y duck funciona con gentle-ai o sin él.

| | gentle-ai | duck |
|---|---|---|
| Qué resuelve | **Cómo** se ejecuta una tarea | **Dónde** vive el trabajo y **cómo** sale al remoto |
| Qué trae | ODD (test-first, cuándo delegar), revisión nativa, Judgment Day, memoria entre sesiones (Engram) | Una rama por ticket, el estado en Jira o GitHub, la puerta antes del push, el merge sobre el PR |
| Cómo lo hace cumplir | Instrucciones y su propio flujo de revisión | Hooks que bloquean el comando (guards) |

Donde los dos tienen algo que decir, ya está decidido quién manda, así que no chocan:

| Tema | Quién decide |
|---|---|
| Cuándo delegar en un agente | gentle-ai (ODD) |
| A qué agente | duck: `duck:explorador`, `duck:escritor`, `duck:verificador`, `duck:analista` |
| La rama y el PR | duck: la rama la crea `/duck:tomar` y va un PR por tarea |
| El documento de la tarea | gentle-ai lleva su bitácora; duck, el plan versionado de la historia |
| Test-first | Los dos dicen lo mismo |
| Memoria | Engram guarda decisiones; duck guarda en qué tarea y rama está la sesión |
| La revisión del cambio | **La elegís vos, por proyecto** |

### Elegir quién revisa

Los dos traen agentes que leen el cambio a ciegas buscando fallos: gentle-ai, su revisión nativa y
Judgment Day; duck, `duck:adversario`. Podés usar los de cualquiera de los dos. Lo que no conviene es
pagar las dos lecturas del mismo código, y eso se configura con `revision` dentro de `pruebas`, en el
`.claude/duck.json` de cada proyecto.

**Revisa duck.** Claude lanza `duck:adversario` y no inicia la revisión de gentle-ai:

```json
"pruebas": {
  "revision": "duck",
  "defecto": ["adversarial"]
}
```

Con esta opción apagá la revisión nativa en cada repo del proyecto, porque ese interruptor es tuyo y
duck no lo toca: `gentle-ai review mode disable --scope clone`.

**Revisa gentle-ai.** `duck:adversario` no corre en ningún repo; los otros agentes de pruebas sí:

```json
"pruebas": {
  "revision": "gentle-ai",
  "repos": { "api": ["propiedades", "fuzz"] }
}
```

**Automático** (por defecto, no hace falta escribirlo). `duck:adversario` corre salvo que ese cambio
vaya a pasar por la revisión de gentle-ai; entonces cede:

```json
"pruebas": {
  "revision": "auto",
  "defecto": ["adversarial"],
  "repos": { "api": ["adversarial", "propiedades", "fuzz"], "docs": [] }
}
```

En los tres casos `duck:propiedades` y `duck:fuzz` corren igual, y antes de la revisión de gentle-ai:
generan entradas, que es algo que una lectura del código no hace.

Para que ODD de gentle-ai use las rutas y los agentes de duck, el proyecto declara además `odd.tareas`
en `duck.json`. El detalle está en [METODO.md §7](plugins/duck/METODO.md).

## Glosario

- **Rama base**: la rama de integración (`develop`, o `main` en GitHub). Nadie trabaja directo en ella.
- **Clave**: el identificador del ticket: `PROJ-123` en Jira, `#12` u `owner/repo#12` en GitHub.
- **Modo tarea / flujo / spike**: una sub-tarea por vez; una historia completa en secuencia, autorizada
  una vez por la persona; una prueba local sin ticket.
- **Bitácora del plan**: el PR final de una serie que anota en el plan de la historia lo que se hizo.
- **La puerta**: el único momento en que duck pide permiso; todo lo anterior es local.
- **gentle-ai**: otro kit para Claude Code, con su flujo de ejecución (ODD), su revisión y su memoria
  (Engram). duck convive con él; no lo necesita.
- **Tipos de prueba**: `adversarial`, `propiedades` y `fuzz`; lo que cada repo corre antes del merge,
  además de su suite.

## Herramientas opcionales

duck funciona igual sin ellas; el instalador no las instala.

- [Obsidian](https://obsidian.md): para leer como vault la documentación Markdown que escriben duck y los
  agentes. Desactivá *Usar [[Wikilinks]]* para que escriba Markdown estándar.
- [Graphify](https://github.com/Graphify-Labs/graphify): grafo del código para repos grandes. Todavía no
  está integrado con `duck:explorador`, y el grafo se queda viejo si nadie lo regenera.

## Para saber más

- [`plugins/duck/README.md`](plugins/duck/README.md): cada pieza (hooks, skills, agentes, panel), instalación a
  mano y referencia completa de `duck.json`.
- [`plugins/duck/METODO.md`](plugins/duck/METODO.md): el método paso a paso: modos, la secuencia de
  cierre y cómo se mueve el ticket.
- [`plugins/duck/plantillas/`](plugins/duck/plantillas/): ejemplos de `duck.json` (Jira y GitHub) y de
  convenciones.
