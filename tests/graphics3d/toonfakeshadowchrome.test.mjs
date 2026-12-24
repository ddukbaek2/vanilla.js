//==============================================================================
// 툰 가짜 그림자의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonfakeshadowchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 빛을 받지 않는 얼굴 판(2 x 2, 스텐실 51)과 앞에 뜬 머리카락 판(3 x 1, 스텐실 0)을 회색 바탕의 320 x 240 화면에 그린다. (직교, 월드 1 이 80 화소, 자리는 화면 가운데가 원점)
// - 가짜 그림자는 얼굴 스텐실 안에만 나오고(머리카락과 바탕에는 없음), 해가 나아가는 쪽으로 밀린 자리에 있고, 색은 바탕색 x 그림자 색의 손셈과 맞다. (감마와 선형 색 공간, 실수 판은 선형으로)
// - 겹친 모형과 여러 번 그린 그림자가 겹쳐도 한 번만 어두워진다. 민 자리가 얼굴 뒤로 묻혀도 나온다.
// - 모프, 뼈대, 디졸브, 알파 시험, LOD 교차 페이드, 인스턴스, 카메라 상대 렌더링이 그림자에도 걸린다.
// - 그리기 줄에서 담은 차례와 상관없이 불투명한 것 뒤에 그리고, 그림자 판과 선의 판에 들지 않는다. 미리 지으면 처음 그리는 프레임에 linkProgram 이 0 번이다.
// - 후처리 판(멀티샘플)에서도 된다. GL 오류가 없다.
// - 화소는 채널마다 1 까지 봐주고, 화소 수는 가장자리 한 줄까지 봐준다. 같은 GL 안에서 두 길을 견주는 것은 딱 같게 본다. 러스트 판 tests/toonfakeshadow.rs 와 같은 장면이다.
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
		response.end("<!doctype html><title>toonfakeshadow</title><body></body>");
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
		if ((message.type() === "error" || message.type() === "warn") && !message.text().includes("favicon") && !message.text().includes("404") && !message.text().includes("GPU stall")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ColorSpace, RenderTarget, PostProcessStack, ToonRenderer, ToonDissolveMode, ToonDrawQueue, ToonScreenOutline, ToonSunDirectionSpace, LitMaterial, CullMode, MeshBuilder, ShadowMap, StencilState, StencilOperation, CompareFunction, Matrix4, Vector3 } = await import("/import.js");
		const width = 320;
		const height = 240;
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20);
		const identity = Matrix4.createIdentity();
		const stencil = (options) => new StencilState(options);
		// 판 하나의 모형. (+z 를 보는 가운데 원점 1 x 1 판, 빛을 받지 않는 흰색, 색은 틴트로, 뼈대는 본 0 하나)
		const addPlate = (builder, bottom, depth, isSkinned = false) => {
			const joints = isSkinned ? new Uint8Array(16) : null;
			const weights = isSkinned ? new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) : null;
			const uvBottom = bottom + 0.5;
			builder.addTriangles(new Float32Array([-0.5, bottom, depth, 0.5, bottom, depth, 0.5, 0.5, depth, -0.5, 0.5, depth]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, true, joints, weights, [0, uvBottom, 1, uvBottom, 1, 1, 0, 1]);
		};
		const createScene = (colorSpace) => {
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true, stencil: true });
			const renderer = new ToonRenderer(gl, { colorSpace: colorSpace });
			renderer.setAsyncProgramBuild(false);
			renderer.setSunDirection([0, -0.6, -0.8]);
			const createMesh = (fill) => {
				const builder = new MeshBuilder();
				fill(builder);
				return renderer.createMesh(builder.readArrays());
			};
			return { gl: gl, renderer: renderer, createMesh: createMesh, plate: createMesh((builder) => addPlate(builder, -0.5, 0)) };
		};
		const scene = createScene(ColorSpace.gamma);
		const linearScene = createScene(ColorSpace.linear);
		const { gl, renderer, plate, createMesh } = scene;
		const place = (x, y, z, plateWidth, plateHeight) => {
			const matrix = Matrix4.createTranslation(x, y, z);
			matrix.multiply(Matrix4.createScale(plateWidth, plateHeight, 1));
			return matrix;
		};
		const faceMatrix = place(0, 0, 0, 2, 2);
		const hairMatrix = place(0, 0.5, 0.5, 3, 1);
		const faceOptions = { hasOutline: false, tintColor: [1, 0.8, 0.6, 1], stencilState: stencil({ reference: 51, passOperation: StencilOperation.replace }) };
		const hairOptions = { hasOutline: false, tintColor: [0.4, 0.2, 0, 1], stencilState: stencil({ reference: 0, passOperation: StencilOperation.replace }) };
		const insideFace = stencil({ reference: 51, compare: CompareFunction.equal });
		const shadowOptions = (options = {}) => Object.assign({ isFakeShadow: true, fakeShadowOffset: 0.5, stencilState: insideFace }, options);
		const clear = (target) => {
			target.viewport(0, 0, width, height);
			target.clearColor(128 / 255, 128 / 255, 128 / 255, 1);
			target.clear(target.COLOR_BUFFER_BIT | target.DEPTH_BUFFER_BIT | target.STENCIL_BUFFER_BIT);
		};
		const readFrame = (target) => {
			const pixels = new Uint8Array(width * height * 4);
			target.readPixels(0, 0, width, height, target.RGBA, target.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 얼굴과 머리카락을 그리고 그림자를 그린다. (바로 부른 차례대로)
		const drawScene = (drawShadow, targetScene = scene) => {
			targetScene.gl.bindFramebuffer(targetScene.gl.FRAMEBUFFER, null);
			clear(targetScene.gl);
			targetScene.renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			targetScene.renderer.drawMesh(targetScene.plate, faceMatrix, faceOptions);
			targetScene.renderer.drawMesh(targetScene.plate, hairMatrix, hairOptions);
			drawShadow(targetScene.renderer, targetScene.plate);
			targetScene.renderer.endFrame();
			return readFrame(targetScene.gl);
		};
		const readAt = (pixels, x, y) => {
			const offset = ((Math.round(120 + y * 80)) * width + Math.round(160 + x * 80)) * 4;
			return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
		};
		const plain = drawScene(() => {});
		// 그림자 없는 화면과 다른 화소의 수와 자리.
		const measure = (pixels, basePixels = plain) => {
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
		const drawShadowOf = (options, mesh = plate, matrix = hairMatrix) => drawScene((targetRenderer) => targetRenderer.drawMeshFakeShadow(mesh, matrix, shadowOptions(options)));
		const output = {};

		// 1. 자리와 색. (밀기 0.5 x (0, -0.6, -0.8), 머리카락 아래 0 에서 -0.3 까지, 얼굴 너비 안)
		const single = drawShadowOf({});
		output.area = measure(single);
		output.color = readAt(single, 0, -0.15);
		output.customColor = readAt(drawShadowOf({ fakeShadowColor: [0.5, 1, 0.25] }), 0, -0.15);
		output.defaultOffset = measure(drawShadowOf({ fakeShadowOffset: undefined }));
		// drawMesh 에 isFakeShadow 를 준 것과 같다. isFakeShadow 가 false 면 몸을 그린다.
		output.drawMeshDifference = measure(drawScene((targetRenderer) => targetRenderer.drawMesh(plate, hairMatrix, shadowOptions())), single).count;
		// 얼굴 속으로 0.3 묻히는 밀기. (깊이 비교 기본 always, lessEqual 을 주면 묻힌 것은 나오지 않는다)
		output.buried = measure(drawShadowOf({ fakeShadowOffset: 1 }));
		output.buriedDepthTested = measure(drawShadowOf({ fakeShadowOffset: 1, depthCompare: CompareFunction.lessEqual })).count;

		// 2. 방향. (해를 덮은 것, 더할 방향)
		const side = place(0.5, 0, 0.5, 1, 1);
		const drawSide = (options) => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			const drawParts = (drawShadow) => {
				clear(gl);
				renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
				renderer.drawMesh(plate, faceMatrix, faceOptions);
				renderer.drawMesh(plate, side, hairOptions);
				drawShadow();
				renderer.endFrame();
				return readFrame(gl);
			};
			const basePixels = drawParts(() => {});
			return measure(drawParts(() => renderer.drawMeshFakeShadow(plate, side, shadowOptions(options))), basePixels);
		};
		output.override = drawSide({ sunDirectionOverride: [-3, 0, -4], sunDirectionSpace: ToonSunDirectionSpace.world });
		output.added = drawSide({ fakeShadowDirection: [-0.6, 0.6, 0] });

		// 3. 겹침. (두 겹 모형, 두 번 그림, 연산을 준 것, 막지 않는 견주기는 두 번 어두워짐)
		const layerMesh = createMesh((builder) => {
			addPlate(builder, -0.5, 0);
			addPlate(builder, -0.5, 0.2);
		});
		output.layerDifference = measure(drawShadowOf({}, layerMesh), single).count;
		output.twiceDifference = measure(drawScene((targetRenderer) => {
			targetRenderer.drawMeshFakeShadow(plate, hairMatrix, shadowOptions());
			targetRenderer.drawMeshFakeShadow(plate, hairMatrix, shadowOptions({ fakeShadowOffset: 0.4 }));
		}), single).count;
		output.zeroDifference = measure(drawShadowOf({ stencilState: stencil({ reference: 51, compare: CompareFunction.equal, passOperation: StencilOperation.zero }) }, layerMesh), single).count;
		output.unguarded = readAt(drawShadowOf({ stencilState: stencil({ reference: 0, compare: CompareFunction.notEqual }) }, layerMesh), 0, -0.15);

		// 4. 색 공간과 실수 판. (실수 판은 선형 색, 바이트로 읽는다)
		output.linearColor = readAt(drawScene((targetRenderer, targetPlate) => targetRenderer.drawMeshFakeShadow(targetPlate, hairMatrix, shadowOptions()), linearScene), 0, -0.15);
		const readHdr = (targetScene) => {
			const target = new RenderTarget(targetScene.gl, width, height, true, { useFloatColor: true, useStencil: true });
			target.bind();
			clear(targetScene.gl);
			targetScene.renderer.setHdrOutput(true);
			targetScene.renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			targetScene.renderer.drawMesh(targetScene.plate, faceMatrix, faceOptions);
			targetScene.renderer.drawMeshFakeShadow(targetScene.plate, hairMatrix, shadowOptions());
			targetScene.renderer.endFrame();
			targetScene.renderer.setHdrOutput(false);
			targetScene.gl.bindFramebuffer(targetScene.gl.FRAMEBUFFER, null);
			const bytes = target.readPixels().pixels;
			target.destroy();
			// 위 줄부터인지 아래 줄부터인지와 상관없이 그림자가 덮은 화면 가운데를 읽는다. (0.7 ~ -0.3 을 덮는다)
			const offset = (120 * width + 160) * 4;
			return [bytes[offset], bytes[offset + 1], bytes[offset + 2]];
		};
		output.hdr = { gamma: readHdr(scene), linear: readHdr(linearScene) };

		// 5. 모양을 바꾸는 것. (옮긴 판, 반쪽 판의 그림자와 같다)
		const lifted = place(0, 0.25, 0.5, 3, 1);
		const liftedPixels = drawShadowOf({}, plate, lifted);
		output.lifted = measure(liftedPixels);
		const morphMesh = createMesh((builder) => {
			addPlate(builder, -0.5, 0);
			builder.addMorphTargets(0, [{ name: "lower", positionDeltas: new Float32Array([0, -0.25, 0, 0, -0.25, 0, 0, -0.25, 0, 0, -0.25, 0]), normalDeltas: null }], identity);
		});
		output.morphDifference = measure(drawShadowOf({ morphWeights: [1] }, morphMesh), liftedPixels).count;
		const skinMesh = createMesh((builder) => addPlate(builder, -0.5, 0, true));
		const jointMatrices = new Float32Array(Matrix4.createTranslation(0, -0.25, 0).getElements());
		output.skinDifference = measure(drawShadowOf({ jointMatrices: jointMatrices }, skinMesh), liftedPixels).count;
		// 왼쪽 반을 버린 그림자.
		const cutTexture = renderer.createTexture({ width: 4, height: 1, data: new Uint8Array([255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 255, 255, 255, 255, 255]) }, { isMipmapped: false, isRepeated: false, isFiltered: false });
		output.alphaTest = measure(drawShadowOf({ alphaCutoff: 0.5, baseColorTexture: cutTexture }));
		// 디졸브 0.8 은 아래 0.8 을 녹인다. (위쪽 0.2 만 남아 머리카락 뒤라 보이지 않는다, 0.15 면 아래 0.15 가 녹아 그림자가 짧다)
		const dissolve = (amount) => ({ dissolveMode: ToonDissolveMode.uv, dissolveAmount: amount, dissolveEdgeWidth: 0, dissolveFeather: 0 });
		output.dissolve = [0, 0.15, 0.8].map((amount) => measure(drawShadowOf(dissolve(amount))));
		output.lodFade = measure(drawShadowOf({ lodFade: 0.5 }));
		output.instanced = measure(drawScene((targetRenderer) => targetRenderer.drawMeshInstanced(plate, [{ modelMatrix: place(-0.75, 0.5, 0.5, 0.5, 1) }, { modelMatrix: place(0.75, 0.5, 0.5, 0.5, 1) }], shadowOptions())));
		// 머티리얼 정점 조각.
		const swayMaterial = renderer.createMaterial({ name: "sway", vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.y -= 0.25; }" });
		output.chunkDifference = measure(drawShadowOf({ material: swayMaterial }), liftedPixels).count;
		// LitMaterial 의 알파 시험. (재질의 바탕색 텍스처로 왼쪽 반을 버린다) 디졸브 0.15 와 같이 켜면 아래 0.15 도 녹는다.
		const cutMaterial = new LitMaterial({ name: "cutLit", baseColorTexture: cutTexture });
		cutMaterial.setAlphaCutoff(0.5);
		output.litAlphaTest = measure(drawShadowOf({ material: cutMaterial }));
		output.litAlphaDissolve = measure(drawShadowOf(Object.assign({ material: cutMaterial }, dissolve(0.15))));
		// 셰이더를 든 재질. (정점 조각과 cullMode 와 알파 시험은 재질의 것이고 디졸브는 그리기 꼴의 것이다, 꼴의 툰 텍스처는 걸리지 않는다)
		const litMaterial = new LitMaterial({ name: "swayLit", vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.y -= 0.25; }" });
		const litOptions = { material: litMaterial, alphaCutoff: 0.5, baseColorTexture: cutTexture };
		output.litDifference = measure(drawShadowOf(litOptions), liftedPixels).count;
		output.litDissolveDifference = measure(drawShadowOf(Object.assign({ material: new LitMaterial({ name: "plainLit" }) }, dissolve(0.15))), drawShadowOf(dissolve(0.15))).count;
		litMaterial.setCullMode(CullMode.front);
		output.litFrontCount = measure(drawShadowOf(litOptions)).count;
		output.litFrontMirroredDifference = measure(drawShadowOf(Object.assign({ isMirrored: true }, litOptions)), liftedPixels).count;
		// 카메라 상대 렌더링. (먼 월드로 옮긴 같은 장면)
		const drawFar = (isRelative, origin) => {
			const farView = Matrix4.createLookAt(Vector3.create(origin, 0, 10), Vector3.create(origin, 0, 0), Vector3.create(0, 1, 0));
			renderer.setCameraRelativeRendering(isRelative);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			clear(gl);
			renderer.beginFrameWithMatrices(farView, projectionMatrix);
			renderer.drawMesh(plate, faceMatrix, Object.assign({ worldOffset: [origin, 0, 0] }, faceOptions));
			renderer.drawMesh(plate, hairMatrix, Object.assign({ worldOffset: [origin, 0, 0] }, hairOptions));
			renderer.drawMeshFakeShadow(plate, hairMatrix, shadowOptions({ worldOffset: [origin, 0, 0] }));
			renderer.endFrame();
			renderer.setCameraRelativeRendering(false);
			return readFrame(gl);
		};
		output.relativeDifference = measure(drawFar(true, 1000000), single).count;

		// 6. 그리기 줄. (먼저 담아도 불투명한 것 뒤에, 선의 판과 그림자 판에 들지 않음)
		const drawQueue = (isShadowAdded, screenOutline = null) => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			clear(gl);
			const queue = new ToonDrawQueue();
			queue.setScreenOutline(screenOutline);
			if (isShadowAdded) {
				queue.addMesh(plate, hairMatrix, shadowOptions());
			}
			queue.addMesh(plate, hairMatrix, Object.assign({ renderQueue: 2010, lineId: 2 }, hairOptions));
			queue.addMesh(plate, faceMatrix, Object.assign({ lineId: 1 }, faceOptions));
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			return readFrame(gl);
		};
		output.queueDifference = measure(drawQueue(true), single).count;
		const screenOutline = new ToonScreenOutline(gl);
		screenOutline.setColor([0, 1, 0]);
		const outlined = drawQueue(false, screenOutline);
		// 선이 있는 화면에서도 달라지는 것은 그림자 자리뿐이다. (선 색 초록은 곱해도 남은 채널이 0 이라 선 화소 가운데 초록만 준다)
		output.outlineArea = measure(drawQueue(true, screenOutline), outlined);
		screenOutline.destroy();
		const shadowMap = new ShadowMap(gl, 128);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, -0.6, -0.8), 3, 0.1, 20);
		let shadowDrawCount = 0;
		const originalDrawElements = gl.drawElements;
		gl.drawElements = function (...argumentList) {
			shadowDrawCount += 1;
			return originalDrawElements.apply(gl, argumentList);
		};
		const casterQueue = new ToonDrawQueue();
		casterQueue.addMesh(plate, hairMatrix, shadowOptions());
		casterQueue.drawShadows(renderer, shadowMap);
		gl.drawElements = originalDrawElements;
		output.shadowDrawCount = shadowDrawCount;

		// 7. 후처리 판. (멀티샘플 4, LDR)
		const postProcess = new PostProcessStack(gl, width, height, { sampleCount: 4, useFloatColor: false, useStencil: true, colorSpace: ColorSpace.gamma });
		postProcess.setBloom(false, 0, 1, 2);
		postProcess.begin([128 / 255, 128 / 255, 128 / 255]);
		const postQueue = new ToonDrawQueue();
		postQueue.addMesh(plate, faceMatrix, faceOptions);
		postQueue.addMesh(plate, hairMatrix, Object.assign({ renderQueue: 2010 }, hairOptions));
		postQueue.addMesh(plate, hairMatrix, shadowOptions());
		postQueue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		postProcess.end(null, [0, 0, width, height]);
		const postPixels = readFrame(gl);
		output.post = [readAt(postPixels, 0, -0.15), readAt(postPixels, 0, 0.5), readAt(postPixels, 0, -0.6), readAt(postPixels, 1.25, -0.15)];
		output.error = gl.getError() + "/" + linearScene.gl.getError();

		// 8. 미리 짓기. (컨텍스트를 새로 지어 처음 그리는 프레임의 linkProgram 을 센다)
		const countLinks = async (isPrewarmed) => {
			const warmScene = createScene(ColorSpace.gamma);
			let linkCount = 0;
			const originalLinkProgram = warmScene.gl.linkProgram;
			warmScene.gl.linkProgram = function (program) {
				linkCount += 1;
				return originalLinkProgram.call(warmScene.gl, program);
			};
			const queue = new ToonDrawQueue();
			queue.addMesh(warmScene.plate, faceMatrix, faceOptions);
			queue.addMesh(warmScene.plate, hairMatrix, shadowOptions(dissolve(0)));
			if (isPrewarmed) {
				await warmScene.renderer.prewarmDrawQueue(queue, { lodFade: true }).wait();
			}
			linkCount = 0;
			queue.drawWithMatrices(warmScene.renderer, viewMatrix, projectionMatrix);
			for (const options of [dissolve(0.5), { lodFade: 0.5 }]) {
				queue.clear();
				queue.addMesh(warmScene.plate, hairMatrix, shadowOptions(options));
				queue.drawWithMatrices(warmScene.renderer, viewMatrix, projectionMatrix);
			}
			const drawLinkCount = linkCount;
			warmScene.renderer.destroy();
			return drawLinkCount + "/" + warmScene.gl.getError();
		};
		output.links = { cold: await countLinks(false), warm: await countLinks(true) };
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
// 자리 견주기. (가장자리는 한 화소, 화소 수는 둘레만큼 봐준다)
//==============================================================================
function checkArea(found, left, right, bottom, top, message) {
	checkNear([found.left, found.right, found.bottom, found.top], [left, right - 1, bottom, top - 1], 1, message + " 자리");
	checkNear(found.count, (right - left) * (top - bottom), (right - left) + (top - bottom), message + " 화소 수");
}

checkEqual(consoleErrorList.join("\n"), "", "콘솔 오류와 경고 없음");
checkEqual(result.error, "0/0", "GL 오류 없음");
// 1. 자리와 색. (얼굴은 x 80 ~ 240, y 40 ~ 200, 머리카락은 y 120 ~ 200)
checkArea(result.area, 80, 240, 96, 120, "얼굴 스텐실 안의 그림자");
checkColor(result.color, [255 * 0.8, 204 * 0.7, 153 * 0.75], "기본 그림자 색을 곱함");
checkColor(result.customColor, [255 * 0.5, 204, 153 * 0.25], "준 그림자 색을 곱함");
checkArea(result.defaultOffset, 80, 240, 119, 120, "기본 밀기 0.02");
checkEqual(result.drawMeshDifference, 0, "drawMesh 의 isFakeShadow 와 drawMeshFakeShadow 가 같음");
checkArea(result.buried, 80, 240, 72, 120, "얼굴 뒤로 묻힌 그림자도 나옴");
checkEqual(result.buriedDepthTested, 0, "깊이 비교 lessEqual 을 주면 묻힌 그림자는 나오지 않음");
// 2. 방향.
checkArea(result.override, 136, 160, 80, 160, "해 방향을 덮으면 왼쪽으로 밀림");
// 해 (0, -0.6, -0.8) 에 (-0.6, 0.6, 0) 을 더하면 (-0.6, 0, -0.8) 이다.
checkArea(result.added, 136, 160, 80, 160, "방향을 더하면 왼쪽으로 밀림");
// 3. 겹침.
checkEqual(result.layerDifference, 0, "두 겹 모형도 한 번만 어두워짐");
checkEqual(result.twiceDifference, 0, "두 번 그린 그림자도 한 번만 어두워짐");
checkEqual(result.zeroDifference, 0, "통과 연산을 zero 로 줘도 한 번만 어두워짐");
checkColor(result.unguarded, [255 * 0.8 * 0.8, 204 * 0.7 * 0.7, 153 * 0.75 * 0.75], "막지 않는 견주기는 두 번 어두워짐");
// 4. 색 공간.
checkColor(result.linearColor, [255 * 0.8, 204 * 0.7, 153 * 0.75], "선형 색 공간의 화면 색 길은 감마와 같은 곱");
const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));
checkColor(result.hdr.gamma, [Math.pow(0.8, 2.2) * 255, Math.pow(0.8 * 0.7, 2.2) * 255, Math.pow(0.6 * 0.75, 2.2) * 255], "감마 색 공간의 실수 판은 2.2 로 편 색을 곱함");
checkColor(result.hdr.linear, [toLinear(0.8) * 255, toLinear(0.8) * toLinear(0.7) * 255, toLinear(0.6) * toLinear(0.75) * 255], "선형 색 공간의 실수 판은 표준 곡선으로 편 색을 곱함");
// 5. 모양을 바꾸는 것.
checkArea(result.lifted, 80, 240, 76, 120, "0.25 내린 모형의 그림자");
checkEqual(result.morphDifference + "/" + result.skinDifference + "/" + result.chunkDifference, "0/0/0", "모프, 뼈대, 정점 조각으로 옮긴 모형의 그림자가 행렬로 옮긴 것과 같음");
checkArea(result.alphaTest, 160, 240, 96, 120, "알파 시험으로 왼쪽 반을 버린 그림자");
checkArea(result.litAlphaTest, 160, 240, 96, 120, "LitMaterial 의 알파 시험으로 왼쪽 반을 버린 그림자");
checkArea(result.litAlphaDissolve, 160, 240, 108, 120, "LitMaterial 의 알파 시험과 디졸브를 함께 켠 그림자");
checkArea(result.dissolve[0], 80, 240, 96, 120, "디졸브 0");
checkArea(result.dissolve[1], 80, 240, 108, 120, "디졸브 0.15 는 아래 0.15 가 녹음");
checkEqual(result.dissolve[2].count, 0, "디졸브 0.8 은 보이는 자리가 다 녹음");
checkNear(result.lodFade.count, 1920, 100, "LOD 교차 페이드 0.5 는 반");
checkNear(result.instanced.count, 1920, 200, "인스턴스 둘의 그림자");
checkNear([result.instanced.left, result.instanced.right], [80, 239], 1, "인스턴스 둘의 양 끝");
checkEqual(result.litDifference + "/" + result.litFrontCount + "/" + result.litFrontMirroredDifference, "0/0/0", "셰이더를 든 재질은 정점 조각과 면 버리기가 걸리고 꼴의 툰 텍스처는 알파 시험에 걸리지 않음");
checkEqual(result.litDissolveDifference, 0, "셰이더를 든 재질의 디졸브는 툰과 같은 자리가 녹음");
checkNear(result.relativeDifference, 0, 200, "카메라 상대 렌더링으로 먼 월드에 옮긴 장면이 같음");
// 6. 그리기 줄.
checkEqual(result.queueDifference, 0, "먼저 담아도 불투명한 것 뒤에 그려 같은 화면");
check(result.outlineArea.bottom >= 95 && result.outlineArea.top <= 122 && result.outlineArea.count > 3000, "화면 공간 바깥선이 달라지지 않음 (" + JSON.stringify(result.outlineArea) + ")");
checkEqual(result.shadowDrawCount, 0, "그림자 판에 그리지 않음");
// 7. 후처리 판.
[[255 * 0.8, 204 * 0.7, 153 * 0.75], [102, 51, 0], [255, 204, 153], [128, 128, 128]].forEach((expected, index) => checkColor(result.post[index], expected, "멀티샘플 후처리 판 " + index));
// 8. 미리 짓기.
checkEqual(result.links.warm, "0/0", "미리 지으면 처음 그리는 프레임의 linkProgram 이 0 번");
check(Number(result.links.cold.split("/")[0]) >= 3, "미리 짓지 않으면 그릴 때 지음 (" + result.links.cold + ")");
finish("toonfakeshadowchrome");
