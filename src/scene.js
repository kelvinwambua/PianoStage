// The 3D stage: keyboard, falling notes and two hands. Units are white-key widths.
// x runs along the keys, y is up, z runs towards the player (0 = back of the keys, 6.2 = front edge).
import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

const LO = 36, HI = 96, black = n => [1, 3, 6, 8, 10].includes(n % 12), V = (x, y, z) => new T.Vector3(x, y, z)
const LEN = 6.2, BLEN = 4, BH = .5, ELEV = .78, LEAN = .5, LANE_Y = .5, LANE_Z = -.35
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'], UP = V(0, 1, 0)

export function create(canvas, glb, J, WI) {
  const gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  gl.toneMapping = T.NeutralToneMapping; gl.toneMappingExposure = .88
  gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(26, 1, 1, 400)
  scene.background = new T.Color('#0f1115')
  const pm = new T.PMREMGenerator(gl); scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; scene.environmentIntensity = .42
  const sun = new T.DirectionalLight('#fff9f2', 2.6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0004; sun.shadow.normalBias = .03; sun.shadow.radius = 4
  scene.add(sun, sun.target)

  /* ---- keyboard ---- */
  const keys = [], box = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 3, r)
  const wg = box(.955, 1, LEN, .07); wg.translate(0, -.5, LEN / 2)
  const bg = box(.58, .9, BLEN, .07); bg.translate(0, BH - .45, BLEN / 2)
  { // black keys are narrower on top and slope at the front
    const p = bg.attributes.position
    for (let i = 0; i < p.count; i++) if (p.getY(i) > BH - .2) { p.setX(i, p.getX(i) * .82); if (p.getZ(i) > BLEN - .5) p.setZ(i, p.getZ(i) - .28) }
    bg.computeVertexNormals()
  }
  const wm = new T.MeshStandardMaterial({ color: '#eeeeea', roughness: .28 }), bm = new T.MeshStandardMaterial({ color: '#15161a', roughness: .36 })
  const mark = t => { const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#6b6f78'; g.textAlign = 'center'; g.font = '600 34px "Segoe UI Variable Display","Segoe UI"'; g.fillText(t, 64, 42); const x = new T.CanvasTexture(c); x.colorSpace = T.SRGBColorSpace; x.anisotropy = 8; return x }
  for (let n = LO; n <= HI; n++) {
    const b = black(n), m = new T.Mesh(b ? bg : wg, (b ? bm : wm).clone()); m.castShadow = b; m.receiveShadow = true; m.position.x = WI[n] + .5
    if (n % 12 === 0) { const l = new T.Mesh(new T.PlaneGeometry(.9, .45), new T.MeshBasicMaterial({ map: mark(n === 60 ? 'mid C' : 'C'), transparent: true, depthWrite: false })); l.rotation.x = -Math.PI / 2; l.position.set(0, .006, LEN - .42); m.add(l) }
    m.userData = { b, base: m.material.color.clone(), glow: 0, dip: 0 }; scene.add(m); keys[n] = m
  }
  const part = (w, h, d, x, y, z, col, rough, r = .12) => { const m = new T.Mesh(box(w, h, d, r), new T.MeshStandardMaterial({ color: col, roughness: rough })); m.position.set(x, y, z); m.receiveShadow = m.castShadow = true; scene.add(m); return m }
  part(46, 1.7, 3, 18, -.36, -1.72, '#17191e', .32)                       // body behind the keys
  part(36.1, .06, .16, 18, .02, .02, '#7c1f2d', .95, .02)                 // felt
  part(46, 1.1, .7, 18, -.75, LEN + .43, '#17191e', .4)                   // front rail
  for (const x of [-2.55, 38.55]) part(5, 1.75, LEN + 1.7, x, -.38, LEN / 2, '#17191e', .4)
  const desk = new T.Mesh(new T.PlaneGeometry(200, 60), new T.MeshStandardMaterial({ color: '#1c1f26', roughness: .85 })); desk.rotation.x = -Math.PI / 2; desk.position.set(18, -1.35, 36); desk.receiveShadow = true; scene.add(desk)

  /* ---- lane: everything here lies on one tilted sheet of glass above the keys ---- */
  const lane = new T.Group(); lane.position.set(0, LANE_Y, LANE_Z); lane.rotation.x = -LEAN; scene.add(lane); let len = 6
  const quad = new T.PlaneGeometry(1, 1), fade = { value: 6 }
  const VS = 'varying vec2 p;uniform vec2 size;void main(){p=position.xy*size;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,0.,1.);}'
  const bars = [], barMat = () => new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { size: { value: new T.Vector2() }, half_: { value: new T.Vector2() }, col: { value: new T.Color() }, a: { value: 1 }, kind: { value: 0 }, y0: { value: 0 }, top: fade }, vertexShader: VS,
    fragmentShader: `varying vec2 p;uniform vec2 half_;uniform vec3 col;uniform float a,kind,y0,top;
    void main(){float y=p.y+y0;if(y<0.)discard;float f=1.-smoothstep(top*.72,top,y);
      if(kind>1.5){gl_FragColor=vec4(col,a*f);return;}
      if(kind>.5){float e=1.-abs(p.x)/half_.x;gl_FragColor=vec4(col,a*pow(max(0.,1.-y/(half_.y*2.)),2.)*smoothstep(0.,.35,e));return;}
      float r=min(.16,min(half_.x,half_.y));vec2 q=abs(p)-half_+r;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-r;
      float w=fwidth(d),in_=1.-smoothstep(-w,w,d),v=(p.y+half_.y)/(2.*half_.y);
      vec3 c=mix(col,col*.72,v);c=mix(c,vec3(1.),.35*(1.-smoothstep(0.,.05,abs(d+.05)))*smoothstep(-half_.x,half_.x,-p.x));
      float g=exp(-max(d,0.)*7.)*.38;gl_FragColor=vec4(mix(col,c,in_),a*f*max(in_,g));}` })
  const sheet = new T.Mesh(quad, new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { size: { value: new T.Vector2(36, 6) }, top: fade }, vertexShader: VS,
    fragmentShader: `varying vec2 p;uniform float top;uniform vec2 size;
    void main(){float y=p.y+size.y*.5,x=p.x+32.,m=mod(x,7.);float k=0.;
      for(int i=1;i<7;i++){if(i==3)continue;k=max(k,1.-smoothstep(.27,.3,abs(m-float(i))));}
      float l=1.-smoothstep(.012,.03,min(m,7.-m));vec3 c=mix(vec3(.098,.110,.137),vec3(.071,.080,.101),k);c+=l*.09;
      gl_FragColor=vec4(c,(1.-smoothstep(top*.6,top,y))*.95);}` })); sheet.renderOrder = 1; sheet.frustumCulled = false; lane.add(sheet)
  function setBars(list) {
    list.forEach((b, i) => {
      let m = bars[i]; if (!m) { m = bars[i] = new T.Mesh(quad, barMat()); m.frustumCulled = false; lane.add(m) }
      const u = m.material.uniforms, pad = b.kind ? 0 : .5; m.visible = true; m.renderOrder = b.kind ? 2 : 3
      u.half_.value.set(b.w / 2, b.h / 2); u.size.value.set(b.w + pad * 2, b.h + pad * 2); u.col.value.set(b.c).convertLinearToSRGB(); u.a.value = b.a ?? 1; u.kind.value = b.kind || 0; u.y0.value = b.s + b.h / 2; m.position.set(b.x, b.s + b.h / 2, .01)
    }); for (let i = list.length; i < bars.length; i++) bars[i].visible = false
  }

  /* ---- hands ---- */
  const hands = []
  const rest = Object.fromEntries(Object.entries(J).map(([k, p]) => [k, V(...p)])), mid = rest.middle_1
  const basis = (d, side) => { const z = d.clone().normalize(), x = side.clone().addScaledVector(z, -side.dot(z)).normalize(); return new T.Matrix4().makeBasis(x, z.clone().cross(x), z) }
  const restPole = f => f === 'thumb' ? V(-.8, .6, 0) : UP
  const link = {}   // rest direction, length and sideways axis of each bone
  for (const f of FINGERS) for (const i of [1, 2, 3]) { const a = rest[f + '_' + i], b = rest[f + '_' + (i < 3 ? i + 1 : 'tip')], d = b.clone().sub(a); link[f + i] = { l: d.length(), inv: basis(d, restPole(f).clone().cross(d)).transpose() } }
  let ready = false
  const load = new GLTFLoader().parseAsync(glb, '').then(g => {
    let src; g.scene.traverse(o => { if (o.isSkinnedMesh) src = o })
    const names = src.skeleton.bones.map(b => b.name), mat = src.material; mat.roughness = .58; mat.envMapIntensity = .9; if (mat.map) mat.map.anisotropy = 8
    for (const h of [0, 1]) {
      const bones = names.map(n => { const b = new T.Bone(); b.name = n; return b }), m = new T.SkinnedMesh(src.geometry, mat)
      m.bindMode = 'detached'; m.bind(new T.Skeleton(bones, names.map(n => new T.Matrix4().makeTranslation(rest[n].clone().negate()))), new T.Matrix4())
      m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.visible = false; if (h) m.scale.x = -1; scene.add(m)
      hands[h] = { m, bone: Object.fromEntries(bones.map(b => [b.name, b])) }
    } ready = true
  })
  // Bends a three-bone finger so its tip lands on t. Returns how far short it fell.
  function solve(H, f, m, t, pole) {
    const [a, b, c] = [1, 2, 3].map(i => link[f + i].l), e1 = t.clone().sub(m), D = e1.length(); e1.divideScalar(D)
    const e2 = pole.clone().addScaledVector(e1, -pole.dot(e1)).normalize(), side = e2.clone().cross(e1), k = f === 'thumb' ? .8 : .4
    const chain = q => { const x1 = a, x2 = a + b * Math.cos(q), y2 = -b * Math.sin(q), r = q * (1 + k); return [[0, 0], [x1, 0], [x2, y2], [x2 + c * Math.cos(r), y2 - c * Math.sin(r)]] }
    let lo = .06, hi = 1.75; for (let i = 0; i < 18; i++) { const q = (lo + hi) / 2, e = chain(q)[3]; if (Math.hypot(...e) > D) lo = q; else hi = q }
    const p = chain(lo), al = Math.atan2(p[3][1], p[3][0]), ca = Math.cos(al), sa = Math.sin(al), at = ([x, y]) => m.clone().addScaledVector(e1, x * ca + y * sa).addScaledVector(e2, y * ca - x * sa), P = p.map(at)
    for (const i of [1, 2, 3]) H.bone[f + '_' + i].matrixWorld.copy(basis(P[i].clone().sub(P[i - 1]), side).multiply(link[f + i].inv)).setPosition(P[i - 1])
    return { gap: P[3].distanceTo(t), tip: P[3], joints: P }
  }
  // tips: five {x,y,z} targets, thumb first. The hand is placed from them, then each finger is solved.
  function pose(h, tips, show, dt = 1e6) {
    const H = hands[h]; if (!H) return null; H.m.visible = show > .02; if (!H.m.visible) { H.m.userData.on = false; return null }
    const s = h ? -1 : 1, t = tips.map(p => V(p.x * s, p.y, p.z)), wide = Math.max(0, Math.abs(t[4].x - t[0].x) - 4.2)
    const px = (t[1].x + t[2].x + t[3].x) / 3 * .5 + (t[0].x + t[4].x) / 2 * .5, pz = Math.min(t[1].z, t[2].z, t[3].z)
    const root = V(px + .1, 1.36 - Math.min(.4, wide * .16) , pz + 3.12 - Math.min(.7, wide * .16))
    const R = new T.Matrix4().makeRotationFromEuler(new T.Euler(.12, .1, .03)), put = r => r.clone().sub(mid).applyMatrix4(R).add(root)
    // Slide the hand until every finger that plays can reach its key without locking straight or folding up.
    const base0 = put(rest.thumb_0).sub(root), arm0 = put(rest.thumb_1).sub(root).sub(base0), knuckle = i => {
      if (i) return put(rest[FINGERS[i] + '_1'])
      const c = root.clone().add(base0), d = arm0.clone().normalize().lerp(t[0].clone().sub(c).normalize(), .4).normalize(); return c.addScaledVector(d, arm0.length())
    }
    const on = tips.map((p, i) => p.on || p.dn ? i : -1).filter(i => i >= 0)
    for (let r = 0; r < 14; r++) for (const i of on) {
      const f = FINGERS[i], full = (link[f + 1].l + link[f + 2].l + link[f + 3].l) * .975, near = full * .6, d = t[i].clone().sub(knuckle(i)), D = d.length(), by = D > full ? D - full : D < near ? D - near : 0
      if (by) { root.addScaledVector(d, by / D); root.y = Math.min(2.3, Math.max(1, root.y)) }
    }
    if (H.root && H.m.userData.on) root.copy(H.root.lerp(root, 1 - Math.exp(-dt / 45))); else H.root = root.clone(); H.m.userData.on = show > .1
    if (show < .98) { root.y += (1 - show) * 3; root.z += (1 - show) * 6; t.forEach(p => { p.y += (1 - show) * 3; p.z += (1 - show) * 6 }) }
    H.bone.palm.matrixWorld.copy(R).setPosition(put(rest.palm))
    const c = put(rest.thumb_0), d0 = put(rest.thumb_1).sub(c), l = d0.length(); d0.divideScalar(l); const d1 = d0.clone().lerp(t[0].clone().sub(c).normalize(), .4).normalize()
    H.bone.thumb_0.matrixWorld.makeRotationFromQuaternion(new T.Quaternion().setFromUnitVectors(d0, d1)).multiply(R).setPosition(c)
    const out = FINGERS.map((f, i) => { const m = i ? put(rest[f + '_1']) : c.clone().addScaledVector(d1, l), r = solve(H, f, m, t[i], i ? UP : restPole(f)); r.tip.x *= s; return r })
    return out
  }

  /* ---- camera ---- */
  let W = 1, H = 1, foot = 0, topPx = 0, va = 0, vc = 36; const tmp = V()
  const project = (x, y, z) => { tmp.set(x, y, z).project(cam); return [(tmp.x + 1) * W / 2, (1 - tmp.y) * H / 2] }
  const onLane = (x, s) => project(x, LANE_Y + s * Math.cos(LEAN), LANE_Z - s * Math.sin(LEAN))
  function size(w, h, dpr) { W = w; H = h; gl.setPixelRatio(Math.min(dpr, 2)); gl.setSize(w, h, false) }
  function look(a, c, top, bottom) {
    va = a; vc = c; topPx = top; foot = bottom; cam.aspect = W / H; cam.updateProjectionMatrix()
    const D = c / (2 * Math.tan(cam.fov * Math.PI / 360) * cam.aspect), x = a + c / 2, z = 2.2
    cam.position.set(x, D * Math.sin(ELEV), z + D * Math.cos(ELEV)); cam.lookAt(x, 0, z); cam.updateMatrixWorld()
    // slide the picture so the front of the keys sits just above the buttons
    const y = project(x, 0, LEN + .1)[1], want = H - bottom; cam.projectionMatrix.elements[9] = -(y - want) * 2 / H; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    let lo = .5, hi = 60; for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (onLane(x, m)[1] > top) lo = m; else hi = m } len = lo; fade.value = len
    sheet.material.uniforms.size.value.set(54, len); sheet.position.set(18, len / 2, 0)
    const r = Math.max(10, c * .62), sc = sun.shadow.camera; sun.target.position.set(x, 0, 4); sun.position.set(x - 7, 17, 9); sc.left = -r; sc.right = r; sc.top = 12; sc.bottom = -12; sc.near = 1; sc.far = 45; sc.updateProjectionMatrix()
  }
  // Fewest white keys that can be shown before the keys get too tall for the window
  const fewest = (w, h, share) => w * LEN * Math.sin(ELEV) / (h * share)
  function pick(px, py) {
    const ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2(px / W * 2 - 1, 1 - py / H * 2), cam)
    const hit = ray.intersectObjects(keys.filter(Boolean), false)[0]; return hit ? keys.indexOf(hit.object) : null
  }
  const col = new T.Color()
  function setKey(n, down, glow, c, dt) {
    const m = keys[n], u = m.userData, q = 1 - Math.exp(-dt / 28), e = 1 - Math.exp(-dt / 70); u.dip += ((down ? 1 : 0) - u.dip) * q; u.glow += (glow - u.glow) * e
    m.rotation.x = u.dip * (u.b ? .06 : .05); if (c) { (u.c ??= new T.Color()).set(c); if (!u.b) u.c.multiplyScalar(.8) }
    if (u.c) { m.material.color.copy(u.base).lerp(u.c, Math.min(1, u.glow) * (u.b ? .85 : .97)); m.material.emissive.copy(u.c); m.material.emissiveIntensity = u.glow * (u.b ? .55 : .16) }
  }
  const surface = (n, z) => (black(n) ? BH : 0) - keys[n].userData.dip * z * (black(n) ? .06 : .05)
  return { load, size, look, project, onLane, pick, setKey, setBars, pose, surface, fewest, render: () => gl.render(scene, cam), get len() { return len }, get ready() { return ready }, gl }
}
