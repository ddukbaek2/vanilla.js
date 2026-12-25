//==============================================================================
// 툰 후처리의 품질 단계 따름과 후처리 값 줄이기 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonpostprocessqualitychrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 엔진 대신 globalThis.vanillaEngine 에 품질 설정 하나를 걸고 ToonPostProcess 를 짓는다.
// - 엔진이 없으면 처음 값(보통 단계와 같음), 있으면 생성 때 표본 수와 hdr, 나머지는 begin 에서 단계 값을 따르는지 본다. (표본 수가 바뀌면 씬 판을 다시 짓는다)
// - 설정 함수(setSampleCount, setFxaa, setAmbientOcclusion, setBloomFloatColor, setBloomResolutionScale, setBloomMaximumIterationCount, setGlare 의 칸)를 부르면 그 항목만 따르지 않고,
//   setQualityFollowing 으로 다시 따르며, setAmbientOcclusionParameters 는 따름을 끄지 않는지 본다. 생성 옵션 sampleCount 와 useFloatColor false 도 따름을 끈다.
// - 블룸 시작 배율(기본 블룸과 다단 블룸 첫 단 크기), 반복 수 상한(다단 블룸 단 수), 멀티샘플 판 버리기, 후처리 앞 그리기(씬 판에 그려 톤매핑을 받음), 텍스처마다 이방성을 본다.
// - 단계마다 상자를 블룸, 글레어, 다단 블룸과 함께 그려 GL 오류가 없는지 본다.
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
		response.end("<!doctype html><title>postquality</title><body style=\"margin:0\"><canvas id=\"canvas\" width=\"320\" height=\"200\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, ToonPostProcess, QualitySettings, QualityLevel, QualityItem, AmbientOcclusionMethod, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const width = 320;
		const height = 200;
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const QualityItemList = [QualityItem.postProcessMsaaSampleCount, QualityItem.fxaa, QualityItem.ambientOcclusion, QualityItem.ambientOcclusionResolutionScale, QualityItem.bloomHighPrecision, QualityItem.bloomResolutionScale, QualityItem.bloomMaximumIterationCount, QualityItem.glareStreakCount, QualityItem.glarePassCount];
		const outcome = { errorList: [] };
		const readError = (label) => {
			const error = gl.getError();
			if (error !== 0) {
				outcome.errorList.push(label + " " + error);
			}
		};
		const readState = (postProcess) => {
			const ambientOcclusion = postProcess.getAmbientOcclusion();
			const glare = postProcess.getGlare();
			return {
				sampleCount: postProcess.getSceneRenderTarget().getSampleCount(),
				isFxaaEnabled: postProcess.isFxaaEnabled(),
				ambientOcclusion: ambientOcclusion.isEnabled,
				ambientOcclusionResolutionScale: ambientOcclusion.resolutionScale,
				bloomFloatColor: postProcess.getBloomFloatColor(),
				bloomResolutionScale: postProcess.getBloomResolutionScale(),
				bloomMaximumIterationCount: postProcess.getBloomMaximumIterationCount(),
				useFloatColor: postProcess.getUseFloatColor(),
				glareStreakCount: glare.streakCount,
				glarePassCount: glare.passCount,
			};
		};
		const maximumSampleCount = gl.getParameter(gl.MAX_SAMPLES);
		outcome.maximumSampleCount = maximumSampleCount;
		outcome.supportedSampleCountList = Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA8, gl.SAMPLES));
		outcome.isFloatColorSupported = ToonPostProcess.isFloatColorSupported(gl);

		// 엔진이 없으면 따르지 않고 처음 값.
		delete globalThis.vanillaEngine;
		const standalone = new ToonPostProcess(gl, width, height);
		outcome.standalone = readState(standalone);
		standalone.begin([0, 0, 0]);
		standalone.end(null, [0, 0, width, height]);
		standalone.destroy();
		readError("standalone");

		// 엔진 자리에 품질 설정을 건다. (낮음에서 짓고 단계를 바꿔 begin 마다 본다)
		const qualitySettings = new QualitySettings(QualityLevel.low, null, gl);
		globalThis.vanillaEngine = { getQualitySettings: () => qualitySettings };
		const renderer = new ToonRenderer(gl);
		renderer.setHdrOutput(true);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#f0c080", { hasOutline: false, glow: 3 });
		const mesh = renderer.createMesh(builder.readArrays());
		const camera = new Camera3D();
		camera.setPerspective(0.8, 0.1, 50);
		camera.setAspectRatio(width / height);
		camera.lookAt(Vector3.create(1.5, 1.2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const postProcess = new ToonPostProcess(gl, width, height, { depthBits: 24 });
		postProcess.setBloom(true, 0.6, 0.9, 1.6);
		postProcess.setGlare({ isEnabled: true, strength: 0.5 });
		const drawFrame = (label) => {
			postProcess.begin([0.02, 0.02, 0.04]);
			renderer.setHdrOutput(postProcess.getUseFloatColor());
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(mesh, Matrix4.createIdentity());
			renderer.endFrame();
			postProcess.end(null, [0, 0, width, height]);
			readError(label);
		};
		outcome.lowConstructed = readState(postProcess);
		drawFrame("low");
		outcome.levelStateList = [];
		for (const level of [QualityLevel.medium, QualityLevel.high, QualityLevel.ultra, QualityLevel.low]) {
			qualitySettings.setLevel(level);
			const sceneRenderTargetBefore = postProcess.getSceneRenderTarget();
			drawFrame(level);
			outcome.levelStateList.push({ level, state: readState(postProcess), isRebuilt: sceneRenderTargetBefore !== postProcess.getSceneRenderTarget() });
		}

		// 같은 바뀜 차례 번호면 다시 걸지 않는다. (게임이 걸어 둔 값이 begin 에서 덮이지 않음)
		qualitySettings.setLevel(QualityLevel.ultra);
		drawFrame("ultra again");
		const followingBefore = QualityItemList.map((item) => postProcess.isQualityFollowing(item));
		postProcess.setSampleCount(2);
		postProcess.setFxaa(false);
		postProcess.setAmbientOcclusion(false);
		postProcess.setBloomFloatColor(false);
		postProcess.setBloomResolutionScale(0.75);
		postProcess.setBloomMaximumIterationCount(1);
		postProcess.setGlare({ isEnabled: true, strength: 0.5, passCount: 1 });
		const followingAfterSet = QualityItemList.map((item) => postProcess.isQualityFollowing(item));
		qualitySettings.setLevel(QualityLevel.high);
		drawFrame("kept");
		outcome.following = { before: followingBefore, afterSet: followingAfterSet, kept: readState(postProcess) };
		for (const item of QualityItemList) {
			postProcess.setQualityFollowing(item, true);
		}
		drawFrame("refollowed");
		outcome.following.refollowed = readState(postProcess);
		postProcess.setQualityFollowing(QualityItem.renderScale, false);
		outcome.following.isRenderScaleFollowed = postProcess.isQualityFollowing(QualityItem.renderScale);

		// 꼴만 정하면 켬과 해상도는 따른다.
		postProcess.setAmbientOcclusionParameters(0.8, 0.3, 0.25);
		qualitySettings.setLevel(QualityLevel.ultra);
		drawFrame("ao parameters");
		const ambientOcclusion = postProcess.getAmbientOcclusion();
		outcome.ambientOcclusionParameters = { isFollowing: postProcess.isQualityFollowing(QualityItem.ambientOcclusion), isEnabled: ambientOcclusion.isEnabled, intensity: ambientOcclusion.intensity, radius: ambientOcclusion.radius, directLightingStrength: ambientOcclusion.directLightingStrength, resolutionScale: ambientOcclusion.resolutionScale };

		// 모서리 어둠의 셈 방식. (품질 항목을 따르고, 설정 함수를 부르면 그 항목만 따르지 않는다, 모르는 방식은 던진다)
		qualitySettings.setValue(QualityItem.ambientOcclusionMethod, AmbientOcclusionMethod.light);
		drawFrame("ao light");
		const methodStateList = [postProcess.getAmbientOcclusionMethod(), postProcess.isQualityFollowing(QualityItem.ambientOcclusionMethod)];
		postProcess.setAmbientOcclusionMethod(AmbientOcclusionMethod.standard);
		methodStateList.push(postProcess.getAmbientOcclusionMethod(), postProcess.isQualityFollowing(QualityItem.ambientOcclusionMethod), postProcess.isQualityFollowing(QualityItem.ambientOcclusion));
		drawFrame("ao standard kept");
		methodStateList.push(postProcess.getAmbientOcclusionMethod());
		postProcess.setQualityFollowing(QualityItem.ambientOcclusionMethod, true);
		drawFrame("ao light refollowed");
		methodStateList.push(postProcess.getAmbientOcclusionMethod());
		try {
			postProcess.setAmbientOcclusionMethod("unknown");
			methodStateList.push("kept");
		}
		catch (error) {
			methodStateList.push("thrown");
		}
		outcome.ambientOcclusionMethod = methodStateList.join(" ");
		qualitySettings.clearValue(QualityItem.ambientOcclusionMethod);

		// 블룸 값 줄이기. (품질 항목으로, 다단 블룸 첫 단 크기와 단 수)
		postProcess.setBloomLevels(6, 1, 0.25);
		qualitySettings.setValue(QualityItem.bloomResolutionScale, 0.25);
		qualitySettings.setValue(QualityItem.bloomMaximumIterationCount, 3);
		drawFrame("bloom quarter");
		outcome.bloom = { resolutionScale: postProcess.getBloomResolutionScale(), levelCount: postProcess.getBloomLevelCount() };
		qualitySettings.setValue(QualityItem.bloomMaximumIterationCount, 0);
		drawFrame("bloom unlimited");
		outcome.bloom.unlimitedLevelCount = postProcess.getBloomLevelCount();
		postProcess.setBloomLevels(0, 1, 0.25);
		drawFrame("bloom single quarter");

		// 멀티샘플 판 버리기. (씬 판을 다시 지어도 걸린다)
		postProcess.setMultisampleDiscardedAfterResolve(true);
		drawFrame("discard");
		postProcess.setSampleCount(maximumSampleCount >= 8 ? 8 : 4);
		drawFrame("discard rebuilt");
		outcome.discard = { isDiscarded: postProcess.isMultisampleDiscardedAfterResolve(), isSceneDiscarded: postProcess.getSceneRenderTarget().isMultisampleDiscardedAfterResolve() };
		postProcess.setMultisampleDiscardedAfterResolve(false);
		postProcess.destroy();

		// 생성 옵션으로 정하면 따르지 않는다.
		const optioned = new ToonPostProcess(gl, width, height, { sampleCount: 2, useFloatColor: false });
		outcome.optioned = { state: readState(optioned), isSampleCountFollowing: optioned.isQualityFollowing(QualityItem.postProcessMsaaSampleCount), isHdrFollowing: optioned.isQualityFollowing(QualityItem.hdr) };
		optioned.destroy();
		readError("optioned");

		// 후처리 앞 그리기. (씬 판에 그려 톤매핑과 블룸을 같이 받는다, 끝나면 비운다)
		qualitySettings.setLevel(QualityLevel.medium);
		const beforePostProcess = new ToonPostProcess(gl, width, height);
		beforePostProcess.setBloom(false, 0, 0.9, 1.6);
		const passOutputList = [];
		const readCenter = () => {
			const pixel = new Uint8Array(4);
			gl.readPixels(width / 2, height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
			return Array.from(pixel);
		};
		beforePostProcess.begin([0, 0, 0]);
		beforePostProcess.end(null, [0, 0, width, height]);
		const emptyPixel = readCenter();
		beforePostProcess.begin([0, 0, 0]);
		beforePostProcess.addBeforePostProcessPass((passContext, output) => {
			passOutputList.push({ isSameContext: passContext === gl, isSceneFramebuffer: output.outputFramebuffer === beforePostProcess.getSceneRenderTarget().getFramebuffer(), viewport: Array.from(output.outputViewport), boundFramebuffer: gl.getParameter(gl.FRAMEBUFFER_BINDING) === output.outputFramebuffer });
			gl.enable(gl.SCISSOR_TEST);
			gl.scissor(width / 2 - 8, height / 2 - 8, 16, 16);
			gl.clearColor(0.5, 0.5, 0.5, 1);
			gl.clear(gl.COLOR_BUFFER_BIT);
			gl.disable(gl.SCISSOR_TEST);
		});
		const passCountBeforeEnd = beforePostProcess.getBeforePostProcessPassCount();
		beforePostProcess.end(null, [0, 0, width, height]);
		const drawnPixel = readCenter();
		outcome.beforePostProcess = { passCountBeforeEnd, passCountAfterEnd: beforePostProcess.getBeforePostProcessPassCount(), passOutputList, emptyPixel, drawnPixel };
		beforePostProcess.destroy();
		readError("before post process");

		// 텍스처마다 이방성. (품질 0 이면 준 값, 1 이면 끔, 강제면 품질 값)
		const anisotropicExtension = gl.getExtension("EXT_texture_filter_anisotropic");
		const readAnisotropy = (texture) => {
			gl.bindTexture(gl.TEXTURE_2D, texture);
			const anisotropy = anisotropicExtension ? gl.getTexParameter(gl.TEXTURE_2D, anisotropicExtension.TEXTURE_MAX_ANISOTROPY_EXT) : -1;
			gl.bindTexture(gl.TEXTURE_2D, null);
			return anisotropy;
		};
		const textureSource = { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) };
		qualitySettings.setValue(QualityItem.textureAnisotropy, 0);
		const perTexture = renderer.createTexture(textureSource, { anisotropy: 8 });
		const plainTexture = renderer.createTexture(textureSource);
		const nearestTexture = renderer.createTexture(textureSource, { anisotropy: 8, isFiltered: false });
		const perTextureAnisotropy = readAnisotropy(perTexture);
		const plainAnisotropy = readAnisotropy(plainTexture);
		const nearestAnisotropy = readAnisotropy(nearestTexture);
		qualitySettings.setValue(QualityItem.textureAnisotropy, 1);
		renderer.beginFrameWithCamera(camera);
		renderer.endFrame();
		const offAnisotropy = readAnisotropy(perTexture);
		qualitySettings.setValue(QualityItem.textureAnisotropy, 0);
		renderer.beginFrameWithCamera(camera);
		renderer.endFrame();
		const restoredAnisotropy = readAnisotropy(perTexture);
		outcome.anisotropy = { hasExtension: anisotropicExtension !== null, maximum: anisotropicExtension ? gl.getParameter(anisotropicExtension.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 0, perTextureAnisotropy, plainAnisotropy, nearestAnisotropy, offAnisotropy, restoredAnisotropy };
		for (const texture of [perTexture, plainTexture, nearestTexture]) {
			renderer.deleteTexture(texture);
		}
		readError("anisotropy");
		delete globalThis.vanillaEngine;
		return outcome;
	});
}
finally {
	await browser.close();
	server.close();
}

// 단계 값. (낮음, 보통, 높음, 최고, src/core/qualitysettings.js 의 표)
// 렌더 타겟은 기기가 받는 표본 수 가운데 요청 이상의 가장 작은 수로 짓고, 없으면 가장 큰 수로 짓는다. (core/graphic/samplecount.js, 소프트웨어 렌더러는 4 만 받아 요청 2 도 4 다)
const expectedSampleCount = (sampleCount) => {
	const enoughList = result.supportedSampleCountList.filter((supportedSampleCount) => supportedSampleCount >= sampleCount);
	return enoughList.length > 0 ? Math.min(...enoughList) : Math.max(0, ...result.supportedSampleCountList);
};
const floatColor = result.isFloatColorSupported;
const levelExpectedTable = {
	low: { sampleCount: 0, isFxaaEnabled: false, ambientOcclusion: false, ambientOcclusionResolutionScale: 0.5, bloomFloatColor: false, bloomResolutionScale: 0.5, bloomMaximumIterationCount: 0, useFloatColor: floatColor, glareStreakCount: 4, glarePassCount: 2 },
	medium: { sampleCount: 0, isFxaaEnabled: false, ambientOcclusion: false, ambientOcclusionResolutionScale: 0.5, bloomFloatColor: false, bloomResolutionScale: 0.5, bloomMaximumIterationCount: 0, useFloatColor: floatColor, glareStreakCount: 4, glarePassCount: 3 },
	high: { sampleCount: expectedSampleCount(4), isFxaaEnabled: false, ambientOcclusion: true, ambientOcclusionResolutionScale: 0.5, bloomFloatColor: floatColor, bloomResolutionScale: 0.5, bloomMaximumIterationCount: 0, useFloatColor: floatColor, glareStreakCount: 4, glarePassCount: 3 },
	ultra: { sampleCount: expectedSampleCount(8), isFxaaEnabled: true, ambientOcclusion: true, ambientOcclusionResolutionScale: 1, bloomFloatColor: floatColor, bloomResolutionScale: 0.5, bloomMaximumIterationCount: 0, useFloatColor: floatColor, glareStreakCount: 6, glarePassCount: 3 },
};
check(result.errorList.length === 0, "GL 오류 없음 " + JSON.stringify(result.errorList));
check(JSON.stringify(result.standalone) === JSON.stringify(levelExpectedTable.medium), "엔진이 없으면 처음 값(보통 단계와 같음) " + JSON.stringify(result.standalone));
check(JSON.stringify(result.lowConstructed) === JSON.stringify(levelExpectedTable.low), "낮음 단계에서 지으면 낮음 값 " + JSON.stringify(result.lowConstructed));
let previousSampleCount = result.lowConstructed.sampleCount;
for (const { level, state, isRebuilt } of result.levelStateList) {
	check(JSON.stringify(state) === JSON.stringify(levelExpectedTable[level]), level + " 단계 값을 begin 에서 따름 " + JSON.stringify(state));
	// 요청한 표본 수가 같으면 다시 짓지 않고(보통), 실제 표본 수가 바뀌면 다시 짓는다. (기기 한도로 같아진 요청 차이는 다시 지어도 된다)
	check(state.sampleCount === previousSampleCount || isRebuilt, level + " 표본 수가 바뀌면 씬 판을 다시 지음");
	check(level !== "medium" || !isRebuilt, "보통은 낮음과 요청한 표본 수가 같아 씬 판을 다시 짓지 않음");
	previousSampleCount = state.sampleCount;
}

// 설정 함수를 부르면 그 항목만 따르지 않고, 다시 따르게 하면 단계 값.
const following = result.following;
check(following.before.every((isFollowing) => isFollowing), "처음은 모두 따름 " + JSON.stringify(following.before));
check(following.afterSet.every((isFollowing, index) => isFollowing === (index === 7)), "설정 함수 뒤 따르지 않음 (글레어 줄 수는 주지 않아 따름) " + JSON.stringify(following.afterSet));
check(following.kept.sampleCount === expectedSampleCount(2) && following.kept.isFxaaEnabled === false && following.kept.ambientOcclusion === false && following.kept.bloomFloatColor === false && following.kept.bloomResolutionScale === 0.75 && following.kept.bloomMaximumIterationCount === 1 && following.kept.glarePassCount === 1 && following.kept.glareStreakCount === 4, "단계가 바뀌어도 게임이 정한 값 " + JSON.stringify(following.kept));
check(JSON.stringify(following.refollowed) === JSON.stringify(levelExpectedTable.high), "다시 따르면 높음 단계 값 " + JSON.stringify(following.refollowed));
check(following.isRenderScaleFollowed === false, "renderScale 은 후처리가 따르지 않음");
check(result.ambientOcclusionMethod === "light true standard false true standard light thrown", "모서리 어둠의 셈 방식이 품질 항목을 따르고 설정 함수는 그 항목의 따름만 끔 (" + result.ambientOcclusionMethod + ")");
const ambientOcclusionParameters = result.ambientOcclusionParameters;
check(ambientOcclusionParameters.isFollowing && ambientOcclusionParameters.isEnabled && ambientOcclusionParameters.resolutionScale === 1 && ambientOcclusionParameters.intensity === 0.8 && ambientOcclusionParameters.radius === 0.3 && ambientOcclusionParameters.directLightingStrength === 0.25, "모서리 어둠 꼴만 정하면 켬과 해상도는 따름 " + JSON.stringify(ambientOcclusionParameters));

// 블룸 값 줄이기와 멀티샘플 판 버리기.
check(result.bloom.resolutionScale === 0.25 && result.bloom.levelCount === 3 && result.bloom.unlimitedLevelCount === 6, "블룸 시작 배율과 반복 수 상한이 품질 항목을 따름 " + JSON.stringify(result.bloom));
check(result.discard.isDiscarded && result.discard.isSceneDiscarded, "멀티샘플 판 버리기가 다시 지은 씬 판에도 걸림 " + JSON.stringify(result.discard));

// 생성 옵션.
const optioned = result.optioned;
check(optioned.state.sampleCount === expectedSampleCount(2) && optioned.state.useFloatColor === false && !optioned.isSampleCountFollowing && !optioned.isHdrFollowing, "생성 옵션 sampleCount 와 useFloatColor false 는 따르지 않음 " + JSON.stringify(optioned));

// 후처리 앞 그리기.
const beforePostProcess = result.beforePostProcess;
check(beforePostProcess.passCountBeforeEnd === 1 && beforePostProcess.passCountAfterEnd === 0, "후처리 앞 그리기는 end 가 비움 " + JSON.stringify(beforePostProcess));
check(beforePostProcess.passOutputList.length === 1 && JSON.stringify(beforePostProcess.passOutputList[0]) === JSON.stringify({ isSameContext: true, isSceneFramebuffer: true, viewport: [0, 0, 320, 200], boundFramebuffer: true }), "후처리 앞 그리기는 씬 판을 묶고 부름 " + JSON.stringify(beforePostProcess.passOutputList));
check(beforePostProcess.emptyPixel[0] < 8 && beforePostProcess.drawnPixel[0] > 40 && beforePostProcess.drawnPixel[0] !== 128, "후처리 앞에 그린 회색이 톤매핑을 받아 화면에 나옴 " + JSON.stringify(beforePostProcess));

// 텍스처마다 이방성.
const anisotropy = result.anisotropy;
if (anisotropy.hasExtension) {
	check(anisotropy.perTextureAnisotropy === Math.min(8, anisotropy.maximum) && anisotropy.plainAnisotropy === 1 && anisotropy.nearestAnisotropy === 1, "품질 0 이면 텍스처마다 준 이방성 " + JSON.stringify(anisotropy));
	check(anisotropy.offAnisotropy === 1 && anisotropy.restoredAnisotropy === Math.min(8, anisotropy.maximum), "품질 1 이면 끄고 0 으로 돌리면 준 값 " + JSON.stringify(anisotropy));
}
console.log("툰 후처리 품질 따름 크롬 시험 통과 (" + checkCount + " 검사)");
