type Mat = Float32Array;

const EARTH_KM = 6371;
const DEG = Math.PI / 180;

const perspective = (fovy: number, aspect: number, near: number, far: number): Mat => {
	const f = 1 / Math.tan(fovy / 2);
	const nf = 1 / (near - far);
	return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
};

const lookAt = (eye: number[], up: number[]): Mat => {
	const len = Math.hypot(eye[0], eye[1], eye[2]);
	const z = eye.map((v) => v / len);
	let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
	const xl = Math.hypot(x[0], x[1], x[2]) || 1;
	x = x.map((v) => v / xl);
	const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
	const dot = (a: number[]) => a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2];
	return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x), -dot(y), -dot(z), 1]);
};

const multiply = (a: Mat, b: Mat): Mat => {
	const out = new Float32Array(16);
	for (let i = 0; i < 4; i++)
		for (let j = 0; j < 4; j++) out[j * 4 + i] = a[i] * b[j * 4] + a[4 + i] * b[j * 4 + 1] + a[8 + i] * b[j * 4 + 2] + a[12 + i] * b[j * 4 + 3];
	return out;
};

const invert = (m: Mat): Mat => {
	const inv = new Float32Array(16);
	inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
	inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
	inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
	inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
	inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
	inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
	inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
	inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
	inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
	inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
	inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
	inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
	inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
	inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
	inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
	inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
	const det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
	return inv.map((v) => v / (det || 1));
};

export const gmst = (ms: number) => {
	const d = (ms - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
	const g = (280.46061837 + 360.98564736629 * d) % 360;
	return (g < 0 ? g + 360 : g) * DEG;
};

const sunEcef = (ms: number): [number, number, number] => {
	const d = (ms - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
	const g = (357.529 + 0.98560028 * d) * DEG;
	const q = 280.459 + 0.98564736 * d;
	const lambda = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
	const eps = (23.439 - 0.00000036 * d) * DEG;
	const x = Math.cos(lambda);
	const y = Math.cos(eps) * Math.sin(lambda);
	const z = Math.sin(eps) * Math.sin(lambda);
	const t = gmst(ms);
	return [Math.cos(t) * x + Math.sin(t) * y, -Math.sin(t) * x + Math.cos(t) * y, z];
};

export const ecef = (lat: number, lon: number, altKm = 0): [number, number, number] => {
	const r = 1 + altKm / EARTH_KM;
	return [r * Math.cos(lat * DEG) * Math.cos(lon * DEG), r * Math.cos(lat * DEG) * Math.sin(lon * DEG), r * Math.sin(lat * DEG)];
};

const earthVs = `attribute vec2 a; varying vec2 v; void main(){ v = a; gl_Position = vec4(a, 0.0, 1.0); }`;
const earthFs = `precision highp float;
varying vec2 v;
uniform mat4 uInv; uniform vec3 uCam; uniform vec3 uSun; uniform sampler2D uTex; uniform float uHasTex;
const float PI = 3.141592653589793;
void main(){
	vec4 far = uInv * vec4(v, 1.0, 1.0);
	vec3 dir = normalize(far.xyz / far.w - uCam);
	float b = dot(uCam, dir);
	float c = dot(uCam, uCam) - 1.0;
	float disc = b * b - c;
	float h = sqrt(max(0.0, dot(uCam, uCam) - b * b));
	if (disc < 0.0 || -b - sqrt(disc) < 0.0) {
		float glow = clamp((1.06 - h) / 0.06, 0.0, 1.0);
		gl_FragColor = vec4(vec3(0.25, 0.5, 1.0) * glow * glow * 0.55, 1.0);
		return;
	}
	vec3 p = uCam + dir * (-b - sqrt(disc));
	float lat = asin(clamp(p.z, -1.0, 1.0));
	float lon = atan(p.y, p.x);
	float mlat = clamp(lat, -1.4844, 1.4844);
	vec2 uv = vec2((lon + PI) / (2.0 * PI), (1.0 - log(tan(PI / 4.0 + mlat / 2.0)) / PI) / 2.0);
	vec3 base = mix(vec3(0.07, 0.13, 0.2), texture2D(uTex, uv).rgb, uHasTex);
	if (abs(lat) > 1.4844) base = mix(base, vec3(0.85, 0.9, 0.95), uHasTex);
	float light = dot(p, uSun);
	float lit = 0.3 + 0.85 * smoothstep(-0.15, 0.3, light);
	float rim = pow(1.0 - max(0.0, dot(p, -dir)), 3.0);
	gl_FragColor = vec4(base * lit + vec3(0.2, 0.4, 0.9) * rim * 0.45, 1.0);
}`;

const pointVs = `attribute vec3 aPos; attribute vec3 aVel; attribute vec4 aColor;
uniform mat4 uVP; uniform vec3 uCam; uniform float uDt; uniform float uGmst; uniform float uScale; uniform float uPx;
varying vec3 vColor;
void main(){
	vec3 e = (aPos + aVel * uDt) * uScale;
	float c = cos(uGmst); float s = sin(uGmst);
	vec3 p = vec3(c * e.x + s * e.y, -s * e.x + c * e.y, e.z);
	vec3 d = p - uCam; float L = length(d); d = d / L;
	float b = dot(uCam, d); float disc = b * b - (dot(uCam, uCam) - 1.0);
	float hidden = 0.0;
	if (disc > 0.0) { float t = -b - sqrt(disc); if (t > 0.0 && t < L) hidden = 1.0; }
	if (dot(p, p) < 0.9) hidden = 1.0;
	gl_Position = uVP * vec4(p, 1.0);
	gl_PointSize = (hidden > 0.5 || aColor.a <= 0.0) ? 0.0 : aColor.a * uPx;
	vColor = aColor.rgb;
}`;
const pointFs = `precision mediump float; varying vec3 vColor;
void main(){
	vec2 q = gl_PointCoord * 2.0 - 1.0;
	float r = dot(q, q);
	if (r > 1.0) discard;
	float shade = 0.55 + 0.45 * (1.0 - length(q - vec2(-0.35, -0.35)) * 0.8);
	gl_FragColor = vec4(vColor * shade, 1.0);
}`;

const lineVs = `attribute vec3 aPos; uniform mat4 uVP; uniform vec3 uCam; uniform float uGmst; varying float vVis;
void main(){
	float c = cos(uGmst); float s = sin(uGmst);
	vec3 p = vec3(c * aPos.x + s * aPos.y, -s * aPos.x + c * aPos.y, aPos.z);
	vec3 d = p - uCam; float L = length(d); d = d / L;
	float b = dot(uCam, d); float disc = b * b - (dot(uCam, uCam) - 1.0);
	vVis = 1.0;
	if (disc > 0.0) { float t = -b - sqrt(disc); if (t > 0.0 && t < L - 0.002) vVis = 0.0; }
	gl_Position = uVP * vec4(p, 1.0);
}`;
const lineFs = `precision mediump float; uniform vec4 uColor; varying float vVis;
void main(){ if (vVis < 0.99) discard; gl_FragColor = uColor; }`;

type Line = { buffer: WebGLBuffer; count: number; color: [number, number, number, number]; inertial: boolean; loop: boolean };

const compile = (gl: WebGLRenderingContext, vs: string, fs: string) => {
	const program = gl.createProgram() as WebGLProgram;
	for (const [type, src] of [
		[gl.VERTEX_SHADER, vs],
		[gl.FRAGMENT_SHADER, fs],
	] as const) {
		const shader = gl.createShader(type) as WebGLShader;
		gl.shaderSource(shader, src);
		gl.compileShader(shader);
		if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
		gl.attachShader(program, shader);
	}
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link");
	return program;
};

export type CameraState = { lat: number; lon: number; dist: number };

export const createGlobe = (canvas: HTMLCanvasElement) => {
	const gl = canvas.getContext("webgl", { antialias: true, alpha: false, preserveDrawingBuffer: false }) as WebGLRenderingContext;
	const earth = compile(gl, earthVs, earthFs);
	const points = compile(gl, pointVs, pointFs);
	const lines = compile(gl, lineVs, lineFs);
	const quad = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, quad);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const texture = gl.createTexture();
	let hasTex = 0;
	const sat = { pos: gl.createBuffer(), vel: gl.createBuffer(), color: gl.createBuffer(), count: 0, t0: 0, cpuPos: new Float32Array(0), cpuVel: new Float32Array(0), cpuColor: new Float32Array(0) };
	const surface = { pos: gl.createBuffer(), vel: gl.createBuffer(), color: gl.createBuffer(), count: 0, cpuPos: new Float32Array(0), cpuColor: new Float32Array(0) };
	const lineSet = new Map<string, Line>();
	const camera: CameraState = { lat: 20, lon: -30, dist: 3.6 };
	let vp: Mat = new Float32Array(16);
	let cam: [number, number, number] = [0, 0, 0];

	const loadTexture = (tiles: (z: number, x: number, y: number) => string, z = 3) => {
		const n = 2 ** z;
		const size = 256 * n;
		const mosaic = document.createElement("canvas");
		mosaic.width = size;
		mosaic.height = size;
		const ctx = mosaic.getContext("2d") as CanvasRenderingContext2D;
		let pending = n * n;
		const upload = () => {
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, mosaic);
			gl.generateMipmap(gl.TEXTURE_2D);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			hasTex = 1;
		};
		for (let x = 0; x < n; x++)
			for (let y = 0; y < n; y++) {
				const img = new Image();
				img.crossOrigin = "anonymous";
				img.onload = () => {
					ctx.drawImage(img, x * 256, y * 256);
					pending--;
					if (pending === 0) upload();
				};
				img.onerror = () => {
					pending--;
					if (pending === 0) upload();
				};
				img.src = tiles(z, x, y);
			}
	};

	const resize = () => {
		const dpr = Math.min(2, devicePixelRatio || 1);
		const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
		const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
	};

	const updateCamera = () => {
		resize();
		const lat = camera.lat * DEG;
		const lon = camera.lon * DEG;
		cam = [camera.dist * Math.cos(lat) * Math.cos(lon), camera.dist * Math.cos(lat) * Math.sin(lon), camera.dist * Math.sin(lat)];
		const view = lookAt(cam, [0, 0, 1]);
		const proj = perspective(45 * DEG, canvas.width / canvas.height, 0.01, 200);
		vp = multiply(proj, view);
	};

	const setSatellites = (count: number) => {
		sat.count = count;
		sat.cpuPos = new Float32Array(count * 3);
		sat.cpuVel = new Float32Array(count * 3);
		sat.cpuColor = new Float32Array(count * 4);
		gl.bindBuffer(gl.ARRAY_BUFFER, sat.pos);
		gl.bufferData(gl.ARRAY_BUFFER, sat.cpuPos, gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, sat.vel);
		gl.bufferData(gl.ARRAY_BUFFER, sat.cpuVel, gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, sat.color);
		gl.bufferData(gl.ARRAY_BUFFER, sat.cpuColor, gl.DYNAMIC_DRAW);
	};

	const setState = (pos: Float32Array, vel: Float32Array, t0: number) => {
		if (pos.length !== sat.count * 3) return;
		sat.cpuPos = pos;
		sat.cpuVel = vel;
		sat.t0 = t0;
		gl.bindBuffer(gl.ARRAY_BUFFER, sat.pos);
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
		gl.bindBuffer(gl.ARRAY_BUFFER, sat.vel);
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, vel);
	};

	const setColors = (colors: Float32Array) => {
		if (colors.length !== sat.count * 4) return;
		sat.cpuColor = colors;
		gl.bindBuffer(gl.ARRAY_BUFFER, sat.color);
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, colors);
	};

	const setSurface = (pos: Float32Array, colors: Float32Array) => {
		surface.count = pos.length / 3;
		surface.cpuPos = pos;
		surface.cpuColor = colors;
		gl.bindBuffer(gl.ARRAY_BUFFER, surface.pos);
		gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, surface.vel);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos.length), gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, surface.color);
		gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW);
	};

	const setLine = (id: string, data: Float32Array | undefined, color: [number, number, number, number] = [1, 1, 1, 1], inertial = false, loop = false) => {
		const old = lineSet.get(id);
		if (!data?.length) {
			if (old) gl.deleteBuffer(old.buffer);
			lineSet.delete(id);
			return;
		}
		const buffer = old?.buffer ?? (gl.createBuffer() as WebGLBuffer);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
		lineSet.set(id, { buffer, count: data.length / 3, color, inertial, loop });
	};

	const bindAttr = (program: WebGLProgram, name: string, buffer: WebGLBuffer | null, size: number) => {
		const at = gl.getAttribLocation(program, name);
		if (at < 0) return;
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.enableVertexAttribArray(at);
		gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
	};

	const drawPoints = (buffers: { pos: WebGLBuffer | null; vel: WebGLBuffer | null; color: WebGLBuffer | null }, count: number, dt: number, g: number, scale: number, px: number) => {
		gl.useProgram(points);
		if (!count) return;
		bindAttr(points, "aPos", buffers.pos, 3);
		bindAttr(points, "aVel", buffers.vel, 3);
		bindAttr(points, "aColor", buffers.color, 4);
		gl.uniformMatrix4fv(gl.getUniformLocation(points, "uVP"), false, vp);
		gl.uniform3fv(gl.getUniformLocation(points, "uCam"), cam);
		gl.uniform1f(gl.getUniformLocation(points, "uDt"), dt);
		gl.uniform1f(gl.getUniformLocation(points, "uGmst"), g);
		gl.uniform1f(gl.getUniformLocation(points, "uScale"), scale);
		gl.uniform1f(gl.getUniformLocation(points, "uPx"), px);
		gl.drawArrays(gl.POINTS, 0, count);
	};

	const render = (time: number, pointPx = 1) => {
		updateCamera();
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.clearColor(0, 0, 0, 1);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.disable(gl.DEPTH_TEST);
		gl.useProgram(earth);
		bindAttr(earth, "a", quad, 2);
		gl.uniformMatrix4fv(gl.getUniformLocation(earth, "uInv"), false, invert(vp));
		gl.uniform3fv(gl.getUniformLocation(earth, "uCam"), cam);
		gl.uniform3fv(gl.getUniformLocation(earth, "uSun"), sunEcef(time));
		gl.uniform1f(gl.getUniformLocation(earth, "uHasTex"), hasTex);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.uniform1i(gl.getUniformLocation(earth, "uTex"), 0);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		gl.disableVertexAttribArray(gl.getAttribLocation(earth, "a"));
		const g = gmst(time);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
		gl.useProgram(lines);
		for (const line of lineSet.values()) {
			bindAttr(lines, "aPos", line.buffer, 3);
			gl.uniformMatrix4fv(gl.getUniformLocation(lines, "uVP"), false, vp);
			gl.uniform3fv(gl.getUniformLocation(lines, "uCam"), cam);
			gl.uniform1f(gl.getUniformLocation(lines, "uGmst"), line.inertial ? g : 0);
			gl.uniform4fv(gl.getUniformLocation(lines, "uColor"), line.color);
			gl.drawArrays(line.loop ? gl.LINE_LOOP : gl.LINE_STRIP, 0, line.count);
		}
		const dpr = canvas.width / Math.max(1, canvas.clientWidth);
		drawPoints(surface, surface.count, 0, 0, 1, dpr * pointPx);
		drawPoints(sat, sat.count, (time - sat.t0) / 1000, g, 1 / EARTH_KM, dpr * pointPx);
		gl.disable(gl.BLEND);
	};

	const screenOf = (p: [number, number, number]): [number, number, number] => {
		const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
		const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
		const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
		return [((x / w + 1) / 2) * canvas.clientWidth, ((1 - y / w) / 2) * canvas.clientHeight, w];
	};

	const occluded = (p: [number, number, number]) => {
		const d = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
		const L = Math.hypot(d[0], d[1], d[2]);
		const u = d.map((v) => v / L);
		const b = cam[0] * u[0] + cam[1] * u[1] + cam[2] * u[2];
		const disc = b * b - (cam[0] ** 2 + cam[1] ** 2 + cam[2] ** 2 - 1);
		if (disc <= 0) return false;
		const t = -b - Math.sqrt(disc);
		return t > 0 && t < L;
	};

	const satEcef = (i: number, time: number): [number, number, number] => {
		const dt = (time - sat.t0) / 1000;
		const g = gmst(time);
		const ex = (sat.cpuPos[i * 3] + sat.cpuVel[i * 3] * dt) / EARTH_KM;
		const ey = (sat.cpuPos[i * 3 + 1] + sat.cpuVel[i * 3 + 1] * dt) / EARTH_KM;
		const ez = (sat.cpuPos[i * 3 + 2] + sat.cpuVel[i * 3 + 2] * dt) / EARTH_KM;
		return [Math.cos(g) * ex + Math.sin(g) * ey, -Math.sin(g) * ex + Math.cos(g) * ey, ez];
	};

	const pick = (x: number, y: number, time: number, radius = 8) => {
		updateCamera();
		let best = -1;
		let bestD = radius * radius;
		let surfaceHit = false;
		for (let i = 0; i < sat.count; i++) {
			if (sat.cpuColor[i * 4 + 3] <= 0) continue;
			const p = satEcef(i, time);
			if (p[0] ** 2 + p[1] ** 2 + p[2] ** 2 < 0.9 || occluded(p)) continue;
			const [sx, sy, w] = screenOf(p);
			if (w <= 0) continue;
			const d = (sx - x) ** 2 + (sy - y) ** 2;
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		}
		for (let i = 0; i < surface.count; i++) {
			if (surface.cpuColor[i * 4 + 3] <= 0) continue;
			const p: [number, number, number] = [surface.cpuPos[i * 3], surface.cpuPos[i * 3 + 1], surface.cpuPos[i * 3 + 2]];
			if (occluded(p)) continue;
			const [sx, sy, w] = screenOf(p);
			if (w <= 0) continue;
			const d = (sx - x) ** 2 + (sy - y) ** 2;
			if (d < bestD) {
				bestD = d;
				best = i;
				surfaceHit = true;
			}
		}
		return best < 0 ? undefined : { index: best, surface: surfaceHit };
	};

	const ground = (x: number, y: number): [number, number] | undefined => {
		updateCamera();
		const inv = invert(vp);
		const nx = (x / canvas.clientWidth) * 2 - 1;
		const ny = 1 - (y / canvas.clientHeight) * 2;
		const fx = inv[0] * nx + inv[4] * ny + inv[8] + inv[12];
		const fy = inv[1] * nx + inv[5] * ny + inv[9] + inv[13];
		const fz = inv[2] * nx + inv[6] * ny + inv[10] + inv[14];
		const fw = inv[3] * nx + inv[7] * ny + inv[11] + inv[15];
		const d = [fx / fw - cam[0], fy / fw - cam[1], fz / fw - cam[2]];
		const len = Math.hypot(d[0], d[1], d[2]);
		const u = d.map((v) => v / len);
		const b = cam[0] * u[0] + cam[1] * u[1] + cam[2] * u[2];
		const disc = b * b - (cam[0] ** 2 + cam[1] ** 2 + cam[2] ** 2 - 1);
		if (disc < 0) return undefined;
		const t = -b - Math.sqrt(disc);
		const p = [cam[0] + u[0] * t, cam[1] + u[1] * t, cam[2] + u[2] * t];
		return [Math.asin(Math.max(-1, Math.min(1, p[2]))) / DEG, Math.atan2(p[1], p[0]) / DEG];
	};

	const satAltitude = (i: number, time: number) => {
		const p = satEcef(i, time);
		return Math.hypot(p[0], p[1], p[2]) * EARTH_KM - EARTH_KM;
	};

	const satLatLon = (i: number, time: number): [number, number] => {
		const p = satEcef(i, time);
		const r = Math.hypot(p[0], p[1], p[2]) || 1;
		return [Math.asin(p[2] / r) / DEG, Math.atan2(p[1], p[0]) / DEG];
	};

	const dispose = () => {
		for (const line of lineSet.values()) gl.deleteBuffer(line.buffer);
		gl.getExtension("WEBGL_lose_context")?.loseContext();
	};

	return { camera, loadTexture, setSatellites, setState, setColors, setSurface, setLine, render, pick, ground, satAltitude, satLatLon, dispose };
};

export type Globe = ReturnType<typeof createGlobe>;
