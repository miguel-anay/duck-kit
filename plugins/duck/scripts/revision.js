// Quien hace la revision a ciegas del cambio: `pruebas.revision` de duck.json, en un solo comando.
//
//   node revision.js                      muestra el valor actual y que repos corren adversarial
//   node revision.js duck|gentle-ai|auto  lo cambia y deja el resto de duck.json como estaba
//
// El interruptor de gentle-ai es de la persona (METODO.md §9): este script nunca lo toca. Solo
// imprime, por cada repo del proyecto, el comando exacto que lo deja en linea con lo elegido.

const fs = require('fs');
const path = require('path');
const { cargar, revisionDe, pruebasDe } = require('./config');

const VALORES = ['duck', 'gentle-ai', 'auto'];

function main(argumento) {
  const cfg = cargar();
  if (!cfg) {
    console.error('Sin .claude/duck.json legible: duck no esta configurado en este proyecto (corre /duck:iniciar).');
    return 1;
  }

  const repos = cfg.git.carpetas.map((carpeta) => ({ carpeta, ruta: carpeta === '.' ? cfg.raiz : path.join(cfg.raiz, carpeta) }));
  const conAdversarial = (c) => repos.filter((r) => pruebasDe(c, r.carpeta).includes('adversarial')).map((r) => r.carpeta);

  if (!argumento) {
    const lista = conAdversarial(cfg);
    console.log(`Revisión: ${revisionDe(cfg)}`);
    console.log(`Repos con adversarial: ${lista.length ? lista.join(', ') : 'ninguno'}`);
    return 0;
  }

  const valor = String(argumento).trim().toLowerCase();
  if (!VALORES.includes(valor)) {
    console.error(`Valor desconocido: ${argumento}. Uso: revision.js [duck | gentle-ai | auto]`);
    return 2;
  }

  const archivo = path.join(cfg.raiz, '.claude', 'duck.json');
  const crudo = JSON.parse(fs.readFileSync(archivo, 'utf8').replace(/^﻿/, ''));
  const pruebas = crudo.pruebas && typeof crudo.pruebas === 'object' && !Array.isArray(crudo.pruebas) ? crudo.pruebas : {};
  crudo.pruebas = { ...pruebas, revision: valor };
  const temporal = `${archivo}.${process.pid}.tmp`;
  fs.writeFileSync(temporal, JSON.stringify(crudo, null, 2) + '\n');
  fs.renameSync(temporal, archivo);

  const nuevo = { ...cfg, pruebas: { ...cfg.pruebas, revision: valor } };
  console.log(`Revisión: ${valor} (guardado en .claude/duck.json)`);
  if (valor === 'duck' && !conAdversarial(nuevo).length) {
    console.log('Aviso: Ningún repo tiene `adversarial` en `pruebas`: con `duck`, nadie revisa a ciegas el cambio.');
  }
  if (valor === 'gentle-ai') console.log('duck:adversario no corre en ningún repo mientras siga así.');

  const accion = valor === 'duck' ? 'disable' : 'enable';
  const motivo =
    valor === 'duck'
      ? 'Para que gentle-ai no pida revisión (y no frene el modo flujo), corre vos en cada repo:'
      : 'Si antes apagaste gentle-ai en estos repos, volvé a prenderlo con:';
  console.log(`\n${motivo}`);
  for (const { ruta } of repos) console.log(`gentle-ai review mode ${accion} --scope clone --cwd ${ruta}`);
  return 0;
}

process.exitCode = main(process.argv[2]);
