/**
 * A seeded alpine basin. The flight surface remains exactly y=0 across the
 * play area. Terrain, forest, cloud and turf textures are generated once,
 * shared by all cameras and independent of the simulation random stream.
 */
import * as THREE from 'three';

const TAU = Math.PI * 2;
function generator(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function ramp(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Periodic value noise. Powers of two keep every octave seamless when tiled.
const rand = generator(2405);
const grid = Float32Array.from({length: 256 * 256}, rand);
function noise(x, y, mask = 255) {
  const i = Math.floor(x), j = Math.floor(y);
  const u = ramp(0, 1, x - i), v = ramp(0, 1, y - j);
  const x0 = i & mask, x1 = (i + 1) & mask;
  const y0 = (j & mask) << 8, y1 = ((j + 1) & mask) << 8;
  const a = grid[y0 | x0] * (1 - u) + grid[y0 | x1] * u;
  const b = grid[y1 | x0] * (1 - u) + grid[y1 | x1] * u;
  return a * (1 - v) + b * v;
}

function detailTexture() {
  const random = generator(23);
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      let t = 0, weight = .5, sum = 0;
      for (let k = 8; k <= 256; k *= 2) {
        t += weight * noise(x * k / size, y * k / size, k - 1);
        sum += weight;
        weight *= .61;
      }
      const grit = random();
      data[i] = 255 * t / sum;
      data[i + 1] = 255 * noise(x / 4, y / 4, 127);
      data[i + 2] = 255 * grit;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const worldVertex = /* glsl */ `
  varying vec3 p, n;
  void main() {
    p = position;
    n = normal;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

// Palette values in our custom shaders are display colours (sRGB). All are
// drawn directly to the default framebuffer, just like the instrument HUD.
const atmosphere = /* glsl */ `
  varying vec3 p;
  uniform sampler2D detail;
  const vec3 haze = vec3(.76,.86,.92);
  const vec3 sun = normalize(vec3(-.82,.78,.42));
  vec3 air(vec3 c, vec3 point) {
    float d = length(cameraPosition - point);
    float f = 1.0 - exp(-.00175 * max(0.0,d - 38.0));
    return mix(c, mix(vec3(.54,.69,.82), haze, smoothstep(110.,780.,d)), f);
  }
`;

function addSky(scene, detail) {
  const uniforms = {detail: {value: detail}};
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms,
    vertexShader: /* glsl */ `
      varying vec3 p;
      void main() {
        p = position;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * p, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${atmosphere}
      void main() {
        vec3 v = normalize(p);
        float h = max(0., v.y);
        vec3 sky = mix(vec3(.82,.91,.965), vec3(.115,.434,.77),
                       1.-exp(-3.5*h));
        float gleam = max(0., dot(sun,v));
        sky += vec3(.37,.29,.17) * pow(gleam,5.);
        // A layer of high streaks above the broken bank of cumulus.
        vec2 uv = v.xz / (.08+h);
        float high = texture2D(detail, uv*vec2(.044,.29)+.2).r;
        vec2 lowUV = uv*vec2(.16,.28);
        float clouds = texture2D(detail,lowUV).r*.78
                     + texture2D(detail,lowUV*3.5).r*.17
                     + texture2D(detail,lowUV*11.).r*.05;
        float wisp = smoothstep(.44,.74,high);
        sky = mix(sky,vec3(.96,.985,1.),wisp*.34);
        float cover = smoothstep(.48,.635,clouds) * smoothstep(.0,.23,h);
        vec3 lit = mix(vec3(.82,.872,.91),vec3(1.,.988,.95),
                       smoothstep(.5,.65,clouds+v.y*.11));
        sky = mix(sky,lit,cover);
        sky += vec3(1.,.94,.76) * (.45*pow(gleam,80.)+pow(gleam,1200.));
        gl_FragColor = vec4(sky,1.);
      }
    `
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(450,32,18), mat);
  dome.name = 'Sky';
  dome.renderOrder = -100;
  dome.frustumCulled = false;
  scene.add(dome);
}

// A ring mesh lets the entire valley share its geometry when the pilot
// changes direction. Areas closest to the camera receive the finest spacing.
function rings(segments, rows, point) {
  const positions = [], indices = [];
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j < segments; j++) {
      const a = (j + .5) * TAU / segments;
      positions.push(...point(a, i / rows));
      if (i === 0) continue;
      const u = (i - 1) * segments + j;
      const v = (i - 1) * segments + ((j + 1) % segments);
      indices.push(u, v, u + segments, v, v + segments, u + segments);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Folded ridges. A few deliberately placed summits make the starting straight
// distinctive. Smaller outcrops come from the same noise field on both sides.
function mountainPoint(angle, row, far) {
  const s = Math.sin(angle), c = -Math.cos(angle);
  const u = s * 4 + 11, v = c * 4 + 6;
  const spine = 441 + (noise(u,v)-.5)*93;
  const offset = (row - .73) * 325;
  const r = (spine + offset) * (far ? 1.68 : 1);
  const x = s * r, z = c * r;
  const cone = (a, width) => Math.max(0, 1 - Math.abs(Math.atan2(
    Math.sin(angle-a), Math.cos(angle-a))) / width);
  const peaks = far ? 0 : Math.max(cone(-.34,.35)*62,cone(.42,.4)*53,
    cone(.98,.21)*52,cone(-1.06,.28)*42,cone(2,.28)*72,cone(-2.6,.43)*63);
  let height = (far ? 107 : 67) + (noise(u*1.6,v*1.6)-.4)*65 + peaks;
  height -= Math.abs(offset)*.49 + Math.max(0,offset)*.5;
  const ax = x + .19*offset, az = z + .06*offset;
  for (let size = 85, scale = 46; size > 2; size *= .48, scale *= .57) {
    const ridge = Math.abs(2 * noise(ax/size + 7, az/size) - 1);
    height += (.52 - ridge) * scale;
  }
  return [x, (far ? 1.19 : .90) * height, z];
}

function addAlps(scene, detail) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {detail:{value:detail}}, vertexShader:worldVertex,
    fragmentShader: /* glsl */ `
      ${atmosphere}
      varying vec3 n;
      void main() {
        vec3 face = normalize(cross(dFdx(p),dFdy(p)));
        vec3 norm = normalize(mix(normalize(n),face,.34));
        vec2 uv = p.xz + vec2(.15,.63)*p.y;
        vec3 stone = texture2D(detail,uv*.025).rgb;
        float cracks = texture2D(detail,uv*vec2(.078,.033),-.55).r;
        float bands = texture2D(detail,vec2(p.x*.037+p.z*.019,p.y*.17),-.55).r;
        float mottling = (stone.r-.5)*.72+(cracks-.5)*.58+(bands-.5)*.50;
        float exposure = clamp(dot(norm,sun) + .33*mottling,0.,1.);
        vec3 rock = mix(vec3(.092,.145,.216),vec3(.57,.53,.475),exposure);
        rock += mottling*.41;
        float altitude = p.y / max(1.,.00185*length(p.xz));
        float snowLevel = ((altitude-86.)*.016 + norm.y*.99 + mottling*1.65);
        float frost = smoothstep(.66,.90,snowLevel);
        vec3 snow = mix(vec3(.64,.755,.86),vec3(1.09,1.065,1.02),
                        smoothstep(-.15,.58,dot(norm,sun)));
        snow += mottling*.14;
        vec3 mountain = mix(rock,snow,frost);
        mountain = mix(vec3(.089,.19,.215)+rock*.27,mountain,
                       smoothstep(13.,66.,altitude + mottling*40.));
        gl_FragColor = vec4(air(mountain,p),1.);
      }
    `
  });
  for (const far of [false,true]) {
    const geo = rings(far?480:832, far?24:50, (a,t)=>mountainPoint(a,t,far));
    const ridge = new THREE.Mesh(geo,mat);
    ridge.name = far ? 'Distant range' : 'Summits';
    scene.add(ridge);
  }
}

function hillHeight(x,z) {
  const d = Math.max(Math.abs(x)-67,Math.abs(z)-59,0);
  const h = Math.hypot(x,z);
  return .48 * ramp(0,52,d) * (8 + 23*noise(x*.014,z*.014) + 5*noise(x*.04,z*.04)) *
    (.44 + .56*ramp(95,175,h)) + ramp(108,180,h)*(4+10*noise(x*.01,z*.01))
    - 48*ramp(214,285,h);
}

// Compressed detail channels for directional fibres and tiny cuttings.
function grassTexture() {
  const random = generator(455);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0,0,512,512);
  for (const tone of ['#212121','#535353','#bbbbbb','#dfdfdf']) {
    ctx.strokeStyle = tone;
    ctx.lineWidth = .9;
    ctx.beginPath();
    for (let i=0; i<13000; i++) {
      const x=random()*524-6, y=random()*524-6;
      ctx.moveTo(x,y);
      ctx.lineTo(x+random()*7-3.5,y-random()*6);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function addMeadow(scene, detail, shadowMap) {
  // A regular grid avoids excessively long, thin triangles close to the
  // near plane. Four-metre cells align exactly with the edge of the arena.
  const geo = new THREE.PlaneGeometry(528,528,132,132);
  geo.rotateX(-Math.PI / 2);
  const vertices = geo.attributes.position;
  for (let i=0; i<vertices.count; i++) {
    vertices.setY(i,hillHeight(vertices.getX(i),vertices.getZ(i)));
  }
  geo.computeVertexNormals();
  const turf = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader:worldVertex,
    uniforms:{detail:{value:detail}, grass:{value:grassTexture()}, shade:{value:shadowMap}},
    fragmentShader: /* glsl */ `
      ${atmosphere}
      varying vec3 n;
      uniform sampler2D grass, shade;
      void main() {
        vec2 q = p.xz;
        vec3 coarse = texture2D(detail,q/125.).rgb;
        vec3 fine = texture2D(detail,q/19.).rgb;
        vec3 tuft = texture2D(detail,q/4.).rgb;
        float grassBlade = texture2D(grass,q*.29,-.8).r;
        float mown = smoothstep(-.35,.35,sin((q.x+.16*q.y)*.8));
        float t = .50 + (coarse.r-.5)*.93 + (fine.r-.5)*.82
                      + (tuft.r-.5)*.60 + (fine.g-.5)*.20;
        t += (mown-.5)*.105 + (grassBlade-.5)*.68 + (fine.b-.5)*.24;
        vec3 base = mix(vec3(.198,.355,.125),vec3(.772,.779,.396),t);
        float edge = max(abs(q.x)-60.,abs(q.y)-52.);
        float wood = smoothstep(.0,35.,edge);
        float dark = 1.-texture2D(shade,vec2(q.x,-q.y)/512.+.5).r;
        base = mix(base,vec3(.153,.3,.155)+.178*t,wood*.94);
        base *= .72 + .42 * clamp(dot(normalize(n),sun),0.,1.);
        base *= 1. - .57*dark;
        // A painted perimeter marks the true horizontal flight limit.
        float aa = max(.03,.5*fwidth(edge));
        float line = 1. - smoothstep(.10-aa,.10+aa,abs(edge));
        base = mix(base,vec3(.99,.94,.77),.70*line*min(1.,.12/aa));
        gl_FragColor = vec4(air(base,p),1.);
      }
    `
  });
  const meadow = new THREE.Mesh(geo,turf);
  meadow.name = 'Meadow';
  scene.add(meadow);
}

// Spruces drawn into a single cutout atlas. Each branch has a different
// extent, projected depth and lighting. No transparent sorting is required.
function pineAtlas() {
  const random = generator(618);
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  for (let j=0; j<4; j++) {
    const cx = 128 + j*256;
    ctx.fillStyle = '#423429';
    ctx.beginPath();
    ctx.moveTo(cx-5,512);
    ctx.lineTo(cx+5,512);
    ctx.lineTo(cx,6);
    ctx.fill();
    const base = 425 + random()*62;
    for (let i=0; i<183; i++) {
      const f = 1-i/183;
      const y = 6 + (base-6)*f;
      const a = i * 2.4;
      const reach = (6+103*Math.pow(f,.83))*(.62+random()*.38);
      const dx = Math.cos(a)*reach;
      const dy = reach*(.06+.34*random())+Math.sin(a)*.14*reach;
      const brightness = -.33*Math.cos(a)+.21*Math.sin(a)+.38*(1-f)+.38*random();
      const length = 7 + 13*f;
      for(let layer=0; layer<2; layer++){
        const tone = Math.max(0,brightness) + layer*.22;
        ctx.fillStyle = 'rgb(' + Math.round(15+67*tone) + ',' +
          Math.round(39+70*tone) + ',' + Math.round(34+21*tone) + ')';
        ctx.beginPath();
        ctx.moveTo(cx,y-5);
        for(let k=0; k<=18; k++) {
          const t=k/18;
          const off = Math.pow(1-t,.5)*length;
          ctx.lineTo(cx+dx*t,y+dy*t-off*(.25+.78*random()+.15*layer));
        }
        for(let k=18; k>=0; k--) {
          const t=k/18;
          ctx.lineTo(cx+dx*t,y+dy*t+Math.pow(1-t,.45)*length*(.11+random()-layer*.94));
        }
        ctx.fill();
      }
    }
  }
  return new THREE.CanvasTexture(canvas);
}

function addForest(scene) {
  const random = generator(46);
  const shade = document.createElement('canvas');
  shade.width = shade.height = 1024;
  const ctx = shade.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,1024,1024);
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 64;
  const s = stamp.getContext('2d');
  const gradient = s.createRadialGradient(32,32,0,32,32,32);
  gradient.addColorStop(0,'rgba(0,0,0,.94)');
  gradient.addColorStop(.45,'rgba(0,0,0,.77)');
  gradient.addColorStop(1,'rgba(0,0,0,0)');
  s.fillStyle = gradient;
  s.fillRect(0,0,64,64);

  const trees = [];
  for (let i=0; i<13300; i++) {
    const x = (random()-.5)*470, z = (random()-.5)*470;
    const edge = Math.max(Math.abs(x)-60,Math.abs(z)-52);
    const radius = Math.hypot(x,z);
    if (edge<7 || radius>232) continue;
    const clump = noise(x*.056,z*.056);
    if (clump < .20 || (edge<27 && clump < .50)) continue;
    const h = (5+random()*8) * (.61 + .62*clump) * (1-.42*ramp(100,218,radius));
    trees.push([x,hillHeight(x,z)-.064*h,z,h,.36+random()*.29,
      Math.floor(random()*4),.68+random()*.54]);
    ctx.save();
    ctx.translate(512+2*x,512+2*z);
    ctx.rotate(-.48);
    ctx.drawImage(stamp,-.57*h,-.58*h,2.67*h,1.16*h);
    ctx.restore();
  }
  // Draw nearer trees first to reduce redundant fragment work.
  trees.sort((a,b)=>(a[0]*a[0]+a[2]*a[2])-(b[0]*b[0]+b[2]*b[2]));
  const pos = [], uv = [], corner = [], indices = [];
  for (const [x,y,z,h,w,variant,exposure] of trees) {
    const i = pos.length/3;
    for (const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
      pos.push(x,y,z);
      uv.push((variant+u)*.25,v);
      corner.push((u-.5)*w*h,v*h,exposure);
    }
    indices.push(i,i+1,i+2,i,i+2,i+3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('corner',new THREE.Float32BufferAttribute(corner,3));
  geo.setIndex(indices);
  const mat = new THREE.ShaderMaterial({
    uniforms:{atlas:{value:pineAtlas()}},
    vertexShader: /* glsl */ `
      attribute vec3 corner;
      varying vec2 st;
      varying float brightness;
      varying vec3 p;
      void main(){
        st = uv;
        brightness = corner.z;
        vec3 toEye = cameraPosition-position;
        vec3 right = normalize(vec3(toEye.z,0.,-toEye.x));
        p = position + right*corner.x + vec3(0.,corner.y,0.);
        gl_Position = projectionMatrix * viewMatrix * vec4(p,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${atmosphere}
      varying vec2 st;
      varying float brightness;
      uniform sampler2D atlas;
      void main() {
        vec4 tree = texture2D(atlas,st);
        if(tree.a<.45) discard;
        vec3 tint = tree.rgb * brightness * (.76+st.y*.47);
        gl_FragColor = vec4(air(tint,p),1.);
      }
    `
  });
  const forest = new THREE.Mesh(geo,mat);
  forest.name = 'Spruce forest';
  scene.add(forest);
  return new THREE.CanvasTexture(shade);
}

// Short cut grass. The patch wraps on a camera-centred torus so that the
// individual stalks stay anchored to the ground for the entire flight.
function addGrass(scene) {
  const random = generator(812);
  const pos = [], shape = [];
  for (let i=0; i<14500; i++) {
    const x=random()*14,z=random()*14, h=.022+random()*.034;
    const w=.005+.009*random(), lean=(random()-.5)*.05, tone=random();
    pos.push(x,0,z, x,0,z, x,h,z);
    shape.push(-w,tone, w,tone, lean,tone);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('shape',new THREE.Float32BufferAttribute(shape,2));
  const mat = new THREE.ShaderMaterial({
    side:THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec2 shape;
      varying vec3 rgb;
      void main(){
        vec2 dx = mod(position.xz-cameraPosition.xz+7.,14.)-7.;
        vec2 q = dx + cameraPosition.xz;
        float h = 1. - smoothstep(4.,6.9,length(dx));
        h *= 1. - smoothstep(4.,8.,cameraPosition.y);
        vec2 bend = normalize(vec2(dx.y+.0001,-dx.x))*shape.x;
        vec3 p = vec3(q.x+bend.x,position.y*h-.003,q.y+bend.y);
        rgb = mix(vec3(.24,.38,.105),vec3(.81,.78,.405),shape.y);
        rgb += position.y*1.2;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 rgb;
      void main(){gl_FragColor=vec4(rgb,1.);}
    `
  });
  const grass = new THREE.Mesh(geo,mat);
  grass.frustumCulled = false;
  grass.name = 'Grass tufts';
  scene.add(grass);
}

export function addAlpine(scene) {
  const daylight = new THREE.HemisphereLight(0xe5f5ff,0xabb889,1.60);
  const sun = new THREE.DirectionalLight(0xffedd1,2.45);
  sun.position.set(-.82,.78,.42).normalize();
  scene.add(daylight,sun);
  const detail = detailTexture();
  addSky(scene,detail);
  addAlps(scene,detail);
  const shade = addForest(scene);
  addMeadow(scene,detail,shade);
  addGrass(scene);
}
