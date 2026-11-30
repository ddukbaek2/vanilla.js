//==============================================================================
// 툰 후처리 렌즈 글레어(별빛 줄)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonglarechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서: setGlare 가 빠진 칸을 기본값으로, 한도 밖의 줄 수, 패스 수, 감쇠, 세기를 다듬고 getGlare 가 새 객체를 낸다.
// - HDR 툰 장면을 ToonPostProcess 로 그린다.
//   setGlare 를 부르지 않은 것, 끈 것, 켰다 끈 것, 세기 0, 블룸을 끄거나 블룸 세기 0 에 켠 것, 다단 블룸에 끈 것은 화소가 바이트까지 같다.
//   켜면 화면이 바뀐다. (기본 블룸, 다단 블룸)
// - 별 장면: 어두운 실수 판에 4 x 4 화소의 밝은 점(선형 8) 하나를 두고 켠 화면에서 끈 화면을 뺀 차이를 방향마다 반지름 16 ~ 100 화소에서 더해 잰다.
//   줄 수 4, 6, 8 은 그 방향만, rotation π/4 는 대각만, 줄 수 3 은 0, 120, 240 도(화면 오른쪽 0, 시계 반대쪽 +)만 밝다.
//   줄을 따라 멀어질수록 어두워지고, 감쇠 0.8 은 0.95 보다, 패스 1 은 패스 3 보다 줄이 짧다. (반지름 40 밖의 몫)
// - 해상도 배율 0.5, MSAA 4, FXAA, 후처리 뒤 그리기, 다단 블룸, 실수 블룸 판, LDR 길과 같이 써도 GL 오류가 없다.
//   글레어를 켠 후처리를 지운(destroy) 뒤 다음 프레임도 GL 오류가 없고 지우기 전 끈 화면과 바이트까지 같다.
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
const repositoryPath = process.env.TOON_GLARE_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
// 별 장면 크기와 밝은 점. (점은 4 x 4 화소로 1/4 해상도 텍셀 하나에 꼭 맞고, 가운데가 STAR_CENTER)
const STAR_SIZE = 256;
const STAR_POINT = 128;
const STAR_CENTER = 130;
// 방향마다 차이를 더하는 반지름. (블룸 번짐이 큰 가운데는 뺀다)
const RAY_INNER_RADIUS = 16;
const RAY_OUTER_RADIUS = 100;
// 줄 방향과 줄 사이 방향의 밝기 비 하한. (맥미니 M2 Pro 크롬에서 잰 가장 작은 비는 보고에 찍는다)
const RAY_CONTRAST = 8;
let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

//==============================================================================
// 크롬에서 그리기.
//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>glare</title><body><canvas id=\"canvas\" width=\"160\" height=\"100\"></canvas><canvas id=\"starCanvas\" width=\"" + STAR_SIZE + "\" height=\"" + STAR_SIZE + "\"></canvas></body>");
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
let captures = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	captures = await page.evaluate(async (starSize, starPoint) => {
		const { ToonRenderer, ToonPostProcess, MeshBuilder, createBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const result = { scene: {}, star: {}, state: {}, errors: {} };

		// 설정 다듬기.
		{
			const postProcess = new ToonPostProcess(document.createElement("canvas").getContext("webgl2"), 8, 8);
			const defaultGlare = postProcess.getGlare();
			postProcess.setGlare({ isEnabled: true, streakCount: 12, passCount: 2.4, attenuation: 1.5, strength: -1, rotation: 0.25 });
			const clampedGlare = postProcess.getGlare();
			postProcess.setGlare({ isEnabled: true, streakCount: 1, passCount: 9, attenuation: -2, strength: Number.NaN });
			const lowGlare = postProcess.getGlare();
			postProcess.setGlare({ streakCount: 6 });
			const partialGlare = postProcess.getGlare();
			postProcess.setGlare(null);
			const nullGlare = postProcess.getGlare();
			const firstCopy = postProcess.getGlare();
			firstCopy.streakCount = 7;
			result.state.glare = { defaultGlare: defaultGlare, clampedGlare: clampedGlare, lowGlare: lowGlare, partialGlare: partialGlare, nullGlare: nullGlare, isCopy: postProcess.getGlare().streakCount === 4 };
			postProcess.destroy();
		}

		// 툰 장면. (바이트 견줌과 GL 오류)
		const width = 160;
		const height = 100;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#e0a050", { hasOutline: false });
		builder.addPart(createSphereGeometry(0.2, 24, 16), Matrix4.createTranslation(0.7, 0.5, 0.3), "#fff4d0", { hasOutline: false, glow: 6 });
		builder.addPart(createSphereGeometry(0.3, 24, 16), Matrix4.createTranslation(-0.7, 0.2, 0.4), "#ff3060", { hasOutline: false });
		const mesh = renderer.createMesh(builder.readArrays());
		const camera = new Camera3D();
		camera.setPerspective(0.8, 0.1, 50);
		camera.setAspectRatio(width / height);
		camera.lookAt(Vector3.create(1.6, 1.1, 2.6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const readFrame = (postProcess) => {
			renderer.setHdrOutput(postProcess.getUseFloatColor());
			postProcess.begin(postProcess.getUseFloatColor() ? [0.05, 0.06, 0.09] : [0.25, 0.27, 0.33]);
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(mesh, Matrix4.createRotationY(0.37));
			renderer.endFrame();
			postProcess.end(null, [0, 0, width, height]);
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return Array.from(pixels);
		};
		const createPostProcess = (options) => {
			const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height, options);
			postProcess.setExposure(1.4);
			return postProcess;
		};
		const plainPostProcess = createPostProcess(null);
		result.scene.plain = readFrame(plainPostProcess);
		const postProcess = createPostProcess(null);
		postProcess.setGlare({ isEnabled: false, streakCount: 8, strength: 2 });
		result.scene.offExplicit = readFrame(postProcess);
		postProcess.setGlare({ isEnabled: true });
		result.scene.on = readFrame(postProcess);
		postProcess.setGlare(null);
		result.scene.offAgain = readFrame(postProcess);
		postProcess.setGlare({ isEnabled: true, strength: 0 });
		result.scene.strengthZero = readFrame(postProcess);
		// 블룸을 끄거나 블룸 세기 0 이면 글레어도 그리지 않는다.
		const bloomOffPostProcess = createPostProcess(null);
		bloomOffPostProcess.setBloom(false, 0.6, 0.9, 1.6);
		result.scene.bloomOffPlain = readFrame(bloomOffPostProcess);
		bloomOffPostProcess.setGlare({ isEnabled: true, strength: 2 });
		result.scene.bloomOffGlare = readFrame(bloomOffPostProcess);
		bloomOffPostProcess.setBloom(true, 0, 0.9, 1.6);
		bloomOffPostProcess.setGlare(null);
		result.scene.bloomZeroPlain = readFrame(bloomOffPostProcess);
		bloomOffPostProcess.setGlare({ isEnabled: true, strength: 2 });
		result.scene.bloomZeroGlare = readFrame(bloomOffPostProcess);
		// 다단 블룸.
		const multiLevelPostProcess = createPostProcess(null);
		multiLevelPostProcess.setBloomLevels(5, 1, 0.25);
		result.scene.multiLevelPlain = readFrame(multiLevelPostProcess);
		multiLevelPostProcess.setGlare({ isEnabled: false, streakCount: 6 });
		result.scene.multiLevelOff = readFrame(multiLevelPostProcess);
		multiLevelPostProcess.setGlare({ isEnabled: true, streakCount: 6 });
		result.scene.multiLevelOn = readFrame(multiLevelPostProcess);
		result.errors.scene = webGL2RenderingContext.getError();

		// 같이 쓰는 기능. (켠 화면이 끈 화면과 다른지, GL 오류)
		const comboList = [
			["resolutionScale", null, (target) => target.setResolutionScale(0.5)],
			["msaa", { sampleCount: 4 }, null],
			["fxaa", null, (target) => target.setFxaa(true, 0.3)],
			["afterPostProcess", { depthBits: 24, useDepthTexture: true }, null],
			["bloomFloatColor", null, (target) => target.setBloomFloatColor(true)],
			["multiLevelAll", { sampleCount: 4 }, (target) => {
				target.setBloomLevels(4, 1, 0.25);
				target.setResolutionScale(0.5);
				target.setFxaa(true, 0);
			}],
			["ldr", { useFloatColor: false }, (target) => target.setBloom(true, 0.6, 0.6, 0.95)],
		];
		result.combo = {};
		for (const [name, options, configure] of comboList) {
			const comboPostProcess = createPostProcess(options);
			if (configure !== null) {
				configure(comboPostProcess);
			}
			const drawAfterPostProcess = () => {
				if (name === "afterPostProcess") {
					comboPostProcess.addAfterPostProcessPass((gl) => {
						gl.enable(gl.SCISSOR_TEST);
						gl.scissor(4, 4, 12, 8);
						gl.clearColor(0.2, 0.9, 0.3, 1);
						gl.clear(gl.COLOR_BUFFER_BIT);
						gl.disable(gl.SCISSOR_TEST);
					});
				}
			};
			drawAfterPostProcess();
			const offPixels = readFrame(comboPostProcess);
			comboPostProcess.setGlare({ isEnabled: true, streakCount: 4, strength: 1 });
			drawAfterPostProcess();
			const onPixels = readFrame(comboPostProcess);
			comboPostProcess.setGlare(null);
			drawAfterPostProcess();
			const offAgainPixels = readFrame(comboPostProcess);
			let changedCount = 0;
			let offAgainDifferent = 0;
			for (let index = 0; index < offPixels.length; ++index) {
				changedCount += offPixels[index] !== onPixels[index] ? 1 : 0;
				offAgainDifferent += offPixels[index] !== offAgainPixels[index] ? 1 : 0;
			}
			result.combo[name] = { changedCount: changedCount, offAgainDifferent: offAgainDifferent, error: webGL2RenderingContext.getError() };
			comboPostProcess.destroy();
		}

		// 지운 뒤 다음 프레임. (글레어 프로그램이 쓰는 중이어도 풀려야 한다)
		const destroyedPostProcess = createPostProcess(null);
		destroyedPostProcess.setGlare({ isEnabled: true, streakCount: 8, passCount: 4 });
		readFrame(destroyedPostProcess);
		destroyedPostProcess.destroy();
		result.errors.afterDestroyCall = webGL2RenderingContext.getError();
		result.scene.afterDestroy = readFrame(plainPostProcess);
		result.errors.afterDestroyFrame = webGL2RenderingContext.getError();
		plainPostProcess.destroy();
		postProcess.destroy();
		bloomOffPostProcess.destroy();
		multiLevelPostProcess.destroy();
		result.errors.sceneEnd = webGL2RenderingContext.getError();

		// 별 장면. (어두운 실수 판에 밝은 점 하나, 켠 화면 - 끈 화면)
		const starCanvas = document.getElementById("starCanvas");
		const starContext = starCanvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const starPostProcess = new ToonPostProcess(starContext, starSize, starSize);
		const pointColor = new Float32Array([8, 8, 8, 1]);
		const readStar = () => {
			starPostProcess.begin([0.02, 0.02, 0.02]);
			starContext.enable(starContext.SCISSOR_TEST);
			starContext.scissor(starPoint, starPoint, 4, 4);
			starContext.clearBufferfv(starContext.COLOR, 0, pointColor);
			starContext.disable(starContext.SCISSOR_TEST);
			starPostProcess.end(null, [0, 0, starSize, starSize]);
			const pixels = new Uint8Array(starSize * starSize * 4);
			starContext.readPixels(0, 0, starSize, starSize, starContext.RGBA, starContext.UNSIGNED_BYTE, pixels);
			return Array.from(pixels);
		};
		result.star.isFloatColor = starPostProcess.getUseFloatColor();
		result.star.off = readStar();
		const starSettingList = [
			["count4", { isEnabled: true, streakCount: 4, strength: 1 }],
			["count6", { isEnabled: true, streakCount: 6, strength: 1 }],
			["count8", { isEnabled: true, streakCount: 8, strength: 1 }],
			["count3", { isEnabled: true, streakCount: 3, strength: 1 }],
			["count4Rotated", { isEnabled: true, streakCount: 4, strength: 1, rotation: Math.PI / 4 }],
			["attenuation08", { isEnabled: true, streakCount: 4, strength: 1, attenuation: 0.8 }],
			["pass1", { isEnabled: true, streakCount: 4, strength: 1, passCount: 1 }],
			["defaults", { isEnabled: true }],
		];
		for (const [name, settings] of starSettingList) {
			starPostProcess.setGlare(settings);
			result.star[name] = readStar();
		}
		starPostProcess.setGlare(null);
		result.star.offAgain = readStar();
		starPostProcess.destroy();
		result.errors.star = starContext.getError();
		return result;
	}, STAR_SIZE, STAR_POINT);
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

//==============================================================================
// 설정과 바이트 견줌.
//==============================================================================
const glareState = captures.state.glare;
const sameSettings = (glare, expected) => System.Object.keys(expected).every((key) => glare[key] === expected[key]);
check(sameSettings(glareState.defaultGlare, { isEnabled: false, streakCount: 4, passCount: 3, attenuation: 0.95, strength: 0.5, rotation: 0 }), "기본값 " + JSON.stringify(glareState.defaultGlare));
check(sameSettings(glareState.clampedGlare, { isEnabled: true, streakCount: 8, passCount: 2, attenuation: 1, strength: 0, rotation: 0.25 }), "위로 넘친 값 다듬기 " + JSON.stringify(glareState.clampedGlare));
check(sameSettings(glareState.lowGlare, { isEnabled: true, streakCount: 2, passCount: 4, attenuation: 0, strength: 0.5 }), "아래로 넘친 값과 수가 아닌 값 " + JSON.stringify(glareState.lowGlare));
check(sameSettings(glareState.partialGlare, { isEnabled: false, streakCount: 6, passCount: 3, attenuation: 0.95, strength: 0.5, rotation: 0 }), "빠진 칸은 기본값 " + JSON.stringify(glareState.partialGlare));
check(sameSettings(glareState.nullGlare, { isEnabled: false, streakCount: 4 }) && glareState.isCopy, "null 은 기본값, getGlare 는 새 객체");

const scene = captures.scene;
const pixelCount = scene.plain.length / 4;
// 두 화면의 다른 화소 수.
const countDifferent = (firstPixels, secondPixels) => {
	let differentCount = 0;
	for (let index = 0; index < firstPixels.length; index += 4) {
		if (firstPixels[index] !== secondPixels[index] || firstPixels[index + 1] !== secondPixels[index + 1] || firstPixels[index + 2] !== secondPixels[index + 2] || firstPixels[index + 3] !== secondPixels[index + 3]) {
			differentCount++;
		}
	}
	return differentCount;
};
check(captures.errors.scene === 0, "장면 GL 오류 없음 (" + captures.errors.scene + ")");
for (const [baseName, name] of [["plain", "offExplicit"], ["plain", "offAgain"], ["plain", "strengthZero"], ["plain", "afterDestroy"], ["bloomOffPlain", "bloomOffGlare"], ["bloomZeroPlain", "bloomZeroGlare"], ["multiLevelPlain", "multiLevelOff"]]) {
	const differentCount = countDifferent(scene[baseName], scene[name]);
	check(differentCount === 0, name + " 은 " + baseName + " 과 바이트까지 같음 (" + differentCount + ")");
}
const onDifferent = countDifferent(scene.plain, scene.on);
const multiLevelOnDifferent = countDifferent(scene.multiLevelPlain, scene.multiLevelOn);
check(onDifferent > 0 && multiLevelOnDifferent > 0, "켜면 화면이 바뀜 (기본 블룸 " + onDifferent + ", 다단 블룸 " + multiLevelOnDifferent + " / " + pixelCount + ")");
const comboReport = [];
for (const [name, combo] of System.Object.entries(captures.combo)) {
	comboReport.push(name + " " + combo.changedCount);
	check(combo.error === 0, name + " 과 같이 써도 GL 오류 없음 (" + combo.error + ")");
	check(combo.changedCount > 0, name + " 과 같이 켜면 화면이 바뀜 (" + combo.changedCount + ")");
	check(combo.offAgainDifferent === 0, name + " 에서 켰다 끄면 바이트까지 그대로 (" + combo.offAgainDifferent + ")");
}
check(captures.errors.afterDestroyCall === 0 && captures.errors.afterDestroyFrame === 0 && captures.errors.sceneEnd === 0, "지운 뒤와 다음 프레임 GL 오류 없음 (" + [captures.errors.afterDestroyCall, captures.errors.afterDestroyFrame, captures.errors.sceneEnd] + ")");

//==============================================================================
// 별 장면 재기.
//==============================================================================
const star = captures.star;
check(captures.errors.star === 0, "별 장면 GL 오류 없음 (" + captures.errors.star + ")");
check(star.isFloatColor, "별 장면은 실수 판 (밝은 점 8 을 담는다)");
check(countDifferent(star.off, star.offAgain) === 0, "별 장면도 켰다 끄면 바이트까지 그대로");
// 방향(도)마다 켠 화면 - 끈 화면의 RGB 차이를 반지름 안쪽 ~ 바깥쪽에서 더한 값. (화면 오른쪽 0, 시계 반대쪽 +, readPixels 는 아래가 0 줄이라 위가 +y)
const readRayEnergy = (pixels, degree, innerRadius = RAY_INNER_RADIUS, outerRadius = RAY_OUTER_RADIUS) => {
	const radian = degree * System.Math.PI / 180;
	let energy = 0;
	for (let radius = innerRadius; radius <= outerRadius; ++radius) {
		const x = System.Math.round(STAR_CENTER + System.Math.cos(radian) * radius);
		const y = System.Math.round(STAR_CENTER + System.Math.sin(radian) * radius);
		if (x < 0 || y < 0 || x >= STAR_SIZE || y >= STAR_SIZE) {
			continue;
		}
		const offset = (y * STAR_SIZE + x) * 4;
		for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
			energy += System.Math.max(0, pixels[offset + channelIndex] - star.off[offset + channelIndex]);
		}
	}
	return energy;
};
// 줄 방향 무리와 줄 사이 방향 무리의 밝기. ([줄 방향 가운데 가장 어두운 것, 줄 사이 가운데 가장 밝은 것])
const readContrast = (name, rayDegreeList, gapDegreeList) => {
	const rayEnergyList = rayDegreeList.map((degree) => readRayEnergy(star[name], degree));
	const gapEnergyList = gapDegreeList.map((degree) => readRayEnergy(star[name], degree));
	return [System.Math.min(...rayEnergyList), System.Math.max(...gapEnergyList), rayEnergyList, gapEnergyList];
};
const createDegreeList = (count, offsetDegree) => System.Array.from({ length: count }, (value, index) => offsetDegree + 360 * index / count);
const contrastReport = [];
for (const [name, rayDegreeList, gapDegreeList] of [
	["count4", createDegreeList(4, 0), createDegreeList(4, 45)],
	["count6", createDegreeList(6, 0), createDegreeList(6, 30)],
	["count8", createDegreeList(8, 0), createDegreeList(8, 22.5)],
	["count3", createDegreeList(3, 0), [60, 180, 300]],
	["count4Rotated", createDegreeList(4, 45), createDegreeList(4, 0)],
	["defaults", createDegreeList(4, 0), createDegreeList(4, 45)],
]) {
	const [rayMinimum, gapMaximum, rayEnergyList] = readContrast(name, rayDegreeList, gapDegreeList);
	const ratio = rayMinimum / System.Math.max(1, gapMaximum);
	contrastReport.push(name + " 줄 " + rayEnergyList.join("/") + " 사이 최대 " + gapMaximum + " 비 " + ratio.toFixed(1));
	check(rayMinimum > 0 && ratio >= RAY_CONTRAST, name + " 은 줄 방향(" + rayDegreeList.join(", ") + " 도)만 밝음 (줄 가장 어두운 " + rayMinimum + ", 사이 가장 밝은 " + gapMaximum + ")");
}
// 줄을 따라 멀어질수록 어두워진다. (오른쪽 줄을 20 화소씩 나눠 더함)
const falloffList = [];
for (let innerRadius = 16; innerRadius < 96; innerRadius += 20) {
	falloffList.push(readRayEnergy(star.count4, 0, innerRadius, innerRadius + 19));
}
for (let index = 1; index < falloffList.length; ++index) {
	check(falloffList[index] <= falloffList[index - 1], "줄이 멀어질수록 어두움 (" + falloffList.join(", ") + ")");
}
check(falloffList[falloffList.length - 1] < falloffList[0], "줄 끝이 줄 머리보다 어두움");
// 줄 길이: 반지름 40 밖의 몫. (패스마다 무게를 합으로 나눠 줄 하나의 빛 양이 같으니 감쇠가 크면 머리가 밝고 꼬리가 짧다)
const readTailShare = (pixels) => readRayEnergy(pixels, 0, 40, RAY_OUTER_RADIUS) / System.Math.max(1, readRayEnergy(pixels, 0, RAY_INNER_RADIUS, RAY_OUTER_RADIUS));
const longTailShare = readTailShare(star.count4);
const shortAttenuationTailShare = readTailShare(star.attenuation08);
const shortPassTailShare = readTailShare(star.pass1);
check(shortAttenuationTailShare * 2 < longTailShare, "감쇠 0.8 은 0.95 보다 줄이 짧음 (반지름 40 밖 몫 " + shortAttenuationTailShare.toFixed(3) + " < " + longTailShare.toFixed(3) + ")");
check(shortPassTailShare * 4 < longTailShare, "패스 1 은 패스 3 보다 줄이 짧음 (반지름 40 밖 몫 " + shortPassTailShare.toFixed(3) + " < " + longTailShare.toFixed(3) + ")");
console.log("  줄 방향 밝기 (반지름 " + RAY_INNER_RADIUS + " ~ " + RAY_OUTER_RADIUS + " 화소의 RGB 차이 합): " + contrastReport.join("; "));
console.log("  오른쪽 줄 20 화소 묶음: " + falloffList.join(", ") + ", 반지름 40 밖 몫 감쇠 0.95 " + longTailShare.toFixed(3) + ", 0.8 " + shortAttenuationTailShare.toFixed(3) + ", 패스 1 " + shortPassTailShare.toFixed(3));
console.log("  같이 쓴 기능의 바뀐 채널 수: " + comboReport.join(", "));
console.log("툰 후처리 글레어 크롬 시험 통과 (" + checkCount + " 개 확인)");
