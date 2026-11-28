"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Редкая сценка перед открытием кейса: ночь, снег, морозный курьер приносит
 * сундук, тот трясётся, крышка слетает, и в небо бьёт луч цвета выпавшей
 * редкости. Пять с половиной секунд — потом обычный барабан.
 *
 * Сценка — только показ: приз решён сервером до неё, как и до барабана.
 * Цвет луча уже говорит о редкости — в этом и смысл: зритель понимает, что
 * сейчас будет что-то хорошее, раньше, чем остановится лента.
 *
 * Всё нарисовано кодом из коробок, без моделей и текстур: грузить мегабайты
 * ради сценки, которая выпадает раз на двадцать открытий, незачем. Сам three.js
 * подгружается только когда сценка выпала.
 */

const DURATION = 5.6;

export default function CaseCinematic({
  color,
  onDone,
}: {
  /** Цвет редкости приза: им светится сундук и бьёт луч. */
  color: string;
  onDone: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [caption, setCaption] = useState("Морозный курьер несёт ваш кейс…");
  const finished = useRef(false);

  function finish() {
    if (finished.current) return;
    finished.current = true;
    onDone();
  }

  useEffect(() => {
    let disposed = false;
    let frame = 0;
    let cleanup = () => {};

    void import("three").then((THREE) => {
      if (disposed || !host.current) return;
      const width = host.current.clientWidth;
      const height = host.current.clientHeight;

      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      renderer.setSize(width, height);
      host.current.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color("#060a14");
      scene.fog = new THREE.Fog("#060a14", 12, 34);

      const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);

      scene.add(new THREE.HemisphereLight("#9fc4ff", "#1a2233", 0.9));
      const moon = new THREE.DirectionalLight("#cfe2ff", 1.1);
      moon.position.set(-6, 10, 4);
      scene.add(moon);

      const box = (w: number, h: number, d: number, tint: string, emissive?: string) =>
        new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({
            color: tint,
            roughness: 0.85,
            emissive: emissive ?? "#000000",
            emissiveIntensity: emissive ? 0.6 : 0,
          }),
        );

      // Земля под снегом и пара блочных елей по краям.
      const ground = box(60, 1, 60, "#c8d5ea");
      ground.position.y = -0.5;
      scene.add(ground);
      for (const [x, z, s] of [
        [-6, -5, 1.2],
        [5.5, -6, 1.5],
        [-9, -2, 1],
        [8, -3, 1.1],
        [-3, -9, 1.4],
        [2, -10, 1.2],
      ]) {
        const tree = new THREE.Group();
        const trunk = box(0.4, 1, 0.4, "#5b3a22");
        trunk.position.y = 0.5;
        tree.add(trunk);
        for (let layer = 0; layer < 3; layer++) {
          const size = 2.2 - layer * 0.6;
          const leaves = box(size, 0.8, size, layer % 2 ? "#2f5d46" : "#244a38");
          leaves.position.y = 1.3 + layer * 0.7;
          tree.add(leaves);
          const snowCap = box(size * 0.9, 0.12, size * 0.9, "#f4f8ff");
          snowCap.position.y = 1.72 + layer * 0.7;
          tree.add(snowCap);
        }
        tree.position.set(x, 0, z);
        tree.scale.setScalar(s);
        scene.add(tree);
      }

      // Курьер: красная шуба, белая оторочка, капюшон. Свой персонаж — не
      // копия чьего-то.
      const courier = new THREE.Group();
      const coat = box(0.8, 1, 0.45, "#c3272b");
      coat.position.y = 1.25;
      const trim = box(0.84, 0.14, 0.5, "#f4f4f4");
      trim.position.y = 0.8;
      const head = box(0.6, 0.6, 0.6, "#f0c8a0");
      head.position.y = 2.05;
      const hood = box(0.68, 0.36, 0.68, "#c3272b");
      hood.position.y = 2.42;
      const pompom = box(0.18, 0.18, 0.18, "#ffffff");
      pompom.position.set(0, 2.7, -0.2);
      const beard = box(0.5, 0.3, 0.1, "#ffffff");
      beard.position.set(0, 1.85, 0.32);
      const legL = box(0.34, 0.75, 0.34, "#2b2f3a");
      const legR = legL.clone();
      legL.position.set(-0.2, 0.37, 0);
      legR.position.set(0.2, 0.37, 0);
      const armL = box(0.26, 0.8, 0.26, "#c3272b");
      const armR = armL.clone();
      armL.position.set(-0.55, 1.3, 0.15);
      armR.position.set(0.55, 1.3, 0.15);
      courier.add(coat, trim, head, hood, pompom, beard, legL, legR, armL, armR);
      scene.add(courier);

      // Сундук-кейс: тёмное дерево, золотые полосы, свечение по шву.
      const chest = new THREE.Group();
      const body = box(0.9, 0.6, 0.6, "#5a3b1e");
      body.position.y = 0.3;
      const band = box(0.94, 0.1, 0.64, "#f5c451", "#f5c451");
      band.position.y = 0.45;
      const glow = box(0.86, 0.04, 0.56, color, color);
      glow.position.y = 0.62;
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.6, -0.3);
      const lid = box(0.92, 0.25, 0.62, "#6b4724");
      lid.position.set(0, 0.12, 0.3);
      const lidBand = box(0.96, 0.08, 0.66, "#f5c451", "#f5c451");
      lidBand.position.set(0, 0.12, 0.3);
      lidPivot.add(lid, lidBand);
      chest.add(body, band, glow, lidPivot);
      scene.add(chest);

      const chestLight = new THREE.PointLight(color, 0, 9);
      chestLight.position.set(0, 1.2, 0.3);
      scene.add(chestLight);

      // Луч из сундука в небо.
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.32, 24, 24, 1, true),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      beam.position.y = 12;
      scene.add(beam);

      // Снег: падает всё время, а в момент тряски закручивается вокруг сундука.
      const flakes = 900;
      const positions = new Float32Array(flakes * 3);
      const seeds = new Float32Array(flakes);
      for (let i = 0; i < flakes; i++) {
        positions[i * 3] = (Math.random() - 0.5) * 30;
        positions[i * 3 + 1] = Math.random() * 14;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 30;
        seeds[i] = Math.random();
      }
      const snowGeometry = new THREE.BufferGeometry();
      snowGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const snow = new THREE.Points(
        snowGeometry,
        new THREE.PointsMaterial({ color: "#ffffff", size: 0.08, transparent: true, opacity: 0.9 }),
      );
      scene.add(snow);

      const clock = new THREE.Clock();
      const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
      let lastCaption = 0;
      let previous = 0;

      const render = () => {
        // getElapsedTime сам двигает часы, поэтому шаг кадра считаем от
        // прошлого времени, а не вторым вызовом getDelta — тот вернул бы ноль.
        const t = clock.getElapsedTime();
        const delta = Math.min(0.05, Math.max(0, t - previous));
        previous = t;

        // 0–1.6 с: курьер идёт с сундуком в руках.
        const walk = ease(t / 1.6);
        courier.position.set(-6 + walk * 5.2, 0, 0.6);
        courier.rotation.y = Math.PI / 2 - walk * 0.9;
        const stride = t < 1.6 ? Math.sin(t * 11) * 0.6 : 0;
        legL.rotation.x = stride;
        legR.rotation.x = -stride;
        armL.rotation.x = t < 1.9 ? -1.1 : -0.2;
        armR.rotation.x = t < 1.9 ? -1.1 : -0.2;

        // 1.6–2.2 с: ставит сундук и отходит.
        if (t < 1.9) {
          chest.position.set(courier.position.x + 0.55 * Math.sin(courier.rotation.y), 1.0, 0.6 + 0.55 * Math.cos(courier.rotation.y));
        } else {
          const drop = ease((t - 1.9) / 0.3);
          chest.position.set(0.2, 1.0 - drop, 0.9);
          courier.position.x = -0.8 - ease((t - 1.9) / 0.6) * 1.4;
        }

        // 2.2–3.4 с: сундук трясётся всё сильнее, шов разгорается.
        const shake = t > 2.2 && t < 3.4 ? (t - 2.2) / 1.2 : 0;
        chest.rotation.z = shake ? Math.sin(t * 60) * 0.08 * shake : 0;
        chest.rotation.y = shake ? Math.sin(t * 43) * 0.06 * shake : 0;
        chestLight.intensity = shake * 6 + (t > 3.4 ? 14 : 0);

        // 3.4 с: крышка слетает, бьёт луч, курьер подпрыгивает.
        const burst = ease((t - 3.4) / 0.35);
        lidPivot.rotation.x = t > 3.4 ? -burst * 2.1 : 0;
        const beamMaterial = beam.material as InstanceType<typeof THREE.MeshBasicMaterial>;
        beamMaterial.opacity = t > 3.4 ? Math.min(0.55, burst * 0.55) * (1 - ease((t - 4.9) / 0.6)) : 0;
        beam.position.set(chest.position.x, 12, chest.position.z);
        beam.rotation.y += delta * 2;
        courier.position.y = t > 3.45 && t < 3.95 ? Math.sin(((t - 3.45) / 0.5) * Math.PI) * 0.6 : 0;

        // Камера: общий план → наезд на сундук.
        const dolly = ease((t - 1.8) / 2.2);
        camera.position.set(-1.5 + dolly * 1.4, 2.8 - dolly * 0.7, 9.5 - dolly * 3.8);
        camera.lookAt(chest.position.x * dolly, 0.8, chest.position.z * dolly);

        // Снег: падение и вихрь вокруг сундука во время тряски.
        const array = snowGeometry.attributes.position.array as Float32Array;
        for (let i = 0; i < flakes; i++) {
          array[i * 3 + 1] -= delta * (0.8 + seeds[i]);
          if (array[i * 3 + 1] < 0) array[i * 3 + 1] = 14;
          if (shake > 0) {
            const angle = t * (1.5 + seeds[i]) + i;
            array[i * 3] += Math.cos(angle) * delta * shake * 2.5;
            array[i * 3 + 2] += Math.sin(angle) * delta * shake * 2.5;
          }
        }
        snowGeometry.attributes.position.needsUpdate = true;

        if (t > 2.2 && lastCaption < 1) {
          lastCaption = 1;
          setCaption("Что-то внутри шевелится…");
        }
        if (t > 3.4 && lastCaption < 2) {
          lastCaption = 2;
          setCaption("");
        }

        renderer.render(scene, camera);
        if (t >= DURATION) {
          finish();
          return;
        }
        frame = requestAnimationFrame(render);
      };
      frame = requestAnimationFrame(render);

      cleanup = () => {
        cancelAnimationFrame(frame);
        scene.traverse((object) => {
          const mesh = object as InstanceType<typeof THREE.Mesh>;
          mesh.geometry?.dispose?.();
          const material = mesh.material as { dispose?: () => void } | undefined;
          material?.dispose?.();
        });
        renderer.dispose();
        renderer.domElement.remove();
      };
    }).catch(() => finish());

    return () => {
      disposed = true;
      cleanup();
    };
    // Сценка играется один раз на монтирование: цвет и колбэк не меняются.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // В портал на body: карточка кейса размыта через backdrop-filter, а такой
  // родитель становится точкой отсчёта для position: fixed — сцена оказалась
  // бы зажата в карточке, а не на весь экран.
  return createPortal(
    <div className="case-cinematic fade-up" role="presentation">
      <div ref={host} className="absolute inset-0" />
      <div className="case-cinematic-flash" style={{ ["--flash" as string]: color }} />
      {caption && <p className="case-cinematic-caption">{caption}</p>}
      <button type="button" className="btn-ghost case-cinematic-skip" onClick={finish}>
        Пропустить
      </button>
    </div>,
    document.body,
  );
}
