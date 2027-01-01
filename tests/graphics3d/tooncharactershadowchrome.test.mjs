//==============================================================================
// 캐릭터 그림자 칸과 그림자 꿰뚫음의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/tooncharactershadowchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 받는 몫을 그대로 색으로 내는 흰 벽(화소 = 받는 몫 x 255)을 320 x 240 화면에 그린다. (직교, 월드 1 이 80 화소)
// - 칸을 켜지 않은 판에서는 새 그리기 꼴을 주어도 화소가 그대로다.
// - 캐릭터 칸에만 드리운 것의 그림자는 receivesCharacterShadow 를 켠 그리기에만 나온다. 두 칸에 모두 드리운 그림자가 겹친 곳은 한 번만 어둡다.
// - 캐릭터 칸을 켠 판의 장면 칸은 칸 하나인 판과 같은 그림자다. (거르기 셋, 툰과 LitMaterial)
// - 같은 해상도에서 캐릭터 칸의 그림자 가장자리 계단이 장면 칸보다 작다. (기운 모서리를 곧은 줄에 맞춘 어긋남)
// - 그림자 꿰뚫음: 두께를 아는 상자의 빛 반대쪽 면이 exp(-k x 빛 쪽으로 잰 두께) 와 맞다. (거르기 셋 x 두 칸) 아주 큰 k 는 보통 그림자와 같다.
// - 칸 경계에서 옆 칸의 깊이를 읽지 않는다. (옆 칸을 가리개로 채우고 3x3 과 PCSS 표본이 닿는 가장자리를 본다)
// - 제 그림자를 받는 공의 빛 받는 앞면에 여드름이 없다.
// - 바뀔 때만 그리는 그림자(onChange)는 캐릭터만 움직이면 장면 칸을 그리지 않고, 장면 것만 움직이면 캐릭터 칸을 그리지 않는다. 화면은 매 프레임 그린 것과 같다.
// - 디졸브로 녹은 드리우개와 알파 시험으로 오린 드리우개는 캐릭터 칸에서도 남은 만큼만 드리운다. 카메라 상대 렌더링의 화면이 같다. 자동 인스턴싱은 꿰뚫음 값이 다른 그리기를 묶지 않는다.
// - 미리 짓기 뒤에는 캐릭터 칸을 켠 첫 프레임에 linkProgram 이 0 번이다.
// - GL 오류가 없다. 탐침 값(끝에 찍는 줄)은 러스트 판 tests/tooncharactershadow.rs 와 채널마다 1 안에서 같다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>tooncharactershadow</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
const consoleErrorList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("favicon") && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, ToonMaterial, LitMaterial, ToonDissolveMode, DrawQueue3D, MeshBuilder, createSphereGeometry, createBoxGeometry, ShadowMap, ShadowFilter, ShadowUpdateMode, Matrix4, Vector3 } = await import("/import.js");
		const width = 320;
		const height = 240;
		const identity = Matrix4.createIdentity();
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20);
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		let linkCount = 0;
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			linkCount += 1;
			return originalLinkProgram(program);
		};
		// 그림자 판에 그리기와 비우기와 옮기기를 칸마다 센다. (뷰포트의 왼쪽 자리가 칸이다)
		const passCount = { scene: 0, character: 0, sceneClear: 0, characterClear: 0 };
		let viewportLeft = 0;
		let isShadowDrawing = false;
		const originalViewport = gl.viewport.bind(gl);
		gl.viewport = (x, y, viewportWidth, viewportHeight) => {
			viewportLeft = x;
			return originalViewport(x, y, viewportWidth, viewportHeight);
		};
		for (const [name, sceneKey, characterKey] of [["drawElements", "scene", "character"], ["drawElementsInstanced", "scene", "character"], ["clear", "sceneClear", "characterClear"]]) {
			const original = gl[name].bind(gl);
			gl[name] = (...argumentList) => {
				if (isShadowDrawing) {
					passCount[viewportLeft > 0 ? characterKey : sceneKey] += 1;
				}
				return original(...argumentList);
			};
		}
		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false);
		// 받는 몫을 그대로 내는 재질. (감마 색 공간의 출력 pow(1 / 2.2) 를 미리 되돌려 화소 = 받는 몫 x 255)
		const readMaterial = new ToonMaterial({ name: "shadowread", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.baseColor = vec3(1.0); }", lightChunk: "void applyLight(ToonSurface surface, inout ToonLighting lighting) { lighting.irradiance = pow(vec3(lighting.shadow), vec3(2.2)); lighting.specular = vec3(0.0); lighting.rim = vec3(0.0); }" });
		// 판 모형. (+z 를 보는 네모, UV 0 ~ 1)
		const createPlate = (left, bottom, right, top) => {
			const builder = new MeshBuilder();
			builder.addTriangles(new Float32Array([left, bottom, 0, right, bottom, 0, right, top, 0, left, top, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, false, null, null, [0, 0, 1, 0, 1, 1, 0, 1]);
			return renderer.createMesh(builder.readArrays());
		};
		const createPart = (geometry) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, identity, "#ffffff", { hasOutline: false });
			return renderer.createMesh(builder.readArrays());
		};
		const wallMesh = createPlate(-2, -1.5, 2, 1.5);
		const topWallMesh = createPlate(-2, 0, 2, 1.5);
		const bottomWallMesh = createPlate(-2, -1.5, 2, 0);
		const casterMesh = createPlate(-0.3, -1, 0.3, 1);
		const coverMesh = createPlate(-3, -3, 3, 3);
		const sphereMesh = createPart(createSphereGeometry(0.6, 48, 32));
		const slabThicknessList = [0.05, 0.1, 0.3];
		const slabMeshList = slabThicknessList.map((thickness) => createPart(createBoxGeometry(0.8, 0.8, thickness)));
		const readPixels = () => {
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 그리기 목록 한 프레임. ({ mesh, matrix, options }, 그림자 패스와 본 그리기, setup 이 판의 행렬을 정한다)
		const drawFrame = (shadowMap, strength, drawList, targetRenderer = renderer) => {
			const queue = new DrawQueue3D();
			for (const draw of drawList) {
				queue.addMesh(draw.mesh, draw.matrix !== undefined ? draw.matrix : identity, Object.assign({ hasOutline: false, material: readMaterial }, draw.options));
			}
			targetRenderer.setShadow(shadowMap, strength);
			if (shadowMap !== null) {
				isShadowDrawing = true;
				queue.drawShadows(targetRenderer, shadowMap);
				isShadowDrawing = false;
			}
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.drawWithMatrices(targetRenderer, viewMatrix, projectionMatrix);
			return readPixels();
		};
		const readRed = (pixels, x, y) => pixels[(y * width + x) * 4];
		const readLargestDifference = (first, second) => {
			let largest = 0;
			for (let index = 0; index < first.length; ++index) {
				largest = Math.max(largest, Math.abs(first[index] - second[index]));
			}
			return largest;
		};
		// 어두운 화소 수. (받는 몫이 반보다 작은 것, y 는 bottom 이상 top 미만)
		const countDark = (pixels, bottom, top) => {
			let count = 0;
			for (let y = bottom; y < top; ++y) {
				for (let x = 0; x < width; ++x) {
					count += readRed(pixels, x, y) < 128 ? 1 : 0;
				}
			}
			return count;
		};
		const readMinimum = (pixels, left, bottom, right, top) => {
			let minimum = 255;
			for (let y = bottom; y < top; ++y) {
				for (let x = left; x < right; ++x) {
					minimum = Math.min(minimum, readRed(pixels, x, y));
				}
			}
			return minimum;
		};
		const filterList = [ShadowFilter.hard, ShadowFilter.pcf3x3, ShadowFilter.pcss16];
		const sideDirection = Vector3.create(1, 0, -1);
		// 벽 앞 0.6 에 뜬 드리우개. (빛이 45 도로 비껴 그림자는 오른쪽으로 0.6 옮겨 진다, 몸은 그리지 않는다)
		const casterMatrix = Matrix4.createTranslation(-0.6, 0, 0.6);
		const hidden = { isBodyDrawn: false };
		const createMap = (resolution, characterResolution) => {
			const shadowMap = new ShadowMap(gl, resolution);
			shadowMap.setUpdateMode(ShadowUpdateMode.everyFrame);
			if (characterResolution > 0) {
				shadowMap.setCharacterShadowEnabled(true);
				shadowMap.setCharacterResolution(characterResolution);
			}
			shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), sideDirection, 4, 0.1, 20);
			shadowMap.fitCharacterLightMatrix([{ center: [0, 0, 0.3], radius: 1.2 }], sideDirection);
			return shadowMap;
		};
		const outcome = {};

		// 1. 칸을 켜지 않은 판: 새 꼴을 주어도 화소가 그대로다.
		const plainMap = createMap(256, 0);
		const casterDraw = (options) => ({ mesh: casterMesh, matrix: casterMatrix, options: Object.assign({}, hidden, options) });
		/**
		 * 드라이버가 그림자의 비교를 쌍선형으로 섞는지. (세기 0.8 의 3x3 PCF 화면에 아홉 비교의 평균(1/9 걸음)이 아닌 값이 있으면 섞는다)
		 * - OpenGL 은 선형 거르기의 비교를 어떻게 섞을지 드라이버에 맡긴다. 메사의 GLon12 에서는 가장 가까운 텍셀 하나로 비교한 것과 같은 화면이 나와, 가장자리가 텍셀의 반까지 옮겨 간다.
		 */
		const readComparisonFiltered = (pixels) => {
			for (let index = 0; index < pixels.length; index += 4) {
				const step = (pixels[index] - 51) / 204 * 9;
				if (Math.abs(step - Math.round(step)) > 0.1) {
					return true;
				}
			}
			return false;
		};
		const plainPixels = drawFrame(plainMap, 0.8, [{ mesh: wallMesh }, casterDraw({})]);
		const plainOptionPixels = drawFrame(plainMap, 0.8, [{ mesh: wallMesh, options: { receivesCharacterShadow: true, shadowExtinction: 0 } }, casterDraw({ castsCharacterShadow: true })]);
		outcome.plain = { isComparisonFiltered: readComparisonFiltered(plainPixels), characterResolution: plainMap.getCharacterResolution(), difference: readLargestDifference(plainPixels, plainOptionPixels), dark: countDark(plainPixels, 0, height), inside: readRed(plainPixels, 160, 120), outside: readRed(plainPixels, 280, 120) };

		// 2. 캐릭터 칸에만 드리우기: 켠 위쪽 벽에만 그림자가 나온다. 두 칸에 모두 드리우면 겹친 곳은 한 번만 어둡다.
		const regionMap = createMap(256, 256);
		const splitPixels = drawFrame(regionMap, 0.8, [{ mesh: topWallMesh, options: { receivesCharacterShadow: true } }, { mesh: bottomWallMesh }, casterDraw({ castsShadow: false, castsCharacterShadow: true })]);
		const bothPixels = drawFrame(regionMap, 0.8, [{ mesh: wallMesh, options: { receivesCharacterShadow: true } }, casterDraw({ castsCharacterShadow: true })]);
		outcome.region = { characterResolution: regionMap.getCharacterResolution(), topDark: countDark(splitPixels, height / 2, height), bottomDark: countDark(splitPixels, 0, height / 2), topInside: readRed(splitPixels, 160, 150), bottomInside: readRed(splitPixels, 160, 90), bothInside: readRed(bothPixels, 160, 120), bothDark: countDark(bothPixels, 0, height) };

		// 3. 캐릭터 칸을 켠 판의 장면 칸은 칸 하나인 판과 같은 그림자. (툰과 LitMaterial, 거르기 셋)
		const litMaterial = new LitMaterial({ roughnessFactor: 1 });
		outcome.sceneDifference = [];
		for (const filter of filterList) {
			renderer.setShadowFilter(filter);
			for (const material of [readMaterial, litMaterial]) {
				const onePixels = drawFrame(plainMap, 0.8, [{ mesh: wallMesh, options: { material: material } }, casterDraw({})]);
				const twoPixels = drawFrame(regionMap, 0.8, [{ mesh: wallMesh, options: { material: material } }, casterDraw({})]);
				outcome.sceneDifference.push(readLargestDifference(onePixels, twoPixels));
			}
		}
		renderer.setShadowFilter(ShadowFilter.pcf3x3);
		const litPixels = drawFrame(regionMap, 1, [{ mesh: topWallMesh, options: { material: litMaterial, receivesCharacterShadow: true } }, { mesh: bottomWallMesh, options: { material: litMaterial } }, casterDraw({ castsShadow: false, castsCharacterShadow: true })]);
		outcome.lit = { topInside: readRed(litPixels, 160, 150), bottomInside: readRed(litPixels, 160, 90), outside: readRed(litPixels, 280, 150) };

		// 4. 기운 모서리의 계단. (왼쪽 가장자리를 줄마다 재어 곧은 줄에 맞춘 어긋남의 제곱 평균 제곱근, 화소)
		const tiltedMatrix = Matrix4.createTranslation(-0.6, 0, 0.6);
		tiltedMatrix.multiply(Matrix4.createRotationZ(0.35));
		const readEdgeError = (pixels) => {
			const pointList = [];
			for (let y = 70; y < 170; ++y) {
				for (let x = 60; x < 260; ++x) {
					const before = readRed(pixels, x, y);
					const after = readRed(pixels, x + 1, y);
					if (before >= 127.5 && after < 127.5) {
						pointList.push([y, x + (before - 127.5) / (before - after)]);
						break;
					}
				}
			}
			const meanY = pointList.reduce((sum, point) => sum + point[0], 0) / pointList.length;
			const meanX = pointList.reduce((sum, point) => sum + point[1], 0) / pointList.length;
			let productSum = 0;
			let squareSum = 0;
			for (const [y, x] of pointList) {
				productSum += (y - meanY) * (x - meanX);
				squareSum += (y - meanY) * (y - meanY);
			}
			const slope = productSum / squareSum;
			const errorSum = pointList.reduce((sum, [y, x]) => sum + (x - meanX - slope * (y - meanY)) ** 2, 0);
			return { count: pointList.length, error: Math.sqrt(errorSum / pointList.length) };
		};
		outcome.edgeList = [];
		for (const filter of [ShadowFilter.hard, ShadowFilter.pcf3x3]) {
			renderer.setShadowFilter(filter);
			const scenePixels = drawFrame(regionMap, 1, [{ mesh: wallMesh, options: { receivesCharacterShadow: true } }, { mesh: casterMesh, matrix: tiltedMatrix, options: hidden }]);
			const characterPixels = drawFrame(regionMap, 1, [{ mesh: wallMesh, options: { receivesCharacterShadow: true } }, { mesh: casterMesh, matrix: tiltedMatrix, options: { isBodyDrawn: false, castsShadow: false, castsCharacterShadow: true } }]);
			outcome.edgeList.push({ filter: filter, scene: readEdgeError(scenePixels), character: readEdgeError(characterPixels) });
		}

		// 5. 그림자 꿰뚫음. (빛이 벽 뒤에서 비껴 들어와 상자를 지나 카메라 쪽 면으로 나온다, 두께는 빛 쪽으로 잰 것, 노멀 치우침이 텍셀 하나 반 옆을 읽어 두께가 텍셀의 반쯤까지 어긋나니 촘촘한 판으로 본다)
		const throughDirection = Vector3.create(0.3, -0.2, 1);
		const extinctionMap = createMap(1024, 1024);
		extinctionMap.updateLightMatrix(Vector3.create(0, 0, 0), throughDirection, 2.5, 0.1, 20);
		extinctionMap.fitCharacterLightMatrix([{ center: [0, 0, 0], radius: 1.8 }], throughDirection);
		const drawSlabs = (options) => drawFrame(extinctionMap, 1, slabThicknessList.map((thickness, index) => ({ mesh: slabMeshList[index], matrix: Matrix4.createTranslation((index - 1) * 1.2, 0, -thickness * 0.5), options: options })));
		const readSlabs = (pixels) => [64, 160, 256].map((x) => readRed(pixels, x, 120));
		outcome.extinctionList = [];
		outcome.opaqueDifference = [];
		for (const filter of filterList) {
			renderer.setShadowFilter(filter);
			for (const region of ["scene", "character"]) {
				const regionOptions = region === "scene" ? { castsShadow: true } : { castsShadow: false, castsCharacterShadow: true, receivesCharacterShadow: true };
				outcome.extinctionList.push({ filter: filter, region: region, values: readSlabs(drawSlabs(Object.assign({ shadowExtinction: 8 }, regionOptions))) });
				outcome.opaqueDifference.push(readLargestDifference(drawSlabs(regionOptions), drawSlabs(Object.assign({ shadowExtinction: 1e7 }, regionOptions))));
			}
		}
		renderer.setShadowExtinctionEnabled(false);
		outcome.extinctionDisabled = readSlabs(drawSlabs({ shadowExtinction: 8 }));
		renderer.setShadowExtinctionEnabled(true);

		// 6. 칸 경계. (한 칸을 가리개로 채우고 빈 칸만 받는 벽을 본다, 작은 칸이라 텍셀 하나가 5 화소)
		const forward = Vector3.create(0, 0, -1);
		outcome.borderList = [];
		for (const filter of filterList) {
			renderer.setShadowFilter(filter);
			for (const shadowExtinction of [0, 2]) {
				for (const filledRegion of ["scene", "character"]) {
					const borderMap = createMap(32, 32);
					const isSceneFilled = filledRegion === "scene";
					borderMap.updateLightMatrix(Vector3.create(isSceneFilled ? 40 : 0, 0, 0), forward, 1, 0.1, 20);
					borderMap.updateCharacterLightMatrix(Vector3.create(isSceneFilled ? 0 : 40, 0, 0), forward, 1, 0.1, 20);
					const pixels = drawFrame(borderMap, 1, [{ mesh: wallMesh, options: { castsShadow: false, receivesCharacterShadow: true, shadowExtinction: shadowExtinction } }, { mesh: coverMesh, matrix: Matrix4.createTranslation(40, 0, 5), options: { isBodyDrawn: false, isCulled: false, castsShadow: isSceneFilled, castsCharacterShadow: !isSceneFilled } }]);
					outcome.borderList.push({ filter: filter, shadowExtinction: shadowExtinction, filledRegion: filledRegion, minimum: readMinimum(pixels, 0, 0, width, height) });
					borderMap.destroy();
				}
			}
		}

		// 7. 제 그림자를 받는 공. (빛 받는 앞면에 여드름이 없고 빛 반대쪽은 어둡다)
		const sphereMap = createMap(256, 256);
		const sphereDirection = Vector3.create(0.9, -0.5, -0.6);
		sphereMap.fitCharacterLightMatrix([{ center: [0, 0, 0], radius: 0.6 }], sphereDirection);
		outcome.sphereList = [];
		for (const filter of filterList) {
			renderer.setShadowFilter(filter);
			const pixels = drawFrame(sphereMap, 1, [{ mesh: sphereMesh, options: { castsShadow: false, castsCharacterShadow: true, receivesCharacterShadow: true } }]);
			outcome.sphereList.push({ filter: filter, litMinimum: readMinimum(pixels, 130, 120, 160, 145), dark: readRed(pixels, 200, 112) });
		}
		renderer.setShadowFilter(ShadowFilter.pcf3x3);

		// 8. 바뀔 때만 그리는 그림자. (칸마다 따로 견준다)
		const cachedMap = createMap(256, 256);
		cachedMap.setUpdateMode(ShadowUpdateMode.onChange);
		const cacheDraws = (sceneShift, characterShift) => [
			{ mesh: wallMesh, options: { castsShadow: false, receivesCharacterShadow: true } },
			{ mesh: casterMesh, matrix: Matrix4.createTranslation(-1.5 + sceneShift, 0, 0.6), options: hidden },
			{ mesh: casterMesh, matrix: Matrix4.createTranslation(-0.3 + characterShift, 0, 0.6), options: { isBodyDrawn: false, castsShadow: false, castsCharacterShadow: true } },
		];
		const readPassCount = (sceneShift, characterShift) => {
			passCount.scene = 0;
			passCount.character = 0;
			passCount.sceneClear = 0;
			passCount.characterClear = 0;
			const pixels = drawFrame(cachedMap, 1, cacheDraws(sceneShift, characterShift));
			return { count: Object.assign({}, passCount), pixels: pixels };
		};
		for (let index = 0; index < 40; ++index) {
			readPassCount(0, 0);
		}
		const still = readPassCount(0, 0);
		const movedList = [1, 2, 3].map((step) => readPassCount(0, step * 0.1));
		const everyFramePixels = drawFrame(regionMap, 1, cacheDraws(0, 0.3));
		for (let index = 0; index < 40; ++index) {
			readPassCount(0, 0.3);
		}
		const sceneMoved = readPassCount(-0.1, 0.3);
		const sceneEveryFramePixels = drawFrame(regionMap, 1, cacheDraws(-0.1, 0.3));
		outcome.cache = { still: still.count, movedList: movedList.map((moved) => moved.count), movedDifference: readLargestDifference(movedList[2].pixels, everyFramePixels), sceneMoved: sceneMoved.count, sceneMovedDifference: readLargestDifference(sceneMoved.pixels, sceneEveryFramePixels) };

		// 9. 디졸브, 카메라 상대 렌더링, 자동 인스턴싱.
		const dissolved = { dissolveMode: ToonDissolveMode.uv, dissolveAmount: 0.5, dissolveDirection: [1, 0, 0] };
		const characterCaster = { castsShadow: false, castsCharacterShadow: true };
		const wholePixels = drawFrame(regionMap, 1, [{ mesh: wallMesh, options: { receivesCharacterShadow: true } }, casterDraw(characterCaster)]);
		const dissolvedPixels = drawFrame(regionMap, 1, [{ mesh: wallMesh, options: { receivesCharacterShadow: true } }, casterDraw(Object.assign({}, dissolved, characterCaster))]);
		const cutTexture = renderer.createTexture({ width: 4, height: 1, data: new Uint8Array([255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 255, 255, 255, 255, 255]) }, { isMipmapped: false, isRepeated: false, isFiltered: false });
		const cutPixels = drawFrame(regionMap, 1, [{ mesh: wallMesh, options: { receivesCharacterShadow: true } }, casterDraw(Object.assign({ baseColorTexture: cutTexture, alphaCutoff: 0.5 }, characterCaster))]);
		outcome.alphaTest = { cut: countDark(cutPixels, 0, height), left: readRed(cutPixels, 148, 120), right: readRed(cutPixels, 172, 120) };
		outcome.dissolve = { whole: countDark(wholePixels, 0, height), dissolved: countDark(dissolvedPixels, 0, height), left: readRed(dissolvedPixels, 148, 120), right: readRed(dissolvedPixels, 172, 120) };
		const relativeDraws = [{ mesh: wallMesh, options: { receivesCharacterShadow: true, shadowExtinction: 3 } }, casterDraw(characterCaster)];
		const worldPixels = drawFrame(regionMap, 1, relativeDraws);
		renderer.setCameraRelativeRendering(true);
		const relativePixels = drawFrame(regionMap, 1, relativeDraws);
		renderer.setCameraRelativeRendering(false);
		let relativeDifferenceCount = 0;
		for (let index = 0; index < worldPixels.length; index += 4) {
			relativeDifferenceCount += Math.abs(worldPixels[index] - relativePixels[index]) > 2 ? 1 : 0;
		}
		outcome.relative = { differenceCount: relativeDifferenceCount, inside: readRed(relativePixels, 160, 120), worldInside: readRed(worldPixels, 160, 120) };
		const countBodyDraws = (secondExtinction) => {
			renderer.setShadow(null);
			const queue = new DrawQueue3D();
			for (const [x, shadowExtinction] of [[-1, 4], [1, secondExtinction]]) {
				queue.addMesh(sphereMesh, Matrix4.createTranslation(x, 0, 0), { hasOutline: false, shadowExtinction: shadowExtinction });
			}
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			return renderer.getFrameStatistics().drawCallCount;
		};
		outcome.batch = { same: countBodyDraws(4), different: countBodyDraws(5) };

		// 10. 미리 짓기. (판을 걸기 전에 지으면 캐릭터 칸을 켠 첫 프레임에 링크가 없다)
		const prewarmRenderer = new ToonRenderer(gl);
		const prewarmQueue = new DrawQueue3D();
		prewarmQueue.addMesh(wallMesh, identity, { hasOutline: false, receivesCharacterShadow: true, shadowExtinction: 3 });
		prewarmQueue.addMesh(sphereMesh, identity, { hasOutline: false });
		await prewarmRenderer.prewarmDrawQueue(prewarmQueue, { characterShadow: true }).wait();
		const linkCountBefore = linkCount;
		drawFrame(regionMap, 1, [{ mesh: wallMesh, options: { material: undefined, receivesCharacterShadow: true, shadowExtinction: 3 } }, { mesh: sphereMesh, options: { material: undefined, castsShadow: false, castsCharacterShadow: true } }], prewarmRenderer);
		outcome.prewarmLinkCount = linkCount - linkCountBefore;

		gl.activeTexture(gl.TEXTURE3);
		outcome.isSamplerReleased = gl.getParameter(gl.SAMPLER_BINDING) === null;
		gl.activeTexture(gl.TEXTURE0);
		for (const shadowMap of [plainMap, regionMap, extinctionMap, sphereMap, cachedMap]) {
			shadowMap.destroy();
		}
		outcome.error = gl.getError();
		return outcome;
	});
}
finally {
	await browser.close();
	server.close();
}

const isNear = (value, expected, tolerance) => Math.abs(value - expected) <= tolerance;
checkEqual(consoleErrorList.length, 0, "콘솔 오류 " + consoleErrorList.join("; "));
checkEqual(result.error, 0, "GL 오류");
check(result.isSamplerReleased, "그림자 유닛의 샘플러 객체를 풂");
// 1. 칸을 켜지 않은 판.
checkEqual(result.plain.characterResolution, 0, "칸을 켜지 않은 판은 캐릭터 칸이 없음");
checkEqual(result.plain.difference, 0, "칸을 켜지 않은 판에서는 새 꼴을 주어도 화소가 그대로");
check(isNear(result.plain.inside, 51, 1) && isNear(result.plain.outside, 255, 0), "장면 칸 그림자의 안과 밖 " + result.plain.inside + ", " + result.plain.outside);
// 2. 캐릭터 칸에만 드리우기. (그림자는 0.6 x 2 월드라 위아래 반이 48 x 80 화소)
checkEqual(result.region.characterResolution, 256, "캐릭터 칸 256");
check(isNear(result.region.topDark, 48 * 80, 150), "캐릭터 칸을 받는 위쪽 벽의 그림자 화소 " + result.region.topDark);
checkEqual(result.region.bottomDark, 0, "받지 않는 아래쪽 벽에는 캐릭터 칸의 그림자가 없음");
check(isNear(result.region.topInside, 51, 1), "캐릭터 칸 그림자 안 " + result.region.topInside);
checkEqual(result.region.bottomInside, 255, "받지 않는 벽의 같은 자리");
check(isNear(result.region.bothInside, 51, 1), "두 칸이 겹친 곳은 한 번만 어두움 " + result.region.bothInside);
check(isNear(result.region.bothDark, 48 * 160, 500), "두 칸을 받는 벽의 그림자 화소 " + result.region.bothDark);
// 3. 캐릭터 칸을 켠 판의 장면 칸.
result.sceneDifference.forEach((difference, index) => check(difference <= 1, "캐릭터 칸을 켠 판의 장면 칸은 칸 하나인 판과 같음 (" + ["hard", "pcf3x3", "pcss16"][Math.floor(index / 2)] + (index % 2 === 0 ? " 툰" : " Lit") + " " + difference + ")"));
check(result.lit.topInside < result.lit.outside - 30, "LitMaterial 도 캐릭터 칸을 받음 " + result.lit.topInside + " < " + result.lit.outside);
check(isNear(result.lit.bottomInside, result.lit.outside, 2), "켜지 않은 LitMaterial 은 받지 않음 " + result.lit.bottomInside);
// 4. 계단.
for (const edge of result.edgeList) {
	check(edge.scene.count >= 95 && edge.character.count >= 95, edge.filter + " 가장자리를 줄마다 찾음");
	check(edge.character.error < edge.scene.error * 0.5, edge.filter + " 캐릭터 칸의 계단 " + edge.character.error.toFixed(3) + " 화소가 장면 칸 " + edge.scene.error.toFixed(3) + " 화소의 반보다 작음");
}
// 5. 꿰뚫음.
const slantScale = Math.hypot(0.3, 0.2, 1);
const expectedSlabList = [0.05, 0.1, 0.3].map((thickness) => 255 * Math.exp(-8 * thickness * slantScale));
for (const extinction of result.extinctionList) {
	extinction.values.forEach((value, index) => check(isNear(value, expectedSlabList[index], 2), extinction.filter + " " + extinction.region + " 칸의 두께 " + [0.05, 0.1, 0.3][index] + " 꿰뚫음 " + value + " (손셈 " + expectedSlabList[index].toFixed(1) + ")"));
}
// 꿰뚫음은 날 깊이를 손으로 섞으니, 비교를 섞지 않는 드라이버에서는 가장자리가 1/3 까지 다르다.
result.opaqueDifference.forEach((difference, index) => check(difference <= (result.plain.isComparisonFiltered ? 3 : 85), "아주 큰 계수는 보통 그림자와 같음 (" + index + ": " + difference + ")"));
checkEqual(result.extinctionDisabled.join(","), "0,0,0", "setShadowExtinctionEnabled(false) 면 보통 그림자");
// 6. 칸 경계.
for (const border of result.borderList) {
	checkEqual(border.minimum, 255, "옆 칸(" + border.filledRegion + ")의 깊이를 읽지 않음 (" + border.filter + ", 꿰뚫음 " + border.shadowExtinction + ")");
}
// 7. 여드름.
for (const sphere of result.sphereList) {
	checkEqual(sphere.litMinimum, 255, sphere.filter + " 빛 받는 앞면에 여드름이 없음");
	checkEqual(sphere.dark, 0, sphere.filter + " 빛 반대쪽은 어두움");
}
// 8. 바뀔 때만.
checkEqual(JSON.stringify(result.cache.still), JSON.stringify({ scene: 0, character: 0, sceneClear: 0, characterClear: 0 }), "멈춘 장면은 두 칸 모두 그리지 않음");
for (const moved of result.cache.movedList) {
	checkEqual(moved.scene + moved.sceneClear, 0, "캐릭터만 움직이면 장면 칸을 그리지도 비우지도 않음");
	checkEqual(moved.character, 1, "움직인 캐릭터만 캐릭터 칸에 그림");
}
checkEqual(result.cache.movedDifference, 0, "캐릭터가 움직인 화면이 매 프레임 그린 것과 같음");
checkEqual(result.cache.sceneMoved.character + result.cache.sceneMoved.characterClear, 0, "장면 것만 움직이면 캐릭터 칸을 그리지도 비우지도 않음");
checkEqual(result.cache.sceneMoved.scene, 1, "움직인 장면 것만 장면 칸에 그림");
checkEqual(result.cache.sceneMovedDifference, 0, "장면 것이 움직인 화면이 매 프레임 그린 것과 같음");
// 9. 디졸브, 카메라 상대, 묶기.
check(isNear(result.dissolve.dissolved, result.dissolve.whole / 2, 250), "반이 녹은 드리우개의 그림자 화소 " + result.dissolve.dissolved + " / " + result.dissolve.whole);
check(result.dissolve.left === 255 && result.dissolve.right === 0, "녹은 왼쪽은 비고 남은 오른쪽은 가림 " + result.dissolve.left + ", " + result.dissolve.right);
check(isNear(result.alphaTest.cut, result.dissolve.whole / 2, 250) && result.alphaTest.left === 255 && result.alphaTest.right === 0, "알파 시험으로 반을 오린 드리우개의 그림자 " + JSON.stringify(result.alphaTest));
check(result.relative.differenceCount <= 40, "카메라 상대 렌더링의 화면이 같음 (다른 화소 " + result.relative.differenceCount + ")");
const expectedRelative = 255 * Math.exp(-3 * 0.6 * Math.SQRT2);
check(isNear(result.relative.inside, expectedRelative, 2) && isNear(result.relative.worldInside, expectedRelative, 2), "카메라 상대 렌더링의 꿰뚫음 " + result.relative.inside + ", " + result.relative.worldInside + " (손셈 " + expectedRelative.toFixed(1) + ")");
checkEqual(result.batch.same, 1, "꿰뚫음이 같은 두 그리기는 하나로 묶음");
checkEqual(result.batch.different, 2, "꿰뚫음이 다른 두 그리기는 묶지 않음");
// 10. 미리 짓기.
checkEqual(result.prewarmLinkCount, 0, "미리 지은 뒤 캐릭터 칸을 켠 첫 프레임의 링크 수");
console.log("탐침: 장면 " + result.plain.inside + "/" + result.plain.dark + " 칸 " + result.region.topInside + "/" + result.region.topDark + "/" + result.region.bothDark + " Lit " + [result.lit.topInside, result.lit.bottomInside, result.lit.outside].join("/") + " 계단 " + result.edgeList.map((edge) => edge.scene.error.toFixed(3) + ">" + edge.character.error.toFixed(3)).join(" ") + " 꿰뚫음 " + result.extinctionList.map((extinction) => extinction.values.join("/")).join(" ") + " 디졸브 " + result.dissolve.whole + "/" + result.dissolve.dissolved + " 상대 " + result.relative.inside);
finish("캐릭터 그림자 칸과 그림자 꿰뚫음");
