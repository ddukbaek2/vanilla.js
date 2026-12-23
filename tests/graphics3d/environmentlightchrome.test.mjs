//==============================================================================
// 환경광, 환경 반사, 배경 하늘의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/environmentlightchrome.test.mjs)
// - 128 x 128 의 RGBA16F 판에 HDR 출력(선형 값 그대로)으로 그린다. 공은 반지름 1 이고 카메라는 +z 에서 -z 를 보는 직교(반 너비 1.2)라 화소의 노멀이 (x, y, sqrt(1 - x^2 - y^2)), 시선이 (0, 0, 1) 이다.
//   환경은 코드로 지은 정거 원통 .hdr 그림이나 절차 하늘이다. 해와 하늘과 땅 반구는 0 으로 두고 환경만 본다.
// - 1. 흰 환경(furnace): 흰 금속과 흰 비금속 x 거칠기 다섯의 공이 환경과 같은 밝기다. (0.99 ~ 1.01, 가장자리 반지름 0.95 까지)
// - 2. 툰의 환경 바탕빛: 축마다 변하는 환경에서 화소마다 식의 답(1 + a / 3)과 같다. 고르지 않으면 반구 그대로다.
// - 3. Lit 의 환경 간접광: 화소마다 CPU 가 셈한 것(확산, 거칠기마다 GGX 로 모은 반사, 여러 번 튕김)과 견준다. 거칠기 0 은 환경의 반사 방향 색이다. 반사를 끈 길, 반구와 반사를 섞은 길, 돌림과 노출과 반사 세기, 빛 꼴 ÷π 도 같은 셈이다.
// - 4. 배경 하늘: 카메라 여섯 벌(앞, 옆, 위, 아래, 기울임, 직교)의 화소가 그 광선 방향의 환경 색이다. 여섯 장의 큐브는 면마다의 색과 앞면과 옆면의 귀퉁이가 바로 보인다. 흐림 1 은 거칠기 1 로 모은 색이다.
// - 5. 절차 하늘: 배경의 가장 밝은 화소가 해 자리이고(환경을 돌려도), 화소가 CPU 의 하늘 색과 같다. 거울 공은 해 원반을 뺀 하늘을 비춘다.
// - 6. 그리기 줄: 하늘은 불투명한 상자에 가리고 비치는 판 뒤에 섞이며, 카메라 상대 렌더링에서 먼 자리도 원점과 같은 하늘이다.
// - 7. 켜지 않은 장면: 환경맵을 걸었다 뺀 장면이 걸기 전과 바이트까지 같고, 고르지 않은 툰은 환경맵을 건 동안에도 바이트까지 같다.
// - 8. 나눠 짓기, 품질 단계(낮음은 반사를 짓지 않음, 단계를 올리면 큐브를 다시 지음), 보통 그림과 여섯 장의 바탕빛, 샘플러 한도, 미리 짓기, 스킨 모형.
// - 러스트 판(vanilla-engine) tests/environmentlight.rs 가 같은 장면과 같은 기준이다.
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
		response.end("<!doctype html><title>environmentlight</title><body><canvas id=\"canvas\" width=\"128\" height=\"128\"></canvas></body>");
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
		const { ToonRenderer, LitMaterial, MeshBuilder, DrawQueue3D, EnvironmentMap, HdrImage, IndirectMode, IndirectSource, ProceduralSky, QualityItem, QualityLevel, QualitySettings, SkinnedModel, SkinnedModelRenderer, UnlitMaterial, createBoxGeometry, createSphereGeometry, Matrix4, Vector3 } = await import("/import.js");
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
		const lightResponse = renderer.getLightSet().getLightResponse();
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(1, 128, 96), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		const boxBuilder = new MeshBuilder();
		boxBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const boxMesh = renderer.createMesh(boxBuilder.readArrays());
		const sphereViewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const sphereProjectionMatrix = Matrix4.createOrthographic(-1.2, 1.2, -1.2, 1.2, 0.1, 20);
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
		const drawFrame = (viewMatrix, projectionMatrix, callback) => {
			bindTarget();
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			callback();
			renderer.endFrame();
			return readTarget();
		};
		const drawSphere = (options) => drawFrame(sphereViewMatrix, sphereProjectionMatrix, () => renderer.drawMesh(sphereMesh, Matrix4.createIdentity(), options));
		const readPixel = (pixels, column, row) => Array.from(pixels.slice((row * SIZE + column) * 4, (row * SIZE + column) * 4 + 3));
		// 공의 화소 자리. (격자, 가장자리 반지름 0.9 안)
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
		const createHdr = (readColor, width, height) => {
			const data = new Float32Array(width * height * 4);
			for (let row = 0; row < height; ++row) {
				for (let column = 0; column < width; ++column) {
					const polar = (row + 0.5) / height * Math.PI;
					const azimuth = ((column + 0.5) / width - 0.5) * 2 * Math.PI;
					data.set([...readColor([Math.sin(polar) * Math.sin(azimuth), Math.cos(polar), -Math.sin(polar) * Math.cos(azimuth)]), 1], (row * width + column) * 4);
				}
			}
			return new HdrImage(width, height, data);
		};
		const isSamePixels = (first, second) => first.every((value, index) => Object.is(value, second[index]));
		const output = { furnaceList: [], litList: [], skyList: [], cubeSkyList: [] };

		// 1. 흰 환경.
		const furnaceMap = EnvironmentMap.createFromHdrImage(gl, createHdr(() => [0.5, 1, 2], 32, 16));
		lightEnvironment.setEnvironmentMap(furnaceMap);
		for (const metallic of [0, 1]) {
			for (const roughness of [0, 0.25, 0.5, 0.75, 1]) {
				const pixels = drawSphere({ material: new LitMaterial({ metallicFactor: metallic, roughnessFactor: roughness }) });
				let minimum = Infinity;
				let maximum = -Infinity;
				for (let row = 0; row < SIZE; ++row) {
					for (let column = 0; column < SIZE; ++column) {
						const x = ((column + 0.5) / SIZE * 2 - 1) * 1.2;
						const y = ((row + 0.5) / SIZE * 2 - 1) * 1.2;
						if (x * x + y * y > 0.9025) {
							continue;
						}
						readPixel(pixels, column, row).forEach((value, channel) => {
							const ratio = value / [0.5, 1, 2][channel];
							minimum = Math.min(minimum, ratio);
							maximum = Math.max(maximum, ratio);
						});
					}
				}
				output.furnaceList.push({ metallic, roughness, minimum, maximum });
			}
		}

		// 2. 툰의 환경 바탕빛. (환경의 색은 축마다 1 + 0.5 a)
		const axisMap = EnvironmentMap.createFromHdrImage(gl, createHdr(([x, y, z]) => [1 + 0.5 * x, 1 + 0.5 * y, 1 + 0.5 * z], 256, 128));
		lightEnvironment.setEnvironmentMap(axisMap);
		renderer.setLight([0, 0, -1], [0, 0, 0], [0.25, 0.25, 0.25], [0.25, 0.25, 0.25]);
		output.toonPlain = readSamples(drawSphere({}));
		lightResponse.setEnvironmentDiffuse(true);
		drawSphere({});
		output.toonEnvironment = readSamples(drawSphere({}));
		renderer.setLightModel({ isEnergyNormalized: true });
		output.toonEnergyNormalized = readSamples(drawSphere({}));
		renderer.setLightModel({ isEnergyNormalized: false });
		lightResponse.setEnvironmentDiffuse(false);

		// 3. Lit 의 환경 간접광.
		const addLitCase = (name, values, setup = {}) => {
			lightEnvironment.setEnvironmentRotation(setup.rotation ?? 0);
			lightEnvironment.setEnvironmentExposure(setup.exposure ?? 1);
			lightEnvironment.setReflectionIntensity(setup.reflectionIntensity ?? 1);
			lightEnvironment.setReflectionEnabled(setup.isReflectionEnabled ?? true);
			lightEnvironment.setIndirectMode(setup.isHemisphere === true ? IndirectMode.hemisphere : IndirectMode.sphericalHarmonics);
			renderer.setLightModel({ isEnergyNormalized: setup.isEnergyNormalized === true });
			const material = new LitMaterial(values);
			if (setup.isMaterialHemisphere === true) {
				material.setReceivesIndirect(IndirectSource.hemisphere);
			}
			output.litList.push({ name, values, setup, sampleList: readSamples(drawSphere({ material })) });
		};
		for (const metallicFactor of [0, 1]) {
			for (const roughnessFactor of [0, 0.3, 0.6, 1]) {
				addLitCase("금속 " + metallicFactor + " 거칠기 " + roughnessFactor, { baseColorFactor: [0.9, 0.5, 0.2], metallicFactor, roughnessFactor });
			}
		}
		const mixedValues = { baseColorFactor: [0.9, 0.5, 0.2], metallicFactor: 0.5, roughnessFactor: 0.4 };
		addLitCase("반사 끔", mixedValues, { isReflectionEnabled: false, reflectionIntensity: 0.7 });
		addLitCase("반구와 반사", mixedValues, { isHemisphere: true });
		addLitCase("재질이 고른 반구", mixedValues, { isMaterialHemisphere: true });
		addLitCase("반구와 반사 ÷π", mixedValues, { isHemisphere: true, isEnergyNormalized: true });
		addLitCase("돌림", mixedValues, { rotation: Math.PI / 2 });
		addLitCase("돌림과 노출과 세기", mixedValues, { rotation: -0.6, exposure: 1.7, reflectionIntensity: 0.4 });
		addLitCase("빛 꼴 ÷π", mixedValues, { isEnergyNormalized: true });
		addLitCase("처음 값", mixedValues);
		renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);

		// 4. 배경 하늘.
		lightEnvironment.setSkyVisible(true);
		const skyProjectionMatrix = Matrix4.createPerspective(Math.PI / 3, 1, 0.1, 50);
		const drawSky = (viewMatrix, projectionMatrix = skyProjectionMatrix) => drawFrame(viewMatrix, projectionMatrix, () => renderer.drawSky());
		const skyPointList = [[64, 64], [4, 4], [123, 4], [4, 123], [100, 40]];
		// 화소의 광선 방향. (눈, 바라보는 쪽, 위 → 보기 틀의 축)
		const readRay = (forward, up, [column, row], isOrthographic) => {
			const normalize = (vector) => vector.map((value) => value / Math.hypot(...vector));
			const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
			const front = normalize(forward);
			const right = normalize(cross(front, up));
			const top = cross(right, front);
			const scale = isOrthographic ? 0 : Math.tan(Math.PI / 6);
			const horizontal = ((column + 0.5) / SIZE * 2 - 1) * scale;
			const vertical = ((row + 0.5) / SIZE * 2 - 1) * scale;
			return normalize([0, 1, 2].map((axis) => front[axis] + right[axis] * horizontal + top[axis] * vertical));
		};
		const addSkyCase = (list, name, forward, up, isOrthographic = false) => {
			const eye = [3, -2, 7];
			const viewMatrix = Matrix4.createLookAt(Vector3.create(...eye), Vector3.create(eye[0] + forward[0], eye[1] + forward[1], eye[2] + forward[2]), Vector3.create(...up));
			const pixels = drawSky(viewMatrix, isOrthographic ? sphereProjectionMatrix : skyProjectionMatrix);
			list.push({ name, sampleList: skyPointList.map((point) => ({ direction: readRay(forward, up, point, isOrthographic), color: readPixel(pixels, point[0], point[1]) })) });
		};
		addSkyCase(output.skyList, "앞", [0, 0, -1], [0, 1, 0]);
		addSkyCase(output.skyList, "오른쪽", [1, 0, 0], [0, 1, 0]);
		addSkyCase(output.skyList, "위", [0, 1, 0], [0, 0, 1]);
		addSkyCase(output.skyList, "아래", [0, -1, 0], [0, 0, -1]);
		addSkyCase(output.skyList, "기울임", [-0.6, 0.3, 0.8], [0.4, 1, 0.1]);
		addSkyCase(output.skyList, "직교", [-0.6, 0.3, 0.8], [0, 1, 0], true);
		lightEnvironment.setEnvironmentRotation(0.8);
		lightEnvironment.setEnvironmentExposure(1.5);
		output.rotatedSkyList = [];
		addSkyCase(output.rotatedSkyList, "돌림과 노출", [0.5, 0.2, -1], [0, 1, 0]);
		lightEnvironment.setEnvironmentRotation(0);
		lightEnvironment.setEnvironmentExposure(1);
		lightEnvironment.setSkyBlur(1);
		output.blurredSkyList = [];
		addSkyCase(output.blurredSkyList, "흐림", [0.5, 0.2, -1], [0, 1, 0]);
		lightEnvironment.setSkyBlur(0);
		const createFace = (topLeft, topRight, bottomLeft, bottomRight) => {
			const data = new Uint8Array(16 * 16 * 4);
			for (let row = 0; row < 16; ++row) {
				for (let column = 0; column < 16; ++column) {
					const color = row < 8 ? (column < 8 ? topLeft : topRight) : (column < 8 ? bottomLeft : bottomRight);
					data.set([...color, 255], (row * 16 + column) * 4);
				}
			}
			return { width: 16, height: 16, data };
		};
		const RED = [255, 0, 0];
		const GREEN = [0, 255, 0];
		const BLUE = [0, 0, 255];
		const WHITE = [255, 255, 255];
		const GRAY = [188, 188, 188];
		const solidFace = (color) => createFace(color, color, color, color);
		const cubeMap = EnvironmentMap.createFromCubeImages(gl, [createFace(BLUE, RED, WHITE, GREEN), solidFace([255, 255, 0]), createFace(RED, RED, GREEN, GREEN), solidFace([255, 0, 255]), createFace(RED, GREEN, BLUE, WHITE), solidFace([0, 255, 255])], { resolution: 32 });
		lightEnvironment.setEnvironmentMap(cubeMap);
		const addCubeSky = (name, forward, up) => {
			const pixels = drawSky(Matrix4.createLookAt(Vector3.create(0, 0, 0), Vector3.create(...forward), Vector3.create(...up)));
			output.cubeSkyList.push({ name, topLeft: readPixel(pixels, 40, 88), topRight: readPixel(pixels, 88, 88), bottomLeft: readPixel(pixels, 40, 40), bottomRight: readPixel(pixels, 88, 40) });
		};
		addCubeSky("앞", [0, 0, -1], [0, 1, 0]);
		addCubeSky("오른쪽", [1, 0, 0], [0, 1, 0]);
		addCubeSky("위", [0, 1, 0], [0, 0, 1]);
		addCubeSky("왼쪽", [-1, 0, 0], [0, 1, 0]);
		addCubeSky("아래", [0, -1, 0], [0, 0, -1]);
		addCubeSky("뒤", [0, 0, 1], [0, 1, 0]);
		const grayCubeMap = EnvironmentMap.createFromCubeImages(gl, [0, 1, 2, 3, 4, 5].map(() => solidFace(GRAY)), { resolution: 32 });
		grayCubeMap.build();
		const grayImageMap = EnvironmentMap.createFromImage(gl, solidFace(GRAY), { resolution: 32 });
		grayImageMap.build();
		output.grayList = [grayCubeMap, grayImageMap].map((map) => map.getSphericalHarmonics().readIrradiance([0.6, 0, 0.8]));
		cubeMap.build();
		output.cubeIrradiance = { left: cubeMap.getSphericalHarmonics().readIrradiance([-1, 0, 0]), back: cubeMap.getSphericalHarmonics().readIrradiance([0, 0, 1]) };

		// 5. 절차 하늘.
		const sky = new ProceduralSky();
		const skyMap = EnvironmentMap.createFromSky(gl, sky);
		lightEnvironment.setEnvironmentMap(skyMap);
		output.sunList = [];
		for (const rotation of [0, 1.1]) {
			lightEnvironment.setEnvironmentRotation(rotation);
			lightEnvironment.setSunDirection([0.35, -0.5, 0.8]);
			const forward = [-0.1, 0.35, -0.9];
			const pixels = drawSky(Matrix4.createLookAt(Vector3.create(0, 0, 0), Vector3.create(...forward), Vector3.create(0, 1, 0)));
			let brightest = 0;
			let sumX = 0;
			let sumY = 0;
			let count = 0;
			for (let row = 0; row < SIZE; ++row) {
				for (let column = 0; column < SIZE; ++column) {
					const value = pixels[(row * SIZE + column) * 4];
					brightest = Math.max(brightest, value);
					if (value > 10) {
						sumX += column + 0.5;
						sumY += row + 0.5;
						count += 1;
					}
				}
			}
			const length = Math.hypot(0.35, 0.5, 0.8);
			const toSun = [-0.35 / length, 0.5 / length, -0.8 / length];
			// 해 쪽 광선이 닿는 화소. (화면 가운데 광선과 오른쪽, 위로 한 칸 옮긴 광선을 바라보는 쪽 성분으로 나눈 것이 화면의 축)
			const frontLength = Math.hypot(...forward);
			const front = forward.map((value) => value / frontLength);
			const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
			const right = [-front[2], 0, front[0]].map((value) => value / Math.hypot(front[0], front[2]));
			const top = [right[1] * front[2] - right[2] * front[1], right[2] * front[0] - right[0] * front[2], right[0] * front[1] - right[1] * front[0]];
			const screenScale = dot(toSun, front) * Math.tan(Math.PI / 6);
			const clip = { x: dot(toSun, right) / screenScale, y: dot(toSun, top) / screenScale };
			// 하늘 공간의 방향은 월드를 거꾸로 돌린 것이다.
			const readSkyDirection = ([x, y, z]) => [x * Math.cos(rotation) - z * Math.sin(rotation), y, x * Math.sin(rotation) + z * Math.cos(rotation)];
			output.sunList.push({
				rotation, brightest, count, center: [sumX / count, sumY / count], expectedCenter: [(clip.x * 0.5 + 0.5) * SIZE, (clip.y * 0.5 + 0.5) * SIZE],
				sampleList: skyPointList.concat([[30, 100], [110, 90]]).map((point) => ({ expected: sky.readRadiance(readSkyDirection(readRay(forward, [0, 1, 0], point, false)), true), color: readPixel(pixels, point[0], point[1]) })),
			});
		}
		lightEnvironment.setEnvironmentRotation(0);
		lightEnvironment.setSunDirection([0.35, -0.5, 0.8]);
		const mirrorPixels = drawSphere({ material: new LitMaterial({ metallicFactor: 1, roughnessFactor: 0 }) });
		output.mirrorSky = readSamples(mirrorPixels).map(({ normal, color }) => {
			const reflection = [2 * normal[2] * normal[0], 2 * normal[2] * normal[1], 2 * normal[2] * normal[2] - 1];
			return { reflection, color, expected: sky.readRadiance(reflection) };
		});

		// 6. 그리기 줄과 카메라 상대 렌더링.
		lightEnvironment.setEnvironmentMap(axisMap);
		const drawQueue = (eye) => {
			const queue = new DrawQueue3D();
			queue.addMesh(boxMesh, Matrix4.createTranslation(eye[0] - 1, eye[1], eye[2] - 4), { material: new UnlitMaterial({ baseColorFactor: [0.1, 0.2, 0.3] }) });
			queue.addMesh(boxMesh, Matrix4.createTranslation(eye[0] + 1, eye[1], eye[2] - 4), { material: new UnlitMaterial({ baseColorFactor: [0, 0, 0], opacity: 0.25 }) });
			bindTarget();
			queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(...eye), Vector3.create(eye[0], eye[1], eye[2] - 1), Vector3.create(0, 1, 0)), skyProjectionMatrix);
			return readTarget();
		};
		const queuePixels = drawQueue([0, 0, 0]);
		output.queue = { opaque: readPixel(queuePixels, 34, 64), blended: readPixel(queuePixels, 92, 64), open: readPixel(queuePixels, 64, 110), blendedDirection: readRay([0, 0, -1], [0, 1, 0], [92, 64], false), openDirection: readRay([0, 0, -1], [0, 1, 0], [64, 110], false) };
		renderer.setCameraRelativeRendering(true);
		const nearPixels = drawQueue([0, 0, 0]);
		output.isRelativeSame = isSamePixels(nearPixels, drawQueue([4000000, 1000000, -8000000]));
		renderer.setCameraRelativeRendering(false);

		// 7. 켜지 않은 장면.
		lightEnvironment.setEnvironmentMap(null);
		renderer.setLight([-0.3, -0.5, -1], [1.2, 1.1, 0.9], [0.3, 0.35, 0.4], [0.1, 0.1, 0.1]);
		const mixedMaterial = new LitMaterial(mixedValues);
		const drawMixed = () => {
			const queue = new DrawQueue3D();
			queue.addMesh(boxMesh, Matrix4.createTranslation(-0.6, 0, 0), { tintColor: [1, 0.8, 0.6, 1] });
			queue.addMesh(boxMesh, Matrix4.createTranslation(0.6, 0, 0), { material: mixedMaterial });
			bindTarget();
			queue.drawWithMatrices(renderer, sphereViewMatrix, sphereProjectionMatrix);
			return readTarget();
		};
		lightEnvironment.setSkyVisible(false);
		const plainPixels = drawMixed();
		lightEnvironment.setEnvironmentMap(axisMap);
		const environmentPixels = drawMixed();
		lightEnvironment.setEnvironmentMap(null);
		output.isPlainSame = isSamePixels(plainPixels, drawMixed());
		output.isToonSame = true;
		let litChangedCount = 0;
		for (let row = 0; row < SIZE; ++row) {
			for (let column = 0; column < SIZE; ++column) {
				const isChanged = !isSamePixels(plainPixels.slice((row * SIZE + column) * 4, (row * SIZE + column) * 4 + 4), environmentPixels.slice((row * SIZE + column) * 4, (row * SIZE + column) * 4 + 4));
				if (column < SIZE / 2) {
					output.isToonSame = output.isToonSame && !isChanged;
				}
				else {
					litChangedCount += isChanged ? 1 : 0;
				}
			}
		}
		output.litChangedCount = litChangedCount;

		// 8. 나눠 짓기. (한 변 32 는 밉 셋이라 19 걸음)
		const slicedSky = new ProceduralSky();
		const slicedMap = EnvironmentMap.createFromSky(gl, slicedSky, { resolution: 32, updateStepCount: 4 });
		lightEnvironment.setEnvironmentMap(slicedMap);
		output.slicedReadyList = [];
		for (let frame = 0; frame < 6; ++frame) {
			drawMixed();
			output.slicedReadyList.push([slicedMap.isReady(), slicedMap.getReflectionResolution()]);
		}
		slicedSky.setZenithColor([1, 0, 0]);
		drawMixed();
		output.rebuilding = [slicedMap.isReady(), slicedMap.getReflectionResolution()];
		slicedMap.build();
		output.rebuilt = slicedMap.isReady();

		// 품질 단계.
		const qualitySettings = new QualitySettings(QualityLevel.low);
		window.vanillaEngine = { getQualitySettings: () => qualitySettings };
		const qualityMap = EnvironmentMap.createFromSky(gl, new ProceduralSky());
		lightEnvironment.setEnvironmentMap(qualityMap);
		lightEnvironment.setQualityFollowing(QualityItem.environmentReflection, true);
		const lowPixels = drawMixed();
		output.lowResolution = qualityMap.getReflectionResolution();
		lightEnvironment.setReflectionEnabled(false);
		output.isLowSame = isSamePixels(lowPixels, drawMixed());
		lightEnvironment.setQualityFollowing(QualityItem.environmentReflection, true);
		qualitySettings.setLevel(QualityLevel.medium);
		const mediumPixels = drawMixed();
		output.mediumResolution = qualityMap.getReflectionResolution();
		output.isMediumChanged = !isSamePixels(lowPixels, mediumPixels);
		qualitySettings.setLevel(QualityLevel.high);
		drawMixed();
		output.highResolution = qualityMap.getReflectionResolution();
		delete window.vanillaEngine;

		// 샘플러 한도. (재질 조각 열하나(여덟만 읽는다)와 내장 다섯이면 열여섯이라 반사를 뺀다)
		lightEnvironment.setEnvironmentMap(axisMap);
		const whiteTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }, { isMipmapped: false });
		const samplerNameList = Array.from({ length: 8 }, (value, index) => "probeTexture" + index);
		const crowdedMaterial = new LitMaterial({
			name: "crowded", baseColorTexture: whiteTexture, normalTexture: whiteTexture, metallicRoughnessTexture: whiteTexture, occlusionTexture: whiteTexture, emissiveTexture: whiteTexture,
			uniformChunk: samplerNameList.concat(["spareTexture0", "spareTexture1", "spareTexture2"]).map((name) => "uniform sampler2D " + name + ";\n").join(""),
			surfaceChunk: "void applySurface(inout Surface surface) { surface.baseColor *= " + samplerNameList.map((name) => "texture(" + name + ", surface.uv).rgb").join(" * ") + "; }",
		});
		const crowdedTextures = Object.fromEntries(samplerNameList.map((name) => [name, whiteTexture]));
		output.crowdedSamplerCount = crowdedMaterial.getSamplerCount();
		lightEnvironment.setReflectionEnabled(true);
		const crowdedPixels = drawSphere({ material: crowdedMaterial, textures: crowdedTextures });
		output.crowded = readPixel(crowdedPixels, 64, 64);
		lightEnvironment.setReflectionEnabled(false);
		output.isCrowdedSame = isSamePixels(crowdedPixels, drawSphere({ material: crowdedMaterial, textures: crowdedTextures }));
		lightEnvironment.setReflectionEnabled(true);

		// 미리 짓기. (환경맵을 건 뒤 첫 프레임 앞에 맡기면 첫 프레임에 새로 링크하는 몸이 없다)
		const prewarmRenderer = new ToonRenderer(gl);
		prewarmRenderer.setHdrOutput(true);
		const prewarmEnvironment = prewarmRenderer.getLightSet().getLightEnvironment();
		prewarmEnvironment.setEnvironmentMap(EnvironmentMap.createFromSky(gl, new ProceduralSky()));
		prewarmRenderer.getLightSet().getLightResponse().setEnvironmentDiffuse(true);
		const prewarmMesh = prewarmRenderer.createMesh(boxBuilder.readArrays());
		const createPrewarmQueue = () => {
			const queue = new DrawQueue3D();
			queue.addMesh(prewarmMesh, Matrix4.createTranslation(-0.6, 0, 0), {});
			queue.addMesh(prewarmMesh, Matrix4.createTranslation(0.6, 0, 0), { material: mixedMaterial });
			return queue;
		};
		const prewarm = prewarmRenderer.prewarmDrawQueue(createPrewarmQueue());
		await prewarm.wait();
		prewarmEnvironment.getEnvironmentMap().build();
		let linkCount = 0;
		const linkProgram = gl.linkProgram;
		gl.linkProgram = function (program) {
			linkCount += 1;
			return linkProgram.call(gl, program);
		};
		bindTarget();
		createPrewarmQueue().drawWithMatrices(prewarmRenderer, sphereViewMatrix, sphereProjectionMatrix);
		delete gl.linkProgram;
		output.prewarmLinkCount = linkCount;
		prewarmRenderer.destroy();

		// 스킨 모형.
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const fox = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", skinnedRenderer);
		fox.update(0);
		const foxMatrix = Matrix4.createPerspective(Math.PI / 3, 1, 0.1, 2000);
		foxMatrix.multiply(Matrix4.createLookAt(Vector3.create(110, 50, 0), Vector3.create(0, 40, 0), Vector3.up()));
		skinnedRenderer.setSunDirection(0.45, 0.76, 0.47);
		skinnedRenderer.setFogRange(3000, 8000);
		const drawFox = () => {
			bindTarget();
			gl.enable(gl.DEPTH_TEST);
			skinnedRenderer.draw(fox, foxMatrix.getElements(), Matrix4.createIdentity().getElements(), 110, 50, 0);
			return readTarget();
		};
		const plainFoxPixels = drawFox();
		skinnedRenderer.getLightEnvironment().setLight([-0.45, -0.76, -0.47], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		skinnedRenderer.getLightEnvironment().setEnvironmentMap(furnaceMap);
		for (let drawableIndex = 0; drawableIndex < fox.getDrawableList().length; ++drawableIndex) {
			fox.setMaterial(drawableIndex, new LitMaterial({ metallicFactor: 1, roughnessFactor: 0.6 }));
		}
		const foxPixels = drawFox();
		output.foxFurnace = { minimum: Infinity, maximum: -Infinity, count: 0 };
		for (let index = 0; index < foxPixels.length; index += 4) {
			if (foxPixels[index + 2] > 0) {
				output.foxFurnace.count += 1;
				output.foxFurnace.minimum = Math.min(output.foxFurnace.minimum, foxPixels[index + 2] / 2);
				output.foxFurnace.maximum = Math.max(output.foxFurnace.maximum, foxPixels[index + 2] / 2);
			}
		}
		const secondSkinnedRenderer = new SkinnedModelRenderer(gl);
		const secondFox = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", secondSkinnedRenderer);
		secondFox.update(0);
		secondSkinnedRenderer.setSunDirection(0.45, 0.76, 0.47);
		secondSkinnedRenderer.setFogRange(3000, 8000);
		secondSkinnedRenderer.getLightEnvironment().setEnvironmentMap(axisMap);
		const drawSecondFox = () => {
			bindTarget();
			gl.enable(gl.DEPTH_TEST);
			secondSkinnedRenderer.draw(secondFox, foxMatrix.getElements(), Matrix4.createIdentity().getElements(), 110, 50, 0);
			return readTarget();
		};
		output.isFoxChanged = !isSamePixels(plainFoxPixels, drawSecondFox());
		secondSkinnedRenderer.getLightEnvironment().setEnvironmentMap(null);
		output.isFoxSame = isSamePixels(plainFoxPixels, drawSecondFox());

		// 지우기.
		lightEnvironment.setEnvironmentMap(axisMap);
		axisMap.destroy();
		drawMixed();
		output.isDestroyedFallback = isSamePixels(plainPixels, drawMixed());
		renderer.destroy();
		output.error = gl.getError();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

//==============================================================================
// GGX 로 모은 선형 환경의 줄어드는 몫. (V = N = R 로 보고 노멀 쪽 코사인을 곱해 모으면 1 + a d 의 a 에 이 몫이 곱해진다)
//==============================================================================
function readFilteredShare(roughness) {
	const alpha = roughness * roughness;
	const COUNT = 100000;
	let sum = 0;
	let weightSum = 0;
	for (let index = 0; index < COUNT; index++) {
		const amount = (index + 0.5) / COUNT;
		const cosineSquared = (1 - amount) / (1 + (alpha * alpha - 1) * amount);
		const lightCosine = 2 * cosineSquared - 1;
		if (lightCosine > 0) {
			sum += lightCosine * lightCosine;
			weightSum += lightCosine;
		}
	}
	return sum / weightSum;
}

//==============================================================================
// 환경 BRDF 의 수치 적분. (GGX, Smith k = alpha / 2, Schlick, litshader.js 의 직접 빛과 같은 식)
//==============================================================================
function integrateBrdf(roughness, normalDotView) {
	const alpha = roughness * roughness;
	const COUNT = 2048;
	const geometryK = alpha / 2;
	const viewSine = Math.sqrt(1 - normalDotView * normalDotView);
	let scale = 0;
	let bias = 0;
	for (let index = 0; index < COUNT; index++) {
		const first = (index + 0.5) / COUNT;
		let second = 0;
		for (let bits = index, digit = 0.5; bits > 0; bits >>= 1, digit *= 0.5) {
			second += (bits & 1) * digit;
		}
		const cosine = Math.sqrt((1 - first) / (1 + (alpha * alpha - 1) * first));
		const sine = Math.sqrt(1 - cosine * cosine);
		const viewDotHalf = viewSine * sine * Math.cos(2 * Math.PI * second) + normalDotView * cosine;
		const lightCosine = 2 * viewDotHalf * cosine - normalDotView;
		if (lightCosine <= 0 || viewDotHalf <= 0) {
			continue;
		}
		const geometry = lightCosine / (lightCosine * (1 - geometryK) + geometryK) * normalDotView / (normalDotView * (1 - geometryK) + geometryK);
		const visibility = geometry * viewDotHalf / (cosine * normalDotView);
		const fresnel = Math.pow(1 - viewDotHalf, 5);
		scale += (1 - fresnel) * visibility;
		bias += fresnel * visibility;
	}
	return [scale / COUNT, bias / COUNT];
}

//==============================================================================
// Lit 의 환경 간접광 셈. (환경의 색은 축마다 1 + 0.5 a, 확산은 1 + a / 3)
//==============================================================================
const filteredShareTable = new Map();
function evaluateEnvironment(values, setup, normal) {
	const roughness = Math.max(values.roughnessFactor, 0.045);
	if (!filteredShareTable.has(roughness)) {
		filteredShareTable.set(roughness, values.roughnessFactor < 0.045 ? 1 : readFilteredShare(roughness));
	}
	const rotation = setup.rotation ?? 0;
	const exposure = setup.exposure ?? 1;
	const intensity = setup.reflectionIntensity ?? 1;
	const rotate = ([x, y, z]) => [x * Math.cos(rotation) - z * Math.sin(rotation), y, x * Math.sin(rotation) + z * Math.cos(rotation)];
	const reflection = rotate([2 * normal[2] * normal[0], 2 * normal[2] * normal[1], 2 * normal[2] * normal[2] - 1]);
	const irradiance = rotate(normal).map((value) => (1 + value / 3) * exposure);
	const hemisphere = 0.25 * (setup.isEnergyNormalized === true ? 1 / Math.PI : 1);
	const diffuseLight = setup.isHemisphere === true || setup.isMaterialHemisphere === true ? [hemisphere, hemisphere, hemisphere] : irradiance;
	const radiance = reflection.map((value) => (setup.isReflectionEnabled === false ? 1 + value / 3 : 1 + 0.5 * filteredShareTable.get(roughness) * value) * exposure * intensity);
	const [scale, bias] = integrateBrdf(roughness, normal[2]);
	const lost = 1 - Math.min(scale + bias, 1);
	const shareList = values.baseColorFactor.map((channel) => {
		const fresnelBase = 0.04 * (1 - values.metallicFactor) + channel * values.metallicFactor;
		const single = fresnelBase * scale + bias;
		const average = fresnelBase + (1 - fresnelBase) / 21;
		return { single, multiple: single * average * lost / (1 - average * lost) };
	});
	const diffuseShare = (1 - values.metallicFactor) * (1 - Math.max(...shareList.map(({ single, multiple }) => single + multiple)));
	return values.baseColorFactor.map((channel, index) => channel * diffuseLight[index] * diffuseShare + radiance[index] * shareList[index].single + diffuseLight[index] * shareList[index].multiple);
}

//==============================================================================
// 화소 목록이 기준에 닿는지. (상대 차이 tolerance 나 절대 차이 minimumDifference 안, 가장 큰 상대 차이를 돌려준다)
//==============================================================================
function checkSamples(sampleList, readExpected, tolerance, message, minimumDifference = 0.003) {
	let maximumError = 0;
	for (const sample of sampleList) {
		const expected = readExpected(sample);
		for (let channel = 0; channel < 3; channel++) {
			const difference = Math.abs(sample.color[channel] - expected[channel]);
			maximumError = Math.max(maximumError, difference / Math.max(expected[channel], 0.05));
			check(difference <= Math.max(expected[channel] * tolerance, minimumDifference), message + " (" + sample.color.join(", ") + " 기대 " + expected.join(", ") + ", 자리 " + JSON.stringify(sample.normal ?? sample.direction ?? sample.reflection) + ")");
		}
	}
	return maximumError;
}

checkEqual(result.error, 0, "GL 오류 없음");
checkEqual(pageErrorList.join("\n"), "", "페이지 오류 없음");

// 1. 흰 환경.
for (const { metallic, roughness, minimum, maximum } of result.furnaceList) {
	const [scale, bias] = integrateBrdf(Math.max(roughness, 0.045), 1);
	console.log("흰 환경 금속 " + metallic + " 거칠기 " + roughness + ": " + minimum.toFixed(4) + " ~ " + maximum.toFixed(4) + " (한 번 튕김만 세면 흰 금속의 정면이 " + (scale + bias).toFixed(3) + ")");
	check(minimum > 0.99 && maximum < 1.01, "흰 환경의 에너지 (금속 " + metallic + ", 거칠기 " + roughness + ", " + minimum + " ~ " + maximum + ")");
}

// 2. 툰의 환경 바탕빛.
checkSamples(result.toonPlain, () => [0.25, 0.25, 0.25], 0.005, "고르지 않은 툰은 반구");
const readAxisIrradiance = ({ normal }) => normal.map((value) => 1 + value / 3);
console.log("툰 환경 바탕빛의 가장 큰 차이 " + checkSamples(result.toonEnvironment, readAxisIrradiance, 0.01, "툰의 환경 바탕빛").toFixed(4));
checkSamples(result.toonEnergyNormalized, readAxisIrradiance, 0.01, "툰의 환경 바탕빛 (빛 꼴 ÷π)");

// 3. Lit 의 환경 간접광.
for (const { name, values, setup, sampleList } of result.litList) {
	const maximumError = checkSamples(sampleList, ({ normal }) => evaluateEnvironment(values, setup, normal), 0.03, "Lit 환경 " + name, 0.008); // 근사식의 치우침 오차가 0.006 이라 어두운 채널은 절대 차이로 본다.
	console.log("Lit 환경 " + name + ": 가장 큰 차이 " + maximumError.toFixed(4));
}

// 4. 배경 하늘.
for (const { name, sampleList } of result.skyList) {
	checkSamples(sampleList, ({ direction }) => direction.map((value) => 1 + 0.5 * value), 0.01, "하늘 " + name);
}
for (const { sampleList } of result.rotatedSkyList) {
	checkSamples(sampleList, ({ direction: [x, y, z] }) => [x * Math.cos(0.8) - z * Math.sin(0.8), y, x * Math.sin(0.8) + z * Math.cos(0.8)].map((value) => (1 + 0.5 * value) * 1.5), 0.01, "돌리고 노출을 건 하늘");
}
const roughShare = readFilteredShare(1);
for (const { sampleList } of result.blurredSkyList) {
	checkSamples(sampleList, ({ direction }) => direction.map((value) => 1 + 0.5 * roughShare * value), 0.04, "흐린 하늘");
}
const expectedCubeSky = {
	앞: [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]],
	오른쪽: [[0, 0, 1], [1, 0, 0], [1, 1, 1], [0, 1, 0]],
	위: [[1, 0, 0], [1, 0, 0], [0, 1, 0], [0, 1, 0]],
	왼쪽: [[1, 1, 0], [1, 1, 0], [1, 1, 0], [1, 1, 0]],
	아래: [[1, 0, 1], [1, 0, 1], [1, 0, 1], [1, 0, 1]],
	뒤: [[0, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1]],
};
for (const { name, topLeft, topRight, bottomLeft, bottomRight } of result.cubeSkyList) {
	[topLeft, topRight, bottomLeft, bottomRight].forEach((color, index) => checkNear(color, expectedCubeSky[name][index], 0.002, "큐브 하늘 " + name + " 귀퉁이 " + index));
}
for (const color of result.grayList) {
	checkNear(color, [0.5028865, 0.5028865, 0.5028865], 0.003, "보통 그림은 sRGB 를 풀어 받는다");
}
check(result.cubeIrradiance.left[0] > result.cubeIrradiance.left[2] + 0.2 && result.cubeIrradiance.back[2] > result.cubeIrradiance.back[0] + 0.2, "여섯 장의 바탕빛 방향 " + JSON.stringify(result.cubeIrradiance));

// 5. 절차 하늘.
for (const { rotation, brightest, count, center, expectedCenter, sampleList } of result.sunList) {
	check(brightest > 15 && count >= 4, "해 원반이 보인다 (" + brightest + ", " + count + ")");
	checkNear(center, expectedCenter, 1, "해 자리 (돌림 " + rotation + ")");
	checkSamples(sampleList, ({ expected }) => expected, 0.01, "절차 하늘 화소 (돌림 " + rotation + ")");
}
const mirrorSampleList = result.mirrorSky.filter(({ reflection }) => Math.abs(reflection[1]) > 0.08);
check(mirrorSampleList.length > 10, "거울 공의 화소");
console.log("거울 공이 비춘 절차 하늘의 가장 큰 차이 " + checkSamples(mirrorSampleList, ({ expected }) => expected, 0.05, "거울 공이 비춘 절차 하늘").toFixed(4));

// 6. 그리기 줄.
checkNear(result.queue.opaque, [0.1, 0.2, 0.3], 0.001, "불투명한 상자가 하늘을 가린다");
checkNear(result.queue.blended, result.queue.blendedDirection.map((value) => (1 + 0.5 * value) * 0.75), 0.01, "비치는 상자는 하늘 위에 섞인다");
checkNear(result.queue.open, result.queue.openDirection.map((value) => 1 + 0.5 * value), 0.01, "빈 자리는 하늘");
check(result.isRelativeSame, "카메라 상대 렌더링의 먼 자리도 같은 하늘");

// 7. 켜지 않은 장면.
check(result.isPlainSame, "환경맵을 걸었다 빼면 걸기 전과 바이트까지 같다");
check(result.isToonSame, "고르지 않은 툰은 환경맵이 있어도 바이트까지 같다");
check(result.litChangedCount > 1000, "Lit 은 환경맵을 받는다 (" + result.litChangedCount + ")");

// 8. 나눠 짓기, 품질, 샘플러 한도, 미리 짓기, 스킨 모형, 지우기.
checkEqual(JSON.stringify(result.slicedReadyList), JSON.stringify([[false, 0], [false, 0], [false, 0], [false, 0], [true, 32], [true, 32]]), "프레임마다 네 걸음씩 다섯 프레임");
checkEqual(JSON.stringify(result.rebuilding), JSON.stringify([false, 32]), "다시 짓는 동안 앞의 반사를 쓴다");
check(result.rebuilt, "다시 짓기를 끝낸다");
checkEqual(result.lowResolution, 0, "낮음은 반사 큐브를 짓지 않는다");
check(result.isLowSame, "낮음은 반사를 끈 것과 같은 화면");
checkEqual(result.mediumResolution, 128, "보통의 반사 큐브");
check(result.isMediumChanged, "보통은 반사를 읽는다");
checkEqual(result.highResolution, 256, "높음의 반사 큐브");
checkEqual(result.crowdedSamplerCount, 11, "재질 조각의 샘플러");
check(result.crowded.every((value) => value > 0.1), "샘플러가 많은 재질도 그려진다 (" + result.crowded + ")");
check(result.isCrowdedSame, "샘플러가 한도를 넘으면 반사를 끈 것과 같은 화면");
checkEqual(result.prewarmLinkCount, 0, "미리 지은 뒤 첫 프레임에 링크 없음");
check(result.foxFurnace.count > 500 && result.foxFurnace.minimum > 0.98 && result.foxFurnace.maximum < 1.02, "스킨 모형의 흰 환경 " + JSON.stringify(result.foxFurnace));
check(result.isFoxChanged, "스킨 모형이 환경을 받는다");
check(result.isFoxSame, "스킨 모형도 환경맵을 빼면 처음 화면");
check(result.isDestroyedFallback, "지운 환경맵은 반구로 돌아간다");

finish("environmentlightchrome");
