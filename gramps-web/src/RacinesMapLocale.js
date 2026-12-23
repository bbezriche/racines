/*
Textes des commandes de la carte (MapLibre) en français : infobulles des
boutons de zoom, de boussole, de position… MapLibre les écrit en anglais
sinon. Passé à `new maplibregl.Map({locale})`.
*/

export const RACINES_MAP_LOCALE = {
  'AttributionControl.MapFeedback': 'Signaler une erreur sur la carte',
  'AttributionControl.ToggleAttribution': 'Afficher ou masquer les crédits',
  'CooperativeGesturesHandler.MacHelpText':
    'Utilisez ⌘ + molette pour zoomer sur la carte',
  'CooperativeGesturesHandler.MobileHelpText':
    'Utilisez deux doigts pour déplacer la carte',
  'CooperativeGesturesHandler.WindowsHelpText':
    'Utilisez Ctrl + molette pour zoomer sur la carte',
  'FullscreenControl.Enter': 'Plein écran',
  'FullscreenControl.Exit': 'Quitter le plein écran',
  'GeolocateControl.FindMyLocation': 'Me localiser',
  'GeolocateControl.LocationNotAvailable': 'Position indisponible',
  'GlobeControl.Disable': 'Vue à plat',
  'GlobeControl.Enable': 'Vue en globe',
  'LogoControl.Title': 'Logo MapLibre',
  'Map.Title': 'Carte',
  'Marker.Title': 'Repère sur la carte',
  'NavigationControl.ResetBearing':
    'Faire glisser pour tourner la carte, cliquer pour remettre le nord en haut',
  'NavigationControl.ZoomIn': 'Zoomer',
  'NavigationControl.ZoomOut': 'Dézoomer',
  'Popup.Close': 'Fermer',
  'ScaleControl.Feet': 'pi',
  'ScaleControl.Kilometers': 'km',
  'ScaleControl.Meters': 'm',
  'ScaleControl.Miles': 'mi',
  'ScaleControl.NauticalMiles': 'nmi',
  'TerrainControl.Disable': 'Masquer le relief',
  'TerrainControl.Enable': 'Afficher le relief',
}

// Mentions des fournisseurs de fonds de carte (texte venu de leur serveur,
// « © OpenMapTiles Data from OpenStreetMap ») : les mots anglais sont mis en
// français, les liens et les noms restent tels quels.
export const RACINES_ATTRIBUTION_WORDS = [
  [/\bData from\b/g, 'Données'],
  [/\bData by\b/g, 'Données'],
  [/\bcontributors\b/g, 'contributeurs'],
  [/\bImprove this map\b/g, 'Améliorer cette carte'],
]

export function frenchAttributionText(text) {
  return RACINES_ATTRIBUTION_WORDS.reduce(
    (out, [pattern, french]) => out.replace(pattern, french),
    text
  )
}

// Traduit les textes de la mention dans le conteneur de la carte
export function frenchAttribution(container) {
  const inner = container?.querySelector?.('.maplibregl-ctrl-attrib-inner')
  if (!inner) return
  const walker = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const french = frenchAttributionText(node.nodeValue)
    if (french !== node.nodeValue) node.nodeValue = french
  }
}
