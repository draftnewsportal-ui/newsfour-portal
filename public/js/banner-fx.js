/**
 * NEWSFOUR Masthead Banner Animation Studio
 * Renders 5 selectable newsroom overlay animations without altering masthead colors.
 */
(function () {
  function clamp(num, min, max, fallback) {
    const n = Number(num);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }

  function buildWorldMapMarkup() {
    // Stylized continent dot clusters normalized across a 1000x220 broadcast viewport
    const regions = [
      // North America
      [110, 48, 225, 118],
      [140, 118, 200, 145],
      // South America
      [215, 142, 275, 205],
      // Europe
      [445, 36, 540, 92],
      // Africa
      [455, 96, 548, 186],
      // Asia & Middle East
      [545, 34, 790, 136],
      [555, 92, 620, 132],
      // India / South Asia highlight region
      [635, 102, 682, 148],
      // SE Asia / Australia
      [740, 144, 835, 196]
    ];

    const dots = [];
    const step = 11;
    for (let x = 70; x <= 880; x += step) {
      for (let y = 26; y <= 202; y += step) {
        const inside = regions.some(([x1, y1, x2, y2]) => {
          if (x < x1 || x > x2 || y < y1 || y > y2) return false;
          // Soft organic silhouette taper near box corners
          const cx = (x1 + x2) / 2;
          const cy = (y1 + y2) / 2;
          const rx = (x2 - x1) / 2 || 1;
          const ry = (y2 - y1) / 2 || 1;
          const dist = Math.pow((x - cx) / rx, 2) + Math.pow((y - cy) / ry, 2);
          return dist <= 1.05;
        });
        if (inside) {
          dots.push(`<circle cx="${x}" cy="${y}" r="1.8" fill="rgba(255,255,255,0.34)"/>`);
        }
      }
    }

    const beacons = [
      { x: 170, y: 80, delay: '0s', gold: false },
      { x: 245, y: 165, delay: '0.9s', gold: true },
      { x: 495, y: 65, delay: '0.4s', gold: true },
      { x: 505, y: 132, delay: '1.5s', gold: false },
      { x: 658, y: 122, delay: '0.2s', gold: true },
      { x: 785, y: 168, delay: '1.2s', gold: false }
    ];

    const beaconMarkup = beacons.map((b) => {
      const color = b.gold ? '#FFC400' : '#ffffff';
      return `
        <g class="fx-beacon" style="transform-origin:${b.x}px ${b.y}px; animation-delay:${b.delay};">
          <circle cx="${b.x}" cy="${b.y}" r="9" fill="none" stroke="${color}" stroke-width="1.4" opacity="0.55" class="fx-beacon-ring"/>
          <circle cx="${b.x}" cy="${b.y}" r="3.2" fill="${color}" opacity="0.9"/>
        </g>
      `;
    }).join('');

    return `
      <svg class="fx-svg fx-world-map" viewBox="0 0 1000 220" preserveAspectRatio="xMidYMid slice">
        <g>${dots.join('')}</g>
        <g>${beaconMarkup}</g>
      </svg>
    `;
  }

  function buildAudioWaveMarkup() {
    const count = 48;
    const bars = [];
    for (let i = 0; i < count; i++) {
      const delay = ((i * 0.13) % 1.8).toFixed(2);
      const minScale = (0.2 + ((i * 7) % 5) * 0.08).toFixed(2);
      const maxScale = (0.55 + ((i * 11) % 5) * 0.11).toFixed(2);
      bars.push(
        `<span class="fx-wave-bar" style="animation-delay:-${delay}s; --bar-min:${minScale}; --bar-max:${maxScale};"></span>`
      );
    }
    return `<div class="fx-wave-wrap">${bars.join('')}</div>`;
  }

  function buildWireframeGlobeMarkup() {
    const clipId = 'n4GlobeClip_' + Math.random().toString(36).slice(2, 7);
    // Rotating meridian offset clipped cleanly inside a centered sphere
    const latitudes = [-58, -32, 0, 32, 58].map((dy) => {
      const ry = Math.max(4, Math.round(14 * (1 - Math.abs(dy) / 105)));
      return `<ellipse cx="140" cy="${110 + dy}" rx="${Math.round(Math.sqrt(Math.max(0, 88 * 88 - dy * dy)))}" ry="${ry}" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="1.2"/>`;
    }).join('');

    const meridians = [];
    for (let x = -180; x <= 360; x += 36) {
      meridians.push(`<line x1="${x}" y1="18" x2="${x}" y2="202" stroke="rgba(255,255,255,0.26)" stroke-width="1.2"/>`);
    }

    return `
      <svg class="fx-svg fx-globe-svg" viewBox="0 0 280 220" preserveAspectRatio="xMidYMid meet">
        <defs>
          <clipPath id="${clipId}">
            <circle cx="140" cy="110" r="88"/>
          </clipPath>
        </defs>
        <circle cx="140" cy="110" r="88" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="1.5"/>
        <circle cx="140" cy="110" r="102" fill="none" stroke="rgba(255,196,0,0.18)" stroke-width="1" stroke-dasharray="4 6" class="fx-globe-halo"/>
        <g clip-path="url(#${clipId})">
          ${latitudes}
          <g class="fx-globe-meridians">${meridians.join('')}</g>
        </g>
      </svg>
    `;
  }

  function buildPressWireMarkup() {
    const tracks = [
      { top: '20%', delay: '0s', speedFactor: 1, gold: false },
      { top: '38%', delay: '-2.2s', speedFactor: 1.25, gold: true },
      { top: '56%', delay: '-4.1s', speedFactor: 0.9, gold: false },
      { top: '74%', delay: '-1.3s', speedFactor: 1.15, gold: true },
      { top: '88%', delay: '-3.4s', speedFactor: 1.05, gold: false }
    ];
    return `
      <div class="fx-press-wrap">
        ${tracks.map((t) => `
          <div class="fx-wire-line" style="top:${t.top};">
            <span class="fx-wire-dot ${t.gold ? 'is-gold' : ''}" style="animation-delay:${t.delay}; --wire-mul:${t.speedFactor};"></span>
          </div>
        `).join('')}
      </div>
    `;
  }

  function buildHalftoneMarkup() {
    return `<div class="fx-halftone-layer"><div class="fx-halftone-wave"></div></div>`;
  }

  window.NEWSFOUR_BANNER_STYLES = [
    { id: 'world-map', label: '1. Dotted World News Map + Signal Beacons' },
    { id: 'audio-wave', label: '2. Live Broadcast Equalizer / Voice Waveform' },
    { id: 'wireframe-globe', label: '3. Rotating Wireframe News Globe' },
    { id: 'press-wire', label: '4. Floating Press-Wire Lines & Telemetry Dots' },
    { id: 'halftone-press', label: '5. Newsprint Halftone Dot Matrix + Soft Light Wave' },
    { id: 'none', label: 'Off (Solid Blue & Red Gradient Only)' }
  ];

  window.applyBannerAnimation = function (targetEl, config) {
    if (!targetEl) return;
    const cfg = config || {};
    const style = typeof cfg.style === 'string' && cfg.style.trim() ? cfg.style.trim() : 'world-map';
    const speed = clamp(cfg.speed, 0.4, 2.5, 1.0);
    const intensity = clamp(cfg.intensity, 0.25, 1.6, 1.0);
    const direction = cfg.direction === 'reverse' ? 'reverse' : 'normal';

    targetEl.style.setProperty('--banner-anim-speed', String(speed));
    targetEl.style.setProperty('--banner-anim-opacity', String(intensity));
    targetEl.style.setProperty('--banner-anim-dir', direction);

    targetEl.classList.remove(
      'banner-anim-world-map',
      'banner-anim-audio-wave',
      'banner-anim-wireframe-globe',
      'banner-anim-press-wire',
      'banner-anim-halftone-press',
      'banner-anim-none'
    );
    targetEl.classList.add(`banner-anim-${style}`);

    let fxLayer = targetEl.querySelector(':scope > .masthead-fx');
    if (style === 'none') {
      if (fxLayer) fxLayer.remove();
      return;
    }

    if (!fxLayer) {
      fxLayer = document.createElement('div');
      fxLayer.className = 'masthead-fx';
      fxLayer.setAttribute('aria-hidden', 'true');
      targetEl.insertBefore(fxLayer, targetEl.firstChild);
    }

    if (fxLayer.dataset.animStyle === style) return;
    fxLayer.dataset.animStyle = style;

    if (style === 'world-map') {
      fxLayer.innerHTML = buildWorldMapMarkup();
    } else if (style === 'audio-wave') {
      fxLayer.innerHTML = buildAudioWaveMarkup();
    } else if (style === 'wireframe-globe') {
      fxLayer.innerHTML = buildWireframeGlobeMarkup();
    } else if (style === 'press-wire') {
      fxLayer.innerHTML = buildPressWireMarkup();
    } else if (style === 'halftone-press') {
      fxLayer.innerHTML = buildHalftoneMarkup();
    } else {
      fxLayer.innerHTML = '';
    }
  };
})();
