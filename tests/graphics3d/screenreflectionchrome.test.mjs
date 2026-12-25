//==============================================================================
// 후처리의 화면 공간 반사(PostProcessStack.setScreenReflection) 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/screenreflectionchrome.test.mjs [--print])
// - 헤드리스 크롬(창을 띄우지 않는다)에서 128 x 128 판에 빛을 받지 않는 색 상자와 거울 바닥을 LDR 길로 그려 화소로 잰다. 러스트 판 시험(src/graphics3d/screenreflectiontests.rs)과 같은 장면, 같은 기준이다.
// - 손셈: 카메라가 높이 1 에서 수평을 보고(화각의 반의 탄젠트 0.5) 바닥이 y = 0 이면, 점 (x, y, z) 의 거울상은 (x, -y, z) 를 그대로 투영한 자리에 비친다. 앞면이 거리 4 인 너비 1, 높이 1 의 상자는 화면 x 48 ~ 80, 아래 32 줄에 비친다.
// - 끔: 건 적 없음, null, 켰다 끔, 길이 0, 반사하는 그리기 없음, 세기 0 이 바이트까지 같고 GL 부름 수도 같다.
// - 자리와 세기: 상자의 색이 그 자리에만 비치고, 세기 0, 0.5, 1 이 손셈과 같다. 화면 끝에서는 smoothstep 만큼 옅어지고, 광선 길이의 반부터 옅어진다. 계단 수를 주면 밝기가 그 단 수로 끊긴다.
// - 두께: 앞에 뜬 판의 뒤로 지나가는 광선은 두께 밖이면 맞지 않고, 두께를 크게 주면 맞는다.
// - LitMaterial: 금속과 거칠기로 정한 반사율과 덮는 몫이 식과 같다. 비친 자리에서는 환경 반사가 빠지고 확산 빛이 남아 두 번 비치지 않는다. 거칠면 흐리고, maximumRoughness 에서 사라진다.
// - LitMaterial 의 텍스처: 고른 텍스처는 같은 값의 팩터와 같다. 거칠기, 금속, 바탕색 텍스처가 반씩 다르면 반씩 다르게 비치고, 거칠어 비추지 않는 쪽은 켜지 않은 화면과 같다. 세기를 준 그리기는 흐림만 따른다. 같은 모형도 재질마다 제 텍스처를 읽는다.
// - 함께 켠 것: 비치는 그리기, 후처리 뒤 그리기, 판에 없는 앞의 것, 화면 바깥선, 안개, 라이트맵, 알파 출력, 스텐실이 있는 판, 멀티샘플, 해상도 배율, 화면 사각형, 카메라 상대 렌더링, 직교 투영, 인스턴스, LOD 교차 페이드.
// - 미리 지으면 첫 프레임에 새로 짓는 프로그램이 없다. 노멀과 깊이의 판이 없으면 그리지 않고 한 번만 알린다. 품질 항목 셋을 따른다. GL 상태가 돌아오고 GL 오류가 없다.
// - 두 엔진이 같은 값을 내는지는 빛을 받는 장면(HDR, ACES)의 정한 자리 색을 표(PROBE_TABLE)와 견준다.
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
// 정한 자리의 색. (꼴마다 [바닥에 비친 상자의 앞면, 그 왼쪽 끝 가까이, 바닥에 비친 금속 공 둘, 비친 것이 없는 바닥, 금속 공에 비친 바닥], 두 엔진이 같은 표)
const PROBE_TABLE = {
	"온 해상도": [[218, 165, 128, 255], [218, 165, 128, 255], [166, 160, 155, 255], [174, 170, 165, 255], [110, 140, 170, 255], [111, 125, 122, 255]],
	"기본값": [[218, 165, 128, 255], [218, 165, 128, 255], [166, 160, 155, 255], [174, 170, 165, 255], [110, 140, 170, 255], [111, 125, 122, 255]],
	"계단 6": [[222, 170, 131, 255], [222, 170, 131, 255], [174, 167, 160, 255], [172, 168, 163, 255], [110, 140, 170, 255], [108, 122, 119, 255]],
	"Lit 바닥": [[182, 131, 116, 255], [185, 133, 117, 255], [120, 127, 136, 255], [123, 132, 142, 255], [55, 83, 117, 255], [56, 72, 76, 255]],
	"Lit 바닥과 안개": [[185, 137, 124, 255], [190, 145, 131, 255], [129, 138, 148, 255], [127, 137, 148, 255], [55, 83, 118, 255], [93, 99, 94, 255]],
};

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>screenreflection</title><body></body>");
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
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 와 꼴마다 정한 자리의 색, 잰 폭을 돌려준다)
//==============================================================================
async function runPageTest() {
	const { Graphic, RenderTarget, PostProcessStack, ToneMapping, ToonRenderer, ToonBlendMode, ScreenOutline, DrawQueue3D, DrawStage3D, MeshBuilder, LitMaterial, Lightmap, EnvironmentMap, createSphereGeometry, createBoxGeometry, Camera3D, Matrix4, Vector3, QualitySettings, QualityLevel, QualityItem } = await import("/import.js");
	const SIZE = 128;
	const resultList = [];
	const probeTable = {};
	const measureList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const canvas = document.createElement("canvas");
	canvas.width = SIZE;
	canvas.height = SIZE;
	const graphic = new Graphic(canvas, false, false);
	const gl = graphic.getWebGL2RenderingContext();
	const createCamera = (eye, target) => {
		const camera = new Camera3D();
		camera.setPerspective(2 * Math.atan(0.5), 0.1, 100);
		camera.setAspectRatio(1);
		camera.lookAt(Vector3.create(...eye), Vector3.create(...target), Vector3.create(0, 1, 0));
		return camera;
	};
	const camera = createCamera([0, 1, 4], [0, 1, 0]);
	const renderer = new ToonRenderer(gl);
	const createMesh = (geometry, color, isUnlit = true) => {
		const builder = new MeshBuilder();
		builder.addPart(geometry, Matrix4.createIdentity(), color, { hasOutline: false, isUnlit: isUnlit });
		return renderer.createMesh(builder.readArrays());
	};
	const BOX = [204, 102, 0];
	const FLOOR = [0, 0, 204];
	const boxMesh = createMesh(createBoxGeometry(1, 1, 1), "#cc6600");
	const floorMesh = createMesh(createBoxGeometry(1, 1, 1), "#0000cc");
	const output = new RenderTarget(gl, SIZE, SIZE, false);
	const readPlacement = (x, y, z, scaleX, scaleY = scaleX, scaleZ = scaleX) => {
		const matrix = Matrix4.createTranslation(x, y, z);
		matrix.multiply(Matrix4.createScale(scaleX, scaleY, scaleZ));
		return matrix;
	};
	const readOutputPixels = () => {
		output.bind();
		const pixels = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	// 담은 것을 그려 출력 판의 화소를 읽는다. (아래 줄부터 RGBA, itemList 는 [모형, 행렬, 꼴])
	const drawFrame = (postProcess, itemList, frameOptions = {}) => {
		output.bind();
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		renderer.setHdrOutput(postProcess.getUseFloatColor());
		const queue = new DrawQueue3D();
		queue.setPostProcess(postProcess);
		if (frameOptions.screenOutline !== undefined) {
			queue.setScreenOutline(frameOptions.screenOutline);
		}
		for (const [mesh, matrix, options] of itemList) {
			if (Array.isArray(matrix)) {
				queue.addMeshInstanced(mesh, matrix, options);
			}
			else {
				queue.addMesh(mesh, matrix, options);
			}
		}
		if (frameOptions.beforeOpaque !== undefined) {
			queue.addPass(DrawStage3D.beforeOpaque, frameOptions.beforeOpaque);
		}
		postProcess.begin(frameOptions.background !== undefined ? frameOptions.background : [0, 0, 0]);
		queue.draw(renderer, frameOptions.camera !== undefined ? frameOptions.camera : camera);
		postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
		return readOutputPixels();
	};
	const createPostProcess = (options = {}) => {
		const postProcess = new PostProcessStack(gl, SIZE, SIZE, { depthBits: 24, useFloatColor: false, ...options });
		postProcess.setBloom(false, 0, 1, 2);
		return postProcess;
	};
	const readPixel = (pixels, x, y) => Array.from(pixels.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4));
	const isSamePixels = (first, second) => first.every((value, index) => value === second[index]);
	const isNear = (pixel, color, tolerance = 1) => color.every((value, channel) => Math.abs(value - pixel[channel]) <= tolerance);
	const mixColor = (first, second, ratio) => first.map((value, channel) => value + (second[channel] - value) * ratio);
	const smoothstep = (minimum, maximum, value) => {
		const ratio = Math.max(0, Math.min(1, (value - minimum) / (maximum - minimum)));
		return ratio * ratio * (3 - 2 * ratio);
	};
	// 빨강이 바닥보다 오른 화소 수. (바닥에 무엇이 비친 화소)
	const readRedCount = (pixels, left = 0, bottom = 0, right = SIZE, top = SIZE) => {
		let count = 0;
		for (let y = bottom; y < top; ++y) {
			for (let x = left; x < right; ++x) {
				count += pixels[(y * SIZE + x) * 4] > 2 ? 1 : 0;
			}
		}
		return count;
	};
	const readDifferentCount = (first, second, tolerance) => {
		let count = 0;
		for (let index = 0; index < first.length; index += 4) {
			count += [0, 1, 2].some((channel) => Math.abs(first[index + channel] - second[index + channel]) > tolerance) ? 1 : 0;
		}
		return count;
	};
	const MIRROR = { isEnabled: true, resolutionScale: 1, maximumSteps: 64 };
	const floorMatrix = readPlacement(0, -0.5, 0, 40, 1, 40);
	const boxItem = [boxMesh, readPlacement(0, 0.5, -0.5, 1), {}];
	const createItemList = (floorOptions) => [[floorMesh, floorMatrix, floorOptions], boxItem];

	// 끔.
	{
		const postProcess = createPostProcess();
		const defaults = postProcess.getScreenReflection();
		check(defaults.isEnabled === false && defaults.resolutionScale === 0.5 && defaults.maximumSteps === 48 && defaults.thickness === 0.1 && defaults.maximumDistance === 10 && defaults.quantizeSteps === 0 && defaults.edgeFade === 0.1 && defaults.maximumRoughness === 0.6 && !postProcess.isScreenReflectionEnabled(), "처음 값");
		// GL 부름 수를 세며 한 프레임. (컨텍스트의 함수를 세는 것으로 감싼다)
		const drawCounted = (target, frameItemList) => {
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
			const pixels = drawFrame(target, frameItemList);
			restoreList.forEach((restore) => restore());
			return { pixels, callCount };
		};
		// 견줄 짝은 한 번도 건드리지 않은 후처리다. (그리기마다 돌려 쓰는 버퍼가 자리 잡게 몇 프레임 먼저 그린다)
		const untouchedPostProcess = createPostProcess();
		const itemList = createItemList({ screenReflection: 1 });
		const readSettledFrame = (target, frameItemList) => {
			for (let index = 0; index < 5; ++index) {
				drawCounted(target, frameItemList);
			}
			return drawCounted(target, frameItemList);
		};
		const off = readSettledFrame(untouchedPostProcess, itemList);
		check(readRedCount(off.pixels, 0, 0, SIZE, 32) === 0, "끄면 비친 것이 없음");
		postProcess.setScreenReflection(MIRROR);
		check(postProcess.isScreenReflectionEnabled() && readRedCount(drawFrame(postProcess, itemList), 0, 0, SIZE, 32) > 800, "켜면 비침");
		for (const [name, options, floorOptions] of [["null", null, { screenReflection: 1 }], ["켰다 끔", { ...MIRROR, isEnabled: false }, { screenReflection: 1 }], ["길이 0", { ...MIRROR, maximumDistance: 0 }, { screenReflection: 1 }], ["반사하는 그리기 없음", MIRROR, {}], ["세기 0", MIRROR, { screenReflection: 0 }]]) {
			postProcess.setScreenReflection(options);
			const result = readSettledFrame(postProcess, createItemList(floorOptions));
			check(isSamePixels(result.pixels, off.pixels) && result.callCount === off.callCount, "끔 (" + name + ") 이 바이트까지 같고 GL 부름 수도 같음 (" + result.callCount + ", " + off.callCount + ")");
		}
		postProcess.setScreenReflection({ isEnabled: true, resolutionScale: 9, maximumSteps: 1000, thickness: -1, maximumDistance: -1, quantizeSteps: -2, edgeFade: 3, maximumRoughness: 2 });
		const clamped = postProcess.getScreenReflection();
		check(clamped.resolutionScale === 1 && clamped.maximumSteps === 256 && clamped.thickness === 0 && clamped.maximumDistance === 0 && clamped.quantizeSteps === 0 && clamped.edgeFade === 0.5 && clamped.maximumRoughness === 1, "값 다듬기");
		postProcess.destroy();
		untouchedPostProcess.destroy();
	}

	// 자리와 세기.
	{
		const postProcess = createPostProcess();
		for (const resolutionScale of [1, 0.5]) {
			postProcess.setScreenReflection({ ...MIRROR, resolutionScale: resolutionScale });
			const pixels = drawFrame(postProcess, createItemList({ screenReflection: 1 }));
			let insideCount = 0;
			let outsideCount = 0;
			for (let y = 0; y < 58; ++y) {
				for (let x = 0; x < SIZE; ++x) {
					const color = readPixel(pixels, x, y);
					if (x >= 50 && x < 78 && y >= 2 && y < 30) {
						insideCount += isNear(color, BOX) ? 1 : 0;
					}
					else if (y < 32 && (x < 46 || x >= 82) || y >= 32 && (x < 47 || x >= 81)) {
						outsideCount += isNear(color, FLOOR) ? 0 : 1;
					}
				}
			}
			measureList.push("비친 상자의 가운데 열 (배율 " + resolutionScale + "): " + Array.from({ length: 34 }, (unused, y) => readPixel(pixels, 64, y)[0]));
			check(insideCount === 28 * 28, "셈한 자리에 상자 색 (배율 " + resolutionScale + ", " + insideCount + " / 784)");
			check(outsideCount === 0, "그 밖의 바닥에는 없음 (배율 " + resolutionScale + ", " + outsideCount + ")");
			const columnRuns = [0, 0];
			for (let index = 0; index < SIZE; ++index) {
				columnRuns[0] += readPixel(pixels, index, 16)[0] > 102 ? 1 : 0;
			}
			check(Math.abs(columnRuns[0] - 32) <= 2, "비친 너비 32 (배율 " + resolutionScale + ", " + columnRuns[0] + ")");
		}
		postProcess.setScreenReflection(MIRROR);
		for (const strength of [0.25, 0.5, 1]) {
			const pixel = readPixel(drawFrame(postProcess, createItemList({ screenReflection: strength })), 64, 12);
			const expected = mixColor(FLOOR, BOX, Math.round(strength * 255) / 255);
			check(isNear(pixel, expected), "세기 " + strength + " (" + pixel + ", 손셈 " + expected.map(Math.round) + ")");
		}
		// 계단 수. (밝기 0.456 이 네 단에서 0.5)
		postProcess.setScreenReflection({ ...MIRROR, quantizeSteps: 4 });
		const luminance = (0.2126 * BOX[0] + 0.7152 * BOX[1]) / 255;
		const quantized = BOX.map((value) => value * Math.floor(luminance * 4 + 0.5) / 4 / luminance);
		const quantizedPixel = readPixel(drawFrame(postProcess, createItemList({ screenReflection: 1 })), 64, 12);
		check(isNear(quantizedPixel, quantized), "계단 수 4 (" + quantizedPixel + ", 손셈 " + quantized.map(Math.round) + ")");
		// 밝기가 이어진 벽은 계단 수만큼의 밝기만 남는다.
		const shadeItemList = [[floorMesh, floorMatrix, { screenReflection: 1 }]];
		for (let index = 0; index < 32; ++index) {
			shadeItemList.push([createMesh(createBoxGeometry(1, 1, 1), "#" + (index * 8).toString(16).padStart(2, "0").repeat(3)), readPlacement(-1.55 + index * 0.1, 0.5, -0.5, 0.1, 1, 1), {}]);
		}
		const shadePixels = drawFrame(postProcess, shadeItemList);
		const shadeSet = new Set(Array.from({ length: 96 }, (unused, index) => readPixel(shadePixels, 16 + index, 12)).filter((color) => color[0] === color[2]).map((color) => Math.round(color[0] / 255 * 4 * 20) / 20));
		check(shadeSet.size === 5 && [0, 1, 2, 3, 4].every((value) => [...shadeSet].some((shade) => Math.abs(shade - value) <= 0.05)), "이어진 밝기가 다섯 값으로 끊김 (" + [...shadeSet] + ")");
		// 화면 끝과 광선 길이.
		const wallItem = [boxMesh, readPlacement(0, 0.5, -0.5, 30, 1, 1), {}];
		postProcess.setScreenReflection(MIRROR);
		const wallPixels = drawFrame(postProcess, [[floorMesh, floorMatrix, { screenReflection: 1 }], wallItem]);
		const edgeErrorList = [];
		for (const x of [1, 4, 8, 12, 20, 64, 116, 123, 126]) {
			const coordinate = (x + 0.5) / SIZE;
			const expected = mixColor(FLOOR, BOX, smoothstep(0, 0.1, Math.min(coordinate, 1 - coordinate)));
			edgeErrorList.push(Math.max(...readPixel(wallPixels, x, 12).slice(0, 3).map((value, channel) => Math.abs(value - expected[channel]))));
		}
		check(edgeErrorList.every((error) => error <= 2), "화면 끝에서 옅어짐 (손셈과의 차 " + edgeErrorList.map((error) => error.toFixed(1)) + ")");
		postProcess.setScreenReflection({ ...MIRROR, edgeFade: 0 });
		const sharpPixels = drawFrame(postProcess, [[floorMesh, floorMatrix, { screenReflection: 1 }], wallItem]);
		check(isNear(readPixel(sharpPixels, 0, 12), BOX) && isNear(readPixel(sharpPixels, SIZE - 1, 12), BOX), "옅어짐 0 이면 끝까지 비침");
		postProcess.setScreenReflection({ ...MIRROR, maximumDistance: 3 });
		const distancePixels = drawFrame(postProcess, createItemList({ screenReflection: 1 }));
		const distanceErrorList = [];
		for (const y of [2, 8, 14, 20, 28]) {
			const floorDistance = -1 / (((y + 0.5) / 64 - 1) * 0.5);
			const hitDistance = (4 - floorDistance) * Math.sqrt(1 + 1 / (floorDistance * floorDistance));
			const expected = mixColor(FLOOR, BOX, 1 - smoothstep(0.5, 1, hitDistance / 3));
			distanceErrorList.push(Math.max(...readPixel(distancePixels, 64, y).slice(0, 3).map((value, channel) => Math.abs(value - expected[channel]))));
		}
		check(distanceErrorList.every((error) => error <= 4), "광선 길이에서 옅어짐 (손셈과의 차 " + distanceErrorList.map((error) => error.toFixed(1)) + ")");
		// 걸음 수가 적어도 큰 상자는 제자리.
		postProcess.setScreenReflection({ ...MIRROR, maximumSteps: 8 });
		const fewPixels = drawFrame(postProcess, createItemList({ screenReflection: 1 }));
		check(isNear(readPixel(fewPixels, 64, 12), BOX) && isNear(readPixel(fewPixels, 40, 12), FLOOR), "걸음 8 에서도 상자가 비침");
		postProcess.destroy();
	}

	// 두께. (거리 2 에 뜬 얇은 판이 화면 가운데를 가리고, 그 뒤 거리 6 의 바닥에서 떠난 광선이 판의 뒤로 지나간다)
	{
		const postProcess = createPostProcess();
		const plateItem = [boxMesh, readPlacement(0, 1, 1.95, 4, 0.2, 0.1), {}];
		const plateItemList = [[floorMesh, floorMatrix, { screenReflection: 1 }], plateItem];
		postProcess.setScreenReflection({ ...MIRROR, maximumDistance: 40 });
		const thinPixels = drawFrame(postProcess, plateItemList);
		const thinPixel = readPixel(thinPixels, 64, 42);
		check(isNear(thinPixel, FLOOR), "두께 밖이면 뒤로 지나감 (" + thinPixel + ")");
		postProcess.setScreenReflection({ ...MIRROR, maximumDistance: 40, thickness: 100 });
		const thickPixel = readPixel(drawFrame(postProcess, plateItemList), 64, 42);
		check(isNear(thickPixel, BOX, 24), "두께가 크면 맞음 (" + thickPixel + ")");
		postProcess.destroy();
	}

	// LitMaterial.
	{
		const postProcess = createPostProcess();
		postProcess.setScreenReflection(MIRROR);
		renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		const whiteMesh = createMesh(createBoxGeometry(1, 1, 1), "#ffffff", false);
		const wideBoxItem = [boxMesh, readPlacement(0, 3, -0.5, 30, 6, 1), {}];
		const readFloorPixel = (materialOptions, floorOptions = {}, y = 12, reflectedItem = boxItem) => {
			const material = new LitMaterial(materialOptions);
			const pixels = drawFrame(postProcess, [[whiteMesh, floorMatrix, { ...floorOptions, material: material }], reflectedItem]);
			return readPixel(pixels, 64, y);
		};
		// 반사율 셈. (빛이 없어 바닥은 검다, 비친 것만 남는다)
		const readExpected = (baseColor, metallic, roughness, y) => {
			const fade = Math.max(0, Math.min(1, 2 - 2 * roughness / 0.6));
			const distance = -1 / (((y + 0.5) / 64 - 1) * 0.5);
			const fresnel = Math.pow(1 - 1 / Math.sqrt(1 + distance * distance), 5);
			const readByte = (value) => Math.round(value * 255) / 255;
			const reflectance = baseColor.map((value) => (0.04 + (value - 0.04) * metallic) * fade);
			const grazing = readByte(Math.max((1 - roughness) * fade, ...reflectance));
			return BOX.map((value, channel) => value * (readByte(reflectance[channel]) + (grazing - readByte(reflectance[channel])) * fresnel));
		};
		for (const [name, baseColor, metallic, roughness, y] of [["비금속", [1, 1, 1], 0, 0, 12], ["비금속, 비스듬히", [1, 1, 1], 0, 0, 28], ["물든 금속", [1, 0.5, 0.25], 1, 0, 12], ["조금 거친 금속", [0.9, 0.9, 0.9], 1, 0.4, 12]]) {
			const pixel = readFloorPixel({ baseColorFactor: baseColor, metallicFactor: metallic, roughnessFactor: roughness }, {}, y, roughness > 0 ? wideBoxItem : boxItem);
			const expected = readExpected(baseColor, metallic, roughness, y);
			measureList.push(name + ": " + pixel.slice(0, 3) + ", 손셈 " + expected.map((value) => value.toFixed(1)));
			check(isNear(pixel, expected, 2), "LitMaterial " + name + " (" + pixel + ", 손셈 " + expected.map(Math.round) + ")");
		}
		check(isNear(readFloorPixel({ metallicFactor: 1, roughnessFactor: 0.6 }), [0, 0, 0]), "maximumRoughness 에서 사라짐");
		check(isNear(readFloorPixel({ metallicFactor: 1, roughnessFactor: 0 }, { screenReflection: 0 }), [0, 0, 0]), "세기 0 을 주면 재질과 상관없이 없음");
		const givenPixel = readFloorPixel({ metallicFactor: 0, roughnessFactor: 1 }, { screenReflection: 0.5 }, 24, wideBoxItem);
		check(givenPixel[0] > 40 && givenPixel[0] <= 103, "세기를 주면 거칠기 1 인 재질에도 흐리게 비침 (" + givenPixel + ")");
		// 거칠기의 흐림. (비친 상자의 옆 모서리에서 옮겨 가는 화소 수, 상자에서 먼 줄이 가까운 줄보다 넓다)
		const readEdgeWidth = (roughness, y) => {
			const material = new LitMaterial({ metallicFactor: 1, roughnessFactor: roughness });
			const pixels = drawFrame(postProcess, [[whiteMesh, floorMatrix, { material: material }], [boxMesh, readPlacement(0, 1, -0.5, 1, 2, 1), {}]]);
			const maximumRed = readPixel(pixels, 64, y)[0];
			return Array.from({ length: 64 }, (unused, index) => readPixel(pixels, index, y)[0]).filter((value) => value > maximumRed * 0.1 && value < maximumRed * 0.9).length;
		};
		const edgeWidthList = [readEdgeWidth(0, 4), readEdgeWidth(0.3, 28), readEdgeWidth(0.3, 4)];
		measureList.push("모서리가 옮겨 가는 화소 (매끈, 거칠고 가까움, 거칠고 멂): " + edgeWidthList);
		check(edgeWidthList[0] <= 1 && edgeWidthList[2] >= 4 && edgeWidthList[2] > edgeWidthList[1], "거칠수록, 멀수록 흐림 (" + edgeWidthList + ")");
		// 환경 반사. (밝은 하늘을 비추는 금속 바닥, 상자가 비친 자리에는 하늘이 남지 않는다)
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		const createEnvironmentMap = (fillStyle) => {
			const face = document.createElement("canvas");
			face.width = 4;
			face.height = 4;
			const context = face.getContext("2d");
			context.fillStyle = fillStyle;
			context.fillRect(0, 0, 4, 4);
			return EnvironmentMap.createFromCubeImages(gl, [face, face, face, face, face, face], { resolution: 32 });
		};
		const environmentMap = createEnvironmentMap("rgb(0, 200, 0)");
		const grayEnvironmentMap = createEnvironmentMap("rgb(200, 200, 200)");
		lightEnvironment.setEnvironmentMap(environmentMap);
		const readEnvironmentFloor = (materialOptions, isDrawn, y = 12) => {
			postProcess.setScreenReflection({ ...MIRROR, isEnabled: isDrawn });
			return readFloorPixel(materialOptions, {}, y);
		};
		const mirrorOptions = { metallicFactor: 1, roughnessFactor: 0 };
		const skyPixel = readEnvironmentFloor(mirrorOptions, false);
		const metalPixel = readEnvironmentFloor(mirrorOptions, true);
		check(skyPixel[1] > 150 && isNear(metalPixel, BOX, 2), "거울 금속은 환경 반사가 상자로 다 바뀜 (하늘 " + skyPixel.slice(0, 3) + ", 상자 " + metalPixel.slice(0, 3) + ")");
		for (const y of [12, 28]) {
			const dielectricOptions = { baseColorFactor: [0, 0, 0], metallicFactor: 0, roughnessFactor: 0 };
			const offPixel = readEnvironmentFloor(dielectricOptions, false, y);
			const onPixel = readEnvironmentFloor(dielectricOptions, true, y);
			const expected = readExpected([0, 0, 0], 0, 0, y);
			check(offPixel[1] > 60 && isNear(onPixel, expected, 2), "비금속도 비친 자리에는 하늘이 남지 않음 (줄 " + y + ", 끔 " + offPixel.slice(0, 3) + ", 켬 " + onPixel.slice(0, 3) + ", 손셈 " + expected.map(Math.round) + ")");
		}
		// 확산 빛이 남는지. (HDR 판과 자르기만 하는 톤매핑으로, 켠 것 = 환경 반사를 끈 것 + 상자 x 반사율, 켜지 않은 곳은 그대로)
		const lightmap = Lightmap.createFromPixels(gl, 1, 1, new Float32Array([0.6, 0.6, 0.6, 1]));
		for (const [name, floorOptions] of [["환경 반사", {}], ["라이트맵의 반사", { lightmapIndex: 0 }]]) {
			const hdrPostProcess = new PostProcessStack(gl, SIZE, SIZE, { depthBits: 24 });
			hdrPostProcess.setBloom(false, 0, 1, 2);
			hdrPostProcess.setToneMapping(ToneMapping.linear);
			lightEnvironment.setLightmaps(name === "환경 반사" ? [] : [lightmap]);
			lightEnvironment.setEnvironmentMap(name === "환경 반사" ? grayEnvironmentMap : null); // 알파는 밝기의 몫 하나라 하늘빛의 색이 진하면 확산 빛의 색이 조금 옮겨 간다. 회색이면 정확하다.
			renderer.setLight([0.3, -1, -0.2], [0.6, 0.6, 0.6], [0.2, 0.2, 0.2], [0.2, 0.2, 0.2]);
			const material = new LitMaterial({ baseColorFactor: [0.3, 0.3, 0.3], metallicFactor: 0, roughnessFactor: 0.1 });
			const drawFloor = (isDrawn, reflectionIntensity) => {
				hdrPostProcess.setScreenReflection({ ...MIRROR, isEnabled: isDrawn });
				lightEnvironment.setReflectionIntensity(reflectionIntensity);
				return drawFrame(hdrPostProcess, [[whiteMesh, floorMatrix, { ...floorOptions, material: material }], boxItem]);
			};
			const onPixels = drawFloor(true, 1);
			const skyPixels = drawFloor(false, 1);
			const plainPixels = drawFloor(false, 0);
			lightEnvironment.setReflectionIntensity(1);
			const toLinear = (value) => Math.pow(value / 255, 2.2);
			for (const y of [12, 28]) {
				const distance = -1 / (((y + 0.5) / 64 - 1) * 0.5);
				const reflectance = 0.04 + (0.9 - 0.04) * Math.pow(1 - 1 / Math.sqrt(1 + distance * distance), 5);
				const expected = readPixel(plainPixels, 64, y).slice(0, 3).map((value, channel) => Math.pow(toLinear(value) + toLinear(BOX[channel]) * reflectance, 1 / 2.2) * 255);
				const pixel = readPixel(onPixels, 64, y);
				check(isNear(pixel, expected, 4), name + "만 바뀌고 확산 빛은 남음 (줄 " + y + ", " + pixel.slice(0, 3) + ", 손셈 " + expected.map(Math.round) + ", 하늘을 비춘 것 " + readPixel(skyPixels, 64, y).slice(0, 3) + ")");
				check(isNear(readPixel(onPixels, 30, y), readPixel(skyPixels, 30, y).slice(0, 3)) && skyPixels[(y * SIZE + 30) * 4] > plainPixels[(y * SIZE + 30) * 4], "비친 것이 없는 자리는 " + name + " 그대로 (줄 " + y + ")");
			}
			hdrPostProcess.destroy();
			renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
			lightEnvironment.setLightmaps([]);
			lightEnvironment.setEnvironmentMap(environmentMap);
		}
		lightmap.destroy();
		// 알파 출력은 알파가 덮은 몫이라 덮기로 섞는다. (비금속은 환경 반사가 반사율만큼만 지워진다, 금속은 그대로 다 바뀐다)
		postProcess.setAlphaOutput(true);
		const alphaMetalPixel = readEnvironmentFloor(mirrorOptions, true);
		const alphaDielectricPixel = readEnvironmentFloor({ baseColorFactor: [0, 0, 0], metallicFactor: 0, roughnessFactor: 0 }, true);
		measureList.push("알파 출력의 비금속: " + alphaDielectricPixel);
		check(isNear(alphaMetalPixel, [...BOX, 255], 2) && alphaDielectricPixel[3] === 255 && alphaDielectricPixel[0] > 20, "알파 출력의 LitMaterial (" + alphaMetalPixel + ", " + alphaDielectricPixel + ")");
		postProcess.setAlphaOutput(false);
		lightEnvironment.setEnvironmentMap(null);
		environmentMap.destroy();
		grayEnvironmentMap.destroy();
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		postProcess.destroy();
	}

	// 함께 켠 것.
	{
		const postProcess = createPostProcess();
		postProcess.setScreenReflection(MIRROR);
		const mirrorItemList = createItemList({ screenReflection: 1 });
		const basePixels = drawFrame(postProcess, mirrorItemList);
		// 바닥 앞의 판. (거리 1.5 에서 아래 반을 가린다)
		const frontMatrix = readPlacement(0, 0.5, 2.5, 3, 0.8, 0.02);
		const glassPixel = readPixel(drawFrame(postProcess, [...mirrorItemList, [floorMesh, frontMatrix, { blendMode: ToonBlendMode.alpha, alpha: 0.5 }]]), 64, 12);
		check(isNear(glassPixel, mixColor(BOX, FLOOR, 0.5), 2), "반 비치는 것 뒤의 반사는 반 (" + glassPixel + ")");
		const afterPixel = readPixel(drawFrame(postProcess, [...mirrorItemList, [floorMesh, frontMatrix, { isDrawnAfterPostProcess: true }]]), 64, 12);
		check(isNear(afterPixel, FLOOR), "후처리 뒤 그리기가 반사를 가림 (" + afterPixel + ")");
		const passPixels = drawFrame(postProcess, mirrorItemList, { beforeOpaque: () => renderer.drawMesh(floorMesh, frontMatrix) });
		check(readRedCount(passPixels, 0, 0, SIZE, 24) === 0, "판에 없는 앞의 것에 덮이지 않음 (" + readRedCount(passPixels, 0, 0, SIZE, 24) + ")");
		const screenOutline = new ScreenOutline(gl);
		screenOutline.setWidth(3);
		screenOutline.setColor([0, 1, 0, 1]);
		const linePixels = drawFrame(postProcess, mirrorItemList, { screenOutline: screenOutline });
		let lineCount = 0;
		for (let index = 0; index < linePixels.length; index += 4) {
			lineCount += linePixels[index + 1] === 255 && linePixels[index] === 0 && linePixels[index + 2] === 0 ? 1 : 0;
		}
		check(lineCount > 100 && isNear(readPixel(linePixels, 64, 12), BOX), "화면 바깥선은 반사 위에 그어짐 (선 화소 " + lineCount + ")");
		screenOutline.destroy();
		// 안개. (바닥도 비친 상자도 안개를 받은 색이라 비친 자리는 안개를 받은 상자와 같은 색)
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		lightEnvironment.setFog([0.2, 0.8, 0.4], 2, 8);
		const litBoxMesh = createMesh(createBoxGeometry(1, 1, 1), "#cc6600", false);
		const fogPixels = drawFrame(postProcess, [[floorMesh, floorMatrix, { screenReflection: 1 }], [litBoxMesh, boxItem[1], {}]]);
		lightEnvironment.clearFog();
		const fogPixel = readPixel(fogPixels, 64, 12);
		const fogBoxPixel = readPixel(fogPixels, 64, 51);
		check(isNear(fogPixel, fogBoxPixel.slice(0, 3), 6), "안개가 두 번 걸리지 않음 (비친 상자 " + fogPixel + ", 상자 " + fogBoxPixel + ")");
		// 직교 투영. (45 도로 내려다보면 비친 것이 상자 바로 아래에 이어진다)
		const orthographicCamera = new Camera3D();
		orthographicCamera.setOrthographic(4, 0.1, 50);
		orthographicCamera.setAspectRatio(1);
		orthographicCamera.lookAt(Vector3.create(0, 4, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const orthographicPixels = drawFrame(postProcess, mirrorItemList, { camera: orthographicCamera });
		const orthographicList = [58, 46, 36].map((y) => readPixel(orthographicPixels, 64, y));
		check(isNear(orthographicList[0], BOX) && isNear(orthographicList[1], BOX) && isNear(orthographicList[2], FLOOR), "직교 투영 (" + orthographicList.join(" | ") + ")");
		// 카메라 상대 렌더링.
		const farCamera = createCamera([32, 1, 4], [32, 1, 0]);
		const farItemList = [[floorMesh, readPlacement(32, -0.5, 0, 40, 1, 40), { screenReflection: 1 }], [boxMesh, readPlacement(32, 0.5, -0.5, 1), {}]];
		const worldPixels = drawFrame(postProcess, farItemList, { camera: farCamera });
		renderer.setCameraRelativeRendering(true);
		const relativePixels = drawFrame(postProcess, farItemList, { camera: farCamera });
		renderer.setCameraRelativeRendering(false);
		check(readDifferentCount(worldPixels, basePixels, 2) <= 64 && readDifferentCount(worldPixels, relativePixels, 2) <= 64, "카메라 상대 렌더링도 같은 그림 (다른 화소 " + readDifferentCount(worldPixels, basePixels, 2) + ", " + readDifferentCount(worldPixels, relativePixels, 2) + ")");
		// 화면 사각형. (그 안에 같은 그림이 반 크기로)
		renderer.setScreenRect(32, 16, 64, 64);
		const rectPixels = drawFrame(postProcess, mirrorItemList);
		renderer.clearScreenRect();
		const rectBottom = SIZE - 16 - 64;
		check(isNear(readPixel(rectPixels, 64, rectBottom + 6), BOX) && isNear(readPixel(rectPixels, 40, rectBottom + 6), FLOOR) && readRedCount(rectPixels) === readRedCount(rectPixels, 32, rectBottom, 96, rectBottom + 64), "화면 사각형 안에만 그림 (" + readPixel(rectPixels, 64, rectBottom + 6) + ")");
		// 인스턴스마다의 번호, LOD 교차 페이드, 번호에 바로 준 세기.
		const floorInstances = [{ modelMatrix: readPlacement(-10, -0.5, 0, 20, 1, 40), lineId: 40 }, { modelMatrix: readPlacement(10, -0.5, 0, 20, 1, 40) }];
		const instancePixels = drawFrame(postProcess, [[floorMesh, floorInstances, { screenReflection: 1 }], boxItem]);
		check(isNear(readPixel(instancePixels, 54, 12), BOX) && isNear(readPixel(instancePixels, 74, 12), BOX), "인스턴스마다의 번호에도 세기");
		const fadedPixels = drawFrame(postProcess, createItemList({ screenReflection: 1, lodFade: 0.5 }));
		const fadedRed = Math.max(...[0, 1, 2, 3].flatMap((x) => [0, 1, 2, 3].map((y) => readPixel(fadedPixels, 62 + x, 10 + y)[0])));
		check(Math.abs(fadedRed - 102) <= 2, "혼자 사라지는 것은 보이는 몫만큼 (" + fadedRed + ")");
		check(postProcess.getScreenReflectionLineStrength(1) === 0 && postProcess.getScreenReflectionLineStrength(40) === 0, "그린 뒤 번호의 세기가 돌아옴");
		postProcess.setScreenReflectionLineStrength(1, 1);
		check(postProcess.getScreenReflectionLineStrength(1) === 1 && isSamePixels(drawFrame(postProcess, createItemList({})), basePixels), "번호에 바로 준 세기");
		check(readRedCount(drawFrame(postProcess, createItemList({ screenReflection: 0 })), 0, 0, SIZE, 30) === 0 && postProcess.getScreenReflectionLineStrength(1) === 1, "0 을 준 그리기는 번호의 세기를 덮음");
		postProcess.clearScreenReflectionLineStrengths();
		check(postProcess.getScreenReflectionLineStrength(1) === 0 && readRedCount(drawFrame(postProcess, createItemList({})), 0, 0, SIZE, 30) === 0, "세기 비우기");
		// 깊이 림, 모서리 어둠과 함께.
		postProcess.setDepthRim({ isEnabled: true, width: 2, color: [0, 1, 0] });
		postProcess.setAmbientOcclusion(true, 0.5, 0.5, 0.5);
		const ballMesh = createMesh(createSphereGeometry(1, 48, 32), "#000000");
		const rimPixels = drawFrame(postProcess, [...createItemList({ screenReflection: 1, depthRimStrength: 0 }), [ballMesh, readPlacement(-1.3, 0.6, 0, 0.4), {}]]);
		let rimCount = 0;
		for (let index = 32 * SIZE * 4; index < rimPixels.length; index += 4) {
			rimCount += rimPixels[index + 1] === 255 ? 1 : 0;
		}
		check(isNear(readPixel(rimPixels, 64, 12), BOX) && rimCount > 40, "깊이 림, 모서리 어둠과 함께 (" + readPixel(rimPixels, 64, 12) + ", 테 " + rimCount + ")");
		postProcess.destroy();
		// 판의 꼴. (멀티샘플, 스텐실, 해상도 배율, 16 비트 깊이)
		for (const [name, options, resolutionScale] of [["멀티샘플 4", { sampleCount: 4 }, 1], ["스텐실이 있는 판", { useStencil: true }, 1], ["스텐실과 멀티샘플", { useStencil: true, sampleCount: 4 }, 1], ["깊이 텍스처", { useDepthTexture: true, sampleCount: 4 }, 1], ["16 비트 깊이", { depthBits: 16 }, 1], ["해상도 배율 0.5", {}, 0.5]]) {
			const variantPostProcess = createPostProcess(options);
			variantPostProcess.setResolutionScale(resolutionScale);
			variantPostProcess.setScreenReflection(MIRROR);
			const pixels = drawFrame(variantPostProcess, mirrorItemList);
			const differentCount = readDifferentCount(pixels, basePixels, 2);
			check(isNear(readPixel(pixels, 64, 12), BOX) && isNear(readPixel(pixels, 40, 12), FLOOR) && differentCount <= 800, name + " (다른 화소 " + differentCount + ")");
			variantPostProcess.destroy();
		}
	}

	// 알파 출력.
	for (const sampleCount of [0, 4]) {
		const postProcess = createPostProcess({ sampleCount: sampleCount });
		postProcess.setAlphaOutput(true);
		// 바닥이 화면을 다 덮지 않게 좁게. (비친 상자가 바닥 끝에 걸린다)
		const narrowItemList = [[floorMesh, readPlacement(0.2, -0.5, 1.2, 0.8, 1, 2.4), { screenReflection: 1 }], boxItem];
		const offPixels = drawFrame(postProcess, narrowItemList);
		postProcess.setScreenReflection(MIRROR);
		const onPixels = drawFrame(postProcess, narrowItemList);
		let isAlphaSame = true;
		let isEmptyClean = true;
		let isPremultiplied = true;
		let emptyCount = 0;
		for (let index = 0; index < onPixels.length; index += 4) {
			isAlphaSame = isAlphaSame && onPixels[index + 3] === offPixels[index + 3];
			emptyCount += onPixels[index + 3] === 0 ? 1 : 0;
			isEmptyClean = isEmptyClean && (onPixels[index + 3] > 0 || onPixels[index] + onPixels[index + 1] + onPixels[index + 2] === 0);
			isPremultiplied = isPremultiplied && onPixels[index] <= onPixels[index + 3] + 1;
		}
		check(isAlphaSame, "알파 출력: 알파는 그대로 (표본 " + sampleCount + ")");
		check(isEmptyClean && isPremultiplied && emptyCount > 4000 && isNear(readPixel(onPixels, 64, 12), [...BOX, 255]), "알파 출력: 빈 곳에는 반사가 없음 (표본 " + sampleCount + ", 빈 화소 " + emptyCount + ", " + readPixel(onPixels, 64, 12) + ")");
		postProcess.destroy();
	}

	// 닿은 선과 비친 윤곽. (비스듬히 돌린 상자, 상자가 바닥에 닿는 선과 비친 모서리가 화소 사이를 지난다)
	{
		const turnedMatrix = Matrix4.createTranslation(0, 0.5, -0.5);
		turnedMatrix.multiply(Matrix4.createRotationY(0.35));
		const turnedItem = [boxMesh, turnedMatrix, {}];
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		const face = Object.assign(document.createElement("canvas"), { width: 4, height: 4 });
		const context = face.getContext("2d");
		context.fillStyle = "rgb(200, 200, 200)";
		context.fillRect(0, 0, 4, 4);
		const skyMap = EnvironmentMap.createFromCubeImages(gl, [face, face, face, face, face, face], { resolution: 32 });
		const whiteMesh = createMesh(createBoxGeometry(1, 1, 1), "#ffffff", false);
		const drawTurned = (sampleCount, resolutionScale, floorItem) => {
			const postProcess = createPostProcess({ sampleCount: sampleCount });
			postProcess.setScreenReflection({ ...MIRROR, resolutionScale: resolutionScale });
			const pixels = drawFrame(postProcess, [floorItem, turnedItem]);
			postProcess.destroy();
			return pixels;
		};
		// 위아래 두 화소 떨어진 색의 사이를 벗어난 만큼의 가장 큰 값. (상자의 두 모퉁이 사이 아랫변 둘레, 두 면이 섞인 화소는 사이에 있다)
		const readLineExcess = (pixels) => {
			let largest = 0;
			for (let y = 26; y < 40; ++y) {
				for (let x = 50; x < 80; ++x) {
					const color = readPixel(pixels, x, y);
					const above = readPixel(pixels, x, y + 2);
					const below = readPixel(pixels, x, y - 2);
					for (let channel = 0; channel < 3; ++channel) {
						largest = Math.max(largest, color[channel] - Math.max(above[channel], below[channel]), Math.min(above[channel], below[channel]) - color[channel]);
					}
				}
			}
			return largest;
		};
		lightEnvironment.setEnvironmentMap(skyMap);
		renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		const steelItem = [whiteMesh, floorMatrix, { material: new LitMaterial({ baseColorFactor: [0.8, 0.8, 0.8], metallicFactor: 1, roughnessFactor: 0 }) }];
		const glossItem = [whiteMesh, floorMatrix, { material: new LitMaterial({ baseColorFactor: [0.2, 0.2, 0.2], metallicFactor: 0, roughnessFactor: 0 }) }];
		for (const [name, floorItem, limit] of [["세기 0.5", [floorMesh, floorMatrix, { screenReflection: 0.5 }], 8], ["세기 1", [floorMesh, floorMatrix, { screenReflection: 1 }], 8], ["금속", steelItem, 8], ["비금속", glossItem, 8]]) {
			for (const resolutionScale of [1, 0.5]) {
				const excessList = [drawTurned(4, resolutionScale, floorItem), drawTurned(0, resolutionScale, floorItem)].map(readLineExcess);
				measureList.push("닿은 선이 둘레 색을 벗어난 값 (" + name + ", 배율 " + resolutionScale + ", 멀티샘플 4 와 0): " + excessList);
				check(excessList.every((excess) => excess <= limit), "닿은 선에 다른 색 줄이 없음 (" + name + ", 배율 " + resolutionScale + ", " + excessList + ")");
			}
		}
		lightEnvironment.setEnvironmentMap(null);
		// 비친 윤곽. (줄인 판에서 걸어도 온 해상도로 걸은 것과 화소마다 같은 자리)
		const mirrorItem = [floorMesh, floorMatrix, { screenReflection: 1 }];
		const fullPixels = drawTurned(0, 1, mirrorItem);
		for (const [resolutionScale, limit] of [[0.5, 24], [0.25, 24]]) {
			const count = readDifferentCount(fullPixels, drawTurned(0, resolutionScale, mirrorItem), 24);
			measureList.push("온 해상도와 다른 화소 (배율 " + resolutionScale + "): " + count);
			check(count <= limit, "비친 윤곽이 칸이 아니라 화소를 따름 (배율 " + resolutionScale + ", 온 해상도와 다른 화소 " + count + ")");
		}
	}

	// 미리 짓기. (후처리와 그리기 줄을 미리 지으면 첫 프레임에 새로 링크하는 프로그램이 없다, 환경 반사의 몫을 적는 Lit 갈래까지)
	{
		const prewarmRenderer = new ToonRenderer(gl);
		const postProcess = createPostProcess();
		postProcess.setScreenReflection(MIRROR);
		const queue = new DrawQueue3D();
		queue.setPostProcess(postProcess);
		queue.addMesh(floorMesh, floorMatrix, { material: new LitMaterial({ metallicFactor: 1, roughnessFactor: 0.2 }) });
		queue.addMesh(boxMesh, boxItem[1], {});
		await Promise.all([postProcess.prewarm({ isAmbientOcclusionPrepassDrawn: true }).wait(), prewarmRenderer.prewarmDrawQueue(queue).wait()]);
		const originalLinkProgram = gl.linkProgram;
		let linkCount = 0;
		gl.linkProgram = (program) => {
			linkCount += 1;
			originalLinkProgram.call(gl, program);
		};
		prewarmRenderer.setHdrOutput(false);
		postProcess.begin([0, 0, 0]);
		queue.draw(prewarmRenderer, camera);
		postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
		gl.linkProgram = originalLinkProgram;
		check(linkCount === 0 && isNear(readPixel(readOutputPixels(), 64, 12), BOX, 60), "미리 지으면 첫 프레임에 새로 짓지 않음 (" + linkCount + ")");
		postProcess.destroy();
	}

	// 그리기 줄 없이 그리기와 GL 상태.
	{
		const postProcess = createPostProcess();
		postProcess.setScreenReflection(MIRROR);
		const itemList = createItemList({ screenReflection: 1 });
		const queuePixels = drawFrame(postProcess, itemList);
		renderer.setHdrOutput(false);
		output.bind();
		const viewMatrix = camera.getViewMatrix();
		const projectionMatrix = camera.getProjectionMatrix();
		const drawnList = [];
		postProcess.begin([0, 0, 0]);
		const prepass = postProcess.getAmbientOcclusionPrepass();
		if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
			itemList.forEach(([mesh, matrix], index) => prepass.drawMesh(mesh, matrix, index + 1));
			prepass.endLineIds();
		}
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		itemList.forEach(([mesh, matrix]) => renderer.drawMesh(mesh, matrix));
		renderer.endFrame();
		drawnList.push(postProcess.drawScreenReflection(prepass.getLineTarget(), viewMatrix, projectionMatrix));
		postProcess.setScreenReflectionLineStrength(1, 1);
		const stateNameList = ["DEPTH_WRITEMASK", "DEPTH_FUNC", "BLEND_SRC_RGB", "BLEND_DST_RGB", "BLEND_SRC_ALPHA", "BLEND_DST_ALPHA", "CURRENT_PROGRAM", "VERTEX_ARRAY_BINDING", "ACTIVE_TEXTURE", "FRAMEBUFFER_BINDING", "READ_FRAMEBUFFER_BINDING"];
		const readState = () => stateNameList.map((name) => gl.getParameter(gl[name])).concat([gl.isEnabled(gl.DEPTH_TEST), gl.isEnabled(gl.BLEND), gl.isEnabled(gl.CULL_FACE), gl.isEnabled(gl.SCISSOR_TEST), ...gl.getParameter(gl.VIEWPORT)]);
		const stateBefore = readState();
		drawnList.push(postProcess.drawScreenReflection(prepass.getLineTarget(), viewMatrix, projectionMatrix));
		check(readState().every((value, index) => value === stateBefore[index]), "부르기 전의 GL 상태로 돌아옴");
		postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
		check(drawnList.join() === "false,true" && isSamePixels(readOutputPixels(), queuePixels), "그리기 줄 없이 그린 것도 같은 그림 (" + drawnList + ")");
		postProcess.destroy();
	}

	// LitMaterial 의 텍스처. (바닥의 텍스처는 화면 가운데에서 왼쪽과 오른쪽으로 갈린다)
	{
		renderer.setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		const whiteMesh = createMesh(createBoxGeometry(1, 1, 1), "#ffffff", false);
		const wideBoxItem = [boxMesh, readPlacement(0, 3, -0.5, 30, 6, 1), {}];
		const textureList = [];
		// 두 칸 텍스처. (바닥의 v 는 월드 x 의 반대쪽으로 자라 첫 칸이 화면 오른쪽이다)
		const createTexture = (left, right) => {
			const texture = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([...right, 255, ...left, 255]));
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.bindTexture(gl.TEXTURE_2D, null);
			textureList.push(texture);
			return texture;
		};
		const postProcess = createPostProcess();
		const drawFloor = (materialOptions, settings = MIRROR, floorOptions = {}, reflectedItem = boxItem, target = postProcess) => {
			target.setScreenReflection(settings);
			return drawFrame(target, [[whiteMesh, floorMatrix, { ...floorOptions, material: new LitMaterial(materialOptions) }], reflectedItem]);
		};
		const readLargestDifference = (first, second, left = 0, right = SIZE) => {
			let largest = 0;
			for (let y = 0; y < SIZE; ++y) {
				for (let index = (y * SIZE + left) * 4; index < (y * SIZE + right) * 4; ++index) {
					largest = Math.max(largest, Math.abs(first[index] - second[index]));
				}
			}
			return largest;
		};
		const OFF = { ...MIRROR, isEnabled: false };
		// 고른 텍스처. (텍스처의 G 와 B 를 곱한 값이 팩터와 같은 재질끼리, 거칠기는 7 비트로 담아 흐림이 조금 다르다)
		for (const [name, factorOptions, textureOptions] of [
			["금속과 거칠기", { metallicFactor: 1, roughnessFactor: 0.4 }, { metallicFactor: 1, roughnessFactor: 0.8, metallicRoughnessTexture: createTexture([0, 128, 255], [0, 128, 255]) }],
			["비금속", { metallicFactor: 0, roughnessFactor: 0.1 }, { metallicFactor: 1, roughnessFactor: 0.1, metallicRoughnessTexture: createTexture([0, 255, 0], [0, 255, 0]) }],
		]) {
			const difference = readLargestDifference(drawFloor(textureOptions, MIRROR, {}, wideBoxItem), drawFloor(factorOptions, MIRROR, {}, wideBoxItem));
			measureList.push("고른 텍스처 " + name + " 와 팩터의 가장 큰 차: " + difference);
			check(difference <= 3, "고른 " + name + " 텍스처는 같은 값의 팩터와 같음 (가장 큰 차 " + difference + ")");
		}
		// 거칠기가 반씩 다른 거울. (왼쪽은 매끈, 오른쪽은 거칠기 1 이라 비추지 않는다, 회색 하늘을 비추고 있어 몸이 알파에 적은 몫이 남으면 어긋난다)
		const face = document.createElement("canvas");
		face.width = 4;
		face.height = 4;
		const context = face.getContext("2d");
		context.fillStyle = "rgb(120, 120, 120)";
		context.fillRect(0, 0, 4, 4);
		const environmentMap = EnvironmentMap.createFromCubeImages(gl, [face, face, face, face, face, face], { resolution: 32 });
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		const roughnessTexture = createTexture([0, 0, 255], [0, 255, 255]);
		const roughOptions = { metallicFactor: 1, roughnessFactor: 1, metallicRoughnessTexture: roughnessTexture };
		for (const isEnvironmentLit of [false, true]) {
			lightEnvironment.setEnvironmentMap(isEnvironmentLit ? environmentMap : null);
			for (const [resolutionScale, sampleCount] of [[1, 0], [0.5, 0], [1, 4]]) {
				const target = sampleCount === 0 ? postProcess : createPostProcess({ sampleCount: sampleCount });
				const settings = { ...MIRROR, resolutionScale: resolutionScale };
				const pixels = drawFloor(roughOptions, settings, {}, boxItem, target);
				const smoothPixels = drawFloor({ metallicFactor: 1, roughnessFactor: 0 }, settings, {}, boxItem, target);
				const offPixels = drawFloor(roughOptions, OFF, {}, boxItem, target);
				const leftDifference = readLargestDifference(pixels, smoothPixels, 0, 63);
				const rightDifference = readLargestDifference(pixels, offPixels, 65, SIZE);
				check(leftDifference <= 2 && rightDifference <= 1 && isNear(readPixel(pixels, 56, 12), BOX, 2), "거칠기 텍스처: 매끈한 쪽은 거울이고 거친 쪽은 켜지 않은 화면과 같음 (하늘 " + isEnvironmentLit + ", 배율 " + resolutionScale + ", 표본 " + sampleCount + ", 차 " + leftDifference + ", " + rightDifference + ")");
				if (target !== postProcess) {
					target.destroy();
				}
			}
		}
		// 금속이 반씩 다른 바닥. (왼쪽 금속, 오른쪽 비금속, 회색 하늘 위에서 비친 자리에는 하늘이 남지 않는다, 알파 출력의 덮기 길에서도 금속은 다 바뀐다)
		const metalTexture = createTexture([0, 0, 255], [0, 0, 0]);
		const metalOptions = { metallicFactor: 1, roughnessFactor: 0, metallicRoughnessTexture: metalTexture };
		const readReflected = (reflectance, y) => {
			const distance = -1 / (((y + 0.5) / 64 - 1) * 0.5);
			const fresnel = Math.pow(1 - 1 / Math.sqrt(1 + distance * distance), 5);
			return BOX.map((value, channel) => value * (reflectance[channel] + (1 - reflectance[channel]) * fresnel));
		};
		for (const y of [12, 28]) {
			const pixels = drawFloor({ ...metalOptions, baseColorFactor: [0.5, 0.25, 0.1] });
			const metalPixel = readPixel(pixels, 56, y);
			const dielectricPixel = readPixel(pixels, 72, y);
			const lightless = drawFloor({ ...metalOptions, baseColorFactor: [0, 0, 0] });
			check(isNear(metalPixel, readReflected([0.5, 0.25, 0.1], y), 2) && isNear(readPixel(lightless, 72, y), readReflected([0.04, 0.04, 0.04], y), 3), "금속 텍스처: 금속은 바탕색, 비금속은 0.04 로 비춤 (줄 " + y + ", " + metalPixel.slice(0, 3) + ", " + dielectricPixel.slice(0, 3) + ")");
		}
		postProcess.setAlphaOutput(true);
		const alphaPixels = drawFloor(metalOptions);
		check(isNear(readPixel(alphaPixels, 56, 12), [...BOX, 255], 2) && readPixel(alphaPixels, 72, 12)[3] === 255 && readPixel(alphaPixels, 72, 12)[0] > 20 && readPixel(alphaPixels, 72, 12)[0] < 160, "금속 텍스처의 알파 출력 (" + readPixel(alphaPixels, 56, 12) + ", " + readPixel(alphaPixels, 72, 12) + ")");
		postProcess.setAlphaOutput(false);
		lightEnvironment.setEnvironmentMap(null);
		// 금속의 바탕색 텍스처. (감마로 담은 색을 풀어 곱한다)
		const tintPixels = drawFloor({ metallicFactor: 1, roughnessFactor: 0, baseColorTexture: createTexture([255, 128, 64], [64, 255, 128]) });
		const readLinear = (value) => Math.pow(value / 255, 2.2);
		check(isNear(readPixel(tintPixels, 56, 12), readReflected([1, readLinear(128), readLinear(64)], 12), 2) && isNear(readPixel(tintPixels, 72, 12), readReflected([readLinear(64), 1, readLinear(128)], 12), 2), "바탕색 텍스처: 금속은 그 색으로 비춤 (" + readPixel(tintPixels, 56, 12) + ", " + readPixel(tintPixels, 72, 12) + ")");
		// 세기를 준 그리기. (세기는 그대로이고 비친 그림의 흐림만 거칠기 텍스처를 따른다, 비친 상자의 두 옆 모서리에서 옮겨 가는 화소 수)
		const givenPixels = drawFloor({ metallicFactor: 0, roughnessFactor: 0.3, metallicRoughnessTexture: roughnessTexture }, MIRROR, { screenReflection: 0.5 }, [boxMesh, readPlacement(0, 1, -0.5, 1, 2, 1), {}]);
		const readEdgeWidth = (left, right) => {
			const maximumRed = readPixel(givenPixels, 60, 4)[0];
			return Array.from({ length: right - left }, (unused, index) => readPixel(givenPixels, left + index, 4)[0]).filter((value) => value > maximumRed * 0.1 && value < maximumRed * 0.9).length;
		};
		const edgeWidthList = [readEdgeWidth(0, 60), readEdgeWidth(68, SIZE)];
		measureList.push("세기를 준 그리기의 모서리 (매끈한 쪽, 거친 쪽): " + edgeWidthList);
		check(edgeWidthList[0] <= 1 && edgeWidthList[1] >= 4 && isNear(readPixel(givenPixels, 60, 4), mixColor([0, 0, 0], BOX, 0.5), 2), "세기를 준 그리기는 흐림만 거칠기 텍스처를 따름 (" + edgeWidthList + ", " + readPixel(givenPixels, 60, 4) + ")");
		// 같은 모형의 두 바닥이 재질마다 제 텍스처를 읽는지. (자동 인스턴싱의 묶음이 재질로 갈린다) 반사하지 않는 것과 텍스처가 없는 거울도 같이 그린다.
		const smoothMaterial = new LitMaterial({ metallicFactor: 1, roughnessFactor: 1, metallicRoughnessTexture: createTexture([0, 0, 255], [0, 0, 255]) });
		const darkMaterial = new LitMaterial({ metallicFactor: 1, roughnessFactor: 1, metallicRoughnessTexture: createTexture([0, 255, 255], [0, 255, 255]) });
		const mirrorMaterial = new LitMaterial({ metallicFactor: 1, roughnessFactor: 0 });
		postProcess.setScreenReflection(MIRROR);
		const quarterMatrix = (x) => readPlacement(x, -0.5, 0, 0.25, 1, 40);
		const batchPixels = drawFrame(postProcess, [[whiteMesh, quarterMatrix(-0.125), { material: smoothMaterial }], [whiteMesh, quarterMatrix(0.125), { material: darkMaterial }], [whiteMesh, quarterMatrix(-0.375), { material: mirrorMaterial }], boxItem]);
		const batchReds = [52, 60, 68].map((x) => readPixel(batchPixels, x, 4)[0]);
		check(batchReds[0] > 195 && batchReds[1] > 195 && batchReds[2] < 3, "같은 모형도 재질마다 제 텍스처를 따름 (" + batchReds + ")");
		// 재질 판은 텍스처를 따르는 프레임에만 그린다. 다시 텍스처 없는 장면으로 돌아오면 처음과 같다.
		const plainPostProcess = createPostProcess();
		const plainOptions = { metallicFactor: 1, roughnessFactor: 0.2 };
		const readTarget = () => plainPostProcess.getAmbientOcclusionPrepass().getLineTarget();
		const plainPixels = drawFloor(plainOptions, MIRROR, {}, boxItem, plainPostProcess);
		const isPlainFree = readTarget().materialTexture === null && !readTarget().isMaterialDrawn;
		drawFloor(roughOptions, MIRROR, {}, boxItem, plainPostProcess);
		const isTexturedDrawn = readTarget().materialTexture !== null && readTarget().isMaterialDrawn;
		const returnedPixels = drawFloor(plainOptions, MIRROR, {}, boxItem, plainPostProcess);
		check(isPlainFree && isTexturedDrawn && !readTarget().isMaterialDrawn && isSamePixels(plainPixels, returnedPixels), "재질 판은 텍스처를 따르는 프레임에만 그리고, 없는 장면은 그대로");
		plainPostProcess.destroy();
		// 미리 짓기. (텍스처를 따르는 갈래까지 지으면 첫 프레임에 새로 짓는 프로그램이 없다)
		const prewarmedPostProcess = createPostProcess();
		prewarmedPostProcess.setScreenReflection({ isEnabled: true });
		const prewarmQueue = new DrawQueue3D();
		prewarmQueue.setPostProcess(prewarmedPostProcess);
		prewarmQueue.addMesh(whiteMesh, floorMatrix, { material: new LitMaterial(roughOptions) });
		prewarmQueue.addMesh(boxMesh, boxItem[1], {});
		await prewarmedPostProcess.prewarm({ isAmbientOcclusionPrepassDrawn: true, isScreenReflectionTextured: true }).wait();
		await renderer.prewarmDrawQueue(prewarmQueue).wait();
		let programCount = 0;
		const originalCreateProgram = gl.createProgram;
		gl.createProgram = (...argumentList) => {
			programCount += 1;
			return originalCreateProgram.apply(gl, argumentList);
		};
		renderer.setHdrOutput(false);
		prewarmedPostProcess.begin([0, 0, 0]);
		prewarmQueue.draw(renderer, camera);
		prewarmedPostProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
		delete gl.createProgram;
		check(programCount === 0, "텍스처를 따르는 갈래도 미리 지음 (새로 지은 것 " + programCount + ")");
		prewarmedPostProcess.destroy();
		environmentMap.destroy();
		textureList.forEach((texture) => gl.deleteTexture(texture));
		postProcess.destroy();
	}

	// 판이 없을 때의 알림. (한 번)
	{
		const warningList = [];
		const originalWarn = console.warn;
		console.warn = (message) => warningList.push(message);
		const drawWithoutQueue = (postProcess) => {
			renderer.setHdrOutput(false);
			postProcess.begin([0, 0, 0]);
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(boxMesh, boxItem[1]);
			renderer.endFrame();
			postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
			return readOutputPixels();
		};
		const postProcess = createPostProcess();
		const offPixels = drawWithoutQueue(postProcess);
		postProcess.setScreenReflection(MIRROR);
		drawWithoutQueue(postProcess);
		check(warningList.length === 0, "반사하는 번호가 없으면 알리지 않음");
		postProcess.setScreenReflectionLineStrength(1, 1);
		const missingPixels = drawWithoutQueue(postProcess);
		drawWithoutQueue(postProcess);
		check(warningList.length === 1 && warningList[0].includes("화면 공간 반사"), "판이 없으면 한 번 알림 (" + warningList.length + ")");
		check(isSamePixels(missingPixels, offPixels) && !postProcess.drawScreenReflection(null, camera.getViewMatrix(), camera.getProjectionMatrix()), "판이 없으면 그리지 않음");
		console.warn = originalWarn;
		postProcess.destroy();
	}

	// 품질 항목. (엔진 대신 globalThis.vanillaEngine 에 품질 설정 하나)
	{
		const qualitySettings = new QualitySettings(QualityLevel.medium, null, gl);
		globalThis.vanillaEngine = { getQualitySettings: () => qualitySettings };
		const postProcess = createPostProcess();
		postProcess.setScreenReflection({ isEnabled: true });
		const readState = () => {
			postProcess.begin([0, 0, 0]);
			postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
			const settings = postProcess.getScreenReflection();
			return [postProcess.isScreenReflectionEnabled(), settings.resolutionScale, settings.maximumSteps].join(" ");
		};
		const stateList = [readState()];
		for (const level of [QualityLevel.low, QualityLevel.high, QualityLevel.ultra]) {
			qualitySettings.setLevel(level);
			stateList.push(readState());
		}
		check(stateList.join() === "false 0.5 48,false 0.5 48,true 0.5 48,true 1 96", "낮음과 보통은 그리지 않고 높음과 최고는 단계의 값 (" + stateList + ")");
		postProcess.setScreenReflection({ isEnabled: true, resolutionScale: 0.25, maximumSteps: 20 });
		check(readState() === "true 0.25 20" && !postProcess.isQualityFollowing(QualityItem.screenSpaceReflectionStepCount), "준 칸은 품질을 따르지 않음 (" + readState() + ")");
		qualitySettings.setLevel(QualityLevel.low);
		postProcess.setQualityFollowing(QualityItem.screenSpaceReflection, false);
		check(readState() === "true 0.25 20", "따름을 끄면 늘 그림");
		delete globalThis.vanillaEngine;
		postProcess.destroy();
	}

	// 두 엔진의 같은 자리 색. (빛을 받는 장면, HDR 과 ACES)
	{
		renderer.setLight([-0.5, -0.8, -0.6], [1.4, 1.3, 1.1], [0.5, 0.55, 0.7], [0.3, 0.27, 0.24]);
		const litFloorMesh = createMesh(createBoxGeometry(1, 1, 1), "#506070", false);
		const litBoxMesh = createMesh(createBoxGeometry(1, 1, 1), "#e08040", false);
		const litBallMesh = createMesh(createSphereGeometry(1, 96, 64), "#ffffff", false);
		const litCamera = createCamera([0, 1.4, 5], [0, 0.6, 0]);
		const metal = new LitMaterial({ baseColorFactor: [1, 0.8, 0.5], metallicFactor: 1, roughnessFactor: 0.2 });
		const polished = new LitMaterial({ baseColorFactor: [0.5, 0.6, 0.7], metallicFactor: 0.4, roughnessFactor: 0.2 });
		const thingList = [[litBoxMesh, readPlacement(-0.8, 0.5, -0.5, 1), {}], [litBallMesh, readPlacement(0.7, 0.6, 0, 0.6), { material: metal }]];
		const toonFloorItem = [litFloorMesh, floorMatrix, { screenReflection: 0.6 }];
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		for (const [name, options, floorItem, isFogged] of [["온 해상도", { resolutionScale: 1, maximumSteps: 96 }, toonFloorItem, false], ["기본값", {}, toonFloorItem, false], ["계단 6", { quantizeSteps: 6 }, toonFloorItem, false], ["Lit 바닥", {}, [litFloorMesh, floorMatrix, { material: polished }], false], ["Lit 바닥과 안개", {}, [litFloorMesh, floorMatrix, { material: polished }], true]]) {
			if (isFogged) {
				lightEnvironment.setFog([0.6, 0.65, 0.7], 3, 12);
			}
			const itemList = [floorItem, ...thingList];
			const postProcess = new PostProcessStack(gl, SIZE, SIZE, { depthBits: 24 });
			postProcess.setBloom(false, 0, 1, 2);
			postProcess.setScreenReflection({ isEnabled: true, ...options });
			const pixels = drawFrame(postProcess, itemList, { camera: litCamera, background: [0.1, 0.12, 0.2] });
			probeTable[name] = [[44, 36], [34, 40], [84, 36], [84, 28], [110, 20], [84, 56]].map(([x, y]) => readPixel(pixels, x, y));
			postProcess.destroy();
		}
		lightEnvironment.clearFog();
	}

	const errorCode = gl.getError();
	check(errorCode === gl.NO_ERROR, "GL 오류가 없다 (" + errorCode + ")");
	return { resultList, probeTable, measureList };
}

const browser = await launchBrowser(puppeteer, { executablePath, headless: true, protocolTimeout: 540000, timeout: 180000 });
let result = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => console.log("페이지 오류: " + error.message));
	page.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warn") {
			console.log("콘솔: " + message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/", { timeout: 180000 });
	result = await page.evaluate(runPageTest);
}
finally {
	await browser.close();
	server.close();
}
for (const failure of result.resultList.filter((entry) => !entry.isPassed)) {
	console.log("  실패: " + failure.message);
}
if (process.argv.includes("--print")) {
	for (const measure of result.measureList) {
		console.log("  " + measure);
	}
	for (const [name, colorList] of Object.entries(result.probeTable)) {
		console.log("\t" + JSON.stringify(name) + ": " + JSON.stringify(colorList) + ",");
	}
}
for (const entry of result.resultList) {
	check(entry.isPassed, entry.message);
}
for (const [name, colorList] of Object.entries(result.probeTable)) {
	const expectedList = PROBE_TABLE[name];
	const isNear = expectedList !== undefined && colorList.every((color, index) => color.every((value, channel) => Math.abs(value - expectedList[index][channel]) <= 1));
	check(isNear, name + ": 정한 자리의 색 " + JSON.stringify(colorList) + " (기대 " + JSON.stringify(expectedList) + ")");
}
finish("후처리 화면 공간 반사 크롬 시험");
