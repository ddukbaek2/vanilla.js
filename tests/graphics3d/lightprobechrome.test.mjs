//==============================================================================
// 라이트 프로브의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/lightprobechrome.test.mjs)
// - 판과 카메라와 공은 반사 프로브 시험과 같다. (128 x 128 RGBA16F, HDR 출력, 반지름 1 의 공, +z 쪽의 직교) 해와 반구는 0 으로 두고 바탕빛만 본다.
// - 1. 찍기: 여섯 색의 벽(안쪽 한 변 8)으로 두른 방에서 격자 3 x 3 x 3(간격 2)을 찍는다. 프로브마다 축 여섯 방향의 바탕빛을, 그 자리에서 광선으로 셈한 벽 색을 구면 조화 함수로 투영한 값과 견준다.
//   격자 사이의 자리는 두르는 여덟을 3 선형으로 섞은 값이고, 툰 공은 그 자리의 바탕빛 그대로다. (빛 꼴 ÷π 도)
// - 2. 흰 환경: 모든 프로브가 한 색이면 흰 금속과 흰 비금속 Lit 공이 거칠기와 상관없이 그 색이다. (0.99 ~ 1.01)
// - 3. 격자 밖: 처음에는 가장 가까운 격자 끝의 빛이다. fadeDistance 를 주면 그 거리까지 장면의 바탕빛(반구, 돌리고 노출을 건 환경맵)으로 옅어진다.
// - 4. 막힌 프로브: 두께 0.4 의 벽이 가른 붉은 방과 푸른 방. 벽 속의 프로브만 걸러지고, 벽 옆의 물체는 제 방의 빛만 받는다. 거르지 않으면 푸른 빛이 샌다.
// - 5. 켜지 않은 장면: 프로브를 걸었다 뺀 장면, 고르지 않은 툰, IndirectSource 가 hemisphere 나 environment 인 재질이 바이트까지 같다.
// - 6. 나눠 찍기, 찍는 동안의 되먹임 없음, 자동 인스턴싱, 카메라 상대 렌더링, 반사 프로브와 같이 받기, 스킨 모형, 확인용 모형.
// - 7. 물체 200 개가 두 프로브를 고르는 CPU 시간. (재기만 한다)
// - 러스트 판(vanilla-engine) tests/lightprobe.rs 가 같은 장면과 같은 기준이다. 격자 섞기, 자료 읽고 쓰기, 바탕빛 돌리기는 lightprobegroup.test.mjs 가 본다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { SphericalHarmonics } from "../../src/graphics3d/sphericalharmonics.js";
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
		response.end("<!doctype html><title>lightprobe</title><body><canvas id=\"canvas\" width=\"128\" height=\"128\"></canvas></body>");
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
		const { ToonRenderer, LitMaterial, UnlitMaterial, MeshBuilder, DrawQueue3D, EnvironmentMap, HdrImage, IndirectSource, LightProbeGroup, ReflectionProbeGroup, SphericalHarmonics, SkinnedModel, SkinnedModelRenderer, createBoxGeometry, createSphereGeometry, Matrix4, Vector3 } = vanilla;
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
		const drawSphere = (position, options = {}) => {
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
		const output = {};

		const lightResponse = renderer.getLightSet().getLightResponse();

		// 1. 찍기.
		const wallColorList = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1]];
		const drawWalls = (captureRenderer, origin = [0, 0, 0]) => {
			wallColorList.forEach((color, face) => {
				const axis = Math.floor(face / 2);
				const position = [0, 0, 0];
				const scale = [8.4, 8.4, 8.4];
				position[axis] = face % 2 === 0 ? 4.1 : -4.1;
				scale[axis] = 0.2;
				const matrix = Matrix4.createTranslation(...position);
				matrix.scale(...scale);
				captureRenderer.drawMesh(boxMesh, matrix, { material: new UnlitMaterial({ baseColorFactor: color }), worldOffset: origin });
			});
		};
		const roomProbes = new LightProbeGroup({ minimum: [-2, -2, -2], maximum: [2, 2, 2], spacing: 2 });
		const viewCount = { front: 0, back: 0 };
		const isCaptured = roomProbes.update(renderer, (captureRenderer, view) => {
			viewCount[view.isBackface ? "back" : "front"] += 1;
			drawWalls(captureRenderer);
		});
		const axisList = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
		output.capture = { isCaptured, viewCount, probeList: Array.from({ length: roomProbes.getProbeCount() }, (value, index) => ({ position: roomProbes.getProbePosition(index), isBlocked: roomProbes.isProbeBlocked(index), irradianceList: axisList.map((axis) => roomProbes.getProbeHarmonics(index).readIrradiance(axis)) })) };
		output.betweenList = [[0.7, -1.2, 0.4], [-2, 1.5, 0], [1, 1, 1]].map((position) => ({ position, irradianceList: axisList.map((axis) => roomProbes.readHarmonics(position).readIrradiance(axis)) }));
		lightEnvironment.setLightProbes(roomProbes);
		lightResponse.setLightProbeDiffuse(true);
		const spherePosition = [0.7, -0.9, 0.4];
		const readExpectedSamples = (group, position) => samplePointList.map(({ normal }) => group.readHarmonics(position).readIrradiance(normal));
		output.toon = { sampleList: readSamples(drawSphere(spherePosition)), expectedList: readExpectedSamples(roomProbes, spherePosition) };
		renderer.setLightModel({ isEnergyNormalized: true });
		output.toonEnergyNormalized = { sampleList: readSamples(drawSphere(spherePosition)), expectedList: output.toon.expectedList };
		renderer.setLightModel({ isEnergyNormalized: false });
		roomProbes.setIntensity(0.5);
		output.toonIntensity = { sampleList: readSamples(drawSphere(spherePosition)), expectedList: output.toon.expectedList.map((color) => color.map((value) => value * 0.5)) };
		roomProbes.setIntensity(1);
		output.toonAnchor = { sampleList: readSamples(drawSphere([30, 0, 0], { probeAnchor: spherePosition })), expectedList: output.toon.expectedList };

		// 2. 흰 환경.
		const constantProbes = new LightProbeGroup({ minimum: [-2, -2, -2], maximum: [2, 2, 2], spacing: 4 });
		const constantHarmonics = SphericalHarmonics.createFromFunction(() => [0.5, 1, 2]);
		for (let index = 0; index < constantProbes.getProbeCount(); ++index) {
			constantProbes.setProbeHarmonics(index, constantHarmonics);
		}
		lightEnvironment.setLightProbes(constantProbes);
		output.furnaceList = [];
		for (const metallicFactor of [0, 1]) {
			for (const roughnessFactor of [0, 0.5, 1]) {
				output.furnaceList.push({ metallicFactor, roughnessFactor, sampleList: readSamples(drawSphere([0.3, 0, 0], { material: new LitMaterial({ metallicFactor, roughnessFactor }) })) });
			}
		}

		// 3. 격자 밖.
		renderer.setLight([0, 0, -1], [0, 0, 0], [0.2, 0.4, 0.8], [0.6, 0.2, 0]);
		output.clamped = readSamples(drawSphere([50, 0, 0]));
		constantProbes.setFadeDistance(4);
		output.fadedList = [2, 4, 5, 6, 9].map((x) => ({ x, sampleList: readSamples(drawSphere([x, 0, 0])) }));
		lightResponse.setLightProbeDiffuse(false);
		const plainToonPixels = drawSphere([9, 0, 0]);
		lightEnvironment.setLightProbes(null);
		output.isUnselectedSame = isSamePixels(plainToonPixels, drawSphere([9, 0, 0]));
		const axisData = new Float32Array(64 * 32 * 4);
		for (let row = 0; row < 32; ++row) {
			for (let column = 0; column < 64; ++column) {
				const polar = (row + 0.5) / 32 * Math.PI;
				const azimuth = ((column + 0.5) / 64 - 0.5) * 2 * Math.PI;
				const [x, y, z] = [Math.sin(polar) * Math.sin(azimuth), Math.cos(polar), -Math.sin(polar) * Math.cos(azimuth)];
				axisData.set([1 + 0.5 * x + 0.3 * x * z, 1 + 0.5 * y * z, 1 + 0.4 * z * z - 0.2 * x * y, 1], (row * 64 + column) * 4);
			}
		}
		lightEnvironment.setEnvironmentMap(EnvironmentMap.createFromHdrImage(gl, new HdrImage(64, 32, axisData), { resolution: 16 }));
		lightEnvironment.setEnvironmentRotation(0.8);
		lightEnvironment.setEnvironmentExposure(1.5);
		lightResponse.setEnvironmentDiffuse(true);
		output.environmentToon = readSamples(drawSphere([9, 0, 0]));
		lightEnvironment.setLightProbes(constantProbes);
		lightResponse.setLightProbeDiffuse(true);
		output.fadedToEnvironment = readSamples(drawSphere([9, 0, 0]));
		lightResponse.setLightProbeDiffuse(false);
		lightResponse.setEnvironmentDiffuse(false);
		lightEnvironment.setLightProbes(null);
		lightEnvironment.setEnvironmentMap(null);
		lightEnvironment.setEnvironmentRotation(0);
		lightEnvironment.setEnvironmentExposure(1);
		renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);

		// 4. 막힌 프로브. (x 가 -4 ~ -0.2 인 붉은 방과 0.2 ~ 4 인 푸른 방)
		const createBoxMatrix = (minimum, maximum) => {
			const matrix = Matrix4.createTranslation(...[0, 1, 2].map((axis) => (minimum[axis] + maximum[axis]) / 2));
			matrix.scale(...[0, 1, 2].map((axis) => maximum[axis] - minimum[axis]));
			return matrix;
		};
		const drawTwoRooms = (captureRenderer) => {
			for (const [color, left, right] of [[[1, 0, 0], -4.4, 0], [[0, 0, 1], 0, 4.4]]) {
				const material = new UnlitMaterial({ baseColorFactor: color });
				const outer = color[0] > 0 ? [left, left + 0.4] : [right - 0.4, right];
				const inner = color[0] > 0 ? [-0.2, 0] : [0, 0.2];
				for (const [minimum, maximum] of [[[outer[0], -2.4, -2.4], [outer[1], 2.4, 2.4]], [[inner[0], -2.4, -2.4], [inner[1], 2.4, 2.4]], [[left, -2.4, -2.4], [right, -2, 2.4]], [[left, 2, -2.4], [right, 2.4, 2.4]], [[left, -2.4, -2.4], [right, 2.4, -2]], [[left, -2.4, 2], [right, 2.4, 2.4]]]) {
					captureRenderer.drawMesh(boxMesh, createBoxMatrix(minimum, maximum), { material });
				}
			}
		};
		const readRoomIrradiance = (group, x) => {
			const harmonics = group.readHarmonics([x, 0.2, 0.3]);
			return harmonics !== null ? harmonics.readIrradiance([0, 1, 0]) : null;
		};
		const twoRoomOptions = { minimum: [-3, -1, -1], maximum: [3, 1, 1], spacing: 1 };
		const twoRoomProbes = new LightProbeGroup(twoRoomOptions);
		twoRoomProbes.update(renderer, drawTwoRooms);
		const leakingProbes = new LightProbeGroup({ ...twoRoomOptions, blockedThreshold: 1 });
		let leakingViewCount = 0;
		leakingProbes.update(renderer, (captureRenderer) => {
			leakingViewCount += 1;
			drawTwoRooms(captureRenderer);
		});
		output.blocked = {
			positionList: Array.from({ length: twoRoomProbes.getProbeCount() }, (value, index) => index).filter((index) => twoRoomProbes.isProbeBlocked(index)).map((index) => twoRoomProbes.getProbePosition(index)),
			probeCount: twoRoomProbes.getProbeCount(), leakingViewCount,
			colorList: [-2.5, -0.9, -0.3, 0.3, 0.9, 2.5].map((x) => readRoomIrradiance(twoRoomProbes, x)), wall: readRoomIrradiance(twoRoomProbes, 0), leaking: readRoomIrradiance(leakingProbes, -0.3),
		};

		// 5. 켜지 않은 장면.
		renderer.setLight([-0.3, -0.5, -1], [1.2, 1.1, 0.9], [0.3, 0.35, 0.4], [0.1, 0.1, 0.1]);
		const litMaterial = new LitMaterial({ baseColorFactor: [0.9, 0.5, 0.2], metallicFactor: 0.2, roughnessFactor: 0.5 });
		const drawMixed = (material) => {
			const queue = new DrawQueue3D();
			queue.addMesh(boxMesh, Matrix4.createTranslation(-0.6, 0, 0), { tintColor: [1, 0.8, 0.6, 1] });
			queue.addMesh(boxMesh, Matrix4.createTranslation(0.6, 0, 0), { material });
			bindTarget();
			queue.drawWithMatrices(renderer, createView([0, 0, 0]), projectionMatrix);
			return readTarget();
		};
		const plainPixels = drawMixed(litMaterial);
		lightEnvironment.setLightProbes(roomProbes);
		output.isLitChanged = !isSamePixels(plainPixels, drawMixed(litMaterial));
		litMaterial.setReceivesIndirect(IndirectSource.hemisphere);
		output.isHemisphereSame = isSamePixels(plainPixels, drawMixed(litMaterial));
		litMaterial.setReceivesIndirect(IndirectSource.environment);
		output.isEnvironmentSame = isSamePixels(plainPixels, drawMixed(litMaterial));
		litMaterial.setReceivesIndirect(IndirectSource.auto);
		lightEnvironment.setLightProbes(null);
		output.isPlainSame = isSamePixels(plainPixels, drawMixed(litMaterial));
		renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);

		// 6. 나눠 찍기와 되먹임. (찍는 방 안의 흰 Lit 상자는 이 무리를 받지 않아 검다, 다시 찍어도 같다)
		const slicedProbes = new LightProbeGroup({ minimum: [-1, 0, 0], maximum: [1, 0, 0], spacing: 1 });
		lightEnvironment.setLightProbes(slicedProbes);
		const whiteMaterial = new LitMaterial({ metallicFactor: 0, roughnessFactor: 1 });
		const drawRoomWithBox = (captureRenderer) => {
			drawWalls(captureRenderer);
			captureRenderer.drawMesh(boxMesh, Matrix4.createTranslation(0, -2, 0), { material: whiteMaterial });
		};
		output.slicedList = [];
		while (output.slicedList.length < 10 && !slicedProbes.update(renderer, drawRoomWithBox, 10)) {
			output.slicedList.push([slicedProbes.isReady(), slicedProbes.getProbeHarmonics(0) !== null, slicedProbes.getProbeHarmonics(1) !== null]);
		}
		const firstCoefficients = Array.from(slicedProbes.getProbeHarmonics(1).getCoefficients());
		slicedProbes.requestCapture();
		output.isRecapturePending = !slicedProbes.isReady() && slicedProbes.getProbeHarmonics(1) !== null;
		slicedProbes.update(renderer, drawRoomWithBox);
		output.isRecaptureSame = slicedProbes.getProbeHarmonics(1).getCoefficients().every((value, index) => value === firstCoefficients[index]);

		// 자동 인스턴싱. (자리마다 빛이 달라 묶지 않는다, 프로브를 받지 않는 재질은 묶는다)
		lightEnvironment.setLightProbes(roomProbes);
		const drawRow = (material) => {
			const queue = new DrawQueue3D();
			[-1.5, -0.5, 0.5, 1.5].forEach((x) => queue.addMesh(boxMesh, Matrix4.createTranslation(x, 0, 0), { material }));
			bindTarget();
			queue.drawWithMatrices(renderer, createView([0, 0, 0]), projectionMatrix);
			return renderer.getFrameStatistics().drawCallCount;
		};
		output.batch = [drawRow(whiteMaterial)];
		whiteMaterial.setReceivesIndirect(IndirectSource.environment);
		output.batch.push(drawRow(whiteMaterial));
		whiteMaterial.setReceivesIndirect(IndirectSource.auto);
		lightResponse.setLightProbeDiffuse(true);
		output.batch.push(drawRow(null));
		lightResponse.setLightProbeDiffuse(false);
		output.batch.push(drawRow(null));

		// 카메라 상대 렌더링. (원점과 먼 자리에서 찍고 그린 것이 같다)
		const drawFarProbe = (origin) => {
			const group = new LightProbeGroup({ minimum: origin.map((value) => value - 2), maximum: origin.map((value) => value + 2), spacing: 2 });
			group.update(renderer, (captureRenderer) => drawWalls(captureRenderer, origin));
			lightEnvironment.setLightProbes(group);
			bindTarget();
			renderer.beginFrameWithMatrices(createView(origin), projectionMatrix);
			renderer.drawMesh(sphereMesh, Matrix4.createTranslation(0.5, 0, 0), { material: whiteMaterial, worldOffset: origin });
			renderer.endFrame();
			return readTarget();
		};
		renderer.setCameraRelativeRendering(true);
		const nearPixels = drawFarProbe([0, 0, 0]);
		const farPixels = drawFarProbe([4000000, 1000000, -8000000]);
		output.farDifference = nearPixels.reduce((maximum, value, index) => Math.max(maximum, Math.abs(value - farPixels[index])), 0);
		renderer.setCameraRelativeRendering(false);

		// 반사 프로브와 같이. (바탕빛은 라이트 프로브의 한 색, 반사는 반사 프로브의 한 색: 흰 금속은 반사만, 흰 비금속은 둘을 나눠 받는다)
		const reflectionProbes = new ReflectionProbeGroup(gl, { resolution: 16 });
		const reflectionProbe = reflectionProbes.addProbe({ position: [0, 0, 0], minimum: [-3, -3, -3], maximum: [3, 3, 3], blendDistance: 0, isBoxProjected: false });
		reflectionProbes.setProbeFaces(reflectionProbe, [0, 1, 2, 3, 4, 5].map(() => new Float32Array([0.5, 1, 2, 1])), 1);
		lightEnvironment.setLightProbes(constantProbes);
		lightEnvironment.setReflectionProbes(reflectionProbes);
		output.combinedList = [0, 1].map((metallicFactor) => readSamples(drawSphere([0.3, 0, 0], { material: new LitMaterial({ metallicFactor, roughnessFactor: 0.5 }) })));
		// 구역 밖에서 섞는 품질이면 남은 몫은 라이트 프로브의 반사 방향 빛.
		constantProbes.setFadeDistance(Infinity);
		output.outsideCombined = readSamples(drawSphere([3, 0, 0], { material: new LitMaterial({ metallicFactor: 1, roughnessFactor: 0.5 }) }));
		output.combinedError = gl.getError();
		lightEnvironment.setReflectionProbes(null);

		// 스킨 모형.
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const fox = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", skinnedRenderer);
		fox.update(0);
		skinnedRenderer.setFogRange(3000, 8000);
		skinnedRenderer.getLightEnvironment().setLight([-0.45, -0.76, -0.47], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		for (let drawableIndex = 0; drawableIndex < fox.getDrawableList().length; ++drawableIndex) {
			fox.setMaterial(drawableIndex, new LitMaterial({ metallicFactor: 0, roughnessFactor: 0.6 }));
		}
		skinnedRenderer.getLightEnvironment().setLightProbes(constantProbes);
		const foxMatrix = Matrix4.createPerspective(Math.PI / 3, 1, 0.1, 2000);
		foxMatrix.multiply(Matrix4.createLookAt(Vector3.create(110, 50, 0), Vector3.create(0, 40, 0), Vector3.up()));
		bindTarget();
		gl.enable(gl.DEPTH_TEST);
		skinnedRenderer.draw(fox, foxMatrix.getElements(), Matrix4.createIdentity().getElements(), 110, 50, 0);
		const foxPixels = readTarget();
		output.fox = { count: 0, minimum: Infinity, maximum: -Infinity };
		for (let index = 0; index < foxPixels.length; index += 4) {
			if (foxPixels[index + 2] > 0) {
				output.fox.count += 1;
				output.fox.minimum = Math.min(output.fox.minimum, foxPixels[index + 2] / 2);
				output.fox.maximum = Math.max(output.fox.maximum, foxPixels[index + 2] / 2);
			}
		}

		// 확인용 모형.
		output.debugVertexCount = twoRoomProbes.createDebugArrays(0.1).vertexData.length > 0;

		// 7. 물체 200 개의 CPU 시간. (한 프레임의 그리기 부름, 반사 프로브 여덟과 라이트 프로브)
		const manyProbes = new ReflectionProbeGroup(gl, { resolution: 16 });
		for (let index = 0; index < 8; ++index) {
			const x = -8 + index * 2;
			const probe = manyProbes.addProbe({ position: [x + 1, 0, 0], minimum: [x - 0.5, -3, -3], maximum: [x + 2.5, 3, 3], blendDistance: 0.5 });
			manyProbes.setProbeFaces(probe, [0, 1, 2, 3, 4, 5].map(() => new Float32Array([1, 1, 1, 1])), 1);
		}
		const matrixList = Array.from({ length: 200 }, (value, index) => Matrix4.createTranslation(-8 + index * 0.08, (index % 7) * 0.2 - 0.6, (index % 5) * 0.2));
		const measure = () => {
			const timeList = [];
			for (let frame = 0; frame < 60; ++frame) {
				bindTarget();
				renderer.beginFrameWithMatrices(createView([0, 0, 0]), Matrix4.createOrthographic(-9, 9, -9, 9, 0.1, 20));
				const startTime = performance.now();
				for (const matrix of matrixList) {
					renderer.drawMesh(boxMesh, matrix, { material: litMaterial });
				}
				timeList.push(performance.now() - startTime);
				renderer.endFrame();
			}
			return timeList.sort((a, b) => a - b)[30];
		};
		lightEnvironment.setLightProbes(null);
		const plainTime = measure();
		lightEnvironment.setLightProbes(roomProbes);
		const lightProbeTime = measure();
		lightEnvironment.setReflectionProbes(manyProbes);
		const bothTime = measure();
		lightEnvironment.setLightProbes(null);
		const reflectionProbeTime = measure();
		output.timeList = { plainTime, lightProbeTime, reflectionProbeTime, bothTime };
		lightEnvironment.setReflectionProbes(null);

		// 지우기. (받던 장면은 장면의 바탕빛으로)
		lightEnvironment.setLightProbes(roomProbes);
		roomProbes.destroy();
		lightEnvironment.setReflectionProbes(null);
		output.destroyed = readPixel(drawSphere([0, 0, 0], { material: whiteMaterial }), 64, 64);
		renderer.destroy();
		output.error = gl.getError();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

const AXIS_LIST = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const WALL_COLOR_LIST = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1]];

//==============================================================================
// 한 변 8 의 방 안 position 에서 direction 쪽 벽의 색.
//==============================================================================
function readWallColor(position, direction) {
	let distance = Infinity;
	let face = 0;
	for (let axis = 0; axis < 3; axis++) {
		if (Math.abs(direction[axis]) > 1e-9) {
			const axisDistance = ((direction[axis] > 0 ? 4 : -4) - position[axis]) / direction[axis];
			if (axisDistance < distance) {
				distance = axisDistance;
				face = axis * 2 + (direction[axis] > 0 ? 0 : 1);
			}
		}
	}
	return WALL_COLOR_LIST[face];
}

function readExpectedHarmonics(position) {
	return SphericalHarmonics.createFromFunction((direction) => readWallColor(position, direction), 512, 256);
}

//==============================================================================
// 화소 목록이 기준에 닿는지. (절대 차이, 가장 큰 차이를 돌려준다)
//==============================================================================
function checkSamples(sampleList, readExpected, tolerance, message) {
	let maximumError = 0;
	sampleList.forEach((sample, index) => {
		const expected = readExpected(sample, index);
		for (let channel = 0; channel < 3; channel++) {
			const difference = Math.abs(sample.color[channel] - expected[channel]);
			maximumError = Math.max(maximumError, difference);
			check(difference <= tolerance, message + " (" + sample.color.join(", ") + " 기대 " + expected.join(", ") + ", 노멀 " + sample.normal.join(", ") + ")");
		}
	});
	return maximumError;
}

function checkColor(color, expected, tolerance, message) {
	expected.forEach((value, channel) => checkNear(color[channel], value, tolerance, message + " " + "rgb"[channel]));
}

checkEqual(result.error, 0, "GL 오류 없음");
checkEqual(result.combinedError, 0, "두 프로브를 같이 받는 그리기의 GL 오류 없음");
checkEqual(pageErrorList.join("\n"), "", "페이지 오류 없음");

// 1. 찍기.
check(result.capture.isCaptured, "한 번에 다 찍는다");
checkEqual(result.capture.viewCount.front + "," + result.capture.viewCount.back, 27 * 6 + "," + 27 * 6, "프로브마다 앞면 여섯과 뒷면 여섯");
let captureError = 0;
const expectedProbeList = [];
for (const { position, isBlocked, irradianceList } of result.capture.probeList) {
	check(!isBlocked, "방 안의 프로브는 막히지 않았다 " + position);
	const harmonics = readExpectedHarmonics(position);
	expectedProbeList.push({ position, harmonics });
	irradianceList.forEach((color, axisIndex) => {
		const expected = harmonics.readIrradiance(AXIS_LIST[axisIndex]);
		for (let channel = 0; channel < 3; channel++) {
			captureError = Math.max(captureError, Math.abs(color[channel] - expected[channel]));
			check(Math.abs(color[channel] - expected[channel]) < 0.015, "프로브 " + position + " 의 " + AXIS_LIST[axisIndex] + " 쪽 바탕빛 (" + color + " 기대 " + expected + ")");
		}
	});
}
console.log("찍은 바탕빛과 광선으로 셈한 것의 가장 큰 차이 " + captureError.toFixed(4));
for (const { position, irradianceList } of result.betweenList) {
	irradianceList.forEach((color, axisIndex) => {
		const expected = [0, 0, 0];
		for (const probe of expectedProbeList) {
			const weight = [0, 1, 2].reduce((product, axis) => product * Math.max(0, 1 - Math.abs(position[axis] - probe.position[axis]) / 2), 1);
			if (weight > 0) {
				probe.harmonics.readIrradiance(AXIS_LIST[axisIndex]).forEach((value, channel) => {
					expected[channel] += value * weight;
				});
			}
		}
		checkColor(color, expected, 0.015, "격자 사이 " + position + " 의 3 선형");
	});
}
for (const [name, tolerance] of [["toon", 0.004], ["toonEnergyNormalized", 0.004], ["toonIntensity", 0.004], ["toonAnchor", 0.004]]) {
	const maximumError = checkSamples(result[name].sampleList, (sample, index) => result[name].expectedList[index], tolerance, "툰의 라이트 프로브 바탕빛 " + name);
	console.log("툰의 라이트 프로브 " + name + ": 가장 큰 차이 " + maximumError.toFixed(4));
}

// 2. 흰 환경.
for (const { metallicFactor, roughnessFactor, sampleList } of result.furnaceList) {
	checkSamples(sampleList.map(({ normal, color }) => ({ normal, color: [color[0] / 0.5, color[1], color[2] / 2] })), () => [1, 1, 1], 0.01, "한 색 프로브의 흰 재질 (금속 " + metallicFactor + ", 거칠기 " + roughnessFactor + ")");
}

// 3. 격자 밖.
const readHemisphere = ({ normal }) => [0.6, 0.2, 0].map((ground, channel) => ground + ([0.2, 0.4, 0.8][channel] - ground) * (normal[1] * 0.5 + 0.5));
checkSamples(result.clamped, () => [0.5, 1, 2], 0.01, "격자 밖은 가장 가까운 격자 끝");
for (const { x, sampleList } of result.fadedList) {
	const share = Math.max(0, 1 - Math.max(0, x - 2) / 4);
	checkSamples(sampleList, (sample) => readHemisphere(sample).map((value, channel) => value * (1 - share) + [0.5, 1, 2][channel] * share), 0.01, "격자에서 " + (x - 2) + " 떨어진 자리");
}
check(result.isUnselectedSame, "고르지 않은 툰은 프로브를 건 장면에서도 바이트까지 같다");
console.log("옅어진 뒤의 바탕빛과 환경맵 바탕빛의 가장 큰 차이 " + checkSamples(result.fadedToEnvironment, (sample, index) => result.environmentToon[index].color, 0.002, "격자에서 멀면 돌리고 노출을 건 환경맵").toFixed(5));

// 4. 막힌 프로브.
checkEqual(result.blocked.probeCount, 7 * 3 * 3, "두 방의 프로브 수");
checkEqual(result.blocked.positionList.length, 9, "막힌 프로브 수 " + JSON.stringify(result.blocked.positionList));
check(result.blocked.positionList.every(([x]) => Math.abs(x) < 0.001), "벽 속의 프로브만 막혔다");
result.blocked.colorList.forEach((color, index) => checkColor(color, index < 3 ? [1, 0, 0] : [0, 0, 1], 0.02, "제 방의 빛만 받는다 " + index));
check(result.blocked.wall === null, "벽 속은 섞을 프로브가 없다");
checkEqual(result.blocked.leakingViewCount, 7 * 3 * 3 * 6, "거르지 않으면 뒷면을 그리지 않는다");
check(result.blocked.leaking[2] > 0.2, "거르지 않으면 푸른 방의 빛이 벽 너머로 샌다 " + result.blocked.leaking);

// 5. 켜지 않은 장면.
check(result.isLitChanged, "프로브를 걸면 Lit 이 달라진다");
check(result.isHemisphereSame, "반구를 고른 재질은 바이트까지 같다");
check(result.isEnvironmentSame, "환경을 고른 재질은 바이트까지 같다");
check(result.isPlainSame, "프로브를 걸었다 뺀 장면이 바이트까지 같다");

// 6. 그 밖.
checkEqual(JSON.stringify(result.slicedList), "[[false,false,false],[false,true,false],[false,true,true]]", "열 걸음씩 나눠 찍기 (프로브 셋, 열두 걸음씩)");
check(result.isRecapturePending, "다시 찍는 동안에는 앞의 값");
check(result.isRecaptureSame, "다시 찍어도 비트까지 같다");
checkEqual(result.batch.join(","), "4,1,4,1", "라이트 프로브를 받는 그리기는 묶지 않는다");
console.log("먼 자리에서 찍고 그린 것의 가장 큰 차이 " + result.farDifference.toFixed(6));
check(result.farDifference < 0.001, "카메라 상대 렌더링에서 먼 자리도 원점과 같다 " + result.farDifference);
for (const sampleList of [...result.combinedList, result.outsideCombined]) {
	checkSamples(sampleList.map(({ normal, color }) => ({ normal, color: [color[0] / 0.5, color[1], color[2] / 2] })), () => [1, 1, 1], 0.012, "두 프로브를 같이 받는 흰 재질");
}
check(result.fox.count > 1000 && result.fox.minimum > 0.97 && result.fox.maximum < 1.03, "스킨 모형도 라이트 프로브를 받는다 " + JSON.stringify(result.fox));
check(result.debugVertexCount, "확인용 모형");
checkColor(result.destroyed, [0, 0, 0], 0.001, "지운 무리는 받지 않는다");

// 7. CPU 시간.
const { plainTime, lightProbeTime, reflectionProbeTime, bothTime } = result.timeList;
console.log("물체 200 개의 그리기 부름 (한 프레임의 가운데 값): 프로브 없음 " + plainTime.toFixed(2) + " ms, 라이트 프로브 " + lightProbeTime.toFixed(2) + " ms, 반사 프로브 여덟 " + reflectionProbeTime.toFixed(2) + " ms, 둘 다 " + bothTime.toFixed(2) + " ms");

finish("lightprobechrome");
