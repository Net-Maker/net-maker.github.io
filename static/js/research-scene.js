import * as THREE from "three";
import { actorCloud, addCaptureSpace, initKnot } from "./research-art.js";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const colors = {
  blue: 0x0071e3,
  pale: 0xbadfff,
  skeleton: 0x0045af,
  bone: 0x45a5ff,
};

function fitRenderer(renderer, camera, host) {
  const { width, height } = host.getBoundingClientRect();
  if (!width || !height) return;
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.7));
  if (camera.isOrthographicCamera) {
    const halfHeight = Math.max(camera.userData.viewHeight, 6.12 * height / width) * .5;
    const halfWidth = halfHeight * (width / height);
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
  } else {
    camera.aspect = width / height;
  }
  camera.updateProjectionMatrix();
}

function makeSoftPoints(count, sampler, colorA = colors.blue, colorB = colors.pale) {
  const positions = new Float32Array(count * 3);
  const pointColors = new Float32Array(count * 3);
  const a = new THREE.Color(colorA);
  const b = new THREE.Color(colorB);
  for (let i = 0; i < count; i += 1) {
    const p = sampler(i, count);
    positions.set([p.x, p.y, p.z], i * 3);
    const c = a.clone().lerp(b, p.mix ?? Math.random() * 0.35);
    pointColors.set([c.r, c.g, c.b], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(pointColors, 3));
  const material = new THREE.PointsMaterial({ size: 0.035, vertexColors: true, transparent: true, opacity: 0.82, sizeAttenuation: true });
  return new THREE.Points(geometry, material);
}

function addSkeleton(group, points, edges, scale = 1) {
  const skeleton = new THREE.Group();
  const vertices = [];
  edges.forEach(([a, b]) => vertices.push(...points[a], ...points[b]));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  const bones = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: colors.skeleton, transparent: true, opacity: 0.82, depthTest: false }));
  bones.renderOrder = 4;
  skeleton.add(bones);
  const sphere = new THREE.SphereGeometry(0.055 * scale, 10, 10);
  const material = new THREE.MeshStandardMaterial({ color: colors.skeleton, roughness: 0.28, transparent: true, depthTest: false });
  const joints = new THREE.InstancedMesh(sphere, material, points.length);
  const dummy = new THREE.Object3D();
  points.forEach((point, index) => {
    dummy.position.fromArray(point);
    dummy.updateMatrix();
    joints.setMatrixAt(index, dummy.matrix);
  });
  skeleton.add(joints);
  joints.renderOrder = 5;
  group.add(skeleton);
  return skeleton;
}

function addFreeFormBones(group, positions, rotations) {
  if (!positions.length) return null;
  const boneCount = positions.length / 3;
  const sphereGeometry = new THREE.SphereGeometry(0.0115, 12, 8);
  const sphereMaterial = new THREE.MeshStandardMaterial({
    color: colors.bone,
    emissive: colors.bone,
    emissiveIntensity: 0.12,
    roughness: 0.22,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
  });
  const spheres = new THREE.InstancedMesh(sphereGeometry, sphereMaterial, boneCount);
  const transform = new THREE.Object3D();
  for (let index = 0; index < boneCount; index += 1) {
    transform.position.fromArray(positions, index * 3);
    transform.quaternion.identity();
    transform.scale.setScalar(1);
    transform.updateMatrix();
    spheres.setMatrixAt(index, transform.matrix);
  }
  spheres.instanceMatrix.needsUpdate = true;
  spheres.renderOrder = 5;
  group.add(spheres);

  const axisLength = 0.034;
  const shaftLength = axisLength * 0.78;
  const tipLength = axisLength - shaftLength;
  const shaftGeometry = new THREE.CylinderGeometry(0.002, 0.002, shaftLength, 7);
  const tipGeometry = new THREE.ConeGeometry(0.0052, tipLength, 8);
  const axisColors = [0x003c85, 0x0071e3, 0x76bbff];
  const localY = new THREE.Vector3(0, 1, 0);
  const origin = new THREE.Vector3();
  const direction = new THREE.Vector3();

  axisColors.forEach((color, axisIndex) => {
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, depthTest: false });
    const shafts = new THREE.InstancedMesh(shaftGeometry, material, boneCount);
    const tips = new THREE.InstancedMesh(tipGeometry, material, boneCount);
    for (let index = 0; index < boneCount; index += 1) {
      const r = index * 9;
      direction.set(
        rotations[r + axisIndex],
        rotations[r + 3 + axisIndex],
        rotations[r + 6 + axisIndex]
      ).normalize();
      origin.fromArray(positions, index * 3);
      transform.quaternion.setFromUnitVectors(localY, direction);
      transform.scale.setScalar(1);
      transform.position.copy(origin).addScaledVector(direction, shaftLength * 0.5);
      transform.updateMatrix();
      shafts.setMatrixAt(index, transform.matrix);
      transform.position.copy(origin).addScaledVector(direction, shaftLength + tipLength * 0.5);
      transform.updateMatrix();
      tips.setMatrixAt(index, transform.matrix);
    }
    shafts.instanceMatrix.needsUpdate = true;
    tips.instanceMatrix.needsUpdate = true;
    shafts.renderOrder = 6;
    tips.renderOrder = 6;
    group.add(shafts, tips);
  });
  return spheres;
}

const actorBuffers = new Map();
async function fetchActor(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Actor asset request failed (${response.status})`);
  return response.arrayBuffer();
}

async function loadActorAsset(url, { monochrome = false } = {}) {
  if (!actorBuffers.has(url)) actorBuffers.set(url, fetchActor(url));
  const buffer = await actorBuffers.get(url);
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  const version = view.getUint32(4, true);
  if (magic !== "D3DG" || ![1, 2].includes(version)) {
    throw new Error("Unsupported actor asset format");
  }

  const pointCount = view.getUint32(8, true);
  const jointCount = view.getUint32(12, true);
  const edgeCount = view.getUint32(16, true);
  const boneCount = version >= 2 ? view.getUint32(20, true) : 0;
  let offset = version >= 2 ? 24 : 20;
  const positions = new Float32Array(buffer, offset, pointCount * 3);
  offset += pointCount * 3 * Float32Array.BYTES_PER_ELEMENT;
  const pointColors = new Uint8Array(buffer, offset, pointCount * 3);
  offset = (offset + pointCount * 3 + 3) & ~3;
  const jointPositions = new Float32Array(buffer, offset, jointCount * 3);
  offset += jointCount * 3 * Float32Array.BYTES_PER_ELEMENT;
  const edgeIndices = new Uint16Array(buffer, offset, edgeCount * 2);
  offset += edgeCount * 2 * Uint16Array.BYTES_PER_ELEMENT;
  const bonePositions = new Float32Array(buffer, offset, boneCount * 3);
  offset += boneCount * 3 * Float32Array.BYTES_PER_ELEMENT;
  const boneRotations = new Float32Array(buffer, offset, boneCount * 9);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.computeBoundingBox();
  const cloud = monochrome ? actorCloud(geometry, pointColors) : new THREE.Points(
    geometry.setAttribute("color", new THREE.BufferAttribute(pointColors, 3, true)),
    new THREE.PointsMaterial({
      size: .02, vertexColors: true, transparent: true, opacity: .62, depthWrite: false,
    })
  );
  cloud.name = "points";
  const actor = new THREE.Group();
  const rig = new THREE.Group();
  rig.name = "rig";
  actor.add(cloud, rig);

  const joints = Array.from({ length: jointCount }, (_, index) =>
    Array.from(jointPositions.subarray(index * 3, index * 3 + 3))
  );
  const edges = Array.from({ length: edgeCount }, (_, index) =>
    Array.from(edgeIndices.subarray(index * 2, index * 2 + 2))
  );
  addSkeleton(rig, joints, edges, .34);
  addFreeFormBones(rig, bonePositions, boneRotations);

  const box = geometry.boundingBox;
  const center = box.getCenter(new THREE.Vector3());
  const skeletonBox = new THREE.Box3();
  for (let index = 0; index < jointCount; index += 1) {
    skeletonBox.expandByPoint(new THREE.Vector3().fromArray(jointPositions, index * 3));
  }
  const skeletonCenter = jointCount
    ? skeletonBox.getCenter(new THREE.Vector3())
    : center.clone();
  const pivot = new THREE.Vector3(skeletonCenter.x, center.y, skeletonCenter.z);
  const size = box.getSize(new THREE.Vector3());
  const scale = 5.05 / Math.max(size.y, 0.001);
  actor.scale.setScalar(scale);
  actor.position.copy(pivot).multiplyScalar(-scale);
  return actor;
}

function addStudio(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8294b5, 2.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.8);
  key.position.set(3, 4, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(colors.blue, 1.4);
  rim.position.set(-4, 1, -3);
  scene.add(rim);
}

async function initHero() {
  const canvas = document.querySelector("#research-scene");
  if (!canvas) return;
  const host = canvas.parentElement;
  const controls = host.parentElement.querySelector(".scene-modes");
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-3, 3, 3, -3, .1, 40);
  camera.userData.viewHeight = 5.75;
  camera.position.set(0, 1.85, 10);
  camera.lookAt(0, .07, 0);
  const pivot = new THREE.Group();
  scene.add(pivot);
  const orbit = addCaptureSpace(scene);
  addStudio(scene);

  const actor = await loadActorAsset(canvas.dataset.actorAsset, {monochrome: true});
  const cloud = actor.getObjectByName("points");
  const rig = actor.getObjectByName("rig");
  pivot.add(actor);
  let opacity = .86;
  function selectMode(mode) {
    for (const button of controls.children) {
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    }
    rig.visible = mode !== "points";
    opacity = mode === "rig" ? 0 : mode === "both" ? .17 : .86;
    if (reducedMotion) cloud.material.uniforms.opacity.value = opacity;
    render();
  }
  controls.addEventListener("click", event => {
    if (event.target.dataset.mode) selectMode(event.target.dataset.mode);
  });
  let yaw = -.41;
  let dragging = false;
  let lastX = 0;
  let visible = false;
  let lastTime = 0;
  let animation = 0;
  pivot.rotation.y = yaw;
  function render(now = performance.now()) {
    cancelAnimationFrame(animation);
    if (!visible) return;
    const dt = Math.min(now - lastTime, 60) / 1000;
    lastTime = now;
    if (!reducedMotion && !dragging) yaw += dt * .078;
    pivot.rotation.y = yaw;
    orbit.rotation.y = Math.sin(yaw) * .34;
    const alpha = cloud.material.uniforms.opacity;
    alpha.value += (opacity - alpha.value) * (1 - Math.exp(-16 * dt));
    cloud.visible = alpha.value > .002;
    renderer.render(scene, camera);
    if (controls.hidden) {
      host.dataset.asset = "actorshq";
      controls.hidden = false;
    }
    if (!reducedMotion) animation = requestAnimationFrame(render);
  }
  canvas.addEventListener("pointerdown", event => {
    if (!event.isPrimary) return;
    dragging = true;
    lastX = event.clientX;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    if (!dragging || !event.isPrimary) return;
    yaw += (event.clientX - lastX) * .012;
    lastX = event.clientX;
    render();
  });
  canvas.addEventListener("lostpointercapture", () => { dragging = false; });
  canvas.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    yaw += (event.key === "ArrowLeft" ? -1 : 1) * Math.PI / 12;
    render();
  });
  new ResizeObserver(() => {
    fitRenderer(renderer, camera, host);
    cloud.material.uniforms.diameter.value = Math.min(2.45, host.clientHeight / 245);
    render();
  }).observe(host);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    render();
  }).observe(host);
  canvas.addEventListener("webglcontextlost", () => {
    cancelAnimationFrame(animation);
    host.dataset.asset = "fallback";
    controls.hidden = true;
  });
  canvas.addEventListener("webglcontextrestored", () => render());
  selectMode("points");
}

function createSkelebonesScene(group) {
  const cloud = makeSoftPoints(1000, () => {
    const a = Math.random() * Math.PI * 2;
    const y = (Math.random() - .5) * 2.2;
    const r = (.22 + .55 * (1 - Math.abs(y) / 2.2)) * Math.sqrt(Math.random());
    return { x: Math.cos(a) * r, y, z: Math.sin(a) * r * .65, mix: .15 + (y + 1.1) * .2 };
  });
  cloud.position.set(.35, .22, 0);
  group.add(cloud);
  const points = [[.35,-1.05,.05],[.32,-.5,.05],[.3,.05,.05],[.32,.58,.05],[.38,1.1,.05],[-.1,.45,.05],[-.62,.12,.05],[.73,.5,.05],[1.1,.08,.05]];
  addSkeleton(group, points, [[0,1],[1,2],[2,3],[3,4],[3,5],[5,6],[3,7],[7,8]], .8);
  return cloud;
}

function createAvatarScene(group) {
  const head = makeSoftPoints(1200, () => {
    const u = Math.random() * Math.PI * 2;
    const v = Math.acos(2 * Math.random() - 1);
    const face = Math.max(0, Math.sin(u)) * .1;
    return { x: Math.sin(v) * Math.cos(u) * .72, y: Math.cos(v) * .94 + .25, z: Math.sin(v) * Math.sin(u) * (.66 + face), mix: .18 + Math.random() * .24 };
  });
  group.add(head);
  const bust = new THREE.Mesh(new THREE.CylinderGeometry(.35, .85, .9, 32, 1, true), new THREE.MeshStandardMaterial({ color: colors.pale, transparent: true, opacity: .42, roughness: .85, side: THREE.DoubleSide }));
  bust.position.y = -.85;
  group.add(bust);
  return head;
}

function createHashfieldScene(group) {
  const planeMaterial = new THREE.MeshBasicMaterial({ color: colors.blue, transparent: true, opacity: .12, side: THREE.DoubleSide, wireframe: true });
  for (let i = -1; i <= 1; i += 1) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.9, 8, 8), planeMaterial);
    plane.rotation.set(-.35, -.55, 0);
    plane.position.set(i * .32, i * .12, i * -.3);
    group.add(plane);
  }
  const cubeGeometry = new THREE.BoxGeometry(.11, .11, .11);
  const cubes = new THREE.InstancedMesh(cubeGeometry, new THREE.MeshStandardMaterial({ color: colors.blue, roughness: .5 }), 34);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 34; i += 1) {
    dummy.position.set((Math.random()-.5)*1.55, (Math.random()-.5)*1.55, (Math.random()-.5)*1.1);
    dummy.scale.setScalar(.45 + Math.random() * .8);
    dummy.updateMatrix();
    cubes.setMatrixAt(i, dummy.matrix);
  }
  group.add(cubes);
  return cubes;
}

function normalizeModel(model, group) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = 2.4 / Math.max(size.x, size.y, size.z, .001);
  model.position.sub(center);
  model.scale.setScalar(scale);
  group.add(model);
}

function initProjectRoom(stage) {
  if (stage.dataset.initialized) return;
  const canvas = stage.querySelector("canvas");
  const room = stage.querySelector(".project-room");
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  stage.dataset.initialized = "true";
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, .1, 30);
  camera.position.set(0, .2, 5.65);
  camera.lookAt(0, -.05, 0);
  const group = new THREE.Group();
  group.rotation.set(-.04, -.22, 0);
  scene.add(group);
  addStudio(scene);

  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(.82, 1.0, .13, 48), new THREE.MeshStandardMaterial({ color: 0xcedef2, roughness: .8 }));
  pedestal.position.y = -1.28;
  scene.add(pedestal);

  const modelUrl = stage.dataset.model;
  const actorAssetUrl = stage.dataset.asset;
  if (actorAssetUrl) {
    const actorFrame = new THREE.Group();
    actorFrame.scale.setScalar(.48);
    group.add(actorFrame);
    loadActorAsset(actorAssetUrl)
      .then((actor) => {
        actorFrame.add(actor);
        room.dataset.asset = "actorshq";
      })
      .catch((error) => {
        console.warn("Using procedural publication fallback:", error);
        group.remove(actorFrame);
        createSkelebonesScene(group);
        room.dataset.asset = "fallback";
      });
  } else if (modelUrl) {
    import("three/addons/loaders/GLTFLoader.js").then(({ GLTFLoader }) => new GLTFLoader().load(modelUrl, (gltf) => {
      normalizeModel(gltf.scene, group);
    })).catch(() => { createSkelebonesScene(group); });
  } else if (stage.dataset.scene === "avatar") createAvatarScene(group);
  else if (stage.dataset.scene === "hashfield") createHashfieldScene(group);
  else createSkelebonesScene(group);

  new ResizeObserver(() => fitRenderer(renderer, camera, room)).observe(room);
  fitRenderer(renderer, camera, room);
  const clock = new THREE.Clock();
  let inView = false;
  let dragging = false;
  let previousX = 0;
  let targetRotation = group.rotation.y;
  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    dragging = true;
    previousX = event.clientX;
    canvas.style.cursor = "grabbing";
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    targetRotation += (event.clientX - previousX) * .012;
    previousX = event.clientX;
  });
  const endDrag = (event) => {
    dragging = false;
    canvas.style.cursor = "grab";
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };
  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  let raf = 0;
  function render() {
    cancelAnimationFrame(raf);
    if (!inView) return;
    const hoverActive = finePointer.matches && stage.matches(":hover") && !stage.classList.contains("suppress-hover");
    const active = hoverActive || stage.classList.contains("is-open") || stage.classList.contains("is-closing");
    if (active) {
      const t = clock.getElapsedTime();
      if (!reducedMotion && !dragging) targetRotation += .0035;
      group.rotation.y += (targetRotation - group.rotation.y) * .12;
      group.position.y = reducedMotion ? 0 : Math.sin(t * 1.2) * .018;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(render);
    }
  }
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    render();
  }).observe(stage);
  stage.addEventListener("pointerenter", render);
  new MutationObserver(render).observe(stage, {attributes: true, attributeFilter: ["class"]});
}

function setRoomOpen(stage, open) {
  const wasOpen = stage.classList.contains("is-open");
  const door = stage.querySelector(".publication-door");
  if (open) {
    stage.classList.remove("is-closing");
    stage.classList.add("is-open");
  } else if (wasOpen) {
    stage.classList.remove("is-open");
    stage.classList.add("is-closing");
    const finishClosing = () => stage.classList.remove("is-closing");
    const handleAnimationEnd = (event) => {
      if (event.animationName !== "project-door-exit") return;
      door?.removeEventListener("animationend", handleAnimationEnd);
      finishClosing();
    };
    door?.addEventListener("animationend", handleAnimationEnd);
    window.setTimeout(finishClosing, reducedMotion ? 30 : 1000);
  }
  door?.setAttribute("aria-expanded", String(open));
  stage.closest(".publication-card").querySelector(".room-toggle")?.setAttribute("aria-expanded", String(open));
  stage.querySelector(".project-room")?.setAttribute("aria-hidden", String(!open));
}

const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

function enableRoom(stage) {
  const door = stage.querySelector(".publication-door");
  const toggle = stage.closest(".publication-card")?.querySelector(".room-toggle");
  stage.classList.add("is-interactive");
  door.disabled = false;
  const prepare = () => {
    try {
      initProjectRoom(stage);
    } catch (error) {
      console.warn("3D preview unavailable", error);
      stage.classList.remove("is-interactive");
      door.disabled = true;
    }
  };
  stage.addEventListener("pointerenter", prepare, { once: true });
  stage.addEventListener("focusin", prepare, { once: true });
  stage.addEventListener("pointerleave", () => {
    if (!finePointer.matches) return;
    stage.classList.remove("suppress-hover");
  });

  const toggleRoom = () => {
    prepare();
    if (door.disabled) return;
    const willOpen = !stage.classList.contains("is-open");
    if (!willOpen && finePointer.matches && stage.matches(":hover")) {
      stage.classList.add("suppress-hover");
    }
    setRoomOpen(stage, willOpen);
    if (willOpen) stage.querySelector(".room-close").focus({ preventScroll: true });
    else if (document.activeElement !== toggle) door.focus({ preventScroll: true });
  };

  door?.addEventListener("click", toggleRoom);
  toggle?.addEventListener("click", toggleRoom);
  stage.querySelector(".room-close").addEventListener("click", toggleRoom);
  document.addEventListener("pointerdown", (event) => {
    if (!stage.classList.contains("is-open")) return;
    if (stage.contains(event.target) || toggle?.contains(event.target)) return;
    setRoomOpen(stage, false);
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  document.querySelectorAll("[data-project-room].is-open").forEach((stage) => {
    setRoomOpen(stage, false);
    stage.querySelector(".publication-door")?.focus({ preventScroll: true });
  });
});

initHero().then(() => document.querySelectorAll("[data-project-room]").forEach(enableRoom)).catch(error => {
  console.warn("3D scene unavailable", error);
  document.querySelector(".actor-stage")?.setAttribute("data-asset", "fallback");
});
initKnot(reducedMotion);
