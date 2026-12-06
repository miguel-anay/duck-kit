---
name: revision
description: Elige quién hace la revisión a ciegas del cambio (pruebas.revision de duck.json) — duck, gentle-ai o auto — y muestra el comando de gentle-ai para cada repo
argument-hint: "[duck | gentle-ai | auto]"
allowed-tools: Bash
disable-model-invocation: true
---

Cambio de revisor. Argumento tal cual lo pasó quien llama: `$ARGUMENTS`.

1. Corré, desde la raíz del proyecto:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/revision.js" $ARGUMENTS
   ```

   Sin argumento solo muestra el valor actual y qué repos corren `adversarial`; no cambia nada.

2. Mostrale a la persona la salida tal cual, incluidos los comandos de `gentle-ai`.

3. **No corras los comandos de `gentle-ai` vos.** El interruptor de gentle-ai es de la persona: duck
   no lo prende ni lo apaga. Si quiere que los corras, que lo pida con sus palabras.

Si el script sale con error, mostrá su mensaje y pará: no edites `duck.json` a mano.
