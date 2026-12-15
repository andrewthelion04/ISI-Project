/**
 * ArcGIS setup shared by every page with a map (Hartă, Dispecer). Imported only from lazily loaded
 * pages, so the ArcGIS modules stay out of the initial bundle.
 */
import esriConfig from '@arcgis/core/config';
import * as intl from '@arcgis/core/intl';
import FeatureLayer, { type FeatureLayerProperties } from '@arcgis/core/layers/FeatureLayer';
import GeoJSONLayer, { type GeoJSONLayerProperties } from '@arcgis/core/layers/GeoJSONLayer';
import { environment } from '../../environments/environment';

// SDK texts (popup actions, widgets) in Romanian. Runs at module load, before any map is created.
intl.setLocale('ro');

// SDK widget styles (popup background, border, shadow; Calcite colours). Built as a separate bundle
// (angular.json, "arcgis-light", inject: false) and linked only here, so it stays out of the initial load.
if (!document.querySelector('link[data-arcgis-theme]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'arcgis-light.css';
  link.dataset['arcgisTheme'] = 'light';
  document.head.append(link);
}

export const HAS_ARCGIS_KEY = !!environment.arcgisApiKey;
if (HAS_ARCGIS_KEY) {
  esriConfig.apiKey = environment.arcgisApiKey;
} else {
  console.warn(
    '[STB Live] arcgisApiKey is empty in src/environments/environment.ts. ' +
      "Falling back to the OpenStreetMap basemap; 'arcgis/streets' and the ArcGIS services " +
      '(Route, Service Area, Geocoding) need the key.',
  );
}

/** 'arcgis/streets' comes from the basemap styles service, which requires an API key. */
export const BASEMAP = HAS_ARCGIS_KEY ? 'arcgis/streets' : 'osm';

export type DataLayer = FeatureLayer | GeoJSONLayer;
type DataLayerProps = Pick<
  FeatureLayerProperties & GeoJSONLayerProperties,
  'title' | 'renderer' | 'popupTemplate' | 'opacity' | 'popupEnabled' | 'listMode'
>;

/** Local GeoJSON copies, written to frontend/public/data/ by `gtfs_to_geojson.py --publish`. */
export function localDataUrl(file: string): string {
  return new URL(`data/${file}`, document.baseURI).href;
}

/** Routes: the ArcGIS Online hosted layer when configured, otherwise the local GeoJSON from the ETL. */
export function createRoutesLayer(props: DataLayerProps): DataLayer {
  return environment.routesLayerUrl
    ? new FeatureLayer({ url: environment.routesLayerUrl, ...props })
    : new GeoJSONLayer({ url: localDataUrl('routes.geojson'), ...props });
}

/** Stops: the ArcGIS Online hosted layer when configured, otherwise the local GeoJSON from the ETL. */
export function createStopsLayer(props: DataLayerProps): DataLayer {
  return environment.stopsLayerUrl
    ? new FeatureLayer({ url: environment.stopsLayerUrl, ...props })
    : new GeoJSONLayer({ url: localDataUrl('stops.geojson'), ...props });
}
