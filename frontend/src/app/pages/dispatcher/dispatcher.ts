import { Component } from '@angular/core';

@Component({
  selector: 'app-dispatcher',
  template: `
    <h2>Dispecer</h2>
    <p>În lucru: harta vitezelor (slider pe oră), top segmente problematice, punctualitate,
       zone slab deservite, formular de alerte, comutator mod demo.</p>
  `,
  styles: `:host { display: block; padding: 1rem; }`,
})
export class DispatcherPage {
  // TODO: speed map = GraphicsLayer from segments.geometry + segment_speeds (red -> green)
  // TODO: Service Area via @arcgis/core/rest/serviceArea
}
