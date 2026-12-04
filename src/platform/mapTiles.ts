import L from 'leaflet';

export type BaseMapLayerId = 'dark' | 'streets' | 'osm' | 'satellite' | 'sunlight';

export interface BaseMapTileRefs {
  baseLayer?: L.TileLayer | null;
  overlayLayer?: L.TileLayer | null;
}

export interface AppliedMapTileLayers {
  baseLayer: L.TileLayer;
  overlayLayer: L.TileLayer | null;
}

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ESRI_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_LABELS_OVERLAY_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';

/**
 * Replaces any active base/overlay tile layers on a Leaflet map with the selected ThrottleLog layer preset.
 */
export function applyBaseMapTileLayer(
  map: L.Map,
  layerId: BaseMapLayerId,
  previous?: BaseMapTileRefs
): AppliedMapTileLayers {
  if (previous?.baseLayer) {
    try {
      previous.baseLayer.remove();
    } catch {}
  }
  if (previous?.overlayLayer) {
    try {
      previous.overlayLayer.remove();
    } catch {}
  }

  let baseLayer: L.TileLayer;
  let overlayLayer: L.TileLayer | null = null;

  if (layerId === 'streets' || layerId === 'osm') {
    baseLayer = L.tileLayer(OSM_TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
  } else if (layerId === 'satellite') {
    baseLayer = L.tileLayer(ESRI_SATELLITE_URL, {
      maxZoom: 19,
      maxNativeZoom: 18,
      attribution: '&copy; Esri World Imagery',
    }).addTo(map);
    overlayLayer = L.tileLayer(ESRI_LABELS_OVERLAY_URL, {
      maxZoom: 19,
      maxNativeZoom: 18,
      opacity: 0.85,
    }).addTo(map);
  } else if (layerId === 'sunlight') {
    baseLayer = L.tileLayer(OSM_TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap High-Contrast',
      className: 'sunlight-map-tiles',
    }).addTo(map);
  } else {
    baseLayer = L.tileLayer(OSM_TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap Dark',
      className: 'dark-map-tiles',
    }).addTo(map);
  }

  return { baseLayer, overlayLayer };
}

const SafeCanvas = L.Canvas.extend({
  _redraw(this: any) {
    // Leaflet 1.9's _updatePaths() invokes _redraw() synchronously and nulls _redrawRequest
    // without cancelling any queued animation frame, which can fire after _destroyContainer() deletes _ctx.
    if (!this._ctx || !this._map) {
      this._redrawRequest = null;
      return;
    }
    if (this._redrawRequest) {
      L.Util.cancelAnimFrame(this._redrawRequest);
      this._redrawRequest = null;
    }
    return (L.Canvas.prototype as any)._redraw.call(this);
  },
});

/**
 * Returns a Leaflet Canvas renderer that cancels pending animation frames cleanly before unmounting.
 */
export function createSafeCanvasRenderer(options?: L.RendererOptions): L.Canvas {
  return new (SafeCanvas as any)(options);
}
