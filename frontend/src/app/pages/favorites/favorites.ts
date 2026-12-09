import { Component } from '@angular/core';

@Component({
  selector: 'app-favorites',
  template: `
    <h2>Favorite</h2>
    <p>În lucru: linii și stații favorite, punctualitate pe ore, alerta „vehiculul e la 2 stații de tine”.</p>
  `,
  styles: `:host { display: block; padding: 1rem; }`,
})
export class FavoritesPage {
  // TODO: GET/POST/DELETE /favorites, GET /routes/{id}/punctuality, proximity alert from live positions
}
