import { CUSTOM_ELEMENTS_SCHEMA, Component, OnDestroy, inject } from '@angular/core';
import '@arcgis/map-components/components/arcgis-map';
import esriConfig from '@arcgis/core/config';
import type { ResourceHandle } from '@arcgis/core/core/Handles';
import * as reactiveUtils from '@arcgis/core/core/reactiveUtils';
import * as intl from '@arcgis/core/intl';
import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import StreamLayer from '@arcgis/core/layers/StreamLayer';
import PopupTemplate from '@arcgis/core/PopupTemplate';
import SimpleRenderer from '@arcgis/core/renderers/SimpleRenderer';
import UniqueValueRenderer from '@arcgis/core/renderers/UniqueValueRenderer';
import UniqueValueInfo from '@arcgis/core/renderers/support/UniqueValueInfo';
import ActionButton from '@arcgis/core/support/actions/ActionButton';
import SimpleLineSymbol from '@arcgis/core/symbols/SimpleLineSymbol';
import SimpleMarkerSymbol from '@arcgis/core/symbols/SimpleMarkerSymbol';
import { environment } from '../../../environments/environment';
import { MapToolsService } from './map-tools.service';
import { ROUTE_TYPE_STYLES } from './route-types';

// SDK texts (popup actions, widgets) in Romanian. Runs at module load, before the map is created.
intl.setLocale('ro');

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

/** route_id -> line info. Vehicle messages carry only route_id, so this comes from the routes layer. */
interface RouteInfo {
  shortName: string;
  routeType: number;
}

async function loadRouteInfo(layer: FeatureLayer | GeoJSONLayer): Promise<Map<string, RouteInfo>> {
  const { features } = await layer.queryFeatures({
    where: '1=1',
    outFields: ['route_id', 'short_name', 'route_type'],
    returnGeometry: false,
  });
  const routes = new Map<string, RouteInfo>();
  for (const { attributes: a } of features) {
    routes.set(String(a['route_id']), { shortName: String(a['short_name']), routeType: Number(a['route_type']) });
  }
  return routes;
}

function vehicleSymbol(color: string) {
  return new SimpleMarkerSymbol({
    style: 'circle',
    size: 12,
    color,
    outline: new SimpleLineSymbol({ color: '#FFFFFF', width: 2 }),
  });
}

/** Same colours as the routes (by route_type), keyed by route_id because that is what vehicles carry. */
function vehiclesRenderer(routes: Map<string, RouteInfo>) {
  return new UniqueValueRenderer({
    field: 'route_id',
    defaultSymbol: vehicleSymbol('#6B7280'),
    defaultLabel: 'Altă linie',
    uniqueValueInfos: [...routes].map(([routeId, route]) => {
      const style = ROUTE_TYPE_STYLES.find((s) => s.value === route.routeType);
      return new UniqueValueInfo({
        value: routeId,
        label: `${style?.label ?? 'Linia'} ${route.shortName}`,
        symbol: vehicleSymbol(style?.color ?? '#6B7280'),
      });
    }),
  });
}

/** "acum 25 s" / "acum 3 min" from the ISO UTC timestamp of the position. */
function formatAge(isoTimestamp: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(isoTimestamp)) / 1000));
  if (Number.isNaN(seconds)) return 'necunoscut';
  return seconds < 60 ? `acum ${seconds} s` : `acum ${Math.floor(seconds / 60)} min`;
}

/** Minimal vehicle popup. Built with textContent: the values come from the external feed. */
function vehiclesPopup(routes: Map<string, RouteInfo>) {
  return new PopupTemplate({
    title: 'Vehicul live',
    outFields: ['*'],
    content: ({ graphic }: { graphic: { attributes: Record<string, unknown> } }) => {
      const a = graphic.attributes;
      const route = routes.get(String(a['route_id']));
      const rows: [string, string][] = [
        ['Linia', route?.shortName ?? String(a['route_id'])],
        ['Vehicul', String(a['vehicle_id'])],
        ['Poziție', formatAge(String(a['timestamp']))],
      ];
      const el = document.createElement('div');
      for (const [label, value] of rows) {
        const row = el.appendChild(document.createElement('div'));
        row.appendChild(document.createElement('b')).textContent = `${label}: `;
        row.appendChild(document.createTextNode(value));
      }
      return el;
    },
  });
}

const WALK_AREA_ACTION = 'walk-area';

/** Minimal stop popup. Arrivals from /stops/{stop_id}/arrivals come in a separate task. */
function stopsPopup() {
  return new PopupTemplate({
    title: '{name}',
    content: 'Linii: {routes}',
    outFields: ['*'],
    actions: [new ActionButton({ id: WALK_AREA_ACTION, title: 'Zona de 5 / 10 minute pe jos', icon: 'walking' })],
  });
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
export class MapPage implements OnDestroy {
  // 'arcgis/streets' comes from the basemap styles service, which requires an API key.
  protected basemap = HAS_ARCGIS_KEY ? 'arcgis/streets' : 'osm';

  private tools = inject(MapToolsService);
  private handles: ResourceHandle[] = [];

  ngOnDestroy() {
    this.handles.forEach((h) => h.remove());
    this.handles = [];
    this.tools.detach();
  }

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

    // Walking area under the routes and stops; walking route above them, under the live vehicles.
    const areaLayer = new GraphicsLayer({ title: 'Zonă pe jos', listMode: 'hide' });
    const walkLayer = new GraphicsLayer({ title: 'Rută pe jos', listMode: 'hide' });

    // Draw order: walking area, routes, stops, walking route, then live vehicles on top.
    map.addMany([areaLayer, routesLayer, stopsLayer, walkLayer]);
    this.zoomToRoutes(mapEl, routesLayer);
    this.connectTools(mapEl, { routesLayer, stopsLayer, walkLayer, areaLayer });

    // Custom WebSocket, checked against @arcgis/core 5.2 (WebSocketConnection): the backend answers
    // the handshake with the view's wkid and sends geometries in Web Mercator (no client reprojection).
    // No objectIdField / 'oid' field: the messages carry no OID, so the SDK generates one per feature.
    const routeInfo = new Map<string, RouteInfo>();
    const vehiclesLayer = new StreamLayer({
      title: 'Vehicule live',
      webSocketUrl: `${environment.wsUrl}/vehicles`,
      geometryType: 'point',
      spatialReference: { wkid: 102100 },
      timeInfo: { trackIdField: 'vehicle_id' },
      fields: [
        { name: 'vehicle_id', type: 'string' },
        { name: 'route_id', type: 'string' },
        { name: 'trip_id', type: 'string' },
        { name: 'bearing', type: 'double' },
        { name: 'timestamp', type: 'string' },
      ],
      // One observation per vehicle (default maxObservations = 1); drop vehicles silent for 5 min.
      purgeOptions: { displayCount: 10000, ageReceived: 5 },
      renderer: vehiclesRenderer(routeInfo),
      popupTemplate: vehiclesPopup(routeInfo),
    });
    map.add(vehiclesLayer);
    this.styleVehicles(vehiclesLayer, routesLayer, routeInfo);

    // TODO: filters by route and vehicle type
  }

  /** Side-panel tools: the start-point pick (map click) and the walking-area popup action. */
  private connectTools(
    mapEl: HTMLArcgisMapElement,
    layers: { routesLayer: FeatureLayer | GeoJSONLayer; stopsLayer: FeatureLayer | GeoJSONLayer; walkLayer: GraphicsLayer; areaLayer: GraphicsLayer },
  ) {
    const view = mapEl.view;
    this.handles.push(
      // In pick mode the click sets the start point and must not open a popup.
      view.on('click', (event) => {
        if (!this.tools.pickingStart()) return;
        event.stopPropagation();
        this.tools.onMapClick(event.mapPoint);
      }),
      reactiveUtils.on(
        () => view.popup,
        'trigger-action',
        (event: { action: { id?: string | null } }) => {
          if (event.action.id !== WALK_AREA_ACTION) return;
          const oid = view.popup?.selectedFeature?.attributes?.[layers.stopsLayer.objectIdField];
          if (oid != null) this.tools.showArea(Number(oid));
        },
      ),
    );
    this.tools.attach({ mapEl, ...layers });
  }

  /** Colours vehicles like their routes once the routes layer is loaded (the popup reads the same map). */
  private async styleVehicles(
    vehiclesLayer: StreamLayer,
    routesLayer: FeatureLayer | GeoJSONLayer,
    routeInfo: Map<string, RouteInfo>,
  ) {
    try {
      for (const [id, info] of await loadRouteInfo(routesLayer)) routeInfo.set(id, info);
      vehiclesLayer.renderer = vehiclesRenderer(routeInfo);
    } catch (err) {
      console.warn('[STB Live] Could not read line info for the vehicle renderer:', err);
    }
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
