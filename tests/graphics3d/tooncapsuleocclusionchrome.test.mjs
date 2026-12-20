//==============================================================================
// 툰 후처리 캐릭터 캡슐 가림의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/tooncapsuleocclusionchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다, 소리 끔)에서 바닥 하나를 ToonDrawQueue 와 ToonPostProcess 로 160 x 100 에 그리고, 바닥 위에 선 캡슐 하나로 캡슐 가림을 건다. (캡슐은 그리지 않는다)
// - 꺼짐: 캡슐을 건 적 없음, 걸었다 null 로 뗀 것, 빈 목록이 화소까지 같다.
// - 캡슐만(GTAO 끔): 캡슐 가까운 바닥이 어두워지고, 최대 거리 밖의 바닥은 화소까지 그대로다. 모서리 어둠 판의 r 이 탐침 넷에서 셈 식(셈한 기대값)과 TOLERANCE 안이다.
//   GTAO 와 캡슐: 트인 바닥의 GTAO 보임은 1 이라 판의 r 이 캡슐만과 1 안이고, GTAO 만 켠 판은 탐침에서 255 다. 세기 0.5 와 최대 거리 2 도 셈 식과 견준다.
//   카메라 상대 렌더링(상대 보기와 렌더 원점)으로 셈한 판이 월드 보기로 셈한 판과 탐침에서 1 안이다.
//   캡슐 8 개 한도, 세기와 반지름 자르기, 빈 목록의 끔, 품질 항목 ambientOcclusion 을 따르는 동안 낮은 단계의 끔과 높은 단계의 켬, 따름을 끄면 늘 켬을 본다. GL 오류가 없다.
// - 러스트 판 tests/tooncapsuleocclusion.rs 가 같은 장면, 같은 탐침, 같은 기대값으로 본다. (두 엔진이 찍는 탐침 r 을 줄에 남긴다)
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const WIDTH = 160;
const HEIGHT = 100;
// 판의 r 과 셈 식의 차이 한도. (8 비트 팔면체 노멀, 24 비트 깊이로 되돌린 자리, 32 비트 셈, 8 비트 반올림, 맥미니 M2 Pro 크롬에서 잰 최대보다 넉넉히)
const TOLERANCE = 2;
let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

// 저장소를 잠깐 내주는 http 서버.
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>capsule occlusion</title><body></body>");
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
	const errorList = [];
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
			errorList.push(message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async (width, height) => {
		const { ToonRenderer, ToonPostProcess, ToonDrawQueue, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3, QualitySettings, QualityLevel, QualityItem } = await import("/import.js");
		const canvas = Object.assign(document.createElement("canvas"), { width: width, height: height });
		document.body.appendChild(canvas);
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const postProcess = new ToonPostProcess(gl, width, height, { depthBits: 24 });
		postProcess.setBloom(false, 0, 1, 2);
		postProcess.setAmbientOcclusion(false, 0.5, 0.5, 0.5, 0);
		const renderer = new ToonRenderer(gl);
		renderer.setHdrOutput(postProcess.getUseFloatColor());
		renderer.setLight([-0.45, -1, -0.35], [1.6, 1.5, 1.35], [0.55, 0.6, 0.75], [0.3, 0.27, 0.24]);
		renderer.setBandCount(3);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(8, 0.2, 8), Matrix4.createTranslation(0, -0.1, 0), "#b8b0a4", { hasOutline: false });
		const floorMesh = renderer.createMesh(builder.readArrays());
		const camera = new Camera3D();
		camera.setPerspective(0.75, 0.1, 40);
		camera.setAspectRatio(width / height);
		camera.lookAt(Vector3.create(2.5, 3, 3.5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const viewMatrix = camera.getViewMatrix();
		const projectionMatrix = camera.getProjectionMatrix();
		const capsule = { start: [0, 0.35, 0], end: [0, 1.25, 0], radius: 0.3 };
		const readPixels = () => {
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const readOcclusion = () => {
			const framebuffer = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, postProcess.getAmbientOcclusionTexture(), 0);
			const pixels = readPixels();
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.deleteFramebuffer(framebuffer);
			return pixels;
		};
		const drawFrame = () => {
			const queue = new ToonDrawQueue();
			queue.setPostProcess(postProcess);
			queue.addMesh(floorMesh, Matrix4.createIdentity(), { lineId: 1, hasScreenOutline: false });
			postProcess.begin([0.1, 0.1, 0.12]);
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			postProcess.end(null, [0, 0, width, height]);
			return readPixels();
		};
		// 미리 그리기로 바로 셈한 판. (renderOrigin 을 주면 상대 보기로)
		const drawDirect = (drawViewMatrix, renderOrigin) => {
			postProcess.begin([0.1, 0.1, 0.12]);
			const prepass = postProcess.getAmbientOcclusionPrepass();
			if (prepass.beginLineIds(drawViewMatrix, projectionMatrix, renderOrigin)) {
				prepass.drawMesh(floorMesh, Matrix4.createIdentity(), 1);
				prepass.endLineIds();
			}
			postProcess.drawAmbientOcclusion(prepass.getLineTarget(), drawViewMatrix, projectionMatrix, renderOrigin);
			const pixels = readOcclusion();
			postProcess.end(null, [0, 0, width, height]);
			return pixels;
		};
		// 화소는 base64 글로 돌려준다. (CDP 가 큰 배열을 돌려주지 못한다)
		const encodePixels = (pixels) => {
			let text = "";
			for (let index = 0; index < pixels.length; index += 32768) {
				text += String.fromCharCode.apply(null, pixels.subarray(index, index + 32768));
			}
			return btoa(text);
		};
		const result = { frames: {}, occlusions: {} };
		result.frames.off = drawFrame();
		result.isOffEnabled = postProcess.isAmbientOcclusionEnabled();
		postProcess.setCapsuleOcclusion({ capsules: [capsule] });
		result.isCapsuleEnabled = postProcess.isAmbientOcclusionEnabled();
		result.frames.capsule = drawFrame();
		result.occlusions.capsule = readOcclusion();
		// 그리기 줄의 카메라 상대 렌더링 길. (렌더 원점이 캡슐 가림까지 넘어가야 같은 자리에 걸린다)
		renderer.setCameraRelativeRendering(true);
		drawFrame();
		result.occlusions.relativeQueue = readOcclusion();
		renderer.setCameraRelativeRendering(false);
		postProcess.setAmbientOcclusion(true, 0.5, 0.5, 0.5, 0);
		result.frames.both = drawFrame();
		result.occlusions.both = readOcclusion();
		postProcess.setCapsuleOcclusion(null);
		drawFrame();
		result.occlusions.gtao = readOcclusion();
		postProcess.setAmbientOcclusion(false, 0.5, 0.5, 0.5, 0);
		result.frames.offAgain = drawFrame();
		postProcess.setCapsuleOcclusion({ capsules: [] });
		result.isEmptyEnabled = postProcess.isAmbientOcclusionEnabled();
		result.frames.empty = drawFrame();
		postProcess.setCapsuleOcclusion({ capsules: [capsule], strength: 0.5, maximumDistance: 2 });
		drawFrame();
		result.occlusions.shaped = readOcclusion();
		postProcess.setCapsuleOcclusion({ capsules: [capsule] });
		result.occlusions.direct = drawDirect(viewMatrix, null);
		const eye = camera.getEyePosition();
		result.occlusions.relative = drawDirect(camera.getRelativeViewMatrix(), [eye.x, eye.y, eye.z]);
		// 설정 자르기와 한도.
		const manyCapsules = [];
		for (let index = 0; index < 10; index++) {
			manyCapsules.push({ start: [index, 0, 0], end: [index, 1, 0], radius: index === 0 ? -1 : 0.1 });
		}
		postProcess.setCapsuleOcclusion({ capsules: manyCapsules, strength: 3, maximumDistance: 0 });
		const clamped = postProcess.getCapsuleOcclusion();
		result.clamped = { count: clamped.capsules.length, strength: clamped.strength, maximumDistance: clamped.maximumDistance, firstRadius: clamped.capsules[0].radius };
		postProcess.setCapsuleOcclusion({ capsules: [capsule], strength: 0.7 });
		const read = postProcess.getCapsuleOcclusion();
		read.capsules[0].start[0] = 99;
		result.readBack = { strength: read.strength, maximumDistance: read.maximumDistance, start: postProcess.getCapsuleOcclusion().capsules[0].start };
		postProcess.setCapsuleOcclusion(null);
		result.cleared = { count: postProcess.getCapsuleOcclusion().capsules.length, strength: postProcess.getCapsuleOcclusion().strength, isEnabled: postProcess.isAmbientOcclusionEnabled(), texture: postProcess.getAmbientOcclusionTexture() };
		// 품질 항목 ambientOcclusion 을 따르는 동안. (엔진 대신 globalThis.vanillaEngine 에 품질 설정 하나)
		const qualitySettings = new QualitySettings(QualityLevel.low, null, gl);
		globalThis.vanillaEngine = { getQualitySettings: () => qualitySettings };
		const followingPostProcess = new ToonPostProcess(gl, 32, 16, { depthBits: 24 });
		followingPostProcess.setCapsuleOcclusion({ capsules: [capsule] });
		followingPostProcess.begin([0, 0, 0]);
		result.quality = { low: followingPostProcess.isCapsuleOcclusionApplied() };
		qualitySettings.setLevel(QualityLevel.high);
		followingPostProcess.begin([0, 0, 0]);
		result.quality.high = followingPostProcess.isCapsuleOcclusionApplied();
		qualitySettings.setLevel(QualityLevel.medium);
		followingPostProcess.begin([0, 0, 0]);
		result.quality.medium = followingPostProcess.isCapsuleOcclusionApplied();
		followingPostProcess.setQualityFollowing(QualityItem.ambientOcclusion, false);
		result.quality.notFollowing = followingPostProcess.isCapsuleOcclusionApplied();
		followingPostProcess.setQualityFollowing(QualityItem.ambientOcclusion, true);
		followingPostProcess.begin([0, 0, 0]);
		result.quality.followingAgain = followingPostProcess.isCapsuleOcclusionApplied();
		followingPostProcess.setAmbientOcclusion(false);
		result.quality.afterSet = followingPostProcess.isCapsuleOcclusionApplied();
		followingPostProcess.end(null, [0, 0, 32, 16]);
		followingPostProcess.destroy();
		delete globalThis.vanillaEngine;
		// 탐침: 바닥 위 점을 화소로 옮기고, 그 화소 가운데의 바닥 자리를 되돌린다. (기대값은 그 자리로 센다)
		const inverseElements = (() => {
			const matrix = projectionMatrix.clone();
			matrix.multiply(viewMatrix);
			return Matrix4.createInverse(matrix).getElements();
		})();
		const viewProjection = projectionMatrix.clone();
		viewProjection.multiply(viewMatrix);
		const elements = viewProjection.getElements();
		const unproject = (x, y, z) => {
			const outX = inverseElements[0] * x + inverseElements[4] * y + inverseElements[8] * z + inverseElements[12];
			const outY = inverseElements[1] * x + inverseElements[5] * y + inverseElements[9] * z + inverseElements[13];
			const outZ = inverseElements[2] * x + inverseElements[6] * y + inverseElements[10] * z + inverseElements[14];
			const outW = inverseElements[3] * x + inverseElements[7] * y + inverseElements[11] * z + inverseElements[15];
			return [outX / outW, outY / outW, outZ / outW];
		};
		result.probes = {};
		for (const [name, point] of [["near", [0.25, 0, 0.2]], ["middle", [0.55, 0, 0.1]], ["edge", [0.2, 0, 0.75]], ["far", [-1.6, 0, -1.4]]]) {
			const clipX = elements[0] * point[0] + elements[4] * point[1] + elements[8] * point[2] + elements[12];
			const clipY = elements[1] * point[0] + elements[5] * point[1] + elements[9] * point[2] + elements[13];
			const clipW = elements[3] * point[0] + elements[7] * point[1] + elements[11] * point[2] + elements[15];
			const pixel = [Math.floor((clipX / clipW * 0.5 + 0.5) * width), Math.floor((clipY / clipW * 0.5 + 0.5) * height)];
			const ndcX = (pixel[0] + 0.5) / width * 2 - 1;
			const ndcY = (pixel[1] + 0.5) / height * 2 - 1;
			const nearPoint = unproject(ndcX, ndcY, -1);
			const farPoint = unproject(ndcX, ndcY, 1);
			const along = nearPoint[1] / (nearPoint[1] - farPoint[1]);
			result.probes[name] = { pixel: pixel, position: [nearPoint[0] + (farPoint[0] - nearPoint[0]) * along, 0, nearPoint[2] + (farPoint[2] - nearPoint[2]) * along] };
		}
		for (const table of [result.frames, result.occlusions]) {
			for (const name of Object.keys(table)) {
				table[name] = encodePixels(table[name]);
			}
		}
		result.error = gl.getError();
		return result;
	}, WIDTH, HEIGHT);
	check(errorList.length === 0, "콘솔 오류 없음 (" + errorList.join(" / ") + ")");
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

//==============================================================================
// 캡슐 가림 셈 식. (셰이더와 같은 식, 64 비트)
//==============================================================================
function readExpectedVisibility(position, normal, capsuleList, strength, maximumDistance) {
	let visibility = 1;
	for (const capsule of capsuleList) {
		const segment = [capsule.end[0] - capsule.start[0], capsule.end[1] - capsule.start[1], capsule.end[2] - capsule.start[2]];
		const relative = [position[0] - capsule.start[0], position[1] - capsule.start[1], position[2] - capsule.start[2]];
		const segmentLengthSquared = segment[0] * segment[0] + segment[1] * segment[1] + segment[2] * segment[2];
		const along = System.Math.min(1, System.Math.max(0, (relative[0] * segment[0] + relative[1] * segment[1] + relative[2] * segment[2]) / System.Math.max(segmentLengthSquared, 0.000001)));
		const delta = [capsule.start[0] + segment[0] * along - position[0], capsule.start[1] + segment[1] * along - position[1], capsule.start[2] + segment[2] * along - position[2]];
		const distance = System.Math.max(System.Math.hypot(delta[0], delta[1], delta[2]), 0.0001);
		const limit = maximumDistance !== null ? maximumDistance : capsule.radius * 4;
		const ratio = capsule.radius / distance;
		const edge = System.Math.min(1, System.Math.max(0, (distance - limit * 0.5) / (limit - limit * 0.5)));
		const facing = System.Math.min(1, System.Math.max(0, (normal[0] * delta[0] + normal[1] * delta[1] + normal[2] * delta[2]) / distance));
		const occlusion = facing * ratio * ratio * (1 - edge * edge * (3 - 2 * edge));
		visibility *= System.Math.min(1, System.Math.max(0, 1 - occlusion * strength));
	}
	return visibility;
}

const pixelIndex = (pixel) => (pixel[1] * WIDTH + pixel[0]) * 4;
const capsuleList = [{ start: [0, 0.35, 0], end: [0, 1.25, 0], radius: 0.3 }];
const up = [0, 1, 0];
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
const frames = result.frames;
for (const name of System.Object.keys(frames)) {
	frames[name] = new System.Uint8Array(System.Buffer.from(frames[name], "base64"));
}
const occlusions = result.occlusions;
for (const name of System.Object.keys(occlusions)) {
	occlusions[name] = new System.Uint8Array(System.Buffer.from(occlusions[name], "base64"));
}
const countDifferent = (first, second) => {
	let count = 0;
	for (let index = 0; index < first.length; index++) {
		count += first[index] !== second[index] ? 1 : 0;
	}
	return count;
};
const readLuminance = (pixels, pixel) => {
	let sum = 0;
	for (let offsetY = -1; offsetY <= 1; offsetY++) {
		for (let offsetX = -1; offsetX <= 1; offsetX++) {
			const index = pixelIndex([pixel[0] + offsetX, pixel[1] + offsetY]);
			sum += pixels[index] * 0.2126 + pixels[index + 1] * 0.7152 + pixels[index + 2] * 0.0722;
		}
	}
	return sum / 9;
};

// 꺼짐은 화소까지 같다.
check(!result.isOffEnabled && result.isCapsuleEnabled && !result.isEmptyEnabled, "켬 여부 (꺼짐 " + result.isOffEnabled + ", 캡슐 " + result.isCapsuleEnabled + ", 빈 목록 " + result.isEmptyEnabled + ")");
check(countDifferent(frames.off, frames.offAgain) === 0, "캡슐을 뗀 화면이 건 적 없는 화면과 같음 (" + countDifferent(frames.off, frames.offAgain) + " 바이트 다름)");
check(countDifferent(frames.off, frames.empty) === 0, "빈 목록 화면이 건 적 없는 화면과 같음 (" + countDifferent(frames.off, frames.empty) + " 바이트 다름)");
// 캡슐만: 가까운 바닥은 어둡고, 최대 거리 밖은 그대로.
const probes = result.probes;
check(readLuminance(frames.capsule, probes.near.pixel) < readLuminance(frames.off, probes.near.pixel) - 2, "캡슐 가까운 바닥이 어두워짐 (" + readLuminance(frames.off, probes.near.pixel).toFixed(1) + " → " + readLuminance(frames.capsule, probes.near.pixel).toFixed(1) + ")");
let farDifferent = 0;
for (let offsetY = -4; offsetY <= 4; offsetY++) {
	for (let offsetX = -4; offsetX <= 4; offsetX++) {
		const index = pixelIndex([probes.far.pixel[0] + offsetX, probes.far.pixel[1] + offsetY]);
		for (let channel = 0; channel < 4; channel++) {
			farDifferent += frames.capsule[index + channel] !== frames.off[index + channel] ? 1 : 0;
		}
	}
}
check(farDifferent === 0, "최대 거리 밖 바닥은 화소까지 그대로 (" + farDifferent + " 바이트 다름)");
// 판의 r 과 셈 식.
const lineList = [];
for (const [caseName, strength, maximumDistance] of [["capsule", 1, null], ["shaped", 0.5, 2], ["direct", 1, null], ["relative", 1, null]]) {
	const valueList = [];
	for (const probeName of ["near", "middle", "edge", "far"]) {
		const probe = probes[probeName];
		const actual = occlusions[caseName][pixelIndex(probe.pixel)];
		const expected = System.Math.round(readExpectedVisibility(probe.position, up, capsuleList, strength, maximumDistance) * 255);
		valueList.push(probeName + " " + actual + "/" + expected);
		check(System.Math.abs(actual - expected) <= TOLERANCE, caseName + " " + probeName + " 판의 r " + actual + " 이 셈 식 " + expected + " 과 " + TOLERANCE + " 안");
	}
	lineList.push(caseName + ": " + valueList.join(", "));
}
check(occlusions.capsule[pixelIndex(probes.far.pixel)] === 255, "최대 거리 밖의 판 r 은 255");
check(occlusions.capsule[pixelIndex(probes.near.pixel)] < 200, "캡슐 가까운 판 r 이 어두움 (" + occlusions.capsule[pixelIndex(probes.near.pixel)] + ")");
// GTAO 와 캡슐: 판 r 은 GTAO 만의 r 과 캡슐만의 r 의 곱이다. (트인 바닥의 GTAO 는 거의 1)
for (const probeName of ["near", "middle", "edge", "far"]) {
	const index = pixelIndex(probes[probeName].pixel);
	const product = System.Math.round(occlusions.gtao[index] * occlusions.capsule[index] / 255);
	check(occlusions.gtao[index] >= 250, "GTAO 만 켠 트인 바닥 " + probeName + " 판 r 이 거의 255 (" + occlusions.gtao[index] + ")");
	check(System.Math.abs(occlusions.both[index] - product) <= 1, "GTAO 와 캡슐 " + probeName + " 판 r 이 GTAO 와 캡슐의 곱과 1 안 (" + occlusions.both[index] + ", " + product + ")");
	check(System.Math.abs(occlusions.relativeQueue[index] - occlusions.capsule[index]) <= 1, "그리기 줄 카메라 상대 렌더링 " + probeName + " 판 r 이 월드 보기와 1 안 (" + occlusions.relativeQueue[index] + ", " + occlusions.capsule[index] + ")");
	check(System.Math.abs(occlusions.relative[index] - occlusions.direct[index]) <= 1, "카메라 상대 렌더링 " + probeName + " 판 r 이 월드 보기와 1 안 (" + occlusions.relative[index] + ", " + occlusions.direct[index] + ")");
}
check(readLuminance(frames.both, probes.near.pixel) < readLuminance(frames.off, probes.near.pixel) - 2, "GTAO 와 캡슐도 가까운 바닥이 어두워짐");
// 설정.
check(result.clamped.count === 8 && result.clamped.strength === 1 && result.clamped.maximumDistance === 0.0001 && result.clamped.firstRadius === 0, "8 개까지, 세기 1 로, 최대 거리 0.0001 로, 반지름 0 으로 자름 (" + JSON.stringify(result.clamped) + ")");
check(result.readBack.strength === 0.7 && result.readBack.maximumDistance === null && result.readBack.start[0] === 0, "읽은 설정은 새 객체, 최대 거리 기본 null (" + JSON.stringify(result.readBack) + ")");
check(result.cleared.count === 0 && result.cleared.strength === 1 && !result.cleared.isEnabled && result.cleared.texture === null, "null 이면 끄고 기본값 (" + JSON.stringify(result.cleared) + ")");
// 품질 항목 ambientOcclusion 따름.
const quality = result.quality;
check(!quality.low && quality.high && !quality.medium && quality.notFollowing && !quality.followingAgain && quality.afterSet, "품질 단계 따름 (" + JSON.stringify(quality) + ")");
console.log("  탐침 r (판/셈 식) " + lineList.join(" | "));
console.log("툰 캡슐 가림 시험 통과 (" + checkCount + " 검사)");
