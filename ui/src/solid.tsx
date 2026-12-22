import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** Shows a 3D model that can be turned with the mouse, a finger or the arrow keys. */
export function Solid({ s }: { s: { title: string; url: string; name: string; size: number[]; volume: number } }) {
  const box = useRef<HTMLDivElement>(null), [problem, setProblem] = useState("");
  useEffect(() => {
    let end = () => {}, gone = false;
    void (async () => {
      try {
        const [T, { OrbitControls }, { STLLoader }, { toCreasedNormals }] = await Promise.all([import("three"), import("three/addons/controls/OrbitControls.js"), import("three/addons/loaders/STLLoader.js"), import("three/addons/utils/BufferGeometryUtils.js")]);
        const shape = toCreasedNormals(await new STLLoader().loadAsync(s.url), 0.5), el = box.current;
        if (gone || !el) return shape.dispose();
        const css = (n: string) => new T.Color(getComputedStyle(el).getPropertyValue(n).trim() || "#888"), pen = new T.WebGLRenderer({ antialias: true, alpha: true });
        pen.setPixelRatio(Math.min(2, devicePixelRatio)); el.append(pen.domElement);
        const scene = new T.Scene(), eye = new T.PerspectiveCamera(35, 1, 0.1, 1e5), [w, d, h] = s.size, big = Math.hypot(w, d, h);
        eye.up.set(0, 0, 1); shape.computeBoundingBox();
        const mid = shape.boundingBox!.getCenter(new T.Vector3()); shape.translate(-mid.x, -mid.y, 0);
        const skin = new T.MeshStandardMaterial({ color: css("--amber"), roughness: 0.75 }), body = new T.Mesh(shape, skin);
        // The squares of the ground are 10 mm wide, or 100 mm under large objects.
        const step = big > 600 ? 100 : 10, cells = Math.max(4, Math.ceil(Math.max(w, d) * 1.5 / step / 2) * 2), ground = new T.GridHelper(cells * step, cells, css("--line"), css("--line"));
        ground.rotation.x = Math.PI / 2; ground.position.z = -big / 2000;
        const sun = new T.DirectionalLight(0xffffff, 2.6), back = new T.DirectionalLight(0xffffff, 0.9);
        sun.position.set(-1, -2, 3); back.position.set(2, 1, 0.5); scene.add(body, ground, new T.HemisphereLight(0xffffff, 0x8899aa, 1.1), sun, back);
        const hand = new OrbitControls(eye, pen.domElement); hand.target.set(0, 0, h / 2); hand.enableZoom = false; hand.enablePan = false;
        eye.position.set(big * 0.9, -big * 1.5, h / 2 + big * 0.9);
        const draw = () => pen.render(scene, eye); hand.addEventListener("change", draw);
        const fit = () => { const r = el.getBoundingClientRect(); if (!r.width) return; pen.setSize(r.width, r.height); eye.aspect = r.width / r.height; eye.updateProjectionMatrix(); draw(); };
        const seen = new ResizeObserver(fit); seen.observe(el); hand.update(); fit();
        const key = (e: KeyboardEvent) => {
          const by = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2] }[e.key], zoom = { "+": 0.85, "=": 0.85, "-": 1.18 }[e.key];
          if (!by && !zoom) return;
          e.preventDefault();
          const from = eye.position.clone().sub(hand.target), a = new T.Spherical().setFromVector3(new T.Vector3(from.y, from.z, from.x));
          if (by) { a.theta += by[0]; a.phi = Math.min(Math.PI - 0.05, Math.max(0.05, a.phi + by[1])); }
          a.radius = Math.min(big * 6, Math.max(big * 0.6, a.radius * (zoom || 1)));
          const to = new T.Vector3().setFromSpherical(a); eye.position.copy(hand.target).add(new T.Vector3(to.z, to.x, to.y)); hand.update(); draw();
        };
        el.addEventListener("keydown", key);
        end = () => { seen.disconnect(); el.removeEventListener("keydown", key); hand.dispose(); shape.dispose(); skin.dispose(); ground.dispose(); pen.dispose(); pen.forceContextLoss(); pen.domElement.remove(); };
      } catch { if (!gone) setProblem("This computer can't draw the model here. You can still save it."); }
    })();
    return () => { gone = true; end(); };
  }, [s.url]);
  return <figure className="solid"><figcaption className="row between"><b>{s.title}</b><a className="btn" href={s.url} download={s.name}><Download size={15} />Save for printing</a></figcaption>
    {problem ? <p className="help">{problem}</p> : <div className="stage" ref={box} tabIndex={0} role="img" aria-label={`${s.title}, ${s.size.join(" by ")} millimetres. Drag or use the arrow keys to turn it, plus and minus to zoom.`} />}
    <p className="help">{s.size.join(" × ")} mm, {s.volume} cm³. Drag to turn it{problem ? "" : ", or use the arrow keys, + and -"}.</p></figure>;
}
