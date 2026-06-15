export function initWorkbenchController() {
  if (window.__nengtiaoWorkbenchControllerReady) return;
  window.__nengtiaoWorkbenchControllerReady = true;
  const WORKBENCH_STATIC_DATA = window.NENGTIAO_WORKBENCH_DATA;
    const WORKBENCH_API_ENDPOINT = '/api/workbench-data';
    const CHAT_REQUEST_TIMEOUT_MS = 35000;
    let data;
    let byId;
    let relationsByNode;
    let relationCountByNode;

    function timeoutError(url, timeoutMs) {
      return new Error(`${url} 请求超时（${Math.round(timeoutMs / 1000)} 秒），已停止等待。`);
    }

    async function fetchJsonWithTimeout(url, options = {}, timeoutMs = CHAT_REQUEST_TIMEOUT_MS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.error || `HTTP ${response.status}`);
        return payload;
      } catch (err) {
        if (err?.name === 'AbortError') throw timeoutError(url, timeoutMs);
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }

    function validateWorkbenchData(payload) {
      return !!payload
        && Array.isArray(payload.databases)
        && Array.isArray(payload.tables)
        && Array.isArray(payload.relations)
        && Array.isArray(payload.scenarios);
    }

    async function loadWorkbenchData() {
      const params = new URLSearchParams(window.location.search);
      const preferApi = params.get('source') === 'api' || params.get('api') === '1';
      if (preferApi && window.fetch) {
        try {
          const response = await fetch(WORKBENCH_API_ENDPOINT, { cache: 'no-store' });
          if (response.ok) {
            const apiData = await response.json();
            if (validateWorkbenchData(apiData)) return apiData;
          }
        } catch (err) {
          console.warn('workbench API unavailable, fallback to static snapshot data', err);
        }
      }
      if (validateWorkbenchData(WORKBENCH_STATIC_DATA)) return WORKBENCH_STATIC_DATA;
      throw new Error('missing workbench data');
    }

    function showDataLoadError(err) {
      document.body.innerHTML = '<div style="padding:32px;font-family:sans-serif">未找到 data/nengtiao-workbench-data.js，请先运行 build_viewer_data.ps1。后续 Docker API 模式可提供 /api/workbench-data。</div>';
      throw err;
    }

    const initialParams = new URLSearchParams(window.location.search);
    const initialAppView = initialParams.get('view') === 'chat' ? 'chat' : 'workbench';

    const state = {
      selected: 'servopen.device',
      scenario: 'ipran-topology',
      search: '',
      database: 'servopen',
      domain: '',
      evidence: '',
      hop: 1,
      quality: '',
      hideHistorical: true,
      zoom: 1,
      graphPositions: new Map(),
      graphRels: [],
      dragState: null,
      appView: initialAppView,
      agentAttachments: [],
      annotationMode: false,
      annotations: [],
      annotationDraft: null
    };
    const ANNOTATION_STORAGE_KEY = 'nengtiao-workbench-annotations';

    function bootstrapWorkbench(payload) {
      data = payload;
      byId = new Map(data.tables.map(t => [t.id, t]));
      relationsByNode = new Map();
      relationCountByNode = new Map();
      for (const rel of data.relations) {
        if (!relationsByNode.has(rel.source)) relationsByNode.set(rel.source, []);
        if (!relationsByNode.has(rel.target)) relationsByNode.set(rel.target, []);
        relationsByNode.get(rel.source).push(rel);
        relationsByNode.get(rel.target).push(rel);
        relationCountByNode.set(rel.source, (relationCountByNode.get(rel.source) || 0) + 1);
        relationCountByNode.set(rel.target, (relationCountByNode.get(rel.target) || 0) + 1);
      }
      init();
    }

    const domainPalette = {
      '设备': '#2f74ff',
      '资源': '#22b573',
      '拓扑': '#7c4dff',
      '端口': '#08b7b5',
      '账号': '#ff9f1c',
      '告警': '#ff5252',
      '任务': '#7f8da3',
      '其他': '#9aa6ba'
    };

    const evidencePalette = {
      '外键确认': '#22b573',
      'SQL/视图确认': '#2f74ff',
      '样例值确认': '#08b7b5',
      '索引/主键确认': '#7c4dff',
      '字段与命名推断': '#8998b3'
    };

    function el(id) { return document.getElementById(id); }
    function escapeHtml(v) {
      return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }
    function fmt(n) { return Number(n || 0).toLocaleString('zh-CN'); }
    function pct(value, total) { return total ? Math.round(value * 1000 / total) / 10 : 0; }
    function shortName(id) { return id.includes('.') ? id.split('.').slice(1).join('.') : id; }
    function dbName(id) { return id.includes('.') ? id.split('.')[0] : ''; }
    function isCoreEntity(t) { return t && ['servopen','res'].includes(t.database); }
    function matchesTableFilters(t) {
      if (!t) return false;
      if (state.database && t.database !== state.database) return false;
      if (state.domain && t.domain !== state.domain) return false;
      if (state.quality === 'core' && !isCoreEntity(t)) return false;
      if (state.quality === 'history' && !t.historical) return false;
      if (state.hideHistorical && t.historical) return false;
      return true;
    }
    function matchesGraphNode(t) {
      if (!t) return false;
      if (state.database && t.database !== state.database) return false;
      if (state.quality === 'core' && !isCoreEntity(t)) return false;
      if (state.quality === 'history' && !t.historical) return false;
      if (state.hideHistorical && t.historical) return false;
      return true;
    }
    function bestTableForCurrentFilters() {
      const preferred = [
        'servopen.device',
        'servopen.loopdevinfo',
        'servopen.bbinfo',
        'servopen.ipranlooptopo',
        'res.cm_res_device',
        'res.rm_res_hwinfo',
        'res.rm_res_intf',
        'res.rm_res_lldplocalcli',
        'res.rm_res_lldppeercli',
        'res.rm_res_l2topo',
        'res.cm_res_devauth'
      ];
      const current = byId.get(state.selected);
      if (matchesTableFilters(current)) return current.id;
      const searched = state.search ? searchNodes().find(id => matchesTableFilters(byId.get(id))) : '';
      if (searched) return searched;
      const preferredHit = preferred.find(id => matchesTableFilters(byId.get(id)));
      if (preferredHit) return preferredHit;
      const first = data.tables.find(matchesTableFilters);
      return first ? first.id : '';
    }
    function tableIcon(t) {
      if (!t) return '◇';
      return { '设备':'◎', '资源':'▧', '拓扑':'☍', '端口':'⌁', '账号':'◉', '告警':'!', '任务':'▤', '其他':'◇' }[t.domain] || '◇';
    }
    function relationColor(type) { return evidencePalette[type] || '#8998b3'; }
    function isConfirmed(type) { return ['外键确认','SQL/视图确认','样例值确认','索引/主键确认'].includes(type); }
    function filteredRelationsFor(id) {
      return (relationsByNode.get(id) || []).filter(r => {
        if (state.evidence && r.type !== state.evidence) return false;
        const other = r.source === id ? r.target : r.source;
        const t = byId.get(other);
        if (!t) return false;
        if (!matchesGraphNode(t)) return false;
        return true;
      });
    }

    function init() {
      initTheme();
      fillFilters();
      bindEvents();
      initPrismBackground();
      renderKpis();
      renderLegends();
      renderScenarios();
      renderGraph();
      renderDetail();
      renderAnalysis();
    }

    function initTheme() {
      const saved = localStorage.getItem('nengtiao-ui-theme');
      setTheme(saved === 'dark' ? 'dark' : 'light', { persist: false });
    }

    function setTheme(theme, options = {}) {
      const next = theme === 'dark' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      document.body.dataset.theme = next;
      if (options.persist !== false) localStorage.setItem('nengtiao-ui-theme', next);
      const button = el('themeToggle');
      if (!button) return;
      const isDark = next === 'dark';
      button.setAttribute('aria-label', isDark ? '切换为白色主题' : '切换为黑色主题');
      button.setAttribute('title', isDark ? '切换为白色主题' : '切换为黑色主题');
      const text = button.querySelector('.theme-toggle-text');
      const icon = button.querySelector('.theme-toggle-icon');
      if (text) text.textContent = isDark ? '白色' : '黑色';
      if (icon) icon.textContent = isDark ? '☼' : '◐';
    }

    function toggleTheme() {
      const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      setTheme(current === 'dark' ? 'light' : 'dark');
      showToast(`已切换为${document.documentElement.dataset.theme === 'dark' ? '黑色' : '白色'}主题。`);
    }

    function initPrismBackground() {
      const container = el('prismBackground');
      if (!container || container.dataset.ready === '1') return;
      container.dataset.ready = '1';
      const opts = {
        animationType: 'rotate',
        timeScale: 0.5,
        height: 3.5,
        baseWidth: 5.5,
        scale: 3.6,
        hueShift: 0,
        colorFrequency: 1,
        noise: 0.5,
        glow: 1,
        bloom: 1
      };
      const canvas = document.createElement('canvas');
      container.appendChild(canvas);
      const gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false });
      if (!gl) {
        container.style.background = 'radial-gradient(circle at 50% 42%, rgba(0,113,227,.12), transparent 36%), radial-gradient(circle at 62% 38%, rgba(52,199,89,.08), transparent 24%)';
        return;
      }
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);

      const vertex = `
        attribute vec2 position;
        void main() { gl_Position = vec4(position, 0.0, 1.0); }
      `;
      const fragment = `
        precision highp float;
        uniform vec2 iResolution;
        uniform float iTime;
        uniform float uHeight;
        uniform float uBaseHalf;
        uniform float uGlow;
        uniform float uNoise;
        uniform float uScale;
        uniform float uHueShift;
        uniform float uColorFreq;
        uniform float uTimeScale;
        uniform float uBloom;

        float rand(vec2 co){ return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453123); }
        vec3 tanh3(vec3 x){
          vec3 e2x = exp(2.0 * x);
          return (e2x - 1.0) / (e2x + 1.0);
        }
        mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
        mat3 hueRotation(float a){
          float c = cos(a), s = sin(a);
          mat3 W = mat3(0.299,0.587,0.114, 0.299,0.587,0.114, 0.299,0.587,0.114);
          mat3 U = mat3(0.701,-0.587,-0.114, -0.299,0.413,-0.114, -0.300,-0.588,0.886);
          mat3 V = mat3(0.168,-0.331,0.500, 0.328,0.035,-0.500, -0.497,0.296,0.201);
          return W + U * c + V * s;
        }
        float prismDistance(vec3 p) {
          vec3 q = vec3(abs(p.x) / uBaseHalf, abs(p.y) / uHeight, abs(p.z) / uBaseHalf);
          float oct = (q.x + q.y + q.z - 1.0) * min(uBaseHalf, uHeight) * 0.57735026918;
          return max(oct, -p.y);
        }
        void main() {
          vec2 uv = (gl_FragCoord.xy - 0.5 * iResolution.xy) / max(iResolution.y, 1.0);
          uv *= 2.25 / max(uScale, 0.001);
          uv.x += 0.08;
          uv.y -= 0.02;
          float t = iTime * uTimeScale;
          mat2 wob = rot(sin(t * 0.7) * 0.18);
          vec3 acc = vec3(0.0);
          float alpha = 0.0;
          float z = 3.2;
          for (int i = 0; i < 72; i++) {
            vec2 f = wob * uv;
            vec3 p = vec3(f.x, f.y + 0.24, z);
            p.xz = rot(t * 0.16) * p.xz;
            p.yz = rot(0.32 + sin(t * 0.35) * 0.08) * p.yz;
            float d = abs(prismDistance(p)) + 0.025;
            vec3 band = 0.5 + 0.5 * sin((p.y + z) * uColorFreq * 4.2 + vec3(0.0, 2.1, 4.2));
            float glow = 0.012 / d;
            acc += band * glow;
            alpha += glow * 0.055;
            z -= max(0.018, d * 0.42);
          }
          vec3 col = tanh3(acc * acc * (uGlow * uBloom) * 0.045);
          float n = rand(gl_FragCoord.xy + iTime);
          col += (n - 0.5) * uNoise * 0.08;
          if (abs(uHueShift) > 0.0001) col = hueRotation(uHueShift) * col;
          col = clamp(col, 0.0, 1.0);
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.46));
        }
      `;

      const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        return shader;
      };
      let program;
      try {
        program = gl.createProgram();
        gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      } catch (err) {
        console.warn('Prism background disabled', err);
        container.style.background = 'radial-gradient(circle at 50% 42%, rgba(0,113,227,.12), transparent 36%)';
        return;
      }
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
      const pos = gl.getAttribLocation(program, 'position');
      gl.enableVertexAttribArray(pos);
      gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
      const uniforms = {
        iResolution: gl.getUniformLocation(program, 'iResolution'),
        iTime: gl.getUniformLocation(program, 'iTime'),
        uHeight: gl.getUniformLocation(program, 'uHeight'),
        uBaseHalf: gl.getUniformLocation(program, 'uBaseHalf'),
        uGlow: gl.getUniformLocation(program, 'uGlow'),
        uNoise: gl.getUniformLocation(program, 'uNoise'),
        uScale: gl.getUniformLocation(program, 'uScale'),
        uHueShift: gl.getUniformLocation(program, 'uHueShift'),
        uColorFreq: gl.getUniformLocation(program, 'uColorFreq'),
        uTimeScale: gl.getUniformLocation(program, 'uTimeScale'),
        uBloom: gl.getUniformLocation(program, 'uBloom')
      };
      const resize = () => {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const width = Math.max(1, container.clientWidth);
        const height = Math.max(1, container.clientHeight);
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        gl.viewport(0, 0, canvas.width, canvas.height);
      };
      const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const ro = new ResizeObserver(resize);
      ro.observe(container);
      resize();
      const start = performance.now();
      let raf = 0;
      const draw = now => {
        gl.useProgram(program);
        gl.uniform2f(uniforms.iResolution, canvas.width, canvas.height);
        gl.uniform1f(uniforms.iTime, (now - start) * 0.001);
        gl.uniform1f(uniforms.uHeight, opts.height);
        gl.uniform1f(uniforms.uBaseHalf, opts.baseWidth * 0.5);
        gl.uniform1f(uniforms.uGlow, opts.glow);
        gl.uniform1f(uniforms.uNoise, opts.noise);
        gl.uniform1f(uniforms.uScale, opts.scale);
        gl.uniform1f(uniforms.uHueShift, opts.hueShift);
        gl.uniform1f(uniforms.uColorFreq, opts.colorFrequency);
        gl.uniform1f(uniforms.uTimeScale, reduceMotion ? 0 : opts.timeScale);
        gl.uniform1f(uniforms.uBloom, opts.bloom);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (!reduceMotion) raf = requestAnimationFrame(draw);
      };
      raf = requestAnimationFrame(draw);
      window.addEventListener('beforeunload', () => cancelAnimationFrame(raf), { once: true });
    }

    function fillFilters() {
      const dbOptions = data.databases.map(d => `<option value="${escapeHtml(d.name)}">${escapeHtml(d.name)} (${d.objectCount})</option>`).join('');
      el('databaseFilter').innerHTML += dbOptions;
      el('schemaQuickFilter').innerHTML = `<option value="">全部库</option>${dbOptions}`;
      el('databaseFilter').value = state.database;
      el('schemaQuickFilter').value = state.database;
      const domains = [...new Set(data.tables.map(t => t.domain))].sort();
      el('domainFilter').innerHTML += domains.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
      const types = [...new Set(data.relations.map(r => r.type))].sort();
      el('evidenceFilter').innerHTML += types.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
      updateSearchPlaceholder();
    }

    function bindEvents() {
      el('themeToggle').addEventListener('click', toggleTheme);
      el('searchInput').addEventListener('input', e => {
        state.search = e.target.value.trim().toLowerCase();
        if (state.search) state.scenario = '';
        const candidate = bestTableForCurrentFilters();
        if (candidate) {
          state.selected = candidate;
        }
        renderScenarios(); renderGraph(); renderDetail();
      });
      el('schemaQuickFilter').addEventListener('change', e => setSchemaDatabase(e.target.value));
      el('databaseFilter').addEventListener('change', e => setSchemaDatabase(e.target.value));
      el('domainFilter').addEventListener('change', e => { state.domain = e.target.value; applyFilterChange('domain'); });
      el('evidenceFilter').addEventListener('change', e => { state.evidence = e.target.value; applyFilterChange('evidence'); });
      el('hopFilter').addEventListener('change', e => { state.hop = Number(e.target.value); renderGraph(); });
      el('qualityFilter').addEventListener('change', e => { state.quality = e.target.value; applyFilterChange('quality'); });
      el('resetBtn').addEventListener('click', resetFilters);
      el('focusBtn').addEventListener('click', () => {
        state.domain = '';
        state.evidence = '字段与命名推断';
        state.scenario = '';
        el('domainFilter').value = '';
        el('evidenceFilter').value = state.evidence;
        applyFilterChange('evidence');
        showToast('已切换为只看字段命名推断关系。');
      });
      el('zoomIn').addEventListener('click', () => setZoom(state.zoom + .12));
      el('zoomOut').addEventListener('click', () => setZoom(state.zoom - .12));
      el('fitGraph').addEventListener('click', () => setZoom(1));
      el('fullscreenGraph').addEventListener('click', toggleGraphFullscreen);
      el('exportGraph').addEventListener('click', exportMermaid);
      el('closeModal').addEventListener('click', () => el('inspector').classList.remove('open'));
      el('agentToggle').addEventListener('click', () => switchAppView('chat'));
      el('agentSend').addEventListener('click', sendAgentMessage);
      el('agentUpload').addEventListener('click', () => el('agentFileInput').click());
      el('agentFileInput').addEventListener('change', e => handleAgentFiles(e.target.files));
      el('closeAgentSettings').addEventListener('click', closeAgentSettings);
      el('saveAgentSettings').addEventListener('click', saveAgentSettingsDraft);
      el('annotationToggle').addEventListener('click', toggleAnnotationMode);
      el('annotationForm').addEventListener('submit', saveAnnotationFromForm);
      el('cancelAnnotation').addEventListener('click', closeAnnotationForm);
      el('exportAnnotationsMd').addEventListener('click', exportAnnotationsMarkdown);
      el('exportAnnotationsJson').addEventListener('click', exportAnnotationsJson);
      el('clearAnnotations').addEventListener('click', clearAnnotations);
      el('agentInput').addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendAgentMessage();
        }
      });
      document.querySelectorAll('[data-action="scenario"]').forEach(btn => {
        btn.addEventListener('click', () => selectScenario(btn.dataset.scenario));
      });
      document.querySelector('[data-action="toggle-historical"]').addEventListener('click', () => {
        state.hideHistorical = !state.hideHistorical;
        state.quality = state.hideHistorical ? '' : 'history';
        el('qualityFilter').value = state.quality;
        applyFilterChange('quality');
        showToast(state.hideHistorical ? '已隐藏历史/临时表。' : '已显示历史/临时表。');
      });
      document.querySelectorAll('[data-chat-nav]').forEach(btn => {
        btn.addEventListener('click', () => handleChatNav(btn.dataset.chatNav));
      });
      document.querySelectorAll('[data-chat-prompt]').forEach(btn => {
        btn.addEventListener('click', () => usePrompt(btn.dataset.chatPrompt));
      });
      document.addEventListener('click', e => {
        const target = e.target.closest('[data-agent-open-workbench]');
        if (target) openWorkbenchEntity(target.dataset.agentOpenWorkbench);
      });
      document.addEventListener('click', handleAnnotationPageClick);
      document.querySelectorAll('[data-drill]').forEach(btn => {
        btn.addEventListener('click', () => handleBottomDrillDown(btn.dataset.drill));
      });
      window.addEventListener('keydown', e => {
        if (e.key === '/' && document.activeElement !== el('searchInput')) {
          e.preventDefault(); el('searchInput').focus();
        }
        if (e.key === 'Escape') {
          if (document.querySelector('.graph-card.fullscreen')) toggleGraphFullscreen(false);
          el('inspector').classList.remove('open');
          closeAnnotationForm();
        }
      });
      el('inspector').addEventListener('click', e => {
        if (e.target === el('inspector')) el('inspector').classList.remove('open');
      });
      switchAppView(state.appView);
    }

    function applyFilterChange(reason) {
      state.database = el('databaseFilter').value;
      state.domain = el('domainFilter').value;
      state.evidence = el('evidenceFilter').value;
      state.hop = Number(el('hopFilter').value);
      state.quality = el('qualityFilter').value;
      state.hideHistorical = state.quality !== 'history';
      state.scenario = '';
      updateSchemaControls();
      const candidate = bestTableForCurrentFilters();
      if (candidate) {
        state.selected = candidate;
      }
      renderScenarios(); renderGraph(); renderDetail(); renderAnalysis();
      if (reason && !candidate) showToast('当前筛选条件没有匹配实体，请调整筛选。');
    }

    function setSchemaDatabase(value) {
      state.database = value;
      el('databaseFilter').value = value;
      el('schemaQuickFilter').value = value;
      applyFilterChange('schema');
      showToast(value ? `已切换 Schema：${value}，搜索和图谱限定在该库。` : '已切换为全部库搜索。');
    }

    function updateSchemaControls() {
      if (el('databaseFilter')) el('databaseFilter').value = state.database;
      if (el('schemaQuickFilter')) el('schemaQuickFilter').value = state.database;
      updateSearchPlaceholder();
    }

    function updateSearchPlaceholder() {
      const scope = state.database || '全部库';
      el('searchInput').placeholder = `当前 Schema 内搜索：${scope}，输入实体、字段、表名，例如 DEVICEID / ipranlooptopo / rm_res_intf`;
    }

    function switchAppView(view) {
      state.appView = view;
      const chat = el('chatShell');
      const workbench = el('workbenchView');
      chat.hidden = view !== 'chat';
      workbench.hidden = view !== 'workbench';
      document.querySelectorAll('[data-chat-nav]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.chatNav === (view === 'workbench' ? 'workbench' : 'new'));
      });
      if (view === 'chat') {
        setTimeout(() => el('agentInput').focus(), 60);
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }

    function handleChatNav(nav) {
      if (nav === 'workbench') {
        switchAppView('workbench');
        showToast('已进入数据库实体工作台。');
        return;
      }
      switchAppView('chat');
      if (nav === 'new') {
        resetAgentConversation();
        showToast('已新建聊天。');
      } else if (nav === 'search') {
        el('agentInput').value = '';
        el('agentInput').placeholder = '搜索历史或继续输入能调业务问题...';
        showToast('当前版本保留本地最近问题入口，可直接输入关键词继续追问。');
      } else if (nav === 'sql') {
        usePrompt('帮我生成只读 SQL，排查 servopen.device 和 loopdevinfo 的关联，必须带 LIMIT。');
      } else {
        openAgentSettings();
      }
    }

    function usePrompt(prompt) {
      switchAppView('chat');
      el('agentInput').value = prompt || '';
      el('agentInput').focus();
    }

    function resetAgentConversation() {
      el('agentMessages').innerHTML = '<div class="agent-msg assistant"><div class="agent-markdown"><p>可以问我：IPRAN 拓扑不显示怎么排查、<code>servopen.device</code> 和 <code>loopdevinfo</code> 怎么关联、<code>res</code> 设备端口链路怎么查。回答会标注本地证据、建议 SQL 和关系链路。</p></div></div>';
      state.agentAttachments = [];
      renderAgentAttachments();
      renderAgentEvidence({ tables: [] });
    }

    function openAgentSettings() {
      switchAppView('chat');
      const saved = JSON.parse(localStorage.getItem('nengtiao-agent-settings') || '{}');
      if (saved.provider) el('settingsProvider').value = saved.provider;
      if (saved.model) el('settingsModel').value = saved.model;
      if (saved.baseUrl) el('settingsBaseUrl').value = saved.baseUrl;
      el('settingsApiKey').value = '';
      el('agentSettings').classList.add('open');
    }

    function closeAgentSettings() {
      el('agentSettings').classList.remove('open');
    }

    function saveAgentSettingsDraft() {
      const draft = {
        provider: el('settingsProvider').value,
        model: el('settingsModel').value.trim(),
        baseUrl: el('settingsBaseUrl').value.trim(),
        savedAt: nowText()
      };
      localStorage.setItem('nengtiao-agent-settings', JSON.stringify(draft));
      if (draft.model) {
        const select = el('agentModelSelect');
        if (![...select.options].some(opt => opt.value === draft.model)) {
          select.add(new Option(`${draft.provider} · ${draft.model}`, draft.model));
        }
        select.value = draft.model;
      }
      closeAgentSettings();
      showToast('已保存模型配置草稿。API Key 请通过后端环境变量注入。');
    }

    async function handleAgentFiles(fileList) {
      const files = Array.from(fileList || []);
      for (const file of files) {
        const item = { name: file.name, type: file.type || 'text/plain', size: file.size, content: '' };
        if (/^image\//.test(item.type)) {
          item.content = `[图片附件：${file.name}，${Math.round(file.size / 1024)}KB。当前版本先记录图片元信息，后续接多模态模型后可读取图片内容。]`;
        } else {
          const text = await file.text();
          item.content = text.slice(0, 8000);
          if (text.length > 8000) item.content += '\n...[内容过长，已截取前 8000 字符]';
        }
        state.agentAttachments.push(item);
      }
      el('agentFileInput').value = '';
      renderAgentAttachments();
      showToast(`已添加 ${files.length} 个附件，会随下一次提问提交分析。`);
    }

    function renderAgentAttachments() {
      const box = el('agentAttachments');
      if (!box) return;
      box.classList.toggle('show', state.agentAttachments.length > 0);
      box.innerHTML = state.agentAttachments.map((file, index) => `
        <span class="attachment-chip">📎 ${escapeHtml(file.name)} <button type="button" data-remove-attachment="${index}" aria-label="移除附件">×</button></span>
      `).join('');
      box.querySelectorAll('[data-remove-attachment]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.agentAttachments.splice(Number(btn.dataset.removeAttachment), 1);
          renderAgentAttachments();
        });
      });
    }

    function openWorkbenchEntity(tableId) {
      if (tableId && byId.has(tableId)) {
        const table = byId.get(tableId);
        if (table.database && table.database !== state.database) {
          state.database = table.database;
          updateSchemaControls();
        }
        state.selected = tableId;
        renderScenarios(); renderGraph(); renderDetail(); renderAnalysis();
        selectTable(tableId, { focusDetail: true });
      }
      switchAppView('workbench');
      showToast(tableId ? `已打开实体工作台并定位：${tableId}` : '已打开数据库实体工作台。');
    }

    function handleBottomDrillDown(type) {
      if (type === 'domain') {
        handleKpiDrillDown('entities');
      } else if (type === 'relation') {
        handleKpiDrillDown('relations');
      } else if (type === 'hotspot') {
        const hot = [...relationCountByNode.entries()].filter(([id]) => byId.has(id)).sort((a,b) => b[1] - a[1])[0];
        if (hot) {
          selectTable(hot[0], { focusDetail: true });
          scrollMainTo(document.querySelector('[data-section="graph"]'));
          showToast(`已聚焦热点实体：${hot[0]}`);
        }
      } else if (type === 'quality') {
        handleKpiDrillDown('quality');
      }
    }

    function scrollMainTo(target) {
      if (!target) return;
      const stickyOffset = 82;
      const top = target.getBoundingClientRect().top + window.scrollY - stickyOffset;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      target.classList.remove('section-pulse');
      void target.offsetWidth;
      target.classList.add('section-pulse');
    }

    function scrollToElement(target) {
      scrollMainTo(target);
    }

    function activateDetailTab(tabName) {
      const tab = document.querySelector(`.tab[data-tab="${tabName}"]`);
      if (tab) tab.click();
      focusDetailPanel();
    }

    function focusDetailPanel() {
      scrollMainTo(el('detailPanel'));
    }

    function resetFilters() {
      Object.assign(state, { search:'', database:'servopen', domain:'', evidence:'', hop:1, quality:'', hideHistorical:true, scenario:'ipran-topology', selected:'servopen.device' });
      el('searchInput').value = '';
      el('databaseFilter').value = state.database;
      el('schemaQuickFilter').value = state.database;
      el('domainFilter').value = '';
      el('evidenceFilter').value = '';
      el('hopFilter').value = '1';
      el('qualityFilter').value = '';
      updateSearchPlaceholder();
      renderScenarios(); renderGraph(); renderDetail(); renderAnalysis();
    }

    function setZoom(value) {
      state.zoom = Math.min(1.45, Math.max(.68, value));
      el('graphCanvas').style.transform = `scale(${state.zoom})`;
    }

    function toggleGraphFullscreen(force) {
      const card = document.querySelector('.graph-card');
      const button = el('fullscreenGraph');
      const next = typeof force === 'boolean' ? force : !card.classList.contains('fullscreen');
      card.classList.toggle('fullscreen', next);
      document.body.classList.toggle('graph-fullscreen', next);
      button.classList.toggle('active', next);
      button.textContent = next ? '×' : '⛶';
      button.title = next ? '退出全屏' : '全屏查看';
      setTimeout(() => {
        renderGraph();
        setZoom(1);
      }, 80);
      showToast(next ? '已进入关系图谱全屏视图，按 ESC 可退出。' : '已退出关系图谱全屏视图。');
    }

    function renderKpis() {
      const weakRelations = data.relations.filter(r => r.type === '字段与命名推断').length;
      const confirmedRelations = data.relations.length - weakRelations;
      const coreDomains = new Set(data.tables.filter(t => ['servopen','res'].includes(t.database)).map(t => t.domain)).size;
      const historical = data.tables.filter(t => t.historical).length;
      const score = Math.max(60, Math.round((confirmedRelations / Math.max(data.relations.length, 1)) * 100));
      const kpis = [
        ['entities', '▦', '实体总数', data.snapshot.objectCount, '业务库 ' + data.snapshot.databaseCount],
        ['relations', '☍', '关系链路数', data.snapshot.relationCount, '确认 ' + fmt(confirmedRelations)],
        ['core', '◆', '核心主题域', coreDomains, 'servopen / res'],
        ['weak', '!', '弱关系待复核', weakRelations, '需结合业务校验'],
        ['samples', '◷', '核心样例表', Object.keys(data.samples || {}).length, '每表最多 10 条'],
        ['quality', '☑', '质量评分', score + ' 分', '外键事实不混推断']
      ];
      const colors = ['#2f74ff','#5b7cfa','#7c4dff','#ff9f1c','#22b573','#16a36f'];
      el('kpiGrid').innerHTML = kpis.map((k, i) => `
        <button class="kpi" type="button" data-kpi="${escapeHtml(k[0])}" title="点击下钻查看 ${escapeHtml(k[2])}">
          <div class="kpi-icon" style="background:linear-gradient(135deg, ${colors[i]}, ${i === 3 ? '#ff6b4a' : '#7fb3ff'})">${k[1]}</div>
          <div><strong>${escapeHtml(k[3])}</strong><span>${escapeHtml(k[2])}　<em>${escapeHtml(k[4])}</em></span></div>
        </button>
      `).join('');
      el('kpiGrid').querySelectorAll('[data-kpi]').forEach(btn => btn.addEventListener('click', () => handleKpiDrillDown(btn.dataset.kpi)));
    }

    function handleKpiDrillDown(type) {
      const visibleTables = data.tables.filter(matchesTableFilters);
      const confirmedRelations = data.relations.filter(r => isConfirmed(r.type));
      const weakRelations = data.relations.filter(r => r.type === '字段与命名推断');
      const sampleTables = Object.keys(data.samples || {}).map(id => byId.get(id)).filter(Boolean);
      let title = '数据下钻';
      let html = '';
      if (type === 'entities') {
        title = `实体总数下钻 - ${state.database || '全部库'}`;
        html = `<div class="hint">当前筛选范围内实体 ${fmt(visibleTables.length)} 张。点击任意表可切到右侧字段详情。</div>${renderTableDrillList(visibleTables)}`;
        scrollMainTo(document.querySelector('[data-section="filters"]'));
      } else if (type === 'relations') {
        title = '关系链路下钻';
        html = `<div class="drill-summary"><span class="tag strong">确认关系 ${fmt(confirmedRelations.length)}</span><span class="tag">全部关系 ${fmt(data.relations.length)}</span></div>${renderRelationDrillList(data.relations.slice(0, 120))}`;
        scrollMainTo(document.querySelector('[data-section="graph"]'));
      } else if (type === 'core') {
        title = '核心主题域下钻 - servopen / res';
        const coreTables = data.tables.filter(t => ['servopen','res'].includes(t.database) && !t.historical);
        html = `<div class="hint">核心主题域聚焦 servopen 与 res。点击表名可查看字段和关系。</div>${renderTableDrillList(coreTables)}`;
      } else if (type === 'weak') {
        title = '弱关系待复核';
        state.evidence = '字段与命名推断';
        el('evidenceFilter').value = state.evidence;
        html = `<div class="hint">以下关系仅来自字段名和命名模式推断，不能当作数据库外键事实。</div>${renderRelationDrillList(weakRelations.slice(0, 160))}`;
        renderGraph();
      } else if (type === 'samples') {
        title = '核心样例表';
        html = `<div class="hint">这些表内置了脱敏样例数据，更多样例请到快照 samples 目录查看。</div>${renderTableDrillList(sampleTables)}`;
      } else if (type === 'quality') {
        title = '数据质量复核';
        html = `<div class="drill-summary"><span class="tag strong">显式外键 ${fmt(data.relations.filter(r => r.type === '外键确认').length)}</span><span class="tag strong">SQL/视图确认 ${fmt(data.relations.filter(r => r.type === 'SQL/视图确认').length)}</span><span class="tag">命名推断 ${fmt(weakRelations.length)}</span></div><div class="hint">当前评分强调“不要把推断关系当外键事实”。优先复核弱关系和历史/临时表。</div>${renderRelationDrillList(weakRelations.slice(0, 80))}`;
        scrollMainTo(document.querySelector('[data-section="quality"]'));
      }
      openModal(title, html);
      showToast('已打开下钻明细。');
    }

    function renderTableDrillList(tables) {
      const list = tables.slice(0, 120);
      return `<div class="drill-list">${list.map(t => `<button class="drill-row" type="button" data-drill-table="${escapeHtml(t.id)}"><span><strong>${escapeHtml(t.id)}</strong><small>${escapeHtml(t.domain)} · 字段 ${fmt(t.columnCount)} · 索引 ${fmt(t.indexes?.length || 0)}${t.historical ? ' · 历史/临时表' : ''}</small></span><span class="tag">${escapeHtml(t.type)}</span></button>`).join('') || '<div class="hint">当前范围暂无实体。</div>'}${tables.length > list.length ? `<div class="hint">仅展示前 ${list.length} 条，请结合 Schema、分类或搜索继续收敛。</div>` : ''}</div>`;
    }

    function renderRelationDrillList(rels) {
      return `<div class="drill-list">${rels.map(r => `<button class="drill-row" type="button" data-drill-table="${escapeHtml(r.source)}"><span><strong>${escapeHtml(r.source)}</strong> → <strong>${escapeHtml(r.target)}</strong><small>${escapeHtml(r.detail || r.evidence || '')}</small></span><span class="tag">${escapeHtml(r.type)}</span></button>`).join('') || '<div class="hint">当前范围暂无关系。</div>'}</div>`;
    }

    function renderLegends() {
      const domainCounts = groupCount(data.tables, 'domain');
      const top = Object.entries(domainCounts).sort((a,b) => b[1] - a[1]).slice(0, 7);
      el('domainLegend').innerHTML = top.map(([domain, count]) => `
        <div class="legend-item"><span class="legend-dot" style="background:${domainPalette[domain] || '#9aa6ba'}"></span>${escapeHtml(domain)}<span style="margin-left:auto;color:var(--muted)">${fmt(count)}</span></div>
      `).join('');
    }

    function renderScenarios() {
      el('scenarioList').innerHTML = data.scenarios.map(s => `
        <button class="scenario ${state.scenario === s.id ? 'active' : ''}" data-id="${escapeHtml(s.id)}">
          ${escapeHtml(s.title)}
        </button>
      `).join('');
      el('scenarioList').querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => selectScenario(btn.dataset.id)));
    }

    function selectScenario(id) {
      const s = data.scenarios.find(x => x.id === id);
      if (!s) return;
      state.scenario = id;
      state.selected = s.nodes[0];
      state.search = '';
      state.database = dbName(s.nodes[0]) || 'servopen';
      state.domain = '';
      state.evidence = '';
      state.hop = 1;
      state.quality = '';
      state.hideHistorical = true;
      el('searchInput').value = '';
      el('databaseFilter').value = state.database;
      el('schemaQuickFilter').value = state.database;
      el('domainFilter').value = '';
      el('evidenceFilter').value = '';
      el('hopFilter').value = '1';
      el('qualityFilter').value = '';
      updateSearchPlaceholder();
      renderScenarios(); renderGraph(); renderDetail(); renderAnalysis();
    }

    function selectTable(id, options = {}) {
      if (!byId.has(id)) return;
      const t = byId.get(id);
      state.selected = id;
      state.scenario = '';
      state.database = t.database || state.database;
      el('databaseFilter').value = state.database;
      el('schemaQuickFilter').value = state.database;
      updateSearchPlaceholder();
      renderScenarios(); renderGraph(); renderDetail(); renderAnalysis();
      if (options.focusDetail) {
        activateDetailTab('fields');
        showToast(`已打开 ${id} 的字段详情。`);
      }
    }

    function searchNodes() {
      if (!state.search) return [];
      return data.tables.filter(t => {
        if (!matchesTableFilters(t)) return false;
        const text = [t.id, t.domain, t.type, ...(t.primaryKeys || []), ...(t.columns || []).map(c => `${c.name} ${c.comment}`)].join(' ').toLowerCase();
        return text.includes(state.search);
      }).slice(0, 30).map(t => t.id);
    }

    function graphModel() {
      let seed = [];
      const scenario = data.scenarios.find(s => s.id === state.scenario);
      if (state.search) seed = searchNodes();
      else if (scenario) seed = scenario.nodes;
      else seed = [state.selected];

      const nodes = new Set(seed.filter(id => byId.has(id)));
      const rels = [];
      for (const id of [...nodes]) {
        for (const r of filteredRelationsFor(id).slice(0, state.hop === 1 ? 18 : 28)) {
          const other = r.source === id ? r.target : r.source;
          if (byId.has(other)) {
            nodes.add(other);
            rels.push(r);
          }
        }
      }
      if (state.hop === 2) {
        for (const id of [...nodes].slice(0, 24)) {
          for (const r of filteredRelationsFor(id).slice(0, 8)) {
            const other = r.source === id ? r.target : r.source;
            if (byId.has(other)) {
              nodes.add(other);
              rels.push(r);
            }
          }
        }
      }
      const cleanNodes = [...nodes].filter(id => {
        const t = byId.get(id);
        if (!t) return false;
        return matchesGraphNode(t);
      }).slice(0, 54);
      const cleanSet = new Set(cleanNodes);
      const cleanRels = uniqueRelations(rels).filter(r => cleanSet.has(r.source) && cleanSet.has(r.target)).slice(0, 88);
      if (!cleanSet.has(state.selected) && cleanNodes.length) state.selected = cleanNodes[0];
      return { nodes: cleanNodes, rels: cleanRels };
    }

    function uniqueRelations(rels) {
      const seen = new Set();
      return rels.filter(r => {
        const k = `${r.source}|${r.target}|${r.type}|${r.detail}`;
        if (seen.has(k)) return false;
        seen.add(k); return true;
      });
    }

    function renderGraph() {
      const canvas = el('graphCanvas');
      const svg = el('edgeSvg');
      canvas.querySelectorAll('.table-node,.edge-label').forEach(n => n.remove());
      svg.innerHTML = '';
      const { nodes, rels } = graphModel();
      const work = el('graphWork');
      const w = Math.max(work.clientWidth || 900, 360);
      const h = Math.max(work.clientHeight || 520, 520);
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      const center = { x: w * .52, y: h * .48 };
      const positions = layoutNodes(nodes, center, w, h);
      state.graphPositions = positions;
      state.graphRels = rels;
      redrawGraphLinks();
      for (const id of nodes) renderNode(canvas, id, positions.get(id));
      renderPathStrip(nodes, rels);
      renderDetail();
      el('crumbEntity').textContent = state.selected;
      updateSchemaControls();
    }

    function layoutNodes(nodes, center, w, h) {
      const positions = new Map();
      const selected = nodes.includes(state.selected) ? state.selected : nodes[0];
      if (selected) positions.set(selected, center);
      const rest = nodes.filter(id => id !== selected);
      const selectedRels = new Set((relationsByNode.get(selected) || []).flatMap(r => [r.source, r.target]));
      const direct = rest.filter(id => selectedRels.has(id));
      const indirect = rest.filter(id => !selectedRels.has(id));
      placeRing(direct, Math.min(w, h) * .33, -Math.PI / 2, center, positions);
      placeRing(indirect, Math.min(w, h) * .47, -Math.PI / 2 + .18, center, positions);
      resolveGraphOverlaps(positions, w, h);
      return positions;
    }

    function placeRing(items, radius, start, center, positions) {
      const count = Math.max(items.length, 1);
      items.forEach((id, i) => {
        const angle = start + i * (Math.PI * 2 / count);
        const jitter = (i % 2 ? 18 : -12);
        positions.set(id, {
          x: center.x + Math.cos(angle) * (radius + jitter),
          y: center.y + Math.sin(angle) * (radius + jitter)
        });
      });
    }

    function resolveGraphOverlaps(positions, w, h, fixedId = '') {
      const nodeWidth = 236;
      const nodeHeight = 154;
      const marginX = 128;
      const marginY = 86;
      const entries = [...positions.entries()];
      for (let pass = 0; pass < 18; pass++) {
        let changed = false;
        for (let i = 0; i < entries.length; i++) {
          for (let j = i + 1; j < entries.length; j++) {
            const a = entries[i][1];
            const b = entries[j][1];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const overlapX = nodeWidth - Math.abs(dx);
            const overlapY = nodeHeight - Math.abs(dy);
            if (overlapX > 0 && overlapY > 0) {
              const pushX = (overlapX / 2) + 14;
              const pushY = (overlapY / 2) + 12;
              const sx = dx >= 0 ? 1 : -1;
              const sy = dy >= 0 ? 1 : -1;
              const aFixed = entries[i][0] === fixedId;
              const bFixed = entries[j][0] === fixedId;
              if (overlapX < overlapY) {
                if (!aFixed) a.x -= sx * (bFixed ? pushX * 2 : pushX);
                if (!bFixed) b.x += sx * (aFixed ? pushX * 2 : pushX);
              } else {
                if (!aFixed) a.y -= sy * (bFixed ? pushY * 2 : pushY);
                if (!bFixed) b.y += sy * (aFixed ? pushY * 2 : pushY);
              }
              changed = true;
            }
          }
        }
        for (const [id, p] of entries) {
          if (id === fixedId) continue;
          p.x = Math.max(marginX, Math.min(w - marginX, p.x));
          p.y = Math.max(marginY, Math.min(h - marginY, p.y));
        }
        if (!changed) break;
      }
    }

    function redrawGraphLinks() {
      const canvas = el('graphCanvas');
      const svg = el('edgeSvg');
      if (!canvas || !svg) return;
      svg.innerHTML = '';
      canvas.querySelectorAll('.edge-label').forEach(n => n.remove());
      renderEdges(svg, state.graphRels || [], state.graphPositions || new Map());
      renderEdgeLabels(canvas, state.graphRels || [], state.graphPositions || new Map());
    }

    function applyGraphPositionsToNodes() {
      document.querySelectorAll('.table-node[data-id]').forEach(node => {
        const pos = state.graphPositions.get(node.dataset.id);
        if (!pos) return;
        node.style.left = `${pos.x}px`;
        node.style.top = `${pos.y}px`;
      });
    }

    function renderEdges(svg, rels, positions) {
      for (const rel of rels) {
        const a = positions.get(rel.source);
        const b = positions.get(rel.target);
        if (!a || !b) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const curve = Math.min(80, Math.max(24, Math.hypot(dx, dy) * .12));
        const c1 = { x: mx - dy / Math.hypot(dx, dy || 1) * curve, y: my + dx / Math.hypot(dx, dy || 1) * curve };
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M ${a.x} ${a.y} Q ${c1.x} ${c1.y} ${b.x} ${b.y}`);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', relationColor(rel.type));
        path.setAttribute('stroke-width', rel.curated || isConfirmed(rel.type) ? '2.2' : '1.4');
        path.setAttribute('stroke-dasharray', rel.type === '字段与命名推断' ? '7 6' : '');
        path.setAttribute('opacity', rel.curated ? '.92' : isConfirmed(rel.type) ? '.72' : '.46');
        svg.appendChild(path);
      }
    }

    function renderEdgeLabels(canvas, rels, positions) {
      for (const rel of rels.slice(0, 28)) {
        const a = positions.get(rel.source);
        const b = positions.get(rel.target);
        if (!a || !b) continue;
        if (!rel.curated && !isConfirmed(rel.type) && rel.type !== '字段与命名推断') continue;
        const label = document.createElement('div');
        label.className = 'edge-label';
        label.style.left = `${(a.x + b.x) / 2}px`;
        label.style.top = `${(a.y + b.y) / 2 - 10}px`;
        label.textContent = edgeLabelText(rel);
        canvas.appendChild(label);
      }
    }

    function edgeLabelText(rel) {
      const detail = rel.detail || rel.evidence || rel.type;
      const fieldMatch = detail.match(/([A-Za-z0-9_./]+)\s*(?:->|→|=|关联|匹配)\s*([A-Za-z0-9_./]+)/);
      if (fieldMatch) return `${fieldMatch[1]} → ${fieldMatch[2]}`;
      if (detail.length <= 28) return detail;
      return `${rel.type.replace('确认', '')}${rel.type === '字段与命名推断' ? ' 推断' : ''}`;
    }

    function renderNode(canvas, id, pos) {
      const t = byId.get(id);
      const node = document.createElement('button');
      node.className = `table-node graph-node ${id === state.selected ? 'selected' : ''} ${t.historical ? 'hist' : ''}`;
      node.style.left = `${pos.x}px`;
      node.style.top = `${pos.y}px`;
      node.style.borderColor = id === state.selected ? domainPalette[t.domain] : `${domainPalette[t.domain] || '#9aa6ba'}88`;
      node.dataset.id = id;
      node.innerHTML = `
        ${id === state.selected ? '<span class="node-ring"></span>' : ''}
        <div class="node-head"><b>${escapeHtml(shortName(id))}</b><span>${escapeHtml(t.database)}</span></div>
        <div class="node-fields">${renderGraphFieldRows(t)}</div>
      `;
      node.addEventListener('click', () => {
        if (node.dataset.dragged === 'true') return;
        selectTable(id, { focusDetail: true });
      });
      node.addEventListener('dblclick', () => openInspector(id));
      node.addEventListener('pointerdown', event => beginGraphDrag(event, id, node));
      canvas.appendChild(node);
    }

    function beginGraphDrag(event, id, node) {
      if (event.button !== 0) return;
      const current = state.graphPositions.get(id);
      if (!current) return;
      event.preventDefault();
      try { node.setPointerCapture?.(event.pointerId); } catch (err) {}
      node.classList.add('dragging');
      state.dragState = {
        id,
        pointerId: event.pointerId,
        node,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: current.x,
        startY: current.y,
        moved: false
      };
      node.addEventListener('pointermove', moveGraphDrag);
      node.addEventListener('pointerup', endGraphDrag);
      node.addEventListener('pointercancel', endGraphDrag);
    }

    function moveGraphDrag(event) {
      const drag = state.dragState;
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      const work = el('graphWork');
      const rect = work.getBoundingClientRect();
      const dx = (event.clientX - drag.startClientX) / Math.max(state.zoom, .1);
      const dy = (event.clientY - drag.startClientY) / Math.max(state.zoom, .1);
      const marginX = 118;
      const marginY = 78;
      const next = {
        x: Math.max(marginX, Math.min(rect.width - marginX, drag.startX + dx)),
        y: Math.max(marginY, Math.min(rect.height - marginY, drag.startY + dy))
      };
      drag.moved = drag.moved || Math.abs(dx) > 3 || Math.abs(dy) > 3;
      state.graphPositions.set(drag.id, next);
      drag.node.style.left = `${next.x}px`;
      drag.node.style.top = `${next.y}px`;
      redrawGraphLinks();
    }

    function endGraphDrag(event) {
      const drag = state.dragState;
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag.node.classList.remove('dragging');
      try { drag.node.releasePointerCapture?.(event.pointerId); } catch (err) {}
      drag.node.removeEventListener('pointermove', moveGraphDrag);
      drag.node.removeEventListener('pointerup', endGraphDrag);
      drag.node.removeEventListener('pointercancel', endGraphDrag);
      if (drag.moved) {
        const work = el('graphWork');
        const rect = work.getBoundingClientRect();
        resolveGraphOverlaps(state.graphPositions, Math.max(rect.width, 900), Math.max(rect.height, 520), drag.id);
        applyGraphPositionsToNodes();
        redrawGraphLinks();
        drag.node.dataset.dragged = 'true';
        setTimeout(() => { delete drag.node.dataset.dragged; }, 0);
      }
      state.dragState = null;
    }

    function renderGraphFieldRows(t) {
      const primaryKeys = new Set((t.primaryKeys || []).map(x => x.toLowerCase()));
      const indexed = new Set((t.indexes || []).flatMap(idx => idx.columns || []).map(x => String(x).toLowerCase()));
      const relationFields = new Set((relationsByNode.get(t.id) || []).flatMap(rel => relationFieldCandidates(rel, t.id)).map(x => x.toLowerCase()));
      const columns = [...(t.columns || [])]
        .sort((a, b) => fieldRank(a, primaryKeys, relationFields, indexed) - fieldRank(b, primaryKeys, relationFields, indexed))
        .slice(0, 4);
      if (!columns.length) {
        return `<div class="node-field"><span class="field-key blank"></span><b>未采集字段</b><em>-</em></div>`;
      }
      return columns.map(c => {
        const name = String(c.name || '');
        const lower = name.toLowerCase();
        const keyClass = primaryKeys.has(lower) ? '' : relationFields.has(lower) ? 'fk' : indexed.has(lower) || c.key ? 'idx' : 'blank';
        const keyText = primaryKeys.has(lower) ? 'PK' : relationFields.has(lower) ? 'R' : indexed.has(lower) || c.key ? 'I' : '';
        return `<div class="node-field"><span class="field-key ${keyClass}">${keyText}</span><b>${escapeHtml(name)}</b><em>${escapeHtml(shortType(c.type || ''))}</em></div>`;
      }).join('');
    }

    function fieldRank(column, primaryKeys, relationFields, indexed) {
      const name = String(column.name || '').toLowerCase();
      if (primaryKeys.has(name)) return 0;
      if (relationFields.has(name)) return 1;
      if (indexed.has(name) || column.key) return 2;
      return 3;
    }

    function relationFieldCandidates(rel, tableId) {
      const own = tableId === rel.source ? rel.sourceField : rel.targetField;
      const candidates = [];
      if (own) candidates.push(...String(own).split(/[,/+\s]+/));
      const detail = `${rel.detail || ''} ${rel.evidence || ''}`;
      for (const token of detail.matchAll(/\b[A-Za-z][A-Za-z0-9_]{2,}\b/g)) {
        candidates.push(token[0]);
      }
      return candidates.filter(Boolean);
    }

    function shortType(type) {
      return String(type).replace(/\s+/g, '').replace(/unsigned/i, 'uns').slice(0, 11);
    }

    function renderPathStrip(nodes, rels) {
      const s = data.scenarios.find(x => x.id === state.scenario);
      const confirmed = rels.filter(r => isConfirmed(r.type)).length;
      const weak = rels.length - confirmed;
      const chips = [
        `<span>当前图谱</span>`,
        `<span class="path-chip">${escapeHtml(s ? s.title : state.selected)}</span>`,
        `<span>节点 ${nodes.length}</span>`,
        `<span>关系 ${rels.length}</span>`,
        `<span>确认 ${confirmed}</span>`,
        `<span>推断 ${weak}</span>`
      ];
      el('pathStrip').innerHTML = chips.join('');
    }

    function renderDetail() {
      const t = byId.get(state.selected);
      if (!t) return;
      const rels = (relationsByNode.get(t.id) || []).slice(0, 80);
      const sampleRows = data.samples?.[t.id] || [];
      const scenarioChecks = data.scenarios.filter(s => s.nodes.includes(t.id)).flatMap(s => s.checks.map(c => ({ title:s.title, check:c })));
      el('detailPanel').innerHTML = `
        <div class="detail-inspector-head">
          <span class="quality">数据质量：${t.historical ? '历史表' : '优良'}</span>
          <div class="detail-title">
            <div class="entity-icon" style="background:linear-gradient(135deg, ${domainPalette[t.domain] || '#2f74ff'}, #7fb3ff)">${tableIcon(t)}</div>
            <div>
              <h2>${escapeHtml(shortName(t.id))}</h2>
              <div class="detail-meta">${escapeHtml(t.database)} · ${escapeHtml(t.domain)} · ${escapeHtml(t.type)}</div>
            </div>
          </div>
          <div class="detail-facts">
            <div class="detail-fact"><b>主键</b><span>${(t.primaryKeys || []).map(x => `<span class="tag strong">${escapeHtml(x)}</span>`).join('') || '-'}</span></div>
            <div class="detail-fact"><b>规模</b><span>${fmt(t.columnCount)} 字段 · ${fmt(t.indexes?.length || 0)} 索引 · ${fmt(rels.length)} 关系</span></div>
            <div class="detail-fact"><b>样例</b><span>${t.sample?.available ? '已导出样例' : '无样例文件'} · ${escapeHtml(t.sample?.orderRule || '未记录排序规则')}</span></div>
          </div>
        </div>
        <div class="tabs">
          <button class="tab active" data-tab="fields">字段详情</button>
          <button class="tab" data-tab="relations">关系详情</button>
          <button class="tab" data-tab="samples">样例数据</button>
          <button class="tab" data-tab="impact">影响分析</button>
        </div>
        <div class="detail-body" id="detailBody"></div>
      `;
      document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => renderDetailTab(tab.dataset.tab, t, rels, sampleRows, scenarioChecks)));
      renderDetailTab('fields', t, rels, sampleRows, scenarioChecks);
    }

    function renderDetailTab(tab, t, rels, sampleRows, scenarioChecks) {
      document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === tab));
      const body = el('detailBody');
      if (tab === 'fields') {
        body.innerHTML = `
          <div class="kv">
            <b>实体描述</b><span>${escapeHtml(t.domain)}类实体，来源于 ${escapeHtml(t.database)} 库。</span>
            <b>主键(PK)</b><span>${(t.primaryKeys || []).map(x => `<span class="tag strong">${escapeHtml(x)}</span>`).join('') || '-'}</span>
            <b>索引数</b><span>${t.indexes?.length || 0}</span>
            <b>字段数</b><span>${t.columnCount}</span>
            <b>样例</b><span>${t.sample?.available ? '已导出样例' : '无样例文件'} · ${escapeHtml(t.sample?.orderRule || '')}</span>
            <b>表状态</b><span>${t.historical ? '历史/备份/临时表，默认隐藏' : '当前表'}</span>
          </div>
          ${scenarioChecks.length ? `<div>${scenarioChecks.map(x => `<span class="tag strong">${escapeHtml(x.title)}</span>`).join('')}</div>` : ''}
          <div class="field-grid">
            <div class="field-row head"><span>字段名</span><span>类型</span><span>主外键</span><span>说明</span></div>
            ${(t.columns || []).map(c => `
              <div class="field-row">
                <span><code>${escapeHtml(c.name)}</code>${c.sensitive ? ' <span class="tag">敏感</span>' : ''}</span>
                <span>${escapeHtml(c.type)}</span>
                <span>${escapeHtml(c.key || '-')}</span>
                <span>${escapeHtml(c.comment || '未采集字段备注')}</span>
              </div>
            `).join('')}
          </div>
          <button class="btn primary" onclick="openInspector('${escapeHtml(t.id)}')">查看血缘弹窗</button>
        `;
      } else if (tab === 'relations') {
        body.innerHTML = `
          ${rels.map(r => `<div class="rel-row" onclick="selectTable('${escapeHtml(r.source === t.id ? r.target : r.source)}', { focusDetail: true })">
            <div><strong>${escapeHtml(r.source)}</strong> → <strong>${escapeHtml(r.target)}</strong></div>
            <div><span class="tag strong">${escapeHtml(r.type)}</span><span class="tag">置信度 ${Math.round((r.confidence || 0) * 100)}%</span><span class="tag">${escapeHtml(r.evidence || '')}</span></div>
            <div class="hint">${escapeHtml(r.detail || '')}</div>
          </div>`).join('') || '<div class="hint">暂无上下游关系。</div>'}
        `;
      } else if (tab === 'samples') {
        body.innerHTML = sampleRows.length ? renderSampleTable(sampleRows) : `<div class="hint">该表未内置样例。核心表内置脱敏样例，其他表可到快照 samples 目录查看。</div>`;
      } else {
        const confirmed = rels.filter(r => isConfirmed(r.type)).length;
        body.innerHTML = `
          <div class="kv">
            <b>关联实体</b><span>${rels.length}</span>
            <b>确认关系</b><span>${confirmed}</span>
            <b>推断关系</b><span>${rels.length - confirmed}</span>
            <b>风险提示</b><span>${rels.some(r => r.type === '字段与命名推断') ? '存在字段推断关系，不能直接当数据库外键。' : '关系证据较强。'}</span>
          </div>
          <div class="hint">${scenarioChecks.map(x => `· ${x.check}`).join('<br>') || '暂无专题定位提示。'}</div>
          <button class="btn primary" onclick="exportMarkdown()">导出实体说明</button>
        `;
      }
    }

    function renderSampleTable(rows) {
      const cols = Object.keys(rows[0] || {}).slice(0, 18);
      return `<div class="table-wrap"><table><thead><tr>${cols.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${cols.map(c => `<td>${escapeHtml(row[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }

    function renderAnalysis() {
      const visible = data.tables.filter(matchesTableFilters);
      const domainCounts = groupCount(visible, 'domain');
      renderBars('domainBars', domainCounts, visible.length, 5, domainPalette);
      const relCounts = groupCount(data.relations.filter(r => !state.evidence || r.type === state.evidence), 'type');
      renderBars('relationBars', relCounts, data.relations.length, 5, evidencePalette);
      const hot = [...relationCountByNode.entries()].filter(([id]) => byId.has(id)).sort((a,b) => b[1] - a[1]).slice(0, 5);
      el('hotTables').innerHTML = hot.map(([id, count], i) => `<div class="rank-item"><span class="rank-no">${i + 1}</span><span>${escapeHtml(shortName(id))}<br><small>${escapeHtml(dbName(id))}</small></span><b>${fmt(count)}</b></div>`).join('');
      const weak = data.relations.filter(r => r.type === '字段与命名推断').slice(0, 5);
      el('alertList').innerHTML = weak.map(r => `<div class="alert-item"><span class="alert-dot"></span><span>${escapeHtml(shortName(r.source))} → ${escapeHtml(shortName(r.target))}<br><small>${escapeHtml(r.detail)}</small></span><b>中</b></div>`).join('');
    }

    function groupCount(items, field) {
      const out = {};
      for (const item of items) out[item[field]] = (out[item[field]] || 0) + 1;
      return out;
    }

    function renderBars(id, counts, total, limit, palette) {
      const entries = Object.entries(counts).sort((a,b) => b[1] - a[1]).slice(0, limit);
      el(id).innerHTML = entries.map(([name, count]) => `
        <div class="bar-row">
          <span>${escapeHtml(name)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct(count,total)}%;background:${palette[name] || 'linear-gradient(90deg,var(--blue),var(--blue-2))'}"></div></div>
          <b>${fmt(count)}</b>
        </div>
      `).join('');
    }

    function openModal(title, html) {
      el('modalTitle').textContent = title;
      el('modalBody').innerHTML = html;
      el('modalBody').querySelectorAll('[data-drill-table]').forEach(btn => {
        btn.addEventListener('click', () => {
          selectTable(btn.dataset.drillTable, { focusDetail: true });
          el('inspector').classList.remove('open');
        });
      });
      el('inspector').classList.add('open');
    }

    function openInspector(id) {
      const t = byId.get(id);
      if (!t) return;
      const rels = (relationsByNode.get(id) || []).slice(0, 12);
      openModal(`实体详情弹窗 - ${t.id}`, `
        <div class="kv">
          <b>数据库</b><span>${escapeHtml(t.database)}</span>
          <b>领域</b><span>${escapeHtml(t.domain)}</span>
          <b>主键</b><span>${escapeHtml((t.primaryKeys || []).join(', ') || '-')}</span>
          <b>关系数量</b><span>${rels.length}</span>
        </div>
        <h4>关系描述</h4>
        ${rels.map(r => `<div class="rel-row"><strong>${escapeHtml(r.source)}</strong> → <strong>${escapeHtml(r.target)}</strong><div>${escapeHtml(r.type)} / ${escapeHtml(r.detail)}</div></div>`).join('')}
      `);
    }

    function loadAnnotations() {
      try {
        const raw = localStorage.getItem(ANNOTATION_STORAGE_KEY);
        state.annotations = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(state.annotations)) state.annotations = [];
      } catch (err) {
        state.annotations = [];
        showToast('标注缓存读取失败，已使用空列表。');
      }
    }

    function saveAnnotations() {
      localStorage.setItem(ANNOTATION_STORAGE_KEY, JSON.stringify(state.annotations));
    }

    function toggleAnnotationMode() {
      state.annotationMode = !state.annotationMode;
      closeAnnotationForm();
      renderAnnotations();
      showToast(state.annotationMode ? '标注模式已开启：点击页面问题位置添加标注。' : '标注模式已关闭。');
    }

    function handleAnnotationPageClick(event) {
      if (!state.annotationMode) return;
      if (event.target.closest('.annotation-ui')) return;
      if (event.target.closest('.inspector')) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      createAnnotationDraft(event);
    }

    function createAnnotationDraft(event) {
      const target = findAnnotationTarget(event.target);
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const width = Math.max(rect.width, 1);
      const height = Math.max(rect.height, 1);
      state.annotationDraft = {
        id: `ann-${Date.now()}`,
        selector: uniqueSelector(target),
        targetText: describeAnnotationTarget(target),
        xPct: Math.max(0, Math.min(1, (event.clientX - rect.left) / width)),
        yPct: Math.max(0, Math.min(1, (event.clientY - rect.top) / height)),
        clientX: event.clientX,
        clientY: event.clientY,
        type: '无法点击',
        severity: '中',
        description: '',
        expected: '',
        status: 'open',
        createdAt: nowText()
      };
      openAnnotationForm(state.annotationDraft, false);
    }

    function findAnnotationTarget(target) {
      return target.closest('button,select,input,textarea,.graph-node,.tab,.scenario,.field,.kpi,.card,.detail,.side-card,.top-select,.profile,.crumbs') || target;
    }

    function describeAnnotationTarget(target) {
      const id = target.id ? `#${target.id}` : '';
      const dataId = target.dataset?.id ? `[${target.dataset.id}]` : '';
      const text = (target.innerText || target.value || target.getAttribute('aria-label') || target.title || target.placeholder || target.tagName || '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 90);
      return [target.tagName.toLowerCase(), id, dataId, text].filter(Boolean).join(' ');
    }

    function cssEscape(value) {
      if (window.CSS && CSS.escape) return CSS.escape(value);
      return String(value).replace(/[^a-zA-Z0-9_-]/g, ch => `\\${ch}`);
    }

    function uniqueSelector(target) {
      if (target.id) return `#${cssEscape(target.id)}`;
      if (target.classList.contains('graph-node') && target.dataset.id) return `.graph-node[data-id="${target.dataset.id.replaceAll('"', '\\"')}"]`;
      if (target.dataset.tab) return `[data-tab="${target.dataset.tab.replaceAll('"', '\\"')}"]`;
      if (target.dataset.id) return `[data-id="${target.dataset.id.replaceAll('"', '\\"')}"]`;
      const parts = [];
      let node = target;
      while (node && node.nodeType === 1 && node !== document.body && parts.length < 5) {
        const tag = node.tagName.toLowerCase();
        const siblings = [...node.parentNode.children].filter(x => x.tagName === node.tagName);
        const index = siblings.indexOf(node) + 1;
        parts.unshift(`${tag}:nth-of-type(${index})`);
        node = node.parentElement;
      }
      return parts.join(' > ');
    }

    function nowText() {
      return new Date().toLocaleString('zh-CN', { hour12: false });
    }

    function openAnnotationForm(annotation, editing) {
      state.annotationDraft = { ...annotation };
      el('annotationFormTitle').textContent = editing ? `编辑问题标注 ${annotation.id}` : '新增问题标注';
      el('annotationTargetText').textContent = `${annotation.targetText || annotation.selector} · ${annotation.selector}`;
      el('annotationType').value = annotation.type || '无法点击';
      el('annotationSeverity').value = annotation.severity || '中';
      el('annotationDescription').value = annotation.description || '';
      el('annotationExpected').value = annotation.expected || '';
      const panel = el('annotationFormPanel');
      const left = Math.min(Math.max((annotation.clientX || 360) + 14, 18), window.innerWidth - 440);
      const top = Math.min(Math.max((annotation.clientY || 180) + 14, 76), window.innerHeight - 430);
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.classList.add('open');
      setTimeout(() => el('annotationDescription').focus(), 0);
    }

    function closeAnnotationForm() {
      el('annotationFormPanel').classList.remove('open');
      state.annotationDraft = null;
    }

    function saveAnnotationFromForm(event) {
      event.preventDefault();
      if (!state.annotationDraft) return;
      const item = {
        ...state.annotationDraft,
        type: el('annotationType').value,
        severity: el('annotationSeverity').value,
        description: el('annotationDescription').value.trim(),
        expected: el('annotationExpected').value.trim(),
        updatedAt: nowText()
      };
      if (!item.description) {
        showToast('请填写问题描述。');
        return;
      }
      const index = state.annotations.findIndex(x => x.id === item.id);
      if (index >= 0) state.annotations[index] = item;
      else state.annotations.push(item);
      saveAnnotations();
      closeAnnotationForm();
      renderAnnotations();
      showToast('问题标注已保存。');
    }

    function renderAnnotations() {
      document.body.classList.toggle('annotating', state.annotationMode);
      el('annotationToggle').classList.toggle('active', state.annotationMode);
      el('annotationToggle').textContent = state.annotationMode ? '退出标注' : '标注模式';
      el('annotationPanel').classList.toggle('open', state.annotationMode || state.annotations.length > 0);
      el('annotationCount').textContent = state.annotations.length;
      renderAnnotationMarkers();
      renderAnnotationList();
    }

    function renderAnnotationMarkers() {
      const layer = el('annotationLayer');
      layer.innerHTML = '';
      state.annotations.forEach((item, index) => {
        const pos = annotationPosition(item);
        if (!pos) return;
        const marker = document.createElement('button');
        marker.className = `annotation-marker ${item.status === 'done' ? 'done' : ''}`;
        marker.type = 'button';
        marker.dataset.id = item.id;
        marker.style.left = `${pos.x}px`;
        marker.style.top = `${pos.y}px`;
        marker.title = `${item.type} / ${item.severity}`;
        marker.textContent = index + 1;
        marker.addEventListener('click', () => openAnnotationForm(item, true));
        layer.appendChild(marker);
      });
    }

    function annotationPosition(item) {
      const target = safeQuerySelector(item.selector);
      if (target) {
        const rect = target.getBoundingClientRect();
        if (rect.width || rect.height) {
          return {
            x: rect.left + rect.width * Number(item.xPct || .5),
            y: rect.top + rect.height * Number(item.yPct || .5)
          };
        }
      }
      if (item.clientX && item.clientY) return { x: item.clientX, y: item.clientY };
      return null;
    }

    function renderAnnotationList() {
      const list = el('annotationList');
      if (!state.annotations.length) {
        list.innerHTML = '<div class="annotation-empty">暂无标注。点击“标注模式”，再点击页面上有问题的位置即可新增。</div>';
        return;
      }
      list.innerHTML = state.annotations.map((item, index) => `
        <article class="annotation-card ${item.status === 'done' ? 'done' : ''}" data-id="${escapeHtml(item.id)}">
          <strong>#${index + 1} ${escapeHtml(item.type)} · ${escapeHtml(item.severity)} · ${item.status === 'done' ? '已处理' : '待处理'}</strong>
          <small>${escapeHtml(item.description)}</small>
          ${item.expected ? `<small>期望：${escapeHtml(item.expected)}</small>` : ''}
          <small>位置：${escapeHtml(item.targetText || item.selector)}</small>
          <div class="annotation-card-actions">
            <button class="mini-btn" data-annotation-action="locate" data-id="${escapeHtml(item.id)}" type="button">定位</button>
            <button class="mini-btn" data-annotation-action="edit" data-id="${escapeHtml(item.id)}" type="button">编辑</button>
            <button class="mini-btn" data-annotation-action="toggle" data-id="${escapeHtml(item.id)}" type="button">${item.status === 'done' ? '设为待处理' : '标记已处理'}</button>
            <button class="mini-btn danger" data-annotation-action="delete" data-id="${escapeHtml(item.id)}" type="button">删除</button>
          </div>
        </article>
      `).join('');
      list.querySelectorAll('[data-annotation-action]').forEach(btn => btn.addEventListener('click', () => handleAnnotationAction(btn.dataset.annotationAction, btn.dataset.id)));
    }

    function handleAnnotationAction(action, id) {
      const item = state.annotations.find(x => x.id === id);
      if (!item) return;
      if (action === 'locate') locateAnnotation(item);
      else if (action === 'edit') openAnnotationForm(item, true);
      else if (action === 'toggle') toggleAnnotationStatus(item);
      else if (action === 'delete') deleteAnnotation(item.id);
    }

    function safeQuerySelector(selector) {
      try {
        return selector ? document.querySelector(selector) : null;
      } catch (err) {
        return null;
      }
    }

    function locateAnnotation(item) {
      const target = safeQuerySelector(item.selector);
      if (!target) {
        showToast('原标注位置当前不可见，可能页面状态已变化。');
        return;
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      setTimeout(renderAnnotationMarkers, 350);
      showToast(`已定位到 ${item.id}`);
    }

    function toggleAnnotationStatus(item) {
      item.status = item.status === 'done' ? 'open' : 'done';
      item.updatedAt = nowText();
      saveAnnotations();
      renderAnnotations();
    }

    function deleteAnnotation(id) {
      state.annotations = state.annotations.filter(x => x.id !== id);
      saveAnnotations();
      renderAnnotations();
      showToast('标注已删除。');
    }

    function clearAnnotations() {
      if (!state.annotations.length) return;
      if (!confirm('确定清空所有问题标注？')) return;
      state.annotations = [];
      saveAnnotations();
      closeAnnotationForm();
      renderAnnotations();
      showToast('所有标注已清空。');
    }

    function exportAnnotationsMarkdown() {
      if (!state.annotations.length) {
        showToast('暂无标注可导出。');
        return;
      }
      const lines = [
        '# 能调数据库实体关系工作台问题标注',
        '',
        `- 导出时间：${nowText()}`,
        `- 页面：${location.href}`,
        `- 标注数量：${state.annotations.length}`,
        ''
      ];
      state.annotations.forEach((item, index) => {
        lines.push(`## #${index + 1} ${item.type} / ${item.severity} / ${item.status === 'done' ? '已处理' : '待处理'}`);
        lines.push('');
        lines.push(`- 位置：${item.targetText || item.selector}`);
        lines.push(`- Selector：\`${item.selector}\``);
        lines.push(`- 创建时间：${item.createdAt || '-'}`);
        lines.push(`- 更新时间：${item.updatedAt || '-'}`);
        lines.push('');
        lines.push('**问题描述**');
        lines.push('');
        lines.push(item.description || '-');
        lines.push('');
        lines.push('**期望修改**');
        lines.push('');
        lines.push(item.expected || '-');
        lines.push('');
      });
      downloadText('nengtiao-workbench-annotations.md', lines.join('\n'));
      showToast('已导出 Markdown 标注文件。');
    }

    function exportAnnotationsJson() {
      if (!state.annotations.length) {
        showToast('暂无标注可导出。');
        return;
      }
      const payload = {
        source: 'nengtiao-db-workbench',
        url: location.href,
        exportedAt: nowText(),
        annotations: state.annotations
      };
      downloadText('nengtiao-workbench-annotations.json', JSON.stringify(payload, null, 2));
      showToast('已导出 JSON 标注文件。');
    }

    function currentMermaid() {
      const { nodes, rels } = graphModel();
      const idFor = new Map(nodes.map((n, i) => [n, `N${i + 1}`]));
      const lines = ['flowchart LR'];
      nodes.forEach(n => lines.push(`  ${idFor.get(n)}["${n}"]`));
      rels.forEach(r => {
        const arrow = isConfirmed(r.type) ? '-->' : '-.->';
        lines.push(`  ${idFor.get(r.source)} ${arrow}|${r.type}: ${(r.detail || '').replaceAll('"','')}| ${idFor.get(r.target)}`);
      });
      return lines.join('\n');
    }

    function showToast(message) {
      const toast = el('toast');
      if (!toast) return;
      toast.textContent = message;
      toast.classList.add('show');
      clearTimeout(showToast.timer);
      showToast.timer = setTimeout(() => toast.classList.remove('show'), 2200);
    }

    function downloadText(filename, text) {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function copyText(text, filename) {
      const fallback = () => {
        downloadText(filename, text);
        showToast(`剪贴板不可用，已下载 ${filename}`);
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text)
          .then(() => showToast('已复制到剪贴板。'))
          .catch(fallback);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand && document.execCommand('copy');
        ta.remove();
        if (ok) showToast('已复制到剪贴板。');
        else fallback();
      }
    }

    function renderInlineMarkdown(text) {
      let html = escapeHtml(text);
      html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
      html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      return html;
    }

    function renderMarkdownTable(lines) {
      const header = lines[0].split('|').map(x => x.trim()).filter(Boolean);
      const rows = lines.slice(2).map(line => line.split('|').map(x => x.trim()).filter(Boolean));
      return '<table><thead><tr>'
        + header.map(cell => `<th>${renderInlineMarkdown(cell)}</th>`).join('')
        + '</tr></thead><tbody>'
        + rows.map(row => `<tr>${row.map(cell => `<td>${renderInlineMarkdown(cell)}</td>`).join('')}</tr>`).join('')
        + '</tbody></table>';
    }

    function renderTextMarkdownBlock(block) {
      const lines = block.split(/\r?\n/);
      const html = [];
      let i = 0;
      while (i < lines.length) {
        const line = lines[i].trim();
        if (!line) { i++; continue; }
        if (/^\|.+\|$/.test(line) && lines[i + 1] && /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(lines[i + 1].trim())) {
          const tableLines = [lines[i], lines[i + 1]];
          i += 2;
          while (i < lines.length && /^\|.+\|$/.test(lines[i].trim())) {
            tableLines.push(lines[i]);
            i++;
          }
          html.push(renderMarkdownTable(tableLines));
          continue;
        }
        if (/^#{1,3}\s+/.test(line)) {
          const level = Math.min(3, line.match(/^#+/)[0].length);
          html.push(`<h${level}>${renderInlineMarkdown(line.replace(/^#{1,3}\s+/, ''))}</h${level}>`);
          i++;
          continue;
        }
        if (/^\*\*[^*]+\*\*$/.test(line)) {
          html.push(`<h2>${renderInlineMarkdown(line.replace(/^\*\*|\*\*$/g, ''))}</h2>`);
          i++;
          continue;
        }
        if (/^[-*]\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
            items.push(`<li>${renderInlineMarkdown(lines[i].trim().replace(/^[-*]\s+/, ''))}</li>`);
            i++;
          }
          html.push(`<ul>${items.join('')}</ul>`);
          continue;
        }
        const paragraph = [line];
        i++;
        while (i < lines.length && lines[i].trim() && !/^(\||#{1,3}\s+|\*\*[^*]+\*\*$|[-*]\s+)/.test(lines[i].trim())) {
          paragraph.push(lines[i].trim());
          i++;
        }
        html.push(`<p>${renderInlineMarkdown(paragraph.join(' '))}</p>`);
      }
      return html.join('');
    }

    function renderAgentMarkdown(text) {
      const source = String(text || '');
      const parts = source.split(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g);
      let html = '';
      for (let i = 0; i < parts.length; i++) {
        if (i % 3 === 0) html += renderTextMarkdownBlock(parts[i]);
        else if (i % 3 === 1) {
          const lang = escapeHtml(parts[i] || 'text');
          const code = escapeHtml(parts[i + 1] || '');
          html += `<pre><code class="language-${lang}">${code}</code></pre>`;
          i++;
        }
      }
      return html || '<p>未返回分析内容。</p>';
    }

    function renderAgentEvidence(context) {
      const panel = el('agentEvidencePanel');
      if (!panel) return;
      const tables = (context && context.tables ? context.tables : []).slice(0, 8);
      if (!tables.length) {
        panel.innerHTML = `
          <h3>本地证据</h3>
          <p>智能体回答后会在这里列出命中的表、字段和关系等级。</p>
          <div class="evidence-card">
            <strong>servopen.device</strong>
            <small>默认核心实体 · 可打开原数据库实体工作台继续分析</small>
            <div class="evidence-tags"><span class="tag strong">设备</span><span class="tag">核心表</span></div>
            <button type="button" data-agent-open-workbench="servopen.device">打开实体工作台</button>
          </div>
        `;
        return;
      }
      panel.innerHTML = `
        <h3>本地证据</h3>
        <p>以下表和字段来自本地快照检索，推断关系不会当作真实外键。</p>
        ${tables.map(t => `
          <div class="evidence-card">
            <strong>${escapeHtml(t.id)}</strong>
            <small>${escapeHtml(t.database || dbName(t.id))} · ${escapeHtml(t.domain || '未归类')} · ${escapeHtml(t.type || '')}</small>
            <div class="evidence-tags">
              <span class="tag strong">${escapeHtml(t.domain || '实体')}</span>
              <span class="tag">${escapeHtml(t.sampleStatus || '样例状态见详情')}</span>
            </div>
            <button type="button" data-agent-open-workbench="${escapeHtml(t.id)}">打开实体工作台</button>
          </div>
        `).join('')}
      `;
    }

    function appendAgentMessage(role, text, context) {
      const box = document.createElement('div');
      box.className = `agent-msg ${role}`;
      if (role === 'assistant') box.innerHTML = `<div class="agent-markdown">${renderAgentMarkdown(text)}</div>`;
      else box.innerHTML = `<div>${escapeHtml(text)}</div>`;
      if (context && context.tables && context.tables.length) {
        const evidence = document.createElement('div');
        evidence.className = 'agent-evidence';
        evidence.innerHTML = context.tables.slice(0, 6).map(t => `<button class="tag strong" type="button" data-agent-open-workbench="${escapeHtml(t.id)}">${escapeHtml(t.id)}</button>`).join('');
        box.appendChild(evidence);
        renderAgentEvidence(context);
      }
      el('agentMessages').appendChild(box);
      el('agentMessages').scrollTop = el('agentMessages').scrollHeight;
      return box;
    }

    async function sendAgentMessage() {
      const input = el('agentInput');
      const message = input.value.trim();
      if (!message && !state.agentAttachments.length) return;
      switchAppView('chat');
      input.value = '';
      const attachmentText = state.agentAttachments.map(file => `\n\n[附件：${file.name}]\n${file.content}`).join('');
      const finalMessage = `${message || '请分析这些附件内容。'}${attachmentText}`;
      const visibleMessage = state.agentAttachments.length
        ? `${message || '请分析这些附件内容。'}\n\n已附加：${state.agentAttachments.map(f => f.name).join('、')}`
        : message;
      appendAgentMessage('user', visibleMessage);
      state.agentAttachments = [];
      renderAgentAttachments();
      const pending = appendAgentMessage('assistant', '正在检索本地库表、关系证据并调用分析服务...');
      try {
        const payload = await fetchJsonWithTimeout('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: finalMessage,
            selectedTable: state.selected,
            schema: state.database,
            conversationId: 'local-workbench',
            preferredModel: el('agentModelSelect').value
          })
        });
        pending.innerHTML = `<div class="agent-markdown">${renderAgentMarkdown(payload.answer || '未返回分析内容')}</div>`;
        if (payload.context && payload.context.tables) {
          const evidence = document.createElement('div');
          evidence.className = 'agent-evidence';
          evidence.innerHTML = payload.context.tables.slice(0, 8).map(t => `<button class="tag strong" type="button" data-agent-open-workbench="${escapeHtml(t.id)}">${escapeHtml(t.id)}</button>`).join('');
          pending.appendChild(evidence);
          renderAgentEvidence(payload.context);
        }
      } catch (err) {
        pending.innerHTML = `<div class="agent-markdown">${renderAgentMarkdown(`**智能体服务暂不可用**\n\n${err.message || err}\n\n请求已停止等待，请检查 API Key、Base URL、网络连通性和本地后端 8771 服务。`)}</div>`;
      } finally {
        el('agentMessages').scrollTop = el('agentMessages').scrollHeight;
      }
    }

    function exportMermaid() { copyText(currentMermaid(), 'nengtiao-entity-graph.mmd'); }
    function exportMarkdown() {
      const t = byId.get(state.selected);
      const md = [
        `# ${t.id}`,
        '',
        `- 数据库：${t.database}`,
        `- 领域：${t.domain}`,
        `- 类型：${t.type}`,
        `- 主键：${(t.primaryKeys || []).join(', ') || '-'}`,
        `- 字段数：${t.columnCount}`,
        '',
        '## 关系图',
        '',
        '```mermaid',
        currentMermaid(),
        '```'
      ].join('\n');
      copyText(md, `${t.id.replaceAll('.', '-')}-entity.md`);
    }

    Object.assign(window, { selectTable, openInspector, exportMarkdown });
    loadWorkbenchData().then(bootstrapWorkbench).catch(showDataLoadError);
}
