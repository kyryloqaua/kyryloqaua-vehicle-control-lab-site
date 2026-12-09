const Plot = (() => {
  const colors = {
    amber: '#ffc272', blue: '#82a8ef', mint: '#78d8c0', ink: '#d5e1ee',
    muted: '#97a9be', dim: '#6e829c', grid: '#24364d', axis: '#415771',
  };
  const defaults = { damping: 0.45, frequency: 1.6, gain: 8 };
  const secondOrder = ({ damping, frequency }, time) => {
    const x = frequency * time;
    const delta = Math.sqrt(Math.abs(1 - damping ** 2));
    if (damping === 1) return 1 - Math.exp(-x) * (1 + x);
    if (damping < 1) {
      return 1 - Math.exp(-damping * x) * (Math.cos(delta * x) + damping * Math.sin(delta * x) / delta);
    }
    const fast = -damping - delta;
    const slow = 1 / fast;
    return 1 - (fast * Math.exp(slow * x) - slow * Math.exp(fast * x)) / (fast - slow);
  };

  const poles = ({ damping, frequency }) => {
    const middle = -damping * frequency;
    const offset = frequency * Math.sqrt(Math.abs(1 - damping ** 2));
    return damping < 1 ? [[middle, offset], [middle, -offset]] : [[middle + offset, 0], [middle - offset, 0]];
  };

  function metrics(params) {
    const { damping, frequency } = params;
    const overshoot = damping < 1 ? 100 * Math.exp(-Math.PI * damping / Math.sqrt(1 - damping ** 2)) : 0;
    const peakTime = damping < 1 ? Math.PI / (frequency * Math.sqrt(1 - damping ** 2)) : null;
    let t10;
    let t90;
    let settling = 0;
    let previous = 0;
    const sample = 0.02 / frequency;
    // 100 units of normalized time cover the 2% band for all supported damping ratios.
    for (let index = 1; index <= 5000; index += 1) {
      const time = index * sample;
      const output = secondOrder(params, time);
      if (t10 === undefined && output >= 0.1) t10 = time - sample * (output - 0.1) / (output - previous);
      if (t90 === undefined && output >= 0.9) t90 = time - sample * (output - 0.9) / (output - previous);
      if (Math.abs(previous - 1) > 0.02 && Math.abs(output - 1) <= 0.02) {
        const edge = previous > 1 ? 1.02 : 0.98;
        settling = time - sample * (output - edge) / (output - previous);
      }
      previous = output;
    }
    return { overshoot, peakTime, settling, rise: t90 - t10 };
  }

  function frequencyMetrics({ damping, frequency }) {
    const coefficient = 2 * damping ** 2 - 1;
    const bandwidth = frequency * Math.sqrt(Math.hypot(coefficient, 1) - coefficient);
    const peakMagnitude = damping < Math.SQRT1_2
      ? -20 * Math.log10(2 * damping * Math.sqrt(1 - damping ** 2))
      : 0;
    return { bandwidth, peakMagnitude };
  }

  function line(ctx, x1, y1, x2, y2, color, width = 1, dash = []) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function label(ctx, text, x, y, { color = colors.muted, size = 10, align = 'left', weight = 400 } = {}) {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px "IBM Plex Mono", monospace`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  }

  function trace(ctx, samples, color, width = 2) {
    ctx.beginPath();
    samples.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  function cross(ctx, x, y, size, color) {
    line(ctx, x - size, y - size, x + size, y + size, color, 1.8);
    line(ctx, x - size, y + size, x + size, y - size, color, 1.8);
  }

  function dot(ctx, x, y, r, fill, border) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  function arrow(ctx, x1, y1, x2, y2, color = colors.blue) {
    line(ctx, x1, y1, x2, y2, color, 1.2);
    const angle = Math.atan2(y2 - y1, x2 - x1);
    for (const side of [-1, 1]) {
      const direction = angle + Math.PI + side * 0.55;
      line(ctx, x2, y2, x2 + 5 * Math.cos(direction), y2 + 5 * Math.sin(direction), color, 1.2);
    }
  }

  function frame(ctx, left, top, width, height, xRange, yRange) {
    const x = value => left + (value - xRange[0]) / (xRange[1] - xRange[0]) * width;
    const y = value => top + height - (value - yRange[0]) / (yRange[1] - yRange[0]) * height;
    return { x, y, left, top, right: left + width, bottom: top + height, width, height };
  }

  function series(count, start, end, map) {
    return Array.from({ length: count + 1 }, (_, i) => map(start + (end - start) * i / count));
  }

  function response(ctx, width, height, params, options) {
    const { variant, readings } = options;
    const hero = variant === 'hero';
    const compact = variant === 'thumb';
    const { overshoot, peakTime, settling } = readings || metrics(params);
    const timeMax = hero || compact ? 8 : Math.ceil(Math.max(8, settling * 1.25) / 4) * 4;
    const yMax = 1 + Math.max(0.35, overshoot / 100 + 0.1);
    const left = compact ? 12 : 40;
    const top = compact ? 7 : 19;
    const chart = frame(ctx, left, top, width - left - (compact ? 12 : 14), height - top - (compact ? 11 : 30), [0, timeMax], [0, yMax]);
    const { x, y, right, bottom } = chart;
    const subdivisions = compact ? 10 : 8;
    for (let i = 0; i <= subdivisions; i += 1) {
      const t = i * timeMax / subdivisions;
      line(ctx, x(t), top, x(t), bottom, colors.grid);
      if (!compact && i % 2 === 0) label(ctx, String(t), x(t), bottom + 13, { align: 'center', size: 9 });
    }
    for (const level of [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75].filter(value => value < yMax)) {
      line(ctx, left, y(level), right, y(level), colors.grid);
      if (!compact && (level % 0.5 === 0)) label(ctx, level.toFixed(1), left - 8, y(level), { align: 'right', size: 9 });
    }
    line(ctx, left, bottom, right, bottom, colors.axis);
    line(ctx, left, top, left, bottom, colors.axis);
    if (!compact) {
      label(ctx, 'y(t)', left, 7, { size: 9 });
      label(ctx, 't (s)', right, bottom + 24, { size: 9, align: 'right' });
    }
    if (!hero && !compact) {
      ctx.fillStyle = '#78d8c01c';
      ctx.fillRect(left, y(1.02), chart.width, y(0.98) - y(1.02));
    }
    line(ctx, left, y(1), right, y(1), '#8bacc58c', 1, [4, 5]);
    const values = series(260, 0, timeMax, t => [x(t), y(secondOrder(params, t))]);
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, '#ffc27239');
    gradient.addColorStop(1, '#ffc27203');
    ctx.beginPath();
    ctx.moveTo(left, bottom);
    values.forEach(([px, py]) => ctx.lineTo(px, py));
    ctx.lineTo(right, bottom);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
    trace(ctx, values, colors.amber, compact ? 2 : 2.4);

    if (peakTime && peakTime < timeMax && overshoot > 2) {
      const px = x(peakTime);
      const py = y(1 + overshoot / 100);
      if (!compact) line(ctx, px, py + 6, px, bottom, '#ffc2725e', 1, [3, 4]);
      dot(ctx, px, py, compact ? 2.5 : 4, colors.amber, '#172234');
      if (!compact) {
        const note = `+${overshoot.toFixed(1)}%`;
        const noteX = Math.min(px + 12, right - 56);
        ctx.fillStyle = '#2a261f';
        ctx.beginPath();
        ctx.roundRect(noteX, py - 15, 54, 20, 4);
        ctx.fill();
        label(ctx, note, noteX + 27, py - 5, { align: 'center', size: 10, color: colors.amber, weight: 500 });
      }
    }
  }

  function feedback(ctx, width, height, compact) {
    ctx.save();
    const scale = Math.min(width / 320, height / 112);
    ctx.translate((width - 320 * scale) / 2, (height - 112 * scale) / 2);
    ctx.scale(scale, scale);
    const mid = 49;
    const low = 87;
    line(ctx, 277, mid, 277, low, colors.axis);
    line(ctx, 277, low, 57, low, colors.axis);
    arrow(ctx, 57, low, 57, mid + 10, colors.axis);
    arrow(ctx, 19, mid, 46, mid);
    arrow(ctx, 68, mid, 99, mid);
    arrow(ctx, 166, mid, 195, mid);
    arrow(ctx, 260, mid, 301, mid);
    for (const [x, title, name] of [[99, 'C(s)', 'Controller'], [195, 'G(s)', 'Plant']]) {
      ctx.fillStyle = '#1a2c42';
      ctx.strokeStyle = '#54719a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, mid - 14, 65, 28, 4);
      ctx.fill();
      ctx.stroke();
      label(ctx, title, x + 32.5, mid, { align: 'center', color: colors.ink, size: 10 });
      label(ctx, name, x + 32.5, mid - 23, { align: 'center', size: 7.5 });
    }
    dot(ctx, 57, mid, 10, '#152238', colors.blue);
    dot(ctx, 277, mid, 2, colors.blue);
    label(ctx, 'Σ', 57, mid, { color: colors.blue, align: 'center', size: 9 });
    label(ctx, '−', 67, mid + 15, { size: 9 });
    label(ctx, 'r', 20, mid - 11, { size: 9 });
    label(ctx, 'e', 81, mid - 11, { size: 9 });
    label(ctx, 'u', 177, mid - 11, { size: 9 });
    label(ctx, 'y', 297, mid - 11, { size: 9 });
    if (!compact) label(ctx, 'Unity feedback', 165, low + 12, { align: 'center', size: 7.5 });
    ctx.restore();
  }

  function poleMap(ctx, width, height, params, options) {
    const compact = options.variant === 'thumb';
    const locus = options.kind === 'locus';
    const points = locus ? poles({ damping: 2 / Math.sqrt(params.gain), frequency: Math.sqrt(params.gain) }) : poles(params);
    const innerWidth = width - (compact ? 26 : 58);
    const innerHeight = height - (compact ? 13 : 40);
    const leftmostPole = Math.min(...points.map(([re]) => re), locus ? -4 : -1);
    const maxImaginary = Math.max(...points.map(([, im]) => Math.abs(im)));
    const center = (leftmostPole + 0.5) / 2;
    const vertical = Math.max(locus ? 4.35 : 2.2, maxImaginary * 1.15, (Math.abs(center) + 0.8) * innerHeight / innerWidth);
    const horizontal = vertical * innerWidth / innerHeight;
    const chart = frame(ctx, compact ? 13 : 34, compact ? 6 : 18, innerWidth, innerHeight,
      [center - horizontal, center + horizontal], [-vertical, vertical]);
    const { x, y, left, top, right, bottom } = chart;
    const step = locus || vertical > 3.5 ? 2 : 1;
    ctx.fillStyle = '#78d8c013';
    ctx.fillRect(left, top, x(0) - left, chart.height);
    for (let value = Math.ceil((center - horizontal) / step) * step; value <= center + horizontal; value += step) {
      line(ctx, x(value), top, x(value), bottom, colors.grid);
      if (!compact) label(ctx, String(value), x(value), bottom + 13, { align: 'center', size: 9 });
    }
    for (let value = -Math.floor(vertical / step) * step; value <= vertical; value += step) {
      line(ctx, left, y(value), right, y(value), colors.grid);
      if (!compact) label(ctx, String(value), left - 7, y(value), { align: 'right', size: 9 });
    }
    line(ctx, left, y(0), right, y(0), colors.axis);
    line(ctx, x(0), top, x(0), bottom, colors.axis);
    if (locus) {
      line(ctx, x(-4), y(0), x(0), y(0), colors.mint, 2);
      line(ctx, x(-2), top, x(-2), bottom, colors.mint, 2);
      cross(ctx, x(-4), y(0), 4, colors.mint);
      cross(ctx, x(0), y(0), 4, colors.mint);
      dot(ctx, x(-2), y(0), 2.6, colors.mint);
    }
    points.forEach(([real, imag]) => {
      if (!compact && imag !== 0) line(ctx, x(real), y(0), x(real), y(imag), '#a6aeb45c', 1, [3, 4]);
      cross(ctx, x(real), y(imag), compact ? 4 : 6, locus ? colors.amber : colors.mint);
    });
    label(ctx, 'Re', right - 5, y(0) - 10, { align: 'right', size: compact ? 8 : 10 });
    label(ctx, 'Im', x(0) + 7, top + 5, { size: compact ? 8 : 10 });
    if (!compact && !locus) label(ctx, 'Stable half-plane', left + 9, top + 11, { size: 10, color: colors.mint });
  }

  function bode(ctx, width, height, { damping, frequency }, compact) {
    const start = Math.log10(0.05);
    const end = Math.log10(50);
    const top = compact ? 9 : 14;
    const left = compact ? 13 : 43;
    const right = width - (compact ? 14 : 17);
    const innerHeight = height - top - (compact ? 14 : 31);
    const panelGap = compact ? 8 : 19;
    const panelHeight = (innerHeight - panelGap) / 2;
    const mag = frame(ctx, left, top, right - left, panelHeight, [start, end], [-80, 20]);
    const phase = frame(ctx, left, top + panelHeight + panelGap, right - left, panelHeight, [start, end], [-180, 0]);
    const frequencyTicks = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
    for (const value of frequencyTicks) {
      for (const chart of [mag, phase]) line(ctx, chart.x(Math.log10(value)), chart.top, chart.x(Math.log10(value)), chart.bottom, colors.grid);
      if (!compact && [0.1, 1, 10, 50].includes(value)) label(ctx, String(value), phase.x(Math.log10(value)), phase.bottom + 12, { align: 'center', size: 9 });
    }
    for (const [chart, ticks, unit] of [[mag, [20, 0, -40, -80], 'dB'], [phase, [0, -90, -180], '°']]) {
      for (const value of ticks) {
        line(ctx, left, chart.y(value), right, chart.y(value), value === 0 ? colors.axis : colors.grid);
        if (!compact) label(ctx, `${value}${unit === '°' ? '°' : ''}`, left - 7, chart.y(value), { align: 'right', size: 9 });
      }
      line(ctx, left, chart.top, left, chart.bottom, colors.axis);
    }
    const denominator = log => {
      const ratio = 10 ** log / frequency;
      return [1 - ratio ** 2, 2 * damping * ratio];
    };
    trace(ctx, series(240, start, end, f => [mag.x(f), mag.y(-20 * Math.log10(Math.hypot(...denominator(f))))]), colors.blue, compact ? 1.7 : 2.1);
    trace(ctx, series(240, start, end, f => {
      const [real, imag] = denominator(f);
      return [phase.x(f), phase.y(-Math.atan2(imag, real) * 180 / Math.PI)];
    }), colors.mint, compact ? 1.7 : 2.1);
    if (!compact) {
      label(ctx, 'Magnitude (dB)', left + 8, mag.bottom - 10, { size: 9, color: colors.blue });
      label(ctx, 'Phase', left + 8, phase.bottom - 10, { size: 9, color: colors.mint });
      label(ctx, 'ω (rad/s)', right, phase.bottom + 25, { align: 'right', size: 9 });
    }
  }

  function pid(ctx, width, height, compact) {
    const components = [
      ['P', 'Proportional', colors.amber, t => t * Math.exp(1 - t)],
      ['I', 'Integral', colors.mint, t => 1 - (1 + t) * Math.exp(-t)],
      ['D', 'Derivative', colors.blue, t => (1 - t) * Math.exp(-t)],
    ];
    const gap = compact ? 8 : 14;
    const left = compact ? 10 : 16;
    const panel = (width - left * 2 - gap * 2) / 3;
    components.forEach(([short, name, color, curve], i) => {
      const chart = frame(ctx, left + i * (panel + gap), compact ? 18 : 34, panel, height - (compact ? 24 : 59), [0, 5], [-0.2, 1.12]);
      const { x, y, right, bottom } = chart;
      label(ctx, compact || width < 450 ? short : name, chart.left + panel / 2, compact ? 9 : 17, { align: 'center', size: compact ? 9 : 11, color });
      for (let j = 0; j <= 5; j += 1) line(ctx, x(j), chart.top, x(j), bottom, colors.grid);
      for (const value of [0, 0.5, 1]) line(ctx, chart.left, y(value), right, y(value), value === 0 ? colors.axis : colors.grid);
      trace(ctx, series(100, 0, 5, t => [x(t), y(curve(t))]), color, compact ? 1.7 : 2.1);
      if (!compact) label(ctx, 'Time', right - 2, bottom + 12, { align: 'right', size: 9 });
    });
  }

  function draw(canvas, kind, params = defaults, variant = 'detail', readings) {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(bounds.width * dpr);
    canvas.height = Math.round(bounds.height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const { width, height } = bounds;
    const compact = variant === 'thumb';
    if (kind === 'step') response(ctx, width, height, params, { variant, readings });
    if (kind === 'feedback') feedback(ctx, width, height, compact);
    if (kind === 'poles' || kind === 'locus') poleMap(ctx, width, height, params, { variant, kind });
    if (kind === 'bode') bode(ctx, width, height, params, compact);
    if (kind === 'pid') pid(ctx, width, height, compact);
  }

  function logo(canvas) {
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    trace(ctx, [[1, 11], [5, 11], [8, 4], [12, 16], [15, 9], [19, 9]], '#171a20', 1.65);
  }

  return { defaults, draw, frequencyMetrics, logo, metrics, poles };
})();
