// Congela el cambio que va a revision (METODO.md §9): los revisores leen esta foto, no el arbol de
// trabajo, que puede seguir cambiando mientras revisan.
//
//   node revision-foto.js [carpeta]                  la rama contra su base
//   node revision-foto.js [carpeta] --desde <sha>    lo que cambio desde una foto anterior (la correccion)
//
// La foto es un commit suelto con todo lo que hay en el repo: lo commiteado, lo que esta en stage, lo
// que no, y los archivos nuevos que git no ignora. Se arma con una copia temporal del indice, asi que el indice
// y el arbol de trabajo de la persona quedan como estaban. Una ref refs/duck/revision/<sha> la deja
// a salvo de git gc. En .claude/estado/revision/<rama>/<carpeta>/<sha12>/ quedan:
//   cambio/   cada archivo cambiado, como esta en la foto (los borrados no estan)
//   base/     esos mismos archivos como estaban en la base (los nuevos no estan)
//   foto.json { carpeta, rama, base, candidato, arbol, archivos: [{ ruta, estado }], fecha }
// El resto del codigo no cambio, y los revisores lo leen del repositorio.
// Cada corrida barre las fotos y las refs de mas de 30 dias, como las anotaciones de pruebas.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { cargar, ramaDe, dirRevision, leerFoto } = require('./config');

// commit-tree pide autor: la foto no es un commit de nadie, y no depende de que git este configurado.
const AUTOR = { GIT_AUTHOR_NAME: 'duck', GIT_AUTHOR_EMAIL: 'duck@localhost', GIT_COMMITTER_NAME: 'duck', GIT_COMMITTER_EMAIL: 'duck@localhost' };

function main(args) {
  const cfg = cargar();
  if (!cfg) return fallar(1, 'Sin .claude/duck.json legible: duck no esta configurado en este proyecto (corre /duck:iniciar).');

  const i = args.indexOf('--desde');
  const desde = i >= 0 ? args[i + 1] : null;
  if (i >= 0 && !desde) return fallar(2, 'Falta el sha despues de --desde.');
  const sueltos = args.filter((_, j) => i < 0 || (j !== i && j !== i + 1));
  const carpetas = cfg.git.carpetas;
  const carpeta = sueltos[0] ?? (carpetas.length === 1 ? carpetas[0] : null);
  if (!carpeta) return fallar(2, `Decí qué repo: revision-foto.js <${carpetas.join(' | ')}>`);
  if (!carpetas.includes(carpeta)) return fallar(2, `${carpeta} no es un repo del proyecto (${carpetas.join(', ')}).`);

  const dir = carpeta === '.' ? cfg.raiz : path.join(cfg.raiz, carpeta);
  const rama = ramaDe(dir);
  if (!rama) return fallar(2, `${dir} no está en una rama.`);
  if ([cfg.git.ramaBase, 'main', 'master'].includes(rama)) return fallar(2, `${rama} es la rama base: la revisión es de una rama de trabajo.`);

  let base;
  if (desde) {
    const anterior = leerFoto(cfg, rama, carpeta, desde);
    if (!anterior) return fallar(2, `No hay una foto ${desde} de ${rama} en ${carpeta}.`);
    base = anterior.candidato;
  } else {
    base = baseDe(dir, cfg.git.ramaBase);
    if (!base) return fallar(2, `No encuentro la base ${cfg.git.ramaBase} (ni origin/${cfg.git.ramaBase}) para comparar.`);
  }

  const { candidato, arbol } = congelar(dir);
  const archivos = cambiados(dir, base, candidato);
  if (!archivos.length) return fallar(2, desde ? 'Nada que revisar: no cambió nada desde esa foto.' : 'Nada que revisar: la rama no cambia nada contra la base.');
  git(dir, ['update-ref', `refs/duck/revision/${candidato}`, candidato]);
  barrer(cfg, dir);

  const salida = path.join(dirRevision(cfg, rama, carpeta), candidato.slice(0, 12));
  fs.rmSync(salida, { recursive: true, force: true });
  for (const { ruta, estado } of archivos) {
    if (estado !== 'D') volcar(dir, candidato, ruta, path.join(salida, 'cambio'));
    if (estado !== 'A') volcar(dir, base, ruta, path.join(salida, 'base'));
  }
  const datos = { carpeta, rama, base, candidato, arbol, archivos, fecha: new Date().toISOString() };
  fs.mkdirSync(salida, { recursive: true });
  fs.writeFileSync(path.join(salida, 'foto.json'), JSON.stringify(datos, null, 2) + '\n');

  const lineas = [
    `Foto: ${salida}`,
    `Candidato: ${candidato.slice(0, 12)} (${carpeta === '.' ? 'el proyecto' : `repo ${carpeta}`}, rama ${rama})`,
    `${desde ? 'Desde la foto' : 'Base'}: ${base.slice(0, 12)}`,
    `Cambio congelado: ${path.join(salida, 'cambio')}`,
    `Esos archivos en la base: ${path.join(salida, 'base')}`,
    `Archivos (${archivos.length}):`,
    ...archivos.slice(0, 200).map(({ ruta, estado }) => `  ${estado} ${ruta}`),
  ];
  if (archivos.length > 200) lineas.push(`  … y ${archivos.length - 200} más (todos en foto.json)`);
  lineas.push('Los revisores leen los archivos cambiados de esas carpetas; el resto del código, del repositorio (no cambió).');
  console.log(lineas.join('\n'));
  return 0;
}

// Todo el repo en un commit suelto, con un indice temporal que parte de HEAD.
function congelar(dir) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'duck-foto-'));
  try {
    const env = { ...process.env, ...AUTOR, GIT_INDEX_FILE: path.join(tmp, 'index') };
    // Una copia del indice real conserva su cache: git solo vuelve a leer lo que cambio, y en un
    // repo grande eso es la diferencia entre segundos y minutos. Sin indice, se parte de HEAD.
    const indice = path.resolve(dir, git(dir, ['rev-parse', '--git-path', 'index']).trim());
    // La copia conserva la fecha del original: git la usa para saber que archivos releer aunque su
    // fecha y tamano no hayan cambiado (racy git). Con la fecha de la copia, un archivo reescrito en
    // el mismo segundo y con el mismo tamano pasaria por limpio y faltaria en la foto.
    if (fs.existsSync(indice)) {
      fs.copyFileSync(indice, env.GIT_INDEX_FILE);
      const { atime, mtime } = fs.statSync(indice);
      fs.utimesSync(env.GIT_INDEX_FILE, atime, mtime);
    } else git(dir, ['read-tree', 'HEAD'], env);
    // .claude/estado es de la maquina, no del cambio, aunque el proyecto no lo ignore.
    git(dir, ['add', '-A'], env);
    git(dir, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', '.claude/estado'], env);
    const arbol = git(dir, ['write-tree'], env).trim();
    const candidato = git(dir, ['commit-tree', arbol, '-p', 'HEAD', '-m', 'duck: revision snapshot'], env).trim();
    return { candidato, arbol };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const VIGENCIA_MS = 30 * 24 * 3600 * 1000;

function barrer(cfg, dir) {
  const limite = Date.now() - VIGENCIA_MS;
  try {
    for (const linea of git(dir, ['for-each-ref', '--format=%(refname) %(committerdate:unix)', 'refs/duck/revision']).split('\n')) {
      const [ref, segundos] = linea.split(' ');
      if (ref && Number(segundos) * 1000 < limite) git(dir, ['update-ref', '-d', ref]);
    }
  } catch {
    /* una ref que no se pudo borrar se barre la proxima vez */
  }
  const raiz = path.join(path.dirname(cfg.dirEstado), 'revision');
  const recorrer = (actual, profundidad) => {
    let nombres = [];
    try {
      nombres = fs.readdirSync(actual);
    } catch {
      return;
    }
    for (const nombre of nombres) {
      const ruta = path.join(actual, nombre);
      try {
        if (profundidad === 2 && fs.statSync(ruta).isDirectory()) {
          if (fs.statSync(ruta).mtimeMs < limite) fs.rmSync(ruta, { recursive: true, force: true });
        } else if (profundidad < 2) recorrer(ruta, profundidad + 1);
      } catch {
        /* otra corrida barre a la vez */
      }
    }
  };
  recorrer(raiz, 0);
}

function cambiados(dir, desde, hasta) {
  const partes = git(dir, ['diff', '--name-status', '--no-renames', '-z', desde, hasta]).split('\0').filter(Boolean);
  const archivos = [];
  for (let j = 0; j + 1 < partes.length; j += 2) archivos.push({ ruta: partes[j + 1], estado: partes[j][0] });
  return archivos.sort((a, b) => (a.ruta < b.ruta ? -1 : 1));
}

function volcar(dir, commit, ruta, destino) {
  const archivo = path.resolve(destino, ruta);
  if (!archivo.startsWith(path.resolve(destino) + path.sep)) return; // una ruta que sale de la foto no se escribe
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  fs.writeFileSync(archivo, execFileSync('git', ['cat-file', 'blob', `${commit}:${ruta}`], { cwd: dir, maxBuffer: 1 << 30 }));
}

function baseDe(dir, base) {
  for (const desde of [`origin/${base}`, base]) {
    try {
      return git(dir, ['merge-base', desde, 'HEAD']).trim();
    } catch {
      /* esa base no existe aca: se prueba la siguiente */
    }
  }
  return null;
}

function git(dir, args, env = process.env) {
  return execFileSync('git', args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
}

function fallar(codigo, texto) {
  console.error(texto);
  return codigo;
}

process.exitCode = main(process.argv.slice(2));
