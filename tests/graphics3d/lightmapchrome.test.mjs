//==============================================================================
// 라이트맵 받기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/lightmapchrome.test.mjs)
// - 판은 64 x 64 RGBA16F, HDR 출력이고 +z 를 보는 한 변 2 의 네모를 직교로 화면에 꽉 채운다. 흰 비금속 Lit 네모는 고른 빛 아래에서 받은 빛 그대로의 밝기라(반사와 확산의 합이 1), 화소가 곧 읽은 라이트맵이다.
// - 1. 색: 텍셀 넷 x 넷의 HDR 라이트맵을 쌍선형으로 읽은 값과 같다. lightmapScaleOffset 으로 고른 사분면만 읽는다. 툰(두 빛 꼴 모두)도 같고, 쌍삼차는 삼차 B 스플라인의 값이다.
// - 2. 방향: 노멀 맵을 기울인 만큼 (1 + 2 n'.m) / (1 + 2 n.m) 배다. 노멀 맵이 없거나 방향을 끄면 1 배다.
// - 3. 굽기 꼴: baked 인 해와 채움 빛과 점광은 라이트맵을 받는 그리기에서 빠지고 mixed 와 realtime 은 더한다. 라이트맵을 받지 않는 그리기는 모두 받는다. 굽는 도구가 낸 라이트 프로브를 받는 그리기도 baked 를 뺀다.
// - 4. 받지 않는 그리기: 고르지 않은 툰, IndirectSource 가 hemisphere 인 재질, 목록에 없는 자리, 인스턴스 그리기는 라이트맵을 걸지 않은 화면과 바이트까지 같다. 자동 인스턴싱은 라이트맵 자리가 다른 물체를 묶지 않는다.
// - 5. 샘플러 한도: 텍스처를 가득 준 재질은 환경 반사, 방향 라이트맵, 반사 프로브 차례로 덜고 라이트맵의 색은 남긴다.
// - 6. 스킨 모형: TEXCOORD_1 로 읽는다. 카메라 상대 렌더링에서도 같다.
// - 러스트 판(vanilla-engine) tests/lightmap.rs 가 같은 장면과 같은 기준이다. 구운 파일을 읽어 그리는 시험은 lightmapbakechrome.test.mjs 다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>lightmap</title><body><canvas id=\"canvas\" width=\"64\" height=\"64\"></canvas></body>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let result = null;
const pageErrorList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
			pageErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const vanilla = await import("/import.js");
		const { ToonRenderer, LitMaterial, MeshBuilder, DrawQueue3D, EnvironmentMap, HdrImage, IndirectSource, LightBakeMode, LightProbeGroup, Lightmap, ReflectionProbeGroup, ShadowAtlas, ShadowMap, SphericalHarmonics, SkinnedModel, SkinnedModelRenderer, Matrix4, Vector3 } = vanilla;
		const SIZE = 64;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false });
		gl.getExtension("EXT_color_buffer_float");
		const colorTexture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, colorTexture);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, SIZE, SIZE);
		const depthRenderbuffer = gl.createRenderbuffer();
		gl.bindRenderbuffer(gl.RENDERBUFFER, depthRenderbuffer);
		gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, SIZE, SIZE);
		const framebuffer = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTexture, 0);
		gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRenderbuffer);
		const renderer = new ToonRenderer(gl);
		renderer.setHdrOutput(true);
		const setAmbient = () => renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		setAmbient();
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		const lightResponse = renderer.getLightSet().getLightResponse();
		const positions = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
		const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
		const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
		const indices = [0, 1, 2, 0, 2, 3];
		const builder = new MeshBuilder();
		builder.addTriangles(new Float32Array(positions), new Float32Array(normals), indices, Matrix4.createIdentity(), [1, 1, 1], 0, false, null, null, uvs, uvs);
		const quadMesh = renderer.createMesh(builder.readArrays());
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createOrthographic(-1, 1, -1, 1, 0.1, 20);
		const bindTarget = () => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.viewport(0, 0, SIZE, SIZE);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		};
		const readTarget = () => {
			const pixels = new Float32Array(SIZE * SIZE * 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.FLOAT, pixels);
			return pixels;
		};
		const drawQuad = (options = {}) => {
			bindTarget();
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(quadMesh, Matrix4.createIdentity(), options);
			renderer.endFrame();
			return readTarget();
		};
		const readPixel = (pixels, column, row) => Array.from(pixels.slice((row * SIZE + column) * 4, (row * SIZE + column) * 4 + 3));
		const pointList = [];
		for (let row = 3; row < SIZE; row += 9) {
			for (let column = 3; column < SIZE; column += 9) {
				pointList.push([column, row]);
			}
		}
		const readSamples = (pixels) => pointList.map(([column, row]) => ({ u: (column + 0.5) / SIZE, v: (row + 0.5) / SIZE, color: readPixel(pixels, column, row) }));
		const isSamePixels = (first, second) => first.every((value, index) => Object.is(value, second[index]));
		const output = {};
		const whiteMaterial = new LitMaterial({ metallicFactor: 0, roughnessFactor: 1 });

		// 1. 색.
		const lightmapData = new Float32Array(4 * 4 * 4);
		for (let texel = 0; texel < 16; ++texel) {
			lightmapData.set([0.25 + texel * 0.25, 4 - texel * 0.125, 0.5 + (texel % 4) * 0.5, 1], texel * 4);
		}
		const lightmap = Lightmap.createFromPixels(gl, 4, 4, lightmapData);
		const flatDirection = new Uint8Array([128 + 32, 128, 128 + 64, 255]); // 벡터 (32, 0, 64) / 127.
		const directionalLightmap = Lightmap.createFromPixels(gl, 1, 1, new Float32Array([1, 2, 0.5, 1]), flatDirection);
		const halfLightmap = Lightmap.createFromPixels(gl, 1, 1, new Float32Array([0.25, 0.25, 0.25, 1]));
		lightEnvironment.setLightmaps([lightmap, directionalLightmap, halfLightmap]);
		output.lightmapData = Array.from(lightmapData);
		output.lit = readSamples(drawQuad({ material: whiteMaterial, lightmapIndex: 0 }));
		output.litQuadrant = readSamples(drawQuad({ material: whiteMaterial, lightmapIndex: 0, lightmapScaleOffset: [0.5, 0.25, 0.375, 0.5] }));
		lightEnvironment.setLightmapBicubic(true);
		output.litBicubic = readSamples(drawQuad({ material: whiteMaterial, lightmapIndex: 0 }));
		lightEnvironment.setLightmapBicubic(false);
		lightResponse.setLightmapDiffuse(true);
		output.toon = readSamples(drawQuad({ lightmapIndex: 0 }));
		renderer.setLightModel({ isEnergyNormalized: true });
		output.toonEnergyNormalized = readSamples(drawQuad({ lightmapIndex: 0 }));
		output.litEnergyNormalized = readSamples(drawQuad({ material: whiteMaterial, lightmapIndex: 0 }));
		renderer.setLightModel({ isEnergyNormalized: false });
		renderer.setCameraRelativeRendering(true);
		output.litCameraRelative = readSamples(drawQuad({ material: whiteMaterial, lightmapIndex: 0 }));
		renderer.setCameraRelativeRendering(false);

		// 2. 방향.
		const tiltTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([204, 128, 230, 255]) }, { isMipmapped: false, isColorData: false }); // 접선 노멀 (0.6, 0, 0.8).
		const tiltMaterial = new LitMaterial({ metallicFactor: 0, roughnessFactor: 1, normalTexture: tiltTexture });
		output.directionFlat = readPixel(drawQuad({ material: whiteMaterial, lightmapIndex: 1 }), 32, 32);
		output.directionTilted = readPixel(drawQuad({ material: tiltMaterial, lightmapIndex: 1 }), 32, 32);
		output.directionToonTilted = readPixel(drawQuad({ normalTexture: tiltTexture, lightmapIndex: 1 }), 32, 32);
		lightEnvironment.setLightmapDirectional(false);
		output.directionOff = readPixel(drawQuad({ material: tiltMaterial, lightmapIndex: 1 }), 32, 32);
		lightEnvironment.setLightmapDirectional(true);

		// 3. 굽기 꼴.
		output.bakeModeList = [];
		const bakedProbes = LightProbeGroup.createFromJsonText(JSON.stringify({ kind: "lightProbeGroup", version: 1, minimum: [0, 0, 0], spacing: [1, 1, 1], counts: [1, 1, 1], coefficients: Array.from(SphericalHarmonics.createFromFunction(() => [0.25, 0.25, 0.25]).getCoefficients()), blocked: [], hasBakedLights: true }));
		const capturedProbes = new LightProbeGroup({ minimum: [0, 0, 0], maximum: [0, 0, 0], spacing: 1 });
		capturedProbes.setProbeHarmonics(0, SphericalHarmonics.createFromFunction(() => [0.25, 0.25, 0.25]));
		for (const mode of [LightBakeMode.realtime, LightBakeMode.mixed, LightBakeMode.baked]) {
			for (const lightName of ["sun", "fill", "point"]) {
				renderer.setLight([0, 0, -1], lightName === "sun" ? [0.5, 0.5, 0.5] : [0, 0, 0], [0, 0, 0], [0, 0, 0]);
				renderer.setFillLight([0, 0, -1], lightName === "fill" ? [0.5, 0.5, 0.5] : [0, 0, 0]);
				renderer.setPointLights(lightName === "point" ? [{ position: [0, 0, 2], color: [1, 1, 1], intensity: 1, decay: 0, bakeMode: mode }, { position: [0, 0, 3], color: [0.125, 0, 0], decay: 0 }] : []);
				lightEnvironment.setSunBakeMode(lightName === "sun" ? mode : LightBakeMode.realtime);
				lightEnvironment.setFillBakeMode(lightName === "fill" ? mode : LightBakeMode.realtime);
				const entry = { mode, lightName };
				entry.lit = readPixel(drawQuad({ material: whiteMaterial, lightmapIndex: 2 }), 32, 32);
				entry.litPlain = readPixel(drawQuad({ material: whiteMaterial }), 32, 32);
				entry.litAgain = readPixel(drawQuad({ material: whiteMaterial, lightmapIndex: 2 }), 32, 32);
				entry.toon = readPixel(drawQuad({ lightmapIndex: 2 }), 32, 32);
				entry.toonPlain = readPixel(drawQuad({}), 32, 32);
				lightEnvironment.setLightProbes(bakedProbes);
				entry.litBakedProbe = readPixel(drawQuad({ material: whiteMaterial }), 32, 32);
				lightEnvironment.setLightProbes(capturedProbes);
				entry.litCapturedProbe = readPixel(drawQuad({ material: whiteMaterial }), 32, 32);
				lightEnvironment.setLightProbes(null);
				output.bakeModeList.push(entry);
			}
		}
		output.isLoadedBaked = LightProbeGroup.createFromJsonText(bakedProbes.toJsonText()).hasBakedLights() && !capturedProbes.toJsonText().includes("hasBakedLights");
		renderer.setFillLight([0, 0, -1], [0, 0, 0]);
		renderer.setPointLights([]);
		lightEnvironment.setSunBakeMode(LightBakeMode.realtime);
		lightEnvironment.setFillBakeMode(LightBakeMode.realtime);

		// 4. 받지 않는 그리기.
		renderer.setLight([-0.3, -0.5, -1], [1.2, 1.1, 0.9], [0.3, 0.35, 0.4], [0.1, 0.1, 0.1]);
		lightResponse.setLightmapDiffuse(false);
		const hemisphereMaterial = new LitMaterial({ baseColorFactor: [0.9, 0.5, 0.2], metallicFactor: 0.5, roughnessFactor: 0.4 });
		hemisphereMaterial.setReceivesIndirect(IndirectSource.hemisphere);
		const plainMaterial = new LitMaterial({ baseColorFactor: [0.9, 0.5, 0.2], metallicFactor: 0.5, roughnessFactor: 0.4 });
		lightEnvironment.setLightmaps([]);
		const plainToon = drawQuad({ tintColor: [1, 0.8, 0.6, 1] });
		const plainLit = drawQuad({ material: plainMaterial });
		lightEnvironment.setLightmaps([lightmap, directionalLightmap, halfLightmap]);
		const drawInstanced = () => {
			bindTarget();
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMeshInstanced(quadMesh, [{ modelMatrix: Matrix4.createIdentity(), tintColor: [1, 1, 1, 1] }], { material: plainMaterial, lightmapIndex: 0 });
			renderer.endFrame();
			return readTarget();
		};
		output.unused = {
			toonUnselected: isSamePixels(plainToon, drawQuad({ tintColor: [1, 0.8, 0.6, 1], lightmapIndex: 0 })),
			toonNoIndex: isSamePixels(plainToon, drawQuad({ tintColor: [1, 0.8, 0.6, 1] })),
			litNoIndex: isSamePixels(plainLit, drawQuad({ material: plainMaterial })),
			litHemisphere: isSamePixels(plainLit, drawQuad({ material: hemisphereMaterial, lightmapIndex: 0 })),
			litMissing: isSamePixels(plainLit, drawQuad({ material: plainMaterial, lightmapIndex: 7 })),
			litInstanced: isSamePixels(plainLit, drawInstanced()),
			litChanged: !isSamePixels(plainLit, drawQuad({ material: plainMaterial, lightmapIndex: 0 })),
		};
		// 자동 인스턴싱: 자리가 다른 두 물체가 제 자리의 빛을 받는다.
		setAmbient();
		const queue = new DrawQueue3D();
		const createHalfMatrix = (x) => {
			const matrix = Matrix4.createTranslation(x, 0, 0);
			matrix.scale(0.5, 1, 1);
			return matrix;
		};
		queue.addMesh(quadMesh, createHalfMatrix(-0.5), { material: whiteMaterial, lightmapIndex: 0, lightmapScaleOffset: [0, 0, 0.125, 0.125] });
		queue.addMesh(quadMesh, createHalfMatrix(0.5), { material: whiteMaterial, lightmapIndex: 0, lightmapScaleOffset: [0, 0, 0.875, 0.875] });
		bindTarget();
		queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		const batchPixels = readTarget();
		output.batch = [readPixel(batchPixels, 16, 32), readPixel(batchPixels, 48, 32)];
		// 라이트맵이 없는 것과 있는 것이 이어져도 저마다의 빛을 받는다. (담는 차례를 바꿔도 같다)
		lightResponse.setLightmapDiffuse(true);
		output.mixedBatchList = [];
		for (const material of [whiteMaterial, null]) {
			for (const isBakedFirst of [false, true]) {
				const bakedOptions = { lightmapIndex: 0, lightmapScaleOffset: [0, 0, 0.875, 0.875], ...(material !== null ? { material: material } : {}) };
				const plainOptions = material !== null ? { material: material } : {};
				queue.clear();
				const addList = [() => queue.addMesh(quadMesh, createHalfMatrix(-0.5), plainOptions), () => queue.addMesh(quadMesh, createHalfMatrix(0.5), bakedOptions)];
				(isBakedFirst ? addList.reverse() : addList).forEach((add) => add());
				bindTarget();
				queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
				const mixedPixels = readTarget();
				output.mixedBatchList.push([readPixel(mixedPixels, 16, 32), readPixel(mixedPixels, 48, 32)]);
			}
		}
		lightResponse.setLightmapDiffuse(false);

		// 5. 샘플러 한도.
		const whiteTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }, { isMipmapped: false, isColorData: false });
		const flatTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([128, 128, 255, 255]) }, { isMipmapped: false, isColorData: false });
		const environmentMap = EnvironmentMap.createFromHdrImage(gl, new HdrImage(32, 16, new Float32Array(32 * 16 * 4).fill(1)), { resolution: 16 });
		const reflectionProbes = new ReflectionProbeGroup(gl, { resolution: 16 });
		reflectionProbes.setProbeFaces(reflectionProbes.addProbe({ position: [0, 0, 0], minimum: [-3, -3, -3], maximum: [3, 3, 3], blendDistance: 0, isBoxProjected: false }), [0, 1, 2, 3, 4, 5].map(() => new Float32Array([1, 1, 1, 1])), 1);
		lightEnvironment.setEnvironmentMap(environmentMap);
		lightEnvironment.setReflectionProbes(reflectionProbes);
		const shadowMap = new ShadowMap(gl, 64);
		const shadowAtlas = new ShadowAtlas(gl, 64, 32);
		lightEnvironment.setShadowMap(shadowMap, 1);
		lightEnvironment.setShadowAtlas(shadowAtlas, 1);
		renderer.setPointLights([{ position: [0, 0, 2], color: [0.01, 0.01, 0.01], decay: 0 }]);
		const readLinkedSamplers = (extraCount) => {
			const uniformChunk = extraCount > 0 ? `uniform sampler2D extraTextures[${extraCount}];\n` : "";
			const surfaceChunk = extraCount > 0 ? `void applySurface(inout Surface surface) { ${Array.from({ length: extraCount }, (value, index) => `surface.baseColor *= texture(extraTextures[${index}], surface.uv).rgb;`).join(" ")} }\n` : "";
			const material = new LitMaterial({ name: `limit${extraCount}`, metallicFactor: 0, roughnessFactor: 1, baseColorTexture: whiteTexture, normalTexture: flatTexture, metallicRoughnessTexture: whiteTexture, occlusionTexture: whiteTexture, emissiveTexture: whiteTexture, uniformChunk, surfaceChunk });
			let program = null;
			const extraTextures = Object.fromEntries(Array.from({ length: extraCount }, (value, index) => [`extraTextures[${index}]`, whiteTexture]));
			const pixels = drawQuad({ material, lightmapIndex: 1, textures: extraTextures, onBeforeDraw: () => {
				program = gl.getParameter(gl.CURRENT_PROGRAM);
			} });
			const nameList = [];
			for (let index = 0; program !== null && index < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); ++index) {
				const info = gl.getActiveUniform(program, index);
				if ([gl.SAMPLER_2D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_ARRAY, gl.SAMPLER_2D_SHADOW].includes(info.type)) {
					nameList.push(info.name);
				}
			}
			return { extraCount, nameList: nameList.filter((name) => name.startsWith("lightmap") || name.startsWith("reflectionProbe") || name.startsWith("environmentReflection")).sort(), center: readPixel(pixels, 32, 32) };
		};
		output.limitList = [5, 6, 7, 8].map((extraCount) => readLinkedSamplers(extraCount));
		output.glError = gl.getError();
		lightEnvironment.setShadowMap(null);
		lightEnvironment.setShadowAtlas(null);
		renderer.setPointLights([]);
		lightEnvironment.setReflectionProbes(null);
		lightEnvironment.setEnvironmentMap(null);

		// 6. 스킨 모형. (TEXCOORD_0 은 모두 0, TEXCOORD_1 이 네모의 UV)
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const binary = new ArrayBuffer(12 * 4 * 2 + 8 * 4 * 2 + 12);
		new Float32Array(binary, 0, 12).set(positions);
		new Float32Array(binary, 48, 12).set(normals);
		new Float32Array(binary, 128, 8).set(uvs);
		new Uint16Array(binary, 160, 6).set(indices);
		const gltf = {
			asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
			meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TEXCOORD_1: 3 }, indices: 4 }] }],
			accessors: [
				{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] },
				{ bufferView: 1, componentType: 5126, count: 4, type: "VEC3" },
				{ bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
				{ bufferView: 3, componentType: 5126, count: 4, type: "VEC2" },
				{ bufferView: 4, componentType: 5123, count: 6, type: "SCALAR" },
			],
			bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 48 }, { buffer: 0, byteOffset: 96, byteLength: 32 }, { buffer: 0, byteOffset: 128, byteLength: 32 }, { buffer: 0, byteOffset: 160, byteLength: 12 }],
			buffers: [{ byteLength: 172 }],
		};
		const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf).padEnd(Math.ceil(JSON.stringify(gltf).length / 4) * 4, " "));
		const glb = new Uint8Array(12 + 8 + jsonBytes.length + 8 + binary.byteLength);
		const glbView = new DataView(glb.buffer);
		glbView.setUint32(0, 0x46546C67, true);
		glbView.setUint32(4, 2, true);
		glbView.setUint32(8, glb.length, true);
		glbView.setUint32(12, jsonBytes.length, true);
		glbView.setUint32(16, 0x4E4F534A, true);
		glb.set(jsonBytes, 20);
		glbView.setUint32(20 + jsonBytes.length, binary.byteLength, true);
		glbView.setUint32(24 + jsonBytes.length, 0x004E4942, true);
		glb.set(new Uint8Array(binary), 28 + jsonBytes.length);
		const quadModel = await SkinnedModel.loadFromUrl(gl, URL.createObjectURL(new Blob([glb])), skinnedRenderer);
		quadModel.update(0);
		quadModel.setMaterial(0, new LitMaterial({ metallicFactor: 0, roughnessFactor: 1 }));
		skinnedRenderer.setFogRange(3000, 8000);
		const skinnedEnvironment = skinnedRenderer.getLightEnvironment();
		skinnedEnvironment.setLight([0, 0, -1], [0.5, 0.5, 0.5], [0.2, 0.2, 0.2], [0.2, 0.2, 0.2]);
		skinnedEnvironment.setPointLights([{ position: [0, 0, 2], color: [1, 1, 1], decay: 0, bakeMode: LightBakeMode.baked }]);
		skinnedEnvironment.setSunBakeMode(LightBakeMode.baked);
		skinnedEnvironment.setLightmaps([lightmap, directionalLightmap]);
		const viewProjectionMatrix = Matrix4.createOrthographic(-1, 1, -1, 1, 0.1, 20);
		viewProjectionMatrix.multiply(viewMatrix);
		const drawSkinned = () => {
			bindTarget();
			gl.enable(gl.DEPTH_TEST);
			skinnedRenderer.draw(quadModel, viewProjectionMatrix.getElements(), Matrix4.createIdentity().getElements(), 0, 0, 5);
			return readTarget();
		};
		const skinnedPlain = drawSkinned();
		skinnedRenderer.setLightmap(0);
		output.skinned = readSamples(drawSkinned());
		skinnedEnvironment.setLightmapBicubic(true);
		output.skinnedBicubic = readSamples(drawSkinned());
		skinnedEnvironment.setLightmapBicubic(false);
		skinnedRenderer.setLightmap(1);
		output.skinnedDirectional = readPixel(drawSkinned(), 32, 32);
		skinnedRenderer.setLightmap(-1);
		output.isSkinnedPlainSame = isSamePixels(skinnedPlain, drawSkinned());
		output.skinnedPlain = readPixel(skinnedPlain, 32, 32);
		output.lastError = gl.getError();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}
checkEqual(pageErrorList.join("\n"), "", "크롬 콘솔 오류 없음");

//==============================================================================
// 라이트맵 자료를 쌍선형이나 쌍삼차로 읽은 값. (가장자리에서 멈춘다)
//==============================================================================
function readExpected(data, u, v, isBicubic) {
	const readTexel = (column, row, channel) => data[(Math.min(Math.max(row, 0), 3) * 4 + Math.min(Math.max(column, 0), 3)) * 4 + channel];
	const x = u * 4 - 0.5;
	const y = v * 4 - 0.5;
	const [column, row] = [Math.floor(x), Math.floor(y)];
	const readWeights = (blend) => {
		if (!isBicubic) {
			return [0, 1 - blend, blend, 0];
		}
		const inverse = 1 - blend;
		return [inverse ** 3 / 6, (4 - 6 * blend ** 2 + 3 * blend ** 3) / 6, (4 - 6 * inverse ** 2 + 3 * inverse ** 3) / 6, blend ** 3 / 6];
	};
	const weightX = readWeights(x - column);
	const weightY = readWeights(y - row);
	return [0, 1, 2].map((channel) => {
		let sum = 0;
		for (let offsetY = 0; offsetY < 4; ++offsetY) {
			for (let offsetX = 0; offsetX < 4; ++offsetX) {
				sum += readTexel(column + offsetX - 1, row + offsetY - 1, channel) * weightX[offsetX] * weightY[offsetY];
			}
		}
		return sum;
	});
}
const checkSamples = (sampleList, name, scaleOffset = [1, 1, 0, 0], isBicubic = false) => {
	let worst = 0;
	for (const { u, v, color } of sampleList) {
		const expected = readExpected(result.lightmapData, u * scaleOffset[0] + scaleOffset[2], v * scaleOffset[1] + scaleOffset[3], isBicubic);
		color.forEach((value, channel) => {
			worst = Math.max(worst, Math.abs(value - expected[channel]));
		});
	}
	check(worst < 0.02, `${name}: 라이트맵의 값 (가장 큰 어긋남 ${worst.toFixed(4)})`);
};
checkSamples(result.lit, "Lit");
checkSamples(result.litQuadrant, "Lit 의 아틀라스 안 자리", [0.5, 0.25, 0.375, 0.5]);
checkSamples(result.litBicubic, "Lit 쌍삼차", [1, 1, 0, 0], true);
checkSamples(result.toon, "툰");
checkSamples(result.toonEnergyNormalized, "툰 ÷π");
checkSamples(result.litEnergyNormalized, "Lit ÷π");
checkSamples(result.litCameraRelative, "Lit 카메라 상대");
checkSamples(result.skinned, "스킨 모형");
checkSamples(result.skinnedBicubic, "스킨 모형 쌍삼차", [1, 1, 0, 0], true);

const direction = [32 / 127, 0, 64 / 127];
const tangent = [204 / 255 * 2 - 1, 128 / 255 * 2 - 1, 230 / 255 * 2 - 1];
const tangentLength = Math.hypot(...tangent);
const tiltRatio = (1 + 2 * (tangent[0] * direction[0] + tangent[2] * direction[2]) / tangentLength) / (1 + 2 * direction[2]);
[1, 2, 0.5].forEach((value, channel) => {
	checkNear(result.directionFlat[channel], value, 0.01, `방향: 노멀 맵이 없으면 구운 값 ${channel}`);
	checkNear(result.directionTilted[channel], value * tiltRatio, 0.02, `방향: 기울인 노멀 ${channel}`);
	checkNear(result.directionToonTilted[channel], value * tiltRatio, 0.02, `방향: 툰의 기울인 노멀 ${channel}`);
	checkNear(result.directionOff[channel], value, 0.01, `방향을 끄면 구운 값 ${channel}`);
	checkNear(result.skinnedDirectional[channel], value, 0.01, `방향: 스킨 모형 ${channel}`);
});
check(Math.abs(tiltRatio - 1) > 0.02, "기울인 노멀의 배가 1 과 다르다");

for (const entry of result.bakeModeList) {
	const isBaked = entry.mode === "baked";
	const name = `굽기 꼴 ${entry.mode} ${entry.lightName}`;
	const realtimeRed = entry.lightName === "point" ? 0.125 : 0;
	const checkGreen = (value, isReceived, base, text) => {
		if (isReceived) {
			check(value > base + 0.2, `${name}: ${text} 실시간으로 받는다 (${value})`);
		}
		else {
			checkNear(value, base, 0.01, `${name}: ${text} 받지 않는다`);
		}
	};
	checkGreen(entry.lit[1], !isBaked, 0.25, "라이트맵을 받는 Lit 은");
	checkGreen(entry.toon[1], !isBaked, 0.25, "라이트맵을 받는 툰은");
	checkGreen(entry.litPlain[1], true, 0, "라이트맵이 없는 Lit 은");
	checkGreen(entry.toonPlain[1], true, 0, "라이트맵이 없는 툰은");
	checkGreen(entry.litBakedProbe[1], !isBaked, 0.25, "구운 프로브를 받는 Lit 은");
	checkGreen(entry.litCapturedProbe[1], true, 0.25, "찍은 프로브를 받는 Lit 은");
	checkEqual(entry.lit.join(), entry.litAgain.join(), `${name}: 받지 않는 그리기와 번갈아 그려도 같다`);
	if (realtimeRed > 0) {
		check(entry.lit[0] > entry.lit[1] + 0.05 && entry.toon[0] > entry.toon[1] + 0.05, `${name}: 함께 있는 실시간 점광은 그대로 더한다`);
	}
}
check(result.isLoadedBaked, "구운 프로브의 표시는 자료에 남고 찍은 프로브의 자료에는 없다");
for (const [name, isSame] of Object.entries(result.unused)) {
	check(isSame, `받지 않는 그리기: ${name}`);
}
[0, 15].forEach((texel, index) => {
	for (let channel = 0; channel < 3; ++channel) {
		checkNear(result.batch[index][channel], result.lightmapData[texel * 4 + channel], 0.02, `자동 인스턴싱 ${index} 채널 ${channel}`);
	}
});
for (const [caseIndex, [plain, baked]] of result.mixedBatchList.entries()) {
	for (let channel = 0; channel < 3; ++channel) {
		checkNear(baked[channel], result.lightmapData[15 * 4 + channel], 0.02, `섞인 줄 ${caseIndex} 의 구운 것 채널 ${channel}`);
		checkNear(plain[channel], 0, 0.002, `섞인 줄 ${caseIndex} 의 굽지 않은 것 채널 ${channel}`);
	}
}
const expectedLimitList = [
	["environmentReflectionTexture", "lightmapDirectionTexture", "lightmapTexture", "reflectionProbeTexture"],
	["lightmapDirectionTexture", "lightmapTexture", "reflectionProbeTexture"],
	["lightmapTexture", "reflectionProbeTexture"],
	["lightmapTexture"],
];
result.limitList.forEach((entry, index) => {
	checkEqual(entry.nameList.join(), expectedLimitList[index].join(), `샘플러 한도: 재질 텍스처를 ${entry.extraCount} 개 더한 때`);
	check(entry.center[1] > 1.5, `샘플러 한도: ${entry.extraCount} 개를 더해도 라이트맵을 받는다 (${entry.center[1]})`);
});
checkEqual(result.glError, 0, "GL 오류 없음");
check(result.isSkinnedPlainSame, "스킨 모형: 라이트맵을 뺀 화면이 바이트까지 같다");
check(result.skinnedPlain[0] > 1.5, `스킨 모형: 라이트맵이 없으면 구운 빛도 실시간으로 받는다 (${result.skinnedPlain[0]})`);
checkEqual(result.lastError, 0, "마지막 GL 오류 없음");
finish("라이트맵 받기");
