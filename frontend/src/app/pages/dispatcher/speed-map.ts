import Graphic from '@arcgis/core/Graphic';
import Polyline from '@arcgis/core/geometry/Polyline';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import PopupTemplate from '@arcgis/core/PopupTemplate';
import SimpleLineSymbol from '@arcgis/core/symbols/SimpleLineSymbol';
import type { SegmentSpeed } from '../../core/api.service';
import { CASING_COLOR, hourRange, speedClass } from './speed-classes';

/** "route_id:direction_id" -> headsign of that direction ("spre ..."), read from the routes layer. */
export type Headsigns = Map<string, string>;

const selectionSymbol = new SimpleLineSymbol({ color: [17, 24, 39, 1], width: 12, cap: 'round' });

/**
 * The speed map: one graphic per segment, coloured by speed class, over a dark casing.
 * Geometries arrive in WGS84 (spatialReference 4326); the SDK projects them for display.
 */
export class SpeedMapLayers {
  readonly segments = new GraphicsLayer({ title: 'Viteze pe segmente', listMode: 'hide' });
  /** Under the segments: a thick dark line marks the segment chosen in the top list. */
  readonly selection = new GraphicsLayer({ title: 'Segment selectat', listMode: 'hide' });

  private bySegmentId = new Map<number, Graphic>();

  constructor(private headsigns: () => Headsigns) {}

  /** Replaces the drawn segments. Slower segments are drawn last, so a slow direction is not hidden by a fast one. */
  show(segments: SegmentSpeed[], hour: number) {
    this.segments.removeAll();
    this.selection.removeAll();
    this.bySegmentId.clear();
    const sorted = [...segments].filter((s) => s.geometry).sort((a, b) => b.avg_speed_kmh - a.avg_speed_kmh);
    const casings: Graphic[] = [];
    const lines: Graphic[] = [];
    for (const segment of sorted) {
      const cls = speedClass(segment.avg_speed_kmh);
      const geometry = new Polyline({ paths: [segment.geometry!.coordinates], spatialReference: { wkid: 4326 } });
      casings.push(
        new Graphic({ geometry, symbol: new SimpleLineSymbol({ color: CASING_COLOR, width: cls.width + 2, cap: 'round' }) }),
      );
      const line = new Graphic({
        geometry,
        symbol: new SimpleLineSymbol({ color: cls.color, width: cls.width, cap: 'round' }),
        attributes: { segment_id: segment.segment_id },
        popupTemplate: this.popup(segment, hour),
      });
      lines.push(line);
      this.bySegmentId.set(segment.segment_id, line);
    }
    // All casings under all coloured lines, so the casing of one segment never covers its neighbour.
    this.segments.addMany([...casings, ...lines]);
  }

  clear() {
    this.segments.removeAll();
    this.selection.removeAll();
    this.bySegmentId.clear();
  }

  graphic(segmentId: number): Graphic | undefined {
    return this.bySegmentId.get(segmentId);
  }

  select(segmentId: number | null) {
    this.selection.removeAll();
    const graphic = segmentId == null ? undefined : this.bySegmentId.get(segmentId);
    if (graphic) this.selection.add(new Graphic({ geometry: graphic.geometry, symbol: selectionSymbol }));
  }

  private popup(segment: SegmentSpeed, hour: number) {
    const headsign = this.headsigns().get(`${segment.route_id}:${segment.direction_id}`);
    const cls = speedClass(segment.avg_speed_kmh);
    // Built with textContent: stop names come from the GTFS feed.
    const rows: [string, string][] = [
      ['Linia', `${segment.short_name}${headsign ? ` spre ${headsign}` : ''}`],
      ['Viteză medie', `${segment.avg_speed_kmh.toFixed(1)} km/h (${cls.label.toLowerCase()})`],
      ['Ora', hourRange(hour)],
      ['Lungime', `${Math.round(segment.length_m)} m`],
      ['Mostre', String(segment.samples)],
    ];
    return new PopupTemplate({
      title: `${segment.from_stop.name} → ${segment.to_stop.name}`,
      content: () => {
        const el = document.createElement('div');
        for (const [label, value] of rows) {
          const row = el.appendChild(document.createElement('div'));
          row.appendChild(document.createElement('b')).textContent = `${label}: `;
          row.appendChild(document.createTextNode(value));
        }
        const note = el.appendChild(document.createElement('div'));
        note.style.cssText = 'color: #6b7280; font-size: .85em; margin-top: .25rem;';
        note.textContent = 'Viteza comercială: timpul dintre stații, cu oprirea în stația de început.';
        return el;
      },
    });
  }
}
