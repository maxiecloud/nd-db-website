import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const projectRoot = path.resolve('.');

describe('React migration structure', () => {
  it('keeps the React entrypoints and migrated assets in the new project directory', () => {
    const requiredFiles = [
      'package.json',
      'index.html',
      'src/main.jsx',
      'src/App.jsx',
      'src/styles.css',
      'src/workbenchController.js',
      'src/workbenchMarkup.js',
      'public/data/nengtiao-workbench-data.js',
      'public/data/nengtiao-workbench-data.json'
    ];

    for (const file of requiredFiles) {
      expect(fs.existsSync(path.join(projectRoot, file)), file).toBe(true);
    }
  });

  it('renders through named React migration boundaries', () => {
    const app = fs.readFileSync(path.join(projectRoot, 'src/App.jsx'), 'utf8');

    expect(app).toContain('function App');
    expect(app).toContain('ThemeToggle');
    expect(app).toContain('ParticleBackdrop');
    expect(app).toContain('ChatView');
    expect(app).toContain('WorkbenchView');
    expect(app).toContain('useWorkbenchController');
  });

  it('defines a non-blocking theme-aware particle backdrop at 60 percent opacity', () => {
    const app = fs.readFileSync(path.join(projectRoot, 'src/App.jsx'), 'utf8');
    const styles = fs.readFileSync(path.join(projectRoot, 'src/styles.css'), 'utf8');

    expect(app).toContain('function ParticleBackdrop');
    expect(app).toContain('data-particle-backdrop');
    expect(app).toContain('document.documentElement.dataset.theme');
    expect(app).toContain('requestAnimationFrame');
    expect(styles).toContain('.particle-backdrop');
    expect(styles).toContain('opacity: .6');
    expect(styles).toContain('pointer-events: none');
    expect(styles).toContain('[data-theme="dark"] .particle-backdrop');
    expect(styles).toContain('[data-theme="light"] .particle-backdrop');
  });
});
