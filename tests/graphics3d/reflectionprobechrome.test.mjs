//==============================================================================
// 반사 프로브의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/reflectionprobechrome.test.mjs)
// - 128 x 128 의 RGBA16F 판에 HDR 출력(선형 값 그대로)으로 거울 공(흰 금속, 거칠기 0, 반지름 1)을 그린다. 카메라는 공에서 +z 쪽 5 앞의 직교(반 너비 1.2)라 화소의 노멀이 (x, y, sqrt(1 - x^2 - y^2)), 시선이 (0, 0, 1) 이다.
//   빛과 반구는 모두 0 이라 공의 색이 비친 색이다.
// - 1. 찍은 큐브: 안쪽 벽이 자리마다 0.5 + 0.1 x 자리 색인 방(한 변 8)을 (1, 0.5, -1) 에서 찍고 (-1.5, -0.5, 1) 의 공에 비춘다. 화소마다 광선으로 셈한 답과 견준다.
//   상자 투영을 켜면 공에서 튄 광선이 닿는 벽의 색, 끄면 찍은 자리에서 같은 방향의 벽 색이다. 품질로 끈 것도 끈 것과 같다.
// - 2. 섞기: 한 색씩 담은 두 구역(붉은 -5 ~ 1, 푸른 -1 ~ 5, 섞는 거리 2)과 초록 환경. 화소마다 몫의 식과 견주고, 공을 0.1 씩 옮긴 가운데 화소가 이어지는지 본다.
//   겹친 구역의 우선 순위와 작은 상자 차례, 섞지 않는 품질(가운데가 든 하나만), 구역의 끝(섞는 거리 0)도 본다.
// - 3. 구역 밖: 프로브를 걸기 전과 바이트까지 같다. 프로브를 걸지 않은 장면도 걸었다 뺀 뒤 바이트까지 같고, 툰은 구역 안에서도 바이트까지 같다. 환경맵이 없으면 남은 몫이 하늘과 땅 반구다.
// - 4. 거칠기: 같은 여섯 색의 환경맵과 견줘 거칠기 다섯에서 같은 색이다. (팔면체 판과 큐브맵의 거르기와 밉 고르기가 같다)
// - 5. 찍는 때: 걸음을 나눈 프레임 수, 다시 찍는 동안의 앞 반사, 이어 찍기, 거울이 든 방을 두 번 찍어도 같은 색(되먹지 않음), 큐브 크기 바꿈, 층 늘리기와 빼기.
// - 6. 그리기 줄(drawProbeView), 자동 인스턴싱(프로브가 다른 것은 묶지 않음), 카메라 상대 렌더링, 샘플러 한도, 스킨 모형, 품질 낮음, 미리 짓기, 확인용 모형.
// - 러스트 판(vanilla-engine) tests/reflectionprobe.rs 가 같은 장면과 같은 기준이다.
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
		response.end("<!doctype html><title>reflectionprobe</title><body><canvas id=\"canvas\" width=\"128\" height=\"128\"></canvas></body>");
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
		const { ToonRenderer, LitMaterial, UnlitMaterial, MeshBuilder, DrawQueue3D, EnvironmentMap, HdrImage, ReflectionProbeGroup, ReflectionProbeRefresh, QualityLevel, QualitySettings, QualityItem, CullMode, SkinnedModel, SkinnedModelRenderer, createBoxGeometry, createSphereGeometry, Matrix4, Vector3 } = vanilla;
		const SIZE = 128;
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
		renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		const createShape = (geometry) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
			return renderer.createMesh(builder.readArrays());
		};
		const sphereMesh = createShape(createSphereGeometry(1, 128, 96));
		const boxMesh = createShape(createBoxGeometry(1, 1, 1));
		const mirrorMaterial = new LitMaterial({ metallicFactor: 1, roughnessFactor: 0 });
		const projectionMatrix = Matrix4.createOrthographic(-1.2, 1.2, -1.2, 1.2, 0.1, 20);
		const createView = (position) => Matrix4.createLookAt(Vector3.create(position[0], position[1], position[2] + 5), Vector3.create(...position), Vector3.create(0, 1, 0));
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
		const drawSphere = (position, options = { material: mirrorMaterial }) => {
			bindTarget();
			renderer.beginFrameWithMatrices(createView(position), projectionMatrix);
			renderer.drawMesh(sphereMesh, Matrix4.createTranslation(...position), options);
			renderer.endFrame();
			return readTarget();
		};
		const readPixel = (pixels, column, row) => Array.from(pixels.slice((row * SIZE + column) * 4, (row * SIZE + column) * 4 + 3));
		const samplePointList = [];
		for (const row of [22, 36, 50, 64, 78, 92, 106]) {
			for (const column of [22, 36, 50, 64, 78, 92, 106]) {
				const x = ((column + 0.5) / SIZE * 2 - 1) * 1.2;
				const y = ((row + 0.5) / SIZE * 2 - 1) * 1.2;
				if (x * x + y * y < 0.81) {
					samplePointList.push({ column, row, normal: [x, y, Math.sqrt(1 - x * x - y * y)] });
				}
			}
		}
		const readSamples = (pixels) => samplePointList.map(({ column, row, normal }) => ({ normal, color: readPixel(pixels, column, row) }));
		const isSamePixels = (first, second) => first.every((value, index) => Object.is(value, second[index]));
		const createSolidFaces = (colorList) => colorList.map((color) => new Float32Array([...color, 1]));
		const output = {};

		// 1. 찍은 큐브와 상자 투영.
		const gradientMaterial = new UnlitMaterial({ name: "gradient", surfaceChunk: "void applySurface(inout Surface surface) { surface.baseColor = 0.5 + 0.1 * surface.worldPosition; }\n" });
		gradientMaterial.setCullMode(CullMode.front);
		const roomMatrix = Matrix4.createIdentity();
		roomMatrix.scale(8, 8, 8);
		const drawGradientRoom = (captureRenderer) => captureRenderer.drawMesh(boxMesh, roomMatrix, { material: gradientMaterial });
		const gradientGroup = new ReflectionProbeGroup(gl, { resolution: 128 });
		const gradientProbe = gradientGroup.addProbe({ position: [1, 0.5, -1], minimum: [-4, -4, -4], maximum: [4, 4, 4], blendDistance: 0 });
		const viewList = [];
		const isCaptured = gradientGroup.update(renderer, (captureRenderer, view) => {
			viewList.push([view.face, view.size, view.position.join(","), captureRenderer.isHdrOutput(), gl.getParameter(gl.VIEWPORT).join(",")]);
			drawGradientRoom(captureRenderer);
		});
		output.capture = { isCaptured, viewList, isReady: gradientProbe.isReady(), isHdrOutput: renderer.isHdrOutput(), resolution: gradientGroup.getResolution() };
		lightEnvironment.setReflectionProbes(gradientGroup);
		const spherePosition = [-1.5, -0.5, 1];
		output.projected = readSamples(drawSphere(spherePosition));
		gradientProbe.setOptions({ isBoxProjected: false });
		const unprojectedPixels = drawSphere(spherePosition);
		output.unprojected = readSamples(unprojectedPixels);
		gradientProbe.setOptions({ isBoxProjected: true });
		lightEnvironment.setReflectionProbeBoxProjection(false);
		output.isQualityUnprojectedSame = isSamePixels(unprojectedPixels, drawSphere(spherePosition));
		lightEnvironment.setReflectionProbeBoxProjection(true);
		gradientProbe.setOptions({ minimum: [-9, -9, -9], maximum: [9, 9, 9], projectionMinimum: [-4, -4, -4], projectionMaximum: [4, 4, 4] });
		output.projectedByBox = readSamples(drawSphere(spherePosition));
		output.isStillReady = gradientGroup.isReady();

		// 2. 섞기.
		const greenMap = EnvironmentMap.createFromHdrImage(gl, new HdrImage(32, 16, new Float32Array(32 * 16 * 4).map((value, index) => index % 4 === 1 || index % 4 === 3 ? 1 : 0)), { resolution: 16 });
		lightEnvironment.setEnvironmentMap(greenMap);
		const blendGroup = new ReflectionProbeGroup(gl, { resolution: 16 });
		const addSolidProbe = (group, color, options) => {
			const probe = group.addProbe({ refresh: ReflectionProbeRefresh.manual, isBoxProjected: false, ...options });
			group.setProbeFaces(probe, createSolidFaces([color, color, color, color, color, color]), 1);
			return probe;
		};
		addSolidProbe(blendGroup, [1, 0, 0], { position: [-3, 0, 0], minimum: [-5, -4, -4], maximum: [1, 4, 4], blendDistance: 2 });
		addSolidProbe(blendGroup, [0, 0, 1], { position: [3, 0, 0], minimum: [-1, -4, -4], maximum: [5, 4, 4], blendDistance: 2 });
		lightEnvironment.setReflectionProbes(blendGroup);
		output.blendList = [-4.5, -2, -0.5, 0, 0.7, 4.2].map((x) => ({ position: [x, 0.3, -0.2], sampleList: readSamples(drawSphere([x, 0.3, -0.2])) }));
		output.sweepList = [];
		for (let step = 0; step <= 100; ++step) {
			const x = -5 + step * 0.1;
			output.sweepList.push(readPixel(drawSphere([x, 0, 0]), 64, 64));
		}
		lightEnvironment.setReflectionProbeBlending(false);
		output.unblendedList = [-4.5, -0.5, 0.5, 6].map((x) => readPixel(drawSphere([x, 0, 0]), 64, 64));
		lightEnvironment.setReflectionProbeBlending(true);
		// 겹친 구역. (큰 붉은 구역 안의 작은 푸른 구역, 우선 순위로 뒤집기)
		const nestedGroup = new ReflectionProbeGroup(gl, { resolution: 16 });
		const outerProbe = addSolidProbe(nestedGroup, [1, 0, 0], { position: [0, 0, 0], minimum: [-6, -6, -6], maximum: [6, 6, 6], blendDistance: 1 });
		addSolidProbe(nestedGroup, [0, 0, 1], { position: [0, 0, 0], minimum: [-3, -3, -3], maximum: [3, 3, 3], blendDistance: 0 });
		lightEnvironment.setReflectionProbes(nestedGroup);
		output.nestedInside = readPixel(drawSphere([0, 0, 0]), 64, 64);
		output.nestedEdge = readSamples(drawSphere([3, 0, 0]));
		output.nestedOutside = readPixel(drawSphere([4.5, 0, 0]), 64, 64);
		outerProbe.setOptions({ priority: 1 });
		output.nestedPriority = readPixel(drawSphere([0, 0, 0]), 64, 64);
		outerProbe.setOptions({ intensity: 0.5 });
		lightEnvironment.setReflectionIntensity(0.5);
		output.nestedIntensity = readPixel(drawSphere([0, 0, 0]), 64, 64);
		lightEnvironment.setReflectionIntensity(1);
		output.anchored = readPixel(drawSphere([20, 0, 0], { material: mirrorMaterial, probeAnchor: [0, 0, 0] }), 64, 64); // 자리는 구역 밖이라 섞는 몫은 0 이다.
		lightEnvironment.setReflectionProbeBlending(false);
		output.anchoredUnblended = readPixel(drawSphere([20, 0, 0], { material: mirrorMaterial, probeAnchor: [0, 0, 0] }), 64, 64);
		lightEnvironment.setReflectionProbeBlending(true);

		// 3. 구역 밖과 켜지 않은 장면.
		renderer.setLight([-0.3, -0.5, -1], [1.2, 1.1, 0.9], [0.3, 0.35, 0.4], [0.1, 0.1, 0.1]);
		const roughMaterial = new LitMaterial({ baseColorFactor: [0.9, 0.5, 0.2], metallicFactor: 0.5, roughnessFactor: 0.4 });
		const drawScene = (offset) => {
			const queue = new DrawQueue3D();
			queue.addMesh(boxMesh, Matrix4.createTranslation(offset - 0.6, 0, 0), { tintColor: [1, 0.8, 0.6, 1] });
			queue.addMesh(boxMesh, Matrix4.createTranslation(offset + 0.6, 0, 0), { material: roughMaterial });
			bindTarget();
			queue.drawWithMatrices(renderer, createView([offset, 0, 0]), projectionMatrix);
			return readTarget();
		};
		lightEnvironment.setReflectionProbes(null);
		const plainInside = drawScene(0);
		const plainOutside = drawScene(20);
		lightEnvironment.setReflectionProbes(nestedGroup);
		output.isOutsideSame = isSamePixels(plainOutside, drawScene(20));
		const probedInside = drawScene(0);
		output.toonChangedCount = 0;
		output.litChangedCount = 0;
		for (let index = 0; index < SIZE * SIZE; ++index) {
			const isChanged = [0, 1, 2, 3].some((channel) => !Object.is(plainInside[index * 4 + channel], probedInside[index * 4 + channel]));
			output[index % SIZE < SIZE / 2 ? "toonChangedCount" : "litChangedCount"] += isChanged ? 1 : 0;
		}
		lightEnvironment.setReflectionProbes(null);
		output.isPlainSame = isSamePixels(plainInside, drawScene(0));
		// 환경맵이 없으면 남은 몫은 반구. (비친 방향의 하늘과 땅)
		lightEnvironment.setEnvironmentMap(null);
		renderer.setLight([0, 0, -1], [0, 0, 0], [0.2, 0.4, 0.8], [0.6, 0.2, 0]);
		lightEnvironment.setReflectionProbes(blendGroup);
		output.hemisphereList = [{ position: [0, 5.5, 0], sampleList: readSamples(drawSphere([0, 5.5, 0])) }, { position: [-4.5, 0, 0], sampleList: readSamples(drawSphere([-4.5, 0, 0])) }];
		renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);

		// 4. 거칠기.
		const faceColorList = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1]]; // +x, -x, +y, -y, +z, -z.
		const createByteFace = (color) => {
			const data = new Uint8Array(128 * 128 * 4);
			for (let index = 0; index < data.length; index += 4) {
				data.set([...color.map((value) => value * 255), 255], index);
			}
			return { width: 128, height: 128, data };
		};
		const sixMap = EnvironmentMap.createFromCubeImages(gl, [0, 1, 2, 3, 5, 4].map((face) => createByteFace(faceColorList[face])), { resolution: 128 });
		const sixGroup = new ReflectionProbeGroup(gl, { resolution: 128 });
		const sixProbe = sixGroup.addProbe({ position: [0, 0, 0], minimum: [-50, -50, -50], maximum: [50, 50, 50], blendDistance: 0, isBoxProjected: false, refresh: ReflectionProbeRefresh.manual });
		const createLargeFace = (color) => {
			const data = new Float32Array(128 * 128 * 4);
			for (let index = 0; index < data.length; index += 4) {
				data.set([...color, 1], index);
			}
			return data;
		};
		sixGroup.setProbeFaces(sixProbe, faceColorList.map(createLargeFace), 128);
		lightEnvironment.setEnvironmentMap(sixMap);
		output.roughnessList = [0, 0.25, 0.5, 0.75, 1].map((roughnessFactor) => {
			const material = new LitMaterial({ metallicFactor: 1, roughnessFactor });
			lightEnvironment.setReflectionProbes(null);
			const environment = readSamples(drawSphere([0, 0, 0], { material }));
			lightEnvironment.setReflectionProbes(sixGroup);
			const probe = readSamples(drawSphere([0, 0, 0], { material }));
			return { roughnessFactor, environment, probe };
		});
		lightEnvironment.setEnvironmentMap(null);

		// 5. 찍는 때.
		const wallMaterial = new UnlitMaterial({ baseColorFactor: [1, 0, 0] });
		wallMaterial.setCullMode(CullMode.front);
		let wallMirror = null;
		const drawWalls = (captureRenderer) => {
			captureRenderer.drawMesh(boxMesh, roomMatrix, { material: wallMaterial });
			if (wallMirror !== null) {
				captureRenderer.drawMesh(sphereMesh, Matrix4.createTranslation(2.5, 0, 0), { material: wallMirror });
			}
		};
		const timeGroup = new ReflectionProbeGroup(gl, { resolution: 32 });
		const timeProbe = timeGroup.addProbe({ position: [0, 0, 0], minimum: [-4, -4, -4], maximum: [4, 4, 4], blendDistance: 0 });
		lightEnvironment.setReflectionProbes(timeGroup);
		output.stepReadyList = [];
		for (let frame = 0; frame < 4; ++frame) {
			output.stepReadyList.push([timeGroup.update(renderer, drawWalls, 3), readPixel(drawSphere([0, 0, 0]), 64, 64)]);
		}
		wallMaterial.setBaseColorFactor([0, 0, 1]);
		timeProbe.requestCapture();
		timeGroup.update(renderer, drawWalls, 8);
		output.recapturing = readPixel(drawSphere([0, 0, 0]), 64, 64);
		timeGroup.update(renderer, drawWalls);
		output.recaptured = readPixel(drawSphere([0, 0, 0]), 64, 64);
		timeProbe.setOptions({ refresh: ReflectionProbeRefresh.continuous });
		timeGroup.update(renderer, drawWalls);
		wallMaterial.setBaseColorFactor([0, 1, 0]);
		output.isContinuousDone = timeGroup.update(renderer, drawWalls);
		output.continuous = readPixel(drawSphere([0, 0, 0]), 64, 64);
		timeProbe.setOptions({ refresh: ReflectionProbeRefresh.once });
		// 거울이 든 방. (찍는 동안 이 무리를 비추지 않으니 거울은 검고, 여러 번 찍어도 같다)
		wallMirror = mirrorMaterial;
		timeProbe.requestCapture();
		timeGroup.update(renderer, drawWalls);
		const firstMirrorPixels = drawSphere([0, 0, 0]);
		timeProbe.requestCapture();
		timeGroup.update(renderer, drawWalls);
		output.isMirrorStable = isSamePixels(firstMirrorPixels, drawSphere([0, 0, 0]));
		wallMirror = null;
		timeGroup.setResolution(64);
		output.isResizedPending = timeGroup.isReady();
		timeGroup.update(renderer, drawWalls);
		output.resized = [timeGroup.getResolution(), readPixel(drawSphere([0, 0, 0]), 64, 64)];
		// 층 늘리기와 빼기.
		wallMaterial.setBaseColorFactor([1, 1, 0]);
		const secondProbe = timeGroup.addProbe({ position: [20, 0, 0], minimum: [16, -4, -4], maximum: [24, 4, 4], blendDistance: 0, isBoxProjected: false, farDistance: 4 });
		timeGroup.update(renderer, () => {
			gl.clearColor(1, 1, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT);
		});
		output.grown = [readPixel(drawSphere([0, 0, 0]), 64, 64), readPixel(drawSphere([20, 0, 0]), 64, 64)];
		// 나눠 찍는 사이에 다른 프로브를 자료로 채워도 찍던 것은 다시 찍힌다.
		timeProbe.requestCapture();
		timeGroup.update(renderer, drawWalls, 3);
		timeGroup.setProbeFaces(secondProbe, createSolidFaces([[0, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1]]), 1);
		output.interrupted = [timeGroup.isReady(), timeGroup.update(renderer, drawWalls), readPixel(drawSphere([0, 0, 0]), 64, 64), readPixel(drawSphere([20, 0, 0]), 64, 64)];
		timeGroup.removeProbe(secondProbe);
		output.removed = [timeGroup.getProbes().length, readPixel(drawSphere([20, 0, 0]), 64, 64)];

		// 6. 그리기 줄과 카메라 상대 렌더링. (여섯 색의 벽 상자, 원점과 먼 자리)
		const wallColorList = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1]];
		const createRoomQueue = (origin) => {
			const queue = new DrawQueue3D();
			wallColorList.forEach((color, face) => {
				const axis = Math.floor(face / 2);
				const position = [0, 0, 0];
				const scale = [8.4, 8.4, 8.4];
				position[axis] = face % 2 === 0 ? 4.1 : -4.1;
				scale[axis] = 0.2;
				const matrix = Matrix4.createTranslation(...position);
				matrix.scale(...scale);
				queue.addMesh(boxMesh, matrix, { material: new UnlitMaterial({ baseColorFactor: color }), worldOffset: origin });
			});
			queue.addMesh(boxMesh, Matrix4.createTranslation(0, 0, -2), { alpha: 0.5, material: new UnlitMaterial({ baseColorFactor: [1, 1, 1] }), worldOffset: origin });
			return queue;
		};
		// 공은 (-1, 0, 1), 프로브는 (1, 0, 0). 카메라 상대가 아닌 원점의 것도 같은 자리에 비친다.
		const drawFarRoom = (origin) => {
			const group = new ReflectionProbeGroup(gl, { resolution: 64 });
			group.addProbe({ position: [origin[0] + 1, origin[1], origin[2]], minimum: origin.map((value) => value - 4), maximum: origin.map((value) => value + 4), blendDistance: 0.5 });
			const queue = createRoomQueue(origin);
			group.update(renderer, (captureRenderer, view) => queue.drawProbeView(captureRenderer, view));
			lightEnvironment.setReflectionProbes(group);
			bindTarget();
			renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(origin[0] - 1, origin[1], origin[2] + 6), Vector3.create(origin[0] - 1, origin[1], origin[2]), Vector3.create(0, 1, 0)), projectionMatrix);
			renderer.drawMesh(sphereMesh, Matrix4.createTranslation(-1, 0, 1), { material: mirrorMaterial, worldOffset: origin });
			renderer.endFrame();
			const pixels = readTarget();
			lightEnvironment.setReflectionProbes(null);
			group.destroy();
			return pixels;
		};
		output.queueRoom = readSamples(drawFarRoom([0, 0, 0]));
		renderer.setCameraRelativeRendering(true);
		const nearPixels = drawFarRoom([0, 0, 0]);
		output.queueRoomRelative = readSamples(nearPixels);
		output.isRelativeSame = isSamePixels(nearPixels, drawFarRoom([4000000, 1000000, -8000000]));
		renderer.setCameraRelativeRendering(false);

		// 자동 인스턴싱. (같은 프로브를 비추는 상자 넷씩 두 무리와 구역 밖 둘은 그리기 셋, 색은 하나씩 그린 것과 같다)
		const batchGroup = new ReflectionProbeGroup(gl, { resolution: 16 });
		addSolidProbe(batchGroup, [1, 0, 0], { position: [-3, 0, 0], minimum: [-6, -4, -4], maximum: [-0.5, 4, 4], blendDistance: 0 });
		addSolidProbe(batchGroup, [0, 0, 1], { position: [3, 0, 0], minimum: [0.5, -4, -4], maximum: [6, 4, 4], blendDistance: 0 });
		lightEnvironment.setReflectionProbes(batchGroup);
		const batchProjectionMatrix = Matrix4.createOrthographic(-10, 10, -10, 10, 0.1, 40);
		const batchXList = [-5, -4, -3, -2, 2, 3, 4, 5, 8, 9];
		const drawBatch = (isBatched) => {
			bindTarget();
			if (isBatched) {
				const queue = new DrawQueue3D();
				batchXList.forEach((x) => queue.addMesh(boxMesh, Matrix4.createTranslation(x * 1, 0, 0), { material: mirrorMaterial }));
				queue.drawWithMatrices(renderer, createView([0, 0, 0]), batchProjectionMatrix);
			}
			else {
				renderer.beginFrameWithMatrices(createView([0, 0, 0]), batchProjectionMatrix);
				batchXList.forEach((x) => renderer.drawMesh(boxMesh, Matrix4.createTranslation(x * 1, 0, 0), { material: mirrorMaterial }));
				renderer.endFrame();
			}
			return { pixels: readTarget(), drawCallCount: renderer.getFrameStatistics().drawCallCount };
		};
		const batched = drawBatch(true);
		const single = drawBatch(false);
		output.batch = { drawCallCount: batched.drawCallCount, singleCount: single.drawCallCount, isSame: isSamePixels(batched.pixels, single.pixels), red: readPixel(batched.pixels, 45, 64), blue: readPixel(batched.pixels, 83, 64) };

		// 샘플러 한도. (재질 조각 여덟과 내장 여섯에 환경 반사와 프로브를 더하면 넘친다: 환경 반사부터, 그래도 넘치면 프로브도 뺀다)
		const whiteTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }, { isMipmapped: false });
		lightEnvironment.setEnvironmentMap(greenMap);
		lightEnvironment.setReflectionProbes(blendGroup);
		output.crowdedList = [9, 10, 11].map((chunkSamplerCount) => {
			const usedNameList = Array.from({ length: 8 }, (value, index) => "chunkTexture" + index);
			const spareNameList = Array.from({ length: chunkSamplerCount - 8 }, (value, index) => "spareTexture" + index);
			const material = new LitMaterial({
				name: "crowded" + chunkSamplerCount, metallicFactor: 1, roughnessFactor: 0, baseColorTexture: whiteTexture, normalTexture: whiteTexture, metallicRoughnessTexture: whiteTexture, occlusionTexture: whiteTexture, emissiveTexture: whiteTexture,
				uniformChunk: usedNameList.concat(spareNameList).map((name) => "uniform sampler2D " + name + ";\n").join(""),
				surfaceChunk: "void applySurface(inout Surface surface) { surface.normal = surface.geometryNormal; surface.emission = vec3(0.0); surface.baseColor *= " + usedNameList.map((name) => "texture(" + name + ", surface.uv).rgb").join(" * ") + "; }",
			});
			return { chunkSamplerCount, samplerCount: material.getSamplerCount(), color: readPixel(drawSphere([-3, 0, 0], { material, textures: Object.fromEntries(usedNameList.map((name) => [name, whiteTexture])) }), 64, 64) };
		});
		lightEnvironment.setEnvironmentMap(null);

		// 품질 단계. (낮음은 찍지도 비추지도 않고, 반사만 켜면 섞기와 투영 없이 하나를 비춘다)
		const qualitySettings = new QualitySettings(QualityLevel.low);
		window.vanillaEngine = { getQualitySettings: () => qualitySettings };
		for (const item of [QualityItem.environmentReflection, QualityItem.reflectionProbeBlending, QualityItem.reflectionProbeBoxProjection]) {
			lightEnvironment.setQualityFollowing(item, true);
		}
		const qualityGroup = new ReflectionProbeGroup(gl);
		qualityGroup.addProbe({ position: [0, 0, 0], minimum: [-4, -4, -4], maximum: [4, 4, 4] });
		lightEnvironment.setReflectionProbes(qualityGroup);
		let faceCount = 0;
		const drawCounted = (captureRenderer) => {
			faceCount += 1;
			drawWalls(captureRenderer);
		};
		output.lowQuality = [qualityGroup.update(renderer, drawCounted), faceCount, qualityGroup.getResolution(), lightEnvironment.isReflectionProbeBlending(), lightEnvironment.isReflectionProbeBoxProjection()];
		qualitySettings.setLevel(QualityLevel.medium);
		output.mediumQuality = [qualityGroup.update(renderer, drawCounted), faceCount, qualityGroup.getResolution(), lightEnvironment.isReflectionProbeBlending(), lightEnvironment.isReflectionProbeBoxProjection()];
		qualitySettings.setLevel(QualityLevel.high);
		output.highQuality = [qualityGroup.update(renderer, drawCounted), faceCount, qualityGroup.getResolution()];
		delete window.vanillaEngine;
		qualityGroup.destroy();

		// 미리 짓기. (찍기 앞에 맡기면 구역에 든 첫 프레임에 새로 링크하는 몸이 없다)
		const prewarmRenderer = new ToonRenderer(gl);
		prewarmRenderer.setHdrOutput(true);
		const prewarmEnvironment = prewarmRenderer.getLightSet().getLightEnvironment();
		prewarmEnvironment.setReflectionProbes(blendGroup);
		const prewarmBuilder = new MeshBuilder();
		prewarmBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const prewarmMesh = prewarmRenderer.createMesh(prewarmBuilder.readArrays());
		const createPrewarmQueue = () => {
			const queue = new DrawQueue3D();
			queue.addMesh(prewarmMesh, Matrix4.createIdentity(), { material: roughMaterial });
			return queue;
		};
		await prewarmRenderer.prewarmDrawQueue(createPrewarmQueue()).wait();
		let linkCount = 0;
		const linkProgram = gl.linkProgram;
		gl.linkProgram = function (program) {
			linkCount += 1;
			return linkProgram.call(gl, program);
		};
		bindTarget();
		createPrewarmQueue().drawWithMatrices(prewarmRenderer, createView([0, 0, 0]), projectionMatrix);
		delete gl.linkProgram;
		output.prewarmLinkCount = linkCount;
		prewarmRenderer.destroy();

		// GPU 메모리. (한 변 64 의 프로브 하나는 층 둘의 배열 텍스처와 찍는 큐브, 지우면 처음으로)
		const memoryContext = document.createElement("canvas").getContext("webgl2");
		const memoryTracker = vanilla.GpuMemoryTracker.attach(memoryContext);
		const startBytes = memoryTracker.readUsage().totalBytes;
		const memoryGroup = new ReflectionProbeGroup(memoryContext, { resolution: 64 });
		memoryGroup.setProbeFaces(memoryGroup.addProbe({ position: [0, 0, 0], minimum: [-1, -1, -1], maximum: [1, 1, 1] }), createSolidFaces([[1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0]]), 1);
		const textureBytes = memoryTracker.readUsage().kindTable.texture.bytes;
		memoryGroup.destroy();
		output.memory = [textureBytes, memoryTracker.readUsage().totalBytes - startBytes, memoryContext.getError()];

		// 확인용 모형.
		const debugArrays = blendGroup.createDebugArrays({ sphereRadius: 0.5, lineWidth: 0.1 });
		output.debug = [debugArrays.lineArrays.indexData.length, debugArrays.sphereArrays.vertexData.length > 0];

		// 스킨 모형. (붉은 구역에 서면 붉은 것만 비춘다)
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const fox = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", skinnedRenderer);
		fox.update(0);
		skinnedRenderer.setFogRange(3000, 8000);
		skinnedRenderer.getLightEnvironment().setLight([-0.45, -0.76, -0.47], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		for (let drawableIndex = 0; drawableIndex < fox.getDrawableList().length; ++drawableIndex) {
			fox.setMaterial(drawableIndex, new LitMaterial({ metallicFactor: 1, roughnessFactor: 0.6 }));
		}
		const foxGroup = new ReflectionProbeGroup(gl, { resolution: 16 });
		addSolidProbe(foxGroup, [1, 0, 0], { position: [0, 0, 0], minimum: [-300, -300, -300], maximum: [300, 300, 300], blendDistance: 0 });
		addSolidProbe(foxGroup, [0, 0, 1], { position: [1000, 0, 0], minimum: [700, -300, -300], maximum: [1300, 300, 300], blendDistance: 0 });
		skinnedRenderer.getLightEnvironment().setReflectionProbes(foxGroup);
		output.foxList = [0, 1000].map((x) => {
			const matrix = Matrix4.createPerspective(Math.PI / 3, 1, 0.1, 2000);
			matrix.multiply(Matrix4.createLookAt(Vector3.create(x + 110, 50, 0), Vector3.create(x, 40, 0), Vector3.up()));
			bindTarget();
			gl.enable(gl.DEPTH_TEST);
			skinnedRenderer.draw(fox, matrix.getElements(), Matrix4.createTranslation(x, 0, 0).getElements(), x + 110, 50, 0);
			const pixels = readTarget();
			const range = { count: 0, minimum: [Infinity, Infinity, Infinity], maximum: [-Infinity, -Infinity, -Infinity] };
			for (let index = 0; index < pixels.length; index += 4) {
				if (pixels[index] + pixels[index + 1] + pixels[index + 2] > 0.01) {
					range.count += 1;
					for (let channel = 0; channel < 3; ++channel) {
						range.minimum[channel] = Math.min(range.minimum[channel], pixels[index + channel]);
						range.maximum[channel] = Math.max(range.maximum[channel], pixels[index + channel]);
					}
				}
			}
			return range;
		});

		// 지우기. (받던 장면은 환경만 비춘다)
		lightEnvironment.setReflectionProbes(blendGroup);
		blendGroup.destroy();
		output.destroyed = readPixel(drawSphere([-3, 0, 0]), 64, 64);
		renderer.destroy();
		output.error = gl.getError();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

const { capture } = result;
const add = (a, b, scale = 1) => a.map((value, axis) => value + b[axis] * scale);

//==============================================================================
// 공의 자리 p 에서 노멀 n 의 점과 거기서 튄 방향. (시선은 (0, 0, 1))
//==============================================================================
function readReflection(position, normal) {
	return { point: add(position, normal), direction: [2 * normal[2] * normal[0], 2 * normal[2] * normal[1], 2 * normal[2] * normal[2] - 1] };
}

//==============================================================================
// 한 변 8 의 방 안 point 에서 direction 으로 쏜 광선이 닿는 벽의 자리.
//==============================================================================
function readWallHit(point, direction) {
	let distance = Infinity;
	for (let axis = 0; axis < 3; axis++) {
		if (Math.abs(direction[axis]) > 1e-9) {
			distance = Math.min(distance, ((direction[axis] > 0 ? 4 : -4) - point[axis]) / direction[axis]);
		}
	}
	return add(point, direction, distance);
}

//==============================================================================
// 구역의 섞는 몫. (끝에서 안쪽으로 blendDistance 만큼 옅어진다)
//==============================================================================
function readWeight(point, minimum, maximum, blendDistance) {
	const inside = Math.min(...[0, 1, 2].map((axis) => Math.min(point[axis] - minimum[axis], maximum[axis] - point[axis])));
	return Math.max(0, Math.min(1, inside / blendDistance));
}

//==============================================================================
// 화소 목록이 기준에 닿는지. (절대 차이, 가장 큰 차이를 돌려준다)
//==============================================================================
function checkSamples(sampleList, readExpected, tolerance, message) {
	let maximumError = 0;
	for (const sample of sampleList) {
		const expected = readExpected(sample);
		for (let channel = 0; channel < 3; channel++) {
			const difference = Math.abs(sample.color[channel] - expected[channel]);
			maximumError = Math.max(maximumError, difference);
			check(difference <= tolerance, message + " (" + sample.color.join(", ") + " 기대 " + expected.join(", ") + ", 노멀 " + sample.normal.join(", ") + ")");
		}
	}
	return maximumError;
}

function checkColor(color, expected, tolerance, message) {
	expected.forEach((value, channel) => checkNear(color[channel], value, tolerance, message + " " + "rgb"[channel]));
}

checkEqual(result.error, 0, "GL 오류 없음");
checkEqual(pageErrorList.join("\n"), "", "페이지 오류 없음");

// 1. 찍은 큐브와 상자 투영.
check(capture.isCaptured && capture.isReady && !capture.isHdrOutput === false && result.isStillReady, "찍기가 끝나고 렌더러의 HDR 출력이 그대로다");
checkEqual(capture.resolution, 128, "큐브 한 변");
checkEqual(capture.viewList.map((view) => view.join("/")).join(" "), [0, 1, 2, 3, 4, 5].map((face) => face + "/128/1,0.5,-1/true/0,0,128,128").join(" "), "찍는 보기 여섯");
const PROBE_POSITION = [1, 0.5, -1];
const SPHERE_POSITION = [-1.5, -0.5, 1];
const readWallColor = (hit) => hit.map((value) => 0.5 + 0.1 * value);
const readProjected = ({ normal }) => {
	const { point, direction } = readReflection(SPHERE_POSITION, normal);
	return readWallColor(readWallHit(point, direction));
};
const readUnprojected = ({ normal }) => readWallColor(readWallHit(PROBE_POSITION, readReflection(SPHERE_POSITION, normal).direction));
console.log("상자 투영의 가장 큰 차이 " + checkSamples(result.projected, readProjected, 0.012, "상자 투영").toFixed(4));
console.log("투영을 끈 것의 가장 큰 차이 " + checkSamples(result.unprojected, readUnprojected, 0.012, "투영을 끈 반사").toFixed(4));
check(result.projected.some((sample) => readProjected(sample).some((value, channel) => Math.abs(value - readUnprojected(sample)[channel]) > 0.2)), "투영을 켜고 끈 답이 갈리는 자리가 있다");
check(result.isQualityUnprojectedSame, "품질로 투영을 끄면 프로브의 투영을 끈 것과 같다");
checkSamples(result.projectedByBox, readProjected, 0.012, "투영 상자를 따로 준 것");

// 2. 섞기.
const readBlended = (position, environment) => ({ normal }) => {
	const { point, direction } = readReflection(position, normal);
	const redWeight = readWeight(point, [-5, -4, -4], [1, 4, 4], 2);
	const blueWeight = Math.min(readWeight(point, [-1, -4, -4], [5, 4, 4], 2), 1 - redWeight);
	const rest = environment(direction).map((value) => value * (1 - redWeight - blueWeight));
	return [redWeight + rest[0], rest[1], blueWeight + rest[2]];
};
let blendError = 0;
for (const { position, sampleList } of result.blendList) {
	blendError = Math.max(blendError, checkSamples(sampleList, readBlended(position, () => [0, 1, 0]), 0.01, "섞기 " + position.join(", ")));
}
console.log("섞기의 가장 큰 차이 " + blendError.toFixed(4));
let maximumStep = 0;
for (let index = 1; index < result.sweepList.length; index++) {
	maximumStep = Math.max(maximumStep, ...[0, 1, 2].map((channel) => Math.abs(result.sweepList[index][channel] - result.sweepList[index - 1][channel])));
}
console.log("공을 0.1 씩 옮길 때 가장 큰 색 걸음 " + maximumStep.toFixed(4) + " (섞는 거리 2 의 몫 0.05)");
check(maximumStep < 0.055, "구역 경계의 섞기가 이어진다 " + maximumStep);
checkColor(result.unblendedList[0], [1, 0, 0], 0.01, "섞지 않음, 붉은 구역의 끝");
checkColor(result.unblendedList[1], [1, 0, 0], 0.01, "섞지 않음, 겹친 자리는 먼저 지은 것");
checkColor(result.unblendedList[2], [1, 0, 0], 0.01, "섞지 않음, 겹친 자리의 푸른 쪽");
checkColor(result.unblendedList[3], [0, 1, 0], 0.01, "섞지 않음, 구역 밖은 환경");
checkColor(result.nestedInside, [0, 0, 1], 0.01, "겹친 구역은 작은 상자가 앞선다");
checkSamples(result.nestedEdge.filter(({ normal }) => Math.abs(normal[0]) > 0.02), ({ normal }) => (normal[0] < 0 ? [0, 0, 1] : [1, 0, 0]), 0.01, "섞는 거리 0 의 끝");
checkColor(result.nestedOutside, [1, 0, 0], 0.01, "작은 상자 밖은 큰 상자");
checkColor(result.nestedPriority, [1, 0, 0], 0.01, "우선 순위가 상자 크기보다 앞선다");
checkColor(result.nestedIntensity, [0.25, 0, 0], 0.01, "프로브 세기와 장면의 반사 세기");
checkColor(result.anchored, [0, 1, 0], 0.01, "자리를 준 공도 구역 밖의 화소는 환경");
checkColor(result.anchoredUnblended, [0.5, 0, 0], 0.01, "섞지 않으면 준 자리의 프로브");

// 3. 구역 밖과 켜지 않은 장면.
check(result.isOutsideSame, "구역 밖의 물체는 프로브를 걸기 전과 바이트까지 같다");
check(result.isPlainSame, "프로브를 걸었다 뺀 장면이 바이트까지 같다");
checkEqual(result.toonChangedCount, 0, "툰은 구역 안에서도 바이트까지 같다");
check(result.litChangedCount > 1000, "구역 안의 Lit 은 달라진다 " + result.litChangedCount);
for (const { position, sampleList } of result.hemisphereList) {
	checkSamples(sampleList, readBlended(position, (direction) => [0.6, 0.2, 0].map((ground, channel) => ground + ([0.2, 0.4, 0.8][channel] - ground) * (direction[1] * 0.5 + 0.5))), 0.012, "환경맵이 없으면 남은 몫은 반구 " + position.join(", "));
}

// 4. 거칠기.
for (const { roughnessFactor, environment, probe } of result.roughnessList) {
	// 거칠기 0 은 큐브의 모서리(두 면의 색이 만나는 한 텍셀) 둘레를 뺀다.
	const clearList = probe.filter(({ normal }) => {
		const [first, second] = readReflection([0, 0, 0], normal).direction.map(Math.abs).sort((a, b) => b - a);
		return roughnessFactor > 0 || first - second > 0.05;
	});
	const maximumError = checkSamples(clearList, ({ normal }) => environment.find((sample) => sample.normal === normal || sample.normal.every((value, axis) => value === normal[axis])).color, 0.03, "거칠기 " + roughnessFactor + " 의 프로브와 환경맵");
	console.log("거칠기 " + roughnessFactor + ": 프로브와 환경맵의 가장 큰 차이 " + maximumError.toFixed(4));
}

// 5. 찍는 때.
checkEqual(result.stepReadyList.map(([isReady]) => isReady).join(","), "false,false,true,true", "한 변 32 는 아홉 걸음이라 세 걸음씩 세 프레임");
checkColor(result.stepReadyList[1][1], [0, 0, 0], 0.001, "찍는 동안에는 비추지 않는다");
checkColor(result.stepReadyList[2][1], [1, 0, 0], 0.01, "다 찍은 프레임부터 비춘다");
checkColor(result.recapturing, [1, 0, 0], 0.01, "다시 찍는 동안에는 앞의 반사");
checkColor(result.recaptured, [0, 0, 1], 0.01, "다시 찍은 반사");
check(result.isContinuousDone, "이어 찍는 프로브는 기다리게 하지 않는다");
checkColor(result.continuous, [0, 1, 0], 0.01, "이어 찍은 반사");
check(result.isMirrorStable, "거울이 든 방을 다시 찍어도 바이트까지 같다");
check(!result.isResizedPending || result.resized[0] === 64, "큐브 크기를 바꾸면 다시 찍는다");
checkEqual(result.resized[0], 64, "바꾼 큐브 한 변");
checkColor(result.resized[1], [0, 1, 0], 0.01, "바꾼 크기로 다시 찍은 반사");
checkColor(result.grown[0], [0, 1, 0], 0.01, "층을 늘려도 앞의 프로브는 그대로");
checkColor(result.grown[1], [1, 1, 0], 0.01, "늘린 층의 프로브");
check(!result.interrupted[0] && result.interrupted[1], "끼어든 자료 채우기 뒤에 찍던 프로브를 다시 찍는다");
checkColor(result.interrupted[2], [1, 1, 0], 0.01, "다시 찍은 프로브");
checkColor(result.interrupted[3], [0, 1, 1], 0.01, "자료로 채운 프로브");
checkEqual(result.removed[0], 1, "뺀 뒤의 프로브 수");
checkColor(result.removed[1], [0, 0, 0], 0.001, "뺀 프로브는 비추지 않는다");

// 6. 그리기 줄과 그 밖.
const readRoomColor = ({ normal }) => {
	const { point, direction } = readReflection([-1, 0, 1], normal);
	const hit = readWallHit(point, direction);
	const axis = hit.map((value) => Math.abs(Math.abs(value) - 4)).reduce((best, value, index, list) => (value < list[best] ? index : best), 0);
	return { color: [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1]][axis * 2 + (hit[axis] > 0 ? 0 : 1)], edge: Math.min(...hit.map((value, index) => (index === axis ? Infinity : 4 - Math.abs(value)))), hit };
};
let roomSampleCount = 0;
for (const sampleList of [result.queueRoom, result.queueRoomRelative]) {
	// 벽의 모서리 둘레와 반투명 상자가 겹치는 뒤쪽 벽은 뺀다.
	const clearList = sampleList.filter((sample) => readRoomColor(sample).edge > 0.3 && !(readRoomColor(sample).hit[2] < -3.9));
	roomSampleCount += clearList.length;
	checkSamples(clearList, (sample) => readRoomColor(sample).color, 0.02, "그리기 줄로 찍은 방");
}
check(roomSampleCount > 40, "방의 표본 수 " + roomSampleCount);
check(result.isRelativeSame, "카메라 상대 렌더링에서 먼 자리도 원점과 바이트까지 같다");
checkEqual(result.batch.drawCallCount, 3, "프로브가 같은 것끼리만 묶는다");
checkEqual(result.batch.singleCount, 10, "하나씩 그리면 열 번");
check(result.batch.isSame, "묶은 그림이 하나씩 그린 것과 같다");
checkColor(result.batch.red, [1, 0, 0], 0.01, "묶음의 붉은 구역");
checkColor(result.batch.blue, [0, 0, 1], 0.01, "묶음의 푸른 구역");
console.log("샘플러 한도: " + result.crowdedList.map(({ samplerCount, color }) => samplerCount + " 개 " + color.map((value) => value.toFixed(3)).join("/")).join(", "));
checkColor(result.crowdedList[0].color, [1, 0, 0], 0.02, "한도 안이면 프로브");
checkColor(result.crowdedList[1].color, [1, 0, 0], 0.02, "환경 반사만 뺀 몸도 프로브를 비춘다");
checkColor(result.crowdedList[2].color, [0, 1, 0], 0.02, "프로브까지 빼면 바탕빛");
checkEqual(result.lowQuality.join(","), "true,0,0,false,false", "품질 낮음은 찍지 않는다");
checkEqual(result.mediumQuality.join(","), "true,6,128,true,true", "품질 보통");
checkEqual(result.highQuality.join(","), "true,12,256", "품질 높음은 큐브를 키워 다시 찍는다");
checkEqual(result.prewarmLinkCount, 0, "미리 지은 뒤 첫 프레임에 새로 링크하는 몸");
checkEqual(result.memory.join(","), [(128 * 128 + 64 * 64 + 32 * 32 + 16 * 16) * 8 * 2 + 5461 * 8 * 6 + 1365 * 8, 0, 0].join(","), "GPU 메모리 셈 (배열 텍스처 두 층, 찍는 큐브의 밉 전부, 밉 짓기의 셈)");
checkEqual(result.debug.join(","), 2 * 2 * 12 * 36 + ",true", "확인용 모형의 선과 공");
result.foxList.forEach((range, index) => {
	check(range.count > 1000, "스킨 모형의 화소 수 " + range.count);
	const [lit, dark] = index === 0 ? [0, 2] : [2, 0];
	check(range.maximum[dark] < 0.01 && range.minimum[lit] > 0.6 && range.maximum[lit] < 1.05, "스킨 모형이 제 구역만 비춘다 " + JSON.stringify(range));
});
checkColor(result.destroyed, [0, 0, 0], 0.001, "지운 무리는 비추지 않는다");

finish("reflectionprobechrome");
