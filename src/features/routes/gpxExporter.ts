import { LiveGpsPoint, RideAnalysis } from '../../shared/types';

export function exportAnalysisToGPX(analysis: RideAnalysis): string {
  const timestamp = new Date().toISOString();
  let gpx = `<?xml version="1.0" encoding="UTF-8" ?>\n`;
  gpx += `<gpx version="1.1" creator="ThrottleLog" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n`;
  gpx += `  <metadata>\n`;
  gpx += `    <name>${escapeXml(analysis.name)}</name>\n`;
  gpx += `    <time>${timestamp}</time>\n`;
  gpx += `  </metadata>\n`;

  if (analysis.pitStops && analysis.pitStops.length > 0) {
    analysis.pitStops.forEach(wpt => {
      gpx += `  <wpt lat="${wpt.lat.toFixed(7)}" lon="${wpt.lon.toFixed(7)}">\n`;
      if (wpt.ele !== null && wpt.ele !== undefined && Number.isFinite(wpt.ele)) {
        gpx += `    <ele>${wpt.ele.toFixed(1)}</ele>\n`;
      }
      gpx += `    <name>${escapeXml(wpt.name)}</name>\n`;
      if (wpt.notes) {
        gpx += `    <desc>${escapeXml(wpt.notes)}</desc>\n`;
      }
      if (wpt.category) {
        gpx += `    <type>${escapeXml(wpt.category)}</type>\n`;
      }
      gpx += `  </wpt>\n`;
    });
  }

  gpx += `  <trk>\n`;
  gpx += `    <name>${escapeXml(analysis.name)}</name>\n`;

  analysis.segments.forEach(seg => {
    gpx += `    <trkseg>\n`;
    seg.points.forEach(pt => {
      const hasEle = pt.ele !== null && pt.ele !== undefined && Number.isFinite(pt.ele);
      const hasSpeed = pt.speed !== null && pt.speed !== undefined && Number.isFinite(pt.speed);
      const hasBearing = pt.bearing !== null && pt.bearing !== undefined && Number.isFinite(pt.bearing);
      const hasLean = Number.isFinite(pt.estimatedLeanAngle) && pt.estimatedLeanAngle !== 0;

      gpx += `      <trkpt lat="${pt.lat.toFixed(7)}" lon="${pt.lon.toFixed(7)}">\n`;
      if (hasEle) {
        gpx += `        <ele>${pt.ele!.toFixed(2)}</ele>\n`;
      }
      if (pt.time) {
        gpx += `        <time>${escapeXml(pt.time)}</time>\n`;
      }
      if (hasSpeed || hasBearing || hasLean) {
        gpx += `        <extensions>\n`;
        gpx += `          <gpxtpx:TrackPointExtension>\n`;
        if (hasSpeed) {
          gpx += `            <gpxtpx:speed>${pt.speed.toFixed(2)}</gpxtpx:speed>\n`;
        }
        if (hasBearing) {
          gpx += `            <gpxtpx:bearing>${pt.bearing!.toFixed(1)}</gpxtpx:bearing>\n`;
        }
        if (hasLean) {
          gpx += `            <gpxtpx:lean>${pt.estimatedLeanAngle!.toFixed(1)}</gpxtpx:lean>\n`;
        }
        gpx += `          </gpxtpx:TrackPointExtension>\n`;
        gpx += `        </extensions>\n`;
      }
      gpx += `      </trkpt>\n`;
    });
    gpx += `    </trkseg>\n`;
  });

  gpx += `  </trk>\n`;
  gpx += `</gpx>\n`;
  return gpx;
}

export function exportPointsToGPX(
  trackName: string,
  points: LiveGpsPoint[],
  pitStops?: Array<{ name: string; lat: number; lon: number; ele?: number | null }>
): string {
  const timestamp = new Date().toISOString();
  let gpx = `<?xml version="1.0" encoding="UTF-8" ?>\n`;
  gpx += `<gpx version="1.1" creator="ThrottleLog" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd http://www.garmin.com/xmlschemas/TrackPointExtension/v2 https://www8.garmin.com/xmlschemas/TrackPointExtensionv2.xsd">\n`;
  gpx += `  <metadata>\n`;
  gpx += `    <name>${escapeXml(trackName)}</name>\n`;
  gpx += `    <time>${timestamp}</time>\n`;
  gpx += `  </metadata>\n`;

  if (pitStops && pitStops.length > 0) {
    pitStops.forEach(wpt => {
      gpx += `  <wpt lat="${wpt.lat.toFixed(7)}" lon="${wpt.lon.toFixed(7)}">\n`;
      if (wpt.ele !== null && wpt.ele !== undefined && Number.isFinite(wpt.ele)) {
        gpx += `    <ele>${wpt.ele.toFixed(1)}</ele>\n`;
      }
      gpx += `    <name>${escapeXml(wpt.name)}</name>\n`;
      gpx += `  </wpt>\n`;
    });
  }

  gpx += `  <trk>\n`;
  gpx += `    <name>${escapeXml(trackName)}</name>\n`;
  gpx += `    <trkseg>\n`;

  points.forEach(pt => {
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) return;
    const hasValidTime = typeof pt.timestamp === 'number' && Number.isFinite(pt.timestamp);
    const hasAlt = pt.altitude !== null && pt.altitude !== undefined && Number.isFinite(pt.altitude);
    const hasSpeed = pt.speed !== null && pt.speed !== undefined && Number.isFinite(pt.speed);
    const hasHeading = pt.heading !== null && pt.heading !== undefined && Number.isFinite(pt.heading);
    const hasLean = pt.leanAngle !== undefined && pt.leanAngle !== null && Number.isFinite(pt.leanAngle);

    gpx += `      <trkpt lat="${pt.lat.toFixed(7)}" lon="${pt.lon.toFixed(7)}">\n`;
    if (hasAlt) {
      gpx += `        <ele>${pt.altitude!.toFixed(2)}</ele>\n`;
    }
    if (hasValidTime) {
      gpx += `        <time>${new Date(pt.timestamp).toISOString()}</time>\n`;
    }
    gpx += `        <src>gps</src>\n`;
    if (hasSpeed || hasHeading || hasLean) {
      gpx += `        <extensions>\n`;
      gpx += `          <gpxtpx:TrackPointExtension>\n`;
      if (hasSpeed) {
        gpx += `            <gpxtpx:speed>${pt.speed!.toFixed(2)}</gpxtpx:speed>\n`;
      }
      if (hasHeading) {
        gpx += `            <gpxtpx:bearing>${pt.heading!.toFixed(1)}</gpxtpx:bearing>\n`;
      }
      if (hasLean) {
        gpx += `            <gpxtpx:lean>${pt.leanAngle!.toFixed(1)}</gpxtpx:lean>\n`;
      }
      gpx += `          </gpxtpx:TrackPointExtension>\n`;
      gpx += `        </extensions>\n`;
    }
    gpx += `      </trkpt>\n`;
  });

  gpx += `    </trkseg>\n`;
  gpx += `  </trk>\n`;
  gpx += `</gpx>\n`;

  return gpx;
}

function escapeXml(unsafe?: string | null): string {
  return String(unsafe ?? '').replace(/[<>&'"]/g, c => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

export function downloadFile(content: string, filename: string, mimeType: string = 'application/gpx+xml') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
