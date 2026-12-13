import { CUSTOM_ELEMENTS_SCHEMA, Component } from '@angular/core';
import '@arcgis/map-components/components/arcgis-map';
import esriConfig from '@arcgis/core/config';
import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer';
import StreamLayer from '@arcgis/core/layers/StreamLayer';
import PopupTemplate from '@arcgis/core/PopupTemplate';
import SimpleRenderer from '@arcgis/core/renderers/SimpleRenderer';
import UniqueValueRenderer from '@arcgis/core/renderers/UniqueValueRenderer';
import UniqueValueInfo from '@arcgis/core/renderers/support/UniqueValueInfo';
import SimpleLineSymbol from '@arcgis/core/symbols/SimpleLineSymbol';
import SimpleMarkerSymbol from '@arcgis/core/symbols/SimpleMarkerSymbol';
import { environment } from '../../../environments/environment';

const HAS_ARCGIS_KEY = !!environment.arcgisApiKey;
if (HAS_ARCGIS_KEY) {
  esriConfig.apiKey = environment.arcgisApiKey;
} else {
  console.warn(
    '[STB Live] arcgisApiKey is empty in src/environments/environment.ts. ' +
      "Falling back to the OpenStreetMap basemap; 'arcgis/streets' and the ArcGIS services " +
      '(Route, Service Area, Geocoding) need the key.',
  );
}

/** GTFS route_type -> line colour (STB colours from routes.txt). */
const ROUTE_TYPE_STYLES = [
  { value: 0, label: 'Tramvai', color: '#BE1622' },
  { value: 11, label: 'Troleibuz', color: '#008D36' },
  { value: 3, label: 'Autobuz', color: '#1D71B8' },
];

function routesRenderer() {
  return new UniqueValueRenderer({
    field: 'route_type',
    defaultSymbol: new SimpleLineSymbol({ color: '#6B7280', width: 3 }),
    uniqueValueInfos: ROUTE_TYPE_STYLES.map(
      (s) => new UniqueValueInfo({ value: s.value, label: s.label, symbol: new SimpleLineSymbol({ color: s.color, width: 3 }) }),
    ),
  });
}

function stopsRenderer() {
  return new SimpleRenderer({
    symbol: new SimpleMarkerSymbol({
      style: 'circle',
      size: 7,
      color: '#FFFFFF',
      outline: new SimpleLineSymbol({ color: '#1F2937', width: 1.5 }),
    }),
  });
}

/** Minimal stop popup. Arrivals from /stops/{stop_id}/arrivals come in a separate task. */
function stopsPopup() {
  return new PopupTemplate({ title: '{name}', content: 'Linii: {routes}' });
}

/** Local GeoJSON copies, written to frontend/public/data/ by `gtfs_to_geojson.py --publish`. */
function localDataUrl(file: string): string {
  return new URL(`data/${file}`, document.baseURI).href;
}

@Component({
  selector: 'app-map',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <arcgis-map
      [basemap]="basemap"
      [center]="[26.1025, 44.4268]"
      zoom="12"
      (arcgisViewReadyChange)="onViewReady($event)"
    ></arcgis-map>
  `,
  styles: `
    :host, arcgis-map { display: block; width: 100%; height: 100%; }
  `,
})
export class MapPage {
  // 'arcgis/streets' comes from the basemap styles service, which requires an API key.
  protected basemap = HAS_ARCGIS_KEY ? 'arcgis/streets' : 'osm';

  onViewReady(event: Event) {
    const mapEl = event.target as HTMLArcgisMapElement;
    const map = mapEl.map!;

    // ArcGIS Online hosted layers when configured, otherwise the local GeoJSON from the ETL.
    const routesProps = { title: 'Trasee', renderer: routesRenderer() };
    const routesLayer = environment.routesLayerUrl
      ? new FeatureLayer({ url: environment.routesLayerUrl, ...routesProps })
      : new GeoJSONLayer({ url: localDataUrl('routes.geojson'), ...routesProps });

    const stopsProps = { title: 'Stații', renderer: stopsRenderer(), popupTemplate: stopsPopup() };
    const stopsLayer = environment.stopsLayerUrl
      ? new FeatureLayer({ url: environment.stopsLayerUrl, ...stopsProps })
      : new GeoJSONLayer({ url: localDataUrl('stops.geojson'), ...stopsProps });

    // Draw order: routes, then stops, then live vehicles on top.
    map.addMany([routesLayer, stopsLayer]);
    this.zoomToRoutes(mapEl, routesLayer);

    // TODO: verify StreamLayer webSocketUrl message format; fallback = GraphicsLayer on the same channel
    map.add(
      new StreamLayer({
        title: 'Vehicule live',
        webSocketUrl: `${environment.wsUrl}/vehicles`,
        geometryType: 'point',
        spatialReference: { wkid: 4326 },
        objectIdField: 'oid',
        timeInfo: { trackIdField: 'vehicle_id' },
        fields: [
          { name: 'oid', type: 'oid' },
          { name: 'vehicle_id', type: 'string' },
          { name: 'route_id', type: 'string' },
          { name: 'trip_id', type: 'string' },
        ],
        purgeOptions: { displayCount: 10000 },
      }),
    );

    // TODO: filters by route and vehicle type
  }

  private async zoomToRoutes(mapEl: HTMLArcgisMapElement, layer: FeatureLayer | GeoJSONLayer) {
    try {
      await layer.load();
      const { extent } = await layer.queryExtent();
      if (extent) {
        await mapEl.goTo(extent.expand(1.1));
      }
    } catch (err) {
      console.warn('[STB Live] Could not load the routes layer or zoom to it:', err);
    }
  }
}
