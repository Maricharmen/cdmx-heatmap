/**
 * Sitios turísticos de referencia para orientarse en el mapa.
 * Coordenadas de OpenStreetMap (Nominatim), consultadas en nov 2026.
 * `minZoom`: los sitios muy cercanos entre sí (Centro Histórico) solo se
 * muestran al acercarse, para que no se encimen a escala de ciudad.
 */
export interface Landmark {
  name: string;
  icon: string;
  kind: string;
  lat: number;
  lng: number;
  minZoom?: number;
}

export const LANDMARKS: Landmark[] = [
  // Centro Histórico
  { name: 'Palacio de Bellas Artes', icon: '🎭', kind: 'Museo y teatro', lat: 19.4355, lng: -99.14126 },
  { name: 'Zócalo (Plaza de la Constitución)', icon: '🚩', kind: 'Plaza', lat: 19.43265, lng: -99.1332 },
  { name: 'Catedral Metropolitana', icon: '⛪', kind: 'Templo', lat: 19.43438, lng: -99.13307, minZoom: 14 },
  { name: 'Templo Mayor', icon: '🛕', kind: 'Zona arqueológica y museo', lat: 19.43506, lng: -99.13143, minZoom: 14 },
  { name: 'Palacio Nacional', icon: '🏛️', kind: 'Edificio histórico', lat: 19.43255, lng: -99.13127, minZoom: 14 },
  { name: 'Torre Latinoamericana', icon: '🏙️', kind: 'Mirador', lat: 19.43387, lng: -99.14061, minZoom: 14 },
  { name: 'Plaza Garibaldi', icon: '🎺', kind: 'Plaza', lat: 19.44071, lng: -99.13896, minZoom: 13 },
  { name: 'Monumento a la Revolución', icon: '🏛️', kind: 'Monumento y mirador', lat: 19.43617, lng: -99.15462 },
  // Reforma y Chapultepec
  { name: 'Ángel de la Independencia', icon: '👼', kind: 'Monumento', lat: 19.427, lng: -99.16767 },
  { name: 'Estela de Luz', icon: '💡', kind: 'Monumento', lat: 19.42294, lng: -99.17585, minZoom: 13 },
  { name: 'Castillo de Chapultepec', icon: '🏰', kind: 'Museo Nacional de Historia', lat: 19.42046, lng: -99.18209 },
  { name: 'Museo Nacional de Antropología', icon: '🗿', kind: 'Museo', lat: 19.42615, lng: -99.18665 },
  { name: 'Auditorio Nacional', icon: '🎤', kind: 'Recinto de espectáculos', lat: 19.42479, lng: -99.19485, minZoom: 13 },
  { name: 'Museo Soumaya', icon: '🖼️', kind: 'Museo', lat: 19.44078, lng: -99.20457 },
  // Norte
  { name: 'Basílica de Guadalupe', icon: '⛪', kind: 'Santuario', lat: 19.48486, lng: -99.11786 },
  // Sur
  { name: 'Museo Frida Kahlo (Casa Azul)', icon: '🎨', kind: 'Museo', lat: 19.35514, lng: -99.16236 },
  { name: 'Ciudad Universitaria (Biblioteca Central)', icon: '🎓', kind: 'Patrimonio Mundial UNESCO', lat: 19.3334, lng: -99.18733 },
  { name: 'Estadio Azteca (Estadio Banorte)', icon: '🏟️', kind: 'Estadio', lat: 19.30298, lng: -99.15047 },
  { name: 'Xochimilco (Embarcadero Nuevo Nativitas)', icon: '🛶', kind: 'Trajineras', lat: 19.2578, lng: -99.0975 },
];
