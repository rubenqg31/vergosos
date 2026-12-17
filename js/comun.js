
import { db } from "./firebase.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
export const MI_EQUIPO = "VERGOSOS C.F";
// Tu cuenta de Google (la misma que en las reglas de Firebase).
export const ADMIN_UID = "Qlq1OX24zgbJNILKyNl3C7Nfxka2";
export const JUGADORES = [ "Rubén", 
                          "Varopa" , 
                          "Alex Inés", 
                          "Dani", 
                          "Beto", 
                          "Manu",
                          "Ramón",
                          "Jaime",
                          "Carlitos",
                          "Gero",
                          "Muri",
                          "Chiqui", 
                          "Hugo", 
                          "Gamazo",
                          "Carluski"
                         ];

export function idPartido(jornada, partido) {
  return `J${jornada} ${partido.local} vs ${partido.visitante}`;
}

export async function cargarCalendario() {
  const respuesta = await fetch("data/calendario.json");
  const datos = await respuesta.json();
  return datos;
}
export async function cargarResultados (){
  const resultados={};
  const consulta = await getDocs(collection(db,"resultados"));
  consulta.forEach(doc=>{
    resultados[doc.id]=doc.data();});
  return resultados;
}
export function juntarResultados(datos, resultados){
  for (const jornada of datos.jornadas){
    for (const partido of jornada.partidos){
      const resultado = resultados [idPartido(jornada.jornada, partido)];
      if (resultado){
        Object.assign(partido,resultado);
      }
    }
  }
}

export function buscarProximoPartido (datos){
  const ahora =new Date();
  const futuros =[];
  for (const jornada of datos.jornadas){
    for(const partido of jornada.partidos){
      const juegaVergosos = partido.local === MI_EQUIPO|| partido.visitante === MI_EQUIPO;
      const fecha =new Date (partido.fechaHora);

    if (juegaVergosos && fecha> ahora){
      partido.jornada =jornada.jornada;
      futuros.push(partido);
    }
    }
  }
  futuros.sort((a,b)=> new Date(a.fechaHora)-new Date (b.fechaHora));
  return futuros [0];
}
