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

  it('uses the current agent API as the workbench data and chat backend', () => {
    const configPath = path.join(projectRoot, 'vite.config.js');
    const controller = fs.readFileSync(path.join(projectRoot, 'src/workbenchController.js'), 'utf8');

    expect(fs.existsSync(configPath), 'vite.config.js').toBe(true);
    const config = fs.readFileSync(configPath, 'utf8');

    expect(config).toContain('NENGTIAO_AGENT_API_TARGET');
    expect(config).toContain('http://127.0.0.1:8771');
    expect(config).toContain("'/api'");
    expect(controller).toContain("const WORKBENCH_API_ENDPOINT = '/api/workbench-data'");
    expect(controller).toContain("params.get('source') === 'api'");
    expect(controller).toContain("fetchJsonWithTimeout('/api/chat'");
    expect(controller).toContain('fetchJsonWithTimeout');
    expect(controller).toContain('AbortController');
    expect(controller).toContain('请求超时');
  });

  it('keeps DeepSeek flash and pro as the embedded workbench models', () => {
    const markup = fs.readFileSync(path.join(projectRoot, 'src/workbenchMarkup.js'), 'utf8');

    expect(markup).toContain('<option value=\\"deepseek-v4-flash\\">DeepSeek Flash</option>');
    expect(markup).toContain('<option value=\\"deepseek-v4-pro\\">DeepSeek Pro</option>');
    expect(markup.indexOf('value=\\"deepseek-v4-flash\\"')).toBeLessThan(markup.indexOf('value=\\"deepseek-v4-pro\\"'));
    expect(markup).toContain('DeepSeek · deepseek-v4-flash');
  });
});
