// Template for the local frontend config. Tracked by git: keep every value EMPTY here.
//
// The real config lives in environment.ts, next to this file. environment.ts is git-ignored
// and is created automatically from this template by `npm start` / `npm run build`
// (see scripts/ensure-environment.mjs). Put your keys and URLs only in environment.ts.
export const environment = {
  apiUrl: 'http://localhost:5000/api/v1',
  wsUrl: 'ws://localhost:5000/ws',

  // ArcGIS API key (ArcGIS Location Platform / ArcGIS Online developer credentials).
  // Needed for the 'arcgis/streets' basemap and, later, Route / Service Area / Geocoding.
  // Empty -> the map falls back to the OpenStreetMap basemap and logs a warning.
  arcgisApiKey: '',

  // ArcGIS Online hosted feature layers (items created from etl/output/*.geojson).
  // Empty -> the map loads the local copies from /data/*.geojson (gtfs_to_geojson.py --publish).
  stopsLayerUrl: '',
  routesLayerUrl: '',

  // Firebase web app config (Firebase console -> Project settings -> Your apps).
  firebase: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    appId: '',
  },
};
