/* =========================================================
 * fx.js — WebGL 3D 視覺（Three.js，已打包於 vendor.min.js）
 *  1. 背景：高密度 GPU 粒子，隨捲動在各種結構間變形
 *  2. 實驗室：3D 向量空間（點雲、查詢光束、鏡頭飛行）
 *  3. HNSW：3D 分層圖
 * 粒子與光效是視覺呈現；資料位置與分數來自 data.js / engine.js。
 * =======================================================*/
(() => {
  'use strict';
  const V = window.VDB_VENDOR, D = window.VDB_DATA, E = window.VDB_ENGINE;
  if (!V) return;
  const { THREE, EffectComposer, RenderPass, UnrealBloomPass } = V;
  THREE.ColorManagement.enabled = false;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = () => innerWidth < 900;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (t) => t * t * (3 - 2 * t);
  const damp = (a, b, l, dt) => a + (b - a) * (1 - Math.exp(-l * dt));

  // 固定種子亂數：每次開啟畫面一致
  let seed = 20261230;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd());

  function makeRenderer(canvas) {
    try {
      const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
      r.outputColorSpace = THREE.LinearSRGBColorSpace;
      r.setClearColor(0x03040a, 1);
      return r;
    } catch (e) {
      document.documentElement.classList.add('no-webgl');
      return null;
    }
  }
  function makeComposer(renderer, scene, camera, strength, radius, threshold) {
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), strength, radius, threshold);
    composer.addPass(bloom);
    return composer;
  }
  // 只在元素可見、分頁開啟時繪圖
  function loop(target, render) {
    let visible = true, raf = 0, last = 0;
    const frame = (t) => {
      raf = 0;
      const dt = Math.min(.05, (t - (last || t)) / 1000); last = t;
      render(t / 1000, dt);
      if (visible && !document.hidden) request();
    };
    const request = () => { if (!raf) raf = requestAnimationFrame(frame); };
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) { last = 0; request(); } }).observe(target);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = 0; request(); } });
    request();
    return request;
  }

  /* ---------- 共用粒子著色器 ---------- */
  const DOT_FRAG = `
    varying vec3 vColor; varying float vAlpha;
    void main(){
      float d = length(gl_PointCoord - .5);
      if (d > .5) discard;
      float a = smoothstep(.5, .08, d);
      gl_FragColor = vec4(vColor, a * vAlpha);
    }`;
  const pointsMaterial = (uniforms, vertexShader) => new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader: DOT_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });

  /* =======================================================
   * 1. 背景粒子舞台
   * =====================================================*/
  function stage() {
    const canvas = document.getElementById('bgfx');
    const renderer = makeRenderer(canvas);
    if (!renderer) return;
    const N = small() ? 60000 : 200000;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, .1, 100);
    camera.position.z = 11;

    const make = (fn) => {
      const a = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) { const p = fn(i, i / N); a[i * 3] = p[0]; a[i * 3 + 1] = p[1]; a[i * 3 + 2] = p[2]; }
      return a;
    };
    const onSphere = (r) => {
      const u = rnd() * 2 - 1, t = rnd() * 6.2832, s = Math.sqrt(1 - u * u);
      return [r * s * Math.cos(t), r * u, r * s * Math.sin(t)];
    };
    const jitter = (p, s) => [p[0] + gauss() * s, p[1] + gauss() * s, p[2] + gauss() * s];
    const alongLine = (a, b, s) => { const t = rnd(); return jitter([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], s); };

    /* (a) 開場：節點 + 連線組成的球狀資料網絡 */
    const nodes = Array.from({ length: 190 }, () => onSphere(3.5 * (.82 + rnd() * .3)));
    const edges = [];
    nodes.forEach((n, i) => {
      nodes.map((m, j) => [j, Math.hypot(n[0] - m[0], n[1] - m[1], n[2] - m[2])]).filter(([j]) => j > i)
        .sort((x, y) => x[1] - y[1]).slice(0, 3).forEach(([j]) => edges.push([n, nodes[j]]));
    });
    const globe = make(() => {
      const k = rnd();
      if (k < .5) return alongLine(...edges[(rnd() * edges.length) | 0], .006);
      if (k < .82) return jitter(nodes[(rnd() * nodes.length) | 0], .045);
      if (k < .93) return jitter([0, 0, 0], .75);
      return onSphere(4.4 + rnd() * 2.6);
    });

    /* (b) 比較：左邊是整齊的資料表格點，右邊是語意群聚 */
    const centers = Array.from({ length: 7 }, () => [2.7 + gauss() * 1.1, gauss() * 1.3, gauss()]);
    const split = make((i) => {
      if (i % 2) {
        const c = centers[(rnd() * centers.length) | 0];
        return rnd() < .25 ? alongLine(c, centers[(rnd() * centers.length) | 0], .012) : jitter(c, .22);
      }
      const x = (rnd() * 6) | 0, y = (rnd() * 12) | 0, z = (rnd() * 3) | 0;
      const along = rnd() < .5;
      return [-4.6 + x * .62 + (along ? rnd() * .5 : 0), -2.6 + y * .46 + (along ? 0 : rnd() * .05), -z * .7];
    });

    /* (c) INPUT：把文字取樣成粒子 */
    const textShape = (() => {
      const c = document.createElement('canvas'); c.width = 620; c.height = 130;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.font = '900 108px "Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText('香甜的芒果', 310, 68);
      const px = g.getImageData(0, 0, 620, 130).data, hits = [];
      for (let y = 0; y < 130; y += 2) for (let x = 0; x < 620; x += 2) if (px[(y * 620 + x) * 4 + 3] > 128) hits.push([x, y]);
      return make(() => {
        if (rnd() < .06 || !hits.length) return jitter([0, 0, -2], 3);
        const [x, y] = hits[(rnd() * hits.length) | 0];
        return [(x - 310) * .0105 + gauss() * .008, (65 - y) * .0105 + gauss() * .008, gauss() * .09];
      });
    })();

    /* (d) EMBEDDING：8 根光柱，高度 = 示範向量的分量 */
    const q = E.embed('香甜的芒果').vector, qmax = Math.max(...q);
    const bars = make(() => {
      const hs = q.map((v) => .12 + v / qmax * 4.6), total = hs.reduce((s, v) => s + v, 0);
      let pick = rnd() * total, i = 0; while (i < 7 && pick > hs[i]) pick -= hs[i++];
      const h = hs[i], x = (i - 3.5) * .72;
      if (rnd() < .3) { // 滿刻度 1.0 的外框（每欄平均分配）
        const x = (((rnd() * 8) | 0) - 3.5) * .72;
        const sx = rnd() < .5 ? -.22 : .22, sz = rnd() < .5 ? -.22 : .22;
        return rnd() < .7 ? [x + sx, -2.4 + rnd() * 4.72, sz] : [x + (rnd() - .5) * .44, 2.32, sz];
      }
      const t = rnd() * 6.2832, r = rnd() < .75 ? .22 : rnd() * .22;
      return [x + Math.cos(t) * r, -2.4 + rnd() * h, Math.sin(t) * r];
    });

    /* (e) STORAGE：分層圓盤（資料庫） */
    const db = make(() => {
      const layer = (rnd() * 4) | 0, t = rnd() * 6.2832, edge = rnd() < .55;
      const r = edge ? 2.3 + gauss() * .012 : Math.sqrt(rnd()) * 2.3;
      const y = -2 + layer * 1.3 + (edge && rnd() < .5 ? rnd() * .55 : 0);
      return [r * Math.cos(t), y, r * Math.sin(t)];
    });

    /* (f) SEARCH：查詢點向最近的群集射出光束 */
    const space = Array.from({ length: 16 }, () => jitter([0, 0, 0], 1.7));
    const qp = [-.4, -.3, 1.2];
    const near = space.slice().sort((a, b) => Math.hypot(a[0] - qp[0], a[1] - qp[1], a[2] - qp[2]) - Math.hypot(b[0] - qp[0], b[1] - qp[1], b[2] - qp[2])).slice(0, 3);
    const searchShape = make(() => {
      const k = rnd();
      if (k < .12) return jitter(qp, .09);
      if (k < .34) return alongLine(qp, near[(rnd() * 3) | 0], .01);
      if (k < .9) return jitter(space[(rnd() * space.length) | 0], .14);
      return onSphere(3.6 + rnd());
    });

    /* (g) RETRIEVAL：5 條資料流，長度 = 分數排名 */
    const scores = E.vectorSearch('香甜的芒果').map((r) => r.score);
    const streams = make(() => {
      const i = (rnd() * 5) | 0, len = 6.4 * (scores[i] - .9) * 10 + .6, t = rnd();
      const x = -2.8 + t * len, a = x * 3 + i * 1.7, r = .13 * rnd();
      return [x, 1.7 - i * .82 + Math.sin(a) * r, Math.cos(a) * r + Math.sin(x + i) * .2];
    });

    /* (h) 低調的資料地形 */
    const terrain = make(() => {
      const x = (rnd() - .5) * 24, z = (rnd() - .7) * 16, line = rnd() < .7;
      const zz = line ? Math.round(z * 3) / 3 : z;
      return [x, -3.6 + Math.sin(x * .7) * Math.cos(zz * .6) * .8, zz];
    });

    /* (i) 結尾：螺旋星系 */
    const galaxy = make(() => {
      const r = Math.pow(rnd(), .7) * 6.5, arm = ((rnd() * 4) | 0) * 1.5708, a = arm + r * .85 + gauss() * .22;
      return [Math.cos(a) * r, gauss() * .18 * (1 + 2 / (1 + r)), Math.sin(a) * r];
    });

    /* 每個形狀：[資料, 水平偏移, 亮度, 是否自轉] */
    const SHAPES = {
      globe: [globe, 2.6, .9, 1], split: [split, 0, .2, 0], text: [textShape, 2.7, .55, 0], bars: [bars, 2.7, .42, .25],
      db: [db, 2.7, .65, 1], search: [searchShape, 2.7, .42, .5], streams: [streams, 2.9, .45, 0],
      quiet: [terrain, 0, .22, 0], galaxy: [galaxy, 0, .6, 1]
    };

    const geo = new THREE.BufferGeometry();
    const attrA = new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const attrB = new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const rand = new Float32Array(N); for (let i = 0; i < N; i++) rand[i] = rnd();
    geo.setAttribute('position', attrA);
    geo.setAttribute('aTarget', attrB);
    geo.setAttribute('aRand', new THREE.BufferAttribute(rand, 1));
    const uniforms = {
      uMix: { value: 0 }, uPulse: { value: 0 }, uTime: { value: 0 }, uAlpha: { value: 0 }, uSize: { value: 1 },
      uRotA: { value: 0 }, uRotB: { value: 0 }, uOffA: { value: 0 }, uOffB: { value: 0 }, uLiftA: { value: 0 }, uLiftB: { value: 0 },
      uMouse: { value: new THREE.Vector2(99, 99) }, uIntro: { value: reduced ? 1 : 0 }
    };
    const material = pointsMaterial(uniforms, `
      attribute vec3 aTarget; attribute float aRand;
      uniform float uMix,uTime,uAlpha,uSize,uRotA,uRotB,uOffA,uOffB,uLiftA,uLiftB,uIntro,uPulse; uniform vec2 uMouse;
      varying vec3 vColor; varying float vAlpha;
      vec3 rotY(vec3 p,float a){float c=cos(a),s=sin(a);return vec3(c*p.x+s*p.z,p.y,-s*p.x+c*p.z);}
      void main(){
        float m = clamp(uMix*1.45 - aRand*.45, 0., 1.);
        m = m*m*m*(m*(m*6.-15.)+10.);
        vec3 a = rotY(position,uRotA) + vec3(uOffA,uLiftA,0.);
        vec3 b = rotY(aTarget,uRotB) + vec3(uOffB,uLiftB,0.);
        vec3 p = mix(a,b,m);
        float travel = sin(m*3.14159);
        p += travel*1.1*vec3(sin(p.y*1.3+aRand*6.28), cos(p.z*1.1+uTime*.4), sin(p.x*1.2+aRand*3.));
        p += .022*vec3(sin(uTime*.9+aRand*40.), cos(uTime*.7+aRand*71.), sin(uTime*.8+aRand*23.));
        float intro = 1. - pow(1.-clamp(uIntro*1.35-aRand*.35,0.,1.),3.);
        vec3 chaos = vec3(sin(aRand*913.), cos(aRand*377.), sin(aRand*541.))*12.;
        p = mix(chaos,p,intro);
        vec4 mv = modelViewMatrix*vec4(p,1.);
        vec4 clip = projectionMatrix*mv;
        vec2 d = clip.xy/clip.w - uMouse;
        float f = smoothstep(.22,0.,length(d));
        clip.xy += normalize(d+1e-4)*f*.07*clip.w;
        gl_Position = clip;
        float big = step(.985,aRand);
        gl_PointSize = uSize*(1.05+aRand*.9+big*2.8)*(11./-mv.z);
        vec3 blue=vec3(.12,.42,1.), violet=vec3(.45,.25,.95), ice=vec3(.75,.9,1.);
        vColor = mix(blue,violet,smoothstep(.55,.9,fract(aRand*7.31)));
        vColor = mix(vColor,ice,big + f*.6);
        float twinkle = .75+.25*sin(uTime*2.+aRand*100.);
        float wave = pow(.5+.5*sin(p.x*1.6+p.y*.6-uTime*3.2), 10.);
        vAlpha = uAlpha*(.55+big*.45)*twinkle*(1.+uPulse*wave*1.8);
        vColor = mix(vColor,ice,uPulse*wave*.7);
      }`);
    const cloud = new THREE.Points(geo, material);
    cloud.frustumCulled = false;
    scene.add(cloud);
    const composer = makeComposer(renderer, scene, camera, small() ? .28 : .42, .4, .22);

    let anchors = [], segment = '';
    const measure = () => {
      anchors = [...document.querySelectorAll('[data-shape]')].map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.dataset.shape, y: r.top + scrollY + Math.min(r.height, innerHeight) / 2 };
      });
    };
    const resize = () => {
      const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, small() ? 1.5 : 1.75);
      renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
      composer.setPixelRatio(dpr); composer.setSize(w, h);
      camera.aspect = w / h;
      camera.position.z = w / h < 1 ? 17 : 11;
      camera.updateProjectionMatrix();
      uniforms.uSize.value = dpr * (small() ? .95 : .8);
      measure();
    };
    addEventListener('resize', resize);
    new ResizeObserver(measure).observe(document.body);
    resize();

    const mouse = { x: 9, y: 9, px: 0, py: 0 };
    addEventListener('pointermove', (e) => {
      mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = 1 - e.clientY / innerHeight * 2;
      mouse.px = mouse.x; mouse.py = mouse.y;
    }, { passive: true });

    let pos = 0, spin = 0, slow = 0, frames = 0, count = N, prev = 0;
    const request = loop(canvas, (t, dt) => {
      if (!anchors.length) return;
      // 每 90 幀檢查一次，平均低於約 35 FPS 就減少 30% 粒子
      const now = performance.now();
      if (prev && now - prev < 250) { slow += now - prev; frames++; }
      prev = now;
      if (frames === 90) {
        if (slow / frames > 28 && count > N * .25) { count = Math.floor(count * .7); geo.setDrawRange(0, count); }
        slow = frames = 0;
      }
      const c = scrollY + innerHeight / 2;
      let i = 0; while (i < anchors.length - 2 && c > anchors[i + 1].y) i++;
      const a = anchors[i], b = anchors[i + 1] || a;
      const f = clamp((c - a.y) / Math.max(1, b.y - a.y));
      const goal = i + smooth(clamp((f - .18) / .64));
      pos = reduced ? Math.round(goal) : damp(pos, goal, 5, dt);
      const k = Math.min(anchors.length - 2, Math.floor(pos)), m = pos - k;
      const A = SHAPES[anchors[k].name], B = SHAPES[anchors[k + 1].name];
      const key = anchors[k].name + '>' + anchors[k + 1].name;
      if (key !== segment) {
        segment = key;
        attrA.array.set(A[0]); attrB.array.set(B[0]); attrA.needsUpdate = attrB.needsUpdate = true;
      }
      if (!reduced) spin += dt * .11;
      const side = small() ? 0 : 1;
      uniforms.uMix.value = m;
      const pulse = (n) => ['streams', 'search', 'db', 'bars'].includes(n) ? 1 : 0;
      uniforms.uPulse.value = reduced ? 0 : pulse(anchors[k].name) * (1 - m) + pulse(anchors[k + 1].name) * m;
      uniforms.uTime.value = reduced ? 0 : t;
      uniforms.uOffA.value = A[1] * side; uniforms.uOffB.value = B[1] * side;
      const lift = (n) => (small() && n !== 'quiet' && n !== 'galaxy' ? 3.1 : 0);
      uniforms.uLiftA.value = lift(anchors[k].name); uniforms.uLiftB.value = lift(anchors[k + 1].name);
      uniforms.uRotA.value = A[3] === 1 ? spin : Math.sin(spin * 2.2) * A[3] + (reduced ? 0 : Math.sin(t * .25) * .12);
      uniforms.uRotB.value = B[3] === 1 ? spin : Math.sin(spin * 2.2) * B[3] + (reduced ? 0 : Math.sin(t * .25) * .12);
      uniforms.uAlpha.value = (A[2] + (B[2] - A[2]) * m) * (small() ? (lift(anchors[k].name) ? 1.15 : .7) : 1);
      uniforms.uIntro.value = Math.min(1, uniforms.uIntro.value + dt / 3.2);
      uniforms.uMouse.value.set(mouse.x, mouse.y);
      camera.position.x = damp(camera.position.x, mouse.px * .5, 3, dt);
      camera.position.y = damp(camera.position.y, mouse.py * .35 + .4, 3, dt);
      camera.lookAt(0, 0, 0);
      composer.render();
    });
    if (reduced) addEventListener('scroll', request, { passive: true });
  }

  /* =======================================================
   * 2. 向量空間
   * =====================================================*/
  function vectorSpace(canvas, labelLayer, points, onPick) {
    const renderer = makeRenderer(canvas);
    const api = { update() {}, rotate() {} };
    if (!renderer) return api;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, .1, 100);
    const S = 2.4;
    const world = points.map((p) => new THREE.Vector3(p.p[0] * S, p.p[1] * S, p.p[2] * S));
    const PER = small() ? 700 : 1600;

    // 每筆資料：一個核心 + 周圍的裝飾粒子
    const N = points.length * PER;
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), glow = new Float32Array(N), phase = new Float32Array(N);
    points.forEach((p, i) => {
      const c = new THREE.Color(D.CATEGORIES[p.doc.metadata.category]);
      for (let j = 0; j < PER; j++) {
        const n = i * PER + j, core = j < PER * .2, s = core ? .025 : .06 + Math.pow(rnd(), 3) * .3;
        pos.set([world[i].x + gauss() * s, world[i].y + gauss() * s, world[i].z + gauss() * s], n * 3);
        col.set([c.r, c.g, c.b], n * 3);
        size[n] = core ? 2.6 : 1.1 + rnd(); phase[n] = rnd() * 6.28; glow[n] = .5;
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    const glowAttr = new THREE.BufferAttribute(glow, 1);
    geo.setAttribute('aGlow', glowAttr);
    const uniforms = { uTime: { value: 0 }, uDpr: { value: 1 } };
    const cloud = new THREE.Points(geo, pointsMaterial(uniforms, `
      attribute vec3 aColor; attribute float aSize,aPhase,aGlow; uniform float uTime,uDpr;
      varying vec3 vColor; varying float vAlpha;
      void main(){
        vec3 p = position + .018*vec3(sin(uTime+aPhase), cos(uTime*.8+aPhase*2.), sin(uTime*.9+aPhase*3.));
        vec4 mv = modelViewMatrix*vec4(p,1.);
        gl_Position = projectionMatrix*mv;
        gl_PointSize = aSize*uDpr*(9./-mv.z)*(.8+aGlow*.5);
        vColor = aColor; vAlpha = aGlow*.55;
      }`));
    scene.add(cloud);

    // 背景星塵與地面格線
    const dust = new Float32Array(9000);
    for (let i = 0; i < 9000; i++) dust[i] = (rnd() - .5) * 18;
    const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dust, 3));
    scene.add(new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0x5a72b8, size: .018, transparent: true, opacity: .6 })));
    const grid = new THREE.GridHelper(10, 30, 0x2b4aa8, 0x131d45);
    grid.position.y = -S - .45; grid.material.transparent = true; grid.material.opacity = .55;
    scene.add(grid);

    // 查詢點與光束
    const query = new THREE.Group();
    query.add(new THREE.Mesh(new THREE.IcosahedronGeometry(.075, 2), new THREE.MeshBasicMaterial({ color: 0xffffff })));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.22, .006, 8, 80), new THREE.MeshBasicMaterial({ color: 0x8fd8ff }));
    query.add(ring); query.visible = false; scene.add(query);
    const beams = new THREE.Group(); scene.add(beams);
    let pulses = [];
    const composer = makeComposer(renderer, scene, camera, .42, .4, .2);

    const labels = points.map((p) => {
      const b = document.createElement('span'); b.className = 'tag'; b.hidden = true; labelLayer.append(b); return b;
    });
    const qLabel = document.createElement('span'); qLabel.className = 'tag q'; qLabel.textContent = '查詢'; qLabel.hidden = true; labelLayer.append(qLabel);

    const view = { yaw: .55, pitch: .28, dist: 9.6, auto: !reduced, drag: null };
    const focus = new THREE.Vector3(), focusGoal = new THREE.Vector3();
    let hits = new Map(), since = 0, qGoal = null, distGoal = 9.6, request = () => {};

    api.update = (results, qp, category) => {
      hits = new Map(results.map((r, i) => [r.doc.id, i]));
      points.forEach((p, i) => {
        const on = hits.has(p.doc.id), filtered = category !== 'all' && p.doc.metadata.category !== category;
        glow.fill(filtered ? .06 : on ? 1.25 : results.length ? .28 : .65, i * PER, (i + 1) * PER);
        labels[i].hidden = !on;
        if (on) labels[i].textContent = `${hits.get(p.doc.id) + 1} · ${p.doc.id}`;
      });
      glowAttr.needsUpdate = true;
      beams.children.forEach((m) => { m.geometry.dispose(); m.material.dispose(); });
      beams.clear(); pulses = [];
      qGoal = qp ? new THREE.Vector3(qp[0] * S, qp[1] * S, qp[2] * S) : null;
      query.visible = !!qGoal; qLabel.hidden = !qGoal;
      if (qGoal) {
        query.position.copy(qGoal);
        points.forEach((p, i) => {
          if (!hits.has(p.doc.id)) return;
          const rank = hits.get(p.doc.id), end = world[i];
          const mid = qGoal.clone().add(end).multiplyScalar(.5); mid.y += .45 + qGoal.distanceTo(end) * .18;
          const curve = new THREE.QuadraticBezierCurve3(qGoal.clone(), mid, end.clone());
          const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 60, .008 - rank * .0009, 6), new THREE.MeshBasicMaterial({ color: 0x3f8cff, transparent: true, opacity: .85 - rank * .12 }));
          tube.userData.count = tube.geometry.index.count;
          const pulse = new THREE.Mesh(new THREE.SphereGeometry(.035, 10, 10), new THREE.MeshBasicMaterial({ color: 0xdff3ff }));
          beams.add(tube, pulse); pulses.push({ tube, pulse, curve, rank });
        });
      }
      // 鏡頭飛向查詢與結果的中心
      focusGoal.set(0, -.2, 0);
      if (qGoal) {
        const c = qGoal.clone(); let n = 1;
        points.forEach((p, i) => { if (hits.has(p.doc.id)) { c.add(world[i]); n++; } });
        focusGoal.copy(c.divideScalar(n)).multiplyScalar(.6);
      }
      distGoal = qGoal ? 8 : 9.6;
      since = performance.now() / 1000;
      request();
    };
    api.rotate = (dy, dp) => { view.auto = false; view.yaw += dy; view.pitch = clamp(view.pitch + dp, -.2, 1.2); request(); };

    const screen = new THREE.Vector3();
    const project = (v, w, h) => { screen.copy(v).project(camera); return [(screen.x + 1) / 2 * w, (1 - screen.y) / 2 * h]; };
    let W = 0, H = 0;
    new ResizeObserver(() => {
      W = canvas.clientWidth; H = canvas.clientHeight;
      if (!W || !H) return;
      const dpr = Math.min(devicePixelRatio || 1, 1.75);
      renderer.setPixelRatio(dpr); renderer.setSize(W, H, false); composer.setPixelRatio(dpr); composer.setSize(W, H);
      uniforms.uDpr.value = dpr; camera.aspect = W / H; camera.updateProjectionMatrix();
      request();
    }).observe(canvas);

    request = loop(canvas, (t, dt) => {
      if (!W) return;
      if (view.auto) view.yaw += dt * .07;
      focus.lerp(focusGoal, reduced ? 1 : 1 - Math.exp(-2.4 * dt));
      view.dist = reduced ? distGoal : damp(view.dist, distGoal, 2, dt);
      const d = view.dist * (camera.aspect < 1 ? 1.35 : 1);
      camera.position.set(Math.sin(view.yaw) * Math.cos(view.pitch) * d, Math.sin(view.pitch) * d, Math.cos(view.yaw) * Math.cos(view.pitch) * d).add(focus);
      camera.lookAt(focus);
      uniforms.uTime.value = reduced ? 0 : t;
      ring.quaternion.copy(camera.quaternion); ring.scale.setScalar(1 + (reduced ? 0 : (t * .8) % 1));
      pulses.forEach(({ tube, pulse, curve, rank }) => {
        const age = performance.now() / 1000 - since - rank * .12;
        const g = reduced ? 1 : smooth(clamp(age / 1.1));
        tube.geometry.setDrawRange(0, Math.floor(tube.userData.count * g / 3) * 3);
        pulse.visible = g >= 1 && !reduced;
        curve.getPoint((t * .45 + rank * .17) % 1, pulse.position);
      });
      composer.render();
      const placed = [];
      points.forEach((p, i) => {
        if (labels[i].hidden) return;
        let [x, y] = project(world[i], W, H);
        while (placed.some(([a, b]) => Math.abs(a - x) < 62 && Math.abs(b - y) < 19)) y -= 19;
        placed.push([x, y]);
        labels[i].style.transform = `translate(${x + 10}px,${y - 22}px)`;
      });
      if (qGoal) { const [x, y] = project(qGoal, W, H); qLabel.style.transform = `translate(${x + 12}px,${y + 8}px)`; }
    });

    canvas.addEventListener('pointerdown', (e) => {
      view.drag = { x: e.clientX, y: e.clientY, moved: 0 }; view.auto = false; canvas.setPointerCapture(e.pointerId);
    });
    const nearest = (e) => {
      const r = canvas.getBoundingClientRect(); let best = null, bd = 22;
      world.forEach((v, i) => {
        const [x, y] = project(v, r.width, r.height), dist = Math.hypot(x - (e.clientX - r.left), y - (e.clientY - r.top));
        if (dist < bd) { bd = dist; best = points[i].doc; }
      });
      return best;
    };
    canvas.addEventListener('pointermove', (e) => {
      if (view.drag) {
        const dx = e.clientX - view.drag.x, dy = e.clientY - view.drag.y;
        api.rotate(dx * .007, dy * .005);
        view.drag = { x: e.clientX, y: e.clientY, moved: view.drag.moved + Math.abs(dx) + Math.abs(dy) };
      } else if (e.pointerType === 'mouse') onPick(nearest(e));
    });
    canvas.addEventListener('pointerup', (e) => { if (view.drag && view.drag.moved < 6) onPick(nearest(e)); view.drag = null; });
    canvas.addEventListener('pointercancel', () => { view.drag = null; });
    return api;
  }

  /* =======================================================
   * 3. HNSW 3D 分層圖
   *    nodes: [{x,y}] (0~1)、graphs: 每層鄰接表（上→下）
   * =====================================================*/
  function hnsw(canvas, nodes, graphs) {
    const renderer = makeRenderer(canvas);
    const api = { show() {} };
    if (!renderer) return api;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, .1, 100);
    const at = (L, n) => new THREE.Vector3((n.x - .5) * 5, (1 - L) * 1.9, (n.y - .5) * 3.4);
    const ball = new THREE.SphereGeometry(.045, 12, 12);
    graphs.forEach((adj, L) => {
      const y = (1 - L) * 1.9;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 4), new THREE.MeshBasicMaterial({ color: 0x1b3a8f, transparent: true, opacity: .09, side: THREE.DoubleSide, depthWrite: false }));
      plane.rotation.x = -Math.PI / 2; plane.position.y = y - .02; scene.add(plane);
      const frame = new THREE.LineSegments(new THREE.EdgesGeometry(plane.geometry), new THREE.LineBasicMaterial({ color: 0x3d5cb8, transparent: true, opacity: .5 }));
      frame.rotation.copy(plane.rotation); frame.position.copy(plane.position); scene.add(frame);
      const lines = [];
      adj.forEach((set, i) => set.forEach((j) => { if (j > i) lines.push(at(L, nodes[i]), at(L, nodes[j])); }));
      scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(lines), new THREE.LineBasicMaterial({ color: 0x6a58d6, transparent: true, opacity: .55 })));
      adj.forEach((_, i) => {
        const m = new THREE.Mesh(ball, new THREE.MeshBasicMaterial({ color: 0x7f97e0 })); m.position.copy(at(L, nodes[i])); scene.add(m);
      });
    });
    const targets = graphs.map((_, L) => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(.13, .016, 8, 40), new THREE.MeshBasicMaterial({ color: 0xffb45c }));
      m.rotation.x = Math.PI / 2; scene.add(m); return m;
    });
    const route = new THREE.Group(); scene.add(route);
    const head = new THREE.Mesh(new THREE.SphereGeometry(.1, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffffff })); scene.add(head);
    const composer = makeComposer(renderer, scene, camera, .5, .4, .2);
    let segments = [], started = 0, request = () => {};

    api.show = (path, query) => {
      route.children.forEach((m) => { m.geometry.dispose(); m.material.dispose(); }); route.clear();
      targets.forEach((m, L) => m.position.copy(at(L, query)));
      segments = [];
      for (let i = 1; i < path.length; i++) {
        const curve = new THREE.LineCurve3(at(path[i - 1].L, nodes[path[i - 1].i]), at(path[i].L, nodes[path[i].i]));
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 1, .022, 8), new THREE.MeshBasicMaterial({ color: 0x55cfff }));
        tube.visible = false; route.add(tube); segments.push({ curve, tube });
      }
      head.position.copy(at(path[0].L, nodes[path[0].i]));
      started = performance.now() / 1000;
      request();
    };
    let W = 0;
    new ResizeObserver(() => {
      W = canvas.clientWidth; const H = canvas.clientHeight;
      if (!W || !H) return;
      const dpr = Math.min(devicePixelRatio || 1, 1.75);
      renderer.setPixelRatio(dpr); renderer.setSize(W, H, false); composer.setPixelRatio(dpr); composer.setSize(W, H);
      camera.aspect = W / H; camera.updateProjectionMatrix(); request();
    }).observe(canvas);
    request = loop(canvas, (t) => {
      if (!W) return;
      const a = reduced ? .5 : .5 + Math.sin(t * .22) * .35, d = camera.aspect < 1 ? 15 : 10.5;
      camera.position.set(Math.sin(a) * d, d * .38, Math.cos(a) * d); camera.lookAt(0, -.1, 0);
      const p = reduced ? segments.length : (performance.now() / 1000 - started) / .55;
      segments.forEach(({ curve, tube }, i) => {
        const k = clamp(p - i);
        tube.visible = k >= 1;
        if (k > 0 && k <= 1) curve.getPoint(smooth(k), head.position);
      });
      composer.render();
    });
    return api;
  }

  window.VDB_FX = { stage, vectorSpace, hnsw };
})();
