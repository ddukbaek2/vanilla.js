//==============================================================================
// 툰 텍스처 좌표의 움직임(그리기 꼴 uvMotion)과 림 들기(setRimLift)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonuvmotionchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 얇은 상자를 128 x 128 화면에 그린다. (직교, 월드 1 이 32 화소)
// - 움직임을 준 그리기의 몸, 껍데기 바깥선(굵기, 색, 바탕 텍스처), 해 그림자, 선의 판, 가짜 그림자가 같은 식으로 옮긴 UV 를 꼭짓점에 구운 모형과 같다. (돌림, 중심, 비스듬한 축, 옮김과 배, 고른 마스크)
// - 자리마다 다른 마스크는 화소마다 손셈한 좌표와 같다.
// - 칸을 비운 움직임은 주지 않은 그리기와 화면이 같고, 셰이더를 든 재질에는 걸리지 않는다.
// - 알파 시험 드리우개의 각이 바뀌면 그림자 맵을 다시 그리고, 그대로면 다시 그리지 않는다.
// - 미리 짓기 뒤에는 움직임을 준 프레임에 linkProgram 이 0 번이다.
// - 림 들기는 1 - N.V 에 더한 손셈과 같고, 0 은 주지 않은 화면과 바이트까지 같다.
// - GL 오류가 없다. 끝에 찍는 줄은 러스트 판 src/graphics3d/toon/toonuvmotiontests.rs 와 같은 값이다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>toonuvmotion</title><body></body>");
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

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 와 찍을 값을 돌려준다)
//==============================================================================
async function runPageTest() {
	const { ToonRenderer, DrawQueue3D, ScreenOutline, MeshBuilder, LitMaterial, ToonMaterial, ShadowMap, ShadowFilter, createBoxGeometry, Matrix4, Vector3 } = await import("/import.js");
	const SIZE = 128;
	const resultList = [];
	const lineList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const createContext = () => {
		const canvas = document.createElement("canvas");
		canvas.width = SIZE;
		canvas.height = SIZE;
		return canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
	};
	const gl = createContext();
	const identity = Matrix4.createIdentity();
	const createRenderer = (targetGl) => {
		const targetRenderer = new ToonRenderer(targetGl);
		targetRenderer.setAsyncProgramBuild(false);
		targetRenderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
		return targetRenderer;
	};
	const renderer = createRenderer(gl);
	const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	const projectionMatrix = Matrix4.createOrthographic(-2, 2, -2, 2, 0.1, 20);
	// UV 를 moveEvent 로 옮겨 구운 상자. (앞면의 UV 는 왼쪽 아래가 0, 0 인지와 상관없이 두 모형이 같은 처음 값에서 나온다)
	const createPlate = (targetRenderer, moveEvent) => {
		const geometry = createBoxGeometry(2, 2, 0.2);
		const uvs = new Float32Array(geometry.uvs);
		for (let index = 0; index < uvs.length; index += 2) {
			uvs.set(moveEvent(uvs[index], uvs[index + 1]), index);
		}
		const builder = new MeshBuilder();
		builder.addPart(Object.assign({}, geometry, { uvs: uvs }), identity, "#ffffff", { outlineWidth: 0.2 });
		return targetRenderer.createMesh(builder.readArrays());
	};
	const plate = createPlate(renderer, (u, v) => [u, v]);
	const wallBuilder = new MeshBuilder();
	wallBuilder.addPart(createBoxGeometry(8, 8, 0.1), Matrix4.createTranslation(0, 0, -1), "#ffffff", { hasOutline: false });
	const wall = renderer.createMesh(wallBuilder.readArrays());
	const readPixels = () => {
		const pixels = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const clearFrame = (targetGl = gl) => {
		targetGl.bindFramebuffer(targetGl.FRAMEBUFFER, null);
		targetGl.viewport(0, 0, SIZE, SIZE);
		targetGl.clearColor(0, 0, 0, 1);
		targetGl.clear(targetGl.COLOR_BUFFER_BIT | targetGl.DEPTH_BUFFER_BIT);
	};
	const drawQueue = (queue) => {
		clearFrame();
		queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		return readPixels();
	};
	const drawMesh = (mesh, options) => {
		const queue = new DrawQueue3D();
		queue.addMesh(mesh, identity, options);
		return drawQueue(queue);
	};
	// isBorder 면 판(가운데 64 x 64)의 바깥, 곧 껍데기만 센다.
	const readDifference = (first, second, isBorder = false) => {
		let count = 0;
		let maximum = 0;
		for (let index = 0; index < first.length; index += 4) {
			const [column, row] = [index / 4 % SIZE, Math.floor(index / 4 / SIZE)];
			if (isBorder && column >= 32 && column < 96 && row >= 32 && row < 96) {
				continue;
			}
			const difference = Math.max(...[0, 1, 2].map((channel) => Math.abs(first[index + channel] - second[index + channel])));
			count += difference > 2 ? 1 : 0;
			maximum = Math.max(maximum, difference);
		}
		return { count: count, maximum: maximum };
	};

	// 이음매 없이 되풀이되는 무늬. (알파는 문턱 0.5 로 잘리는 물결)
	const createWave = (size, readTexel) => {
		const data = new Uint8Array(size * size * 4);
		for (let row = 0; row < size; ++row) {
			for (let column = 0; column < size; ++column) {
				data.set(readTexel((column + 0.5) / size, (row + 0.5) / size), (row * size + column) * 4);
			}
		}
		return { width: size, height: size, data: data };
	};
	const wave = (value, frequency = 1) => Math.sin(value * frequency * Math.PI * 2) * 0.45 + 0.5;
	const textureOptions = { isMipmapped: false, isRepeated: true, isFiltered: true, isColorData: false };
	const patternTexture = renderer.createTexture(createWave(64, (u, v) => [wave(u) * 255, wave(v) * 255, wave(u + v) * 255, (wave(u, 2) + wave(v)) * 127]), textureOptions);
	const createEvenTexture = (value) => renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([value, 0, 0, 255]) }, textureOptions);
	const halfTexture = createEvenTexture(51); // 0.2.
	const blackTexture = createEvenTexture(0);

	const shadowMap = new ShadowMap(gl, 512);
	shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, 0, -1), 2, 5, 20);
	renderer.setShadowFilter(ShadowFilter.hard);
	const wallMaterial = new LitMaterial({ name: "wall" });
	const lineOutline = new ScreenOutline(gl);
	lineOutline.setWidth(0);
	lineOutline.setCrease(60, 0, 0);
	const plateFramebuffer = gl.createFramebuffer();
	const drawPasses = (mesh, options) => {
		const cutOptions = Object.assign({}, options, { alphaCutoff: 0.5, hasOutline: false });
		const passes = { body: drawMesh(mesh, Object.assign({ hasOutline: false }, options)) };
		passes.cut = drawMesh(mesh, cutOptions);
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]); // 선의 색에는 해의 색이 곱해진다.
		for (const [name, outlineOptions] of [["outlineWidth", { outlineWidthTexture: patternTexture }], ["outlineColor", { outlineColorTexture: patternTexture }], ["outlineBase", { outlineBaseColorBlend: 1 }], ["outlineAll", { outlineWidthTexture: patternTexture, outlineColorTexture: patternTexture, outlineBaseColorBlend: 0.5 }]]) {
			passes[name] = drawMesh(mesh, Object.assign({ outlineColor: [1, 1, 1, 1] }, options, outlineOptions));
		}
		const casterQueue = new DrawQueue3D();
		casterQueue.addMesh(mesh, identity, cutOptions);
		casterQueue.drawShadows(renderer, shadowMap);
		renderer.setShadow(shadowMap, 1);
		passes.shadow = drawMesh(wall, { material: wallMaterial });
		renderer.setShadow(null, 0);
		renderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
		const lineQueue = new DrawQueue3D();
		lineQueue.setScreenOutline(lineOutline);
		lineQueue.addMesh(mesh, identity, Object.assign({ lineId: 9 }, cutOptions));
		drawQueue(lineQueue);
		gl.bindFramebuffer(gl.FRAMEBUFFER, plateFramebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, lineOutline.getLineTarget().lineTexture, 0);
		passes.line = readPixels();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		const fakeQueue = new DrawQueue3D();
		fakeQueue.addMesh(wall, identity, { material: wallMaterial });
		fakeQueue.addMesh(mesh, identity, Object.assign({}, cutOptions, { isFakeShadow: true, fakeShadowOffset: 0.1, fakeShadowColor: [0.2, 0.4, 0.6] }));
		passes.fakeShadow = drawQueue(fakeQueue);
		return passes;
	};

	// 움직임의 식. (축은 열 둘, u' = 중심 + cos x (uv - 중심) + sin x B (uv - 중심) + 옮김)
	const applyMotion = (u, v, { rotation = 0, pivot = [0.5, 0.5], axes = [1, 0, 0, 1] }, uvTransform, amount) => {
		const angle = rotation * amount;
		const [scaledU, scaledV] = [u * uvTransform[2] - pivot[0], v * uvTransform[3] - pivot[1]];
		// 축의 좌표로 옮겨 돌리고 되돌린다.
		const determinant = axes[0] * axes[3] - axes[1] * axes[2];
		const localU = (axes[3] * scaledU - axes[2] * scaledV) / determinant;
		const localV = (axes[0] * scaledV - axes[1] * scaledU) / determinant;
		const turnedU = Math.cos(angle) * localU + Math.sin(angle) * localV;
		const turnedV = Math.cos(angle) * localV - Math.sin(angle) * localU;
		return [axes[0] * turnedU + axes[2] * turnedV + pivot[0] + uvTransform[0] * amount, axes[1] * turnedU + axes[3] * turnedV + pivot[1] + uvTransform[1] * amount];
	};

	// 1. 꼭짓점에 구운 모형과 견주기.
	const caseList = [
		["돌림", { rotation: 0.7 }, [0, 0, 1, 1], 1],
		["중심과 옮김", { rotation: -2.1, pivot: [0.1, 0.8] }, [0.3, -0.2, 1, 1], 1],
		["비스듬한 축과 배", { rotation: 1.3, pivot: [-0.4, 0.6], axes: [0.8, 0.6, -1.2, 1.6] }, [0.15, 0.4, 1.5, 0.75], 1],
		["고른 마스크", { rotation: 4, maskTexture: halfTexture }, [0.9, 0.6, 1, 1], 0.2],
		["검은 마스크", { rotation: 4, maskTexture: blackTexture }, [0.9, 0.6, 1, 1], 0],
	];
	for (const [name, uvMotion, uvTransform, amount] of caseList) {
		const bakedPlate = createPlate(renderer, (u, v) => applyMotion(u, v, uvMotion, uvTransform, amount));
		const movedPasses = drawPasses(plate, { baseColorTexture: patternTexture, uvTransform: uvTransform, uvMotion: uvMotion });
		const bakedPasses = drawPasses(bakedPlate, { baseColorTexture: patternTexture });
		const stillPasses = drawPasses(plate, { baseColorTexture: patternTexture, uvTransform: uvTransform });
		const differenceTable = {};
		for (const passName of Object.keys(movedPasses)) {
			differenceTable[passName] = [readDifference(movedPasses[passName], bakedPasses[passName]), readDifference(movedPasses[passName], stillPasses[passName], passName.startsWith("outline"))];
		}
		lineList.push(`${name}: 구운 것과 다른 화소(가장 큰 차이) ${Object.entries(differenceTable).map(([passName, [baked]]) => `${passName} ${baked.count}(${baked.maximum})`).join(", ")}, 움직이지 않은 것과 ${Object.values(differenceTable).map(([baked, still]) => still.count).join("/")}`);
		for (const [passName, [baked, still]] of Object.entries(differenceTable)) {
			// 잘리는 자리와 껍데기의 테두리는 소수 끝자리로 한 화소가 갈릴 수 있다.
			const isEdge = passName !== "body" && passName !== "outlineColor" && passName !== "outlineBase";
			check(baked.count <= (isEdge ? 12 : 0), `${name} ${passName}: 꼭짓점에 구운 것과 같음 (${baked.count}, ${baked.maximum})`);
			check(still.count > (amount === 1 ? 60 : 20), `${name} ${passName}: 움직임이 보임 (${still.count})`);
		}
	}

	// 2. 자리마다 다른 마스크. (마스크는 가로로 0 에서 1, 바탕은 좌표를 그대로 색으로 담은 비탈, 좌표가 0 ~ 1 안인 화소만 본다)
	{
		const rampTexture = renderer.createTexture(createWave(256, (u, v) => [u * 255, v * 255, 0, 255]), { isMipmapped: false, isRepeated: false, isFiltered: true, isColorData: false });
		const uvMotion = { rotation: 1.1, maskTexture: rampTexture };
		const uvTransform = [0.1, -0.15, 1, 1];
		const emissiveOptions = { hasOutline: false, tintColor: [0, 0, 0, 1], emissiveTexture: rampTexture, emissiveColor: [1, 1, 1] };
		const originalPixels = drawMesh(plate, emissiveOptions);
		const movedPixels = drawMesh(plate, Object.assign({ uvTransform: uvTransform, uvMotion: uvMotion }, emissiveOptions));
		let checkedCount = 0;
		let wrongCount = 0;
		for (let row = 34; row < 94; ++row) {
			for (let column = 34; column < 94; ++column) {
				const index = (row * SIZE + column) * 4;
				const [u, v] = [originalPixels[index] / 255, originalPixels[index + 1] / 255];
				const [movedU, movedV] = applyMotion(u, v, uvMotion, uvTransform, u);
				if (movedU < 0.02 || movedU > 0.98 || movedV < 0.02 || movedV > 0.98) {
					continue;
				}
				checkedCount += 1;
				wrongCount += Math.abs(movedPixels[index] - movedU * 255) <= 4 && Math.abs(movedPixels[index + 1] - movedV * 255) <= 4 ? 0 : 1;
			}
		}
		lineList.push(`비탈 마스크: 본 화소 ${checkedCount}, 손셈과 다른 화소 ${wrongCount}`);
		check(checkedCount > 2500 && wrongCount === 0, `비탈 마스크: 손셈과 같음 (${checkedCount}, ${wrongCount})`);
	}

	// 3. 칸을 비운 움직임, 셰이더를 든 재질, 쓸 수 없는 값.
	{
		const options = { baseColorTexture: patternTexture, uvTransform: [0.2, 0.1, 1.5, 1], outlineBaseColorBlend: 1 };
		const plainPixels = drawMesh(plate, options);
		const emptyDifference = readDifference(drawMesh(plate, Object.assign({ uvMotion: {} }, options)), plainPixels);
		const brokenDifference = readDifference(drawMesh(plate, Object.assign({ uvMotion: { rotation: NaN, pivot: [0], axes: [1, 0, 1, 0], maskTexture: null } }, options)), plainPixels);
		const litOptions = { material: new LitMaterial({ name: "lit", baseColorTexture: patternTexture }) };
		const litDifference = readDifference(drawMesh(plate, Object.assign({ uvMotion: { rotation: 1 } }, litOptions)), drawMesh(plate, litOptions));
		lineList.push(`비운 움직임 ${emptyDifference.maximum}, 쓸 수 없는 값 ${brokenDifference.maximum}, 셰이더를 든 재질 ${litDifference.maximum}`);
		check(emptyDifference.maximum <= 1 && brokenDifference.maximum <= 1 && litDifference.maximum === 0, `비운 움직임은 그대로 (${emptyDifference.maximum}, ${brokenDifference.maximum}, ${litDifference.maximum})`);
	}

	// 4. 멈춘 드리우개의 그림자 맵 되쓰기.
	{
		const uvMotion = { rotation: 0.4 };
		const casterOptions = { baseColorTexture: patternTexture, alphaCutoff: 0.5, hasOutline: false, uvMotion: uvMotion };
		const drawCasterFrame = () => {
			const queue = new DrawQueue3D();
			queue.addMesh(plate, identity, casterOptions);
			queue.drawShadows(renderer, shadowMap);
			renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
			renderer.setShadow(shadowMap, 1);
			const pixels = drawMesh(wall, { material: wallMaterial });
			renderer.setShadow(null, 0);
			return pixels;
		};
		drawCasterFrame();
		let stillPixels = null;
		for (let frame = 0; frame < 6; ++frame) {
			stillPixels = drawCasterFrame();
		}
		uvMotion.rotation = 1.9;
		const turnedPixels = drawCasterFrame();
		const freshPixels = drawPasses(plate, { baseColorTexture: patternTexture, uvMotion: { rotation: 1.9 } }).shadow;
		const turnedDifference = readDifference(turnedPixels, stillPixels);
		const freshDifference = readDifference(turnedPixels, freshPixels);
		lineList.push(`멈췄다 돈 드리우개: 앞 그림자와 다른 화소 ${turnedDifference.count}, 새로 그린 것과 다른 화소 ${freshDifference.count}`);
		check(turnedDifference.count > 100 && freshDifference.count === 0, `각이 바뀌면 그림자를 다시 그림 (${turnedDifference.count}, ${freshDifference.count})`);
		renderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
	}

	// 5. 미리 짓기.
	{
		const prewarmContext = createContext();
		const prewarmRenderer = createRenderer(prewarmContext);
		const prewarmPlate = createPlate(prewarmRenderer, (u, v) => [u, v]);
		const prewarmTexture = prewarmRenderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
		const prewarmOutline = new ScreenOutline(prewarmContext);
		const prewarmShadowMap = new ShadowMap(prewarmContext, 64);
		const toonMaterial = new ToonMaterial({ name: "prewarm" });
		const buildQueue = () => {
			const queue = new DrawQueue3D();
			queue.setScreenOutline(prewarmOutline);
			for (const options of [{}, { alphaCutoff: 0.5 }, { alphaCutoff: 0.5, isFakeShadow: true, fakeShadowOffset: 0.1 }]) {
				queue.addMesh(prewarmPlate, identity, Object.assign({ material: toonMaterial, baseColorTexture: prewarmTexture, outlineBaseColorBlend: 1, uvMotion: { rotation: 0.5 } }, options));
			}
			return queue;
		};
		await prewarmRenderer.prewarmDrawQueue(buildQueue()).wait();
		let linkCount = 0;
		const linkProgram = prewarmContext.linkProgram.bind(prewarmContext);
		prewarmContext.linkProgram = (program) => {
			linkCount += 1;
			linkProgram(program);
		};
		clearFrame(prewarmContext);
		const queue = buildQueue();
		queue.drawShadows(prewarmRenderer, prewarmShadowMap);
		queue.drawWithMatrices(prewarmRenderer, viewMatrix, projectionMatrix);
		lineList.push(`미리 짓기: 그린 프레임의 linkProgram ${linkCount}`);
		check(linkCount === 0 && prewarmContext.getError() === 0, `미리 짓기 뒤 짓지 않음 (${linkCount})`);
	}

	// 6. 림 들기. (판을 돌려 N.V 를 고르고, 빛은 모두 검정이라 림만 남는다)
	{
		const encode = (value) => 255 * Math.pow(Math.min(1, Math.max(0, value)), 1 / 2.2);
		const rimColor = [0.8, 0.4, 0.2];
		const angle = 0.9;
		const turnedMatrix = Matrix4.createRotationY(angle);
		const readRim = (options = {}) => {
			const queue = new DrawQueue3D();
			queue.addMesh(plate, turnedMatrix, Object.assign({ hasOutline: false, tintColor: [0, 0, 0, 1] }, options));
			const pixels = drawQueue(queue);
			const index = (64 * SIZE + 64) * 4;
			return { pixels: pixels, color: Array.from(pixels.subarray(index, index + 3)) };
		};
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		renderer.setRimLight(rimColor, 3);
		const plain = readRim();
		renderer.setRimLift(0);
		const zero = readRim();
		const colorList = [];
		for (const rimLift of [0.25, 1, -0.2, -1]) {
			renderer.setRimLift(rimLift);
			const { color } = readRim();
			const amount = Math.pow(Math.min(1, Math.max(0, 1 - Math.cos(angle) + rimLift)), 3);
			const expected = rimColor.map((value) => encode(value * amount));
			colorList.push(`${rimLift} ${color.join("/")}`);
			check(color.every((value, channel) => Math.abs(value - expected[channel]) <= 2), `림 들기 ${rimLift}: 손셈과 같음 (${color}, 바란 것 ${expected})`);
		}
		const keptLift = renderer.getLightSet().getRimLift();
		renderer.setRimLight(rimColor, 0);
		const offColor = readRim().color;
		renderer.setRimLift(0);
		lineList.push(`림 들기: 0 ${zero.color.join("/")}, ${colorList.join(", ")}, 림을 끈 것 ${offColor.join("/")}`);
		check(readDifference(plain.pixels, zero.pixels).maximum === 0, "림 들기 0 은 화면이 그대로");
		check(keptLift === -1 && offColor.every((value) => value === 0), `setRimLight 는 들기를 지우지 않고, 림을 끄면 들기도 없음 (${keptLift}, ${offColor})`);
	}
	const glError = gl.getError();
	check(glError === 0, `GL 오류 없음 (${glError})`);
	return { resultList: resultList, lineList: lineList };
}

const consoleErrorList = [];
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--no-sandbox", "--mute-audio"] });
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("favicon") && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + server.address().port + "/");
	const result = await page.evaluate(runPageTest);
	for (const line of result.lineList) {
		console.log(line);
	}
	for (const entry of result.resultList) {
		if (!entry.isPassed) {
			console.log("틀림: " + entry.message);
		}
	}
	for (const entry of result.resultList) {
		check(entry.isPassed, entry.message);
	}
}
finally {
	await browser.close();
	server.close();
}
check(consoleErrorList.length === 0, "콘솔 오류 없음 (" + consoleErrorList.join(" / ") + ")");
finish("toonuvmotionchrome");
