//==============================================================================
// 툰 디졸브의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toondissolvechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 빛을 받지 않는 회색 판(#808080, 2 x 2, UV 0 ~ 1)을 320 x 240 화면에 그린다. (직교, 월드 1 이 80 화소, 판은 160 x 160 화소)
// - 끄면(모드 none, 진행 0) 화소가 그대로다.
// - 모드 셋(mask, uv, position)과 진행 0, 0.25, 0.5, 1 의 남는 화소 수가 손셈과 같다. 진행 0 은 하나도 안 녹고 1 은 다 녹는다.
// - 값 잡음을 더한 남는 자리는 이 파일이 정수로 셈한 잡음과 화소마다 맞다. (녹는 경계에서 부동소수 오차로 갈리는 화소만 빼고)
// - 경계 색과 빛남은 경계 폭 안에만 있고 값이 손셈과 같다. (감마와 선형 색 공간)
// - 비치는 그리기는 불투명도에 남김을 곱한다. 깊이 먼저 그리기도 녹은 자리에 깊이를 남기지 않는다.
// - 알파 시험, LOD 교차 페이드와 같이 켜면 저마다 버린다. 품질 덜기는 디졸브를 덜지 않는다. 모프로 옮긴 모형은 녹는 경계가 표면과 같이 옮는다.
// - 껍데기 바깥선, 화면 공간 바깥선, 해 그림자, 점광 그림자, 스포트라이트 그림자가 녹은 자리에서 함께 사라진다. 화면 공간 바깥선과 모서리 어둠은 남은 반쪽만 한 판의 것과 화소까지 같다.
// - 바뀔 때만 그리는 그림자(onChange)는 진행 값이 바뀌면 따라 바뀌고, 경계 색만 바뀌면 다시 그리지 않는다.
// - 자동 인스턴싱은 디졸브 값이 다른 그리기를 묶지 않고, 같으면 묶는다.
// - 미리 짓기 뒤에는 디졸브를 처음 켠 프레임과 바깥선 갈래를 쓰는 첫 프레임에 linkProgram 이 0 번이다. (KHR_parallel_shader_compile 이 있는 것과 막은 것)
// - GL 오류가 없다. 탐침 값(끝에 찍는 줄)은 러스트 판 tests/toondissolve.rs 와 같은 값이다.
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
		response.end("<!doctype html><title>toondissolve</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas><canvas id=\"linearCanvas\" width=\"320\" height=\"240\"></canvas></body>");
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
const prewarmResultList = [];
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
		const { ToonRenderer, ToonDissolveMode, ToonDrawQueue, ToonScreenOutline, ToonPostProcess, ToonBlendMode, MeshBuilder, ColorSpace, createSphereGeometry, createBoxGeometry, ShadowMap, ShadowAtlas, ShadowUpdateMode, Matrix4, Vector3 } = await import("/import.js");
		const width = 320;
		const height = 240;
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20);
		const identity = Matrix4.createIdentity();
		const gray = [128 / 255, 128 / 255, 128 / 255];
		// 판 모형. (+z 를 보는 bottom ~ 1 의 판, UV 는 전체 판의 자리)
		const addPlate = (builder, bottom) => {
			const uvBottom = (bottom + 1) / 2;
			builder.addTriangles(new Float32Array([-1, bottom, 0, 1, bottom, 0, 1, 1, 0, -1, 1, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, gray, 0, true, null, null, [0, uvBottom, 1, uvBottom, 1, 1, 0, 1]);
		};
		const createScene = (canvasName, colorSpace) => {
			const gl = document.getElementById(canvasName).getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
			const renderer = new ToonRenderer(gl, { colorSpace: colorSpace });
			renderer.setAsyncProgramBuild(false);
			const plateBuilder = new MeshBuilder();
			addPlate(plateBuilder, -1);
			return { gl: gl, renderer: renderer, plateMesh: renderer.createMesh(plateBuilder.readArrays()) };
		};
		const scene = createScene("canvas", ColorSpace.gamma);
		const linearScene = createScene("linearCanvas", ColorSpace.linear);
		const { gl, renderer, plateMesh } = scene;
		const halfBuilder = new MeshBuilder();
		addPlate(halfBuilder, 0);
		const halfMesh = renderer.createMesh(halfBuilder.readArrays());
		// 위로 0.25 옮기는 모프 타깃이 있는 판.
		const morphBuilder = new MeshBuilder();
		addPlate(morphBuilder, -1);
		morphBuilder.addMorphTargets(0, [{ name: "lift", positionDeltas: new Float32Array([0, 0.25, 0, 0, 0.25, 0, 0, 0.25, 0, 0, 0.25, 0]), normalDeltas: null }], identity);
		const morphMesh = renderer.createMesh(morphBuilder.readArrays());
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(0.8, 48, 32), identity, "#808080", { isUnlit: true, outlineWidth: 0.08 });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		// 컨트롤 텍스처(A 가 왼쪽 반 0, 오른쪽 반 1)와 오린 텍스처(알파가 왼쪽 반 0, 오른쪽 반 1).
		const createHalfTexture = (isColorData) => {
			return renderer.createTexture({ width: 4, height: 1, data: new Uint8Array([255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 255, 255, 255, 255, 255]) }, { isMipmapped: false, isRepeated: false, isFiltered: false, isColorData: isColorData });
		};
		const controlTexture = createHalfTexture(false);
		const cutTexture = createHalfTexture(true);
		const readPixels = (target, x, y, rectWidth, rectHeight) => {
			const pixels = new Uint8Array(rectWidth * rectHeight * 4);
			target.readPixels(x, y, rectWidth, rectHeight, target.RGBA, target.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 그리기 목록 한 프레임. ({ mesh, matrix, options })
		const drawFrame = (drawList, targetScene = scene) => {
			const context = targetScene.gl;
			context.bindFramebuffer(context.FRAMEBUFFER, null);
			context.viewport(0, 0, width, height);
			context.clearColor(0, 0, 0, 1);
			context.clear(context.COLOR_BUFFER_BIT | context.DEPTH_BUFFER_BIT);
			targetScene.renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			for (const draw of drawList) {
				targetScene.renderer.drawMesh(draw.mesh, draw.matrix !== undefined ? draw.matrix : identity, Object.assign({ hasOutline: false }, draw.options));
			}
			targetScene.renderer.endFrame();
			return readPixels(context, 0, 0, width, height);
		};
		const drawPlate = (options) => drawFrame([{ mesh: plateMesh, options: options }]);
		const drawQueueFrame = (fillQueue, screenOutline = null) => {
			const queue = new ToonDrawQueue();
			queue.setScreenOutline(screenOutline);
			fillQueue(queue);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			return readPixels(gl, 0, 0, width, height);
		};
		const countDifferences = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				count += first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] ? 1 : 0;
			}
			return count;
		};
		// 조건에 맞는 화소의 수와 자리. (accept(r, g, b), 사각형 안만)
		const measure = (pixels, accept, left = 0, right = width) => {
			const found = { count: 0, left: width, right: -1, bottom: height, top: -1 };
			for (let y = 0; y < height; ++y) {
				for (let x = left; x < right; ++x) {
					const offset = (y * width + x) * 4;
					if (accept(pixels[offset], pixels[offset + 1], pixels[offset + 2])) {
						found.count += 1;
						found.left = Math.min(found.left, x);
						found.right = Math.max(found.right, x);
						found.bottom = Math.min(found.bottom, y);
						found.top = Math.max(found.top, y);
					}
				}
			}
			return found;
		};
		const isDrawn = (r, g, b) => r + g + b > 0;
		const readPixel = (pixels, x, y) => Array.from(pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 3));

		// 1. 끄면 그대로.
		const plain = drawPlate({});
		const offList = [
			{ dissolveMode: ToonDissolveMode.none, dissolveAmount: 0.5, dissolveColor: [1, 0, 0] },
			{ dissolveMode: ToonDissolveMode.position, dissolveAmount: 0, dissolveColor: [1, 0, 0], dissolveNoiseStrength: 1 },
			{ dissolveMode: ToonDissolveMode.mask, dissolveAmount: 0, controlTexture: controlTexture },
			{ dissolveMode: ToonDissolveMode.uv },
		].map((options) => countDifferences(plain, drawPlate(options)));

		// 2. 모드와 진행마다 남는 자리. (경계 폭 0, 잡음 없음)
		const modeOptions = {
			mask: { dissolveMode: ToonDissolveMode.mask, controlTexture: controlTexture },
			uv: { dissolveMode: ToonDissolveMode.uv, dissolveDirection: [1, 0, 0] },
			position: { dissolveMode: ToonDissolveMode.position, dissolveOrigin: [0, -1, 0], dissolveDirection: [0, 2, 0] },
		};
		const modeTable = {};
		for (const [name, options] of Object.entries(modeOptions)) {
			modeTable[name] = [0, 0.25, 0.5, 1].map((amount) => measure(drawPlate(Object.assign({ dissolveAmount: amount, dissolveEdgeWidth: 0 }, options)), isDrawn));
		}

		// 3. 값 잡음. (정수 해시를 여기서 다시 셈해 화소마다 견준다)
		const readHash = (x, y, z) => {
			let hash = (Math.imul(x, 3331601891) ^ Math.imul(y, 2163621203) ^ Math.imul(z, 3527987513)) >>> 0;
			hash = Math.imul((hash ^ (hash >>> 16)) >>> 0, 2728278173) >>> 0;
			hash = Math.imul((hash ^ (hash >>> 15)) >>> 0, 2845210691) >>> 0;
			hash = (hash ^ (hash >>> 16)) >>> 0;
			return (hash >>> 8) / 16777215;
		};
		const mix = (first, second, amount) => first + (second - first) * amount;
		const readNoise = (x, y) => {
			const cellX = Math.floor(x);
			const cellY = Math.floor(y);
			const blendX = (x - cellX) * (x - cellX) * (3 - 2 * (x - cellX));
			const blendY = (y - cellY) * (y - cellY) * (3 - 2 * (y - cellY));
			return mix(mix(readHash(cellX, cellY, 0), readHash(cellX + 1, cellY, 0), blendX), mix(readHash(cellX, cellY + 1, 0), readHash(cellX + 1, cellY + 1, 0), blendX), blendY);
		};
		const noiseTable = {};
		for (const [name, options, readValue, readPoint] of [
			["uv", { dissolveMode: ToonDissolveMode.uv, dissolveDirection: [1, 0, 0] }, (x) => (x + 1) / 2, (x, y) => [(x + 1) / 2, (y + 1) / 2]],
			["position", { dissolveMode: ToonDissolveMode.position, dissolveOrigin: [0, -1, 0], dissolveDirection: [0, 2, 0] }, (x, y) => (y + 1) / 2, (x, y) => [x, y]],
		]) {
			const pixels = drawPlate(Object.assign({ dissolveAmount: 0.5, dissolveEdgeWidth: 0, dissolveNoiseStrength: 0.6, dissolveNoiseScale: 5 }, options));
			let mismatch = 0;
			for (let pixelY = 40; pixelY < 200; ++pixelY) {
				for (let pixelX = 80; pixelX < 240; ++pixelX) {
					const x = (pixelX + 0.5) / 80 - 2;
					const y = (pixelY + 0.5) / 80 - 1.5;
					const point = readPoint(x, y);
					const value = readValue(x, y) + (readNoise(point[0] * 5, point[1] * 5) - 0.5) * 0.6;
					mismatch += (value >= 0.5) !== (readPixel(pixels, pixelX, pixelY)[0] > 0) && Math.abs(value - 0.5) > 0.0001 ? 1 : 0;
				}
			}
			noiseTable[name] = { mismatch: mismatch, kept: measure(pixels, isDrawn).count };
		}

		// 4. 경계 색과 빛남. (진행 0.5, 폭 0.2 라 v 0.5 ~ 0.7, 곧 화소 줄 120 ~ 152 안에만)
		const edgeOptions = { dissolveMode: ToonDissolveMode.position, dissolveAmount: 0.5, dissolveOrigin: [0, -1, 0], dissolveDirection: [0, 2, 0], dissolveEdgeWidth: 0.2, dissolveColor: [1, 0.5, 0], dissolveEmission: 0.5 };
		const edgePixels = drawPlate(edgeOptions);
		const edgeRowList = [122, 130, 140, 150, 156, 190];
		const linearPlain = drawFrame([{ mesh: linearScene.plateMesh, options: {} }], linearScene);
		const linearEdgePixels = drawFrame([{ mesh: linearScene.plateMesh, options: edgeOptions }], linearScene);
		const readEdge = (pixels, plainPixels) => {
			let outsideChanged = 0;
			for (let y = 153; y < 200; ++y) {
				for (let x = 80; x < 240; ++x) {
					outsideChanged += readPixel(pixels, x, y).join() !== readPixel(plainPixels, x, y).join() ? 1 : 0;
				}
			}
			return { rowPixelList: edgeRowList.map((row) => readPixel(pixels, 160, row)), kept: measure(pixels, isDrawn), outsideChanged: outsideChanged };
		};
		const edge = readEdge(edgePixels, plain);
		const linearEdge = readEdge(linearEdgePixels, linearPlain);
		// 틴트가 경계 색을 물들이지 않는다. (진행 바로 위 줄은 거의 경계 색)
		const tintEdgePixel = readPixel(drawPlate(Object.assign({}, edgeOptions, { dissolveEmission: 0, tintColor: [0, 0, 1, 1] })), 160, 120);

		// 5. 비치는 그리기. (부드러움 0.25 라 v 0.25 ~ 0.75 에서 불투명도가 0 에서 1 배로)
		const blendOptions = { dissolveMode: ToonDissolveMode.position, dissolveAmount: 0.5, dissolveOrigin: [0, -1, 0], dissolveDirection: [0, 2, 0], dissolveEdgeWidth: 0, dissolveFeather: 0.25 };
		const blendRowList = [70, 100, 120, 140, 170];
		const blendPixels = drawPlate(Object.assign({ alpha: 0.5 }, blendOptions));
		const premultipliedPixels = drawPlate(Object.assign({ alpha: 0.5, blendMode: ToonBlendMode.premultiplied }, blendOptions));
		const blend = { rowPixelList: blendRowList.map((row) => readPixel(blendPixels, 160, row)[0]), premultipliedList: blendRowList.map((row) => readPixel(premultipliedPixels, 160, row)[0]) };
		// 깊이 먼저 그리는 묶음: 앞 판의 왼쪽 반이 녹으면 그 뒤의 판이 보인다.
		const prepassPixels = drawQueueFrame((queue) => {
			const group = {};
			queue.addMesh(plateMesh, Matrix4.createTranslation(0, 0, 0.5), { hasOutline: false, alpha: 0.5, tintColor: [1, 0, 0, 1], group: group, isDepthPrepassed: true, dissolveMode: ToonDissolveMode.uv, dissolveAmount: 0.5, dissolveDirection: [1, 0, 0], dissolveEdgeWidth: 0 });
			queue.addMesh(plateMesh, identity, { hasOutline: false, alpha: 0.5, group: group, isDepthPrepassed: true });
		});
		const prepass = [readPixel(prepassPixels, 110, 120), readPixel(prepassPixels, 210, 120)];

		// 6. 다른 버리기와 함께. (위 반만 남기는 디졸브와 오른쪽 반만 남기는 알파 시험, 반을 버리는 디더)
		const upperOptions = Object.assign({ dissolveAmount: 0.5, dissolveEdgeWidth: 0 }, modeOptions.position);
		const alphaTestKept = measure(drawPlate(Object.assign({ baseColorTexture: cutTexture, alphaCutoff: 0.5 }, upperOptions)), isDrawn);
		const lodFadeKept = measure(drawPlate(Object.assign({ lodFade: 0.5 }, upperOptions)), isDrawn);
		renderer.setFeatureQualityMask(ToonRenderer.readFeatureQualityMask(["dissolve", "rim"]));
		const qualityKept = measure(drawPlate(upperOptions), isDrawn);
		renderer.setFeatureQualityMask(0);
		const morphKept = measure(drawFrame([{ mesh: morphMesh, options: Object.assign({ morphWeights: [1] }, upperOptions) }]), isDrawn);

		// 7. 껍데기 바깥선. (구의 아래 반이 녹으면 선도 아래 반이 없다)
		renderer.setOutlineColor([0, 1, 0, 1]);
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const isLine = (r, g, b) => g > 200 && r < 60 && b < 60;
		const sphereOptions = { hasOutline: true, dissolveMode: ToonDissolveMode.position, dissolveOrigin: [0, -1, 0], dissolveDirection: [0, 2, 0], dissolveEdgeWidth: 0 };
		const hullPlain = measure(drawFrame([{ mesh: sphereMesh, options: Object.assign({ dissolveAmount: 0 }, sphereOptions) }]), isLine);
		const hullHalfPixels = drawFrame([{ mesh: sphereMesh, options: Object.assign({ dissolveAmount: 0.5 }, sphereOptions) }]);
		const hullHalf = measure(hullHalfPixels, isLine);
		const hullHalfDrawn = measure(hullHalfPixels, isDrawn);
		const hullBlend = measure(drawFrame([{ mesh: sphereMesh, options: Object.assign({ dissolveAmount: 0.5, alpha: 0.999, dissolveFeather: 0 }, sphereOptions) }]), isLine);

		// 8. 화면 공간 바깥선. (아래 반이 녹은 판의 선은 처음부터 위 반만 있는 판의 선과 같다)
		const screenOutline = new ToonScreenOutline(gl);
		screenOutline.setColor([0, 1, 0, 1]);
		screenOutline.setWidth(3);
		const lineOptions = { hasOutline: false, lineId: 7 };
		const linePlain = drawQueueFrame((queue) => queue.addMesh(plateMesh, identity, lineOptions), screenOutline);
		const lineHalfMesh = drawQueueFrame((queue) => queue.addMesh(halfMesh, identity, lineOptions), screenOutline);
		const lineDissolved = drawQueueFrame((queue) => queue.addMesh(plateMesh, identity, Object.assign({}, lineOptions, upperOptions)), screenOutline);
		const lineMask = drawQueueFrame((queue) => queue.addMesh(plateMesh, identity, Object.assign({}, lineOptions, { dissolveAmount: 0.5, dissolveEdgeWidth: 0 }, modeOptions.mask)), screenOutline);
		const lineMorph = drawQueueFrame((queue) => queue.addMesh(morphMesh, identity, Object.assign({ morphWeights: [1] }, lineOptions, upperOptions)), screenOutline);
		const line = {
			plain: measure(linePlain, isLine),
			dissolved: measure(lineDissolved, isLine),
			halfMeshDifference: countDifferences(lineHalfMesh, lineDissolved),
			mask: measure(lineMask, isLine),
			morph: measure(lineMorph, isLine),
		};
		// 모서리 어둠. (뒤에 큰 판을 세운다, 아래 반이 녹은 판의 가림은 처음부터 위 반만 있는 판의 가림과 같다)
		const postProcess = new ToonPostProcess(gl, width, height, { depthBits: 24 });
		postProcess.setAmbientOcclusion(true, 0.5, 0.5, 1);
		const backMatrix = Matrix4.createScale(1.4, 1.4, 1);
		backMatrix.getElements()[14] = -0.2;
		const readOcclusion = (mesh, options) => {
			const queue = new ToonDrawQueue();
			queue.setPostProcess(postProcess);
			queue.addMesh(plateMesh, backMatrix, { hasOutline: false });
			queue.addMesh(mesh, identity, Object.assign({ hasOutline: false }, options));
			postProcess.begin([0, 0, 0]);
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			postProcess.end(null, [0, 0, width, height]);
			const framebuffer = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, postProcess.getAmbientOcclusionTexture(), 0);
			const pixels = readPixels(gl, 0, 0, width, height);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.deleteFramebuffer(framebuffer);
			return pixels.filter((value, index) => index % 4 === 0);
		};
		const countOccluded = (values) => values.reduce((count, value) => count + (value < 250 ? 1 : 0), 0);
		const countValueDifferences = (first, second) => first.reduce((count, value, index) => count + (value !== second[index] ? 1 : 0), 0);
		const occlusionPlain = readOcclusion(plateMesh, {});
		const occlusionHalf = readOcclusion(halfMesh, {});
		const occlusionDissolved = readOcclusion(plateMesh, upperOptions);
		const occlusion = {
			plain: countOccluded(occlusionPlain),
			dissolved: countOccluded(occlusionDissolved),
			plainDifference: countValueDifferences(occlusionPlain, occlusionDissolved),
			halfMeshDifference: countValueDifferences(occlusionHalf, occlusionDissolved),
		};
		postProcess.destroy();

		// 9. 자동 인스턴싱. (칸마다 진행이 다른 판 셋, 그리기 셋, 진행이 같으면 하나)
		let drawCount = 0;
		for (const name of ["drawElements", "drawElementsInstanced"]) {
			const original = gl[name].bind(gl);
			gl[name] = (...args) => {
				drawCount += 1;
				return original(...args);
			};
		}
		const createPlateMatrix = (index) => {
			const matrix = Matrix4.createScale(0.6, 0.6, 1);
			matrix.getElements()[12] = -1.3 + index * 1.3;
			return matrix;
		};
		const origin = [0, -1, 0];
		const direction = [0, 2, 0];
		const drawColumns = (amountList) => {
			drawCount = 0;
			const pixels = drawQueueFrame((queue) => {
				for (let index = 0; index < 3; ++index) {
					queue.addMesh(plateMesh, createPlateMatrix(index), { hasOutline: false, dissolveMode: ToonDissolveMode.position, dissolveAmount: amountList[index], dissolveOrigin: origin, dissolveDirection: direction, dissolveEdgeWidth: 0 });
				}
			});
			return { countList: [0, 1, 2].map((index) => measure(pixels, isDrawn, index * 104 + 4, index * 104 + 108).count), drawCount: drawCount };
		};
		const instancing = { different: drawColumns([0.25, 0.5, 0.75]), same: drawColumns([0.5, 0.5, 0.5]), withPlain: drawColumns([0, 0.5, 0]) };

		// 10. 그림자. (위에서 내려다본 바닥, 높이 1 의 판은 그림자만 드리운다, 화면 160 x 120 에 월드 1 이 40 화소)
		const groundBuilder = new MeshBuilder();
		groundBuilder.addPart(createBoxGeometry(8, 0.2, 8), Matrix4.createTranslation(0, -0.1, 0), "#c0c0c0", { hasOutline: false });
		const groundMesh = renderer.createMesh(groundBuilder.readArrays());
		const casterBuilder = new MeshBuilder();
		casterBuilder.addTriangles(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), [0, 2, 1, 0, 3, 2], identity, [1, 1, 1], 0, false, null, null, [0, 0, 1, 0, 1, 1, 0, 1]);
		const casterMesh = renderer.createMesh(casterBuilder.readArrays());
		const topViewMatrix = Matrix4.createLookAt(Vector3.create(0, 6, 0), Vector3.create(0, 0, 0), Vector3.create(0, 0, -1));
		const topProjectionMatrix = Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20);
		const casterMatrix = Matrix4.createTranslation(0, 1, 0);
		const sunMap = new ShadowMap(gl, 1024);
		const localAtlas = new ShadowAtlas(gl, 1024);
		const lightTable = {
			sun: () => {
				renderer.setLight([0, -1, 0], [1, 1, 1], [0.15, 0.15, 0.15], [0.1, 0.1, 0.1]);
				renderer.setPointLights([]);
			},
			point: () => {
				renderer.setLight([0, -1, 0], [0, 0, 0], [0.15, 0.15, 0.15], [0.1, 0.1, 0.1]);
				renderer.setPointLights([{ position: [0, 3, 0], color: [1, 1, 1], intensity: 1, range: 8, decay: 0, castsShadow: true }]);
			},
			spot: () => {
				renderer.setLight([0, -1, 0], [0, 0, 0], [0.15, 0.15, 0.15], [0.1, 0.1, 0.1]);
				renderer.setPointLights([{ position: [0, 3, 0], color: [1, 1, 1], intensity: 1, range: 8, decay: 0, castsShadow: true, direction: [0, -1, 0], innerConeAngle: 1, outerConeAngle: 1.1 }]);
			},
		};
		const renderGround = (shadowMap, shadowAtlas) => {
			renderer.setShadow(shadowMap, 1);
			renderer.setLocalShadows(shadowAtlas, 1);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, 160, 120);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(topViewMatrix, topProjectionMatrix);
			renderer.drawMesh(groundMesh, identity, { hasOutline: false });
			renderer.endFrame();
			return readPixels(gl, 0, 0, 160, 120);
		};
		const drawShadow = (lightName, options) => {
			lightTable[lightName]();
			if (lightName === "sun") {
				sunMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, -1, 0), 3, 0.1, 20);
				renderer.beginShadowPass(sunMap);
				if (options !== null) {
					renderer.drawMesh(casterMesh, casterMatrix, options);
				}
				renderer.endShadowPass();
				return renderGround(sunMap, null);
			}
			localAtlas.updateLights(renderer.getLightSet().getPointLights());
			renderer.beginShadowAtlasPass(localAtlas);
			for (let tileIndex = 0; tileIndex < localAtlas.getTileCount(); ++tileIndex) {
				renderer.setShadowAtlasTile(localAtlas, tileIndex);
				if (options !== null) {
					renderer.drawMesh(casterMesh, casterMatrix, options);
				}
			}
			renderer.endShadowPass();
			return renderGround(null, localAtlas);
		};
		const countShadow = (plainPixels, shadowPixels) => {
			const found = { count: 0, left: 160, right: -1 };
			for (let y = 0; y < 120; ++y) {
				for (let x = 0; x < 160; ++x) {
					const offset = (y * 160 + x) * 4;
					if (plainPixels[offset] + plainPixels[offset + 1] + plainPixels[offset + 2] - shadowPixels[offset] - shadowPixels[offset + 1] - shadowPixels[offset + 2] > 30) {
						found.count += 1;
						found.left = Math.min(found.left, x);
						found.right = Math.max(found.right, x);
					}
				}
			}
			return found;
		};
		const casterOptions = { dissolveMode: ToonDissolveMode.uv, dissolveDirection: [1, 0, 0], dissolveEdgeWidth: 0 };
		const shadowTable = {};
		for (const lightName of ["sun", "point", "spot"]) {
			const plainPixels = drawShadow(lightName, null);
			shadowTable[lightName] = {
				full: countShadow(plainPixels, drawShadow(lightName, Object.assign({ dissolveAmount: 0 }, casterOptions))),
				half: countShadow(plainPixels, drawShadow(lightName, Object.assign({ dissolveAmount: 0.5 }, casterOptions))),
				none: countShadow(plainPixels, drawShadow(lightName, Object.assign({ dissolveAmount: 1 }, casterOptions))),
				mask: countShadow(plainPixels, drawShadow(lightName, { dissolveMode: ToonDissolveMode.mask, dissolveAmount: 0.5, controlTexture: controlTexture })),
				alphaTest: countShadow(plainPixels, drawShadow(lightName, { dissolveMode: ToonDissolveMode.uv, dissolveDirection: [0, 1, 0], dissolveAmount: 0.5, baseColorTexture: cutTexture, alphaCutoff: 0.5 })),
			};
		}

		// 11. 바뀔 때만 그리는 그림자. (매 프레임 그린 것과 화면이 같고, 멈춘 뒤에는 그리지 않고, 경계 색만 바뀌면 그리지 않고, 진행이 바뀌면 그린다)
		renderer.setLight([0, -1, 0], [0.6, 0.6, 0.6], [0.15, 0.15, 0.15], [0.1, 0.1, 0.1]);
		renderer.setPointLights([{ position: [0.4, 3, 0.2], color: [0.5, 0.5, 0.5], intensity: 1, range: 8, decay: 0, castsShadow: true }]);
		const createShadowPair = (updateMode) => {
			const pair = { shadowMap: new ShadowMap(gl, 512), shadowAtlas: new ShadowAtlas(gl, 512) };
			pair.shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, -1, 0), 3, 0.1, 20);
			pair.shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
			pair.shadowMap.setUpdateMode(updateMode);
			pair.shadowAtlas.setUpdateMode(updateMode);
			return pair;
		};
		const everyPair = createShadowPair(ShadowUpdateMode.everyFrame);
		const changePair = createShadowPair(ShadowUpdateMode.onChange);
		const shadowQueue = new ToonDrawQueue();
		const casterItemOptions = { isBodyDrawn: false, hasOutline: false, dissolveMode: ToonDissolveMode.uv, dissolveAmount: 0.25, dissolveDirection: [1, 0, 0], dissolveColor: [1, 1, 1] };
		const cacheFrameList = [];
		let previousPixels = null;
		for (let frame = 0; frame < 48; ++frame) {
			if (frame === 38) {
				casterItemOptions.dissolveColor = [1, 0, 0];
				casterItemOptions.dissolveEmission = 3;
			}
			if (frame >= 42) {
				casterItemOptions.dissolveAmount = 0.25 + (frame - 41) * 0.1;
			}
			shadowQueue.clear();
			shadowQueue.addMesh(casterMesh, casterMatrix, Object.assign({}, casterItemOptions));
			shadowQueue.drawShadows(renderer, everyPair.shadowMap);
			shadowQueue.drawLocalShadows(renderer, everyPair.shadowAtlas);
			drawCount = 0;
			shadowQueue.drawShadows(renderer, changePair.shadowMap);
			shadowQueue.drawLocalShadows(renderer, changePair.shadowAtlas);
			const changeDrawCount = drawCount;
			const everyPixels = renderGround(everyPair.shadowMap, everyPair.shadowAtlas);
			const changePixels = renderGround(changePair.shadowMap, changePair.shadowAtlas);
			let isSame = true;
			let movedCount = 0;
			for (let index = 0; index < everyPixels.length; ++index) {
				isSame = isSame && everyPixels[index] === changePixels[index];
				movedCount += previousPixels !== null && previousPixels[index] !== changePixels[index] ? 1 : 0;
			}
			previousPixels = changePixels;
			cacheFrameList.push({ frame: frame, isSame: isSame, changeDrawCount: changeDrawCount, movedCount: movedCount });
		}
		return {
			errorList: [gl.getError(), linearScene.gl.getError()],
			offList: offList, modeTable: modeTable, noiseTable: noiseTable, edge: edge, linearEdge: linearEdge, tintEdgePixel: tintEdgePixel, blend: blend, prepass: prepass,
			alphaTestKept: alphaTestKept, lodFadeKept: lodFadeKept, qualityKept: qualityKept, morphKept: morphKept,
			hullPlain: hullPlain, hullHalf: hullHalf, hullHalfDrawn: hullHalfDrawn, hullBlend: hullBlend, line: line, occlusion: occlusion, instancing: instancing, shadowTable: shadowTable, cacheFrameList: cacheFrameList,
		};
	});
	await page.close();

	// 12. 미리 짓기. (새 컨텍스트마다, 병렬 컴파일 확장이 있는 것과 막은 것)
	for (const isParallelBlocked of [false, true]) {
		const prewarmPage = await browser.newPage();
		prewarmPage.on("pageerror", (error) => consoleErrorList.push(String(error)));
		await gotoPage(prewarmPage, "http://127.0.0.1:" + port + "/");
		prewarmResultList.push(await prewarmPage.evaluate(async (isBlocked) => {
			const { ToonRenderer, ToonDissolveMode, ToonDrawQueue, ToonScreenOutline, MeshBuilder, createSphereGeometry, ShadowMap, Matrix4, Vector3 } = await import("/import.js");
			const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
			if (isBlocked) {
				const getExtension = gl.getExtension.bind(gl);
				gl.getExtension = (name) => (name === "KHR_parallel_shader_compile" ? null : getExtension(name));
			}
			let linkCount = 0;
			const linkProgram = gl.linkProgram.bind(gl);
			gl.linkProgram = (program) => {
				linkCount += 1;
				linkProgram(program);
			};
			const identity = Matrix4.createIdentity();
			// 장면 하나. (바깥선 갈래 넷과 디졸브, 알파 시험 디졸브 그림자, 화면 공간 바깥선)
			const createScene = () => {
				const renderer = new ToonRenderer(gl);
				const sphere = createSphereGeometry(0.3, 12, 8);
				const builder = new MeshBuilder();
				builder.addPart(sphere, identity, "#c0a080", { outlineWidth: 0.03 });
				const mesh = renderer.createMesh(builder.readArrays());
				const depthBuilder = new MeshBuilder();
				depthBuilder.addPart(sphere, identity, "#c0a080", { outlineWidth: 0.03, outlineDepthOffsets: new Array(sphere.positions.length / 3).fill(0.05) });
				const depthMesh = renderer.createMesh(depthBuilder.readArrays());
				const texture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }, { isMipmapped: false, isColorData: false });
				const shadowMap = new ShadowMap(gl, 256);
				shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.4, -1, -0.3), 4, 0.5, 20);
				renderer.setShadow(shadowMap, 1);
				const screenOutline = new ToonScreenOutline(gl);
				// 몫 amount 는 디졸브를 켤 프레임의 진행이다. (0 이면 아직 켜기 앞, isModeGiven 이 false 면 모드도 주지 않음)
				const fillQueue = (amount, isModeGiven) => {
					const queue = new ToonDrawQueue();
					queue.setScreenOutline(screenOutline);
					const dissolve = isModeGiven ? { dissolveMode: ToonDissolveMode.position, dissolveAmount: amount, dissolveOrigin: [0, -0.3, 0], dissolveDirection: [0, 0.6, 0] } : {};
					const add = (x, y, target, options) => queue.addMesh(target, Matrix4.createTranslation(x, y, 0), options);
					add(-1.5, 0.7, mesh, { outlineWidthTexture: texture });
					add(-0.5, 0.7, mesh, { outlineColorTexture: texture });
					add(0.5, 0.7, mesh, { outlineBaseColorBlend: 0.5 });
					add(1.5, 0.7, depthMesh, {});
					add(-1.5, -0.7, mesh, dissolve);
					add(-0.5, -0.7, mesh, Object.assign({ alphaCutoff: 0.5 }, dissolve));
					add(0.5, -0.7, depthMesh, Object.assign({ outlineBaseColorBlend: 0.5 }, dissolve));
					add(1.5, -0.7, mesh, Object.assign({ alpha: 0.5, castsShadow: false }, dissolve));
					return queue;
				};
				const drawFrame = (queue) => {
					queue.drawShadows(renderer, shadowMap);
					gl.bindFramebuffer(gl.FRAMEBUFFER, null);
					gl.viewport(0, 0, 320, 240);
					gl.clearColor(0, 0, 0, 1);
					gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
					queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20));
					const pixels = new Uint8Array(320 * 240 * 4);
					gl.readPixels(0, 0, 320, 240, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
					return pixels;
				};
				return { renderer: renderer, fillQueue: fillQueue, drawFrame: drawFrame };
			};
			const countLinks = (callback) => {
				linkCount = 0;
				const value = callback();
				return { linkCount: linkCount, value: value };
			};
			const countDifferences = (first, second) => first.reduce((count, value, index) => count + (value !== second[index] ? 1 : 0), 0);
			// 미리 짓기 없이. (렌더러를 그 자리 짓기로 두어 기준 화면)
			const coldScene = createScene();
			coldScene.renderer.setAsyncProgramBuild(false);
			const coldFirst = countLinks(() => coldScene.drawFrame(coldScene.fillQueue(0, true)));
			const coldDissolve = countLinks(() => coldScene.drawFrame(coldScene.fillQueue(0.5, true)));
			// 진행 0 인 줄로 미리 짓기. (모드를 준 것은 디졸브를 넣은 것까지)
			const warmScene = createScene();
			await warmScene.renderer.prewarmDrawQueue(warmScene.fillQueue(0, true)).wait();
			const warmFirst = countLinks(() => warmScene.drawFrame(warmScene.fillQueue(0, true)));
			const warmDissolve = countLinks(() => warmScene.drawFrame(warmScene.fillQueue(0.5, true)));
			// 모드도 주지 않은 줄에 dissolve: true.
			const pairedScene = createScene();
			await pairedScene.renderer.prewarmDrawQueue(pairedScene.fillQueue(0, false), { dissolve: true }).wait();
			const pairedDissolve = countLinks(() => pairedScene.drawFrame(pairedScene.fillQueue(0.5, true)));
			return {
				error: gl.getError(),
				coldFirst: coldFirst.linkCount, coldDissolve: coldDissolve.linkCount, warmFirst: warmFirst.linkCount, warmDissolve: warmDissolve.linkCount, pairedDissolve: pairedDissolve.linkCount,
				firstDifference: countDifferences(coldFirst.value, warmFirst.value), dissolveDifference: countDifferences(coldDissolve.value, warmDissolve.value), pairedDifference: countDifferences(coldDissolve.value, pairedDissolve.value),
			};
		}, isParallelBlocked));
		await prewarmPage.close();
	}
}
finally {
	await browser.close();
	server.close();
}
console.log(JSON.stringify(Object.assign({}, result, { cacheFrameList: result.cacheFrameList.filter((frame) => frame.frame >= 34).map((frame) => [frame.frame, frame.isSame, frame.changeDrawCount, frame.movedCount]) })));
console.log(JSON.stringify(prewarmResultList));

const gray = 128 / 255;
const mix = (first, second, amount) => first + (second - first) * amount;
const smoothstep = (edge0, edge1, value) => {
	const amount = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
	return amount * amount * (3 - 2 * amount);
};
const toByte = (value) => Math.round(Math.max(0, Math.min(1, value)) * 255);
const checkNearBytes = (actual, expected, message) => check(actual.every((value, index) => Math.abs(value - expected[index]) <= 1), message + " (" + actual.join(", ") + " 기대 " + expected.join(", ") + ")");
const checkCount = (actual, expected, tolerance, message) => check(Math.abs(actual - expected) <= tolerance, message + " (" + actual + " 화소, 기대 " + expected + ")");
checkEqual(consoleErrorList.join(" | "), "", "콘솔 오류 없음");
checkEqual(result.errorList.join(), "0,0", "GL 오류 없음");

// 1. 끄면 그대로.
checkEqual(result.offList.join(), "0,0,0,0", "디졸브를 끈 그리기는 화소가 그대로");
// 2. 남는 자리. (판 25600 화소, 녹는 줄은 화소 경계라 손셈과 정확히 같다, 진행 0.25 의 마스크는 A 0 인 왼쪽 반이 녹는다)
checkEqual(result.modeTable.mask.map((found) => found.count).join(), "25600,12800,12800,0", "mask 모드 진행 0, 0.25, 0.5, 1 의 남는 화소");
checkEqual(result.modeTable.uv.map((found) => found.count).join(), "25600,19200,12800,0", "uv 모드 진행 0, 0.25, 0.5, 1 의 남는 화소");
checkEqual(result.modeTable.position.map((found) => found.count).join(), "25600,19200,12800,0", "position 모드 진행 0, 0.25, 0.5, 1 의 남는 화소");
checkEqual(result.modeTable.mask[2].left, 160, "mask 는 A 1 인 오른쪽 반이 남음");
checkEqual(result.modeTable.uv[1].left, 120, "uv 진행 0.25 는 왼쪽 사분의 일이 녹음");
checkEqual(result.modeTable.position[1].bottom, 80, "position 진행 0.25 는 아래 사분의 일이 녹음");
checkEqual(result.modeTable.position[2].bottom, 120, "position 진행 0.5 는 아래 반이 녹음");
// 3. 값 잡음.
for (const name of ["uv", "position"]) {
	checkEqual(result.noiseTable[name].mismatch, 0, name + " 모드에 잡음을 더한 남는 자리가 손셈과 화소마다 같음");
	check(result.noiseTable[name].kept > 5000 && result.noiseTable[name].kept < 20000, name + " 모드 잡음의 남는 화소 (" + result.noiseTable[name].kept + ")");
}
// 4. 경계 색과 빛남. (줄 r 의 v = (r + 0.5 - 40) / 160)
const edgeColor = [1, 0.5, 0];
const srgbToLinear = (value) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));
const linearToSrgb = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055);
for (const [name, edge, toLinear, toOutput] of [["감마", result.edge, (value) => Math.pow(value, 2.2), (value) => Math.pow(Math.min(1, value), 1 / 2.2)], ["선형", result.linearEdge, srgbToLinear, (value) => linearToSrgb(Math.min(1, value))]]) {
	checkEqual(edge.kept.count, 12800, name + " 색 공간의 경계 색을 켠 남는 화소");
	checkEqual(edge.outsideChanged, 0, name + " 색 공간의 경계 폭 밖은 화소가 그대로");
	[122, 130, 140, 150, 156, 190].forEach((row, index) => {
		const amount = 1 - smoothstep(0.5, 0.7, (row + 0.5 - 40) / 160);
		const expected = edgeColor.map((channel) => toByte(toOutput(mix(toLinear(gray), toLinear(channel), amount) + toLinear(channel) * 0.5 * amount)));
		checkNearBytes(edge.rowPixelList[index], expected, name + " 색 공간 줄 " + row + " 의 경계 색");
	});
}
check(result.tintEdgePixel[0] >= 253 && Math.abs(result.tintEdgePixel[1] - 128) <= 2 && result.tintEdgePixel[2] <= 16, "틴트가 경계 색을 물들이지 않음 (" + result.tintEdgePixel.join(", ") + ")");
// 5. 비치는 그리기.
[70, 100, 120, 140, 170].forEach((row, index) => {
	const kept = smoothstep(0.25, 0.75, (row + 0.5 - 40) / 160);
	check(Math.abs(result.blend.rowPixelList[index] - 128 * 0.5 * kept) <= 1, "비치는 그리기 줄 " + row + " 는 불투명도에 남김을 곱함 (" + result.blend.rowPixelList[index] + " 기대 " + 64 * kept + ")");
	check(Math.abs(result.blend.premultipliedList[index] - 128 * 0.5 * kept) <= 1, "미리 곱한 알파의 비치는 그리기 줄 " + row + " (" + result.blend.premultipliedList[index] + " 기대 " + 64 * kept + ")");
});
checkNearBytes(result.prepass[0], [64, 64, 64], "깊이 먼저 그린 앞 판이 녹은 자리에 뒤 판이 보임");
checkNearBytes(result.prepass[1], [64, 0, 0], "녹지 않은 자리는 깊이 먼저 그린 앞 판만 보임");
// 6. 다른 버리기와 함께.
checkEqual(result.alphaTestKept.count, 6400, "알파 시험과 디졸브를 같이 켜면 오른쪽 위 사분의 일");
checkEqual(result.lodFadeKept.count, 6400, "LOD 교차 페이드 0.5 와 디졸브를 같이 켜면 위 반의 절반");
checkEqual(result.qualityKept.count, 12800, "품질 덜기가 디졸브를 덜지 않음");
checkEqual(result.morphKept.count + "/" + result.morphKept.bottom, "12800/140", "모프로 0.25 옮긴 판은 녹는 경계도 20 화소 옮김");
// 7. 껍데기 바깥선.
check(result.hullPlain.bottom < 60 && result.hullPlain.top > 180, "녹기 앞의 껍데기 선은 위아래에 있음 (" + result.hullPlain.bottom + " ~ " + result.hullPlain.top + ")");
check(result.hullHalf.count > 0 && result.hullHalf.bottom >= 119 && result.hullHalf.top === result.hullPlain.top, "녹은 아래 반에는 껍데기 선이 없음 (" + result.hullHalf.bottom + " ~ " + result.hullHalf.top + ")");
check(result.hullHalfDrawn.bottom >= 119, "녹은 아래 반에는 아무것도 없음 (" + result.hullHalfDrawn.bottom + ")");
check(result.hullBlend.bottom >= 119 && result.hullBlend.count > 0, "비치는 그리기의 껍데기 선도 녹은 자리에 없음 (" + result.hullBlend.bottom + ")");
// 8. 화면 공간 바깥선.
check(result.line.plain.bottom < 45, "녹기 앞의 화면 공간 선은 판의 아래에도 있음 (" + result.line.plain.bottom + ")");
check(result.line.dissolved.count > 0 && result.line.dissolved.bottom >= 116, "녹은 아래 반에는 화면 공간 선이 없음 (" + result.line.dissolved.bottom + ")");
checkEqual(result.line.halfMeshDifference, 0, "녹은 판의 선은 위 반만 있는 판의 선과 화소가 같음");
check(result.line.mask.left >= 156 && result.line.mask.count > 0, "마스크로 녹은 왼쪽 반에는 화면 공간 선이 없음 (" + result.line.mask.left + ")");
check(result.line.morph.bottom >= 136 && result.line.morph.count > 0, "모프로 옮긴 판의 화면 공간 선도 녹은 자리에 없음 (" + result.line.morph.bottom + ")");
check(result.occlusion.dissolved > 0 && result.occlusion.plainDifference > 1000, "모서리 어둠은 판이 녹으면 바뀜 (" + result.occlusion.plain + ", " + result.occlusion.dissolved + ", " + result.occlusion.plainDifference + ")");
checkEqual(result.occlusion.halfMeshDifference, 0, "녹은 판의 모서리 어둠은 위 반만 있는 판의 것과 값이 같음");
// 9. 자동 인스턴싱. (판은 96 x 96 화소)
checkEqual(result.instancing.different.countList.join(), "6912,4608,2304", "진행이 다른 판 셋은 저마다의 진행으로 녹음");
checkEqual(result.instancing.different.drawCount, 3, "진행이 다르면 묶지 않음");
checkEqual(result.instancing.same.countList.join(), "4608,4608,4608", "진행이 같은 판 셋");
checkEqual(result.instancing.same.drawCount, 1, "디졸브 값이 모두 같으면 묶음");
checkEqual(result.instancing.withPlain.countList.join(), "9216,4608,9216", "끈 판 사이의 녹은 판");
// 10. 그림자.
for (const [name, area] of [["sun", 6400], ["point", 14400], ["spot", 14400]]) {
	const found = result.shadowTable[name];
	checkCount(found.full.count, area, area * 0.05, name + " 진행 0 의 그림자는 판 전체");
	checkCount(found.half.count, found.full.count / 2, area * 0.03, name + " 진행 0.5 의 그림자는 절반");
	check(Math.abs(found.half.left - 80) <= 2, name + " 녹은 그림자의 왼쪽 끝은 판 가운데 (" + found.half.left + ")");
	checkEqual(found.none.count, 0, name + " 진행 1 은 그림자가 없음");
	checkCount(found.mask.count, found.full.count / 2, area * 0.03, name + " 마스크로 녹은 그림자는 절반");
	checkCount(found.alphaTest.count, found.full.count / 4, area * 0.03, name + " 알파 시험과 디졸브를 같이 켠 그림자는 사분의 일");
}
// 11. 바뀔 때만 그리는 그림자.
for (const frame of result.cacheFrameList) {
	check(frame.isSame, frame.frame + " 프레임 onChange 화면이 everyFrame 과 같음");
	if (frame.frame >= 34 && frame.frame < 42) {
		checkEqual(frame.changeDrawCount, 0, frame.frame + " 프레임은 녹는 자리가 그대로라 그림자를 그리지 않음 (38 부터 경계 색만 바뀜)");
	}
	if (frame.frame >= 42) {
		check(frame.changeDrawCount > 0 && frame.movedCount > 0, frame.frame + " 프레임은 진행이 바뀌어 그림자를 다시 그림 (" + frame.changeDrawCount + ", " + frame.movedCount + ")");
	}
}
// 12. 미리 짓기.
prewarmResultList.forEach((prewarm, index) => {
	const name = index === 0 ? "병렬 컴파일" : "그 자리 짓기";
	checkEqual(prewarm.error, 0, name + " GL 오류 없음");
	check(prewarm.coldFirst > 0 && prewarm.coldDissolve > 0, name + " 미리 짓지 않으면 첫 프레임과 디졸브를 켠 프레임에 짓기가 있음 (" + prewarm.coldFirst + ", " + prewarm.coldDissolve + ")");
	checkEqual(prewarm.warmFirst, 0, name + " 미리 지은 뒤 바깥선 갈래를 쓰는 첫 프레임의 linkProgram");
	checkEqual(prewarm.warmDissolve, 0, name + " 미리 지은 뒤 디졸브를 처음 켠 프레임의 linkProgram");
	checkEqual(prewarm.pairedDissolve, 0, name + " dissolve: true 로 미리 지은 뒤 디졸브를 처음 켠 프레임의 linkProgram");
	checkEqual(prewarm.firstDifference + "/" + prewarm.dissolveDifference + "/" + prewarm.pairedDifference, "0/0/0", name + " 화면은 미리 짓지 않은 것과 같음");
});
finish("toondissolvechrome");
