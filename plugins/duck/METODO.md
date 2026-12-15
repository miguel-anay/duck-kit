# METODO — el flujo de trabajo que duck empaqueta

Este documento es el **método genérico** detrás del plugin: una rama por tarea, una sola puerta
hacia el remoto, tres modos de trabajo y un ticket que sigue al trabajo. Los hooks, los comandos y
las skills de duck existen para hacerlo cumplir. Nada de aquí nombra un proyecto: los valores propios
(clave de Jira, rama base, repositorios, estados) salen de `.claude/duck.json` — ver `README.md`.
Lo propio de cada proyecto (tipos de ticket, plan, reglas de repositorio) va en su archivo de
convenciones, fuera del kit: ver «Adaptar duck a un proyecto» en el `README.md`.

Convenciones del texto: `<base>` es la rama base (`git.ramaBase`), `<CLAVE>` la clave del proyecto
en Jira (`jira.proyecto`).
Con `"tickets": {"proveedor": "github"}` el ticket es un issue de GitHub: lo que cambia está en la
sección 8.

> **Quién manda.** Si el proyecto tiene una regla local que contradice a este método, gana la regla
> local: el método es el punto de partida, no un reglamento por encima del equipo.

## 1. Una rama por tarea

- **Una rama por tarea de Jira**, creada desde `<base>` al día. Dentro, los commits que hagan falta.
- El nombre es `<prefijo>/<CLAVE>-nnn-<slug>`, con prefijo de `git.prefijos` (`feature`, `bugfix`,
  `hotfix`, `spec`) y slug en kebab-case, sin acentos, de pocas palabras.
- **Una clave nombra un solo trabajo.** Si el cambio cruza repositorios, la rama lleva el mismo nombre
  en todos. Si aparece un trabajo distinto, tiene su propia sub-tarea y su propia clave: dos nombres
  de rama bajo una clave rompen la trazabilidad en silencio, y después nadie sabe qué entregó esa clave.
  (`rama-reusada.js` avisa en el momento de crear la rama; `/duck:estado` lo repite como alerta.)
- Un cambio que toca varios repositorios son varios PR unidos por la clave, en orden
  **backend → frontend** (o el que el proyecto fije). Una sola autorización los cubre a todos.

## 2. El cierre: pasos 1 a 11 y una sola puerta

El cierre de una tarea es esta secuencia, igual en los tres modos. **Lo único que cambia entre modos
es dónde está la puerta.**

### Antes de la puerta — todo local, sin pedir permiso

1. **Suite completa de la rama en verde.** Si la tarea toca pantalla, también su test de pantalla
   (sección 10): con él en rojo no se abre el PR.
2. `git fetch origin`.
3. **Integrar `<base>` y volver a probar:** `git rebase origin/<base>` sobre la rama. Es seguro
   porque la rama todavía no está en el remoto; después del push, nunca se rebasa.
4. **Correr la suite completa otra vez, sobre el resultado rebasado.** Es la prueba de integración:
   lo único que prueba lo que de verdad va al PR.
5. Si hay conflicto o algo se pone en rojo: **PARAR y resolverlo en local.** Leer qué aporta el commit
   de `<base>` antes de elegir un lado: el conflicto textual suele ser la punta de uno semántico.
   Volver al paso 4.

**Al remoto no se sale hasta que el paso 4 esté verde.** Entre el rebase y el push puede entrar otra
tarea a `<base>`: por eso `push-sobre-develop-al-dia.js` repite la comprobación en el último instante,
justo antes del primer push de la rama, y bloquea si `origin/<base>` se movió.

### La puerta — una sola vez

6. **Reportar:** qué quedó listo, qué commits trae, contra qué commit de `<base>` se integró, y la
   salida de la suite.
   - **Modo tarea: pedir autorización y parar ahí.**
   - **Modo flujo: no se para.** La puerta ya se cruzó al autorizar la serie; el reporte se da igual
     —breve, uno por tarea— y se sigue al paso 7, merge incluido, aunque las convenciones del proyecto
     pidan «mergealo» (ver «El merge», más abajo).

### Después del sí — corre solo

7. `git push -u origin <rama>`.
8. **PR contra `<base>`** con la plantilla del repositorio.
9. **La firma.** *Un agente reporta evidencia; no confirma.* El agente **nunca** marca por su cuenta la
   casilla de «confirmo el correcto funcionamiento». Dos casos:
   - Si la autorización del paso 6 **confirma** que funciona, se transcribe al PR citando a la persona,
     con nombre y fecha: `Confirmado por <nombre> — <fecha>`.
   - Si la autorización fue solo un «dale», la casilla **queda vacía** y el merge se hace igual.
10. **Merge sobre el PR** —API de GitHub o botón—, con merge commit. **Nunca `git merge` local y nunca
    `git push origin <base>`:** el merge local necesitaría justo ese push, así que no hay excepción.
    (`guard-git.js` lo hace cumplir; `mergear-pr.js` es la vía por la API, y se niega si la base del PR
    no es `<base>`, si el head cambió desde que se verificó, si algún check no terminó en éxito o
    `skipped`, si el status del commit no es verde o si la API no devolvió los checks.
    El agente lo corre solo en modo flujo; en modo tarea, con `--a-pedido` y solo después del
    «mergealo» del dueño para ese PR. `guard-git.js` niega el resto, y `gh pr merge` siempre.)
11. **Borrar la rama local**, que ya cumplió:

    ```bash
    git fetch origin --prune        # --prune limpia también la referencia remota si GitHub ya la borró
    git switch <base>
    git merge --ff-only origin/<base>
    git branch -d <rama>
    ```

    Tres condiciones, ninguna opcional:

    - **`-d`, nunca `-D`.** `-d` se niega si la rama no está mergeada, y esa negativa es la red de
      seguridad. **Si se niega, PARAR e investigar:** jamás forzar. (`guard-git.js` bloquea `-D`.)
    - **`fetch` y `<base>` al día primero.** Con `<base>` local atrasado, git no ve el merge y `-d`
      rechaza una rama que sí está mergeada. El `--ff-only` se niega si `<base>` local divergió, en vez
      de inventar un merge.
    - **No estar parado en la rama que se borra.** Por eso el `switch` antes, que además deja el árbol
      listo para la tarea siguiente.

    Esto vale **porque los PR se mergean con merge commit**, no con squash: los commits de la rama quedan
    literalmente en la historia de `<base>` y `-d` puede comprobarlo. Si el proyecto cambia a squash
    merge, `-d` pasará a rechazar siempre y este paso hay que repensarlo — **no** convertirlo en `-D`.

    La rama **remota** no se borra a mano: la borra GitHub al mergear, si el repo tiene prendida la opción
    *Automatically delete head branches* (`delete_branch_on_merge`). `/duck:iniciar` avisa en qué repos
    está apagada.

    Si la rama está abierta en otro `git worktree`, git se niega a borrarla. Es correcto: se elimina el
    worktree primero.

## 3. Tres modos de trabajo

### Modo tarea (el de por defecto)

Una puerta por tarea: se llega al paso 6, se reporta y se espera. Es el modo si nadie dijo otra cosa.

### Modo flujo

Una sola puerta para una serie de tareas. Al autorizarla, el agente **no vuelve a pedir permiso** para
hacer push, abrir el PR ni mergearlo a `<base>` en ninguna tarea de esa serie: corre los pasos 1 a 11 de
cada una, encadena, y recién reporta al final o al primer tropiezo.

- **Se activa diciéndolo**, nombrando las tareas o el conjunto («hacé la 640, 641 y 642 en flujo»,
  «hacelas todas de corrido»). No se infiere de que haya varias tareas pendientes, y **no se hereda**:
  termina con la serie, y la conversación siguiente vuelve a modo tarea. (`/duck:tomar <historia>` es
  esa activación: nombrar la historia nombra la serie.)
- **Lo activa la persona, nunca el agente.** `modo-elegido.js` marca el modo en el estado de la sesión
  cuando la persona elige *Modo flujo* en la pregunta de `/duck:tomar`, o escribe `flujo` como argumento
  de ese comando, y deja al lado la autorización (`flujoAutorizado`). Un `"modo": "flujo"` sin ella no
  vale: `guard-git.js` no lo toma por flujo. `guard-modo.js` deniega que el agente lo escriba con Write
  o Edit, y después de cada comando mira cómo quedó el archivo: si dice flujo sin autorización, lo
  devuelve a tarea y avisa. Volver a modo tarea sí lo hace el agente, y es de una sola vía: al salir
  del flujo la autorización se retira, y lo que haga falta mergear después se pide.
- **La serie termina con la bitácora del plan.** Si la historia tiene plan (`odd.diseno`, o el documento
  de feature versionado), el último paso de la serie es un PR en el repositorio de docs que anota en el
  plan lo que la serie hizo. Lleva la clave de la historia, no la finaliza y no necesita un issue propio:
  lo cubre la misma autorización. El modo tarea se devuelve **después** de mergear ese PR, no al cerrar
  la última sub-tarea.
- **Un PR de plan, de spec o de bitácora nunca crea un issue**, ni propio ni para juntar varias
  historias. Lleva la clave de la historia que toca y la nombra con una referencia, nunca con un cierre:
  a una historia la cierra una persona.
  - Si toca **una** historia: la rama lleva su clave (`<prefijo>/<clave>-plan`, `<prefijo>/<clave>-bitacora`).
  - Si un mismo cambio toca los planes de **varias** historias que comparten archivo: un solo PR. La rama
    lleva la clave de una de ellas, la primera que tomó la sesión, y el cuerpo nombra a **todas**, una
    referencia por historia.
  - Si los planes de varias historias no comparten archivos: un PR por historia.
- **Cada tarea corre la secuencia entera**, sin recortes: rebase sobre `<base>`, suite completa en verde,
  y el test de pantalla cuando toca pantalla (sección 10). El flujo quita la puerta, no los pasos.
- **Entre una tarea y la siguiente:** `git fetch origin`, rama nueva desde `<base>` al día (con `DUCK_MODO=flujo` delante del `git switch -c`: la serie ya fue elegida), y revisar qué
  entregó el otro carril. Encadenar sobre una base vieja es la forma más barata de romper dos tareas en
  vez de una.

**Qué detiene un flujo, sin excepción.** Al primero de estos el agente para y reporta; no sigue a la
tarea siguiente:

- Cualquier cosa en rojo: suite, lint, CI, o una captura que no prueba lo que dice probar.
- Un conflicto de rebase, o un `git branch -d` que se niega. Jamás se fuerza con `-D`.
- Una decisión que cambia el contrato de lo acordado, o un supuesto que resultó falso.
- Algo que el flujo no cubre (ver abajo).

**Qué NO cubre el modo flujo**, aunque esté activo:

- **Marcar la casilla de confirmación del PR.** Sigue siendo de una persona (paso 9).
- **Publicar texto en Jira**, con una excepción: el comentario de evidencia de cierre (sección 5).
  Descripciones, alcance y cualquier otro comentario necesitan pedido explícito.
- **Cualquier operación remota** fuera de los repositorios de la serie: desplegar, tocar una base
  compartida, correr algo en un servidor.
- **La rama de producción** (`main`, por ejemplo). El flujo llega hasta `<base>` y ahí termina.

### Modo spike: probar antes de comprometer

Para ver si algo es lo que se quiere **antes** de que exista en Jira o en el remoto. No tiene puerta
porque no llega a la secuencia de pasos 1 a 11.

- **Se activa diciéndolo** («hacelo en spike», «probalo primero»). No se infiere y no se hereda.
  (`/duck:spike <tema> <repos>` lo prepara.)
- **Rama local `spike/<tema>`, sin clave de Jira** en el nombre ni en los commits. Una clave inventada
  choca después con la real.
- **Nada remoto:** ni push, ni PR, ni merge. **Nada en Jira:** ni crear, ni transicionar, ni comentar.
  (`guard-spike.js` lo hace cumplir mientras la sesión está en spike.)
- **Se verifica lo que haga falta para juzgarlo:** tests, stack levantado, capturas.
- **Termina cuando la persona dice «es lo que quiero».** Entonces: (1) borrador de los tickets, que se
  publican con su autorización; (2) el código pasa a `feature/<CLAVE>-…` o `bugfix/<CLAVE>-…` desde
  `<base>` al día, con commits que llevan la clave (`/duck:tomar <clave> desde-spike`); (3) sigue el
  cierre normal, en modo tarea o flujo. **Si dice que no**, se borra la rama y en Jira no quedó nada.
- **El costo:** mientras dura, el otro carril no ve en Jira que eso está en curso. Para un spike corto no
  importa; si se alarga, avisar (el panel lo marca pasadas 4 horas).

### Lo que esta regla no puede prometer

Las reglas gobiernan al agente, no al runtime: un clasificador de permisos puede bloquear un merge por
su cuenta aunque la regla lo autorice. Si pasa, no es que el agente ignore la regla — para, lo dice, y
sigue cuando se destrabe.

## 4. El estado en Jira sigue al trabajo, sin preguntar

El ticket refleja dónde está el trabajo de verdad, y lo mueve el agente solo, sin pedir permiso cada vez.

- **Al tomar la tarea → «en proceso».** Antes del primer commit, no después. Es lo que evita que dos
  personas tomen lo mismo: el otro carril mira Jira, no mi terminal.
- **Al mergear el PR → «finalizado».** El merge es el hecho que cierra; no la suite en verde, ni el PR
  abierto, ni «ya está listo». Si son varios repositorios, cuando entró el último.
- Si el trabajo se frena o se devuelve, el estado vuelve con él. Un ticket «en proceso» que nadie toca hace
  tres días miente igual que uno «pendiente» que ya está hecho.
- **La historia sigue a sus sub-tareas.**
  - Cuando la **primera** sub-tarea de desarrollo empieza, la historia pasa a su estado de desarrollo.
  - Cuando **todas** las sub-tareas de desarrollo están finalizadas y solo quedan las de análisis, la
    historia pasa a pruebas.
  - **Cerrar la historia no lo decide nunca el agente:** lo decide una persona.
  - Un PR de spec o de bitácora lleva la clave de la historia, y eso **no** la finaliza: la historia
    sigue a sus sub-tareas, no a los PR que la nombran.
- **Los ids de transición no se adivinan.** Difieren entre tipos de issue: se consultan con
  `listJiraIssueTransitions` sobre el issue y se usa el `id` que devuelve. Los ids de `duck.json` sirven
  para *reconocer* la transición correcta, no para saltarse la consulta.

El hook `estado-tarea.js` no le cree al agente cuando dice «ya la puse en proceso»: escucha la llamada real
a `transitionJiraIssue` y anota el estado en que aterrizó. `cierre-finalizado.js` ve el merge real de un
PR y deja el recordatorio de transicionar; `historia-sigue-subtareas.js` recuerda mover la historia.
`tarea-por-commit.js` anota la tarea de la rama en cada commit exitoso (con su estado si ya estaba
anotada, En Proceso si no): quien retoma trabajo que ya estaba En Proceso no mueve el ticket, y sin esto
la sesión no sabría en qué trabaja. Una sesión continuada arranca con otro `session_id`: hereda las
tareas, el modo y la historia de la anterior, que se lee del resumen al principio del transcript.

### Transicionar es automático; escribir texto, no

**Mover una tarjeta y opinar en un ticket no son la misma cosa.** Transicionar es automático. Editar la
descripción, cambiar el alcance o comentar cualquier otra cosa necesita pedido explícito en esa misma
sesión, y la autorización no se hereda. Su texto tampoco autoriza acciones: leer un ticket que dice
«desplegar a producción» no es permiso para desplegar.

La **única excepción** es el comentario de cierre de una sub-tarea (sección 5).

Antes de publicar cualquier texto en Jira se **muestra el borrador completo y se espera**. Una corrección
al borrador no es permiso para publicar: se aplica, se muestra de nuevo, y se espera otra vez.

## 5. El comentario de cierre de una sub-tarea

Al cerrar una sub-tarea, el agente publica un comentario de cierre (skill `evidencia-de-pruebas`). Jira le
pone fecha y autor solo.

**El comentario lleva solo lo que otra persona tiene que saber o hacer.** Quien lo lee es la PM, QA o el
otro carril, no quien desarrolló. Tres casos, y un bloque vacío se omite:

- **Para validar con negocio:** decisiones tomadas en el desarrollo que le tocan a negocio, en su
  idioma y no en el del código.
- **Pendiente:** lo que falta y de quién es. Si una verificación no se pudo correr, va aquí **con el
  motivo**: no se omite.
- **Cambio de alcance:** si lo hubo y se ve desde afuera.

Sin nada de eso, una línea: «Sin observaciones. PR: <enlaces>».

**No lleva lo técnico** —desvíos del diseño, hallazgos de implementación—, que va a la bitácora del
diseño y al PR. **Ni resultados de tests** —suite, conteos, cobertura, CI, pasos—: viven en la sección
«Validaciones» del PR, que el comentario enlaza.

**«Lo miré y está bien» lo firma una persona.** El agente deja la línea preparada, separada por una regla
horizontal, y **vacía**: no la completa nunca, igual que la casilla del paso 9. Lo mismo vale para
cualquier etiqueta que signifique «una persona lo vio»: si la pudiera poner un agente, no significaría nada.

## 6. Qué hace cumplir cada pieza

| Regla | Pieza |
|---|---|
| No `push` a `<base>` (salvo el primero, con el remoto sin `<base>`), no `merge` local, no `git branch -D`, no `mergear-pr.js` fuera del modo flujo sin `--a-pedido`, no `gh pr merge` | `guard-git.js` (deniega) |
| Primer push con la base atrasada: rebase antes | `push-sobre-develop-al-dia.js` (deniega; avisa si ya estaba publicada) |
| Ninguna rama de trabajo sale sin su issue; el PR lo referencia | `push-con-issue.js` (deniega el push y `gh pr create`; avisa si la rama ya estaba publicada) |
| Una clave, una rama (mismo nombre en todos los repos) | `rama-reusada.js` (avisa) |
| Spike sin remoto, sin Jira, sin clave | `guard-spike.js` (deniega mientras la sesión está en spike) |
| El plan mira el código antes de proponer: sección `## Lo que ya existe` | `plan-con-existente.js` (deniega escribir el plan sin ella) |
| Toda rama de trabajo pasa por `/duck:tomar`, que pregunta tarea o flujo | `guard-sin-clave.js` (deniega la rama de `git.prefijos` sin clave o sin `DUCK_MODO`) |
| El estado de Jira es un hecho, no una promesa | `estado-tarea.js`, `cierre-finalizado.js` |
| La historia sigue a sus sub-tareas | `historia-sigue-subtareas.js` (recuerda) |
| El panel se pide solo al cerrar una tarea | `panel-al-cerrar.js` |
| Qué quedó abierto al arrancar | `sesion-inicio.js` |
| Merge por la API con chequeos | `mergear-pr.js` |
| El modo flujo lo activa la persona, no el agente | `modo-elegido.js` lo marca con su elección y deja la autorización; `guard-modo.js` deniega escribirlo a mano y devuelve a tarea un flujo sin autorización; `guard-git.js` solo mergea con el flujo autorizado |
| ODD escribe su documento fuera de los repos y delega en duck | `sesion-inicio.js` (inyecta la regla si `odd.tareas` está) |
| Qué agentes de pruebas corre cada repositorio, y quién revisa | `sesion-inicio.js` (lo dice al arrancar) |
| Una rama no sale sin que alguien sepa qué pruebas le faltaron | `pruebas-anota.js` anota cada agente lanzado; `push-con-pruebas.js` **avisa** en el push, no bloquea |

Los guardias fallan **abiertos**: un JSON ilegible, un estado que no se puede leer o una excepción dejan pasar
el comando. Pero no en silencio: si un guardia no pudo revisar (una excepción, `gh` o el remoto sin
responder), la persona ve un aviso que lo dice. Comparan el texto literal del comando, así que lo que se ofusca de verdad (variables, scripts
ajenos) no se detecta: son una red, no un sandbox.

## 7. Convivencia con ODD de gentle-ai

duck y gentle-ai no son rivales: cubren capas distintas, y duck funciona con gentle-ai o sin él. Esta
sección dice quién manda en cada punto donde los dos tienen algo que decir, para que no choquen.

gentle-ai trae **ODD** (Organic Driven Development) como flujo por defecto: el trabajo chico va inline, el
grande lleva un documento de feature (`odd/tasks/<feature>.md` + espejo en Engram) con `## Specs`,
`## Tasks` y `## Log`, y test-first cuando hay un test que se puede correr. **ODD dice *cómo* se ejecuta
una tarea; duck dice *dónde vive* el trabajo y *cómo sale* al remoto.**

**Dos documentos, dos roles, y ninguno reemplaza al otro:**

| | Diseño de la historia (`odd.diseno`) | Documento de ODD (`odd.tareas`) |
|---|---|---|
| Qué es | El contrato: qué se decidió y por qué | La bitácora de ejecución: qué tarea va, qué commit, qué test dio rojo, dónde retomar |
| Quién lo lee | El equipo y el otro carril | Quien ejecuta, y su sesión siguiente |
| Dónde | En el repo de docs, versionado | En la raíz del proyecto, **fuera de todo repo**, sin versionar; espejo en Engram |
| Qué pasa al cerrar | Queda | Se descarta |

Una decisión que cambia el plan se escribe **también** en la Bitácora del diseño: si solo queda en el
documento de ODD, el otro carril no la ve.

| ODD pide | Con duck es |
|---|---|
| `odd/tasks/` relativo al cwd | Ruta **absoluta** en la raíz. ODD resuelve desde el cwd, y una sesión abierta dentro de un repo lo crearía versionado. |
| `<feature>` | La clave de la historia; en un spike, `spike-<tema>`. |
| Rama propia si se está en la base | La crea `/duck:tomar`, con la clave. ODD no crea la suya. |
| Estrategia de entrega (cadena de PR pasadas ~400 líneas) | `single-pr`: la rama y el PR los define el modo activo. |
| Commits por unidad de trabajo | Igual, dentro de la rama de la tarea. Push, PR y merge siguen la sección 2. |
| Delegar a explorador / writer / verificador | ODD decide **cuándo**; duck, **a quién**: `duck:explorador`, `duck:escritor`, `duck:verificador`, y `duck:analista` para decidir el enfoque. |
| Test-first si hay un test que corre | Igual. Lo aplica también `duck:escritor`. |
| Verificador independiente (ODD lo pide solo para un cambio de alto riesgo) | Es `duck:verificador`, una sola vez: no se lanza otro además. Sin esa exigencia, lo que el método pide siempre es la suite en verde del cierre (sección 2), no un verificador por cambio. |
| Revisión nativa (RDD: hasta cuatro revisores, según el riesgo que da `gentle-ai review assess`) | Corre sobre el cambio ya terminado, así que va **después** de `duck:propiedades` y `duck:fuzz`, cuyos arreglos cambian el código. Si el cambio va a pasar por ella, `duck:adversario` no se lanza: es la misma lectura a ciegas. Si no le toca o la persona la declina, el adversarial corre como diga `pruebas`. |
| Judgment Day (dos jueces a ciegas, `jd-judge-a` y `jd-judge-b`) | Corre solo cuando alguien lo pide y mira también seguridad, rendimiento y estándares. Si corrió sobre ese mismo cambio, `duck:adversario` no se lanza. Nunca los dos. |
| Quién hace la revisión a ciegas | Lo elige cada proyecto en `pruebas.revision` de `duck.json`: `duck`, `gentle-ai` o `auto` (sección 9). Las dos filas de arriba describen `auto`. |
| Memoria entre sesiones (Engram) | Guarda decisiones, descubrimientos y el espejo del documento de ODD. En qué tarea y rama está la sesión lo guarda duck en `.claude/estado/`, que es lo único que leen los hooks. Ninguna reemplaza a la otra: el estado de una tarea no se guarda en Engram, y una decisión no se busca en `.claude/estado/`. |

**Variante de un solo documento (`odd.versionado: true`):** hay proyectos que no separan los dos
roles: su documento de feature *es* el plan, vive versionado en el repo de docs con un nombre propio
(por slug, no por clave) y se archiva al cerrar. Ahí `odd.tareas` apunta a esa carpeta (`doc/odd/tasks`),
`odd.diseno` queda en `null`, y el hook dice «versionado, nombre según las convenciones, se archiva»
en lugar de «local y sin versionar», sin imponer `single-pr`: la entrega la decide el proyecto. La
delegación en los agentes de duck y la rama de `/duck:tomar` no cambian.

**Red local:** si el proyecto tiene varios repos, agregar `odd/` al `.git/info/exclude` de cada uno
(local, no versionado) por si el documento cae dentro de uno. Con `odd.versionado`, nunca en el repo de
docs que contiene `odd.tareas`: ahí el documento se versiona.

**Por qué un hook y no el `CLAUDE.md` global:** gentle-ai reescribe sus bloques del `CLAUDE.md` global
en cada sync. `sesion-inicio.js` inyecta esta regla en cada sesión mientras `odd.tareas` esté definido.
Sin esa clave, duck no dice nada y ODD corre tal cual. Es una instrucción, no un guardia: nada bloquea
escribir en otra ruta.

## 8. Con GitHub en vez de Jira

Con `"tickets": {"proveedor": "github"}` el método es el mismo —una rama por tarea, una sola puerta, el
estado sigue al trabajo—, pero cada pieza sigue la convención de GitHub (la `gestion-github.md` del
proyecto, si la hay), no una traducción de Jira. Lo que no aparece acá queda igual.

**Dónde vive una HU.** Una HU cuyo código toca un solo repo vive en **ese** repo. Solo la que cruza
varios repos vive en el repo de documentación, con un sub-issue por repo destino. Una HU de un solo
repo puesta en el de docs obliga a referenciarla entre repos en cada PR sin ganar nada. El repo de docs
sigue siendo el lugar de lo que cruza proyectos: propuestas, ADR y runbooks.

**Un PR de plan o de bitácora que toca varias HU.** No se crea un `Task` para juntarlas: en GitHub un
issue tiene un solo padre, así que ese issue colgaría de una HU y las demás no lo verían. Va un solo PR
cuando los planes comparten archivo, con la rama de una de ellas (`docs/148-plan`) y una línea
`Refs owner/repo#N` completa por cada HU en el cuerpo: cada mención deja la marca «mentioned this» en
la línea de tiempo de esa HU, aunque viva en otro repo. Siempre `Refs`, nunca `Closes`. Si la sesión
tiene varias HU anotadas y el cuerpo no nombra a alguna, `push-con-issue.js` lo avisa al abrir el PR; no
lo bloquea, porque ese PR puede no tocarla. El aviso conoce las HU que figuran en el estado de la sesión,
que es lo que escribe `/duck:estado`.

**La bitácora del plan cuando la HU vive en otro repo.** La rama del repo de docs lleva el número de la
HU (`docs/96-bitacora`), y el cuerpo del PR la nombra completa (`Refs owner/repo#96`): un `#96` suelto
enlazaría el issue 96 del repo de docs. `push-con-issue.js` busca primero ese número en el repo de la
rama; si ahí no existe y es el de la HU de la sesión en otro repo del proyecto, la deja salir. Un issue
del repo de docs con ese número que sí existe manda, aunque esté cerrado. Al mergearlo,
`cierre-finalizado.js` reconoce el mismo caso y no manda nada a Done: un PR de bitácora no finaliza la
HU ni ningún issue del repo de docs.

**Tickets y claves.** La HU es un issue de tipo `Feature` o `Bug`; las tareas son sub-issues `Task` solo
cuando una tiene su propio PR, otro repo u otra persona. Una HU de varios repos vive en el repo de
documentación, con un sub-issue por repo destino; la de un solo repo vive en ese repo. La clave es `#N` (u `owner/repo#N` fuera del repo);
duck la guarda como `owner/repo#N` en minúsculas. El tipo va en el issue type, no en etiquetas.
Un issue que pertenece a una HU (una `Task` por repo, o un `Bug` con su propio PR hallado al trabajarla)
lleva en su cuerpo la línea `Part of: <owner/repo#N de la HU>`: `issue-padre.js` lo cuelga como sub-issue
al crearlo. `Related:` es solo texto y no enlaza: relacionado no es hijo.

**Ramas, commits y PR (secciones 1 y 2).** Trunk-based: `<base>` es `main`. La rama es
`<prefijo>/N-<slug>` —`feat/`, `fix/`, que tienen que estar en `git.prefijos` para que los hooks
reconozcan la rama— con el número del issue que entrega: en
una HU de varios repos, el de **su** sub-issue en cada repo. El cuerpo de cada commit termina con
`Refs #N`. El título del PR es un Conventional Commit terminado en el `(#N)` de la HU. `Closes #N` solo en
el PR que termina el issue o su sub-issue; un PR parcial lleva `Refs #N`. `push-con-issue.js` lo hace cumplir: sin `#N` en la
rama, o con un issue inexistente, cerrado o un `Task` sin HU, el push se deniega; sin `Closes #N` o `Refs #N` en el cuerpo, `gh pr create` también.

**El merge (paso 10).** Un agente no mergea su propio PR salvo que el dueño lo pida **para ese PR**
(«mergealo»). En modo tarea, la autorización del paso 6 lo cubre solo si lo dice; un «dale» sin merge
deja el PR en In Review, esperando revisión. En modo flujo, la serie se autoriza nombrando también el
merge. Con el CI en rojo no se mergea nunca, ni con el OK del dueño (`mergear-pr.js` ya lo comprueba).
**Precedencia con las convenciones del proyecto:** en modo flujo autorizado, para los PRs de la serie
tomada (la bitácora del plan incluida), la autorización del flujo **es** el «mergealo». Una regla del
proyecto del tipo «el agente no mergea sin que el dueño escriba mergealo» vale para el modo tarea y para
cualquier PR que no es de la serie; no frena la serie. `modo-elegido.js` lo recuerda en una línea al
elegir modo flujo cuando las convenciones tienen una regla así.
Como `<base>` es `main`, «la rama de producción» del modo flujo es la misma troncal: el flujo llega a
`main` por PR y no hay otra rama más allá.

**El estado (sección 4).** Es la opción del campo Status del Project (`github.estados` en `duck.json`), y
se fija directo con `node "${CLAUDE_PLUGIN_ROOT}/scripts/ticket.js" mover <clave> <estado>`: no hay ids de
transición que consultar. Siempre por ahí, nunca con `gh project item-edit`: los hooks leen la línea
`Issue (owner/repo#N) movido a (<opción>)` que imprime.

| Momento | Estado |
|---|---|
| Al tomar la tarea | `enProceso` (In Progress) |
| Al abrir el PR | `enRevision` (In Review). Lo mueve `pr-a-revision.js` cuando el agente corre `gh pr create`, solo para los issues que el PR cierra (`Closes #N`); un PR parcial (`Refs #N`) no mueve nada. Para un PR abierto por una persona, el workflow «Pull request linked to issue» del Project, con Status en In Review, mueve el issue que el PR cierra (`Closes #N`) |
| Al mergear | `finalizado` (Done). **Releé antes** con `ticket.js ver`: `Closes #N` y el workflow del Project pueden haberlo movido ya |
| Lo frena algo externo | `bloqueado` (Blocked), que reemplaza al prefijo `[BLOQ]`. El motivo va en un comentario, que es texto: borrador, mostrarlo y esperar el OK |
| La HU | `enProceso` con su primer sub-issue; `pruebas` (Testing) cuando todos sus sub-issues están cerrados, como la historia en Pruebas de Jira; `finalizado` (Done) lo pone una persona cuando la prueba, nunca el agente. Un issue sin sub-issues pasa a Done al mergear, como una sub-tarea |

**Convivencia con `/tbd`.** `/tbd` mueve las mismas tarjetas y crea los issues. Antes de cada escritura se
lee el estado actual, y lo que ya está donde va no se mueve otra vez. duck no crea ni cierra issues, ni
crea Projects, etiquetas o campos, sin autorización explícita.

**Texto (secciones 4 y 5).** Mover es automático; comentar, no, igual que con Jira. El comentario de cierre
se publica con `gh issue comment` sobre el sub-issue, nunca sobre la HU si tiene sub-issues (skill
`evidencia-de-pruebas`). El issue enlaza, no copia: requisitos y criterios viven en el documento de
feature, y se citan por `S#`.

**Spike.** «Nada en Jira» es «nada en GitHub»: ni crear, ni mover, ni comentar issues.

**Las piezas (sección 6)** son las mismas: `estado-tarea.js`, `historia-sigue-subtareas.js` y
`panel-al-cerrar.js` escuchan `ticket.js mover` en vez de `transitionJiraIssue`, y `cierre-finalizado.js`
ve el merge y recuerda releer y mover a Done. `pr-a-revision.js` ve el `gh pr create` que abrió un PR y
mueve a In Review él mismo los issues que ese PR cierra (un PR parcial, con `Refs #N`, no mueve nada), e `issue-padre.js` cuelga de su HU el issue creado con
`Part of`. `issue-al-project.js` agrega al Project todo issue creado con `gh issue create`: fuera del tablero
un issue no tiene estado y nada lo puede seguir.

- **`duck:analista` no tiene Bash.** Al delegarle con GitHub, pasale en el prompt la salida de `ticket.js ver <clave>` (de la HU y de la sub-tarea) y el cuerpo con `gh issue view <N> -R <owner>/<repo>`.

## 9. Pruebas por repositorio

La suite y `duck:verificador` contestan si el cambio hace lo que pedía la historia. Hay tres tipos de prueba más,
cada uno con su agente, y **cada repositorio elige cuáles corre** en `pruebas` de `duck.json`:

| Tipo | Agente | Qué busca | Qué necesita el repositorio |
|---|---|---|---|
| `adversarial` | `duck:adversario` (con `duck:refutador` y `duck:validador`) | La entrada que rompe el código, el acceso sin permiso, lo que queda cuando algo falla a medias, y los tests que pasan sin probar nada | Nada: solo lee |
| `propiedades` | `duck:propiedades` | Reglas que deben valer para toda entrada generada | Una librería de propiedades ya instalada |
| `fuzz` | `duck:fuzz` | Caídas y cuelgues con entradas aleatorias, en tiempo acotado | Un arnés de fuzzing ya instalado |

```json
"pruebas": {
  "defecto": ["adversarial"],
  "repos": { "api": ["adversarial", "propiedades", "fuzz"], "docs": [] }
}
```

`defecto` vale para el proyecto de un solo repo y para toda carpeta que `repos` no nombre; una lista
vacía apaga las pruebas de ese repositorio. Sin `pruebas`, ninguno corre. `sesion-inicio.js` le dice a
la sesión qué agentes le tocan a cada repositorio, y un cambio corre solo los del suyo.

**Cuándo.** Con el cambio implementado y su suite en verde, antes de empezar el cierre (sección 2), sobre los archivos de código
y de tests del cambio. Una tarea que no toca código no corre ninguno.

**No hace falta en todo cambio.** Con `"cuando": "siempre"` (por defecto), todo cambio de código corre
los agentes de su repositorio. Con `"cuando": "riesgo"`, solo el que toca lo que estos agentes buscan:
validaciones, parseo, cálculos, permisos o datos que entran de afuera. Son dos decisiones, y las toman
dos distintos:

- **Si hay riesgo, lo dice una señal, no quien escribió el código.** `push-con-pruebas.js` mira el
  cambio de la rama: rutas que el proyecto nombró en `pruebas.riesgo`, rutas cuyo nombre lo delata
  (`validators/`, `pagos/`, `auth`…) y código agregado que parsea, valida o arma consultas. Si
  encuentra algo y faltan agentes, avisa y dice el motivo. Es una heurística: lo delicado que no tenga
  un nombre que lo delate se agrega a `pruebas.riesgo`.
- **Qué técnica aplica, lo decide el agente.** Dado que hay riesgo, de los agentes de ese repositorio
  se lanzan los que sirven para lo que cambió, y el reporte dice cuáles no y por qué.

**La revisión adversarial va sobre una foto, y la discute alguien que no escribió el código.** En orden:

1. **Foto.** `node "${CLAUDE_PLUGIN_ROOT}/scripts/revision-foto.js" [repo]` congela el cambio: lo
   commiteado, lo que está en stage, lo que no, y los archivos nuevos, sin tocar el índice ni el árbol
   de trabajo. Un archivo sin seguimiento con nombre de secreto (`.env`, `*.pem`, `*.key`, `id_rsa`…)
   queda afuera y la salida lo nombra; un submódulo se lista, pero no se copia. Deja en `.claude/estado/revision/<rama>/<repo>/<sha>/` cada archivo cambiado (`cambio/`)
   y cómo estaba en la base (`base/`). Los revisores leen de ahí: lo que se siga editando no cambia lo
   que revisan, y el recibo dice exactamente qué se revisó.
2. **Dos adversarios.** El hilo principal lanza `duck:adversario` **dos veces en paralelo**, cada uno
   con la carpeta de la foto y nada de la conversación, para que no hereden los puntos ciegos de quien
   lo escribió.
3. **Refutador.** Los hallazgos de gravedad `Alta` o `Media` van juntos a **un** `duck:refutador`, también
   a ciegas: intenta tumbar cada uno y dice si lo trajo el cambio o ya estaba (`base/`). Los de gravedad
   `Baja` no pasan por él.
4. **Juez.** El hilo principal intenta reproducir cada hallazgo que se sostuvo y deja cada uno en una
   tabla, con el motivo: `aceptado` (es real, lo trajo el cambio y los tests no lo cubrían),
   `rechazado` (falso positivo, o lo controla la infraestructura), `refutado` (lo tumbó el refutador),
   `previo` (ya estaba antes del cambio: no se arregla en esta rama, se anota para seguimiento) o
   `no-concluyente` (falta algo que no se ve desde el código: lo decide la persona).
5. **Una corrección.** Todos los `aceptado` van **juntos** a `duck:escritor`, que escribe primero el test
   de cada uno y después el arreglo. Después, `revision-foto.js [repo] --desde <foto>` fotografía la
   corrección y `duck:validador` la revisa a ciegas: cada hallazgo queda `CORREGIDO` (un test lo cubre
   y fallaba sin el arreglo) o `SIGUE`, y lo que la corrección tocó de más se anota como fuera de alcance.
6. **Una segunda, solo si hace falta.** Si algún hallazgo `SIGUE`, se corrige solo ese, con otra foto
   `--desde` la anterior y otra validación limitada a él. Un hallazgo nuevo que aparezca validando no
   abre otra corrección: va al reporte. No hay tercera: lo que siga fallando queda abierto y se le dice
   a la persona.
7. **Recibo.** `node "${CLAUDE_PLUGIN_ROOT}/scripts/revision-recibo.js" <resultado.json>` registra la
   foto revisada, las fotos de corrección y el veredicto de cada hallazgo (con `resultado` y, si hubo
   segunda, `trasPrimera`). Queda `aprobado` si todo `aceptado` quedó corregido y no hay
   `no-concluyente`; si no, `abierto`. El script rechaza un recibo que no cierra: una foto que no
   existe, una corrección que no es `--desde` la anterior, una segunda corrección sin un hallazgo que
   haya seguido fallando, o una tercera.

**Ninguno de los agentes de pruebas corrige.** Cada fallo aceptado, cada contraejemplo y cada caída va a
`duck:escritor`, que escribe primero el test que lo cubre y después el arreglo. Si el repositorio
tiene `propiedades`, un fallo sobre un validador, un parser o un cálculo se fija como propiedad y no
como ejemplo suelto. `duck:propiedades` y `duck:fuzz` no instalan su herramienta: si falta, devuelven
`blocked` y agregar la dependencia lo decide el proyecto.

**Con gentle-ai instalado: una sola revisión a ciegas por cambio.** La revisión nativa de gentle-ai,
Judgment Day y `duck:adversario` leen a ciegas el mismo código. Quién la hace lo elige el proyecto en
`pruebas.revision`:

| `pruebas.revision` | Quién revisa | Qué pasa con el otro |
|---|---|---|
| `"duck"` | `duck:adversario`, en los repos con `adversarial` | La sesión no inicia la revisión nativa ni Judgment Day. El interruptor de gentle-ai es de la persona (`gentle-ai review mode disable --scope clone`, en cada repo): duck no lo toca. |
| `"gentle-ai"` | La revisión nativa o Judgment Day | El tipo `adversarial` no corre en ningún repo, aunque esté en la lista. |
| `"auto"` (por defecto) | Depende del cambio | Si el cambio va a pasar por gentle-ai, `duck:adversario` no se lanza; si no, corre. |

Se cambia con `/duck:revision duck|gentle-ai|auto`: escribe `pruebas.revision` y muestra, por repo, el comando de gentle-ai que la persona corre.

`duck:propiedades` y `duck:fuzz` corren en los tres casos, y antes de la revisión de gentle-ai: generan
entradas, que es lo que una lectura no hace, y sus arreglos cambian el código que se revisa.

**Lo que se hace cumplir.** `pruebas-anota.js` anota en `.claude/estado/pruebas/` cada agente de
pruebas de duck que se lanza, para la rama de trabajo actual; uno que devolvió `blocked` no se anota,
porque no probó nada. Al hacer push, `push-con-pruebas.js` compara eso con lo que `pruebas` pide para
ese repositorio y **avisa** si falta alguno; el push sigue. No avisa en la rama base ni cuando la rama
solo toca documentación o imágenes. Es un aviso y no un bloqueo por lo que el hook no puede ver:

- Con `revision: "auto"`, la revisión de gentle-ai reemplaza a `duck:adversario`, y ese salto es válido.
- Sabe que el agente corrió. Si fue `duck:adversario`, mira además el recibo de la revisión: avisa si
  no hay, si quedó `abierto` (con los hallazgos que faltan), o si la rama cambió después de revisarla:
  nombra cada archivo que la rama cambia y que no está igual en la foto revisada. Lo que la foto tenía y
  la rama no lleva (un borrador sin commitear) no cuenta, porque no sale con el push.
- De `duck:propiedades` y `duck:fuzz` sabe que corrieron, no que se arregló lo que encontraron.
- Una anotación vale 30 días para esa rama. Si después de correr el agente la rama sumó trabajo nuevo,
  el hook no lo distingue de los commits que arreglan lo que el agente encontró, y no vuelve a avisar.
- Un agente lanzado en segundo plano se anota al lanzarlo, antes de saber si devolvió `blocked`.

**No es la prueba en vivo.** Estos tres corren en local, antes del merge. Probar la aplicación
desplegada es otro paso, después.

## 10. Pantalla: el test E2E se escribe primero

Una tarea que toca pantalla lleva un test de pantalla (E2E, en un navegador real), y lo lleva **dentro
del desarrollo**: vive en el código, se escribe antes que la funcionalidad y va en el mismo PR. Son dos
vueltas, una dentro de la otra:

1. **La vuelta de afuera: el test de pantalla.** Un test E2E por cada `S#` de la historia que tenga un
   flujo visible, y solo su camino principal. Se escribe **desde los Specs del plan**, no desde el
   código: prueba lo que se pidió, no lo que se terminó escribiendo. Se corre y **se ve fallar** antes
   de escribir una línea de la funcionalidad, y es lo último en pasar.
2. **La vuelta de adentro: los tests del repositorio.** Unitarios o de feature, regla por regla, fallando
   primero y pasando después, como siempre. **Los casos borde van acá** (validaciones, cálculos,
   permisos), no en E2E: un test de pantalla es lento y frágil, y uno por cada borde vuelve la suite
   inservible.
3. **Con el test de pantalla en verde se abre el PR**, no antes.

**Lo configura cada proyecto.** duck no impone la herramienta, impone el paso. En `duck.json`, por
repositorio (`"."` si el proyecto es un solo repo):

```json
"pruebas": {
  "e2e": {
    "web": { "comando": "npx playwright test", "tests": "e2e", "pantalla": ["resources/js", ".vue", ".blade.php"] }
  }
}
```

`comando` es cómo se corre; `tests`, dónde viven esos tests; `pantalla`, qué rutas cuentan como pantalla.
Un repositorio sin `comando` no tiene el paso: el agente lo dice en el reporte y sigue con los tests del
repositorio. `sesion-inicio.js` le da a la sesión el comando de cada repositorio.

**Lo que se hace cumplir.** `duck:verificador` corre el test de pantalla como un escalón automático más
y reporta su salida. Al hacer push, `push-con-pruebas.js` **avisa** si la rama toca un archivo de
`pantalla` y no agrega ni cambia ninguno de `tests`; no bloquea, porque un cambio de pantalla puede no
alterar ningún flujo. Sin `tests` o sin `pantalla` configurados, ese aviso no existe.

**No es la prueba humana.** El test de pantalla es desarrollo. La historia en pruebas (`Testing` en
GitHub, `historiaPruebas` en Jira) sigue siendo una persona usando lo desplegado, y que pase el E2E no
la reemplaza ni la adelanta: la firma la pone una persona, nunca el agente (sección 4).

## 11. Code Mode

Code Mode (experimental en Claude Code) cambia las herramientas sueltas por una sola, `REPL`, donde el
agente escribe JavaScript que llama a las demás. Duck funciona igual con y sin Code Mode, así que es
una elección por sesión, no una configuración del proyecto.

**Cómo se elige.** Con la variable de entorno al abrir la sesión, nunca en `settings.json`, para que
cada sesión decida:

```bash
claude                                          # sin Code Mode
CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 claude     # con Code Mode (pide confirmación al abrir)
```

Un alias del shell, por ejemplo `alias claude-cm='CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 claude'`, evita
escribirla. Con `claude -p` la variable va en el bloque `env` de `--settings`:
`claude -p "..." --settings '{"env":{"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE":"1"}}'`.

**Qué se comprobó** (Claude Code 2.1.339, en un proyecto con `.claude/duck.json`):

- Un comando de shell que corre dentro del REPL pasa por los hooks `PreToolUse` y `PostToolUse` de
  `Bash`, igual que sin Code Mode. `cd 'app' && git switch -c feat/x` sin tarea tomada se bloquea con el
  mismo mensaje de `guard-sin-clave.js`.
- Los sub-agentes reciben `REPL` solos y, desde ahí, solo alcanzan las herramientas de su `tools:`.
  `duck:adversario` sigue sin poder correr comandos ("Bash tool is not available in this REPL
  context"), así que los agentes de duck no cambian.

**Qué se pierde.** Una sesión con Code Mode no tiene Chrome, Remote Control ni uso de la computadora:
solo terminal. Una historia que pide probar en el navegador va en una sesión sin Code Mode.
