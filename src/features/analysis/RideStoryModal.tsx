import React, { useRef, useEffect, useState } from 'react';
import { RideAnalysis, AppTheme } from '../../shared/types';
import { formatDurationSummary, formatSafeDate } from '../../shared/units';
import { getRiderProfile } from '../garage/riderProfile';
import { X, Download, Share2, Sparkles } from 'lucide-react';

interface RideStoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  analysis: RideAnalysis;
  theme?: AppTheme;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  if (typeof (ctx as any).roundRect === 'function') {
    (ctx as any).roundRect(x, y, w, h, r);
  } else {
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
  }
}

export const RideStoryModal: React.FC<RideStoryModalProps> = ({
  isOpen,
  onClose,
  analysis,
  theme = 'dark',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !analysis) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // High-resolution Canvas for Instagram Story / WhatsApp (1080 x 1350 - 4:5 portrait)
    const W = 1080;
    const H = 1350;
    canvas.width = W;
    canvas.height = H;

    // 1. Deep Dark Racing Gradient Background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#060a0f');
    bgGrad.addColorStop(0.5, '#0c131c');
    bgGrad.addColorStop(1, '#05080c');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Ambient neon glows
    const radialCyan = ctx.createRadialGradient(200, 200, 50, 200, 200, 600);
    radialCyan.addColorStop(0, 'rgba(14, 165, 233, 0.18)');
    radialCyan.addColorStop(1, 'rgba(14, 165, 233, 0)');
    ctx.fillStyle = radialCyan;
    ctx.fillRect(0, 0, W, H);

    const radialEmerald = ctx.createRadialGradient(W - 200, H - 300, 50, W - 200, H - 300, 600);
    radialEmerald.addColorStop(0, 'rgba(16, 185, 129, 0.14)');
    radialEmerald.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = radialEmerald;
    ctx.fillRect(0, 0, W, H);

    // Subtle Grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.lineWidth = 1;
    for (let x = 60; x < W; x += 60) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 60; y < H; y += 60) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Outer Decorative Frame
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.3)';
    ctx.lineWidth = 2;
    ctx.strokeRect(50, 50, W - 100, H - 100);

    // Top Header Badge
    ctx.fillStyle = 'rgba(56, 189, 248, 0.15)';
    ctx.beginPath();
    drawRoundedRect(ctx, 80, 80, 360, 48, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 22px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('THROTTLELOG • RIDE DOSSIER', 105, 112);

    // Bike Model Tag (if any) — auto-sized to text so it never overflows
    const profile = getRiderProfile();
    const rawBike = (analysis.bikeModel || profile.bikeModel || 'MOTORCYCLE').toUpperCase();
    const bikeLabel = rawBike.length > 20 ? rawBike.slice(0, 18) + '..' : rawBike;
    ctx.font = 'bold 20px monospace';
    const bikeTextW = ctx.measureText(bikeLabel).width;
    const badgeW = Math.max(160, Math.min(380, bikeTextW + 44));
    const badgeX = W - 80 - badgeW;

    ctx.fillStyle = 'rgba(16, 185, 129, 0.15)';
    ctx.beginPath();
    drawRoundedRect(ctx, badgeX, 80, badgeW, 48, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.4)';
    ctx.stroke();

    ctx.fillStyle = '#34d399';
    ctx.textAlign = 'center';
    ctx.fillText(bikeLabel, badgeX + badgeW / 2, 112);

    // Ride Title — word-wrap cleanly to fit within the card without overflowing
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 42px sans-serif';
    ctx.textAlign = 'left';
    const displayTitle = (analysis.name || 'Weekend Ride').toUpperCase();
    const maxTitleWidth = W - 160; // 80px padding each side
    const titleWords = displayTitle.split(' ');
    const titleLines: string[] = [];
    let currentLine = '';
    for (const word of titleWords) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(testLine).width > maxTitleWidth && currentLine) {
        titleLines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) titleLines.push(currentLine);
    if (titleLines.length > 2) {
      titleLines.length = 2;
      titleLines[1] = titleLines[1].length > 3 ? `${titleLines[1].slice(0, -3)}...` : `${titleLines[1]}...`;
    }

    const titleStartY = 175;
    let titleY = titleStartY;
    for (const line of titleLines) {
      ctx.fillText(line, 80, titleY);
      titleY += 48;
    }

    // Date & Time subtitle placed safely below the title
    const startPoint = analysis.points[0];
    const dateFormatted = formatSafeDate(
      startPoint?.time,
      'en-US',
      {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      },
      new Date().toLocaleDateString()
    );

    const dateY = titleY + 4;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 20px monospace';
    ctx.fillText(`RECORDED ON ${dateFormatted.toUpperCase()}`, 80, dateY);

    // 2. Metrics Setup & Positioning at Bottom
    const footerY = H - 110;
    const cardGap = 20;
    const cardH = 150;
    const cardW = (W - 200) / 2; // 80px left, 80px right, 40px middle gap
    // Two rows of metrics cards
    const metricsY = footerY - 40 - (2 * cardH + cardGap); // ends 40px above footer (e.g. 1240 - 40 - 320 = 880)

    // Metric telemetry (metric / km/h standard)
    const distKm = analysis.userDistanceOverrideKm || analysis.totalDistanceKm || 0;
    const maxSpdKmh = analysis.maxSpeedKmh || 0;
    const avgSpdKmh = analysis.movingAvgSpeedKmh || 0;

    const movingSec = analysis.movingTimeSeconds || 0;
    const totalSec = analysis.totalDurationSeconds || 0;
    const movingTimeStr = formatDurationSummary(movingSec);
    const saddlePacePct = totalSec > 0 ? Math.min(100, Math.round((movingSec / totalSec) * 100)) : 100;

    const metrics = [
      {
        label: 'TOTAL RUN',
        val: distKm.toFixed(1),
        unit: 'KM',
        color: '#38bdf8',
        sub: `${analysis.segments?.length || 1} segments`,
        x: 80,
        y: metricsY,
      },
      {
        label: 'SADDLE TIME',
        val: movingTimeStr,
        unit: 'MOVING',
        color: '#34d399',
        sub: `${saddlePacePct}% in saddle`,
        x: 80 + cardW + 40,
        y: metricsY,
      },
      {
        label: 'TOP VELOCITY',
        val: maxSpdKmh.toFixed(0),
        unit: 'KM/H',
        color: '#f43f5e',
        sub: `Avg: ${avgSpdKmh.toFixed(1)} km/h`,
        x: 80,
        y: metricsY + cardH + cardGap,
      },
      {
        label: 'MAX LEAN ANGLE',
        val: `${Math.round(analysis.maxEstimatedLean || 0)}°`,
        unit: 'ROLL',
        color: '#fbbf24',
        sub: 'Apex cornering tilt',
        x: 80 + cardW + 40,
        y: metricsY + cardH + cardGap,
      },
    ];

    // 3. Draw Minimap Route Silhouette in the middle zone (never overlaps title or metrics)
    const pts = analysis.points;
    const routeBoxX = 80;
    const routeBoxY = dateY + 24;
    const routeBoxW = W - 160;
    const routeBoxH = Math.max(260, metricsY - routeBoxY - 24);

    if (pts.length > 1) {
      let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
      pts.forEach(p => {
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lon < minLon) minLon = p.lon;
        if (p.lon > maxLon) maxLon = p.lon;
      });

      // Silhouette Background card
      ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
      ctx.beginPath();
      drawRoundedRect(ctx, routeBoxX, routeBoxY, routeBoxW, routeBoxH, 20);
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
      ctx.stroke();

      const latSpan = Math.max(0.0001, maxLat - minLat);
      const lonSpan = Math.max(0.0001, maxLon - minLon);
      const padding = 50;
      const drawW = routeBoxW - padding * 2;
      const drawH = routeBoxH - padding * 2;
      const scale = Math.min(drawW / lonSpan, drawH / latSpan);

      const offsetX = routeBoxX + (routeBoxW - lonSpan * scale) / 2;
      const offsetY = routeBoxY + (routeBoxH - latSpan * scale) / 2;

      // Glow Underline
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.3)';
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = offsetX + (p.lon - minLon) * scale;
        const y = offsetY + (maxLat - p.lat) * scale;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // Main Speed-gradient Route Line
      const routeGrad = ctx.createLinearGradient(routeBoxX, routeBoxY, routeBoxX + routeBoxW, routeBoxY + routeBoxH);
      routeGrad.addColorStop(0, '#38bdf8');
      routeGrad.addColorStop(0.5, '#22c55e');
      routeGrad.addColorStop(1, '#f43f5e');

      ctx.strokeStyle = routeGrad;
      ctx.lineWidth = 6;
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = offsetX + (p.lon - minLon) * scale;
        const y = offsetY + (maxLat - p.lat) * scale;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // Start & Finish Dots
      const startX = offsetX + (pts[0].lon - minLon) * scale;
      const startY = offsetY + (maxLat - pts[0].lat) * scale;
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(startX, startY, 10, 0, Math.PI * 2);
      ctx.fill();

      const endX = offsetX + (pts[pts.length - 1].lon - minLon) * scale;
      const endY = offsetY + (maxLat - pts[pts.length - 1].lat) * scale;
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.arc(endX, endY, 10, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Draw Metric Cards with collision-free text measurement
    metrics.forEach(m => {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.beginPath();
      drawRoundedRect(ctx, m.x, m.y, cardW, cardH, 16);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Metric Header
      ctx.fillStyle = '#64748b';
      ctx.font = 'bold 15px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(m.label, m.x + 24, m.y + 34);

      // Value & Unit with dynamic sizing to prevent overlap
      let valFontSize = 44;
      ctx.font = `900 ${valFontSize}px sans-serif`;
      let valWidth = ctx.measureText(m.val).width;

      const unitFontSize = 18;
      ctx.font = `bold ${unitFontSize}px monospace`;
      const unitWidth = ctx.measureText(m.unit).width;

      const availWidth = cardW - 48; // 24px left + 24px right padding
      if (valWidth + unitWidth + 12 > availWidth) {
        valFontSize = 36;
        ctx.font = `900 ${valFontSize}px sans-serif`;
        valWidth = ctx.measureText(m.val).width;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillText(m.val, m.x + 24, m.y + 86);

      ctx.fillStyle = m.color;
      ctx.font = `bold ${unitFontSize}px monospace`;
      ctx.fillText(m.unit, m.x + 24 + valWidth + 8, m.y + 82);

      // Subtext
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 15px monospace';
      ctx.fillText(m.sub, m.x + 24, m.y + 124);
    });

    // 5. Bottom Footer Watermark & Branding
    ctx.fillStyle = '#64748b';
    ctx.font = '600 18px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('TRACKED WITH THROTTLELOG', W / 2, footerY);
    ctx.fillStyle = '#475569';
    ctx.font = '500 15px monospace';
    ctx.fillText('100% FREE & PRIVATE MOTORCYCLE GPS', W / 2, footerY + 26);

    const rawHost = typeof window !== 'undefined' ? window.location.host : '';
    const hostLabel = rawHost && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost) ? rawHost : 'OFFLINE • ON-DEVICE GPX';
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(hostLabel, W / 2, footerY + 54);

    setDataUrl(canvas.toDataURL('image/png'));
  }, [isOpen, analysis]);

  if (!isOpen) return null;

  const handleDownload = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${(analysis.name || 'ride_story').replace(/\s+/g, '_')}_story.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleShare = async () => {
    if (!dataUrl) return;
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], `${(analysis.name || 'ride').replace(/\s+/g, '_')}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: analysis.name || 'My Motorcycle Ride',
          text: `Check out my ride stats on ThrottleLog: ${(analysis.totalDistanceKm || 0).toFixed(1)} km, Max ${(analysis.maxSpeedKmh || 0).toFixed(0)} km/h!`,
        });
      } else {
        handleDownload();
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      handleDownload();
    }
  };

  const isLight = theme === 'light';
  const modalBg = isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-200/50' : 'bg-[#0b0f14] border-[#1e2a38] text-white shadow-black/80';
  const headerBg = isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#111922] border-[#1e2a38]';
  const subTextColor = isLight ? 'text-slate-600' : 'text-slate-400';
  const footerBg = isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#111922] border-[#1e2a38]';
  const closeBtnStyle = isLight
    ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-200'
    : 'text-slate-400 hover:text-white hover:bg-slate-800';
  const previewBorder = isLight ? 'border-slate-300' : 'border-slate-700/60';

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className={`fixed inset-0 z-[9000] flex items-center justify-center p-3 sm:p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md animate-in fade-in duration-200 cursor-pointer ${isLight ? 'bg-black/50' : 'bg-black/85'}`}
    >
      <div
        onClick={e => e.stopPropagation()}
        className={`border rounded-2xl w-full max-w-lg max-h-[90dvh] overscroll-contain flex flex-col shadow-2xl overflow-hidden cursor-default ${modalBg}`}
      >
        {/* Header */}
        <div className={`px-4 py-3 border-b flex items-center justify-between ${headerBg}`}>
          <div className="flex items-center gap-2">
            <Sparkles className={`w-4 h-4 ${isLight ? 'text-sky-700' : 'text-sky-400'}`} />
            <h3 className="font-heading font-black text-sm uppercase tracking-wider">
              Share Ride Story
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share ride story modal"
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${closeBtnStyle}`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Story Preview */}
        <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center justify-center space-y-3">
          <canvas ref={canvasRef} className="hidden" />
          {dataUrl ? (
            <img
              src={dataUrl}
              alt="Ride Story Card"
              className={`rounded-xl shadow-2xl border max-h-[60vh] w-auto object-contain ${previewBorder}`}
            />
          ) : (
            <div className={`py-20 font-mono text-xs ${subTextColor}`}>Generating story badge...</div>
          )}
          <p className={`text-[11px] font-mono text-center ${subTextColor}`}>
            Ready to post on Instagram Stories, WhatsApp Status, or send to riding groups!
          </p>
        </div>

        {/* Action Buttons */}
        <div className={`p-3.5 border-t flex items-center gap-2 ${footerBg}`}>
          <button
            onClick={handleDownload}
            className="flex-1 py-2.5 px-3 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-xl font-bold font-mono text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Save Image</span>
          </button>

          <button
            onClick={handleShare}
            className="flex-1 py-2.5 px-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl font-bold font-mono text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>Share to App</span>
          </button>
        </div>
      </div>
    </div>
  );
};
