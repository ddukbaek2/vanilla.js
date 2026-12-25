//==============================================================================
// 메시 꼴 재질(LitMaterial, UnlitMaterial)의 디졸브 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/meshdissolvechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 2 x 2 판을 128 x 128 화면에 그린다. (직교, 월드 1 이 32 화소, 판은 64 x 64 화소)
// - 몸, 해 그림자, 선의 판이 덮은 화소가 같은 디졸브 꼴의 툰 그리기와 같다. (마스크, 상자 투영 마스크, 텍스처 좌표, 모형 자리, 값 잡음, 알파 시험과 같이)
// - 점광과 스포트라이트의 그림자 아틀라스에 드리운 그늘도 툰과 같은 화소이고, 진행 0, 0.25, 0.5 의 끊긴 자리가 손셈과 맞고, 진행 1 은 그늘이 없다.
// - 경계 색과 빛남은 손셈과 같다. 비치는 그리기는 불투명도에 남김을 곱한다. 틴트는 경계 색을 물들이지 않는다.
// - 진행 0 은 디졸브를 끈 화면과 바이트까지 같고, 진행 1 은 아무것도 남지 않는다.
// - 그리기 줄은 같은 디졸브끼리 묶고 다른 것은 나눈다. 묶어 그린 화면, 인스턴스 버퍼로 그린 화면, 바로 그린 화면이 같다.
// - 미리 짓기 뒤에는 디졸브를 처음 켠 프레임에 linkProgram 이 0 번이다. (dissolveMode 를 준 것, 옵션 dissolve 를 준 것)
// - 키워드 dissolve 를 갖추지 않은 셰이더의 재질은 몸, 그림자, 선의 판 어디에서도 녹지 않는다.
// - GL 오류가 없다. 끝에 찍는 줄은 러스트 판 tests/meshdissolve.rs 와 같은 값이다.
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
		response.end("<!doctype html><title>meshdissolve</title><body></body>");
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
	const { ToonRenderer, DrawQueue3D, ScreenOutline, MeshBuilder, LitMaterial, UnlitMaterial, ToonMaterial, ToonDissolveMode, Shader, ShaderLibrary, ShaderPass, ShadowAtlas, ShadowMap, ShadowFilter, createBoxGeometry, Matrix4, Vector3 } = await import("/import.js");
	const SIZE = 128;
	const PLATE = 64;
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
	const createPlate = (targetRenderer, size = 1) => {
		const builder = new MeshBuilder();
		builder.addTriangles(new Float32Array([-size, -size, 0, size, -size, 0, size, size, 0, -size, size, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, false, null, null, new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]));
		return targetRenderer.createMesh(builder.readArrays());
	};
	const plate = createPlate(renderer);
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
	const drawPlate = (options) => {
		const queue = new DrawQueue3D();
		queue.addMesh(plate, identity, options);
		return drawQueue(queue);
	};
	const countDifferent = (first, second) => {
		let count = 0;
		for (let index = 0; index < first.length; index += 4) {
			count += first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] ? 1 : 0;
		}
		return count;
	};
	// 판 안의 화소. (column 과 row 는 판의 왼쪽 아래부터)
	const readPlatePixel = (pixels, column, row) => Array.from(pixels.subarray(((row + PLATE / 2) * SIZE + column + PLATE / 2) * 4, ((row + PLATE / 2) * SIZE + column + PLATE / 2) * 4 + 4));

	// 1. 몸, 해 그림자, 선의 판이 덮은 화소. (같은 꼴의 툰과 같다)
	const maskPixels = new Uint8Array(16 * 16 * 4).fill(255);
	const cutPixels = new Uint8Array(16 * 16 * 4).fill(255);
	for (let index = 0; index < 256; ++index) {
		maskPixels[index * 4 + 3] = ((index % 16) * 7 + (index >> 4) * 13) % 16 * 17;
		cutPixels[index * 4 + 3] = index % 16 < 4 ? 0 : 255;
	}
	const textureOptions = { isMipmapped: false, isRepeated: true, isFiltered: false };
	const maskTexture = renderer.createTexture({ width: 16, height: 16, data: maskPixels }, textureOptions);
	const cutTexture = renderer.createTexture({ width: 16, height: 16, data: cutPixels }, textureOptions);
	const shadowMap = new ShadowMap(gl, 512);
	shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, 0, -1), 2, 5, 20);
	renderer.setShadowFilter(ShadowFilter.hard);
	const wallMaterial = new LitMaterial({ name: "wall" });
	const outline = new ScreenOutline(gl);
	outline.setWidth(0);
	outline.setCrease(60, 0, 0);
	const plateFramebuffer = gl.createFramebuffer();
	const drawMasks = (options) => {
		const bodyPixels = drawPlate(options);
		const casterQueue = new DrawQueue3D();
		casterQueue.addMesh(plate, identity, options);
		casterQueue.drawShadows(renderer, shadowMap);
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		renderer.setShadow(shadowMap, 1);
		const wallQueue = new DrawQueue3D();
		wallQueue.addMesh(wall, identity, { material: wallMaterial });
		const shadowPixels = drawQueue(wallQueue);
		renderer.setShadow(null, 0);
		renderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
		const lineQueue = new DrawQueue3D();
		lineQueue.setScreenOutline(outline);
		lineQueue.addMesh(plate, identity, Object.assign({ lineId: 9 }, options));
		drawQueue(lineQueue);
		gl.bindFramebuffer(gl.FRAMEBUFFER, plateFramebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outline.getLineTarget().lineTexture, 0);
		const linePixels = readPixels();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		const masks = { body: [], shadow: [], line: [] };
		for (let index = 0; index < SIZE * SIZE * 4; index += 4) {
			masks.body.push(bodyPixels[index] + bodyPixels[index + 1] + bodyPixels[index + 2] > 0);
			masks.shadow.push(shadowPixels[index] === 0);
			masks.line.push(linePixels[index + 2] === 9);
		}
		return masks;
	};
	const countMask = (mask, other = null) => mask.reduce((count, isSet, index) => count + (isSet !== (other !== null && other[index]) ? 1 : 0), 0);
	const toonMaterial = new ToonMaterial({ name: "toon" });
	const litMaterial = new LitMaterial({ name: "lit", baseColorFactor: [0.25, 0.5, 0.125] });
	const unlitMaterial = new UnlitMaterial({ name: "unlit", baseColorFactor: [0.25, 0.5, 0.125] });
	const cutLitMaterial = new LitMaterial({ name: "cutLit", baseColorTexture: cutTexture });
	const uvDissolve = { dissolveMode: ToonDissolveMode.uv, dissolveDirection: [1, 0] };
	const caseList = [
		["마스크", { dissolveMode: ToonDissolveMode.mask, dissolveAmount: 0.5, controlTexture: maskTexture }, {}],
		["마스크 옮김", { dissolveMode: ToonDissolveMode.mask, dissolveAmount: 0.3, controlTexture: maskTexture, uvTransform: [0.125, 0.25, 0.5, 0.5] }, {}],
		["마스크 상자 투영", { dissolveMode: ToonDissolveMode.mask, dissolveAmount: 0.5, controlTexture: maskTexture, boxProjectionScale: 0.75 }, {}],
		["텍스처 좌표", Object.assign({ dissolveAmount: 0.25 }, uvDissolve), {}],
		["모형 자리", { dissolveMode: ToonDissolveMode.position, dissolveAmount: 0.5, dissolveOrigin: [-1, -1, 0], dissolveDirection: [1, 1, 0] }, {}],
		["값 잡음", Object.assign({ dissolveAmount: 0.5, dissolveNoiseStrength: 0.8, dissolveNoiseScale: 12 }, uvDissolve), {}],
		["알파 시험과 같이", { dissolveMode: ToonDissolveMode.uv, dissolveAmount: 0.5, dissolveDirection: [0, 1], alphaCutoff: 0.5 }, { isCut: true }],
	];
	for (const [name, options, { isCut }] of caseList) {
		const toonMasks = drawMasks(Object.assign({ material: toonMaterial, hasOutline: false }, options, isCut ? { baseColorTexture: cutTexture } : {}));
		const toonCount = countMask(toonMasks.body);
		check(toonCount > 400 && toonCount < 3900 && countMask(toonMasks.body, toonMasks.line) === 0, `${name}: 툰의 몸과 선의 판이 같음 (${toonCount}, ${countMask(toonMasks.line)})`);
		for (const [materialName, material] of isCut ? [["Lit", cutLitMaterial]] : [["Lit", litMaterial], ["Unlit", unlitMaterial]]) {
			const masks = drawMasks(Object.assign({ material: material }, options));
			const differenceList = ["body", "shadow", "line"].map((maskName) => countMask(masks[maskName], toonMasks[maskName]));
			lineList.push(`${name} ${materialName}: 덮은 화소 ${countMask(masks.body)}/${countMask(masks.shadow)}/${countMask(masks.line)}, 툰과 다른 화소 ${differenceList.join("/")}`);
			check(differenceList.every((count) => count === 0), `${name} ${materialName}: 몸, 그림자, 선의 판이 툰과 같은 자리에서 녹음 (${differenceList})`);
		}
	}

	// 2. 경계 색과 빛남. (진행 0.25, 경계 폭 0.25, 값은 가로 자리)
	{
		const decode = (value) => Math.pow(value, 2.2);
		const encode = (value) => 255 * Math.pow(Math.min(1, Math.max(0, value)), 1 / 2.2);
		const edgeOptions = Object.assign({ dissolveAmount: 0.25, dissolveEdgeWidth: 0.25, dissolveColor: [1, 0.5, 0], dissolveEmission: 0.5, tintColor: [0.5, 1, 1, 1] }, uvDissolve);
		const edgeColor = [1, 0.5, 0].map(decode);
		const baseColor = [0.25 * decode(0.5), 0.5, 0.125];
		const readExpected = (column) => {
			const value = (column + 0.5) / PLATE;
			if (value < 0.25) {
				return [0, 0, 0];
			}
			const step = Math.min(1, (value - 0.25) / 0.25);
			const edge = 1 - step * step * (3 - 2 * step);
			return baseColor.map((base, channel) => encode(base + (edgeColor[channel] - base) * edge + edgeColor[channel] * 0.5 * edge));
		};
		for (const [name, material] of [["Lit", litMaterial], ["Unlit", unlitMaterial]]) {
			const pixels = drawPlate(Object.assign({ material: material }, edgeOptions));
			let wrongCount = 0;
			for (let column = 0; column < PLATE; ++column) {
				const pixel = readPlatePixel(pixels, column, 20);
				wrongCount += readExpected(column).every((value, channel) => Math.abs(pixel[channel] - value) <= 1) ? 0 : 1;
			}
			lineList.push(`${name} 경계 색: ${[8, 16, 24, 40].map((column) => readPlatePixel(pixels, column, 20).slice(0, 3).join("/")).join(", ")}, 손셈과 다른 자리 ${wrongCount}`);
			check(wrongCount === 0, `${name}: 경계 색과 빛남이 손셈과 같음 (${wrongCount}, ${readPlatePixel(pixels, 24, 20)}, 바란 것 ${readExpected(24)})`);
		}
		// 비치는 그리기. (불투명도 0.5 x 남김, 부드러움 0.25)
		const fadedPixels = drawPlate(Object.assign({ material: unlitMaterial, alpha: 0.5, dissolveAmount: 0.5, dissolveFeather: 0.25, dissolveEdgeWidth: 0 }, uvDissolve));
		let wrongCount = 0;
		for (let column = 0; column < PLATE; ++column) {
			const step = Math.min(1, Math.max(0, ((column + 0.5) / PLATE - 0.25) / 0.5));
			const opacity = 0.5 * step * step * (3 - 2 * step);
			const pixel = readPlatePixel(fadedPixels, column, 20);
			wrongCount += [0.25, 0.5, 0.125].every((value, channel) => Math.abs(pixel[channel] - encode(value) * opacity) <= 1) ? 0 : 1;
		}
		lineList.push(`비치는 디졸브: ${[8, 24, 32, 60].map((column) => readPlatePixel(fadedPixels, column, 20).slice(0, 3).join("/")).join(", ")}, 손셈과 다른 자리 ${wrongCount}`);
		check(wrongCount === 0, `비치는 그리기는 남김을 불투명도에 곱함 (${wrongCount})`);
	}

	// 3. 진행 0 과 1.
	for (const [name, material] of [["Lit", litMaterial], ["Unlit", unlitMaterial]]) {
		const plainPixels = drawPlate({ material: material });
		const startCount = countDifferent(plainPixels, drawPlate(Object.assign({ material: material, dissolveAmount: 0 }, uvDissolve)));
		const endCount = countMask(drawMasks(Object.assign({ material: material, dissolveAmount: 1 }, uvDissolve)).body);
		lineList.push(`${name}: 진행 0 의 다른 화소 ${startCount}, 진행 1 의 남은 화소 ${endCount}`);
		check(startCount === 0 && endCount === 0, `${name}: 진행 0 은 그대로, 1 은 모두 녹음 (${startCount}, ${endCount})`);
	}

	// 4. 그리기 줄의 묶기와 인스턴스 버퍼.
	{
		const smallPlate = createPlate(renderer, 0.2);
		const matrixList = Array.from({ length: 16 }, (unused, index) => Matrix4.createTranslation((index % 4) - 1.5, Math.floor(index / 4) - 1.5, 0));
		const readOptions = (index) => Object.assign({ material: litMaterial, dissolveAmount: index < 8 ? 0.25 : 0.5 }, uvDissolve);
		const queue = new DrawQueue3D();
		matrixList.forEach((matrix, index) => queue.addMesh(smallPlate, matrix, readOptions(index)));
		const batchedPixels = drawQueue(queue);
		const batchedCallCount = renderer.getFrameStatistics().drawCallCount;
		clearFrame();
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		matrixList.forEach((matrix, index) => renderer.drawMesh(smallPlate, matrix, readOptions(index)));
		renderer.endFrame();
		const directPixels = readPixels();
		const layout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
		clearFrame();
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		for (const firstIndex of [0, 8]) {
			const instanceData = new Float32Array(8 * 16);
			matrixList.slice(firstIndex, firstIndex + 8).forEach((matrix, index) => instanceData.set(matrix.getElements(), index * 16));
			renderer.drawMeshInstanceBuffer(smallPlate, renderer.createInstanceBuffer(layout, instanceData), 8, readOptions(firstIndex));
		}
		renderer.endFrame();
		const bufferedPixels = readPixels();
		const drawnCount = countDifferent(directPixels, new Uint8Array(directPixels.length));
		const differenceList = [countDifferent(directPixels, batchedPixels), countDifferent(directPixels, bufferedPixels)];
		lineList.push(`묶기: 그린 화소 ${drawnCount}, 묶어 그린 그리기 ${batchedCallCount}, 바로 그린 것과 다른 화소 ${differenceList.join("/")}`);
		check(batchedCallCount === 2 && drawnCount > 500 && differenceList.every((count) => count === 0), `같은 디졸브끼리 묶고 화면이 같음 (${batchedCallCount}, ${drawnCount}, ${differenceList})`);
	}

	// 5. 미리 짓기. (진행 0 에서 짓고 0.5 를 그린다)
	for (const [name, plannedOptions, prewarmOptions] of [["dissolveMode 를 준 것", uvDissolve, {}], ["옵션 dissolve", {}, { dissolve: true }]]) {
		const prewarmContext = createContext();
		const prewarmRenderer = createRenderer(prewarmContext);
		const prewarmPlate = createPlate(prewarmRenderer);
		const prewarmOutline = new ScreenOutline(prewarmContext);
		const prewarmShadowMap = new ShadowMap(prewarmContext, 64);
		const buildQueue = (options) => {
			const queue = new DrawQueue3D();
			queue.setScreenOutline(prewarmOutline);
			for (const material of [litMaterial, unlitMaterial]) {
				queue.addMesh(prewarmPlate, identity, Object.assign({ material: material }, options));
			}
			return queue;
		};
		await prewarmRenderer.prewarmDrawQueue(buildQueue(plannedOptions), prewarmOptions).wait();
		let linkCount = 0;
		const linkProgram = prewarmContext.linkProgram.bind(prewarmContext);
		prewarmContext.linkProgram = (program) => {
			linkCount += 1;
			linkProgram(program);
		};
		clearFrame(prewarmContext);
		for (const amount of [0, 0.5]) {
			const queue = buildQueue(Object.assign({ dissolveAmount: amount }, uvDissolve));
			queue.drawShadows(prewarmRenderer, prewarmShadowMap);
			queue.drawWithMatrices(prewarmRenderer, viewMatrix, projectionMatrix);
		}
		lineList.push(`미리 짓기 (${name}): 그린 프레임의 linkProgram ${linkCount}`);
		check(linkCount === 0 && prewarmContext.getError() === 0, `미리 짓기 (${name}) 뒤 짓지 않음 (${linkCount})`);
	}

	// 6. 키워드 dissolve 를 갖추지 않은 셰이더.
	{
		const plainShader = new Shader({
			name: "test/plainUnlit",
			passList: [ShaderPass.forward, ShaderPass.shadowCaster, ShaderPass.depthNormals],
			materialKeywordList: ["baseTexture"],
			sceneKeywordList: [],
			samplerList: [],
			composeSources: (request) => ShaderLibrary.find("vanilla/unlit").readProgramSources(Object.assign({}, request, { materialKeywordMask: 0, sceneKeywordMask: 0 })),
		});
		class PlainMaterial extends UnlitMaterial {
			getShader() {
				return plainShader;
			}
		}
		const masks = drawMasks(Object.assign({ material: new PlainMaterial({ name: "plain" }), dissolveAmount: 0.5 }, uvDissolve));
		const countList = [masks.body, masks.shadow, masks.line].map((mask) => countMask(mask));
		lineList.push(`갖추지 않은 셰이더: 덮은 화소 ${countList.join("/")}`);
		check(countList.every((count) => count === PLATE * PLATE), `갖추지 않은 셰이더의 재질은 녹지 않음 (${countList})`);
	}

	// 7. 점광과 스포트라이트의 그림자. (바닥 위 1 에 뜬 2 x 2 판을 높이 3 의 빛이 비춘다, 위에서 내려다본다, 그늘은 1.5 배라 96 x 96 화소이고 가로 16 부터 111 까지)
	{
		const casterBuilder = new MeshBuilder();
		casterBuilder.addTriangles(new Float32Array([-1, 0, 1, 1, 0, 1, 1, 0, -1, -1, 0, -1]), new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, false, null, null, new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]));
		const caster = renderer.createMesh(casterBuilder.readArrays());
		const groundBuilder = new MeshBuilder();
		groundBuilder.addPart(createBoxGeometry(8, 0.2, 8), Matrix4.createTranslation(0, -0.1, 0), "#ffffff", { hasOutline: false });
		const ground = renderer.createMesh(groundBuilder.readArrays());
		const topViewMatrix = Matrix4.createLookAt(Vector3.create(0, 6, 0), Vector3.create(0, 0, 0), Vector3.create(0, 0, -1));
		const casterMatrix = Matrix4.createTranslation(0, 1, 0);
		const shadowAtlas = new ShadowAtlas(gl, 2048, 512);
		renderer.setLight([0, -1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		// 바닥의 밝기. (빛만 켜서 그림자 말고는 어둡게 하는 것이 없다)
		const drawGround = (options) => {
			const casterQueue = new DrawQueue3D();
			if (options !== null) {
				casterQueue.addMesh(caster, casterMatrix, options);
			}
			casterQueue.drawLocalShadows(renderer, shadowAtlas);
			const groundQueue = new DrawQueue3D();
			groundQueue.addMesh(ground, identity, { material: wallMaterial });
			clearFrame();
			groundQueue.drawWithMatrices(renderer, topViewMatrix, projectionMatrix);
			const pixels = readPixels();
			return Array.from({ length: SIZE * SIZE }, (unused, index) => pixels[index * 4]);
		};
		for (const [lightName, coneOptions] of [["점광", {}], ["스포트라이트", { direction: [0, -1, 0], innerConeAngle: 1, outerConeAngle: 1.1 }]]) {
			renderer.setPointLights([Object.assign({ position: [0, 3, 0], color: [1, 1, 1], intensity: 1, range: 8, decay: 0, castsShadow: true }, coneOptions)]);
			shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
			renderer.setLocalShadows(shadowAtlas, 1);
			const litGround = drawGround(null);
			check(litGround.every((value) => value > 0), `${lightName}: 판이 없으면 바닥이 모두 빛을 받음`);
			// 그늘은 받은 빛이 판이 없을 때의 반보다 적은 화소다. (가장자리는 3x3 PCF 로 풀리고 그 가운데가 판의 끝이다)
			const drawShade = (options) => drawGround(options).map((value, index) => value < litGround[index] * Math.pow(0.5, 1 / 2.2));
			for (const [amount, expectedLeft] of [[0, 16], [0.25, 40], [0.5, 64], [1, -1]]) {
				const options = Object.assign({}, uvDissolve, { dissolveAmount: amount });
				const maskList = [{ material: toonMaterial, hasOutline: false }, { material: litMaterial }, { material: unlitMaterial }].map((entry) => drawShade(Object.assign(entry, options)));
				const countList = maskList.map((mask) => countMask(mask));
				const columnList = maskList.map((mask) => mask.reduce((columns, isShadowed, index) => isShadowed ? [Math.min(columns[0], index % SIZE), Math.max(columns[1], index % SIZE)] : columns, [SIZE, -1]));
				const differenceList = maskList.map((mask) => countMask(mask, maskList[0]));
				lineList.push(`${lightName} 진행 ${amount}: 그늘 화소 (툰, Lit, Unlit) ${countList.join("/")}, 가로 ${columnList[1][1] >= 0 ? columnList[1].join("~") : "없음"}, 툰과 다른 화소 ${differenceList[1]}/${differenceList[2]}`);
				check(differenceList.every((count) => count === 0), `${lightName} 진행 ${amount}: 그늘이 툰과 같은 화소 (${countList}, ${differenceList})`);
				if (amount === 1) {
					check(countList.every((count) => count === 0), `${lightName} 진행 1: 그늘이 없음 (${countList})`);
					continue;
				}
				// 바닥은 받는 자리를 노멀 쪽으로 한 텍셀쯤 띄워 읽어(LOCAL_SHADOW_GLSL) 그늘이 변마다 한 화소까지 안쪽일 수 있다. 화소 수는 그 둘레만큼 봐준다.
				const expectedCount = (112 - expectedLeft) * 96;
				check(columnList.every((columns) => Math.abs(columns[0] - expectedLeft) <= 1 && Math.abs(columns[1] - 111) <= 1), `${lightName} 진행 ${amount}: 끊긴 자리가 손셈과 맞음 (${JSON.stringify(columnList)}, 바란 왼쪽 끝 ${expectedLeft})`);
				check(countList.every((count) => Math.abs(count - expectedCount) <= (112 - expectedLeft + 96) * 2), `${lightName} 진행 ${amount}: 그늘 화소 수가 손셈과 맞음 (${countList}, 바란 것 ${expectedCount})`);
			}
		}
		renderer.setLocalShadows(null);
		renderer.setPointLights([]);
	}
	const glError = gl.getError();
	check(glError === 0, `GL 오류 없음 (${glError})`);
	return { resultList: resultList, lineList: lineList };
}

const consoleErrorList = [];
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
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
finish("meshdissolvechrome");
