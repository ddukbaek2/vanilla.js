//==============================================================================
// 후처리의 깊이 림(PostProcessStack.setDepthRim) 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/depthrimchrome.test.mjs [--print])
// - 헤드리스 크롬(창을 띄우지 않는다)에서 128 x 128 판에 검은 물체를 LDR 길로 그리고, 테를 빨강으로 두어 폭과 세기를 화소로 잰다. 러스트 판 시험(src/graphics3d/depthrimtests.rs)과 같은 장면, 같은 기준이다.
// - 끔: 건 적 없음, null, 켰다 끔, 폭 0, 세기 0 이 바이트까지 같다.
// - 폭: 크기와 거리가 다른 공 셋의 왼쪽, 오른쪽, 위, 아래에서 준 픽셀과 1 안이다. 직교 투영과 해상도 배율 0.5, 화면 사각형 안에서도 같다.
// - 이음매: 비스듬한 벽에서 0.06 뜬 판(문턱 0.1 밑)의 끝에는 테가 없고 0.3 뜨면 있다. 비스듬히 보는 먼 바닥에는 지평선 말고 테가 없다.
// - 빛 쪽: 해 쪽 몫 1 이면 해 쪽 반만, 준 빛 방향이 없으면 렌더러의 해를 쓴다.
// - 그리기마다의 세기: 꼴 depthRimStrength 0 과 0.5, 인스턴스마다의 번호, LOD 교차 페이드로 혼자 사라지는 것과 짝이 있는 것. 그린 뒤 선 번호의 세기가 처음으로 돌아온다.
// - 가림: 선의 판에 없는 앞의 불투명한 것과 후처리 뒤 그리기는 테를 가리고, 반 비치는 것은 반만 비친다. 화면 바깥선의 선 위에는 테가 없다.
// - 알파 출력: 알파는 끈 것과 같고 빈 곳에는 색이 없다. 카메라 상대 렌더링은 같은 그림이다. 그리기 줄 없이 부른 것도 같은 그림이다.
// - 노멀과 깊이의 판이 없으면 그리지 않고 한 번만 알린다. 품질 항목 depthRim 이 거짓이면 그리지 않는다. GL 오류가 없다.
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
// 정한 자리의 색. (꼴마다 [공의 오른쪽 테, 공의 왼쪽 테, 공 가운데, 상자의 위 테, 바닥], 두 엔진이 같은 표)
const PROBE_TABLE = {
	"둘레": [[241, 229, 209, 255], [241, 229, 209, 255], [228, 207, 183, 255], [209, 212, 221, 255], [138, 183, 214, 255]],
	"빛 쪽": [[237, 238, 241, 255], [231, 218, 211, 255], [228, 207, 183, 255], [195, 225, 238, 255], [138, 183, 214, 255]],
};

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>depthrim</title><body></body>");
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
	const { Graphic, RenderTarget, PostProcessStack, ToonRenderer, ToonBlendMode, ScreenOutline, DrawQueue3D, DrawStage3D, MeshBuilder, createSphereGeometry, createBoxGeometry, Camera3D, Matrix4, Vector3, QualitySettings, QualityLevel, QualityItem } = await import("/import.js");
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
	const camera = new Camera3D();
	camera.setPerspective(0.8, 0.1, 100);
	camera.setAspectRatio(1);
	camera.lookAt(Vector3.create(0, 0, 0), Vector3.create(0, 0, -1), Vector3.create(0, 1, 0));
	const renderer = new ToonRenderer(gl);
	const createMesh = (geometry, color) => {
		const builder = new MeshBuilder();
		builder.addPart(geometry, Matrix4.createIdentity(), color, { hasOutline: false });
		return renderer.createMesh(builder.readArrays());
	};
	const ballMesh = createMesh(createSphereGeometry(1, 96, 64), "#000000");
	const wallMesh = createMesh(createBoxGeometry(1, 1, 1), "#000000");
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
	// 한 줄에서 이어진 테 화소의 길이 목록. (빨강이 반을 넘는 화소, isColumn 이면 세로 줄)
	const readRuns = (pixels, line, isColumn = false) => {
		const runList = [];
		let length = 0;
		for (let index = 0; index <= SIZE; ++index) {
			const isRim = index < SIZE && pixels[(isColumn ? index * SIZE + line : line * SIZE + index) * 4] > 127;
			if (isRim) {
				++length;
			}
			else if (length > 0) {
				runList.push(length);
				length = 0;
			}
		}
		return runList;
	};
	const readRedCount = (pixels, left = 0, bottom = 0, right = SIZE, top = SIZE) => {
		let count = 0;
		for (let y = bottom; y < top; ++y) {
			for (let x = left; x < right; ++x) {
				count += pixels[(y * SIZE + x) * 4] > 0 ? 1 : 0;
			}
		}
		return count;
	};
	const readMaximumRed = (pixels) => pixels.reduce((maximum, value, index) => (index % 4 === 0 ? Math.max(maximum, value) : maximum), 0);
	const isWidthNear = (runList, width) => runList.length === 2 && runList.every((length) => Math.abs(length - width) <= 1);
	const RIM = { isEnabled: true, width: 2, threshold: 0.1, color: [1, 0, 0], strength: 1 };
	const middleBall = [ballMesh, readPlacement(0, 0, -5, 0.8), {}];

	// 끔.
	{
		const postProcess = createPostProcess();
		const isNearSettings = (settings) => settings.isEnabled === false && settings.width === 2 && settings.threshold === 0.1 && settings.color.join() === "1,1,1" && settings.strength === 1 && settings.lightDirectionAmount === 0 && settings.lightDirection === null;
		check(isNearSettings(postProcess.getDepthRim()) && !postProcess.isDepthRimEnabled(), "처음 값");
		const offPixels = drawFrame(postProcess, [middleBall]);
		check(readRedCount(offPixels) === 0, "끄면 테가 없음");
		postProcess.setDepthRim(RIM);
		check(postProcess.isDepthRimEnabled(), "켜면 켜짐");
		check(readRedCount(drawFrame(postProcess, [middleBall])) > 100, "켜면 테가 있음");
		for (const [name, options] of [["null", null], ["켰다 끔", { ...RIM, isEnabled: false }], ["폭 0", { ...RIM, width: 0 }], ["세기 0", { ...RIM, strength: 0 }]]) {
			postProcess.setDepthRim(options);
			check(!postProcess.isDepthRimEnabled() && isSamePixels(drawFrame(postProcess, [middleBall]), offPixels), "끔 (" + name + ") 이 바이트까지 같음");
		}
		postProcess.setDepthRim({ isEnabled: true, width: -3, threshold: -1, strength: -2, lightDirectionAmount: 7 });
		const clamped = postProcess.getDepthRim();
		check(clamped.width === 0 && clamped.threshold === 0.0001 && clamped.strength === 0 && clamped.lightDirectionAmount === 1, "값 다듬기");
		postProcess.destroy();
	}

	// 폭. (크기와 거리가 다른 공 셋, 화면에서 반지름 15, 17, 43 픽셀쯤)
	{
		const postProcess = createPostProcess();
		for (const [name, matrix] of [["작은 공", readPlacement(0, 0, -3, 0.3)], ["먼 공", readPlacement(0, 0, -9, 1)], ["큰 공", readPlacement(0, 0, -7, 2)]]) {
			for (const width of [1, 2, 4, 8]) {
				postProcess.setDepthRim({ ...RIM, width: width });
				const pixels = drawFrame(postProcess, [[ballMesh, matrix, {}]]);
				const rowRuns = readRuns(pixels, SIZE / 2);
				const columnRuns = readRuns(pixels, SIZE / 2, true);
				measureList.push(name + " 폭 " + width + ": 가로 " + rowRuns + ", 세로 " + columnRuns);
				check(isWidthNear(rowRuns, width) && isWidthNear(columnRuns, width), name + " 폭 " + width + " (가로 " + rowRuns + ", 세로 " + columnRuns + ")");
			}
		}
		// 직교 투영.
		const orthographicCamera = new Camera3D();
		orthographicCamera.setOrthographic(4, 0.1, 50);
		orthographicCamera.setAspectRatio(1);
		orthographicCamera.lookAt(Vector3.create(0, 0, 0), Vector3.create(0, 0, -1), Vector3.create(0, 1, 0));
		postProcess.setDepthRim({ ...RIM, width: 3 });
		const orthographicRuns = readRuns(drawFrame(postProcess, [[ballMesh, readPlacement(0, 0, -9, 1), {}]], { camera: orthographicCamera }), SIZE / 2);
		check(isWidthNear(orthographicRuns, 3), "직교 투영의 폭 3 (" + orthographicRuns + ")");
		// 화면 사각형. (그 안에만 그려지고 폭도 같다)
		renderer.setScreenRect(32, 16, 64, 64);
		const rectPixels = drawFrame(postProcess, [middleBall]);
		renderer.clearScreenRect();
		const rectRuns = readRuns(rectPixels, SIZE - 16 - 32);
		check(isWidthNear(rectRuns, 3), "화면 사각형 안의 폭 3 (" + rectRuns + ")");
		check(readRedCount(rectPixels) === readRedCount(rectPixels, 32, SIZE - 80, 96, SIZE - 16), "화면 사각형 밖에는 테가 없음");
		// 해상도 배율. (폭은 출력 픽셀)
		postProcess.setResolutionScale(0.5);
		postProcess.setDepthRim({ ...RIM, width: 4 });
		const scaledRuns = readRuns(drawFrame(postProcess, [middleBall]), SIZE / 2);
		check(scaledRuns.length === 2 && scaledRuns.every((length) => Math.abs(length - 4) <= 2), "해상도 배율 0.5 에서도 출력 픽셀 4 (" + scaledRuns + ")");
		postProcess.destroy();
	}

	// 이음매와 바닥.
	{
		const postProcess = createPostProcess();
		postProcess.setDepthRim(RIM);
		// 비스듬히 돌린 벽 위에 같은 쪽을 보는 판을 height 만큼 띄운다. (판의 오른쪽 끝이 벽을 가린다)
		const readSeam = (height) => {
			const wallMatrix = Matrix4.createTranslation(0, 0, -5);
			wallMatrix.multiply(Matrix4.createRotationY(0.9));
			const plateMatrix = wallMatrix.clone();
			wallMatrix.multiply(Matrix4.createScale(30, 30, 1));
			plateMatrix.multiply(readPlacement(0, 0, height, 1.2, 1.2, 1));
			return drawFrame(postProcess, [[wallMesh, wallMatrix, {}], [wallMesh, plateMatrix, {}]]);
		};
		const nearPixels = readSeam(0.06);
		const farRuns = readRuns(readSeam(0.3), SIZE / 2);
		check(readRedCount(nearPixels) === 0, "문턱보다 낮은 이음매에는 테가 없음 (" + readRedCount(nearPixels) + ")");
		check(farRuns.length === 1 && Math.abs(farRuns[0] - 2) <= 1, "문턱보다 높은 턱에는 테가 있음 (" + farRuns + ")");
		const floorPixels = drawFrame(postProcess, [[wallMesh, readPlacement(0, -2, 0, 180, 1, 180), {}]]);
		const horizonCount = readRedCount(floorPixels, 0, 54, SIZE, 64);
		check(readRedCount(floorPixels, 0, 0, SIZE, 54) === 0 && horizonCount > 0, "먼 바닥에는 지평선 말고 테가 없음 (바닥 " + readRedCount(floorPixels, 0, 0, SIZE, 54) + ", 지평선 " + horizonCount + ")");
		postProcess.destroy();
	}

	// 빛 쪽.
	{
		const postProcess = createPostProcess();
		const readSides = () => {
			const pixels = drawFrame(postProcess, [middleBall]);
			return [readRedCount(pixels, 0, 0, SIZE / 2 - 2, SIZE), readRedCount(pixels, SIZE / 2 + 2, 0, SIZE, SIZE), readRuns(pixels, SIZE / 2)];
		};
		postProcess.setDepthRim({ ...RIM, lightDirectionAmount: 1, lightDirection: [-1, 0, -0.5] });
		const [rightLitLeft, rightLitRight, rightLitRuns] = readSides();
		check(rightLitLeft === 0 && rightLitRight > 50 && rightLitRuns.length === 1 && Math.abs(rightLitRuns[0] - 2) <= 1, "빛 쪽에만 테 (왼쪽 " + rightLitLeft + ", 오른쪽 " + rightLitRight + ")");
		renderer.setLight([1, 0, 0], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		postProcess.setDepthRim({ ...RIM, lightDirectionAmount: 1 });
		const [leftLitLeft, leftLitRight] = readSides();
		check(leftLitLeft > 50 && leftLitRight === 0, "빛 방향을 주지 않으면 렌더러의 해 (왼쪽 " + leftLitLeft + ", 오른쪽 " + leftLitRight + ")");
		postProcess.setDepthRim({ ...RIM, lightDirectionAmount: 0.5 });
		const halfPixels = drawFrame(postProcess, [middleBall]);
		const halfRow = Array.from({ length: SIZE / 2 }, (unused, index) => halfPixels[((SIZE / 2) * SIZE + SIZE / 2 + index) * 4]);
		check(Math.abs(Math.max(...halfRow) - 128) <= 1, "몫 0.5 면 그늘 쪽은 반 (" + Math.max(...halfRow) + ")");
		postProcess.destroy();
	}

	// 그리기마다의 세기.
	{
		const postProcess = createPostProcess();
		postProcess.setDepthRim(RIM);
		const readBall = (options) => drawFrame(postProcess, [[ballMesh, readPlacement(0, 0, -5, 0.8), options]]);
		check(readRedCount(readBall({ depthRimStrength: 0 })) === 0, "세기 0 인 그리기에는 테가 없음");
		const halfRed = readMaximumRed(readBall({ depthRimStrength: 0.5, lineId: 300 }));
		check(Math.abs(halfRed - 128) <= 1, "세기 0.5 (" + halfRed + ")");
		check(postProcess.getDepthRimLineStrength(1) === 1 && postProcess.getDepthRimLineStrength(300) === 1, "그린 뒤 번호의 세기가 돌아옴");
		const fadedRed = readMaximumRed(readBall({ lodFade: 0.25 }));
		check(Math.abs(fadedRed - 64) <= 1, "혼자 사라지는 것은 보이는 몫만큼 (" + fadedRed + ")");
		const enteringRed = readMaximumRed(readBall({ lodFade: -0.25 }));
		check(Math.abs(enteringRed - 191) <= 1, "혼자 나타나는 것은 보이는 몫만큼 (" + enteringRed + ")");
		const pairPixels = drawFrame(postProcess, [[ballMesh, readPlacement(0, 0, -5, 0.8), { lodFade: 0.25 }], [ballMesh, readPlacement(0, 0, -5, 0.8), { lodFade: -0.25 }]]);
		check(isSamePixels(pairPixels, readBall({})), "두 단계가 바뀌는 동안은 테가 그대로");
		const instances = [{ modelMatrix: readPlacement(-1, 0, -5, 0.5), lineId: 40 }, { modelMatrix: readPlacement(1, 0, -5, 0.5) }];
		check(readRedCount(drawFrame(postProcess, [[ballMesh, instances, { depthRimStrength: 0 }]])) === 0 && readRedCount(drawFrame(postProcess, [[ballMesh, instances, {}]])) > 100, "인스턴스마다의 번호에도 세기");
		postProcess.setDepthRimLineStrength(1, 0);
		check(postProcess.getDepthRimLineStrength(1) === 0 && readRedCount(readBall({})) === 0, "번호에 바로 준 세기");
		postProcess.clearDepthRimLineStrengths();
		check(postProcess.getDepthRimLineStrength(1) === 1 && readRedCount(readBall({})) > 100, "세기 비우기");
		postProcess.destroy();
	}

	// 가림과 바깥선.
	{
		const postProcess = createPostProcess({ sampleCount: 4 });
		postProcess.setDepthRim(RIM);
		const lowerWall = readPlacement(0, -0.65, -3.5, 3, 1, 0.1);
		const openPixels = drawFrame(postProcess, [middleBall]);
		const openCount = readRedCount(openPixels, 0, 0, SIZE, 50);
		const passPixels = drawFrame(postProcess, [middleBall], { beforeOpaque: () => renderer.drawMesh(wallMesh, lowerWall) });
		check(openCount > 20 && readRedCount(passPixels, 0, 0, SIZE, 50) === 0 && readRedCount(passPixels, 0, 70) === readRedCount(openPixels, 0, 70), "판에 없는 앞의 것이 테를 가림");
		const afterPixels = drawFrame(postProcess, [middleBall, [wallMesh, lowerWall, { isDrawnAfterPostProcess: true }]]);
		check(readRedCount(afterPixels, 0, 0, SIZE, 50) === 0, "후처리 뒤 그리기가 테를 가림");
		const glassPixels = drawFrame(postProcess, [middleBall, [wallMesh, lowerWall, { blendMode: ToonBlendMode.alpha, alpha: 0.5 }]]);
		const glassRed = readMaximumRed(glassPixels.subarray(0, 50 * SIZE * 4));
		check(Math.abs(glassRed - 128) <= 1, "반 비치는 것 뒤의 테는 반 (" + glassRed + ")");
		const screenOutline = new ScreenOutline(gl);
		screenOutline.setWidth(3);
		screenOutline.setColor([0, 0, 1, 1]);
		const linePixels = drawFrame(postProcess, [middleBall], { screenOutline: screenOutline });
		let lineCount = 0;
		let isLineClean = true;
		for (let index = 0; index < linePixels.length; index += 4) {
			if (linePixels[index + 2] === 255) {
				++lineCount;
				isLineClean = isLineClean && linePixels[index] === 0;
			}
		}
		check(lineCount > 100 && isLineClean && readRedCount(linePixels) > 20, "바깥선 위에는 테가 없음 (선 화소 " + lineCount + ")");
		screenOutline.destroy();
		postProcess.destroy();
	}

	// 알파 출력.
	for (const sampleCount of [0, 4]) {
		const postProcess = createPostProcess({ sampleCount: sampleCount });
		postProcess.setAlphaOutput(true);
		const offPixels = drawFrame(postProcess, [middleBall]);
		postProcess.setDepthRim({ ...RIM, width: 3 });
		const onPixels = drawFrame(postProcess, [middleBall]);
		let isAlphaSame = true;
		let isEmptyClean = true;
		let isPremultiplied = true;
		for (let index = 0; index < onPixels.length; index += 4) {
			isAlphaSame = isAlphaSame && onPixels[index + 3] === offPixels[index + 3];
			isEmptyClean = isEmptyClean && (onPixels[index + 3] > 0 || onPixels[index] === 0);
			isPremultiplied = isPremultiplied && onPixels[index] <= onPixels[index + 3] + 1;
		}
		check(isAlphaSame, "알파 출력: 알파는 그대로 (표본 " + sampleCount + ")");
		check(isEmptyClean && isPremultiplied && readRedCount(onPixels) > 100, "알파 출력: 빈 곳에는 테가 없음 (표본 " + sampleCount + ")");
		postProcess.destroy();
	}

	// 카메라 상대 렌더링과 그리기 줄 없이 그리기.
	{
		const postProcess = createPostProcess();
		postProcess.setDepthRim({ ...RIM, width: 3, lightDirectionAmount: 0.5 });
		const farCamera = new Camera3D();
		farCamera.setPerspective(0.8, 0.1, 100);
		farCamera.setAspectRatio(1);
		farCamera.lookAt(Vector3.create(32, 8, 4), Vector3.create(32, 7, -1), Vector3.create(0, 1, 0));
		const itemList = [[ballMesh, readPlacement(32, 7, -1, 0.8), {}], [wallMesh, readPlacement(32, 5.5, -1, 8, 1, 8), { depthRimStrength: 0 }]];
		const worldPixels = drawFrame(postProcess, itemList, { camera: farCamera });
		renderer.setCameraRelativeRendering(true);
		const relativePixels = drawFrame(postProcess, itemList, { camera: farCamera });
		renderer.setCameraRelativeRendering(false);
		let differentCount = 0;
		for (let index = 0; index < worldPixels.length; index += 4) {
			differentCount += Math.abs(worldPixels[index] - relativePixels[index]) > 2 ? 1 : 0;
		}
		check(readRedCount(worldPixels) > 100 && differentCount <= 4, "카메라 상대 렌더링도 같은 그림 (다른 화소 " + differentCount + ")");

		renderer.setHdrOutput(false);
		output.bind();
		const viewMatrix = farCamera.getViewMatrix();
		const projectionMatrix = farCamera.getProjectionMatrix();
		const drawnList = [];
		postProcess.setDepthRimLineStrength(2, 0);
		postProcess.begin([0, 0, 0]);
		const prepass = postProcess.getAmbientOcclusionPrepass();
		if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
			itemList.forEach(([mesh, matrix], index) => prepass.drawMesh(mesh, matrix, index + 1));
			prepass.endLineIds();
		}
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		itemList.forEach(([mesh, matrix]) => renderer.drawMesh(mesh, matrix));
		renderer.endFrame();
		const stateNameList = ["DEPTH_WRITEMASK", "DEPTH_FUNC", "BLEND_SRC_RGB", "BLEND_DST_RGB", "BLEND_SRC_ALPHA", "BLEND_DST_ALPHA", "CURRENT_PROGRAM", "VERTEX_ARRAY_BINDING", "ACTIVE_TEXTURE", "FRAMEBUFFER_BINDING"];
		const readState = () => stateNameList.map((name) => gl.getParameter(gl[name])).concat([gl.isEnabled(gl.DEPTH_TEST), gl.isEnabled(gl.BLEND), gl.isEnabled(gl.CULL_FACE)]);
		const stateBefore = readState();
		drawnList.push(postProcess.drawDepthRim(null, viewMatrix, projectionMatrix));
		drawnList.push(postProcess.drawDepthRim(prepass.getLineTarget(), viewMatrix, projectionMatrix, renderer.getLightSet().getLightEnvironment().getSunDirection()));
		check(readState().every((value, index) => value === stateBefore[index]), "부르기 전의 GL 상태로 돌아옴");
		postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
		check(drawnList.join() === "false,true" && isSamePixels(readOutputPixels(), worldPixels), "그리기 줄 없이 그린 것도 같은 그림 (" + drawnList + ")");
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
			renderer.drawMesh(ballMesh, middleBall[1]);
			renderer.endFrame();
			postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
			return readOutputPixels();
		};
		const postProcess = createPostProcess();
		const offPixels = drawWithoutQueue(postProcess);
		check(warningList.length === 0, "끄면 알리지 않음");
		postProcess.setDepthRim(RIM);
		const missingPixels = drawWithoutQueue(postProcess);
		drawWithoutQueue(postProcess);
		check(warningList.length === 1 && warningList[0].includes("깊이 림"), "판이 없으면 한 번 알림 (" + warningList.length + ")");
		check(isSamePixels(missingPixels, offPixels), "판이 없으면 그리지 않음");
		const quietPostProcess = createPostProcess();
		quietPostProcess.setDepthRim(RIM);
		drawFrame(quietPostProcess, [middleBall]);
		check(warningList.length === 1, "그리기 줄에 맡기면 알리지 않음");
		console.warn = originalWarn;
		postProcess.destroy();
		quietPostProcess.destroy();
	}

	// 품질 항목. (엔진 대신 globalThis.vanillaEngine 에 품질 설정 하나)
	{
		const qualitySettings = new QualitySettings(QualityLevel.low, null, gl);
		globalThis.vanillaEngine = { getQualitySettings: () => qualitySettings };
		const postProcess = createPostProcess();
		postProcess.setDepthRim(RIM);
		const readIsEnabled = () => {
			postProcess.begin([0, 0, 0]);
			postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
			return postProcess.isDepthRimEnabled();
		};
		const enabledList = [readIsEnabled()];
		qualitySettings.setLevel(QualityLevel.medium);
		const originalWarn = console.warn;
		console.warn = () => {};
		enabledList.push(readIsEnabled());
		qualitySettings.setLevel(QualityLevel.low);
		enabledList.push(readIsEnabled());
		postProcess.setQualityFollowing(QualityItem.depthRim, false);
		enabledList.push(readIsEnabled());
		console.warn = originalWarn;
		check(enabledList.join() === "false,true,false,true", "낮음은 그리지 않고, 따름을 끄면 늘 그림 (" + enabledList + ")");
		delete globalThis.vanillaEngine;
		postProcess.destroy();
	}

	// 두 엔진의 같은 자리 색. (빛을 받는 장면, HDR 과 ACES)
	{
		renderer.setLight([-0.5, -0.8, -0.6], [1.4, 1.3, 1.1], [0.5, 0.55, 0.7], [0.3, 0.27, 0.24]);
		const litBallMesh = createMesh(createSphereGeometry(1, 96, 64), "#d0a080");
		const litBoxMesh = createMesh(createBoxGeometry(1, 1, 1), "#6080a0");
		const litCamera = new Camera3D();
		litCamera.setPerspective(0.8, 0.1, 100);
		litCamera.setAspectRatio(1);
		litCamera.lookAt(Vector3.create(0, 1.2, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const itemList = [[litBallMesh, readPlacement(-0.4, 0, 0, 0.7), {}], [litBoxMesh, readPlacement(0.9, -0.2, -0.6, 0.8), { depthRimStrength: 0.6 }], [litBoxMesh, readPlacement(0, -1.2, 0, 12, 1, 12), { depthRimStrength: 0 }]];
		for (const [name, options] of [["둘레", { width: 6, color: [0.9, 0.6, 0.3], strength: 0.7 }], ["빛 쪽", { width: 6, color: [0.4, 0.8, 1.2], strength: 1, lightDirectionAmount: 0.8 }]]) {
			const postProcess = new PostProcessStack(gl, SIZE, SIZE, { depthBits: 24 });
			postProcess.setBloom(false, 0, 1, 2);
			postProcess.setDepthRim({ isEnabled: true, ...options });
			const pixels = drawFrame(postProcess, itemList, { camera: litCamera, background: [0.1, 0.12, 0.2] });
			probeTable[name] = [[72, 66], [26, 66], [52, 66], [94, 75], [64, 12]].map(([x, y]) => readPixel(pixels, x, y));
			postProcess.destroy();
		}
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
finish("후처리 깊이 림 크롬 시험");
