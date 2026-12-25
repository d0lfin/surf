import * as T from '../../vendor/three/three.module.min.js';

// The shore is static between changes of camera or sun angle. Reuse its
// colour AND depth so the live surf, boats and traffic can pass behind it.
export function shoreCache(renderer, base, view) {
  let target;
  const scene = new T.Scene();
  const saved = new T.Matrix4();
  const shader = new T.ShaderMaterial({
    uniforms: { image: { value: null }, depthImage: { value: null } },
    depthTest: true,
    depthWrite: true,
    depthFunc: T.AlwaysDepth,
    vertexShader: `
      varying vec2 st;
      void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `
      uniform sampler2D image;
      uniform highp sampler2D depthImage;
      varying vec2 st;
      void main(){
        gl_FragColor=texture2D(image,st);
        gl_FragDepth=texture2D(depthImage,st).r;
      }`,
  });
  const plane = new T.Mesh(new T.PlaneGeometry(2, 2), shader);
  plane.frustumCulled = false;
  scene.add(plane);
  const size = new T.Vector2();
  let dirty = true;
  function refresh() {
    dirty = true;
  }
  function render(active) {
    if (!active) {
      renderer.render(base, view);
      dirty = true;
      return;
    }
    renderer.getDrawingBufferSize(size);
    if (!target || target.width !== size.x || target.height !== size.y) {
      target?.dispose();
      target = new T.WebGLRenderTarget(size.x, size.y, {
        samples: 4,
        depthTexture: new T.DepthTexture(size.x, size.y, T.UnsignedIntType),
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
      });
      shader.uniforms.image.value = target.texture;
      shader.uniforms.depthImage.value = target.depthTexture;
      dirty = true;
    }
    if (dirty || !saved.equals(view.matrixWorld)) {
      saved.copy(view.matrixWorld);
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(base, view);
      renderer.setRenderTarget(null);
      dirty = false;
    }
    renderer.render(scene, view);
  }
  return { render, refresh };
}

// Both views move during the handover. Only allocate the extra buffer when
// the user is following a ride and both riders are in the water.
export function dissolve(renderer) {
  let target;
  const scene = new T.Scene(),
    size = new T.Vector2();
  const material = new T.ShaderMaterial({
    uniforms: { previous: { value: null }, alpha: { value: 0 } },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    vertexShader: `
      varying vec2 st;
      void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `
      uniform sampler2D previous;
      uniform float alpha;
      varying vec2 st;
      void main(){gl_FragColor=vec4(texture2D(previous,st).rgb,alpha);}`,
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  function capture() {
    renderer.getDrawingBufferSize(size);
    if (!target) target = new T.WebGLRenderTarget(size.x, size.y);
    else target.setSize(size.x, size.y);
    material.uniforms.previous.value = target.texture;
    renderer.setRenderTarget(target);
  }
  function overlay(camera, k) {
    material.uniforms.alpha.value = k;
    renderer.render(scene, camera);
  }
  return { capture, overlay };
}
