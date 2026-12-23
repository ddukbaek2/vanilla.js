//==============================================================================
// 텍스처 스트리밍의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/texturestreamingchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 256 x 256 캔버스에 툰 렌더러로 상자를 그린다. 러스트 판 시험(src/graphics3d/texturestreamingtests.rs)과 같은 장면, 같은 기준이다.
// - 단계마다 색이 다른 텍스처로 지금 화면에 나온 단계를 본다. 처음 프레임부터 그려지고, 프레임마다 정한 바이트를 넘지 않고 올리고, 다 올리면 보통 텍스처와 같은 화면이다.
// - 여러 텍스처가 예산 안에 들고, 멀어지면 놓고 다가오면 올리고, 우선 순위와 못 박은 단계와 품질의 해상도 한계를 따른다.
// - GPU 메모리 셈이 든 단계만큼만 늘고, 지우면 처음으로 돌아온다. 압축 텍스처(BC1), 두 채널 노멀 맵, 비동기 짓기, 인스턴스, 그림자 패스, 자동 인스턴싱을 본다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>texturestreaming</title><body></body>");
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

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 를 모아 돌려준다)
//==============================================================================
async function runPageTest() {
	const { ToonRenderer, ToonDrawQueue, MeshBuilder, createBoxGeometry, createSphereGeometry, Matrix4, Vector3, Camera3D, ColorSpace, CompressedTexture, GpuMemoryTracker, ShadowMap, QualitySettings, QualityItem, QualityLevel, TextureStreaming, LitMaterial, UnlitMaterial } = await import("/import.js");
	const { buildKtx2, buildSolidBlock, buildSolidLevels, readSolidColor } = await import("/tests/core/compressedtexturefiles.mjs");
	const SIZE = 256;
	const resultList = [];
	const noteList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const canvas = document.createElement("canvas");
	canvas.width = SIZE;
	canvas.height = SIZE;
	const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
	const tracker = GpuMemoryTracker.attach(gl);
	const readTextureBytes = () => tracker.readUsage().kindTable.texture.bytes;
	const renderer = new ToonRenderer(gl, { colorSpace: ColorSpace.gamma });
	renderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
	const streaming = renderer.getTextureStreaming();
	check(streaming instanceof TextureStreaming && streaming.getMemoryBudget() === 512 * 1024 * 1024 && streaming.getUploadBytesPerFrame() === 4 * 1024 * 1024 && !streaming.isUnusedLevelDiscarded() && streaming.getMipmapBias() === 0, "기본값");
	const builder = new MeshBuilder();
	builder.addPart(createBoxGeometry(2, 2, 2), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
	const boxMesh = renderer.createMesh(builder.readArrays());

	// 상자를 카메라에서 distance 만큼 떨어뜨려 그린다. (drawList 는 [텍스처, 거리, x 자리])
	const drawFrame = (drawList, target = renderer) => {
		gl.clearColor(0.25, 0.375, 0.5, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		target.beginFrameWithMatrices(Matrix4.createIdentity(), Matrix4.createPerspective(1, 1, 0.1, 500));
		for (const [texture, distance, x] of drawList) {
			target.drawMesh(boxMesh, Matrix4.createTranslation(x, 0, -distance), { baseColorTexture: texture, hasOutline: false });
		}
		target.endFrame();
	};
	const readPixels = () => {
		const pixels = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const readCenter = () => Array.from(readPixels().slice((SIZE * SIZE / 2 + SIZE / 2) * 4, (SIZE * SIZE / 2 + SIZE / 2) * 4 + 3));
	const readMaximumDifference = (first, second) => first.reduce((maximum, value, index) => Math.max(maximum, Math.abs(value - second[index])), 0);
	const readMeanDifference = (first, second) => first.reduce((sum, value, index) => sum + Math.abs(value - second[index]), 0) / first.length;
	const drawFrames = (count, drawList) => {
		for (let frame = 0; frame < count; ++frame) {
			drawFrame(drawList);
		}
	};

	// 보통 그림. (512 x 512, 부드러운 무늬에 잔 점, 온 사슬 1398100 바이트)
	const buildPattern = (size, seed) => {
		const data = new Uint8Array(size * size * 4);
		for (let y = 0; y < size; ++y) {
			for (let x = 0; x < size; ++x) {
				const offset = (y * size + x) * 4;
				const isDot = (x * 7 + y * 13 + seed) % 11 === 0;
				data[offset] = isDot ? 255 : Math.floor(x * 256 / size);
				data[offset + 1] = isDot ? 255 : Math.floor(y * 256 / size);
				data[offset + 2] = isDot ? 255 : (seed * 60) % 256;
				data[offset + 3] = 255;
			}
		}
		return { width: size, height: size, data: data };
	};
	const pattern = buildPattern(512, 1);
	const plainTexture = renderer.createTexture(pattern);
	drawFrame([[plainTexture, 1.6, 0]]);
	const plainPixels = readPixels();
	const beforeBytes = readTextureBytes();
	const streamedTexture = renderer.createTexture(pattern, { isStreamed: true });
	const TAIL_BYTES = (64 * 64 + 32 * 32 + 16 * 16 + 8 * 8 + 4 * 4 + 2 * 2 + 1) * 4;
	check(streaming.isStreamedTexture(streamedTexture) && !streaming.isStreamedTexture(plainTexture) && streaming.getLevelCount(streamedTexture) === 10 && streaming.getResidentLevel(streamedTexture) === 3 && streaming.getTextureCount() === 1, "작은 단계만 든 채 돌려준다");
	check(readTextureBytes() - beforeBytes === TAIL_BYTES && streaming.getResidentByteCount() === TAIL_BYTES, "처음 메모리는 작은 단계뿐 " + (readTextureBytes() - beforeBytes));
	streaming.setUploadBytesPerFrame(100000);
	drawFrame([[streamedTexture, 1.6, 0]]);
	const firstPixels = readPixels();
	const firstDifference = readMeanDifference(firstPixels, plainPixels);
	check(firstDifference < 16 && readMeanDifference(firstPixels, new Uint8Array(firstPixels.length).fill(255)) > 30, "처음 프레임부터 흐리게 그려진다 (보통 텍스처와 평균 차이 " + firstDifference.toFixed(2) + ")");
	const uploadList = [];
	const levelList = [];
	let isMemoryExact = true;
	for (let frame = 0; frame < 40; ++frame) {
		drawFrame([[streamedTexture, 1.6, 0]]);
		uploadList.push(streaming.getLastFrameUploadByteCount());
		levelList.push(streaming.getResidentLevel(streamedTexture));
		isMemoryExact = isMemoryExact && readTextureBytes() - beforeBytes === streaming.getResidentByteCount() + streaming.getPendingByteCount();
	}
	noteList.push("프레임마다 올린 바이트 " + uploadList.slice(0, 20).join(" ") + ", 든 단계 " + levelList.slice(0, 20).join(" "));
	check(uploadList.every((byteCount) => byteCount <= 100000) && uploadList.filter((byteCount) => byteCount > 50000).length >= 14, "프레임마다 정한 바이트를 넘지 않는다");
	check(levelList.every((level, index) => index === 0 || level <= levelList[index - 1]) && levelList[39] === 0 && levelList[0] > 0, "단계가 차례로 고와진다");
	check(isMemoryExact, "GPU 메모리 셈이 든 단계와 짓는 것의 합과 같다");
	const finalDifference = readMaximumDifference(readPixels(), plainPixels);
	check(finalDifference === 0 && uploadList[39] === 0, "다 올리면 보통 텍스처와 같은 화면이고 더 올리지 않는다 (가장 큰 차이 " + finalDifference + ")");
	check(streaming.getCurrentTexture(streamedTexture) !== streamedTexture && streaming.getCurrentTexture(plainTexture) === plainTexture && gl.isTexture(streaming.getCurrentTexture(streamedTexture)), "지금 텍스처를 준다");
	streaming.setUploadBytesPerFrame(100);
	streaming.setUnusedLevelDiscarded(true);
	drawFrames(9, []);
	check(streaming.getResidentLevel(streamedTexture) === 3 && readTextureBytes() - beforeBytes === TAIL_BYTES, "안 보이면 놓는다 (바로 놓기)");
	drawFrames(3, [[streamedTexture, 1.6, 0]]);
	check(streaming.getLastFrameUploadByteCount() === 512 && streaming.getPendingByteCount() > 0, "한 줄이 한도보다 커도 한 줄씩은 나아간다 " + streaming.getLastFrameUploadByteCount());
	renderer.deleteTexture(streamedTexture);
	check(readTextureBytes() === beforeBytes && streaming.getTextureCount() === 0 && streaming.getResidentByteCount() === 0 && streaming.getPendingByteCount() === 0, "지우면 짓던 것까지 사라진다");
	streaming.setUnusedLevelDiscarded(false);
	streaming.setUploadBytesPerFrame(0);
	check(streaming.getUploadBytesPerFrame() === Infinity, "0 이면 나누지 않는다");

	// 단계마다 색이 다른 압축 텍스처. (BC1 512 x 512, 0 빨강 1 초록 2 파랑 3 부터 하양)
	const levelColorList = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255]];
	const isBlockSupported = CompressedTexture.isFormatSupported(gl, "bc1Rgb");
	check(isBlockSupported, "이 기기가 BC1 을 받는다");
	const colorFile = await CompressedTexture.createFromBytes(buildKtx2("bc1Rgb", 512, 512, buildSolidLevels("bc1Rgb", 512, 512, levelColorList)));
	const readShownLevel = () => {
		const [red, green, blue] = readCenter();
		if (red > 150 && green > 150 && blue > 150) {
			return 3;
		}
		return red > green && red > blue ? 0 : (green > blue ? 1 : 2);
	};
	const colorTexture = renderer.createCompressedTexture(colorFile, { isStreamed: true });
	drawFrame([[colorTexture, 2, 0]]);
	check(readShownLevel() === 3 && streaming.getResidentLevel(colorTexture) === 3, "압축 텍스처도 처음 프레임에 작은 단계가 나온다");
	drawFrame([[colorTexture, 2, 0]]);
	check(readShownLevel() === 0 && streaming.getResidentLevel(colorTexture) === 0, "한도가 없으면 다음 프레임에 가장 큰 단계가 나온다");
	const COLOR_TAIL_BYTES = (16 * 16 + 8 * 8 + 4 * 4 + 2 * 2 + 1 + 1 + 1) * 8;
	const COLOR_BYTES = (128 * 128 + 64 * 64 + 32 * 32) * 8 + COLOR_TAIL_BYTES;
	check(streaming.getResidentByteCount() === COLOR_BYTES + COLOR_TAIL_BYTES && readTextureBytes() - beforeBytes === COLOR_BYTES + COLOR_TAIL_BYTES, "압축 텍스처의 메모리는 블록 수로 센다 " + streaming.getResidentByteCount());

	// 화면 크기와 바라는 단계. (멀수록 거칠게, 한 단계마다 두 배 멀다)
	const desiredList = [];
	for (const distance of [2, 12, 23, 45, 90]) {
		drawFrames(10, [[colorTexture, distance, 0]]);
		desiredList.push(streaming.getDesiredLevel(colorTexture));
	}
	check(desiredList.join() === "0,1,2,3,3", "거리마다 바라는 단계 " + desiredList.join());
	check(streaming.getResidentLevel(colorTexture) === 0, "예산이 남으면 든 것을 놓지 않는다");
	streaming.setMipmapBias(-1);
	drawFrames(10, [[colorTexture, 23, 0]]);
	check(streaming.getDesiredLevel(colorTexture) === 1 && streaming.getMipmapBias() === -1, "단계 옮김");
	streaming.setMipmapBias(0);

	// 예산: 텍스처 넷이 하나 반 값의 예산을 나눈다. 가까운 것이 고운 단계를 가진다.
	const textureList = [colorTexture];
	for (let index = 0; index < 3; ++index) {
		textureList.push(renderer.createCompressedTexture(colorFile, { isStreamed: true }));
	}
	const BUDGET = Math.floor(COLOR_BYTES * 1.6);
	streaming.setMemoryBudget(BUDGET);
	const drawNearest = (nearestIndex) => textureList.map((texture, index) => [texture, index === nearestIndex ? 3 : 14 + index, (index - 1.5) * 0.3]);
	streaming.setUploadBytesPerFrame(60000);
	let maximumResidentByteCount = 0;
	const historyList = [];
	for (const nearestIndex of [0, 2, 1]) {
		for (let frame = 0; frame < 40; ++frame) {
			drawFrame(drawNearest(nearestIndex));
			if (historyList.length > 0 || frame > 10) {
				maximumResidentByteCount = Math.max(maximumResidentByteCount, streaming.getResidentByteCount());
			}
		}
		historyList.push(textureList.map((texture) => streaming.getResidentLevel(texture)).join(""));
	}
	noteList.push("예산 " + BUDGET + ", 가장 많이 든 바이트 " + maximumResidentByteCount + ", 가까운 것 0 2 1 일 때 든 단계 " + historyList.join(" "));
	check(maximumResidentByteCount <= BUDGET, "든 단계의 합이 예산 안에 있다");
	check(historyList[0][0] === "0" && historyList[1][2] === "0" && historyList[2][1] === "0" && historyList[1][0] !== "0" && historyList[2][2] !== "0", "다가온 것을 올리고 멀어진 것을 놓는다 " + historyList.join(" "));
	const settledLevels = historyList[2];
	drawFrames(20, drawNearest(1));
	check(textureList.map((texture) => streaming.getResidentLevel(texture)).join("") === settledLevels && streaming.getLastFrameUploadByteCount() === 0, "자리를 잡으면 더 올리지 않는다");

	// 우선 순위와 못 박은 단계.
	const drawSame = textureList.map((texture, index) => [texture, 5, (index - 1.5) * 0.3]);
	streaming.setTexturePriority(textureList[3], 4);
	drawFrames(60, drawSame);
	check(streaming.getTexturePriority(textureList[3]) === 4 && streaming.getResidentLevel(textureList[3]) === 0 && [0, 1, 2].every((index) => streaming.getResidentLevel(textureList[index]) > 0), "우선 순위가 높은 것이 고운 단계를 가진다 " + textureList.map((texture) => streaming.getResidentLevel(texture)).join(""));
	streaming.setTexturePriority(textureList[3], 0);
	streaming.setMemoryBudget(COLOR_BYTES * 8);
	drawFrames(30, []);
	streaming.setRequestedLevel(textureList[1], 1);
	streaming.setMemoryBudget(COLOR_TAIL_BYTES);
	drawFrames(30, []);
	check(textureList.every((texture) => streaming.getResidentLevel(texture) === 3), "예산이 가장 작은 단계보다 적으면 가장 작은 단계만 남는다");
	streaming.setMemoryBudget(COLOR_BYTES * 8);
	drawFrames(30, []);
	check(streaming.getRequestedLevel(textureList[1]) === 1 && textureList.map((texture) => streaming.getResidentLevel(texture)).join("") === "3133", "못 박은 단계는 보이지 않아도 올린다 " + textureList.map((texture) => streaming.getResidentLevel(texture)).join(""));
	streaming.setRequestedLevel(textureList[1], null);
	streaming.reportScreenHeight(textureList[0], 200);
	drawFrame([]);
	drawFrames(8, []);
	check(streaming.getResidentLevel(textureList[0]) === 0, "게임이 직접 알린 화면 높이로도 올린다");
	for (const texture of textureList) {
		renderer.deleteTexture(texture);
	}
	check(readTextureBytes() === beforeBytes, "모두 지우면 처음 메모리다");
	streaming.setMemoryBudget(512 * 1024 * 1024);
	streaming.setUploadBytesPerFrame(0);

	// 품질의 해상도 한계. (2 면 2 단계보다 고운 것은 올리지 않고, 이미 든 것은 바로 감추고 놓는다)
	const qualitySettings = new QualitySettings(QualityLevel.medium, null, gl);
	globalThis.vanillaEngine = { getQualitySettings: () => qualitySettings, isCaptureTimeStepFixed: () => false };
	const limitedTexture = renderer.createCompressedTexture(colorFile, { isStreamed: true });
	drawFrames(3, [[limitedTexture, 2, 0]]);
	const fullLevel = readShownLevel();
	streaming.setUploadBytesPerFrame(8);
	qualitySettings.setValue(QualityItem.textureMipmapLimit, 2);
	drawFrame([[limitedTexture, 2, 0]]);
	const hiddenLevel = readShownLevel();
	const hiddenResidentLevel = streaming.getResidentLevel(limitedTexture);
	streaming.setUploadBytesPerFrame(0);
	drawFrames(2, [[limitedTexture, 2, 0]]);
	check(fullLevel === 0 && hiddenLevel === 2 && hiddenResidentLevel === 0, "한계를 올리면 놓기 전에도 거친 단계가 나온다 " + fullLevel + hiddenLevel + hiddenResidentLevel);
	check(streaming.getResidentLevel(limitedTexture) === 2 && readShownLevel() === 2 && streaming.getDesiredLevel(limitedTexture) === 2, "한계보다 고운 단계를 놓는다");
	qualitySettings.setValue(QualityItem.textureMipmapLimit, 0);
	drawFrames(3, [[limitedTexture, 2, 0]]);
	check(streaming.getResidentLevel(limitedTexture) === 0 && readShownLevel() === 0, "한계를 내리면 다시 올린다");
	renderer.deleteTexture(limitedTexture);
	delete globalThis.vanillaEngine;

	// 그림자 패스는 세지 않고, 인스턴스와 그리기 줄은 센다.
	const instanceTexture = renderer.createCompressedTexture(colorFile, { isStreamed: true });
	const shadowMap = new ShadowMap(gl, 128);
	shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, -1, 0), 3, 0.5, 20);
	for (let frame = 0; frame < 3; ++frame) {
		renderer.beginShadowPass(shadowMap);
		renderer.drawMesh(boxMesh, Matrix4.createIdentity(), { baseColorTexture: instanceTexture, alphaCutoff: 0.5 });
		renderer.endShadowPass();
		drawFrame([]);
	}
	check(streaming.getDesiredLevel(instanceTexture) === 3, "그림자 패스는 화면 크기로 세지 않는다");
	const drawWith = (drawCallback) => {
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		renderer.beginFrameWithMatrices(Matrix4.createIdentity(), Matrix4.createPerspective(1, 1, 0.1, 500));
		drawCallback();
		renderer.endFrame();
	};
	const instanceList = [{ modelMatrix: Matrix4.createTranslation(0, 0, -90) }, { modelMatrix: Matrix4.createTranslation(0, 0, -23) }];
	for (let frame = 0; frame < 2; ++frame) {
		drawWith(() => renderer.drawMeshInstanced(boxMesh, instanceList, { baseColorTexture: instanceTexture, hasOutline: false }));
	}
	check(streaming.getDesiredLevel(instanceTexture) === 2, "인스턴스는 가장 크게 보이는 것으로 센다 " + streaming.getDesiredLevel(instanceTexture));
	const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
	const instanceMatrixData = new Float32Array(32);
	instanceMatrixData.set(Matrix4.createTranslation(-1, 0, -12).getElements(), 0);
	instanceMatrixData.set(Matrix4.createTranslation(1, 0, -12).getElements(), 16);
	const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, instanceMatrixData);
	drawFrames(9, []);
	for (let frame = 0; frame < 2; ++frame) {
		drawWith(() => renderer.drawMeshInstanceBuffer(boxMesh, instanceBuffer, 2, { baseColorTexture: instanceTexture, hasOutline: false }));
	}
	check(streaming.getDesiredLevel(instanceTexture) === 1, "영구 인스턴스 버퍼는 가장 가까운 자리로 센다 " + streaming.getDesiredLevel(instanceTexture));
	drawFrames(9, []);
	const queue = new ToonDrawQueue();
	const camera = new Camera3D();
	camera.setPerspective(1, 0.1, 500);
	camera.lookAt(Vector3.create(0, 0, 0), Vector3.create(0, 0, -1), Vector3.create(0, 1, 0));
	for (let frame = 0; frame < 2; ++frame) {
		queue.clear();
		for (let index = 0; index < 4; ++index) {
			queue.addMesh(boxMesh, Matrix4.createTranslation(index - 1.5, 0, -12), { baseColorTexture: instanceTexture, hasOutline: false });
		}
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		queue.draw(renderer, camera);
	}
	check(streaming.getDesiredLevel(instanceTexture) === 1, "그리기 줄이 묶은 것도 센다 " + streaming.getDesiredLevel(instanceTexture));
	drawFrames(9, []);
	for (let frame = 0; frame < 2; ++frame) {
		drawWith(() => renderer.drawMesh(boxMesh, Matrix4.createTranslation(0, 0, -23), { baseColorTexture: instanceTexture, uvTransform: [0, 0, 0.5, 0.5], hasOutline: false }));
	}
	check(streaming.getDesiredLevel(instanceTexture) === 1, "텍스처의 반만 쓰면 한 단계 곱게 " + streaming.getDesiredLevel(instanceTexture));
	// 셰이더를 든 재질(Lit, Unlit)의 텍스처도 지금 든 단계로 묶이고 화면 크기로 센다.
	const unlitMaterial = new UnlitMaterial({ name: "streamedUnlit", baseColorTexture: instanceTexture });
	const litMaterial = new LitMaterial(gl);
	litMaterial.setBaseColorTexture(instanceTexture);
	for (const material of [unlitMaterial, litMaterial]) {
		drawFrames(9, []);
		for (let frame = 0; frame < 3; ++frame) {
			drawWith(() => renderer.drawMesh(boxMesh, Matrix4.createTranslation(0, 0, -12), { material: material }));
		}
		check(streaming.getDesiredLevel(instanceTexture) === 1, "재질이 든 스트리밍 텍스처도 센다 " + material.constructor.name + " " + streaming.getDesiredLevel(instanceTexture));
	}
	for (const material of [unlitMaterial, litMaterial]) {
		for (let frame = 0; frame < 3; ++frame) {
			drawWith(() => renderer.drawMesh(boxMesh, Matrix4.createTranslation(0, 0, -2), { material: material }));
		}
		check(streaming.getResidentLevel(instanceTexture) === 0 && readShownLevel() === 0, "재질로 가까이 그리면 가장 고운 단계가 나온다 " + material.constructor.name + " " + readShownLevel());
	}
	renderer.deleteTexture(instanceTexture);

	// 두 채널 노멀 맵과 선형 색 공간, 비동기 짓기, 작은 텍스처, 밉맵 끔, 너비와 높이가 4 의 배수가 아닌 단계.
	if (CompressedTexture.isFormatSupported(gl, "bc5")) {
		const normalFile = await CompressedTexture.createFromBytes(buildKtx2("bc5", 128, 128, buildSolidLevels("bc5", 128, 128, new Array(8).fill([191, 128, 0, 255]))));
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(0.8, 32, 16), Matrix4.createTranslation(0, 0, -3), "#ffffff", { hasOutline: false });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		const plainNormal = renderer.createCompressedTexture(normalFile, { isColorData: false });
		const streamedNormal = renderer.createCompressedTexture(normalFile, { isColorData: false, isStreamed: true });
		renderer.setLight([0.3, -0.5, -0.8], [1, 1, 1], [0.2, 0.2, 0.2], [0.1, 0.1, 0.1]);
		const drawNormal = (texture) => {
			drawWith(() => renderer.drawMesh(sphereMesh, Matrix4.createIdentity(), { normalTexture: texture, hasOutline: false }));
			return readPixels();
		};
		const normalPixels = drawNormal(plainNormal);
		check(streaming.isStreamedTexture(streamedNormal) && readMaximumDifference(drawNormal(streamedNormal), normalPixels) === 0 && readMaximumDifference(drawNormal(streamedNormal), normalPixels) === 0 && streaming.getResidentLevel(streamedNormal) === 0 && readMaximumDifference(drawNormal(null), normalPixels) > 20, "두 채널 노멀 맵은 어느 단계에서나 z 를 되살린다");
		renderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
	}
	const linearRenderer = new ToonRenderer(gl, { colorSpace: ColorSpace.linear });
	linearRenderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
	const linearPlain = linearRenderer.createTexture(pattern);
	const linearStreamed = linearRenderer.createTexture(pattern, { isStreamed: true });
	drawFrame([[linearPlain, 9, 0]], linearRenderer);
	const linearPixels = readPixels();
	for (let frame = 0; frame < 3; ++frame) {
		drawFrame([[linearStreamed, 9, 0]], linearRenderer);
	}
	const linearDifference = readMaximumDifference(readPixels(), linearPixels);
	noteList.push("선형 색 공간에서 줄여 그린 것과 보통 텍스처(GPU 가 지은 밉맵)의 가장 큰 차이 " + linearDifference + ", 든 단계 " + linearRenderer.getTextureStreaming().getResidentLevel(linearStreamed));
	check(linearDifference <= 3 && linearRenderer.getTextureStreaming().getResidentLevel(linearStreamed) === 1, "선형 색 공간의 밉 단계가 보통 텍스처와 같다 (가장 큰 차이 " + linearDifference + ")");
	// 선형으로 풀어 평균 낸다. (흰 화소와 검은 화소가 반씩이면 sRGB 로 188, 바이트 그대로의 평균은 128)
	const checkerData = new Uint8Array(512 * 512 * 4);
	for (let index = 0; index < 512 * 512; ++index) {
		checkerData.set((index % 512 + Math.floor(index / 512)) % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255], index * 4);
	}
	const checkerTexture = linearRenderer.createTexture({ width: 512, height: 512, data: checkerData }, { isStreamed: true });
	for (let frame = 0; frame < 3; ++frame) {
		drawFrame([[checkerTexture, 9, 0]], linearRenderer);
	}
	check(Math.abs(readCenter()[0] - 188) <= 3, "선형 색 공간의 밉 단계는 선형 평균이다 " + readCenter()[0]);
	linearRenderer.destroy();
	check(linearRenderer !== null && !gl.isTexture(linearStreamed), "렌더러를 지우면 스트리밍 텍스처도 지운다");

	const patternCanvas = new OffscreenCanvas(512, 512);
	patternCanvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pattern.data), 512, 512), 0, 0);
	const patternBlob = await patternCanvas.convertToBlob({ type: "image/png" });
	const asyncTexture = await renderer.createTextureAsync(patternBlob, { isStreamed: true });
	drawFrames(3, [[asyncTexture, 1.6, 0]]);
	check(streaming.isStreamedTexture(asyncTexture) && streaming.getResidentLevel(asyncTexture) === 0 && readMaximumDifference(readPixels(), plainPixels) === 0, "그림 파일을 비동기로 읽어도 같다");
	renderer.deleteTexture(asyncTexture);
	const asyncCompressed = await renderer.createTextureAsync(buildKtx2("bc1Rgb", 512, 512, buildSolidLevels("bc1Rgb", 512, 512, levelColorList)), { isStreamed: true });
	check(streaming.isStreamedTexture(asyncCompressed), "KTX2 바이트도 스트리밍으로 짓는다");
	renderer.deleteTexture(asyncCompressed);
	const smallTexture = renderer.createTexture(buildPattern(64, 2), { isStreamed: true });
	const unmippedTexture = renderer.createTexture(pattern, { isStreamed: true, isMipmapped: false });
	check(!streaming.isStreamedTexture(smallTexture) && !streaming.isStreamedTexture(unmippedTexture), "작거나 밉맵이 없으면 보통 텍스처다");
	renderer.deleteTexture(smallTexture);
	renderer.deleteTexture(unmippedTexture);
	const oddFile = await CompressedTexture.createFromBytes(buildKtx2("bc1Rgb", 520, 264, buildSolidLevels("bc1Rgb", 520, 264, levelColorList)));
	const oddTexture = renderer.createCompressedTexture(oddFile, { isStreamed: true });
	drawFrame([[oddTexture, 2, 0]]);
	const oddFirstLevel = streaming.getResidentLevel(oddTexture);
	drawFrames(2, [[oddTexture, 2, 0]]);
	check(oddFirstLevel === 4 && streaming.getResidentLevel(oddTexture) === 0 && readShownLevel() === 0, "맨 위가 4 의 배수인 단계에서만 자른다 " + oddFirstLevel);
	renderer.deleteTexture(oddTexture);
	const errorCode = gl.getError();
	check(errorCode === 0, "GL 오류가 없다 " + errorCode);
	return { resultList: resultList, noteList: noteList };
}

const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
try {
	const page = await browser.newPage();
	const errorList = [];
	page.on("pageerror", (error) => errorList.push(String(error)));
	page.on("console", (message) => {
		if (message.type() === "error") {
			errorList.push(message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	const { resultList, noteList } = await page.evaluate(runPageTest);
	noteList.forEach((note) => console.log(note));
	resultList.filter((result) => !result.isPassed).forEach((result) => console.log("실패:", result.message));
	for (const result of resultList) {
		check(result.isPassed, result.message);
	}
	const unexpectedErrorList = errorList.filter((message) => !message.includes("404"));
	check(unexpectedErrorList.length === 0, "페이지 오류 없음 " + unexpectedErrorList.join(" / "));
}
finally {
	await browser.close();
	server.close();
}
finish("texturestreamingchrome");
