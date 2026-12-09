import { CUSTOM_ELEMENTS_SCHEMA, Component } from '@angular/core';
import '@arcgis/map-components/components/arcgis-map';
import esriConfig from '@arcgis/core/config';
import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import StreamLayer from '@arcgis/core/layers/StreamLayer';
import { environment } from '../../../environments/environment';

esriConfig.apiKey = environment.arcgisApiKey;

@Component({
  selector: 'app-map',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <arcgis-map
      basemap="arcgis/streets"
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
  onViewReady(event: Event) {
    const map = (event.target as HTMLArcgisMapElement).map!;

    if (environment.routesLayerUrl) {
      map.add(new FeatureLayer({ url: environment.routesLayerUrl, title: 'Trasee' }));
    }
    if (environment.stopsLayerUrl) {
      // TODO: PopupTemplate with data from /stops/{stop_id}/arrivals
      map.add(new FeatureLayer({ url: environment.stopsLayerUrl, title: 'Stații' }));
    }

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
}
