import React from 'react';
import { useEffect, useRef } from 'react';
import { WORKBENCH_MARKUP } from './workbenchMarkup.js';
import { initWorkbenchController } from './workbenchController.js';

const PARTICLE_COUNT = 86;
const PARTICLE_GOLDEN_ANGLE = 2.399963;

function particleSeed(index) {
  return {
    angle: index * PARTICLE_GOLDEN_ANGLE,
    radius: 72 + ((index * 37) % 420),
    z: ((index * 91) % 900) - 450,
    speed: 0.22 + (index % 11) * 0.014,
    colorIndex: index % 4
  };
}

const particleSeeds = Array.from({ length: PARTICLE_COUNT }, (_, index) => particleSeed(index));

const lineSeeds = [
  [0.22, 0.28, 0.54, 0.22],
  [0.28, 0.56, 0.58, 0.40],
  [0.40, 0.24, 0.70, 0.58],
  [0.50, 0.72, 0.80, 0.46],
  [0.64, 0.34, 0.92, 0.70],
  [0.20, 0.78, 0.52, 0.78],
  [0.66, 0.20, 0.94, 0.28]
];

function themePalette(theme) {
  if (theme === 'dark') {
    return {
      particle: ['77,163,255', '65,217,130', '155,140,255', '56,214,208'],
      line: ['77,163,255', '65,217,130'],
      veil: '4,8,14',
      glow: '77,163,255',
      baseAlpha: 0.34,
      veilAlpha: 0.04
    };
  }

  return {
    particle: ['0,113,227', '25,142,91', '110,110,232', '0,151,145'],
    line: ['0,113,227', '25,142,91'],
    veil: '255,255,255',
    glow: '0,113,227',
    baseAlpha: 0.22,
    veilAlpha: 0.08
  };
}

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function ParticleBackdrop() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;

    let frame = 0;
    let width = 1;
    let height = 1;
    let theme = currentTheme();
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (timeMs = 0) => {
      const time = timeMs * 0.001;
      const palette = themePalette(theme);
      const centerX = width * 0.62;
      const centerY = height * 0.46;

      context.clearRect(0, 0, width, height);
      context.fillStyle = `rgba(${palette.veil},${palette.veilAlpha})`;
      context.fillRect(0, 0, width, height);

      for (const seed of particleSeeds) {
        const spin = seed.angle + time * seed.speed;
        const z = seed.z + Math.sin(time * 0.48 + seed.angle) * 210;
        const depth = 1.25 + (z + 450) / 900;
        const x = centerX + Math.cos(spin) * seed.radius / depth;
        const y = centerY + Math.sin(spin * 0.72) * seed.radius * 0.58 / depth;
        const size = Math.max(1, 4.4 / depth);
        const alpha = Math.max(0.06, palette.baseAlpha * (1 - Math.abs(z) / 760));
        const color = palette.particle[seed.colorIndex];

        context.beginPath();
        context.fillStyle = `rgba(${color},${alpha})`;
        context.shadowColor = `rgba(${color},${alpha + 0.16})`;
        context.shadowBlur = theme === 'dark' ? 16 : 10;
        context.arc(x, y, size, 0, Math.PI * 2);
        context.fill();
      }

      context.shadowBlur = 0;
      context.lineWidth = theme === 'dark' ? 1.5 : 1.2;
      for (let index = 0; index < lineSeeds.length; index += 1) {
        const [x1p, y1p, x2p, y2p] = lineSeeds[index];
        const phase = ((time / 5.4) * 1.55 + index * 0.11) % 1;
        const start = Math.max(0, phase - 0.22);
        const end = Math.min(1, phase + 0.04);
        const x1 = width * x1p;
        const y1 = height * y1p;
        const x2 = width * x2p;
        const y2 = height * y2p;
        const sx = x1 + (x2 - x1) * start;
        const sy = y1 + (y2 - y1) * start;
        const ex = x1 + (x2 - x1) * end;
        const ey = y1 + (y2 - y1) * end;
        const color = palette.line[index % palette.line.length];

        context.strokeStyle = `rgba(${color},${theme === 'dark' ? 0.50 : 0.34})`;
        context.shadowColor = `rgba(${color},${theme === 'dark' ? 0.48 : 0.26})`;
        context.shadowBlur = theme === 'dark' ? 14 : 8;
        context.beginPath();
        context.moveTo(sx, sy);
        context.lineTo(ex, ey);
        context.stroke();
      }

      context.shadowBlur = 0;
      const pulse = (Math.sin(time * 1.5) + 1) / 2;
      const glow = context.createRadialGradient(centerX, centerY, 40, centerX, centerY, Math.max(width, height) * 0.45);
      glow.addColorStop(0, `rgba(${palette.glow},${theme === 'dark' ? 0.14 + pulse * 0.08 : 0.08 + pulse * 0.05})`);
      glow.addColorStop(0.56, `rgba(${palette.particle[1]},${theme === 'dark' ? 0.045 : 0.025})`);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      context.fillStyle = glow;
      context.fillRect(0, 0, width, height);

      if (!reduceMotion) frame = requestAnimationFrame(draw);
    };

    const resizeObserver = new ResizeObserver(() => {
      resize();
      draw();
    });
    const themeObserver = new MutationObserver(() => {
      theme = currentTheme();
      draw();
    });

    resizeObserver.observe(canvas);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    resize();
    draw();

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      themeObserver.disconnect();
    };
  }, []);

  return <canvas className="particle-backdrop" data-particle-backdrop ref={canvasRef} aria-hidden="true" />;
}

export function ThemeToggle() {
  return (
    <button className="theme-toggle" id="themeToggle" type="button" aria-label="切换为黑色主题" title="切换白色/黑色主题">
      <span className="theme-toggle-icon" aria-hidden="true">◐</span>
      <span className="theme-toggle-text">黑色</span>
    </button>
  );
}

export function ChatView() {
  return null;
}

export function WorkbenchView() {
  return null;
}

export function useWorkbenchController() {
  useEffect(() => {
    initWorkbenchController();
  }, []);
}

export default function App() {
  useWorkbenchController();

  return (
    <>
      <ParticleBackdrop />
      <ThemeToggle />
      <div className="react-workbench-shell" dangerouslySetInnerHTML={{ __html: WORKBENCH_MARKUP }} />
    </>
  );
}
