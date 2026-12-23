//==============================================================================
// 스텐실, 깊이 비교, 깊이 쓰기, 그리기 차례 값의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/stencilstatechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 빛을 받지 않는 판을 320 x 240 화면에 그린다. (직교, 월드 1 이 80 화소, 자리는 화면 가운데가 원점)
// - 처음 값(스텐실 없음, lessEqual, 재질의 차례 값)은 화소와 GL 부름 수가 그대로다.
// - 비교 8 가지와 연산 8 가지(통과, 떨어짐, 깊이 떨어짐)와 두 마스크가 손으로 셈한 스텐실 값과 같다. (값은 비트마다 견주는 그리기 여덟으로 읽는다)
// - 눈썹을 머리카락 위에 그리는 꼴(머리카락이 눈썹 자리를 피함)과 가려진 눈만 반투명으로 비치는 꼴이 기대한 화소다.
// - 그리기 차례 값이 작은 것이 먼저 그려진다. (불투명, 비침, 꼴의 값이 재질 값보다 먼저)
// - 캔버스, RenderTarget, PostProcessStack(후처리 뒤 그리기까지), 엔진 화면 판에서 멀티샘플을 켜고 꺼도 같은 화소다. 스텐실이 없는 판이면 한 번 알리고 스텐실 없이 그린다.
// - 3D 뒤의 2D 스텐실 자르기는 3D 가 쓴 값에 걸리지 않고, 2D 스텐실 자르기 안의 3D 는 자르기를 깨지 않는다.
// - 깊이 먼저 그리기, 자동 인스턴싱, 화면 공간 바깥선, LOD 교차 페이드, 그림자, 껍데기 바깥선과 같이 켜도 맞다. 재질(툰, Lit, Unlit)에 준 것도 걸린다.
// - 화소는 채널마다 1 까지 봐주고 견준다. 스텐실 값과 같은 GL 안에서 켬과 끔을 견주는 것은 딱 같게 본다. 탐침 값(끝에 찍는 줄)은 러스트 판 tests/stencilstate.rs 와 같은 장면이다.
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

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>stencilstate</title><body></body>");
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
const consoleWarningList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("favicon") && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
		if (message.type() === "warn" && message.text().includes("Renderer3D")) {
			consoleWarningList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { Graphic, ScreenMsaaPath, ColorSpace, Rect, RenderTarget, PostProcessStack, ToonView3D, WorldNode, ToonRenderer, ToonMaterial, LitMaterial, UnlitMaterial, ToonDrawQueue, ToonScreenOutline, ToonBlendMode, ToonLightSet, MeshBuilder, createSphereGeometry, ShadowMap, StencilState, StencilOperation, CompareFunction, Matrix4, Vector2, Vector3 } = await import("/import.js");
		const width = 320;
		const height = 240;
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20);
		const identity = Matrix4.createIdentity();
		const always = CompareFunction.always;
		const equal = CompareFunction.equal;
		const replace = StencilOperation.replace;
		const stencil = (options) => new StencilState(options);
		const createCanvasContext = (contextOptions) => {
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			return canvas.getContext("webgl2", Object.assign({ antialias: false, preserveDrawingBuffer: true }, contextOptions));
		};
		// 판 하나의 모형. (+z 를 보는 가운데 원점 1 x 1 판, 빛을 받지 않는 흰색, 색은 틴트로)
		const addPlate = (builder, left, bottom, right, top, depth) => {
			builder.addTriangles(new Float32Array([left, bottom, depth, right, bottom, depth, right, top, depth, left, top, depth]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, true, null, null, [0, 0, 1, 0, 1, 1, 0, 1]);
		};
		const createScene = (gl) => {
			const renderer = new ToonRenderer(gl, { colorSpace: ColorSpace.gamma });
			renderer.setAsyncProgramBuild(false);
			const plateBuilder = new MeshBuilder();
			addPlate(plateBuilder, -0.5, -0.5, 0.5, 0.5, 0);
			return { gl: gl, renderer: renderer, plate: renderer.createMesh(plateBuilder.readArrays()) };
		};
		const scene = createScene(createCanvasContext({ stencil: true }));
		const { gl, renderer, plate } = scene;
		// 판 자리. (가운데 x, y, 깊이 z, 너비, 높이)
		const place = (x, y, z, plateWidth, plateHeight) => {
			const matrix = Matrix4.createTranslation(x, y, z);
			matrix.multiply(Matrix4.createScale(plateWidth, plateHeight, 1));
			return matrix;
		};
		const full = place(0, 0, 0, 4, 3);
		const colored = (red, green, blue, options = {}) => Object.assign({ hasOutline: false, tintColor: [red, green, blue, 1] }, options);
		const beginTarget = (target, clearsStencil = true) => {
			target.bindFramebuffer(target.FRAMEBUFFER, null);
			target.viewport(0, 0, width, height);
			target.clearColor(0, 0, 0, 1);
			target.clearStencil(0);
			target.clear(target.COLOR_BUFFER_BIT | target.DEPTH_BUFFER_BIT | (clearsStencil ? target.STENCIL_BUFFER_BIT : 0));
		};
		const drawList = (targetScene, list) => {
			targetScene.renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			for (const [matrix, options, mesh] of list) {
				targetScene.renderer.drawMesh(mesh !== undefined ? mesh : targetScene.plate, matrix, options);
			}
			targetScene.renderer.endFrame();
		};
		const readFrame = (target) => {
			const pixels = new Uint8Array(width * height * 4);
			target.readPixels(0, 0, width, height, target.RGBA, target.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 화면 화소. (왼쪽 아래 원점, 월드 자리로)
		const readAt = (pixels, x, y) => {
			const offset = ((Math.round(120 + y * 80)) * width + Math.round(160 + x * 80)) * 4;
			return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
		};
		const countDifference = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
					count += 1;
				}
			}
			return count;
		};
		// 지금 화면의 스텐실 값. (비트마다 견주어 흰 판을 그리고 읽는다, 스텐실은 바꾸지 않는다)
		const readStencil = (targetScene = scene) => {
			const values = new Uint8Array(width * height);
			for (let bit = 0; bit < 8; ++bit) {
				beginTarget(targetScene.gl, false);
				drawList(targetScene, [[full, colored(1, 1, 1, { stencilState: stencil({ reference: 1 << bit, compare: equal, readMask: 1 << bit }) })]]);
				const pixels = readFrame(targetScene.gl);
				for (let index = 0; index < values.length; ++index) {
					values[index] |= pixels[index * 4] > 128 ? 1 << bit : 0;
				}
			}
			return values;
		};
		const readStencilAt = (values, x, y) => values[Math.round(120 + y * 80) * width + Math.round(160 + x * 80)];
		const columnList = [-1, 0, 1];
		const drawColumns = (valueList) => columnList.map((x, index) => [place(x, 0, 0, 0.8, 2), colored(0.2, 0.2, 0.2, { stencilState: stencil({ reference: valueList[index], passOperation: replace }) })]);
		const output = {};

		// 1. 처음 값. (화소와 GL 부름 수)
		const callCountTable = {};
		let isCounting = false;
		for (const name in gl) {
			if (typeof gl[name] === "function") {
				const original = gl[name];
				gl[name] = function (...argumentList) {
					if (isCounting) {
						callCountTable[name] = (callCountTable[name] ?? 0) + 1;
					}
					return original.apply(gl, argumentList);
				};
			}
		}
		const readCallCounts = (list) => {
			beginTarget(gl);
			drawList(scene, list);
			beginTarget(gl);
			for (const name of Object.keys(callCountTable)) {
				delete callCountTable[name];
			}
			isCounting = true;
			drawList(scene, list);
			isCounting = false;
			return { counts: JSON.stringify(Object.keys(callCountTable).sort().map((name) => [name, callCountTable[name]])), pixels: readFrame(gl) };
		};
		const plainList = (options) => [[place(-0.3, 0, 0, 1, 1), colored(1, 0.5, 0.2, options)], [place(0.3, 0.2, 0.5, 1, 1), colored(0.2, 0.5, 1, Object.assign({ alpha: 0.5 }, options))]];
		const plain = readCallCounts(plainList({}));
		const explicit = readCallCounts(plainList({ stencilState: stencil({}), depthCompare: CompareFunction.lessEqual, renderQueue: 2000 }));
		const nullState = readCallCounts(plainList({ stencilState: null, renderQueue: -1 }));
		output.off = { difference: countDifference(plain.pixels, explicit.pixels), nullDifference: countDifference(plain.pixels, nullState.pixels), isSameCalls: plain.counts === explicit.counts && plain.counts === nullState.counts, hasStencilCall: /stencil|"clearBufferiv"|getFramebufferAttachmentParameter/i.test(plain.counts) };
		const switched = readCallCounts([0, 1, 2].map((index) => [place(columnList[index], 0, 0, 0.8, 2), colored(1, 1, 1, { stencilState: stencil({ reference: 5, passOperation: replace }) })]));
		output.sameStateCalls = Object.fromEntries(JSON.parse(switched.counts).filter((entry) => /stencil/i.test(entry[0])));

		// 2. 비교 여덟. (판의 값 4, 5, 6 에 기준값 5)
		output.compareTable = {};
		for (const compare of Object.values(CompareFunction)) {
			beginTarget(gl);
			drawList(scene, drawColumns([4, 5, 6]).concat([[full, colored(1, 1, 1, { stencilState: stencil({ reference: 5, compare: compare }) })]]));
			const pixels = readFrame(gl);
			output.compareTable[compare] = columnList.map((x) => (readAt(pixels, x, 0)[0] > 128 ? 1 : 0)).join("");
		}
		// 읽기 마스크. (0x14, 0x15, 0x26 의 아래 네 비트를 0xF5 의 아래 네 비트와 견준다)
		beginTarget(gl);
		drawList(scene, drawColumns([0x14, 0x15, 0x26]).concat([[full, colored(1, 1, 1, { stencilState: stencil({ reference: 0xF5, compare: equal, readMask: 0x0F }) })]]));
		const readMaskPixels = readFrame(gl);
		output.readMask = columnList.map((x) => (readAt(readMaskPixels, x, 0)[0] > 128 ? 1 : 0)).join("");

		// 3. 연산 여덟. (판의 값 0, 5, 255 에 기준값 9, 통과했을 때, 스텐실에서 떨어졌을 때, 깊이에서 떨어졌을 때)
		output.operationTable = {};
		for (const operation of Object.values(StencilOperation)) {
			const caseList = [
				colored(1, 1, 1, { stencilState: stencil({ reference: 9, passOperation: operation }) }),
				colored(1, 1, 1, { stencilState: stencil({ reference: 9, compare: CompareFunction.never, failOperation: operation }) }),
				colored(1, 1, 1, { stencilState: stencil({ reference: 9, depthFailOperation: operation }), depthCompare: CompareFunction.greater }),
			];
			output.operationTable[operation] = caseList.map((options) => {
				beginTarget(gl);
				drawList(scene, drawColumns([0, 5, 255]).concat([[full, options]]));
				const values = readStencil();
				return columnList.map((x) => readStencilAt(values, x, 0)).join(",");
			});
		}
		beginTarget(gl);
		drawList(scene, drawColumns([0xA0, 0xA0, 0xA0]).concat([[full, colored(1, 1, 1, { stencilState: stencil({ reference: 0xFF, passOperation: replace, writeMask: 0x0F }) })]]));
		output.writeMask = readStencilAt(readStencil(), 0, 0);

		// 4. 눈썹을 머리카락 위에. (얼굴 0, 눈썹 0.2, 머리카락 0.5 앞, 머리카락은 눈썹이 남긴 1 을 피한다)
		const drawQueue = (targetScene, fillQueue) => {
			const queue = new ToonDrawQueue();
			fillQueue(queue, targetScene);
			queue.drawWithMatrices(targetScene.renderer, viewMatrix, projectionMatrix);
			return targetScene.renderer.getFrameStatistics().drawCallCount;
		};
		const face = place(0, 0, 0, 2, 2);
		const hair = place(0, 0.5, 0.5, 2, 1);
		const brow = place(0, 0.3, 0.2, 1, 0.4);
		const fillBrow = (queue, targetScene, isStencilUsed) => {
			queue.addMesh(targetScene.plate, hair, colored(0.4, 0.2, 0, isStencilUsed ? { renderQueue: 2020, stencilState: stencil({ reference: 1, compare: CompareFunction.notEqual }) } : {}));
			queue.addMesh(targetScene.plate, brow, colored(0, 0, 1, isStencilUsed ? { renderQueue: 2010, stencilState: stencil({ reference: 1, passOperation: replace }) } : {}));
			queue.addMesh(targetScene.plate, face, colored(1, 0.8, 0.6));
		};
		const browTable = {};
		for (const isStencilUsed of [false, true]) {
			beginTarget(gl);
			drawQueue(scene, (queue, targetScene) => fillBrow(queue, targetScene, isStencilUsed));
			const pixels = readFrame(gl);
			browTable[isStencilUsed ? "on" : "off"] = [readAt(pixels, 0, 0.3), readAt(pixels, 0, 0.8), readAt(pixels, 0, -0.5), readAt(pixels, 0.7, 0.3)];
		}
		output.brow = browTable;

		// 5. 가려진 눈만 반투명으로. (머리카락이 2 를 남기고, 눈을 한 번 더 가려진 자리와 2 인 자리에만 반으로 섞는다)
		const eye = place(0, 0, 0.2, 1, 0.4);
		const fillEye = (queue, targetScene) => {
			queue.addMesh(targetScene.plate, eye, colored(0, 0, 1, { alpha: 0.5, depthCompare: CompareFunction.greater, stencilState: stencil({ reference: 2, compare: equal }) }));
			queue.addMesh(targetScene.plate, hair, colored(0.4, 0.2, 0, { stencilState: stencil({ reference: 2, passOperation: replace }) }));
			queue.addMesh(targetScene.plate, eye, colored(0, 0, 1));
			queue.addMesh(targetScene.plate, face, colored(1, 0.8, 0.6));
		};
		const readEye = (pixels) => [readAt(pixels, 0, 0.1), readAt(pixels, 0, -0.1), readAt(pixels, 0, 0.7), readAt(pixels, 0, -0.7)];
		beginTarget(gl);
		drawQueue(scene, fillEye);
		output.eye = readEye(readFrame(gl));

		// 6. 그리기 차례 값. (같은 깊이의 두 판은 나중에 그린 것이 남는다)
		const readOrder = (firstOptions, secondOptions) => {
			beginTarget(gl);
			drawQueue(scene, (queue) => {
				queue.addMesh(plate, face, colored(1, 0, 0, firstOptions));
				queue.addMesh(plate, face, colored(0, 1, 0, secondOptions));
			});
			return readAt(readFrame(gl), 0, 0);
		};
		const queueMaterial = new ToonMaterial({ name: "queue" });
		queueMaterial.setRenderQueue(2300);
		output.order = {
			added: readOrder({}, {}),
			firstLater: readOrder({ renderQueue: 2100 }, { renderQueue: 2050 }),
			secondLater: readOrder({ renderQueue: 2050 }, { renderQueue: 2100 }),
			material: readOrder({ material: queueMaterial }, { renderQueue: 2200 }),
			optionFirst: readOrder({ material: queueMaterial, renderQueue: 2100 }, { renderQueue: 2200 }),
			transparent: readOrder({ alpha: 0.5, renderQueue: 3100 }, { alpha: 0.5, renderQueue: 3050 }),
			transparentSwapped: readOrder({ alpha: 0.5, renderQueue: 3050 }, { alpha: 0.5, renderQueue: 3100 }),
		};

		// 7. 깊이 쓰기. (앞 판이 깊이를 쓰지 않으면 뒤 판이 덮고, 비치는 판도 true 면 깊이를 쓴다)
		const readDepthWrite = (options) => {
			beginTarget(gl);
			drawList(scene, [[place(0, 0, 1, 2, 2), colored(1, 0, 0, options)], [face, colored(0, 1, 0)]]);
			return readAt(readFrame(gl), 0, 0);
		};
		output.depthWrite = { on: readDepthWrite({}), off: readDepthWrite({ depthWrite: false }) };
		beginTarget(gl);
		drawQueue(scene, (queue) => {
			queue.addMesh(plate, place(0, 0, 1, 2, 2), colored(1, 0, 0, { alpha: 0.5, renderQueue: 3000, depthWrite: true }));
			queue.addMesh(plate, face, colored(0, 1, 0, { alpha: 0.5, renderQueue: 3001 }));
		});
		output.depthWrite.transparentOn = readAt(readFrame(gl), 0, 0);

		// 8. 네 판. (가려진 눈 장면을 판마다)
		output.targetTable = {};
		const readTargetPixels = (target) => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, target.getResolveFramebuffer());
			const pixels = readFrame(gl);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			return readEye(pixels);
		};
		const clearTarget = () => {
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
		};
		for (const sampleCount of [0, 4]) {
			for (const useDepthTexture of [false, true]) {
				const target = new RenderTarget(gl, width, height, true, { sampleCount: sampleCount, useDepthTexture: useDepthTexture, useStencil: true });
				target.bind();
				clearTarget();
				drawQueue(scene, fillEye);
				target.resolve();
				output.targetTable["renderTarget/" + sampleCount + "/" + useDepthTexture] = { pixels: readTargetPixels(target), samples: target.getSampleCount(), status: target.getUseStencil() + "/" + target.getDepthBits() };
				target.destroy();
				const postProcess = new PostProcessStack(gl, width, height, { sampleCount: sampleCount, useFloatColor: false, useDepthTexture: useDepthTexture, useStencil: true, colorSpace: ColorSpace.gamma });
				postProcess.setBloom(false, 0, 1, 2);
				// 앞 프레임이 남긴 스텐실을 begin 이 비우는지도 보려고 두 번 그린다.
				for (let frame = 0; frame < 2; ++frame) {
					postProcess.begin([0, 0, 0]);
					drawQueue(scene, fillEye);
					// 후처리 뒤 그리기도 장면의 스텐실을 읽는다. (머리카락 자리의 오른쪽 위에만 초록)
					postProcess.addAfterPostProcessPass(() => {
						drawList(scene, [[place(0.8, 0, 0.9, 0.2, 2), colored(0, 1, 0, { stencilState: stencil({ reference: 2, compare: equal }) })]]);
					});
					postProcess.end(null, [0, 0, width, height]);
				}
				const pixels = readFrame(gl);
				output.targetTable["postProcess/" + sampleCount + "/" + useDepthTexture] = { pixels: readEye(pixels), after: [readAt(pixels, 0.8, 0.5), readAt(pixels, 0.8, -0.5)], samples: postProcess.getSampleCount() };
				postProcess.destroy();
			}
		}
		// 스텐실이 없는 판. (스텐실 없이 그리고 한 번 알린다)
		const plainTarget = new RenderTarget(gl, width, height, true, {});
		for (let frame = 0; frame < 2; ++frame) {
			plainTarget.bind();
			clearTarget();
			drawQueue(scene, fillEye);
		}
		output.missing = { pixels: readTargetPixels(plainTarget), status: plainTarget.getUseStencil() + "/" + plainTarget.getDepthBits() };
		plainTarget.destroy();

		// 9. 깊이 먼저 그리기. (두 겹 판이 겹친 모형 하나, 먼 겹부터 그린다, 스텐실은 색을 칠할 때 한 번만 바뀐다)
		const layerBuilder = new MeshBuilder();
		addPlate(layerBuilder, -0.5, -0.5, 0.5, 0.5, 0);
		addPlate(layerBuilder, -0.5, -0.5, 0.5, 0.5, 0.5);
		const layerMesh = renderer.createMesh(layerBuilder.readArrays());
		const readPrepass = (isDepthPrepassed, extraOptions = {}) => {
			beginTarget(gl);
			drawQueue(scene, (queue) => {
				queue.addMesh(layerMesh, identity, colored(1, 1, 1, Object.assign({ alpha: 0.5, isDepthPrepassed: isDepthPrepassed, stencilState: stencil({ passOperation: StencilOperation.increment }) }, extraOptions)));
			});
			const color = readAt(readFrame(gl), 0, 0);
			return { color: color, value: readStencilAt(readStencil(), 0, 0) };
		};
		output.prepass = { off: readPrepass(false), on: readPrepass(true), always: readPrepass(true, { depthCompare: always }) };

		// 10. 자동 인스턴싱. (스텐실, 깊이 비교가 다르면 묶지 않고 같으면 묶는다)
		const countBatch = (readOptions) => {
			beginTarget(gl);
			const drawCount = drawQueue(scene, (queue) => {
				columnList.forEach((x, index) => queue.addMesh(plate, place(x, 0, 0, 0.8, 2), colored(1, 1, 1, readOptions(index))));
			});
			const values = readStencil();
			return drawCount + ":" + columnList.map((x) => readStencilAt(values, x, 0)).join(",");
		};
		output.batch = {
			same: countBatch(() => ({ stencilState: stencil({ reference: 7, passOperation: replace }) })),
			reference: countBatch((index) => ({ stencilState: stencil({ reference: index + 1, passOperation: replace }) })),
			depthCompare: countBatch((index) => ({ depthCompare: index === 1 ? always : CompareFunction.lessEqual })),
		};

		// 11. 재질에 준 것. (툰, Lit, Unlit, 꼴의 stencilState 가 먼저)
		const readMaterial = (material, options = {}) => {
			material.setStencilState(stencil({ reference: 33, passOperation: replace }));
			beginTarget(gl);
			drawList(scene, [[full, Object.assign({ material: material, hasOutline: false }, options)]]);
			const first = readStencilAt(readStencil(), 0, 0);
			// 값을 바꾸면 같은 꼴 객체로 다시 그려도 새 값이 걸린다. 깊이 비교 never 는 그리지 않는다.
			material.setStencilState(stencil({ reference: 34, passOperation: replace }));
			beginTarget(gl);
			drawList(scene, [[full, Object.assign({ material: material, hasOutline: false }, options)]]);
			const second = readStencilAt(readStencil(), 0, 0);
			material.setDepthCompare(CompareFunction.never);
			beginTarget(gl);
			drawList(scene, [[full, Object.assign({ material: material, hasOutline: false }, options)]]);
			const third = readStencilAt(readStencil(), 0, 0);
			material.setDepthCompare(CompareFunction.lessEqual);
			return [first, second, third].join(",");
		};
		const optionStencil = { stencilState: stencil({ reference: 44, passOperation: replace }) };
		output.material = {
			toon: readMaterial(new ToonMaterial({ name: "toonStencil" })),
			lit: readMaterial(new LitMaterial({ name: "litStencil" })),
			unlit: readMaterial(new UnlitMaterial({ name: "unlitStencil" })),
			toonOption: readMaterial(new ToonMaterial({ name: "toonOption" }), optionStencil),
			litOption: readMaterial(new LitMaterial({ name: "litOption" }), optionStencil),
			litOff: readMaterial(new LitMaterial({ name: "litOff" }), { stencilState: stencil({}) }),
		};
		// 깊이 시험을 끈 재질도 꼴의 깊이 비교는 걸린다.
		const testOffMaterial = new UnlitMaterial({ name: "testOff" });
		testOffMaterial.setDepthTest(false);
		const readTestOff = (options) => {
			beginTarget(gl);
			drawList(scene, [[place(0, 0, 1, 2, 2), colored(1, 0, 0)], [face, Object.assign({ material: testOffMaterial, hasOutline: false }, options)]]);
			return readAt(readFrame(gl), 0, 0);
		};
		output.testOff = { plain: readTestOff({}), compare: readTestOff({ depthCompare: CompareFunction.lessEqual }) };

		// 12. 껍데기 바깥선과 LOD 교차 페이드. (그린 화소와 스텐실이 바뀐 화소가 같다)
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(0.8, 48, 32), identity, "#808080", { isUnlit: true, outlineWidth: 0.08 });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		renderer.setOutlineColor([1, 0, 0]);
		const readCoverage = (mesh, matrix, options) => {
			beginTarget(gl);
			drawList(scene, [[matrix, Object.assign({ stencilState: stencil({ reference: 3, passOperation: replace }) }, options), mesh]]);
			const pixels = readFrame(gl);
			const values = readStencil();
			let drawnCount = 0;
			let mismatchCount = 0;
			for (let index = 0; index < values.length; ++index) {
				const isDrawn = pixels[index * 4] > 0;
				drawnCount += isDrawn ? 1 : 0;
				mismatchCount += isDrawn !== (values[index] === 3) ? 1 : 0;
			}
			return { drawnCount: drawnCount, mismatchCount: mismatchCount };
		};
		output.coverage = {
			body: readCoverage(sphereMesh, identity, { hasOutline: false }),
			outline: readCoverage(sphereMesh, identity, {}),
			lodFade: readCoverage(plate, face, { hasOutline: false, lodFade: 0.5 }),
		};

		// 13. 화면 공간 바깥선. (가려진 자리만 그리는 것은 선의 판에 들지 않는다)
		const screenOutline = new ToonScreenOutline(gl);
		screenOutline.setColor([1, 1, 1]);
		const readLine = (fillQueue) => {
			beginTarget(gl);
			drawQueue(scene, (queue) => {
				queue.setScreenOutline(screenOutline);
				queue.addMesh(plate, face, colored(0.2, 0.2, 0.2, { lineId: 1 }));
				fillQueue(queue);
			});
			return readFrame(gl);
		};
		const linePlain = readLine(() => {});
		const lineHidden = readLine((queue) => queue.addMesh(plate, place(0, 0, 0.5, 0.6, 0.6), colored(0, 0, 1, { lineId: 2, depthCompare: CompareFunction.greater })));
		const lineShown = readLine((queue) => queue.addMesh(plate, place(0, 0, 0.5, 0.6, 0.6), colored(0, 0, 1, { lineId: 2 })));
		output.line = { hidden: countDifference(linePlain, lineHidden), shown: countDifference(linePlain, lineShown) };
		screenOutline.destroy();

		// 14. 해 그림자. (드리우개에 스텐실과 깊이 비교를 주어도 그림자는 그대로)
		const shadowMap = new ShadowMap(gl, 512);
		const lightSet = new ToonLightSet();
		lightSet.setLight([-0.4, -0.4, -1], [1, 1, 1], [0.4, 0.4, 0.4], [0.4, 0.4, 0.4]);
		const litBuilder = new MeshBuilder();
		litBuilder.addTriangles(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, [0.8, 0.8, 0.8], 0, false, null, null);
		const litPlate = renderer.createMesh(litBuilder.readArrays());
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.4, -0.4, -1), 3, 0.1, 20);
		const readShadow = (options) => {
			const queue = new ToonDrawQueue();
			queue.addMesh(litPlate, place(0, 0, 0, 3, 3), { hasOutline: false, lightSet: lightSet });
			queue.addMesh(litPlate, place(0.5, 0.5, 1, 0.8, 0.8), Object.assign({ hasOutline: false, lightSet: lightSet }, options));
			renderer.setShadow(shadowMap, 1);
			queue.drawShadows(renderer, shadowMap);
			beginTarget(gl);
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			renderer.setShadow(null);
			return readFrame(gl);
		};
		const shadowPlain = readShadow({});
		const shadowStencil = readShadow({ stencilState: stencil({ reference: 9, passOperation: replace }) });
		output.shadow = { difference: countDifference(shadowPlain, shadowStencil), dark: readAt(shadowPlain, 0.05, 0.05), lit: readAt(shadowPlain, -0.8, -0.8) };

		// 15. 프레임을 닫은 뒤의 GL 상태. (진짜 GL 에 묻는다)
		const nativeGet = (name) => WebGL2RenderingContext.prototype.getParameter.call(gl, gl[name]);
		beginTarget(gl);
		drawList(scene, [[full, colored(1, 1, 1, { depthWrite: false, depthCompare: CompareFunction.greater, stencilState: stencil({ reference: 5, compare: equal, passOperation: StencilOperation.zero, writeMask: 3 }) })]]);
		output.restored = [nativeGet("STENCIL_TEST"), nativeGet("STENCIL_WRITEMASK") & 255, nativeGet("DEPTH_FUNC") === gl.LEQUAL, nativeGet("DEPTH_WRITEMASK")].join();
		output.error = gl.getError();

		// 16. 2D 와 함께. (캔버스에 바로 그리는 길과 엔진 화면 판 길, Graphic 하나씩)
		const readTwoDimensional = (screenMsaaPath) => {
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const graphic = new Graphic(canvas, true, false, ColorSpace.gamma, false, screenMsaaPath);
			if (screenMsaaPath === ScreenMsaaPath.engine) {
				graphic.setScreenSampleCount(4);
			}
			const graphicScene = createScene(graphic.getWebGL2RenderingContext());
			const context = graphicScene.gl;
			const drawFrame = (callback) => {
				graphic.applySettings(null);
				graphic.setFillColor("#204060");
				graphic.drawRect(Rect.create(0, 0, width, height));
				callback();
				graphic.flushBatch();
				return graphic.readFramebufferPixels().pixels;
			};
			const drawClip = (roundSize) => {
				graphic.beginClipRect(Rect.create(100, 60, 120, 120), roundSize);
				graphic.setFillColor("#ffffff");
				graphic.drawRect(Rect.create(80, 40, 160, 100));
				graphic.endClipRect();
			};
			// 위 줄부터 온 화소라 줄을 뒤집어 읽는다.
			const readPoint = (pixels, x, y) => Array.from(pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 3));
			const draw3D = (reference) => graphic.runExternalPass(() => {
				drawList(graphicScene, [[place(0, 0, 0, 1, 1), colored(1, 0, 0, reference === null ? {} : { stencilState: stencil({ reference: reference, passOperation: replace }) })]]);
			});
			const plainPixels = drawFrame(() => {
				draw3D(null);
				drawClip(24);
			});
			const stencilPixels = drawFrame(() => {
				draw3D(51);
				drawClip(24);
			});
			// 두 번째 3D 는 앞 3D 의 스텐실을 보지 않는다. (깊이를 비울 때 같이 비운다)
			const secondPixels = drawFrame(() => {
				draw3D(51);
				graphic.runExternalPass(() => {
					drawList(graphicScene, [[place(0, 0, 0, 2, 2), colored(0, 1, 0, { stencilState: stencil({ reference: 51, compare: CompareFunction.notEqual }) })]]);
				});
			});
			// 2D 스텐실 자르기 안의 3D. (화면에 바로 그리면 스텐실 없이 자르기만, 판에 그리면 스텐실까지)
			const drawInsideClip = (roundSize, callback) => drawFrame(() => {
				graphic.beginClipRect(Rect.create(100, 60, 120, 120), roundSize);
				callback();
				graphic.setFillColor("#ffffff");
				graphic.drawRect(Rect.create(80, 160, 160, 60));
				graphic.endClipRect();
			});
			const clippedPlain = drawInsideClip(24, () => graphic.runExternalPass(() => drawList(graphicScene, [[full, colored(1, 0, 0)]])));
			const clippedStencil = drawInsideClip(24, () => graphic.runExternalPass(() => drawList(graphicScene, [[full, colored(1, 0, 0, { stencilState: stencil({ reference: 51, passOperation: replace }) })]])));
			const target = new RenderTarget(context, width, height, true, { useStencil: true });
			const postProcess = new PostProcessStack(context, width, height, { useFloatColor: false, useStencil: true, colorSpace: ColorSpace.gamma });
			postProcess.setBloom(false, 0, 1, 2);
			const innerList = [[place(0, 0, 0, 0.5, 4), colored(1, 0, 0, { stencilState: stencil({ reference: 51, passOperation: replace }) })], [full, colored(0, 1, 0, { stencilState: stencil({ reference: 51, compare: CompareFunction.notEqual }) })]];
			const clippedTarget = drawInsideClip(24, () => {
				target.render(graphic, () => drawList(graphicScene, innerList));
				graphic.drawImage(target.getColorImage(), Vector2.create(0, 0), Vector2.create(width, height));
			});
			const clippedStack = drawInsideClip(24, () => graphic.runExternalPass(() => {
				const framebuffer = context.getParameter(context.FRAMEBUFFER_BINDING);
				postProcess.begin([0, 0, 0]);
				drawList(graphicScene, innerList);
				postProcess.end(framebuffer, [0, 0, width, height]);
			}));
			// ToonView3D 는 켜면 자르기 안에서 스스로 판에 그린다. (켜지 않으면 스텐실 없이 그려 가운데까지 초록이 덮는다)
			const drawClippedView = (isStencilEnabled) => {
				const node = new WorldNode();
				node.setContentSizeXY(width, height);
				const view = node.addComponent(ToonView3D);
				view.setRenderer(graphicScene.renderer);
				view.setStencilEnabled(isStencilEnabled);
				view.setDrawCallback(() => drawList(graphicScene, innerList));
				return drawInsideClip(24, () => view.draw(graphic));
			};
			const clippedView = drawClippedView(true);
			const clippedPlainView = drawClippedView(false);
			const readInner = (pixels) => [readPoint(pixels, 160, 100), readPoint(pixels, 120, 100), readPoint(pixels, 60, 100), readPoint(pixels, 160, 170), readPoint(pixels, 102, 62)];
			return {
				samples: graphic.getScreenSampleCount(),
				clipDifference: countDifference(plainPixels, stencilPixels),
				clipPixels: [readPoint(stencilPixels, 160, 100), readPoint(stencilPixels, 60, 50), readPoint(stencilPixels, 160, 150)],
				second: [readPoint(secondPixels, 160, 120), readPoint(secondPixels, 95, 120)],
				clippedDifference: countDifference(clippedPlain, clippedStencil),
				clippedTarget: readInner(clippedTarget),
				clippedStack: readInner(clippedStack),
				clippedView: readInner(clippedView),
				clippedPlainView: readInner(clippedPlainView),
				error: context.getError(),
			};
		};
		output.canvas2D = readTwoDimensional(ScreenMsaaPath.canvas);
		output.engine2D = readTwoDimensional(ScreenMsaaPath.engine);
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

const probe = {
	brow: result.brow, eye: result.eye, order: result.order, depthWrite: result.depthWrite, targetTable: result.targetTable, missing: result.missing, prepass: result.prepass, batch: result.batch, material: result.material, testOff: result.testOff,
	coverage: result.coverage, line: result.line, shadow: result.shadow, canvas2D: result.canvas2D, engine2D: result.engine2D,
};
console.log("탐침 " + JSON.stringify(probe));

//==============================================================================
// 색 견주기. (채널마다 1 까지 봐준다)
//==============================================================================
function checkColor(actual, expected, message) {
	checkNear(actual, expected, 1, message);
}

checkEqual(consoleErrorList.join("\n"), "", "콘솔 오류 없음");
checkEqual(result.error, 0, "GL 오류 없음");
// 1. 처음 값.
checkEqual(result.off.difference + "/" + result.off.nullDifference, "0/0", "처음 값을 적어 준 그리기의 화소가 그대로");
check(result.off.isSameCalls, "처음 값을 적어 준 그리기의 GL 부름 수가 그대로");
check(!result.off.hasStencilCall, "처음 값은 스텐실 함수를 부르지 않음");
checkEqual(result.sameStateCalls.stencilFunc ?? 0, 0, "같은 스텐실이면 견주기를 다시 걸지 않음");
checkEqual(result.sameStateCalls.stencilOp ?? 0, 0, "같은 스텐실이면 연산을 다시 걸지 않음");
checkEqual(result.sameStateCalls.stencilMask ?? 0, 0, "같은 스텐실이면 마스크를 다시 걸지 않음");
// 2. 비교. (기준값 5 를 판의 값 4, 5, 6 과)
const compareExpectedTable = { never: "000", less: "001", equal: "010", lessEqual: "011", greater: "100", notEqual: "101", greaterEqual: "110", always: "111" };
for (const [name, expected] of Object.entries(compareExpectedTable)) {
	checkEqual(result.compareTable[name], expected, "비교 " + name);
}
checkEqual(result.readMask, "010", "읽기 마스크 0x0F");
// 3. 연산. (판의 값 0, 5, 255 에 기준값 9)
const operationExpectedTable = { keep: "0,5,255", zero: "0,0,0", replace: "9,9,9", increment: "1,6,255", decrement: "0,4,254", invert: "255,250,0", incrementWrap: "1,6,0", decrementWrap: "255,4,254" };
for (const [name, expected] of Object.entries(operationExpectedTable)) {
	checkEqual(result.operationTable[name][0], expected, "통과 연산 " + name);
	checkEqual(result.operationTable[name][1], expected, "떨어짐 연산 " + name);
	checkEqual(result.operationTable[name][2], expected, "깊이 떨어짐 연산 " + name);
}
checkEqual(result.writeMask, 0xAF, "쓰기 마스크 0x0F 는 아래 네 비트만 바꿈");
// 4. 눈썹. (눈썹 자리, 머리카락, 얼굴, 눈썹 옆 머리카락)
const hairColor = [102, 51, 0];
const faceColor = [255, 204, 153];
result.brow.off.forEach((color, index) => checkColor(color, [hairColor, hairColor, faceColor, hairColor][index], "스텐실 없는 눈썹 " + index));
result.brow.on.forEach((color, index) => checkColor(color, [[0, 0, 255], hairColor, faceColor, hairColor][index], "머리카락 위의 눈썹 " + index));
// 5. 눈. (머리카락에 가린 눈은 반반, 머리카락 밖의 눈은 그대로)
const eyeExpected = [[51, 25.5, 127.5], [0, 0, 255], hairColor, faceColor];
result.eye.forEach((color, index) => checkColor(color, eyeExpected[index], "비치는 눈 " + index));
// 6. 차례.
checkColor(result.order.added, [0, 255, 0], "차례 값이 같으면 담은 차례");
checkColor(result.order.firstLater, [255, 0, 0], "큰 값이 나중에");
checkColor(result.order.secondLater, [0, 255, 0], "작은 값이 먼저");
checkColor(result.order.material, [255, 0, 0], "재질의 값도 걸림");
checkColor(result.order.optionFirst, [0, 255, 0], "꼴의 값이 재질 값보다 먼저");
checkColor(result.order.transparent, [127.5, 63.75, 0], "비치는 것도 큰 값이 나중에");
checkColor(result.order.transparentSwapped, [63.75, 127.5, 0], "비치는 것도 작은 값이 먼저");
// 7. 깊이 쓰기.
checkColor(result.depthWrite.on, [255, 0, 0], "깊이를 쓴 앞 판이 남음");
checkColor(result.depthWrite.off, [0, 255, 0], "깊이를 쓰지 않은 앞 판은 덮임");
checkColor(result.depthWrite.transparentOn, [127.5, 0, 0], "깊이를 쓴 비치는 판이 뒤 판을 가림");
// 8. 네 판.
for (const [name, found] of Object.entries(result.targetTable)) {
	found.pixels.forEach((color, index) => checkColor(color, eyeExpected[index], name + " 비치는 눈 " + index));
	if (name.includes("/4/")) {
		check(found.samples >= 2, name + " 멀티샘플 (" + found.samples + ")");
	}
	if (found.status !== undefined) {
		checkEqual(found.status, "true/24", name + " 스텐실과 깊이 비트");
	}
	if (found.after !== undefined) {
		checkColor(found.after[0], [0, 255, 0], name + " 후처리 뒤 그리기가 장면의 스텐실 안에 그림");
		checkColor(found.after[1], faceColor, name + " 후처리 뒤 그리기가 장면의 스텐실 밖은 그리지 않음");
	}
}
checkEqual(result.missing.status, "false/16", "스텐실을 켜지 않은 판의 처음 값");
checkColor(result.missing.pixels[0], eyeExpected[0], "스텐실이 없는 판은 스텐실 없이 그림");
checkEqual(consoleWarningList.filter((text) => text.includes("스텐실이 없는 판")).length, 1, "스텐실이 없는 판은 한 번만 알림");
// 9. 깊이 먼저.
checkEqual(result.prepass.off.value + "/" + result.prepass.on.value + "/" + result.prepass.always.value, "2/1/2", "깊이 먼저 그릴 때 스텐실은 바뀌지 않음");
checkColor(result.prepass.off.color, [191.25, 191.25, 191.25], "깊이 먼저 없이 두 겹");
checkColor(result.prepass.on.color, [127.5, 127.5, 127.5], "깊이 먼저면 한 겹");
checkColor(result.prepass.always.color, [191.25, 191.25, 191.25], "깊이 비교가 lessEqual 이 아니면 깊이를 먼저 그리지 않음");
// 10. 자동 인스턴싱.
checkEqual(result.batch.same, "1:7,7,7", "같은 스텐실은 묶음");
checkEqual(result.batch.reference, "3:1,2,3", "기준값이 다르면 묶지 않음");
checkEqual(result.batch.depthCompare, "3:0,0,0", "깊이 비교가 다르면 묶지 않음");
// 11. 재질.
checkEqual(result.material.toon, "33,34,0", "툰 재질");
checkEqual(result.material.lit, "33,34,0", "Lit 재질");
checkEqual(result.material.unlit, "33,34,0", "Unlit 재질");
checkEqual(result.material.toonOption, "44,44,0", "꼴의 스텐실이 툰 재질보다 먼저");
checkEqual(result.material.litOption, "44,44,0", "꼴의 스텐실이 Lit 재질보다 먼저");
checkEqual(result.material.litOff, "0,0,0", "꼴의 처음 값 스텐실이 재질의 것을 끔");
checkColor(result.testOff.plain, [255, 255, 255], "깊이 시험을 끈 재질은 가려져도 그림");
checkColor(result.testOff.compare, [255, 0, 0], "꼴의 깊이 비교가 재질의 깊이 시험 끔보다 먼저");
// 12. 바깥선과 LOD 교차 페이드.
for (const [name, found] of Object.entries(result.coverage)) {
	checkEqual(found.mismatchCount, 0, name + " 그린 화소와 스텐실이 바뀐 화소가 같음");
}
check(result.coverage.outline.drawnCount > result.coverage.body.drawnCount + 1000, "껍데기 바깥선에도 스텐실이 걸림 (" + result.coverage.body.drawnCount + ", " + result.coverage.outline.drawnCount + ")");
checkNear(result.coverage.lodFade.drawnCount, 12800, 200, "LOD 교차 페이드 0.5 는 반");
// 13. 화면 공간 바깥선.
checkEqual(result.line.hidden, 0, "가려진 자리만 그리는 것은 선이 없음");
check(result.line.shown > 1000, "보이는 것은 선이 있음 (" + result.line.shown + ")");
// 14. 그림자.
checkEqual(result.shadow.difference, 0, "스텐실을 준 드리우개의 그림자가 그대로");
check(result.shadow.dark[0] < result.shadow.lit[0] - 20, "그림자가 있음 (" + result.shadow.dark + " / " + result.shadow.lit + ")");
// 15. 상태.
checkEqual(result.restored, "false,255,true,true", "프레임을 닫은 뒤 스텐실 시험, 쓰기 마스크, 깊이 비교, 깊이 쓰기");
// 16. 2D.
for (const [name, found] of [["캔버스", result.canvas2D], ["엔진 화면 판", result.engine2D]]) {
	checkEqual(found.error, 0, name + " GL 오류 없음");
	checkEqual(found.clipDifference, 0, name + " 3D 스텐실 뒤의 2D 자르기가 그대로");
	checkColor(found.clipPixels[0], [255, 255, 255], name + " 자르기 안의 2D");
	checkColor(found.clipPixels[1], [32, 64, 96], name + " 자르기 밖의 바탕");
	checkColor(found.clipPixels[2], [255, 0, 0], name + " 2D 가 덮지 않은 3D");
	checkColor(found.second[0], [0, 255, 0], name + " 두 번째 3D 는 앞 3D 의 스텐실을 보지 않음");
	checkColor(found.second[1], [0, 255, 0], name + " 두 번째 3D 의 나머지");
	checkEqual(found.clippedDifference, 0, name + " 2D 스텐실 자르기 안의 3D 는 자르기만 받음");
	const innerExpected = [[255, 0, 0], [0, 255, 0], [32, 64, 96], [255, 255, 255], [32, 64, 96]];
	found.clippedTarget.forEach((color, index) => checkColor(color, innerExpected[index], name + " 자르기 안의 렌더 타겟 " + index));
	found.clippedView.forEach((color, index) => checkColor(color, innerExpected[index], name + " 자르기 안의 3D 뷰 " + index));
	checkColor(found.clippedPlainView[0], [0, 255, 0], name + " 켜지 않은 3D 뷰는 스텐실 없이 그림");
	checkColor(found.clippedPlainView[2], [32, 64, 96], name + " 켜지 않은 3D 뷰도 자르기를 받음");
	found.clippedStack.forEach((color, index) => checkColor(color, innerExpected[index], name + " 자르기 안의 후처리 " + index));
}
check(result.engine2D.samples >= 2, "엔진 화면 판이 멀티샘플 (" + result.engine2D.samples + ")");
checkEqual(consoleWarningList.filter((text) => text.includes("2D 스텐실 자르기 안")).length, 2, "2D 스텐실 자르기 안의 그리기는 렌더러마다 한 번만 알림");
finish("stencilstatechrome");
