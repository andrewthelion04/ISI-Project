// Copy to environment.ts and fill in. environment.ts is git-ignored.
export const environment = {
  apiUrl: 'http://localhost:5000/api/v1',
  wsUrl: 'ws://localhost:5000/ws',
  arcgisApiKey: '',
  // ArcGIS Online hosted feature layers (items created from etl/output/*.geojson)
  stopsLayerUrl: '',
  routesLayerUrl: '',
  firebase: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    appId: '',
  },
};
