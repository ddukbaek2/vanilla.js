//==============================================================================
// 카메라 상대 렌더링(ToonRenderer.setCameraRelativeRendering)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/camerarelativechrome.test.mjs)
// - 러스트 판 짝: tests/camerarelative.rs. (옮길 때 같은 장면과 같은 값을 본다)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 같은 장면(모형, 바깥선 껍데기, 화면 공간 바깥선, 인스턴스 묶음, 인스턴스 버퍼, 점광, 해 그림자, 점광 그림자)을
//   원점, 10^6, 10^7 에 두고 그린다. 켜면 셋의 화소가 바이트까지 같아야 하고, 끄고 행렬에 큰 자리를 그대로 두면 원점 장면과 달라진다.
// - 끄고 0.05 씩 옮긴 프레임은 32 비트 걸음(10^6 은 0.0625, 10^7 은 1)에 묶여 같은 그림이 되풀이된다. (떨림을 수로 본다)
// - 원점 장면에서 켠 것과 끈 것이 바이트까지 같은지 적는다. (기본 값을 가르는 근거)
// - 효과와 스킨 모형 장면: 툰 효과(파티클, 빛 점, 불덩이, 충격파, 바닥 자국, 연기 기둥, 빔, 리본), 스킨 모형 렌더러와 사람 피부 렌더러(그림자 깊이, 그림자 받기)를
//   렌더 원점, worldOffset, 파티클 바탕으로 원점, 10^6, 10^7 에 두고 그린다. 셋의 화소가 바이트까지 같아야 한다.
//   스킨 모형은 testdata/skinned_float.glb (러스트 판 tests/assets/glbquantization/skinned_float.glb 와 같은 바이트, 뼈 하나 네 꼭짓점)
// - 광원 행렬의 초점 끊기(ShadowMap.setFocusStep)에서 가까운 거리가 줄어드는 값의 행렬 원소를 러스트 판과 같은 수로 본다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
let checkCount = 0;
// 초점 끊기 광원 행렬의 기댓값. (초점 (1.3, 0.2, -2.7), 빛 (-0.4, -1, -0.3), 덮는 반 8, 가까운 0.5, 먼 40.5, 칸 2, 러스트 판 tests/camerarelative.rs 와 같은 수)
// - 눈의 거리는 넓히기 전의 (0.5 + 40.5) / 2 = 20.5, 가까운 거리는 0.5 - 2 가 0.05 로 막힌다.
const FOCUS_STEP_EXPECTED_ELEMENTS = [0.06000000238418579, -0.07155417650938034, -0.016856107860803604, 0, 0, 0.04472136124968529, -0.04214026778936386, 0, -0.08000000566244125, -0.053665634244680405, -0.012642080895602703, 0, -0.279296875, 0.03515625, -0.0280854981392622, 1];
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>camerarelative</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
await new System.Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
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
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, ToonDrawQueue, ToonScreenOutline, MeshBuilder, createBoxGeometry, createOctahedronGeometry, ShadowMap, ShadowAtlas, ShadowUpdateMode, Matrix4, Vector3, Camera3D, SkinnedModel, SkinnedModelRenderer, HumanSkinRenderer, ToonVfx, ToonVfxLook, ToonVfxShape, ToonVfxDecalMode } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const createMesh = (renderer, geometry, color, hasOutline) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, Matrix4.createIdentity(), color, { hasOutline: hasOutline });
			return renderer.createMesh(builder.readArrays());
		};
		const pixels = new Uint8Array(160 * 120 * 4);
		// 장면 하나 그리기. (mode: "relative" 켜고 worldOffset, "plain" 끄고 행렬에 큰 자리, "offset" 끄고 worldOffset)
		// - 렌더러와 그리기 줄, 그림자 판은 장면마다 새로 지어 앞의 장면이 남긴 캐시가 섞이지 않게 한다.
		// - isGeneric 이면 눈, 보는 곳, 해, 상자 돌림을 2 진 소수가 아닌 값으로 둔다. (원점 둘레에서 켠 것과 끈 것을 견주는 데만)
		const renderScene = (baseDistance, mode, boxShift = 0, isGeneric = false) => {
			const renderer = new ToonRenderer(gl);
			renderer.setCameraRelativeRendering(mode === "relative");
			const isPlain = mode === "plain";
			const worldOffset = isPlain ? undefined : [baseDistance, 0, baseDistance];
			const local = isPlain ? baseDistance : 0;
			const translate = (x, y, z) => Matrix4.createTranslation(local + x, y, local + z);
			const groundMesh = createMesh(renderer, createBoxGeometry(12, 0.2, 12), "#a0a8b0", false);
			const boxMesh = createMesh(renderer, createBoxGeometry(1, 1, 1), "#e0a070", true);
			const rockMesh = createMesh(renderer, createOctahedronGeometry(0.25), "#90b0e0", true);
			const camera = new Camera3D();
			camera.setPerspective(0.9, 0.1, 60);
			camera.setAspectRatio(160 / 120);
			const eyeShift = isGeneric ? [-0.129, -0.087, -0.163] : [0, 0, 0];
			const targetShift = isGeneric ? [0.013, 0.017, -0.029] : [0, 0, 0];
			camera.lookAt(Vector3.create(baseDistance + 0.5 + eyeShift[0], 3 + eyeShift[1], baseDistance + 6 + eyeShift[2]), Vector3.create(baseDistance + targetShift[0], 0.5 + targetShift[1], baseDistance + targetShift[2]));
			renderer.setLight([0, -1, 0], [1, 0.95, 0.9], [0.35, 0.4, 0.5], [0.2, 0.18, 0.15]);
			renderer.setPointLights([{ position: [baseDistance + 1.5, 2, baseDistance + 1], color: [1, 0.8, 0.6], intensity: 3, range: 6, castsShadow: true }]);
			const shadowMap = new ShadowMap(gl, 1024);
			shadowMap.setUpdateMode(ShadowUpdateMode.everyFrame);
			shadowMap.updateLightMatrix(Vector3.create(baseDistance, 0, baseDistance), isGeneric ? Vector3.create(-0.4, -1, -0.3) : Vector3.create(0, -1, 0), 8, 0.5, 40.5);
			const shadowAtlas = new ShadowAtlas(gl, 1024, 256);
			shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
			const screenOutline = new ToonScreenOutline(gl);
			const queue = new ToonDrawQueue();
			queue.setScreenOutline(screenOutline);
			const options = (extra) => Object.assign(worldOffset !== undefined ? { worldOffset: worldOffset } : {}, extra);
			queue.addMesh(groundMesh, translate(0, -0.1, 0), options({}));
			const boxMatrix = translate(-0.75 + boxShift, 0.5, 0);
			if (isGeneric) {
				boxMatrix.multiply(Matrix4.createRotationY(0.37));
			}
			queue.addMesh(boxMesh, boxMatrix, options({}));
			queue.addMesh(boxMesh, translate(1, 0.5, -1.25), options({}));
			queue.addMeshInstanced(rockMesh, [0, 1, 2].map((index) => ({ modelMatrix: translate(-1.5 + index * 0.75, 0.25, 1.5), tintColor: [1, 1, 1, 1] })), options({}));
			const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }]);
			const data = new Float32Array(20 * 3);
			for (let index = 0; index < 3; ++index) {
				data.set(translate(1.5, 0.25, 0.25 + index * 0.75).getElements(), index * 20);
				data.set([0.8, 1, 0.8, 1], index * 20 + 16);
			}
			const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data);
			queue.addMeshInstanceBuffer(rockMesh, instanceBuffer, 3, options({}));
			queue.drawShadows(renderer, shadowMap);
			queue.drawLocalShadows(renderer, shadowAtlas);
			renderer.setShadow(shadowMap, 0.7);
			renderer.setLocalShadows(shadowAtlas, 1);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, 160, 120);
			gl.clearColor(0.1, 0.1, 0.12, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.draw(renderer, camera);
			gl.readPixels(0, 0, 160, 120, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			const error = gl.getError();
			screenOutline.destroy();
			shadowMap.destroy();
			shadowAtlas.destroy();
			renderer.destroy();
			return { pixels: pixels.slice(), error: error };
		};
		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				count += first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] ? 1 : 0;
			}
			return count;
		};
		const countLit = (values) => {
			let count = 0;
			for (let index = 0; index < values.length; index += 4) {
				count += values[index] + values[index + 1] + values[index + 2] > 90 ? 1 : 0;
			}
			return count;
		};
		// 효과와 스킨 모형 장면 하나 그리기. (mode: "relative" 렌더 원점과 worldOffset 과 파티클 바탕, "plain" 원점 없이 행렬과 자리에 큰 값, "offset" 원점 없이 worldOffset)
		// - 효과는 장면마다 새로 짓는다. (씨앗 난수와 파티클 칸이 처음부터 같게)
		const modelBytes = await (await fetch("/tests/graphics3d/testdata/skinned_float.glb")).arrayBuffer();
		const skinnedModelRenderer = new SkinnedModelRenderer(gl);
		const humanSkinRenderer = new HumanSkinRenderer(gl);
		const skinnedModel = await SkinnedModel.loadFromBytes(gl, modelBytes.slice(0), skinnedModelRenderer);
		const humanModel = await SkinnedModel.loadFromBytes(gl, modelBytes.slice(0), humanSkinRenderer);
		skinnedModel.update(0);
		humanModel.update(0);
		const renderEffectScene = (baseDistance, mode) => {
			const isRelative = mode === "relative";
			const isPlain = mode === "plain";
			const worldOffset = isPlain ? null : [baseDistance, 0, baseDistance];
			const local = isPlain ? baseDistance : 0;
			const camera = new Camera3D();
			camera.setPerspective(0.9, 0.1, 60);
			camera.setAspectRatio(160 / 120);
			camera.lookAt(Vector3.create(baseDistance + 0.5, 3, baseDistance + 6), Vector3.create(baseDistance, 0.5, baseDistance));
			const eyePosition = camera.getEyePosition();
			const eyeOrigin = [eyePosition.x, eyePosition.y, eyePosition.z];
			const viewProjectionElements = (isRelative ? camera.getRelativeViewProjectionMatrix() : camera.getViewProjectionMatrix()).getElements();
			const skinnedMatrixElements = Matrix4.createTranslation(local - 1, 0.5, local).getElements();
			const humanMatrixElements = Matrix4.createTranslation(local + 1, 0.5, local - 0.5).getElements();
			const shadowMap = new ShadowMap(gl, 1024);
			shadowMap.updateLightMatrix(Vector3.create(baseDistance, 0, baseDistance), Vector3.create(0, -1, 0), 8, 0.5, 40.5);
			const focusPosition = shadowMap.getFocusPosition();
			gl.enable(gl.DEPTH_TEST);
			gl.depthMask(true);
			gl.disable(gl.CULL_FACE);
			gl.disable(gl.BLEND);
			shadowMap.beginRender();
			skinnedModelRenderer.setRenderOrigin(isRelative ? focusPosition : null);
			const depthElements = (isRelative ? shadowMap.getRelativeLightViewProjectionMatrix(focusPosition) : shadowMap.getLightViewProjectionMatrix()).getElements();
			skinnedModelRenderer.drawDepth(skinnedModel, depthElements, skinnedMatrixElements, worldOffset);
			humanSkinRenderer.setRenderOrigin(isRelative ? focusPosition : null);
			humanSkinRenderer.drawDepth(humanModel, depthElements, humanMatrixElements, worldOffset);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, 160, 120);
			gl.clearColor(0.1, 0.1, 0.12, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			const receiveElements = (isRelative ? shadowMap.getRelativeLightViewProjectionMatrix(eyeOrigin) : shadowMap.getLightViewProjectionMatrix()).getElements();
			for (const renderer of [skinnedModelRenderer, humanSkinRenderer]) {
				renderer.setRenderOrigin(isRelative ? eyeOrigin : null);
				renderer.setShadowMap(shadowMap.getDepthTexture(), receiveElements, 1 / 1024);
				renderer.setShadowStrength(1);
			}
			skinnedModelRenderer.draw(skinnedModel, viewProjectionElements, skinnedMatrixElements, eyeOrigin[0], eyeOrigin[1], eyeOrigin[2], worldOffset);
			humanSkinRenderer.draw(humanModel, viewProjectionElements, humanMatrixElements, eyeOrigin[0], eyeOrigin[1], eyeOrigin[2], worldOffset);
			gl.enable(gl.BLEND);
			gl.depthMask(false);
			humanSkinRenderer.drawBlended(humanModel, viewProjectionElements, humanMatrixElements, eyeOrigin[0], eyeOrigin[1], eyeOrigin[2], worldOffset);
			gl.depthMask(true);
			gl.disable(gl.BLEND);
			const vfx = new ToonVfx(gl);
			if (isRelative) {
				vfx.setParticleOrigin([baseDistance, 0, baseDistance]);
			}
			const base = baseDistance;
			vfx.emitParticles({ count: 24, position: [base + 0.5, 1, base - 0.5], shape: ToonVfxShape.sphere, radius: 0.25, speed: [1, 2], gravity: 2, size: [0.08, 0.16], life: [1.5, 2], look: ToonVfxLook.soft, color: [1, 0.8, 0.4], ramp: 0, isGrounded: true });
			vfx.emitParticles({ count: 12, position: [base - 0.5, 0.5, base + 1], speed: [2, 3], size: [0.05, 0.08], life: [1.5, 2], look: ToonVfxLook.streak, stretch: 0.05, color: [1, 1, 1], ramp: 0 });
			vfx.addFireball({ position: [base - 1.5, 1, base - 1], radius: 0.5, life: 2, ramp: 0 });
			vfx.addShockwave({ x: base + 1.5, z: base + 0.5, startRadius: 0.25, endRadius: 2, width: 0.5, life: 2, ramp: 0 });
			vfx.addDecal({ x: base - 0.5, z: base + 0.5, radius: 0.75, life: 5, mode: ToonVfxDecalMode.scorch, ramp: 0 });
			vfx.addPlume({ x: base + 2, z: base - 1.5, height: 2, life: 3, ramp: 0 });
			vfx.update(0.25);
			vfx.queueBeam({ start: [base - 2, 0.5, base], end: [base + 2, 1.5, base - 1], radius: 0.125, alpha: 1, ramp: 0, wobble: 0.125, flowSpeed: 4, grainRepeat: 0.5, seed: 2 });
			vfx.queueRibbon({ points: [[base - 1, 2, base + 1], [base, 2.5, base + 0.5], [base + 1, 2, base + 1]], width: 0.25, color: [0.6, 0.8, 1], ramp: 0, alpha: 1, grainRepeat: 2, flow: 0 });
			vfx.queueGlint({ position: [base + 0.25, 1.5, base + 1], size: 0.5, look: ToonVfxLook.star, color: [1, 1, 1], ramp: 0, alpha: 1 });
			if (isRelative) {
				vfx.draw(camera.getRelativeViewMatrix(), camera.getProjectionMatrix(), eyeOrigin);
			}
			else {
				vfx.draw(camera.getViewMatrix(), camera.getProjectionMatrix());
			}
			gl.readPixels(0, 0, 160, 120, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			const error = gl.getError();
			skinnedModelRenderer.setShadowMap(null, null, 1 / 1024);
			humanSkinRenderer.setShadowMap(null, null, 1 / 1024);
			vfx.destroy();
			shadowMap.destroy();
			return { pixels: pixels.slice(), error: error };
		};
		const effectPlainOrigin = renderEffectScene(0, "plain");
		const effectOffsetOrigin = renderEffectScene(0, "offset");
		const effectRelativeOrigin = renderEffectScene(0, "relative");
		const effectRelativeMillion = renderEffectScene(1000000, "relative");
		const effectRelativeTenMillion = renderEffectScene(10000000, "relative");
		const effectPlainTenMillion = renderEffectScene(10000000, "plain");
		// 초점 끊기에서 가까운 거리가 줄어드는 값의 광원 행렬. (러스트 판과 같은 수를 본다)
		const focusStepShadowMap = new ShadowMap(gl, 1024);
		focusStepShadowMap.setFocusStep(2);
		focusStepShadowMap.updateLightMatrix(Vector3.create(1.3, 0.2, -2.7), Vector3.create(-0.4, -1, -0.3), 8, 0.5, 40.5);
		const focusStepElements = Array.from(focusStepShadowMap.getLightViewProjectionMatrix().getElements());
		const focusStepFocus = Array.from(focusStepShadowMap.getFocusPosition());
		focusStepShadowMap.destroy();
		const plainOrigin = renderScene(0, "plain");
		const offsetOrigin = renderScene(0, "offset");
		const relativeOrigin = renderScene(0, "relative");
		const relativeMillion = renderScene(1000000, "relative");
		const relativeTenMillion = renderScene(10000000, "relative");
		const plainMillion = renderScene(1000000, "plain");
		const plainTenMillion = renderScene(10000000, "plain");
		const genericPlain = renderScene(0, "plain", 0, true);
		const genericRelative = renderScene(0, "relative", 0, true);
		// 0.05 씩 옮긴 여덟 프레임의 서로 다른 그림 수. (켜면 여덟, 끄면 32 비트 걸음에 묶인다)
		const countDistinctSteps = (baseDistance, mode) => {
			const keyList = [];
			for (let step = 0; step < 8; ++step) {
				const frame = renderScene(baseDistance, mode, step * 0.05).pixels;
				let hash = 0;
				for (let index = 0; index < frame.length; ++index) {
					hash = (hash * 31 + frame[index]) >>> 0;
				}
				keyList.push(hash);
			}
			return new Set(keyList).size;
		};
		return {
			effectErrors: [effectPlainOrigin.error, effectOffsetOrigin.error, effectRelativeOrigin.error, effectRelativeMillion.error, effectRelativeTenMillion.error, effectPlainTenMillion.error],
			effectLitCount: countLit(effectRelativeOrigin.pixels),
			effectOffsetVsPlain: countDifferent(effectOffsetOrigin.pixels, effectPlainOrigin.pixels),
			effectRelativeVsPlainAtOrigin: countDifferent(effectRelativeOrigin.pixels, effectPlainOrigin.pixels),
			effectRelativeMillionVsOrigin: countDifferent(effectRelativeMillion.pixels, effectRelativeOrigin.pixels),
			effectRelativeTenMillionVsOrigin: countDifferent(effectRelativeTenMillion.pixels, effectRelativeOrigin.pixels),
			effectPlainTenMillionVsOrigin: countDifferent(effectPlainTenMillion.pixels, effectPlainOrigin.pixels),
			focusStepElements: focusStepElements,
			focusStepFocus: focusStepFocus,
			errors: [plainOrigin.error, offsetOrigin.error, relativeOrigin.error, relativeMillion.error, relativeTenMillion.error, plainMillion.error, plainTenMillion.error],
			litCount: countLit(relativeOrigin.pixels),
			offsetVsPlain: countDifferent(offsetOrigin.pixels, plainOrigin.pixels),
			relativeVsPlainAtOrigin: countDifferent(relativeOrigin.pixels, plainOrigin.pixels),
			genericRelativeVsPlain: countDifferent(genericRelative.pixels, genericPlain.pixels),
			relativeMillionVsOrigin: countDifferent(relativeMillion.pixels, relativeOrigin.pixels),
			relativeTenMillionVsOrigin: countDifferent(relativeTenMillion.pixels, relativeOrigin.pixels),
			plainMillionVsOrigin: countDifferent(plainMillion.pixels, plainOrigin.pixels),
			plainTenMillionVsOrigin: countDifferent(plainTenMillion.pixels, plainOrigin.pixels),
			relativeSteps: countDistinctSteps(1000000, "relative"),
			plainMillionSteps: countDistinctSteps(1000000, "plain"),
			plainTenMillionSteps: countDistinctSteps(10000000, "plain"),
			originSteps: countDistinctSteps(0, "plain"),
			clipControl: gl.getExtension("EXT_clip_control") !== null,
			floatDepth: gl.getParameter(gl.DEPTH_BITS),
		};
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

System.console.log(JSON.stringify(result));
check(result.errors.every((error) => error === 0), "GL 오류 없음");
check(result.litCount > 3000, "장면이 그려짐 (" + result.litCount + ")");
check(result.offsetVsPlain === 0, "끄고 worldOffset [0, 0, 0] 은 행렬만 준 것과 같음 (" + result.offsetVsPlain + ")");
check(result.relativeMillionVsOrigin === 0, "켜면 10^6 이 원점과 바이트까지 같음 (" + result.relativeMillionVsOrigin + ")");
check(result.relativeTenMillionVsOrigin === 0, "켜면 10^7 이 원점과 바이트까지 같음 (" + result.relativeTenMillionVsOrigin + ")");
check(result.plainMillionVsOrigin > 50, "끄면 10^6 이 원점과 다름 (" + result.plainMillionVsOrigin + ")");
check(result.plainTenMillionVsOrigin > 500, "끄면 10^7 이 원점과 크게 다름 (" + result.plainTenMillionVsOrigin + ")");
check(result.originSteps === 8 && result.relativeSteps === 8, "원점과 켠 10^6 은 0.05 걸음마다 그림이 바뀜 (" + result.originSteps + ", " + result.relativeSteps + ")");
check(result.plainMillionSteps < 8, "끈 10^6 은 32 비트 걸음에 묶임 (" + result.plainMillionSteps + ")");
check(result.plainTenMillionSteps <= 2, "끈 10^7 은 거의 움직이지 않음 (" + result.plainTenMillionSteps + ")");
check(result.genericRelativeVsPlain < 40, "원점 둘레에서 켠 것과 끈 것은 행렬 셈 차례로 갈리는 몇 화소만 다름 (" + result.genericRelativeVsPlain + ")");
check(result.effectErrors.every((error) => error === 0), "효과와 스킨 모형 장면 GL 오류 없음");
check(result.effectLitCount > 500, "효과와 스킨 모형 장면이 그려짐 (" + result.effectLitCount + ")");
check(result.effectOffsetVsPlain === 0, "효과와 스킨 모형: 원점 없이 worldOffset [0, 0, 0] 은 행렬만 준 것과 같음 (" + result.effectOffsetVsPlain + ")");
check(result.effectRelativeMillionVsOrigin === 0, "효과와 스킨 모형: 켜면 10^6 이 원점과 바이트까지 같음 (" + result.effectRelativeMillionVsOrigin + ")");
check(result.effectRelativeTenMillionVsOrigin === 0, "효과와 스킨 모형: 켜면 10^7 이 원점과 바이트까지 같음 (" + result.effectRelativeTenMillionVsOrigin + ")");
check(result.effectPlainTenMillionVsOrigin > 200, "효과와 스킨 모형: 끄면 10^7 이 원점과 크게 다름 (" + result.effectPlainTenMillionVsOrigin + ")");
check(result.focusStepFocus[0] === 2 && result.focusStepFocus[1] === 0 && result.focusStepFocus[2] === -2, "초점 끊기: 초점이 2 칸으로 끊김 (" + result.focusStepFocus + ")");
check(FOCUS_STEP_EXPECTED_ELEMENTS.every((value, index) => Math.abs(result.focusStepElements[index] - value) <= 0.000001 * Math.max(1, Math.abs(value))), "초점 끊기: 광원 행렬이 러스트 판과 같은 수 (" + result.focusStepElements + ")");
System.console.log("효과와 스킨 모형 원점 장면 켠 것과 끈 것의 다른 화소 수: " + result.effectRelativeVsPlainAtOrigin);
System.console.log("원점 장면 켠 것과 끈 것의 다른 화소 수: " + result.relativeVsPlainAtOrigin + " (2 진 소수 장면), " + result.genericRelativeVsPlain + " (아닌 장면), EXT_clip_control: " + result.clipControl);
System.console.log("camerarelativechrome 통과 (" + checkCount + " 건 확인)");
