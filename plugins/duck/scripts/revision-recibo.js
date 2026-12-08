// Registra como termino la revision a ciegas de un cambio (METODO.md §9): que foto se reviso, que
// paso con cada hallazgo y sobre que arbol quedo. push-con-pruebas.js lo lee al hacer push.
//
//   node revision-recibo.js <resultado.json>     (o el JSON por la entrada estandar)
//
//   { "carpeta": ".",                       el repo; se puede omitir si el proyecto tiene uno solo
//     "candidato": "<sha de la foto>",      la que se reviso (revision-foto.js)
//     "correcciones": ["<sha>", "<sha>"],   fotos --desde de cada correccion, en orden: dos como mucho
//     "hallazgos": [{ "id": "H1", "ruta": "src/a.js:12", "gravedad": "Alta|Media|Baja",
//                     "veredicto": "aceptado|rechazado|refutado|previo|no-concluyente",
//                     "motivo": "...",
//                     "trasPrimera": "corregido|sigue",   si hubo segunda correccion
//                     "resultado": "corregido|sigue" }] } solo los aceptados, cuando hubo correccion
//                                                          (con dos, trasPrimera corregido alcanza)
//
// Queda aprobado cuando todo hallazgo aceptado tiene su correccion validada y ninguno es
// no-concluyente (eso lo decide la persona). Un hallazgo previo no bloquea: es seguimiento.
// Un recibo invalido no se escribe.

const fs = require('fs');
const path = require('path');
const { cargar, ramaDe, dirRevision, leerFoto } = require('./config');

const VEREDICTOS = ['aceptado', 'rechazado', 'refutado', 'previo', 'no-concluyente'];
const RESULTADOS = ['corregido', 'sigue'];

function main(args) {
  const cfg = cargar();
  if (!cfg) return fallar(1, 'Sin .claude/duck.json legible: duck no esta configurado en este proyecto (corre /duck:iniciar).');

  let datos;
  try {
    datos = JSON.parse(args[0] ? fs.readFileSync(args[0], 'utf8') : fs.readFileSync(0, 'utf8'));
  } catch (e) {
    return fallar(2, `El resultado no es JSON legible: ${e.message}`);
  }

  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return fallar(2, 'El resultado va como un objeto JSON: { candidato, hallazgos, ... }.');

  const carpetas = cfg.git.carpetas;
  const carpeta = datos.carpeta ?? (carpetas.length === 1 ? carpetas[0] : null);
  if (!carpetas.includes(carpeta)) return fallar(2, `Falta "carpeta", o no es un repo del proyecto (${carpetas.join(', ')}).`);
  const rama = ramaDe(carpeta === '.' ? cfg.raiz : path.join(cfg.raiz, carpeta));
  if (!rama) return fallar(2, 'El repo no está en una rama.');

  const foto = leerFoto(cfg, rama, carpeta, datos.candidato);
  if (!foto) return fallar(2, `No hay una foto ${datos.candidato} de ${rama}: sacala con revision-foto.js antes de revisar.`);

  const correcciones = datos.correcciones ?? [];
  if (!Array.isArray(correcciones)) return fallar(2, '"correcciones" va como lista de shas.');
  if (correcciones.length > 2) return fallar(2, 'Una corrección, y una segunda solo para lo que siguió fallando: no hay tercera.');
  let anterior = foto;
  const fotos = [];
  for (const sha of correcciones) {
    const f = leerFoto(cfg, rama, carpeta, sha);
    if (!f) return fallar(2, `No hay una foto ${sha} de ${rama}.`);
    if (f.base !== anterior.candidato) return fallar(2, `La foto ${sha} no es la corrección de ${anterior.candidato.slice(0, 12)}: sacala con --desde.`);
    fotos.push(f);
    anterior = f;
  }

  const hallazgos = datos.hallazgos;
  if (!Array.isArray(hallazgos)) return fallar(2, '"hallazgos" va como lista (vacía si no hubo ninguno).');
  for (const h of hallazgos) {
    const id = h && h.id;
    if (!id || typeof h.motivo !== 'string' || !h.motivo.trim()) return fallar(2, `Cada hallazgo lleva "id" y "motivo": ${JSON.stringify(h)}`);
    if (!VEREDICTOS.includes(h.veredicto)) return fallar(2, `${id}: el veredicto es uno de ${VEREDICTOS.join(', ')}.`);
    for (const campo of ['resultado', 'trasPrimera']) {
      if (h[campo] !== undefined && !RESULTADOS.includes(h[campo])) return fallar(2, `${id}: "${campo}" es corregido o sigue.`);
    }
  }
  if (fotos.length === 2 && !hallazgos.some((h) => h.veredicto === 'aceptado' && h.trasPrimera === 'sigue')) {
    return fallar(2, 'Hubo segunda corrección, pero ningún hallazgo aceptado figura con "trasPrimera": "sigue": la segunda es solo para lo que siguió fallando.');
  }

  // Con dos correcciones, lo que la primera ya dejo corregido cuenta aunque no se repita en resultado.
  const final = (h) => h.resultado ?? (fotos.length === 2 && h.trasPrimera === 'corregido' ? 'corregido' : undefined);
  const aceptados = hallazgos.filter((h) => h.veredicto === 'aceptado');
  const abiertos = aceptados.filter((h) => !fotos.length || final(h) !== 'corregido');
  const dudosos = hallazgos.filter((h) => h.veredicto === 'no-concluyente');
  const previos = hallazgos.filter((h) => h.veredicto === 'previo');
  const estado = abiertos.length || dudosos.length ? 'abierto' : 'aprobado';

  const recibo = {
    carpeta,
    rama,
    candidato: foto.candidato,
    correcciones: fotos.map((f) => f.candidato),
    revisado: (fotos[fotos.length - 1] || foto).candidato,
    arbol: (fotos[fotos.length - 1] || foto).arbol,
    estado,
    abiertos: [...abiertos, ...dudosos].map((h) => h.id),
    hallazgos,
    fecha: new Date().toISOString(),
  };
  const dir = dirRevision(cfg, rama, carpeta);
  const destino = path.join(dir, 'recibo.json');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${destino}.${process.pid}.tmp`, JSON.stringify(recibo, null, 2) + '\n');
  fs.renameSync(`${destino}.${process.pid}.tmp`, destino);

  const lineas = [`Recibo: ${destino}`, `Estado: ${estado}`, `Revisado: ${recibo.arbol.slice(0, 12)} (árbol)`];
  const lista = (titulo, hs) => hs.length && lineas.push(titulo, ...hs.map((h) => `  ${h.id} ${h.ruta || ''} — ${h.motivo}`));
  lista('Sin corrección validada:', abiertos);
  lista('Los decide la persona (no concluyentes):', dudosos);
  lista('Previos al cambio, para seguimiento:', previos);
  console.log(lineas.join('\n'));
  return 0;
}

function fallar(codigo, texto) {
  console.error(texto);
  return codigo;
}

process.exitCode = main(process.argv.slice(2));
