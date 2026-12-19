"use client";

import { useEffect, useRef, type RefObject } from "react";
import * as THREE from "three";

const EARTH_RADIUS = 1.55;
const STUDY_LATITUDE = 9.766663;
const STUDY_LONGITUDE = 8.866686;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function smoothstep(start: number, end: number, value: number): number {
  const amount = clamp((value - start) / (end - start), 0, 1);
  return amount * amount * (3 - 2 * amount);
}

function mix(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

function createOrbit(): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];

  for (let index = 0; index <= 180; index += 1) {
    const angle = (index / 180) * Math.PI * 2;
    points.push(
      new THREE.Vector3(
        Math.cos(angle) * 1.88,
        Math.sin(angle) * 1.62,
        Math.sin(angle * 2) * 0.12,
      ),
    );
  }

  return new THREE.BufferGeometry().setFromPoints(points);
}

export function EarthGlobe({
  journeyRef,
}: {
  journeyRef: RefObject<HTMLElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderErrorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const showRenderError = (message: string) => {
      const errorMessage = renderErrorRef.current;
      if (!errorMessage) return;
      errorMessage.textContent = message;
      errorMessage.hidden = false;
    };

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        canvas,
        powerPreference: "low-power",
      });
    } catch {
      showRenderError("A WebGL-capable browser is required to render the globe.");
      return;
    }

    let disposed = false;
    let animationFrame = 0;
    let mobile = window.matchMedia("(max-width: 760px)").matches;
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const loadedTextures = new Set<THREE.Texture>();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    const globe = new THREE.Group();
    const animationStart = performance.now();

    scene.add(globe);
    scene.add(new THREE.AmbientLight(0xadc2d2, 0.78));

    const keyLight = new THREE.DirectionalLight(0xffe6c6, 1.75);
    keyLight.position.set(-3.8, 2.5, 5);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x5b9abc, 0.52);
    fillLight.position.set(4, -1.5, -4);
    scene.add(fillLight);

    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));

    const textureLoader = new THREE.TextureLoader();
    const loadTexture = (path: string, isColor: boolean) => {
      const texture = textureLoader.load(
        path,
        undefined,
        undefined,
        () => {
          if (!disposed) {
            showRenderError("Earth imagery could not be loaded.");
          }
        },
      );
      if (isColor) texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
      loadedTextures.add(texture);
      return texture;
    };

    const surfaceTexture = loadTexture(
      "/textures/earth_atmos_2048.jpg",
      true,
    );
    const normalTexture = loadTexture(
      "/textures/earth_normal_2048.jpg",
      false,
    );
    const specularTexture = loadTexture(
      "/textures/earth_specular_2048.jpg",
      false,
    );
    const cloudTexture = loadTexture("/textures/earth_clouds_1024.png", true);

    const earthMaterial = new THREE.MeshPhongMaterial({
      color: 0xe7eef0,
      map: surfaceTexture,
      normalMap: normalTexture,
      normalScale: new THREE.Vector2(0.62, 0.62),
      shininess: 14,
      specular: new THREE.Color(0x536d7c),
      specularMap: specularTexture,
      transparent: true,
      depthWrite: false,
    });
    const earth = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_RADIUS, 112, 112),
      earthMaterial,
    );
    globe.add(earth);

    const cloudMaterial = new THREE.MeshPhongMaterial({
      color: 0xf1f4f3,
      map: cloudTexture,
      opacity: 0.16,
      transparent: true,
      depthWrite: false,
    });
    const clouds = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_RADIUS * 1.008, 96, 96),
      cloudMaterial,
    );
    globe.add(clouds);

    const atmosphereMaterial = new THREE.ShaderMaterial({
      uniforms: { opacity: { value: 0.72 } },
      vertexShader: `
        varying vec3 viewNormal;
        varying vec3 viewPosition;
        void main() {
          vec4 positionInView = modelViewMatrix * vec4(position, 1.0);
          viewNormal = normalize(normalMatrix * normal);
          viewPosition = -positionInView.xyz;
          gl_Position = projectionMatrix * positionInView;
        }
      `,
      fragmentShader: `
        uniform float opacity;
        varying vec3 viewNormal;
        varying vec3 viewPosition;
        void main() {
          float facing = max(dot(normalize(viewNormal), normalize(viewPosition)), 0.0);
          float rim = pow(1.0 - facing, 2.35);
          gl_FragColor = vec4(0.24, 0.56, 0.68, rim * opacity);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_RADIUS * 1.055, 96, 96),
      atmosphereMaterial,
    );
    globe.add(atmosphere);

    const orbitMaterial = new THREE.LineBasicMaterial({
      color: 0xa2c8c0,
      transparent: true,
      opacity: 0.27,
      depthWrite: false,
    });
    const orbit = new THREE.Line(createOrbit(), orbitMaterial);
    orbit.rotation.set(0.42, -0.24, -0.36);
    globe.add(orbit);

    const latitude = THREE.MathUtils.degToRad(STUDY_LATITUDE);
    const longitude = THREE.MathUtils.degToRad(STUDY_LONGITUDE);
    const studyDirection = new THREE.Vector3(
      Math.cos(latitude) * Math.cos(longitude),
      Math.sin(latitude),
      -Math.cos(latitude) * Math.sin(longitude),
    ).normalize();
    const studyMarker = new THREE.Group();
    studyMarker.position.copy(studyDirection).multiplyScalar(EARTH_RADIUS * 1.012);

    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.013, 20, 20),
      new THREE.MeshBasicMaterial({ color: 0xe0efc9 }),
    );
    studyMarker.add(marker);

    const markerHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.018, 0.024, 48),
      new THREE.MeshBasicMaterial({
        color: 0xd8edbd,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
      }),
    );
    markerHalo.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      studyDirection,
    );
    studyMarker.add(markerHalo);
    globe.add(studyMarker);

    const resize = () => {
      const width = Math.max(1, canvas.clientWidth || window.innerWidth);
      const height = Math.max(1, canvas.clientHeight || window.innerHeight);
      mobile = window.matchMedia("(max-width: 760px)").matches;
      camera.fov = mobile ? 58 : 42;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };

    const resizeObserver = new ResizeObserver(resize);
    if (canvas.parentElement) resizeObserver.observe(canvas.parentElement);
    window.addEventListener("resize", resize);
    resize();

    let progress = 0;
    const worldUp = new THREE.Vector3(0, 1, 0);
    const animate = () => {
      if (disposed) return;

      const journey = journeyRef.current;
      if (journey) {
        const bounds = journey.getBoundingClientRect();
        const travel = Math.max(1, bounds.height - window.innerHeight);
        const target = clamp(-bounds.top / travel, 0, 1);
        progress = prefersReducedMotion
          ? target
          : mix(progress, target, 0.075);
      }

      const approach = smoothstep(0.16, 0.48, progress);
      const focus = smoothstep(0.27, 0.54, progress);
      const exit = smoothstep(0.82, 0.99, progress);
      const elapsedTime = (performance.now() - animationStart) / 1000;
      const spin = prefersReducedMotion ? 0 : elapsedTime * 0.006;
      globe.rotation.y = mix(-Math.PI / 2 + spin, -Math.PI / 2 - longitude + spin, focus);

      const scale =
        (mobile ? 1.24 : 1.34) +
        approach * (mobile ? 0.15 : 0.16) +
        focus * (mobile ? 0.15 : 0.2);
      globe.scale.setScalar(scale * (1 - exit * 0.92));
      const markerOffset = studyDirection
        .clone()
        .applyAxisAngle(worldUp, globe.rotation.y)
        .multiplyScalar(EARTH_RADIUS * scale);
      studyMarker.scale.setScalar(mobile ? 1.35 : 1);
      const initialX = mobile ? 0 : 0.72;
      const initialY = mobile ? -0.82 : 0.02;
      globe.position.set(
        mix(initialX, -markerOffset.x, focus),
        mix(initialY, -markerOffset.y, focus),
        0,
      );

      camera.position.z =
        (mobile ? 7.7 : 6.9) -
        approach * (mobile ? 1.3 : 0.78) -
        focus * (mobile ? 1.45 : 1.18);
      earthMaterial.opacity = 1 - exit * 0.94;
      cloudMaterial.opacity = 0.16 * (1 - exit);
      atmosphereMaterial.uniforms.opacity.value = 0.72 * (1 - exit);
      orbitMaterial.opacity = 0.27 * (1 - exit);
      markerHalo.scale.setScalar(
        prefersReducedMotion ? 1 : 1 + Math.sin(elapsedTime * 1.3) * 0.12,
      );

      renderer.render(scene, camera);
      animationFrame = window.requestAnimationFrame(animate);
    };

    // Render only while the sticky journey is on screen and the tab is visible,
    // so the globe never competes with the Mapbox map for the GPU.
    let inView = true;
    let contextLost = false;
    const syncLoop = () => {
      const shouldRun =
        inView && !document.hidden && !contextLost && !disposed;
      if (shouldRun && !animationFrame) {
        animationFrame = window.requestAnimationFrame(animate);
      } else if (!shouldRun && animationFrame) {
        window.cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
    };

    const visibilityObserver = new IntersectionObserver((entries) => {
      inView = entries.some((entry) => entry.isIntersecting);
      syncLoop();
    });
    const journeyElement = journeyRef.current;
    if (journeyElement) visibilityObserver.observe(journeyElement);

    const onVisibilityChange = () => syncLoop();
    document.addEventListener("visibilitychange", onVisibilityChange);

    const onContextLost = (event: Event) => {
      event.preventDefault(); // allow the browser to restore the context
      contextLost = true;
      syncLoop();
    };
    const onContextRestored = () => {
      contextLost = false;
      resize();
      syncLoop();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    syncLoop();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(animationFrame);
      animationFrame = 0;
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      visibilityObserver.disconnect();
      resizeObserver.disconnect();
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.Line ||
          object instanceof THREE.Points
        ) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          materials.forEach((material) => material.dispose());
        }
      });
      loadedTextures.forEach((texture) => texture.dispose());
      renderer.dispose();
      // Release the GPU context immediately on unmount.
      renderer.forceContextLoss();
    };
  }, [journeyRef]);

  return (
    <div
      aria-label="Three-dimensional Earth with Africa visible and an approximate marker at the Du study center in Plateau State, Nigeria."
      className="earth-visual"
      role="img"
    >
      <canvas aria-hidden="true" className="earth-canvas" ref={canvasRef} />
      <p
        aria-live="polite"
        className="earth-render-error"
        hidden
        ref={renderErrorRef}
        role="status"
      />
    </div>
  );
}
