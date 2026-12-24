//==============================================================================
// 앞머리 그림자(DrawQueue3D.setHairShadow, 그리기 꼴 isHairShadowCaster, receivesHairShadow) 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/hairshadowchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 직교 보기로 얼굴 판과 앞에 뜬 머리카락 판을 그려 화소로 잰다. 러스트 판 시험(tests/hairshadow.rs)과 같은 장면, 같은 기준이다.
// - 손셈: 화면 320 x 240 에 월드 1 이 80 화소다. 얼굴은 x 80 ~ 240, y 40 ~ 200, 머리카락은 y 120 ~ 200 을 덮는다. 해가 화면에서 아래로 나아가고 미는 거리가 24 화소면 그림자는 얼굴 안의 y 96 ~ 120 이다.
// - 두 길: 화면 공간과 메시가 같은 자리에 같은 색을 내고, 화면 공간은 softness 만큼 가장자리가 옅어진다. 색은 얼굴색 x 그늘 색, 세기는 그 사이의 몫이다.
// - 받는 것에만: 머리카락 뒤의 다른 판, 머리카락보다 앞에 있는 얼굴, 머리카락, 빈 곳은 그대로다.
// - 함께 켠 것: 알파 시험(툰, LitMaterial), 디졸브, 모프, 뼈대, LOD 교차 페이드, 정점 조각, 인스턴스, 카메라 상대 렌더링, 원근 투영, 스텐실, 화면 사각형, 해상도 배율, 멀티샘플, 실수 판, 화면 바깥선, 스킨 모형의 드로어블(glTF 재질의 면과 알파).
// - 품질 단계를 바꾸면 길이 바뀌고, 게임이 정한 길이 먼저다. 스텐실이 없는 판이면 화면 공간으로 그린다. 표시한 것이 없거나 한쪽만 있으면 화면과 GL 부름 수가 그대로다. 미리 지으면 첫 프레임에 새로 짓는 프로그램이 없다. GL 상태가 돌아오고 GL 오류가 없다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html", ".glb": "model/gltf-binary" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>hairshadow</title><body></body>");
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

const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"], protocolTimeout: 540000, timeout: 180000 });
const consoleErrorList = [];
let result = null;
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if ((message.type() === "error" || message.type() === "warn") && !message.text().includes("favicon") && !message.text().includes("404") && !message.text().includes("GPU stall")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + port + "/", { timeout: 180000 });
	result = await page.evaluate(async () => {
		const { ColorSpace, RenderTarget, PostProcessStack, ToneMapping, ToonRenderer, ToonDissolveMode, DrawQueue3D, ScreenOutline, LitMaterial, SkinnedModel, SkinnedModelRenderer, MeshBuilder, StencilState, StencilOperation, CompareFunction, FrontHairShadowPath, QualitySettings, QualityLevel, Matrix4, Vector3 } = await import("/import.js");
		const width = 320;
		const height = 240;
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20);
		const identity = Matrix4.createIdentity();
		const PATH_LIST = [FrontHairShadowPath.screenSpace, FrontHairShadowPath.mesh];
		// 판 하나의 모형. (+z 를 보는 가운데 원점 1 x 1 판, 빛을 받지 않는 흰색, 색은 틴트로, 뼈대는 본 0 하나)
		const addPlate = (builder, isSkinned = false) => {
			const joints = isSkinned ? new Uint8Array(16) : null;
			const weights = isSkinned ? new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) : null;
			builder.addTriangles(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, true, joints, weights, [0, 0, 1, 0, 1, 1, 0, 1]);
		};
		const createScene = (hasStencil = true) => {
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true, stencil: hasStencil });
			const renderer = new ToonRenderer(gl, { colorSpace: ColorSpace.gamma });
			renderer.setAsyncProgramBuild(false);
			renderer.setSunDirection([0, -0.6, -0.8]);
			const createMesh = (fill) => {
				const builder = new MeshBuilder();
				fill(builder);
				return renderer.createMesh(builder.readArrays());
			};
			return { gl: gl, renderer: renderer, createMesh: createMesh, plate: createMesh((builder) => addPlate(builder)) };
		};
		const scene = createScene();
		const { gl, renderer, plate, createMesh } = scene;
		const place = (x, y, z, plateWidth, plateHeight) => {
			const matrix = Matrix4.createTranslation(x, y, z);
			matrix.multiply(Matrix4.createScale(plateWidth, plateHeight, 1));
			return matrix;
		};
		const faceMatrix = place(0, 0, 0, 2, 2);
		const hairMatrix = place(0, 0.5, 0.5, 3, 1);
		const FACE = { hasOutline: false, tintColor: [1, 0.8, 0.6, 1], receivesHairShadow: true };
		const HAIR = { hasOutline: false, tintColor: [0.4, 0.2, 0, 1], isHairShadowCaster: true };
		const SHARP = { offset: 24, softness: 0 };
		const clear = (target) => {
			target.bindFramebuffer(target.FRAMEBUFFER, null);
			target.viewport(0, 0, width, height);
			target.clearColor(128 / 255, 128 / 255, 128 / 255, 1);
			target.clear(target.COLOR_BUFFER_BIT | target.DEPTH_BUFFER_BIT | target.STENCIL_BUFFER_BIT);
		};
		const readFrame = (target) => {
			const pixels = new Uint8Array(width * height * 4);
			target.readPixels(0, 0, width, height, target.RGBA, target.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 담은 것을 줄로 그린다. (itemList 는 [모형, 행렬, 꼴], frame 은 { settings, view, projection, screenOutline, prepare, scene })
		const drawItems = (itemList, frame = {}) => {
			const target = frame.scene !== undefined ? frame.scene : scene;
			clear(target.gl);
			const queue = new DrawQueue3D();
			queue.setHairShadow(frame.settings !== undefined ? frame.settings : SHARP);
			queue.setScreenOutline(frame.screenOutline !== undefined ? frame.screenOutline : null);
			for (const [mesh, matrix, options] of itemList) {
				if (Array.isArray(matrix)) {
					queue.addMeshInstanced(mesh, matrix, options);
				}
				else {
					queue.addMesh(mesh, matrix, options);
				}
			}
			if (frame.prepare !== undefined) {
				frame.prepare(queue);
			}
			queue.drawWithMatrices(target.renderer, frame.view !== undefined ? frame.view : viewMatrix, frame.projection !== undefined ? frame.projection : projectionMatrix);
			return readFrame(target.gl);
		};
		// 표시를 뺀 꼴.
		const unmark = (itemList) => itemList.map(([mesh, matrix, options]) => [mesh, matrix, Object.assign({}, options, { isHairShadowCaster: false, receivesHairShadow: false })]);
		const readAt = (pixels, x, y) => Array.from(pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 3));
		// 두 화면이 다른 화소의 수와 자리.
		const measure = (pixels, basePixels) => {
			const found = { count: 0, left: width, right: -1, bottom: height, top: -1 };
			for (let index = 0; index < width * height; ++index) {
				const offset = index * 4;
				if (pixels[offset] !== basePixels[offset] || pixels[offset + 1] !== basePixels[offset + 1] || pixels[offset + 2] !== basePixels[offset + 2]) {
					const x = index % width;
					const y = Math.floor(index / width);
					found.count += 1;
					found.left = Math.min(found.left, x);
					found.right = Math.max(found.right, x);
					found.bottom = Math.min(found.bottom, y);
					found.top = Math.max(found.top, y);
				}
			}
			return found;
		};
		// 두 길을 다 그려 표시를 뺀 화면과 다른 자리를 잰다. ([화면 공간, 메시], 두 길끼리 다른 화소 수)
		const measurePaths = (itemList, frame = {}) => {
			const basePixels = drawItems(unmark(itemList), frame);
			const pixelsList = PATH_LIST.map((hairPath) => drawItems(itemList, Object.assign({}, frame, { settings: Object.assign({}, frame.settings !== undefined ? frame.settings : SHARP, { path: hairPath }) })));
			return { areas: pixelsList.map((pixels) => measure(pixels, basePixels)), difference: measure(pixelsList[0], pixelsList[1]).count, pixelsList: pixelsList };
		};
		const keep = (measured) => ({ areas: measured.areas, difference: measured.difference });
		const pair = (faceOptions, hairOptions, hairMesh = plate, matrix = hairMatrix) => [[plate, faceMatrix, Object.assign({}, FACE, faceOptions)], [hairMesh, matrix, Object.assign({}, HAIR, hairOptions)]];
		const output = {};

		// 1. 처음 값과 끔. (표시가 없거나 한쪽만 있으면 화면과 GL 부름 수가 그대로)
		const defaults = new DrawQueue3D().getHairShadow();
		output.defaults = [defaults.offset, defaults.color.join(" "), defaults.strength, defaults.softness, defaults.resolutionScale, defaults.lightDirection, defaults.path];
		const clampQueue = new DrawQueue3D();
		clampQueue.setHairShadow({ offset: -3, color: [2, -1, 0.5], strength: 4, softness: -1, resolutionScale: 0, lightDirection: "x", path: "y" });
		const clamped = clampQueue.getHairShadow();
		output.clamped = [clamped.offset, clamped.color.join(" "), clamped.strength, clamped.softness, clamped.resolutionScale, clamped.lightDirection, clamped.path];
		const countCalls = (itemList, settings) => {
			let callCount = 0;
			const restoreList = [];
			for (const name in gl) {
				if (typeof gl[name] === "function") {
					const original = gl[name];
					const isOwn = Object.hasOwn(gl, name);
					gl[name] = (...argumentList) => {
						callCount += 1;
						return original.apply(gl, argumentList);
					};
					restoreList.push(() => {
						if (isOwn) {
							gl[name] = original;
						}
						else {
							delete gl[name];
						}
					});
				}
			}
			const pixels = drawItems(itemList, { settings: settings });
			restoreList.forEach((restore) => restore());
			return { pixels: pixels, callCount: callCount };
		};
		const plainItems = unmark(pair({}, {}));
		for (let index = 0; index < 4; ++index) {
			countCalls(plainItems, SHARP);
		}
		const plain = countCalls(plainItems, SHARP);
		output.off = [];
		for (const [itemList, settings] of [[pair({ receivesHairShadow: false }, {}), SHARP], [pair({}, { isHairShadowCaster: false }), SHARP], [pair({}, {}), Object.assign({ strength: 0 }, SHARP)], [pair({}, { alpha: 0.5 }), SHARP]]) {
			const basePixels = drawItems(unmark(itemList));
			for (let index = 0; index < 3; ++index) {
				countCalls(itemList, settings);
			}
			const counted = countCalls(itemList, settings);
			output.off.push([measure(counted.pixels, basePixels).count, itemList[1][2].alpha === undefined ? counted.callCount - plain.callCount : 0]);
		}

		// 2. 자리와 색.
		const straight = measurePaths(pair({}, {}));
		output.straight = keep(straight);
		output.color = straight.pixelsList.map((pixels) => readAt(pixels, 160, 108));
		output.untouched = straight.pixelsList.map((pixels) => [readAt(pixels, 160, 160), readAt(pixels, 160, 60), readAt(pixels, 40, 108)]);
		output.customColor = PATH_LIST.map((hairPath) => readAt(drawItems(pair({}, {}), { settings: { offset: 24, softness: 0, color: [0.5, 1, 0.25], strength: 0.5, path: hairPath } }), 160, 108));
		// 비스듬한 해. (화면에서 오른쪽 아래로 24 씩, 해를 바로 주어도 같다)
		const diagonalSettings = { offset: 24 * Math.SQRT2, softness: 0, lightDirection: [0.5, -0.5, -0.7] };
		const sideHair = place(0, 0.5, 0.5, 1, 0.5);
		output.diagonal = keep(measurePaths(pair({}, {}, plate, sideHair), { settings: diagonalSettings }));
		output.parallel = keep(measurePaths(pair({}, {}), { settings: Object.assign({ lightDirection: [0, 0, -1] }, SHARP) }));

		// 3. 받는 것에만. (머리카락 뒤의 표시하지 않은 판, 머리카락보다 앞의 얼굴)
		const otherItem = [plate, place(1.4, -0.3, 0.2, 0.6, 1.2), { hasOutline: false, tintColor: [0.2, 0.6, 0.2, 1] }];
		output.other = keep(measurePaths([...pair({}, {}), otherItem]));
		output.front = keep(measurePaths(pair({}, {}, plate, place(0, 0.5, -0.5, 3, 1))));

		// 4. 부드러운 가장자리. (그림자의 아래 끝을 세로로 읽는다, 그늘 몫 0 ~ 1)
		const readShade = (pixels, y) => (255 - readAt(pixels, 160, y)[0]) / (255 * 0.2);
		output.softRamp = Array.from({ length: 16 }, (unused, index) => Number(readShade(drawItems(pair({}, {}), { settings: { offset: 24, softness: 4, path: FrontHairShadowPath.screenSpace } }), 88 + index).toFixed(2)));

		// 5. 모양을 바꾸는 것. (옮긴 판, 반쪽 판의 그림자와 같다)
		const lifted = measurePaths(pair({}, {}, plate, place(0, 0.25, 0.5, 3, 1)));
		output.lifted = keep(lifted);
		const readDifferences = (itemList, frame) => {
			const measured = measurePaths(itemList, frame);
			return measured.pixelsList.map((pixels, index) => measure(pixels, lifted.pixelsList[index]).count);
		};
		const morphMesh = createMesh((builder) => {
			addPlate(builder);
			builder.addMorphTargets(0, [{ name: "lower", positionDeltas: new Float32Array([0, -0.25, 0, 0, -0.25, 0, 0, -0.25, 0, 0, -0.25, 0]), normalDeltas: null }], identity);
		});
		output.morph = readDifferences(pair({}, { morphWeights: [1] }, morphMesh));
		const skinMesh = createMesh((builder) => addPlate(builder, true));
		output.skin = readDifferences(pair({}, { jointMatrices: new Float32Array(Matrix4.createTranslation(0, -0.25, 0).getElements()) }, skinMesh));
		const swayMaterial = renderer.createMaterial({ name: "sway", vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.y -= 0.25; }" });
		output.chunk = readDifferences(pair({}, { material: swayMaterial }));
		// 왼쪽 반을 버린 머리카락. (툰은 꼴의 텍스처, LitMaterial 은 재질의 텍스처)
		const cutData = new Uint8Array([255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 255, 255, 255, 255, 255]);
		const cutTexture = renderer.createTexture({ width: 4, height: 1, data: cutData }, { isMipmapped: false, isRepeated: false, isFiltered: false });
		output.alphaTest = keep(measurePaths(pair({}, { alphaCutoff: 0.5, baseColorTexture: cutTexture })));
		const createCutMaterial = (texture) => {
			const material = new LitMaterial({ name: "cutHair", baseColorTexture: texture });
			material.setAlphaCutoff(0.5);
			return material;
		};
		const cutMaterial = createCutMaterial(cutTexture);
		output.litAlphaTest = keep(measurePaths(pair({}, { material: cutMaterial })));
		// 받는 쪽도. (왼쪽 반을 버린 얼굴 뒤의 판에는 나오지 않는다)
		const backItem = [plate, place(0, 0, -1, 4, 3), { hasOutline: false, tintColor: [0.2, 0.2, 0.6, 1] }];
		output.faceAlphaTest = keep(measurePaths([backItem, ...pair({ alphaCutoff: 0.5, baseColorTexture: cutTexture }, {})]));
		output.faceLitAlphaTest = keep(measurePaths([backItem, ...pair({ material: cutMaterial }, {})]));
		// 디졸브 0.15 는 머리카락의 아래 0.15 를 녹인다. (그림자가 12 화소 위로)
		const dissolve = (amount) => ({ dissolveMode: ToonDissolveMode.uv, dissolveAmount: amount, dissolveEdgeWidth: 0, dissolveFeather: 0 });
		output.dissolve = keep(measurePaths(pair({}, dissolve(0.15))));
		// 디졸브를 LitMaterial 과, 알파 시험과 함께. (왼쪽 반과 아래 0.15 가 같이 빠진다)
		output.litDissolve = keep(measurePaths(pair({}, Object.assign({ material: new LitMaterial({ name: "plainHair" }) }, dissolve(0.15)))));
		output.alphaDissolve = keep(measurePaths(pair({}, Object.assign({ alphaCutoff: 0.5, baseColorTexture: cutTexture }, dissolve(0.15)))));
		output.litAlphaDissolve = keep(measurePaths(pair({}, Object.assign({ material: cutMaterial }, dissolve(0.15)))));
		// 받는 쪽도. (얼굴의 위 0.55 를 녹이면 y 112 아래만 남는다)
		output.faceLitAlphaDissolve = keep(measurePaths([backItem, ...pair(Object.assign({ material: cutMaterial }, dissolve(0.55), { dissolveOrigin: [0, 1, 0], dissolveDirection: [0, -1, 0] }), {})]));
		output.lodFade = keep(measurePaths(pair({}, { lodFade: 0.5 })));
		output.faceLodFade = keep(measurePaths(pair({ lodFade: 0.5 }, {})));
		output.instanced = keep(measurePaths([[plate, faceMatrix, FACE], [plate, [{ modelMatrix: place(-0.75, 0.5, 0.5, 0.5, 1) }, { modelMatrix: place(0.75, 0.5, 0.5, 0.5, 1) }], HAIR]]));
		// 겹친 머리카락과 두 번 담은 얼굴의 다른 부분. (한 번만 어두워진다)
		output.layered = measurePaths([...pair({}, {}), [plate, place(0, 0.5, 0.7, 3, 1), HAIR]]).pixelsList.map((pixels, index) => measure(pixels, straight.pixelsList[index]).count);

		// 6. 보기와 판을 바꾸는 것.
		const farView = Matrix4.createLookAt(Vector3.create(1000000, 0, 10), Vector3.create(1000000, 0, 0), Vector3.create(0, 1, 0));
		renderer.setCameraRelativeRendering(true);
		output.relative = measurePaths(pair({ worldOffset: [1000000, 0, 0] }, { worldOffset: [1000000, 0, 0] }), { view: farView }).pixelsList.map((pixels, index) => measure(pixels, straight.pixelsList[index]).count);
		renderer.setCameraRelativeRendering(false);
		// 원근. (거리 10 의 얼굴이 직교와 같은 크기, 머리카락은 앞이라 커 보인다, 미는 거리는 그대로 24)
		const perspective = Matrix4.createPerspective(2 * Math.atan(0.15), width / height, 0.1, 100);
		output.perspective = keep(measurePaths(pair({}, {}), { projection: perspective }));
		renderer.setScreenRect(160, 0, 160, 120);
		output.screenRect = keep(measurePaths(pair({}, {})));
		renderer.clearScreenRect();
		output.halfDepth = keep(measurePaths(pair({}, {}), { settings: Object.assign({ resolutionScale: 0.5 }, SHARP) }));
		// 화면 바깥선. (선 위에는 걸리지 않는다, 그림자 자리만 달라진다)
		const screenOutline = new ScreenOutline(gl);
		screenOutline.setColor([0, 0, 0]);
		output.outlined = keep(measurePaths(pair({ lineId: 1 }, { lineId: 2 }), { screenOutline: screenOutline }));
		screenOutline.destroy();

		// 7. 스텐실. (게임의 아래 일곱 비트가 그대로고, 받는 것의 견주기를 따르고, 맨 위 비트가 비워진다)
		const stencil = (options) => new StencilState(options);
		const readStencilArea = (compareState) => {
			// 그린 뒤 남은 스텐실을 견줘 한 색으로 칠해 센다.
			const beforePixels = readFrame(gl);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(plate, place(0, 0, 1, 4, 3), { hasOutline: false, tintColor: [1, 0, 1, 1], depthCompare: CompareFunction.always, stencilState: compareState });
			renderer.endFrame();
			return measure(readFrame(gl), beforePixels).count;
		};
		output.stencil = PATH_LIST.map((hairPath) => {
			const items = pair({ stencilState: stencil({ reference: 5, passOperation: StencilOperation.replace }) }, { renderQueue: 2010, stencilState: stencil({ reference: 2, passOperation: StencilOperation.replace }) });
			const settings = Object.assign({ path: hairPath }, SHARP);
			const area = measure(drawItems(items, { settings: settings }), drawItems(unmark(items))).count;
			drawItems(items, { settings: settings });
			const counts = [stencil({ reference: 5, compare: CompareFunction.equal }), stencil({ reference: 2, compare: CompareFunction.equal }), stencil({ reference: 128, compare: CompareFunction.equal, readMask: 128 })].map((state) => {
				drawItems(items, { settings: settings });
				return readStencilArea(state);
			});
			return [area, ...counts];
		});
		// 오른쪽 반에만 그린 얼굴. (가린 왼쪽 반 뒤의 판에는 나오지 않는다)
		const maskItem = [plate, place(0.5, 0, -0.5, 1, 2), { hasOutline: false, renderQueue: 1990, tintColor: [0.2, 0.2, 0.6, 1], stencilState: stencil({ reference: 3, passOperation: StencilOperation.replace }) }];
		output.stencilTested = keep(measurePaths([backItem, maskItem, ...pair({ stencilState: stencil({ reference: 3, compare: CompareFunction.equal }) }, {})]));
		// 스텐실이 없는 판. (메시 길을 정해도 화면 공간으로 그린다, 알리지 않는다)
		const plainScene = createScene(false);
		const plainPair = [[plainScene.plate, faceMatrix, FACE], [plainScene.plate, hairMatrix, HAIR]];
		output.withoutStencil = measure(drawItems(plainPair, { scene: plainScene, settings: Object.assign({ path: FrontHairShadowPath.mesh }, SHARP) }), drawItems(unmark(plainPair), { scene: plainScene }));

		// 8. 후처리 판. (멀티샘플 4, 실수 판, 해상도 배율 0.5 면 미는 거리와 화면의 자리가 그대로)
		const drawPost = (options, resolutionScale, itemList, hairPath) => {
			const postProcess = new PostProcessStack(gl, width, height, Object.assign({ colorSpace: ColorSpace.gamma, depthBits: 24, useStencil: true }, options));
			postProcess.setBloom(false, 0, 1, 2);
			postProcess.setToneMapping(ToneMapping.linear);
			postProcess.setResolutionScale(resolutionScale);
			renderer.setHdrOutput(postProcess.getUseFloatColor());
			clear(gl);
			postProcess.begin([0.2, 0.2, 0.2]);
			const queue = new DrawQueue3D();
			queue.setHairShadow(Object.assign({ path: hairPath }, SHARP));
			queue.setPostProcess(postProcess);
			itemList.forEach(([mesh, matrix, itemOptions]) => queue.addMesh(mesh, matrix, itemOptions));
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			postProcess.end(null, [0, 0, width, height]);
			renderer.setHdrOutput(false);
			const pixels = readFrame(gl);
			postProcess.destroy();
			return pixels;
		};
		output.post = [];
		for (const [options, resolutionScale] of [[{ sampleCount: 4, useFloatColor: false }, 1], [{ sampleCount: 0, useFloatColor: true }, 1], [{ sampleCount: 4, useFloatColor: true }, 1], [{ sampleCount: 0, useFloatColor: false }, 0.5]]) {
			for (const hairPath of PATH_LIST) {
				const pixels = drawPost(options, resolutionScale, pair({}, {}), hairPath);
				output.post.push([measure(pixels, drawPost(options, resolutionScale, unmark(pair({}, {})), hairPath)), readAt(pixels, 160, 108)]);
			}
		}

		// 9. 품질 단계. (엔진 대신 globalThis.vanillaEngine 에 품질 설정 하나, 부드러운 가장자리가 있으면 화면 공간 길이다)
		const readPathName = (settings) => {
			const pixels = drawItems(pair({}, {}), { settings: Object.assign({ offset: 24, softness: 4 }, settings) });
			const shades = new Set(Array.from({ length: 40 }, (unused, index) => readAt(pixels, 160, 80 + index)[0]));
			return shades.size > 2 ? "screenSpace" : (shades.size === 2 ? "mesh" : "none");
		};
		output.paths = [readPathName({})];
		const qualitySettings = new QualitySettings(QualityLevel.low, null, gl);
		globalThis.vanillaEngine = { getQualitySettings: () => qualitySettings };
		for (const level of [QualityLevel.low, QualityLevel.medium, QualityLevel.high, QualityLevel.ultra]) {
			qualitySettings.setLevel(level);
			output.paths.push(readPathName({}));
		}
		output.paths.push(readPathName({ path: FrontHairShadowPath.mesh }));
		qualitySettings.setLevel(QualityLevel.low);
		output.paths.push(readPathName({ path: FrontHairShadowPath.screenSpace }));
		delete globalThis.vanillaEngine;

		// 10. 스킨 모형. (여우를 얼굴 판 앞에 세우고 드로어블을 표시한다)
		const skinnedModel = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", new SkinnedModelRenderer(gl));
		skinnedModel.update(0.3);
		const foxMatrix = Matrix4.createTranslation(0, -0.6, 0.6);
		foxMatrix.multiply(Matrix4.createScale(0.012, 0.012, 0.004));
		const measureFox = (options, drawableOptionsList) => {
			const drawFox = (isMarked, hairPath) => drawItems([[plate, faceMatrix, Object.assign({}, FACE, { receivesHairShadow: isMarked })]], { settings: Object.assign({ path: hairPath }, SHARP), prepare: (queue) => queue.addSkinnedModel(skinnedModel, foxMatrix, options, isMarked ? drawableOptionsList : []) });
			const basePixels = drawFox(false, PATH_LIST[0]);
			const pixelsList = PATH_LIST.map((hairPath) => drawFox(true, hairPath));
			return { areas: pixelsList.map((pixels) => measure(pixels, basePixels)), difference: measure(pixelsList[0], pixelsList[1]).count };
		};
		output.skinned = measureFox({}, [{ drawable: 0, options: { isHairShadowCaster: true } }]);
		output.skinnedDrawableCount = skinnedModel.getDrawableList().length;
		// glTF 재질의 면과 알파. (판 열여섯이 든 모형을 앞과 뒤에서, 그림자가 몸이 덮은 화소를 아래로 8 화소 옮긴 자리에서 몸을 뺀 것과 같다, 비치는 판은 드리우지 않아 숨긴다)
		const materialModel = await SkinnedModel.loadFromUrl(gl, "/tests/graphics3d/testdata/skinnedmaterial.glb", new SkinnedModelRenderer(gl));
		materialModel.update(0);
		const hiddenList = materialModel.getDrawableList().map((drawable, index) => ({ drawable: index, options: { isBodyDrawn: false }, isTransparent: drawable.material.getBlendMode() !== null || drawable.material.getOpacity() < 1 })).filter((entry) => entry.isTransparent);
		output.skinnedMaterial = [0, Math.PI].map((turn) => {
			const plateMatrix = Matrix4.createTranslation(0, 0, 0.5);
			plateMatrix.multiply(Matrix4.createRotationY(turn));
			plateMatrix.multiply(Matrix4.createScale(0.5, 0.5, 0.5));
			const drawPlates = (options, hairPath) => drawItems([[plate, faceMatrix, FACE]], { settings: { offset: 8, softness: 0, path: hairPath }, prepare: (queue) => {
				if (options !== null) {
					queue.addSkinnedModel(materialModel, plateMatrix, options, hiddenList);
				}
			} });
			const facePixels = drawPlates(null, PATH_LIST[0]);
			const bodyPixels = drawPlates({}, PATH_LIST[0]);
			const isChanged = (pixels, basePixels, x, y) => [0, 1, 2].some((channel) => pixels[(y * width + x) * 4 + channel] !== basePixels[(y * width + x) * 4 + channel]);
			const isBody = (x, y) => y < height && isChanged(bodyPixels, facePixels, x, y);
			return PATH_LIST.map((hairPath) => {
				const pixels = drawPlates({ isHairShadowCaster: true }, hairPath);
				const counts = { body: 0, shadow: 0, wrong: 0 };
				for (let y = 40; y < 200; ++y) {
					for (let x = 80; x < 240; ++x) {
						const isShadowed = isChanged(pixels, bodyPixels, x, y);
						counts.body += isBody(x, y) ? 1 : 0;
						counts.shadow += isShadowed ? 1 : 0;
						counts.wrong += isShadowed !== (isBody(x, y + 8) && !isBody(x, y)) ? 1 : 0;
					}
				}
				return counts;
			});
		});

		// 11. GL 상태와 오류.
		const stateNameList = ["DEPTH_WRITEMASK", "DEPTH_FUNC", "STENCIL_WRITEMASK", "STENCIL_CLEAR_VALUE", "POLYGON_OFFSET_FACTOR", "POLYGON_OFFSET_UNITS", "ACTIVE_TEXTURE", "FRAMEBUFFER_BINDING"];
		const capabilityNameList = ["DEPTH_TEST", "BLEND", "CULL_FACE", "SCISSOR_TEST", "STENCIL_TEST", "POLYGON_OFFSET_FILL"];
		const readState = () => stateNameList.map((name) => String(gl.getParameter(gl[name]))).concat(capabilityNameList.map((name) => gl.isEnabled(gl[name])), Array.from(gl.getParameter(gl.VIEWPORT)), gl.getParameter(gl.COLOR_WRITEMASK)).join(" ");
		drawItems(plainItems);
		const stateBefore = readState();
		output.states = PATH_LIST.map((hairPath) => {
			drawItems(pair({}, {}), { settings: Object.assign({ path: hairPath }, SHARP) });
			return readState() === stateBefore;
		});
		// 2D 자르기의 가위가 켜져 있어도 깊이 판은 다 그리고, 가위는 켜진 채로 돌아온다.
		output.scissored = PATH_LIST.map((hairPath) => {
			gl.scissor(160, 0, 160, 240);
			const drawScissored = (itemList) => {
				clear(gl);
				gl.enable(gl.SCISSOR_TEST);
				const queue = new DrawQueue3D();
				queue.setHairShadow(Object.assign({ path: hairPath }, SHARP));
				itemList.forEach(([mesh, matrix, options]) => queue.addMesh(mesh, matrix, options));
				queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
				const isKept = gl.isEnabled(gl.SCISSOR_TEST);
				gl.disable(gl.SCISSOR_TEST);
				return [readFrame(gl), isKept];
			};
			const [basePixels] = drawScissored(unmark(pair({}, {})));
			const [pixels, isKept] = drawScissored(pair({}, {}));
			return [measure(pixels, basePixels), isKept];
		});
		output.error = gl.getError() + "/" + plainScene.gl.getError();

		// 12. 미리 짓기. (컨텍스트를 새로 지어 처음 그리는 프레임의 linkProgram 을 센다)
		const countLinks = async (isPrewarmed, hairPath) => {
			const warmScene = createScene();
			let linkCount = 0;
			const originalLinkProgram = warmScene.gl.linkProgram;
			warmScene.gl.linkProgram = function (program) {
				linkCount += 1;
				return originalLinkProgram.call(warmScene.gl, program);
			};
			const queue = new DrawQueue3D();
			queue.setHairShadow({ path: hairPath });
			const warmTexture = warmScene.renderer.createTexture({ width: 4, height: 1, data: cutData }, { isMipmapped: false });
			queue.addMesh(warmScene.plate, faceMatrix, Object.assign({ castsShadow: false }, FACE));
			queue.addMesh(warmScene.plate, hairMatrix, Object.assign({ castsShadow: false, alphaCutoff: 0.5, baseColorTexture: warmTexture }, HAIR));
			queue.addMesh(warmScene.plate, hairMatrix, Object.assign({ castsShadow: false, material: createCutMaterial(warmTexture) }, HAIR));
			queue.addMesh(warmScene.plate, hairMatrix, Object.assign({ castsShadow: false, material: createCutMaterial(warmTexture) }, dissolve(0.15), HAIR));
			clear(warmScene.gl);
			if (isPrewarmed) {
				await warmScene.renderer.prewarmDrawQueue(queue).wait();
			}
			linkCount = 0;
			queue.drawWithMatrices(warmScene.renderer, viewMatrix, projectionMatrix);
			const drawLinkCount = linkCount;
			warmScene.renderer.destroy();
			return drawLinkCount + "/" + warmScene.gl.getError();
		};
		output.links = [];
		for (const hairPath of PATH_LIST) {
			output.links.push([await countLinks(false, hairPath), await countLinks(true, hairPath)]);
		}
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

console.log("탐침 " + JSON.stringify(result));

//==============================================================================
// 색 견주기. (채널마다 1 까지 봐준다)
//==============================================================================
function checkColor(actual, expected, message) {
	checkNear(actual, expected, 1, message);
}

//==============================================================================
// 자리 견주기. (가장자리는 한 화소, 화소 수는 둘레의 반만큼 봐준다, 키운 판은 네 가장자리가 한 화소씩 번진다)
//==============================================================================
function checkArea(found, left, right, bottom, top, message, share = 1, isUpscaled = false) {
	checkNear([found.left, found.right, found.bottom, found.top], [left, right - 1, bottom, top - 1], 1, message + " 자리");
	checkNear(found.count, (right - left) * (top - bottom) * share, ((right - left) + (top - bottom)) * (isUpscaled ? 2 : 1) + (isUpscaled ? 4 : 0), message + " 화소 수");
}

//==============================================================================
// 두 길의 자리 견주기. (둘 다 손셈의 자리에 있고, 가장자리 말고는 서로 같다)
//==============================================================================
function checkPaths(measured, left, right, bottom, top, message, share = 1) {
	checkArea(measured.areas[0], left, right, bottom, top, message + ", 화면 공간", share);
	checkArea(measured.areas[1], left, right, bottom, top, message + ", 메시", share);
	checkNear(measured.difference, 0, 2 * ((right - left) + (top - bottom)), message + ", 두 길이 다른 화소 수");
}

//==============================================================================
// 두 길 다 바뀐 화소가 없는지.
//==============================================================================
function checkNothing(measured, message) {
	checkEqual(measured.areas.map((area) => area.count).join(), "0,0", message);
}

checkEqual(consoleErrorList.join("\n"), "", "콘솔 오류와 경고 없음");
checkEqual(result.error, "0/0", "GL 오류 없음");
// 1. 처음 값과 끔.
checkEqual(JSON.stringify(result.defaults), JSON.stringify([8, "0.8 0.7 0.75", 1, 2, 1, null, null]), "처음 값");
checkEqual(JSON.stringify(result.clamped), JSON.stringify([0, "1 0 0.5", 1, 0, 0.25, null, null]), "값 다듬기");
checkEqual(JSON.stringify(result.off), "[[0,0],[0,0],[0,0],[0,0]]", "받는 것만, 드리우는 것만, 세기 0, 비치는 머리카락이면 화면과 GL 부름 수가 그대로");
// 2. 자리와 색. (얼굴은 x 80 ~ 240, y 40 ~ 200, 머리카락은 y 120 ~ 200)
checkPaths(result.straight, 80, 240, 96, 120, "아래로 24 화소");
checkEqual(result.straight.difference, 0, "또렷한 그림자는 두 길이 딱 같음");
for (const [index, name] of ["화면 공간", "메시"].entries()) {
	checkColor(result.color[index], [255 * 0.8, 204 * 0.7, 153 * 0.75], "처음 색을 곱함, " + name);
	checkColor(result.customColor[index], [255 * 0.75, 204, 153 * 0.625], "준 색과 세기 0.5, " + name);
	checkColor(result.untouched[index][0], [102, 51, 0], "머리카락은 그대로, " + name);
	checkColor(result.untouched[index][1], [255, 204, 153], "그림자 밖의 얼굴은 그대로, " + name);
	checkColor(result.untouched[index][2], [128, 128, 128], "빈 곳은 그대로, " + name);
}
// 머리카락 x 120 ~ 200, y 140 ~ 180 을 (24, -24) 옮기면 x 144 ~ 224, y 116 ~ 156 이고 머리카락과 겹친 56 x 16 은 가려진다.
for (const area of result.diagonal.areas) {
	checkNear([area.left, area.right, area.bottom, area.top], [144, 223, 116, 155], 1, "비스듬한 해의 자리");
	checkNear(area.count, 80 * 40 - 56 * 16, 120, "비스듬한 해의 화소 수");
}
checkNear(result.diagonal.difference, 0, 240, "비스듬한 해, 두 길이 다른 화소 수");
checkNothing(result.parallel, "해가 시선과 나란하면 그림자가 머리카락에 가려짐");
// 3. 받는 것에만.
checkPaths(result.other, 80, 240, 96, 120, "표시하지 않은 판에는 나오지 않음");
checkNothing(result.front, "머리카락이 얼굴 뒤에 있으면 나오지 않음");
// 4. 부드러운 가장자리. (탭이 -4, -2, 0, 2, 4 에 놓여 두 화소마다 한 단씩 옅어진다)
checkNear(result.softRamp, [0, 0, 0, 0, 0.2, 0.2, 0.4, 0.4, 0.6, 0.6, 0.8, 0.8, 1, 1, 1, 1], 0.03, "부드러운 가장자리");
// 5. 모양을 바꾸는 것.
checkPaths(result.lifted, 80, 240, 76, 100, "0.25 내린 머리카락");
for (const [name, text] of [["morph", "모프"], ["skin", "뼈대"], ["chunk", "정점 조각"]]) {
	checkEqual(result[name].join(), "0,0", text + "로 내린 것이 행렬로 내린 것과 같음");
}
checkPaths(result.alphaTest, 160, 240, 96, 120, "왼쪽 반을 버린 머리카락");
checkPaths(result.litAlphaTest, 160, 240, 96, 120, "LitMaterial 로 왼쪽 반을 버린 머리카락");
checkPaths(result.faceAlphaTest, 160, 240, 96, 120, "왼쪽 반을 버린 얼굴");
checkPaths(result.faceLitAlphaTest, 160, 240, 96, 120, "LitMaterial 로 왼쪽 반을 버린 얼굴");
checkPaths(result.dissolve, 80, 240, 108, 132, "아래 0.15 가 녹은 머리카락");
checkPaths(result.litDissolve, 80, 240, 108, 132, "LitMaterial 의 아래 0.15 가 녹은 머리카락");
checkPaths(result.alphaDissolve, 160, 240, 108, 132, "왼쪽 반을 버리고 아래 0.15 가 녹은 머리카락");
checkPaths(result.litAlphaDissolve, 160, 240, 108, 132, "LitMaterial 로 왼쪽 반을 버리고 아래 0.15 가 녹은 머리카락");
checkPaths(result.faceLitAlphaDissolve, 160, 240, 96, 112, "LitMaterial 로 왼쪽 반을 버리고 위 0.55 가 녹은 얼굴");
checkPaths(result.lodFade, 80, 240, 96, 120, "반쯤 나타난 머리카락", 0.5);
checkPaths(result.faceLodFade, 80, 240, 96, 120, "반쯤 나타난 얼굴", 0.5);
checkPaths(result.instanced, 80, 240, 96, 120, "인스턴스 둘", 0.5);
checkEqual(result.layered.join(), "0,0", "겹친 머리카락도 한 번만 어두워짐");
// 6. 보기와 판을 바꾸는 것.
checkEqual(result.relative.join(), "0,0", "카메라 상대 렌더링에서 먼 월드의 것이 가까운 것과 같음");
checkPaths(result.perspective, 80, 240, 96, 120, "원근 투영");
// 화면 사각형 160 x 120 (오른쪽 위) 에서 얼굴은 x 200 ~ 280, y 140 ~ 220, 머리카락 아래는 y 180 이다.
checkPaths(result.screenRect, 200, 280, 156, 180, "화면 사각형");
checkPaths(result.halfDepth, 80, 240, 96, 120, "깊이 판 배율 0.5");
checkPaths(result.outlined, 81, 239, 96, 119, "화면 바깥선이 있는 화면");
// 7. 스텐실. (그림자 160 x 24, 얼굴 값 5 가 남은 160 x 80, 머리카락 값 2 의 240 x 80, 맨 위 비트는 없음)
for (const [index, name] of ["화면 공간", "메시"].entries()) {
	checkEqual(result.stencil[index].join(), "3840,12800,19200,0", "게임의 스텐실이 그대로, " + name);
}
checkPaths(result.stencilTested, 160, 240, 96, 120, "스텐실로 가린 얼굴");
checkArea(result.withoutStencil, 80, 240, 96, 120, "스텐실이 없는 판은 화면 공간으로");
// 8. 후처리 판.
for (const [index, name] of ["멀티샘플 4", "실수 판", "멀티샘플 4 와 실수 판", "해상도 배율 0.5"].entries()) {
	for (const [pathIndex, pathName] of ["화면 공간", "메시"].entries()) {
		const [area, color] = result.post[index * 2 + pathIndex];
		checkArea(area, 80, 240, 96, 120, name + ", " + pathName, 1, index === 3);
		checkNear(color, [255 * 0.8, 204 * 0.7, 153 * 0.75], 2, name + "의 색, " + pathName);
	}
}
// 9. 품질 단계. (엔진 없음, 낮음, 보통, 높음, 최고, 높은 단계에서 메시로 정함, 낮은 단계에서 화면 공간으로 정함)
checkEqual(result.paths.join(), "mesh,mesh,mesh,screenSpace,screenSpace,mesh,screenSpace", "품질 단계와 게임이 정한 길");
// 10. 스킨 모형.
checkEqual(result.skinnedDrawableCount, 1, "여우의 드로어블 수");
check(result.skinned.areas.every((area) => area.count > 500 && area.left >= 80 && area.right < 240 && area.bottom >= 40 && area.top < 200), "스킨 모형의 드로어블이 얼굴에 드리움 (" + JSON.stringify(result.skinned.areas) + ")");
checkNear(result.skinned.difference, 0, 60, "스킨 모형, 두 길이 다른 화소 수");
for (const [index, name] of ["앞", "뒤"].entries()) {
	for (const counts of result.skinnedMaterial[index]) {
		check(counts.body > 1000 && counts.shadow > 200 && counts.wrong <= 8, "glTF 재질의 면과 알파를 따른 그림자, " + name + " (" + JSON.stringify(counts) + ")");
	}
}
check(result.skinnedMaterial[1][0].body < result.skinnedMaterial[0][0].body, "한 면 재질의 판은 뒤에서 드리우지 않음");
// 11. GL 상태.
checkEqual(result.states.join(), "true,true", "그린 뒤 GL 상태가 그대로");
for (const [area, isKept] of result.scissored) {
	checkArea(area, 160, 240, 96, 120, "가위가 켜진 화면");
	check(isKept, "가위가 켜진 채로 돌아옴");
}
// 12. 미리 짓기.
for (const [cold, warm] of result.links) {
	check(Number(cold.split("/")[0]) > 0 && warm === "0/0", "미리 지으면 처음 그리는 프레임에 짓지 않음 (" + cold + ", " + warm + ")");
}
finish("앞머리 그림자 크롬 시험");
