// Graphics Render Backend Prober & Creator
// Probes WebGL 2 (OpenGL ES 3.0), WebGL 1 (OpenGL ES 2.0), host ANGLE/Vulkan/Metal/OpenGL driver,
// and selects the optimal hardware renderer automatically by default.

export const RENDER_BACKENDS = [
  {
    id: 'auto',
    label: 'Auto (Best Available)',
    shortLabel: 'Auto',
    api: 'Auto'
  },
  {
    id: 'webgl2-high',
    label: 'OpenGL ES 3.0 · WebGL 2 (High-Perf)',
    shortLabel: 'GL ES 3.0 (High-Perf)',
    api: 'WebGL 2 / OpenGL ES 3.0'
  },
  {
    id: 'webgl2-msaa',
    label: 'OpenGL ES 3.0 · WebGL 2 (MSAA)',
    shortLabel: 'GL ES 3.0 (MSAA)',
    api: 'WebGL 2 / OpenGL ES 3.0 MSAA'
  },
  {
    id: 'webgl2-low',
    label: 'OpenGL ES 3.0 · WebGL 2 (Power Saver)',
    shortLabel: 'GL ES 3.0 (Power Saver)',
    api: 'WebGL 2 / OpenGL ES 3.0 Low-Power'
  },
  {
    id: 'webgl1',
    label: 'OpenGL ES 2.0 · WebGL 1 (Legacy)',
    shortLabel: 'GL ES 2.0 (WebGL 1)',
    api: 'WebGL 1 / OpenGL ES 2.0'
  },
  {
    id: 'software',
    label: 'Software Rasterizer (Safe Mode)',
    shortLabel: 'Software Fallback',
    api: 'Software WebGL'
  }
];

function extractDriverInfo(gl) {
  let rawRenderer = '';
  let rawVendor = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      rawRenderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      rawVendor = String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '');
    }
    if (!rawRenderer) rawRenderer = String(gl.getParameter(gl.RENDERER) || '');
    if (!rawVendor) rawVendor = String(gl.getParameter(gl.VENDOR) || '');
  } catch {}
  const combined = `${rawVendor} ${rawRenderer}`;
  const isSoftware = /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Microsoft Basic/i.test(combined);
  let hostBackend = 'OpenGL';
  if (/Vulkan/i.test(combined)) hostBackend = 'Vulkan (ANGLE)';
  else if (/Metal/i.test(combined)) hostBackend = 'Metal (ANGLE)';
  else if (/Direct3D11|D3D11/i.test(combined)) hostBackend = 'Direct3D 11 (ANGLE)';
  else if (/Direct3D9|D3D9/i.test(combined)) hostBackend = 'Direct3D 9 (ANGLE)';
  else if (/SwiftShader/i.test(combined)) hostBackend = 'SwiftShader (CPU)';
  else if (/llvmpipe|softpipe/i.test(combined)) hostBackend = 'Mesa Software (CPU)';
  else if (/OpenGL ES/i.test(combined)) hostBackend = 'OpenGL ES';

  return {
    rawRenderer: rawRenderer || 'Browser Default GPU',
    rawVendor: rawVendor || '',
    isSoftware,
    hostBackend
  };
}

function tryProbeContext(kind, attrs) {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 4;
  let gl = null;
  try {
    gl = c.getContext(kind, attrs);
  } catch {
    gl = null;
  }
  if (!gl && kind === 'webgl') {
    try {
      gl = c.getContext('experimental-webgl', attrs);
    } catch {
      gl = null;
    }
  }
  if (!gl) return { ok: false };

  const info = extractDriverInfo(gl);
  let maxTex = 4096;
  let maxSamples = 0;
  let hasUint32Idx = kind === 'webgl2';
  try {
    maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
    if (kind === 'webgl2' && typeof gl.MAX_SAMPLES === 'number') {
      maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES)) || 0;
    } else if (kind === 'webgl') {
      hasUint32Idx = Boolean(gl.getExtension('OES_element_index_uint'));
    }
  } catch {}

  try {
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch {}

  return {
    ok: true,
    kind,
    ...info,
    maxTex,
    maxSamples,
    hasUint32Idx
  };
}

export function probeRenderCapabilities() {
  if (typeof document === 'undefined') {
    return {
      hasWebGL2: true,
      hasHwWebGL2: true,
      hasWebGL1: true,
      hasWebGPU: false,
      recommendedId: 'webgl2-high',
      hostBackend: 'OpenGL',
      gpuName: 'Default GPU',
      maxTextureSize: 8192,
      maxSamples: 4,
      isSoftwareOnly: false,
      availableIds: ['webgl2-high', 'webgl2-msaa', 'webgl2-low', 'webgl1', 'software']
    };
  }

  const hwGl2 = tryProbeContext('webgl2', {
    alpha: false,
    antialias: false,
    stencil: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: true
  });
  const anyGl2 = hwGl2.ok
    ? hwGl2
    : tryProbeContext('webgl2', {
        alpha: false,
        antialias: false,
        stencil: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false
      });
  const lowGl2 = tryProbeContext('webgl2', {
    alpha: false,
    antialias: false,
    stencil: false,
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: false
  });
  const hwGl1 = tryProbeContext('webgl', {
    alpha: false,
    antialias: false,
    stencil: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: true
  });
  const anyGl1 = hwGl1.ok
    ? hwGl1
    : tryProbeContext('webgl', {
        alpha: false,
        antialias: false,
        stencil: false,
        failIfMajorPerformanceCaveat: false
      });

  const bestProbe = anyGl2.ok ? anyGl2 : anyGl1;
  const isSoftwareOnly = bestProbe.ok ? Boolean(bestProbe.isSoftware) : true;
  const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator;

  let recommendedId = 'software';
  if (hwGl2.ok && !hwGl2.isSoftware) recommendedId = 'webgl2-high';
  else if (lowGl2.ok && !lowGl2.isSoftware) recommendedId = 'webgl2-low';
  else if (anyGl2.ok && !anyGl2.isSoftware) recommendedId = 'webgl2-high';
  else if (hwGl1.ok && !hwGl1.isSoftware) recommendedId = 'webgl1';
  else if (anyGl2.ok) recommendedId = 'software';
  else if (anyGl1.ok) recommendedId = 'webgl1';

  const availableIds = [];
  if (anyGl2.ok && !anyGl2.isSoftware) {
    availableIds.push('webgl2-high');
    if (anyGl2.maxSamples > 0) availableIds.push('webgl2-msaa');
    availableIds.push('webgl2-low');
  }
  if (anyGl1.ok) availableIds.push('webgl1');
  if (anyGl2.ok || anyGl1.ok) availableIds.push('software');

  return {
    hasWebGL2: anyGl2.ok,
    hasHwWebGL2: hwGl2.ok && !hwGl2.isSoftware,
    hasWebGL1: anyGl1.ok,
    hasWebGPU,
    recommendedId,
    hostBackend: bestProbe.ok ? bestProbe.hostBackend : 'Unavailable',
    gpuName: bestProbe.ok ? bestProbe.rawRenderer : 'No WebGL Device',
    maxTextureSize: bestProbe.ok ? bestProbe.maxTex : 2048,
    maxSamples: anyGl2.ok ? anyGl2.maxSamples : 0,
    isSoftwareOnly,
    availableIds
  };
}

export function getBackendMeta(id) {
  return RENDER_BACKENDS.find(b => b.id === id) || RENDER_BACKENDS[0];
}

export function createConfiguredRenderer(THREE, requestedId = 'auto') {
  const probe = probeRenderCapabilities();
  const desired = RENDER_BACKENDS.some(b => b.id === requestedId) ? requestedId : 'auto';
  const targetId = desired === 'auto' ? probe.recommendedId : desired;

  const fallbackOrder = [
    targetId,
    probe.recommendedId,
    'webgl2-high',
    'webgl2-low',
    'webgl1',
    'software'
  ].filter((v, idx, arr) => arr.indexOf(v) === idx);

  const canvas = document.createElement('canvas');
  let renderer = null;
  let activeId = targetId;

  for (const candidate of fallbackOrder) {
    const wantsGl1 = candidate === 'webgl1';
    const wantsMsaa = candidate === 'webgl2-msaa';
    const wantsLowPower = candidate === 'webgl2-low';
    const wantsSoftware = candidate === 'software';
    const ctxOpts = {
      alpha: false,
      antialias: wantsMsaa,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: wantsLowPower ? 'low-power' : wantsSoftware ? 'default' : 'high-performance',
      failIfMajorPerformanceCaveat: false
    };

    try {
      let gl = null;
      if (wantsGl1) {
        gl = canvas.getContext('webgl', ctxOpts) || canvas.getContext('experimental-webgl', ctxOpts);
      } else {
        gl = canvas.getContext('webgl2', ctxOpts);
        if (!gl && candidate === 'software') {
          gl = canvas.getContext('webgl', ctxOpts) || canvas.getContext('experimental-webgl', ctxOpts);
        }
      }
      if (!gl) continue;

      if (wantsGl1 && typeof THREE.WebGL1Renderer === 'function') {
        renderer = new THREE.WebGL1Renderer({ canvas, context: gl, ...ctxOpts });
      } else {
        renderer = new THREE.WebGLRenderer({ canvas, context: gl, ...ctxOpts });
      }
      activeId = candidate;
      break;
    } catch {
      renderer = null;
    }
  }

  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
    activeId = 'webgl2-high';
  }

  const glCtx = renderer.getContext();
  const driver = extractDriverInfo(glCtx);
  const isWebGL2 = Boolean(renderer.capabilities && renderer.capabilities.isWebGL2);
  const isSoftware = activeId === 'software' || driver.isSoftware;
  const maxTex = Number(renderer.capabilities && renderer.capabilities.maxTextureSize) || probe.maxTextureSize;
  let maxSamples = 0;
  try {
    if (isWebGL2 && typeof glCtx.MAX_SAMPLES === 'number') {
      maxSamples = Number(glCtx.getParameter(glCtx.MAX_SAMPLES)) || 0;
    }
  } catch {}
  const meta = getBackendMeta(activeId);

  return {
    renderer,
    info: {
      requestedId: desired,
      activeId,
      activeLabel: meta.label,
      shortApi: isWebGL2 ? 'WebGL 2 / GL ES 3.0' : 'WebGL 1 / GL ES 2.0',
      modeTag: desired === 'auto' ? `Auto → ${meta.shortLabel}` : meta.shortLabel,
      hostBackend: driver.hostBackend,
      gpuName: driver.rawRenderer,
      isWebGL2,
      isSoftware,
      antialias: activeId === 'webgl2-msaa',
      maxTextureSize: maxTex,
      maxSamples,
      hasWebGPU: probe.hasWebGPU,
      probe
    }
  };
}
