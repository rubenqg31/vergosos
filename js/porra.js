import { db, auth } from "./firebase.js";
import { MI_EQUIPO, ADMIN_UID, JUGADORES, idPartido, cargarCalendario, cargarResultados, buscarProximoPartido } from "./comun.js?v=7";
import { doc, getDoc, setDoc, updateDoc, collection, getDocs, writeBatch } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// Puntos de la porra
const PUNTOS_EXACTO = 5;
const PUNTOS_GANADOR = 2;
const PUNTOS_GOL = 2;
const PUNTOS_ASISTENCIA = 1;

let datos = null;      // el calendario
let proximo = null;    // el próximo partido de Vergosos
let usuario = null;    // la cuenta de Google con la que has entrado
let yo = null;         // quién eres en la porra: { tipo, nombre }

// Los nombres de los fans los escribe la gente: así evitamos que metan HTML raro.
function limpiar(texto) {
  const div = document.createElement("div");
  div.textContent = texto;
  return div.innerHTML;
}

function etiqueta(porrista) {
  return porrista.tipo === "fan"
    ? `📣 ${limpiar(porrista.nombre)} <span class="fan">fan</span>`
    : `⚽ ${limpiar(porrista.nombre)}`;
}

function idPorra(partidoId, uid) {
  return `${partidoId} | ${uid}`;
}

// Si Firebase no deja leer, lo decimos claro en vez de quedarnos en "Cargando...".
function errorFirebase(error) {
  console.error(error);
  const texto = error.code === "permission-denied"
    ? "❌ Firebase no deja leer la porra: faltan las reglas en Firestore → Reglas."
    : `❌ Error al cargar: ${error.message}`;
  document.getElementById("lista-porras").innerHTML = `<li>${texto}</li>`;
  document.getElementById("tabla-porra").innerHTML = `<tr><td colspan="5">${texto}</td></tr>`;
  document.getElementById("estado-sesion").textContent = texto;
}

// ---------- Entrar y salir ----------

document.getElementById("boton-entrar").addEventListener("click", () => {
  signInWithPopup(auth, new GoogleAuthProvider()).catch((error) => {
    document.getElementById("estado-sesion").textContent = `❌ No se pudo entrar: ${error.code}`;
  });
});

document.getElementById("boton-salir").addEventListener("click", () => {
  signOut(auth);
});

onAuthStateChanged(auth, async (cuenta) => {
  usuario = cuenta;
  yo = null;
  const estado = document.getElementById("estado-sesion");
  document.getElementById("boton-entrar").hidden = cuenta !== null;
  document.getElementById("boton-salir").hidden = cuenta === null;
  document.getElementById("zona-quien").hidden = true;
  document.getElementById("zona-porra").hidden = true;
  document.getElementById("zona-nombre").hidden = true;
  document.getElementById("zona-reinicio").hidden = !cuenta || cuenta.uid !== ADMIN_UID;

  if (!cuenta) {
    estado.textContent = "Entra con tu cuenta de Google para hacer tu porra.";
    return;
  }

  estado.textContent = "Cargando...";
  try {
    await cargarQuienEres(cuenta);
  } catch (error) {
    errorFirebase(error);
  }
});

async function cargarQuienEres(cuenta) {
  const estado = document.getElementById("estado-sesion");
  await esperarCalendario();

  // ¿Ya sabemos quién es esta cuenta?
  const ficha = await getDoc(doc(db, "porristas", cuenta.uid));
  if (ficha.exists()) {
    yo = ficha.data();
    mostrarSaludo();
    mostrarPorra();
  } else {
    estado.textContent = `Hola, ${cuenta.displayName}. Antes de nada, dinos quién eres.`;
    await mostrarQuienEres();
  }
}

// ---------- Saludo y cambiar nombre (solo fans) ----------

function mostrarSaludo() {
  document.getElementById("estado-sesion").innerHTML = `Hola, ${etiqueta(yo)}`;
  const esFan = yo.tipo === "fan";
  document.getElementById("zona-nombre").hidden = !esFan;
  if (esFan) document.getElementById("nuevo-nombre").value = yo.nombre;
}

document.getElementById("boton-nombre").addEventListener("click", async () => {
  const mensaje = document.getElementById("mensaje-nombre");
  const nombre = document.getElementById("nuevo-nombre").value.trim();
  if (nombre === "") {
    mensaje.textContent = "Escribe un nombre.";
    return;
  }
  try {
    await updateDoc(doc(db, "porristas", usuario.uid), { nombre });
    yo.nombre = nombre;
    mostrarSaludo();
    mensaje.textContent = "✅ Nombre cambiado.";
    pintarTodo().catch(errorFirebase);
  } catch (error) {
    mensaje.textContent = `❌ No se pudo cambiar: ${error.message}`;
  }
});

// ---------- Reiniciar clasificación (solo admin) ----------
// No borra ninguna porra: guarda la fecha del reinicio y desde entonces solo cuentan los partidos nuevos.

document.getElementById("boton-reiniciar").addEventListener("click", async () => {
  const mensaje = document.getElementById("mensaje-reinicio");
  if (!confirm("¿Reiniciar la clasificación? Todos empiezan de 0 desde hoy.")) return;
  try {
    await setDoc(doc(db, "ajustes", "porra"), { reinicio: new Date().toISOString() });
    mensaje.textContent = "✅ Clasificación reiniciada.";
    pintarTodo().catch(errorFirebase);
  } catch (error) {
    mensaje.textContent = `❌ No se pudo reiniciar: ${error.message}`;
  }
});

// ---------- La primera vez: ¿quién eres? ----------

async function mostrarQuienEres() {
  const ocupados = {};
  const consulta = await getDocs(collection(db, "huecos"));
  consulta.forEach((hueco) => { ocupados[hueco.id] = true; });

  let html = "";
  for (const nombre of JUGADORES) {
    html += `<button type="button" class="hueco" data-nombre="${nombre}" ${ocupados[nombre] ? "disabled" : ""}>
      ${nombre}${ocupados[nombre] ? " ✔" : ""}
    </button>`;
  }
  document.getElementById("lista-huecos").innerHTML = html;
  document.getElementById("zona-quien").hidden = false;
}

document.getElementById("lista-huecos").addEventListener("click", (evento) => {
  const boton = evento.target.closest(".hueco");
  if (!boton || boton.disabled) return;
  const nombre = boton.dataset.nombre;
  if (confirm(`¿Seguro que eres ${nombre}? No se puede cambiar después.`)) {
    guardarQuienEres("jugador", nombre);
  }
});

document.getElementById("boton-fan").addEventListener("click", () => {
  const nombre = document.getElementById("nombre-fan").value.trim();
  if (nombre === "") {
    document.getElementById("mensaje-quien").textContent = "Escribe tu nombre primero.";
    return;
  }
  guardarQuienEres("fan", nombre);
});

async function guardarQuienEres(tipo, nombre) {
  const mensaje = document.getElementById("mensaje-quien");
  // Se guardan las dos cosas a la vez: tu ficha y, si eres jugador, tu hueco.
  const lote = writeBatch(db);
  lote.set(doc(db, "porristas", usuario.uid), { tipo, nombre });
  if (tipo === "jugador") {
    lote.set(doc(db, "huecos", nombre), { uid: usuario.uid });
  }
  try {
    await lote.commit();
    yo = { tipo, nombre };
    document.getElementById("zona-quien").hidden = true;
    mostrarSaludo();
    mostrarPorra();
  } catch (error) {
    mensaje.textContent = "❌ No se pudo guardar. Puede que alguien haya cogido ese hueco: recarga la página.";
  }
}

// ---------- Tu porra ----------

async function mostrarPorra() {
  if (!proximo) return;
  const zona = document.getElementById("zona-porra");
  const rival = proximo.local === MI_EQUIPO ? proximo.visitante : proximo.local;
  const fecha = new Date(proximo.fechaHora);
  document.getElementById("titulo-partido").textContent = `Jornada ${proximo.jornada} · vs ${rival}`;
  document.getElementById("cierre").textContent =
    `Puedes cambiar tu porra hasta el ${fecha.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" })} a las ${fecha.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}.`;

  // Si ya tenías porra, la cargamos para que puedas cambiarla.
  const guardada = await getDoc(doc(db, "pronosticos", idPorra(idPartido(proximo.jornada, proximo), usuario.uid)));
  const mia = guardada.exists() ? guardada.data() : {};

  document.getElementById("marcador-porra").innerHTML = `
    <span class="equipo">VERGOSOS</span>
    <input type="number" min="0" max="10" id="goles-nuestros" value="${mia.golesNuestros ?? ""}">
    <span>-</span>
    <input type="number" min="0" max="10" id="goles-rival" value="${mia.golesRival ?? ""}">
    <span class="equipo">${rival}</span>`;

  let html = "";
  for (const nombre of JUGADORES) {
    html += `
      <div class="fila-contador" data-nombre="${nombre}">
        <span class="nombre">${nombre}</span>
        ${contador("goles", mia.goles?.[nombre] ?? 0, "⚽")}
        ${contador("asistencias", mia.asistencias?.[nombre] ?? 0, "🅰️")}
      </div>`;
  }
  document.getElementById("lista-contadores").innerHTML = html;
  zona.hidden = false;
}

function contador(tipo, valor, icono) {
  return `
    <span class="contador" data-tipo="${tipo}">
      ${icono}
      <button type="button" class="menos">−</button>
      <span class="valor">${valor}</span>
      <button type="button" class="mas">+</button>
    </span>`;
}

// Botones − y +
document.getElementById("lista-contadores").addEventListener("click", (evento) => {
  const boton = evento.target;
  if (!boton.classList.contains("mas") && !boton.classList.contains("menos")) return;
  const valor = boton.parentElement.querySelector(".valor");
  let numero = Number(valor.textContent) + (boton.classList.contains("mas") ? 1 : -1);
  if (numero < 0) numero = 0;
  valor.textContent = numero;
});

// Pestañas
for (const pestana of document.querySelectorAll(".pestana")) {
  pestana.addEventListener("click", () => {
    for (const otra of document.querySelectorAll(".pestana")) {
      otra.classList.toggle("activa", otra === pestana);
    }
    document.getElementById("pestana-resultado").hidden = pestana.dataset.pestana !== "resultado";
    document.getElementById("pestana-jugadores").hidden = pestana.dataset.pestana !== "jugadores";
  });
}

function leerContadores(tipo) {
  const resultado = {};
  for (const fila of document.querySelectorAll(".fila-contador")) {
    const numero = Number(fila.querySelector(`[data-tipo="${tipo}"] .valor`).textContent);
    if (numero > 0) resultado[fila.dataset.nombre] = numero;
  }
  return resultado;
}

function sumar(objeto) {
  return Object.values(objeto).reduce((total, numero) => total + numero, 0);
}

document.getElementById("boton-guardar").addEventListener("click", async () => {
  const mensaje = document.getElementById("mensaje");
  const nuestros = document.getElementById("goles-nuestros").value;
  const rival = document.getElementById("goles-rival").value;

  if (new Date() >= new Date(proximo.fechaHora)) {
    mensaje.textContent = "⏰ El partido ya ha empezado, la porra está cerrada.";
    return;
  }
  if (nuestros === "" || rival === "") {
    mensaje.textContent = "Pon el resultado en la pestaña Resultado.";
    return;
  }

  if (Number(nuestros) > 10 || Number(rival) > 10) {
    mensaje.textContent = "¿Qué haces, imbécil? 🙄 Máximo 10 goles por equipo.";
    return;
  }

  const goles = leerContadores("goles");
  const asistencias = leerContadores("asistencias");
  if (sumar(goles) > Number(nuestros)) {
    mensaje.textContent = `Has repartido ${sumar(goles)} goles, pero dices que Vergosos mete ${nuestros}.`;
    return;
  }
  if (sumar(asistencias) > sumar(goles)) {
    mensaje.textContent = "No puede haber más asistencias que goles.";
    return;
  }

  const partidoId = idPartido(proximo.jornada, proximo);
  try {
    await setDoc(doc(db, "pronosticos", idPorra(partidoId, usuario.uid)), {
      partido: partidoId,
      uid: usuario.uid,
      tipo: yo.tipo,
      nombre: yo.nombre,
      golesNuestros: Number(nuestros),
      golesRival: Number(rival),
      goles,
      asistencias
    });
    mensaje.textContent = "✅ ¡Porra guardada! Puedes cambiarla hasta que empiece el partido.";
    pintarTodo().catch(errorFirebase);
  } catch (error) {
    mensaje.textContent = `❌ No se pudo guardar: ${error.message}`;
  }
});

// ---------- Porras de todos y clasificación ----------

function resumenPorra(porra) {
  let texto = `<strong>${porra.golesNuestros} - ${porra.golesRival}</strong>`;
  const goles = Object.entries(porra.goles ?? {}).map(([n, g]) => `${n}${g > 1 ? ` x${g}` : ""}`);
  const asis = Object.entries(porra.asistencias ?? {}).map(([n, a]) => `${n}${a > 1 ? ` x${a}` : ""}`);
  if (goles.length) texto += ` · ⚽ ${goles.join(", ")}`;
  if (asis.length) texto += ` · 🅰️ ${asis.join(", ")}`;
  return texto;
}

// Cuenta cuántos goles o asistencias tuvo cada jugador en el partido real.
function contarReal(resultado, campo) {
  const cuenta = {};
  for (const gol of resultado.goles ?? []) {
    const nombre = gol[campo];
    if (nombre) cuenta[nombre] = (cuenta[nombre] ?? 0) + 1;
  }
  return cuenta;
}

function aciertos(apuesta, real, puntosCada) {
  let puntos = 0;
  for (const nombre in apuesta) {
    puntos += Math.min(apuesta[nombre], real[nombre] ?? 0) * puntosCada;
  }
  return puntos;
}

function signo(a, b) {
  return Math.sign(a - b);
}

function puntosDe(porra, resultado) {
  const somosLocal = resultado.local === MI_EQUIPO;
  const realNuestros = somosLocal ? resultado.golesLocal : resultado.golesVisitante;
  const realRival = somosLocal ? resultado.golesVisitante : resultado.golesLocal;

  let puntos = 0;
  const exacto = porra.golesNuestros === realNuestros && porra.golesRival === realRival;
  if (exacto) {
    puntos += PUNTOS_EXACTO;
  } else if (signo(porra.golesNuestros, porra.golesRival) === signo(realNuestros, realRival)) {
    puntos += PUNTOS_GANADOR;
  }
  puntos += aciertos(porra.goles ?? {}, contarReal(resultado, "jugador"), PUNTOS_GOL);
  puntos += aciertos(porra.asistencias ?? {}, contarReal(resultado, "asistencia"), PUNTOS_ASISTENCIA);
  return { puntos, exacto };
}

async function pintarTodo() {
  const resultados = await cargarResultados();
  const porras = [];
  const consulta = await getDocs(collection(db, "pronosticos"));
  consulta.forEach((d) => porras.push(d.data()));

  // El nombre se coge de la ficha de cada uno, así si un fan lo cambia se ve en todas sus porras.
  const fichas = {};
  const consultaFichas = await getDocs(collection(db, "porristas"));
  consultaFichas.forEach((d) => { fichas[d.id] = d.data(); });
  for (const porra of porras) {
    if (fichas[porra.uid]) {
      porra.nombre = fichas[porra.uid].nombre;
      porra.tipo = fichas[porra.uid].tipo;
    }
  }

  // Porras del próximo partido
  const lista = document.getElementById("lista-porras");
  if (!proximo) {
    lista.innerHTML = "<li>No quedan partidos esta temporada.</li>";
  } else {
    const idProximo = idPartido(proximo.jornada, proximo);
    const delProximo = porras.filter((p) => p.partido === idProximo);
    lista.innerHTML = delProximo.length
      ? delProximo.map((p) => `<li>${etiqueta(p)}: ${resumenPorra(p)}</li>`).join("")
      : "<li>Todavía nadie ha hecho su porra. ¡Sé el primero!</li>";
  }

  // Si el admin reinició la clasificación, solo cuentan los partidos jugados después.
  let reinicio = null;
  try {
    const ajustes = await getDoc(doc(db, "ajustes", "porra"));
    if (ajustes.exists()) reinicio = new Date(ajustes.data().reinicio);
  } catch (error) {
    console.warn("Sin permiso para leer ajustes: falta su regla en Firebase.", error);
  }
  document.getElementById("aviso-reinicio").textContent = reinicio
    ? `Clasificación reiniciada el ${reinicio.toLocaleDateString("es-ES", { day: "numeric", month: "long" })}.`
    : "";
  const fechas = {};
  for (const jornada of datos.jornadas) {
    for (const partido of jornada.partidos) {
      fechas[idPartido(jornada.jornada, partido)] = new Date(partido.fechaHora);
    }
  }

  // Clasificación: los puntos no se guardan, se calculan cada vez.
  const tabla = {};
  for (const porra of porras) {
    if (reinicio && fechas[porra.partido] && fechas[porra.partido] < reinicio) continue;
    const resultado = resultados[porra.partido];
    if (!resultado || resultado.golesLocal === undefined) continue;
    const fila = tabla[porra.uid] ?? (tabla[porra.uid] = { tipo: porra.tipo, nombre: porra.nombre, pj: 0, exactos: 0, puntos: 0 });
    const { puntos, exacto } = puntosDe(porra, resultado);
    fila.pj++;
    fila.puntos += puntos;
    if (exacto) fila.exactos++;
  }
  const filas = Object.values(tabla).sort((a, b) => b.puntos - a.puntos || b.exactos - a.exactos);
  document.getElementById("tabla-porra").innerHTML = filas.length
    ? filas.map((f, i) => `
        <tr>
          <td>${i + 1}</td><td class="nombre">${etiqueta(f)}</td>
          <td>${f.pj}</td><td>${f.exactos}</td><td><strong>${f.puntos}</strong></td>
        </tr>`).join("")
    : `<tr><td colspan="5">Aún no hay partidos con porras y resultado.</td></tr>`;
}

// ---------- Arranque ----------

let calendarioListo = null;
function esperarCalendario() {
  if (!calendarioListo) {
    calendarioListo = cargarCalendario().then((calendario) => {
      datos = calendario;
      proximo = buscarProximoPartido(datos);
    });
  }
  return calendarioListo;
}

esperarCalendario().then(pintarTodo).catch(errorFirebase);
