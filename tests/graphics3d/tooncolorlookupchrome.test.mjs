//==============================================================================
// 툰 후처리 색 표(LUT)와 톤매핑 곡선의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/tooncolorlookupchrome.test.mjs)
// - node 에서: readCubeColorLookup 이 Adobe Cube LUT Specification 1.0 의 3D 표 보기(A.4)를 빨강이 가장 빨리 바뀌는 차례로 읽고, 틀린 꼴을 던진다.
//   readStripColorLookup 이 언리얼 꼴(맨 윗줄이 초록 0)과 유니티 꼴(isBottomUp, 맨 아랫줄이 초록 0)의 띠를 같은 표로 읽는다.
// - 헤드리스 크롬(창을 띄우지 않는다)에서 HDR 툰 장면을 ToonPostProcess 로 그린다.
//   새 기능을 쓰지 않은 후처리, aces 를 고르거나 다른 곡선을 골랐다 되돌린 것, 색 표를 떼거나 세기 0 인 것은 화소가 바이트까지 같다.
//   항등 표(크기 2, 17, 33, 입력 범위 0 ~ 2, 띠 둘)는 채널 차이가 IDENTITY_TOLERANCE(1) 안이다. 빨강과 파랑을 바꾸는 표는 바꾼 화면과 1 안, 세기 0.5 는 둘의 평균과 1 안이다. (LDR 길도)
//   곡선마다 몇 입력값(반정밀로 딱 떨어지는 값, 채널마다 다른 값 포함)을 바탕색으로 비운 판의 출력이 명세 식의 값과 1 안이다. 흰 점을 준 reinhard 는 흰 점이 255 다. 선형 색 공간도 본다.
//   GL 오류가 없다. 유니폼 한도 시험(uniformlimitchrome)이 곡선과 색 표의 합성 프로그램 갈래를 모두 짓는다.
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
const repositoryPath = process.env.TOON_COLOR_LOOKUP_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
// 항등 표의 채널 차이 한도. (반정밀 표 값과 GPU 의 3선형 거르기 무게, 8 비트 반올림 경계에서 한 칸이 넘어갈 수 있다, 맥미니 M2 Pro 크롬에서 잰 최대가 1)
const IDENTITY_TOLERANCE = 1;
let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

//==============================================================================
// node 에서 읽기 함수 보기.
//==============================================================================
const { readCubeColorLookup, readStripColorLookup } = await import(url.pathToFileURL(path.join(repositoryPath, "src/graphics3d/toon/toonpostprocess.js")).href);
// 명세 A.4 의 보기. ({r, (3 * g + b) / 4.0, b}, 기본 입력 범위, 빨강이 가장 빨리 바뀐다)
const specificationText = "# Created Tue 19 Mar 2013\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 .75 0\n1 .75 0\n0 .25 1\n1 .25 1\n0 1 1\n1 1 1\n";
const specificationLookup = readCubeColorLookup(specificationText);
check(specificationLookup.size === 2 && specificationLookup.data.length === 24, "명세 보기의 크기");
for (let blueIndex = 0; blueIndex < 2; ++blueIndex) {
	for (let greenIndex = 0; greenIndex < 2; ++greenIndex) {
		for (let redIndex = 0; redIndex < 2; ++redIndex) {
			const offset = (redIndex + 2 * greenIndex + 4 * blueIndex) * 3;
			const expected = [redIndex, (3 * greenIndex + blueIndex) / 4, blueIndex];
			check(specificationLookup.data[offset] === expected[0] && System.Math.abs(specificationLookup.data[offset + 1] - expected[1]) < 1e-7 && specificationLookup.data[offset + 2] === expected[2], "명세 보기 칸 " + [redIndex, greenIndex, blueIndex] + " = " + expected);
		}
	}
}
check(specificationLookup.domainMinimum.join() === "0,0,0" && specificationLookup.domainMaximum.join() === "1,1,1" && specificationLookup.title === null, "입력 범위 기본 0 ~ 1, 제목 없음");
const titledLookup = readCubeColorLookup("TITLE \"Demo\"\r\nDOMAIN_MIN 0 0 0\r\nDOMAIN_MAX 1 2 3\r\n\tLUT_3D_SIZE 2 \r\n" + "0 0 0\r\n".repeat(7) + "1e0 +1 1.0\r\n");
check(titledLookup.title === "Demo" && titledLookup.domainMaximum.join() === "1,2,3" && titledLookup.data[21] === 1, "CR LF 줄, 탭과 공백, 제목, 입력 범위, 지수 숫자");
const throwsList = [
	["LUT_3D_SIZE 1\n0 0 0\n", "크기 1"],
	["LUT_3D_SIZE 257\n", "크기 257"],
	["LUT_3D_SIZE 2\n" + "0 0 0\n".repeat(7), "표 줄 7"],
	["LUT_3D_SIZE 2\n" + "0 0 0\n".repeat(9), "표 줄 9"],
	["LUT_3D_SIZE 2\n" + "0 0 0\n".repeat(7) + "0 0 x\n", "숫자가 아님"],
	["LUT_3D_SIZE 2\n" + "0 0 0\n".repeat(7) + "0 0\n", "숫자 둘"],
	["DOMAIN_MIN 1 0 0\nLUT_3D_SIZE 2\n" + "0 0 0\n".repeat(8), "아래 끝이 위 끝과 같음"],
	["LUT_3D_SIZE 2\nLUT_3D_SIZE 2\n" + "0 0 0\n".repeat(8), "같은 열쇠말 두 번"],
	["LUT_3D_SIZE 2\n" + "0 0 0\n".repeat(4) + "TITLE \"late\"\n" + "0 0 0\n".repeat(4), "표 뒤의 열쇠말"],
	["LUT_1D_SIZE 2\n0 0 0\n1 1 1\n", "1D 표"],
	["0 0 0\n", "크기 없는 표"],
];
for (const [text, name] of throwsList) {
	let isThrown = false;
	try {
		readCubeColorLookup(text);
	}
	catch (error) {
		isThrown = true;
	}
	check(isThrown, "틀린 꼴은 던짐: " + name);
}
// 띠: 크기 4 항등 표를 언리얼 꼴(맨 윗줄 초록 0)과 유니티 꼴(맨 아랫줄 초록 0)로 지어 같은 표로 읽는다.
const createStrip = (size, isBottomUp, mapColor) => {
	const width = size * size;
	const data = new System.Uint8Array(width * size * 4);
	for (let rowIndex = 0; rowIndex < size; ++rowIndex) {
		for (let columnIndex = 0; columnIndex < width; ++columnIndex) {
			const greenIndex = isBottomUp ? size - 1 - rowIndex : rowIndex;
			const color = mapColor([(columnIndex % size) / (size - 1), greenIndex / (size - 1), System.Math.floor(columnIndex / size) / (size - 1)]);
			const offset = (rowIndex * width + columnIndex) * 4;
			data[offset] = System.Math.round(color[0] * 255);
			data[offset + 1] = System.Math.round(color[1] * 255);
			data[offset + 2] = System.Math.round(color[2] * 255);
			data[offset + 3] = 255;
		}
	}
	return { width: width, height: size, data: data };
};
const identityColor = (color) => color;
const topStripLookup = readStripColorLookup(createStrip(4, false, identityColor));
const bottomStripLookup = readStripColorLookup(createStrip(4, true, identityColor), { isBottomUp: true });
let stripMismatch = 0;
for (let blueIndex = 0; blueIndex < 4; ++blueIndex) {
	for (let greenIndex = 0; greenIndex < 4; ++greenIndex) {
		for (let redIndex = 0; redIndex < 4; ++redIndex) {
			const offset = (redIndex + 4 * greenIndex + 16 * blueIndex) * 3;
			const expected = [System.Math.round(redIndex * 85) / 255, System.Math.round(greenIndex * 85) / 255, System.Math.round(blueIndex * 85) / 255];
			for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
				if (System.Math.abs(topStripLookup.data[offset + channelIndex] - expected[channelIndex]) > 1e-6 || System.Math.abs(bottomStripLookup.data[offset + channelIndex] - expected[channelIndex]) > 1e-6) {
					stripMismatch++;
				}
			}
		}
	}
}
check(stripMismatch === 0 && topStripLookup.size === 4, "띠 두 꼴(맨 윗줄 초록 0, isBottomUp 맨 아랫줄 초록 0)이 같은 항등 표 (" + stripMismatch + ")");
let isStripSizeThrown = false;
try {
	readStripColorLookup({ width: 15, height: 4, data: new System.Uint8Array(15 * 4 * 4) });
}
catch (error) {
	isStripSizeThrown = true;
}
check(isStripSizeThrown, "너비가 높이의 제곱이 아닌 띠는 던짐");

//==============================================================================
// 크롬에서 그리기.
//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>color lookup</title><body><canvas id=\"canvas\" width=\"160\" height=\"100\"></canvas><canvas id=\"curveCanvas\" width=\"8\" height=\"8\"></canvas><canvas id=\"linearCanvas\" width=\"8\" height=\"8\"></canvas></body>");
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
// 곡선마다 볼 바탕색. (반정밀 실수로 딱 떨어지는 선형 값, 채널마다 다른 값 포함)
const curveInputList = [[0.125, 0.125, 0.125], [0.5, 0.5, 0.5], [1, 1, 1], [4, 4, 4], [0.5, 0.25, 0.125], [3, 1.5, 0.75], [0.0625, 0.75, 8]];
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let captures = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	captures = await page.evaluate(async (curveInputList, identityText2, identityText17, identityText33, domainText, swapText, topStrip, bottomStrip) => {
		const { ToonRenderer, ToonPostProcess, ToonToneMapping, readCubeColorLookup, readStripColorLookup, MeshBuilder, createBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const width = 160;
		const height = 100;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#e0a050", { hasOutline: false });
		builder.addPart(createSphereGeometry(0.35, 24, 16), Matrix4.createTranslation(0.7, 0.4, 0.3), "#40c0ff", { hasOutline: false, glow: 2 });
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
			postProcess.setColorGrade(1.1, 1.05, [1, 0.9, 0.8], 0.2, [0.2, 0.25, 0.35], 0.1);
			return postProcess;
		};
		const result = { scene: {}, curve: {}, linearCurve: {}, state: {} };
		const plainPostProcess = createPostProcess(null);
		result.scene.plain = readFrame(plainPostProcess);
		const postProcess = createPostProcess(null);
		postProcess.setToneMapping(ToonToneMapping.aces);
		postProcess.setColorLookup(null);
		result.scene.acesExplicit = readFrame(postProcess);
		postProcess.setToneMapping(ToonToneMapping.neutral);
		result.scene.neutral = readFrame(postProcess);
		postProcess.setToneMapping(ToonToneMapping.aces);
		result.scene.acesAgain = readFrame(postProcess);
		const swapLookup = readCubeColorLookup(swapText);
		const swapTexture = postProcess.createColorLookupTexture(swapLookup);
		postProcess.setColorLookup(swapTexture, 0);
		result.scene.strengthZero = readFrame(postProcess);
		postProcess.setColorLookup(swapTexture, 1, swapLookup);
		result.scene.swap = readFrame(postProcess);
		result.state.lookup = [postProcess.getColorLookupTexture() === swapTexture, postProcess.getColorLookupStrength()];
		postProcess.setColorLookup(swapTexture, 0.5);
		result.scene.swapHalf = readFrame(postProcess);
		postProcess.setColorLookup(null);
		result.scene.lookupRemoved = readFrame(postProcess);
		const identityTextureList = [];
		for (const [name, text] of [["identity2", identityText2], ["identity17", identityText17], ["identity33", identityText33], ["identityDomain", domainText]]) {
			const colorLookup = readCubeColorLookup(text);
			const texture = postProcess.createColorLookupTexture(colorLookup);
			identityTextureList.push(texture);
			postProcess.setColorLookup(texture, 1, colorLookup);
			result.scene[name] = readFrame(postProcess);
		}
		for (const [name, strip, options] of [["identityStripTop", topStrip, null], ["identityStripBottom", bottomStrip, { isBottomUp: true }]]) {
			const colorLookup = readStripColorLookup({ width: strip.width, height: strip.height, data: new Uint8Array(strip.data) }, options);
			const texture = postProcess.createColorLookupTexture(colorLookup);
			identityTextureList.push(texture);
			postProcess.setColorLookup(texture);
			result.scene[name] = readFrame(postProcess);
		}
		postProcess.setColorLookup(identityTextureList[0]);
		postProcess.deleteColorLookupTexture(identityTextureList[0]);
		result.state.isDeletedLookupCleared = postProcess.getColorLookupTexture() === null;
		for (let index = 1; index < identityTextureList.length; ++index) {
			postProcess.deleteColorLookupTexture(identityTextureList[index]);
		}
		// LDR 길. (실수 판 없이 화면 색을 그리고 톤매핑 없이 색 보정과 색 표만)
		const ldrPostProcess = createPostProcess({ useFloatColor: false });
		result.scene.ldrPlain = readFrame(ldrPostProcess);
		ldrPostProcess.setToneMapping(ToonToneMapping.hable);
		result.scene.ldrHable = readFrame(ldrPostProcess);
		ldrPostProcess.setColorLookup(swapTexture);
		result.scene.ldrSwap = readFrame(ldrPostProcess);
		ldrPostProcess.setColorLookup(null);
		postProcess.setColorLookup(null);
		postProcess.deleteColorLookupTexture(swapTexture);
		result.state.toneMapping = [postProcess.getToneMapping(), postProcess.getWhitePoint()];
		let isUnknownThrown = false;
		try {
			postProcess.setToneMapping("filmic");
		}
		catch (error) {
			isUnknownThrown = true;
		}
		result.state.isUnknownThrown = isUnknownThrown;
		plainPostProcess.destroy();
		postProcess.destroy();
		ldrPostProcess.destroy();
		result.sceneError = webGL2RenderingContext.getError();

		// 곡선: 바탕색만 비운 판(블룸 끔, 노출 1, 보정 없음)의 가운데 화소.
		const readCurves = (canvasId, colorSpace) => {
			const curveCanvas = document.getElementById(canvasId);
			const curveContext = curveCanvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
			const curvePostProcess = new ToonPostProcess(curveContext, 8, 8, colorSpace === null ? null : { colorSpace: colorSpace });
			curvePostProcess.setBloom(false, 0, 0.9, 1.6);
			const curveResult = { isFloatColor: curvePostProcess.getUseFloatColor() };
			const settingList = [["aces", null], ["neutral", null], ["hable", null], ["hable", { whitePoint: 6 }], ["reinhard", null], ["reinhard", { whitePoint: 2 }], ["linear", null]];
			for (const [toneMapping, options] of settingList) {
				curvePostProcess.setToneMapping(toneMapping, options);
				const valueList = [];
				for (const input of curveInputList) {
					curvePostProcess.begin(input);
					curvePostProcess.end(null, [0, 0, 8, 8]);
					const pixel = new Uint8Array(4);
					curveContext.readPixels(4, 4, 1, 1, curveContext.RGBA, curveContext.UNSIGNED_BYTE, pixel);
					valueList.push([pixel[0], pixel[1], pixel[2]]);
				}
				curveResult[toneMapping + (options === null ? "" : "White" + options.whitePoint)] = { whitePoint: curvePostProcess.getWhitePoint(), valueList: valueList };
			}
			curvePostProcess.destroy();
			curveResult.error = curveContext.getError();
			return curveResult;
		};
		result.curve = readCurves("curveCanvas", null);
		result.linearCurve = readCurves("linearCanvas", "linear");
		return result;
	}, curveInputList, createCubeText(2, null), createCubeText(17, null), createCubeText(33, null), createCubeText(9, 2), createSwapText(), createStripArgument(createStrip(16, false, identityColor)), createStripArgument(createStrip(16, true, identityColor)));
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

//==============================================================================
// .cube 글 짓기. (항등 표, domainMaximum 을 주면 입력 범위 0 ~ 그 값의 항등)
//==============================================================================
function createCubeText(size, domainMaximum) {
	const lineList = ["TITLE \"identity " + size + "\""];
	const scale = domainMaximum === null ? 1 : domainMaximum;
	if (domainMaximum !== null) {
		lineList.push("DOMAIN_MAX " + domainMaximum + " " + domainMaximum + " " + domainMaximum);
	}
	lineList.push("LUT_3D_SIZE " + size);
	for (let blueIndex = 0; blueIndex < size; ++blueIndex) {
		for (let greenIndex = 0; greenIndex < size; ++greenIndex) {
			for (let redIndex = 0; redIndex < size; ++redIndex) {
				lineList.push([redIndex, greenIndex, blueIndex].map((index) => (index / (size - 1) * scale).toFixed(6)).join(" "));
			}
		}
	}
	return lineList.join("\n") + "\n";
}

// 띠를 페이지로 넘기는 꼴. (형식 배열은 페이지로 넘기면 객체가 되어 보통 배열로)
function createStripArgument(strip) {
	return { width: strip.width, height: strip.height, data: System.Array.from(strip.data) };
}

// 빨강과 파랑을 바꾸는 2 칸 표. (선형이라 3선형 거르기로 칸 사이도 딱 바꾼 값)
function createSwapText() {
	return "LUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1\n";
}

const scene = captures.scene;
const pixelCount = scene.plain.length / 4;
// 두 화면의 채널 차이. ([다른 화소 수, 가장 큰 채널 차이], mapColor 로 기대 화면을 바꿔 견준다)
const compare = (expectedPixels, actualPixels, mapColor) => {
	let differentCount = 0;
	let maximumDifference = 0;
	for (let index = 0; index < expectedPixels.length; index += 4) {
		const expected = mapColor([expectedPixels[index], expectedPixels[index + 1], expectedPixels[index + 2]], index);
		let pixelDifference = 0;
		for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
			pixelDifference = System.Math.max(pixelDifference, System.Math.abs(expected[channelIndex] - actualPixels[index + channelIndex]));
		}
		if (pixelDifference > 0) {
			differentCount++;
		}
		maximumDifference = System.Math.max(maximumDifference, pixelDifference);
	}
	return [differentCount, maximumDifference];
};
check(captures.sceneError === 0, "장면 GL 오류 없음 (" + captures.sceneError + ")");
for (const name of ["acesExplicit", "acesAgain", "strengthZero", "lookupRemoved"]) {
	const [differentCount] = compare(scene.plain, scene[name], identityColor);
	check(differentCount === 0, name + " 은 새 기능을 쓰지 않은 후처리와 바이트까지 같음 (" + differentCount + ")");
}
const [ldrHableDifference] = compare(scene.ldrPlain, scene.ldrHable, identityColor);
check(ldrHableDifference === 0, "LDR 길은 곡선을 골라도 그대로 (" + ldrHableDifference + ")");
const [neutralDifference] = compare(scene.plain, scene.neutral, identityColor);
check(neutralDifference > pixelCount / 4, "neutral 은 aces 와 다른 화면 (" + neutralDifference + " / " + pixelCount + ")");
const identityReport = [];
for (const name of ["identity2", "identity17", "identity33", "identityDomain", "identityStripTop", "identityStripBottom"]) {
	const [differentCount, maximumDifference] = compare(scene.plain, scene[name], identityColor);
	identityReport.push(name + " " + differentCount + "/" + maximumDifference);
	check(maximumDifference <= IDENTITY_TOLERANCE, name + " 항등 표의 채널 차이가 " + IDENTITY_TOLERANCE + " 안 (다른 화소 " + differentCount + ", 최대 " + maximumDifference + ")");
}
console.log("  항등 표 (다른 화소/최대 차이, 전체 " + pixelCount + "): " + identityReport.join(", "));
const swapColor = (color) => [color[2], color[1], color[0]];
const [swapDifferent, swapMaximum] = compare(scene.plain, scene.swap, swapColor);
check(swapMaximum <= 1, "빨강과 파랑을 바꾸는 표는 바꾼 화면과 1 안 (다른 화소 " + swapDifferent + ", 최대 " + swapMaximum + ")");
const [swapChanged] = compare(scene.plain, scene.swap, identityColor);
check(swapChanged > pixelCount / 2, "바꾸는 표는 화면을 바꿈 (" + swapChanged + ")");
const halfColor = (color) => [(color[0] + color[2]) / 2, color[1], (color[0] + color[2]) / 2];
const [halfDifferent, halfMaximum] = compare(scene.plain, scene.swapHalf, halfColor);
check(halfMaximum <= 1, "세기 0.5 는 원래와 바꾼 것의 평균과 1 안 (다른 화소 " + halfDifferent + ", 최대 " + halfMaximum + ")");
const [ldrSwapDifferent, ldrSwapMaximum] = compare(scene.ldrPlain, scene.ldrSwap, swapColor);
check(ldrSwapMaximum <= 1, "LDR 길도 바꾸는 표가 같은 자리에 걸림 (다른 화소 " + ldrSwapDifferent + ", 최대 " + ldrSwapMaximum + ")");
check(captures.state.lookup[0] === true && captures.state.lookup[1] === 1, "getColorLookupTexture, getColorLookupStrength");
check(captures.state.isDeletedLookupCleared, "건 색 표를 지우면 뗌");
check(captures.state.toneMapping[0] === "aces" && captures.state.toneMapping[1] === 0, "getToneMapping, getWhitePoint (aces 는 0)");
check(captures.state.isUnknownThrown, "모르는 곡선 이름은 던짐");

//==============================================================================
// 곡선 식. (노출 1 의 선형 입력을 0 ~ 1 로, 원문 식을 그대로)
//==============================================================================
const curveTable = {
	aces: (color) => color.map((value) => System.Math.min(1, System.Math.max(0, (value * (2.51 * value + 0.03)) / (value * (2.43 * value + 0.59) + 0.14)))),
	// Khronos PBR Neutral 명세: F90 0.04, Ks 0.8 - F90, Kd 0.15.
	neutral: (color) => {
		const f90 = 0.04;
		const startCompression = 0.8 - f90;
		const desaturation = 0.15;
		const minimum = System.Math.min(color[0], color[1], color[2]);
		const offset = minimum <= 2 * f90 ? minimum - minimum * minimum / (4 * f90) : f90;
		const shifted = color.map((value) => value - offset);
		const peak = System.Math.max(shifted[0], shifted[1], shifted[2]);
		if (peak <= startCompression) {
			return shifted;
		}
		const newPeak = 1 - (1 - startCompression) * (1 - startCompression) / (peak + 1 - 2 * startCompression);
		const g = 1 / (desaturation * (peak - newPeak) + 1);
		return shifted.map((value) => value * newPeak / peak * g + newPeak * (1 - g));
	},
	hable: (color, whitePoint) => {
		const curve = (value) => ((value * (0.15 * value + 0.10 * 0.50) + 0.20 * 0.02) / (value * (0.15 * value + 0.50) + 0.20 * 0.30)) - 0.02 / 0.30;
		return color.map((value) => System.Math.min(1, System.Math.max(0, curve(2 * value) / curve(whitePoint))));
	},
	reinhard: (color, whitePoint) => color.map((value) => System.Math.min(1, value * (1 + value / (whitePoint * whitePoint)) / (1 + value))),
	linear: (color) => color.map((value) => System.Math.min(1, System.Math.max(0, value))),
};
const encodeGamma = (value) => System.Math.round(System.Math.pow(value, 1 / 2.2) * 255);
const encodeLinear = (value) => System.Math.round((value <= 0.0031308 ? value * 12.92 : 1.055 * System.Math.pow(value, 1 / 2.4) - 0.055) * 255);
const curveReport = [];
for (const [curveCaptures, encode, label] of [[captures.curve, encodeGamma, "감마"], [captures.linearCurve, encodeLinear, "선형"]]) {
	check(curveCaptures.error === 0, label + " 곡선 GL 오류 없음 (" + curveCaptures.error + ")");
	check(curveCaptures.isFloatColor, label + " 곡선 시험은 실수 판");
	for (const [name, toneMapping, whitePoint] of [["aces", "aces", 0], ["neutral", "neutral", 0], ["hable", "hable", 11.2], ["hableWhite6", "hable", 6], ["reinhard", "reinhard", 4], ["reinhardWhite2", "reinhard", 2], ["linear", "linear", 0]]) {
		const capture = curveCaptures[name];
		check(capture.whitePoint === whitePoint, label + " " + name + " 흰 점 " + capture.whitePoint + " = " + whitePoint);
		let maximumDifference = 0;
		for (let inputIndex = 0; inputIndex < curveInputList.length; ++inputIndex) {
			const expected = curveTable[toneMapping](curveInputList[inputIndex], whitePoint).map(encode);
			const actual = capture.valueList[inputIndex];
			for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
				const difference = System.Math.abs(expected[channelIndex] - actual[channelIndex]);
				maximumDifference = System.Math.max(maximumDifference, difference);
				check(difference <= 1, label + " " + name + " 입력 " + curveInputList[inputIndex] + " 의 채널 " + channelIndex + ": 출력 " + actual[channelIndex] + ", 식 " + expected[channelIndex]);
			}
		}
		curveReport.push(label + " " + name + " " + maximumDifference);
	}
}
// 흰 점 2 의 reinhard 는 입력 2 이상이 흰색이다. (Reinhard 2002: Lwhite 는 흰색이 되는 가장 작은 휘도)
check(captures.curve.reinhardWhite2.valueList[3].every((value) => value === 255), "reinhard 흰 점 2 에서 입력 4 는 255");
// neutral 은 0.08 ~ 0.8 의 색을 0.04 빼고 그대로 낸다. (입력 0.5 → 0.46)
check(captures.curve.neutral.valueList[1][0] === encodeGamma(0.46), "neutral 입력 0.5 는 0.46 (" + captures.curve.neutral.valueList[1][0] + ")");
console.log("  곡선 식과의 최대 차이: " + curveReport.join(", "));
console.log("툰 색 표와 톤매핑 곡선 크롬 시험 통과 (" + checkCount + " 검사)");
