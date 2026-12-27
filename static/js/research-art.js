import * as THREE from "three";

// Hugo's theme stores sRGB components as space-separated 8-bit values.
const theme = getComputedStyle(document.documentElement);
function primary(step) {
  const rgb = theme.getPropertyValue(`--color-primary-${step}`).trim().split(/\s+/);
  return new THREE.Color().setRGB(...rgb.map(value => value / 255), THREE.SRGBColorSpace);
}

export const colors = {
  accent: primary(600),
  pale: primary(100),
  skeleton: primary(900),
  bone: primary(400),
  highlight: primary(300),
  shade: primary(700),
};
const tau = Math.PI * 2;

// Keep point diameters consistent in screen space on phones and high-DPI displays.
function dots(geometry, diameter, opacity = 1) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      diameter: {value: diameter},
      opacity: {value: opacity},
      pixelRatio: {value: 1},
    },
    vertexShader: `
      attribute vec3 color;
      varying vec3 tint;
      uniform float diameter, pixelRatio;
      void main() {
        tint = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = diameter * pixelRatio;
      }`,
    fragmentShader: `
      varying vec3 tint;
      uniform float opacity;
      void main() {
        float r = length(gl_PointCoord - .5);
        gl_FragColor = vec4(tint, opacity * (1.0 - smoothstep(.23, .5, r)));
        #include <colorspace_fragment>
      }`,
  });
  const cloud = new THREE.Points(geometry, material);
  cloud.onBeforeRender = renderer => {
    material.uniforms.pixelRatio.value = renderer.getPixelRatio();
  };
  return cloud;
}

export function actorCloud(geometry, rgb) {
  const tints = new Float32Array(rgb.length);
  const shade = new THREE.Color();
  for (let i = 0; i < rgb.length; i += 3) {
    const value = (rgb[i] * .21 + rgb[i + 1] * .72 + rgb[i + 2] * .07) / 255;
    shade.copy(colors.shade).lerp(colors.highlight, value ** 2).toArray(tints, i);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(tints, 3));
  return dots(geometry, 2.25, .86);
}

export function addCaptureSpace(scene) {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { gridColor: { value: colors.accent } },
      vertexShader: `
        varying vec2 coord;
        void main() {
          coord = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        uniform vec3 gridColor;
        varying vec2 coord;
        void main() {
          vec2 p = vec2(coord.x / (1. - coord.y * .115), coord.y) / .43;
          vec2 g = abs(fract(p + .5) - .5) / fwidth(p);
          float edge = 1. - smoothstep(.8, 3.5, length(coord));
          edge *= smoothstep(-1.95, -.8, coord.y);
          float grid = 1. - smoothstep(0., 1., min(g.x, g.y));
          float shadow = exp(-dot(coord,coord)*2.35);
          gl_FragColor = vec4(gridColor, edge*(.22*grid + .18*shadow));
          #include <colorspace_fragment>
        }`,
    })
  );
  ground.position.y = -2.54;
  ground.rotation.x = -Math.PI / 2;
  ground.renderOrder = -3;
  scene.add(ground);

  const orbit = new THREE.Group();
  for (const [height, tilt, radius] of [[.78, .31, 2.93], [-.92, .19, 2.78]]) {
    const vertices = Array.from({length: 192}, (_,i) => {
      const t = tau * i / 192;
      return new THREE.Vector3(radius * Math.cos(t), 0, radius * Math.sin(t));
    });
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(vertices),
      new THREE.LineBasicMaterial({color: colors.accent, transparent: true, opacity: .24, depthWrite: false}));
    ring.renderOrder = -2;
    ring.rotation.set(.1, 0, tilt);
    ring.position.y = height;
    orbit.add(ring);
  }

  // A sparse, repeatable field establishes depth as the camera moves.
  const positions = [], tints = [];
  const tint = new THREE.Color();
  const random = THREE.MathUtils.seededRandom;
  random(773);
  for (let i = 0; i < 620; i++) {
    const angle = random() * tau;
    const y = (random() - .5) * 4.7;
    const r = (.65 + 2.35 * random() ** 2) * Math.sqrt(1 - (y / 2.55) ** 2);
    positions.push(Math.cos(angle) * r, y, Math.sin(angle) * r);
    tint.copy(colors.accent).lerp(colors.bone, random()).toArray(tints, tints.length);
  }
  const dust = new THREE.BufferGeometry();
  dust.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  dust.setAttribute("color", new THREE.Float32BufferAttribute(tints, 3));
  orbit.add(dots(dust, 2.1, .64));
  scene.add(orbit);
  return orbit;
}

// Orthographic point study of a trefoil. Reuse the same surface as it rotates.
export function initKnot(reducedMotion) {
  const canvas = document.querySelector("#contact-knot");
  if (!canvas) return;
  const context = canvas.getContext("2d");
  const ink = colors.accent.getStyle();
  const mesh = new THREE.TorusKnotGeometry(1, .34, 180, 29, 2, 3);
  const positions = mesh.attributes.position;
  const point = new THREE.Vector3();
  const rotation = new THREE.Matrix4();
  let width, height, angle = .18, lastTime = 0, raf = 0, visible = false;
  function draw(now) {
    if (!visible) return;
    if (!reducedMotion && lastTime) angle += Math.min(now-lastTime, 60) * .00024;
    lastTime = now;
    const scale = Math.min(width, height) / 3.85;
    rotation.makeRotationFromEuler(new THREE.Euler(.72, angle, .3));
    context.clearRect(0, 0, width, height);
    context.fillStyle = ink;
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(rotation);
      context.globalAlpha = .58 + point.z * .22;
      context.beginPath();
      context.arc(width / 2 + point.x * scale, height / 2 - point.y * scale, .88, 0, tau);
      context.fill();
    }
    if (!reducedMotion) raf = requestAnimationFrame(draw);
  }
  function resize() {
    cancelAnimationFrame(raf);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(performance.now());
  }
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    resize();
  }).observe(canvas);
}
