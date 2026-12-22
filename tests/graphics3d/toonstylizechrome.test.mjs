//==============================================================================
// 툰 그늘 색 텍스처, 얼굴 그림자 맵, 머리카락 이방성 하이라이트의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonstylizechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 UV 가 있는 구 셋, 화면을 바라보는 얇은 판 하나를 그린다.
// - 세 기능을 주지 않거나(텍스처 null, 세기 0, 다른 꼴만 줌) 같은 프레임에 섞어 그려도 주지 않은 그리기는 화소가 그대로다. (기능 비트로 샘플러와 셈이 프로그램에서 빠짐)
// - 그늘 색 텍스처: multiply 와 replace 가 그늘 쪽만 바꾸고 밝은 면(밝은 다섯째)은 그대로다. multiply 는 어떤 화소도 밝게 하지 않는다. 두 꼴은 서로 다르다.
// - 얼굴 그림자 맵: 해를 머리 둘레로 돌리면(앞 30 도에서 뒤 150 도까지) 판의 밝은 화소가 줄고 그늘 경계가 오른쪽으로 옮겨 간다. 옆(90 도)이면 반쯤 밝다.
//   해가 오른쪽(+60 도)일 때와 왼쪽(-60 도)일 때 화면이 좌우로 뒤집혀 맞는다.
// - 머리카락 하이라이트: 띠가 생긴다. hairTangentAxis "v" 면 띠가 가로로, "u" 면 세로로 늘어난다. 둘째 겹만 켜도, 이동 텍스처를 줘도, 이동 값을 바꿔도 화면에 반영된다.
//   컨트롤 텍스처(controlTexture)의 R 과 hairShiftScale 1 은 hairShiftTexture 와 화소까지 같다. hairShiftScale 을 주지 않으면(0) 이동이 없는 화면과 같고, 0.5 면 둘 다와 다르다.
// - GL 오류 없음.
//   견주기는 페이지 안에서 하고 칸마다 다른 화소 수와 셈한 값만 넘긴다.
//   SCREEN_DUMP_PATH 를 주면 새 꼴을 하나도 주지 않은 그림 둘(노멀 맵, 마스크, 매트캡, 상자 투영, 하이라이트, 림을 쓴 구 셋과 판)을 .rgba 로 남긴다.
//   (판끼리 화면 견주기, TOON_STYLIZE_REPOSITORY_PATH 로 다른 저장소를 내줌, 새 꼴이 없는 옛 저장소면 그림만 남기고 끝낸다)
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
const repositoryPath = process.env.TOON_STYLIZE_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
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
		response.end("<!doctype html><title>toon stylize</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas></body>");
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
	result = await page.evaluate(async (isDumped) => {
		const { ToonRenderer, ToonShadeColorBlend, MeshBuilder, createSphereGeometry, createBoxGeometry, Matrix4, Vector3 } = await import("/import.js");
		const width = 480;
		const height = 200;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(0.62, 48, 24), Matrix4.createIdentity(), "#c8b8a0", { hasOutline: false });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		const panelBuilder = new MeshBuilder();
		panelBuilder.addPart(createBoxGeometry(1.4, 1.4, 0.01), Matrix4.createIdentity(), "#e0d0c0", { hasOutline: false });
		const panelMesh = renderer.createMesh(panelBuilder.readArrays());
		const createTexture = (textureWidth, textureHeight, data, isColorData) => {
			return renderer.createTexture({ width: textureWidth, height: textureHeight, data: data }, { isMipmapped: false, isRepeated: true, isColorData: isColorData });
		};
		// 그늘 색 둘. (곱할 붉은 기, 바꿀 푸른 색)
		const tintTexture = createTexture(1, 1, new Uint8Array([230, 140, 160, 255]), true);
		const blueTexture = createTexture(1, 1, new Uint8Array([90, 140, 255, 255]), true);
		// 얼굴 그림자 맵: u 가 커질수록 문턱이 커지는 기울기. (빛이 오른쪽에서 올 때 오른쪽부터 밝다)
		const faceData = new Uint8Array(64 * 4);
		for (let index = 0; index < 64; index++) {
			const threshold = Math.round(index / 63 * 255);
			faceData.set([threshold, threshold, threshold, 255], index * 4);
		}
		const faceTexture = renderer.createTexture({ width: 64, height: 1, data: faceData }, { isMipmapped: false, isRepeated: false, isColorData: false });
		// 머리카락 이동 텍스처: u 쪽으로 넉 줄마다 0 과 255. (결마다 띠가 엇갈림)
		const shiftData = new Uint8Array(16 * 4);
		for (let index = 0; index < 16; index++) {
			const shift = Math.floor(index / 2) % 2 === 0 ? 0 : 255;
			shiftData.set([shift, shift, shift, 255], index * 4);
		}
		const shiftTexture = renderer.createTexture({ width: 16, height: 1, data: shiftData }, { isMipmapped: false, isRepeated: true, isFiltered: false, isColorData: false });
		// 새 꼴을 주지 않은 그림의 재료. (노멀 맵, 마스크, 매트캡, 상자 투영)
		const normalData = new Uint8Array(4 * 4 * 4);
		for (let index = 0; index < 16; index++) {
			normalData.set(Math.floor(index / 4) % 2 === 0 ? [128, 204, 230, 255] : [128, 52, 230, 255], index * 4);
		}
		const normalTexture = createTexture(4, 4, normalData, false);
		const maskData = new Uint8Array(4 * 4 * 4);
		for (let index = 0; index < 16; index++) {
			maskData.set([Math.floor(index / 4) % 2 === 0 ? 255 : 0, 255, 255, 0], index * 4);
		}
		const maskTexture = renderer.createTexture({ width: 4, height: 4, data: maskData }, { isMipmapped: false, isRepeated: true, isFiltered: false, isColorData: false });
		const matcapTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([60, 60, 70, 255, 255, 255, 255, 255, 60, 60, 70, 255, 160, 160, 180, 255]) }, { isMipmapped: false, isRepeated: false });
		const checkerTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([240, 240, 240, 255, 40, 40, 40, 255, 40, 40, 40, 255, 240, 240, 240, 255]) }, { isMipmapped: false, isRepeated: true, isFiltered: false });
		const sphereView = Matrix4.createLookAt(Vector3.create(0, 0.8, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const panelView = Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.6, width / height, 0.1, 50);
		// 구의 이음매(u = 0)를 뒤로 돌린다.
		const sphereTurn = Matrix4.createRotationY(Math.PI);
		const sphereMatrixList = [-1.6, 0, 1.6].map((offsetX) => {
			const matrix = Matrix4.createTranslation(offsetX, 0, 0);
			matrix.multiply(sphereTurn);
			return matrix;
		});
		const clearFrame = () => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.2, 0.25, 0.3, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
		};
		const readPixels = () => {
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const readSphereFrame = (optionsList) => {
			clearFrame();
			renderer.beginFrameWithMatrices(sphereView, projectionMatrix);
			optionsList.forEach((options, index) => {
				renderer.drawMesh(sphereMesh, sphereMatrixList[index], options);
			});
			renderer.endFrame();
			return readPixels();
		};
		const readPanelFrame = (options) => {
			clearFrame();
			renderer.beginFrameWithMatrices(panelView, projectionMatrix);
			renderer.drawMesh(panelMesh, Matrix4.createIdentity(), options);
			renderer.endFrame();
			return readPixels();
		};
		// 칸마다 다른 화소 수. (칸 0, 1, 2 는 x 0 ~ 179, 180 ~ 299, 300 ~ 479)
		const readColumn = (pixelX) => {
			return pixelX < 180 ? 0 : (pixelX < 300 ? 1 : 2);
		};
		const isSamePixel = (first, second, index) => {
			return first[index] === second[index] && first[index + 1] === second[index + 1] && first[index + 2] === second[index + 2];
		};
		const countDifferences = (first, second) => {
			const differentCounts = [0, 0, 0];
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (!isSamePixel(first, second, index)) {
						differentCounts[readColumn(pixelX)]++;
					}
				}
			}
			return differentCounts;
		};
		// 칸 하나의 구 화소를 밝기 차례로 놓고 밝은 다섯째와 어두운 다섯째가 바뀐 수, 밝아진 화소 수.
		const readShadeChange = (plain, changed, column) => {
			const background = [plain[0], plain[1], plain[2]];
			const sphereList = [];
			let changedCount = 0;
			let brightenedCount = 0;
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					if (readColumn(pixelX) !== column) {
						continue;
					}
					const index = (pixelY * width + pixelX) * 4;
					if (plain[index] === background[0] && plain[index + 1] === background[1] && plain[index + 2] === background[2]) {
						continue;
					}
					const isChanged = !isSamePixel(plain, changed, index);
					changedCount += isChanged ? 1 : 0;
					if (changed[index] > plain[index] || changed[index + 1] > plain[index + 1] || changed[index + 2] > plain[index + 2]) {
						brightenedCount++;
					}
					sphereList.push({ brightness: plain[index] + plain[index + 1] + plain[index + 2], isChanged: isChanged });
				}
			}
			sphereList.sort((first, second) => first.brightness - second.brightness);
			const fifth = Math.floor(sphereList.length / 5);
			const darkChanged = sphereList.slice(0, fifth).filter((entry) => entry.isChanged).length;
			const brightChanged = sphereList.slice(sphereList.length - fifth).filter((entry) => entry.isChanged).length;
			return { sphereCount: sphereList.length, fifth: fifth, darkChanged: darkChanged, brightChanged: brightChanged, changedCount: changedCount, brightenedCount: brightenedCount };
		};
		// 판의 밝은 화소 수와 그늘 경계(줄마다 밝은 화소가 시작하는 x 의 가운데값). (판 화소의 가장 어두운 것과 가장 밝은 것의 가운데로 가른다)
		const readPanelLight = (pixels) => {
			const background = [pixels[0], pixels[1], pixels[2]];
			let darkest = 765;
			let brightest = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				if (pixels[index] === background[0] && pixels[index + 1] === background[1] && pixels[index + 2] === background[2]) {
					continue;
				}
				const brightness = pixels[index] + pixels[index + 1] + pixels[index + 2];
				darkest = Math.min(darkest, brightness);
				brightest = Math.max(brightest, brightness);
			}
			const middle = (darkest + brightest) * 0.5;
			let panelCount = 0;
			let litCount = 0;
			const edgeList = [];
			for (let pixelY = 0; pixelY < height; pixelY++) {
				let rowStart = -1;
				let rowEdge = -1;
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (pixels[index] === background[0] && pixels[index + 1] === background[1] && pixels[index + 2] === background[2]) {
						continue;
					}
					panelCount++;
					rowStart = rowStart < 0 ? pixelX : rowStart;
					if (pixels[index] + pixels[index + 1] + pixels[index + 2] > middle) {
						litCount++;
						rowEdge = rowEdge < 0 ? pixelX : rowEdge;
					}
				}
				if (rowStart >= 0 && rowEdge >= 0) {
					edgeList.push(rowEdge);
				}
			}
			edgeList.sort((first, second) => first - second);
			return { panelCount: panelCount, litCount: litCount, edge: edgeList.length > 0 ? edgeList[Math.floor(edgeList.length / 2)] : -1, darkest: darkest, brightest: brightest };
		};
		// 좌우를 뒤집어 견준 다른 화소 수와 가장 큰 채널 차.
		const readMirrorDifference = (first, second) => {
			let differentCount = 0;
			let largestDifference = 0;
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					const mirrorIndex = (pixelY * width + (width - 1 - pixelX)) * 4;
					const difference = Math.max(Math.abs(first[index] - second[mirrorIndex]), Math.abs(first[index + 1] - second[mirrorIndex + 1]), Math.abs(first[index + 2] - second[mirrorIndex + 2]));
					differentCount += difference > 0 ? 1 : 0;
					largestDifference = Math.max(largestDifference, difference);
				}
			}
			return { differentCount: differentCount, largestDifference: largestDifference };
		};
		// 바뀐 화소의 자리 퍼짐. (칸 하나에서 x, y 의 분산과 y 의 평균)
		const readSpread = (plain, changed, column) => {
			const pointList = [];
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (readColumn(pixelX) === column && !isSamePixel(plain, changed, index)) {
						pointList.push([pixelX, pixelY]);
					}
				}
			}
			const count = Math.max(pointList.length, 1);
			const meanX = pointList.reduce((sum, point) => sum + point[0], 0) / count;
			const meanY = pointList.reduce((sum, point) => sum + point[1], 0) / count;
			const varianceX = pointList.reduce((sum, point) => sum + (point[0] - meanX) * (point[0] - meanX), 0) / count;
			const varianceY = pointList.reduce((sum, point) => sum + (point[1] - meanY) * (point[1] - meanY), 0) / count;
			return { count: pointList.length, varianceX: varianceX, varianceY: varianceY, meanY: meanY };
		};
		const frames = {};
		// 1. 새 꼴을 주지 않은 그림. (기존 기능을 많이 켬, 판끼리 견주기의 화면)
		renderer.setSpecular(0.6, 64, 0, [1, 1, 1]);
		renderer.setRimLight([0.5, 0.55, 0.7], 3, 0.2, 0);
		const legacyOptionsList = [{ normalTexture: normalTexture, normalScale: 1.5, uvTransform: [0, 0, 6, 6] }, { maskTexture: maskTexture, matcapTexture: matcapTexture, matcapStrength: 0.6, uvTransform: [0, 0, 8, 8] }, { baseColorTexture: checkerTexture, boxProjectionScale: 2, normalTexture: normalTexture }];
		frames.legacy = readSphereFrame(legacyOptionsList);
		frames.legacyPanel = readPanelFrame({});
		if (ToonShadeColorBlend === undefined) {
			// 판끼리 견주기에서 새 꼴이 없는 옛 저장소면 그림만 남기고 끝낸다.
			return { isOldRepository: true, legacyDump: Array.from(frames.legacy), legacyPanelDump: Array.from(frames.legacyPanel) };
		}
		frames.plain = readSphereFrame([{}, {}, {}]);
		// 2. 기능을 켜지 않은 꼴. (텍스처 null, 세기 0, 다른 칸만 줌)
		frames.offNull = readSphereFrame([{ shadeColorTexture: null }, { faceShadowTexture: null }, { hairHighlightStrength: 0, hairHighlightSecondaryStrength: 0 }]);
		frames.offOther = readSphereFrame([{ shadeColorBlend: ToonShadeColorBlend.replace }, { faceForward: [1, 0, 0], faceRight: [0, 0, -1], faceShadowSoftness: 0.3 }, { hairHighlightColor: [1, 0, 0], hairTangentAxis: "u", hairShiftTexture: shiftTexture, hairHighlightExponent: 4 }]);
		frames.legacyOff = readSphereFrame(legacyOptionsList.map((options) => Object.assign({ shadeColorTexture: null, faceShadowTexture: null, hairHighlightStrength: 0 }, options)));
		// 3. 같은 프레임에 섞어 그리기. (칸 0 은 그늘 색, 칸 1 은 꼴 없음, 칸 2 는 머리카락)
		frames.mixed = readSphereFrame([{ shadeColorTexture: blueTexture, shadeColorBlend: ToonShadeColorBlend.replace }, {}, { hairHighlightStrength: 0.8 }]);
		frames.mixedFace = readSphereFrame([{}, { faceShadowTexture: faceTexture }, {}]);
		// 4. 그늘 색 텍스처. (하이라이트와 림을 끈 그림으로, 밝기가 확산 몫만이다)
		const diffuse = (options) => {
			return Object.assign({ specularScale: 0, rimScale: 0 }, options);
		};
		frames.diffusePlain = readSphereFrame([diffuse({}), diffuse({}), diffuse({})]);
		frames.shadeMultiply = readSphereFrame([diffuse({ shadeColorTexture: tintTexture }), diffuse({ shadeColorTexture: tintTexture, shadeColorBlend: ToonShadeColorBlend.multiply }), diffuse({ shadeColorTexture: blueTexture, shadeColorBlend: ToonShadeColorBlend.replace })]);
		frames.shadeExplicit = readSphereFrame([diffuse({ shadeColorTexture: tintTexture, shadeColorBlend: ToonShadeColorBlend.multiply }), diffuse({}), diffuse({})]);
		// 5. 머리카락 하이라이트. (해를 앞 위에, 하이라이트와 림은 끄고 띠만 본다)
		renderer.setSpecular(0, 64, 0, [1, 1, 1]);
		renderer.setRimLight([0, 0, 0], 0, 0.2, 0);
		renderer.setSunDirection([-0.3, -0.5, -1]);
		frames.hairPlain = readSphereFrame([{}, {}, {}]);
		frames.hairAxis = readSphereFrame([{ hairHighlightStrength: 1, hairTangentAxis: "v" }, { hairHighlightStrength: 1, hairTangentAxis: "u" }, { hairHighlightSecondaryStrength: 1 }]);
		frames.hairLayers = readSphereFrame([{ hairHighlightStrength: 1, hairHighlightSecondaryStrength: 1 }, { hairHighlightStrength: 1, hairShiftTexture: shiftTexture, uvTransform: [0, 0, 4, 1] }, { hairHighlightStrength: 1, hairHighlightShift: -0.3 }]);
		frames.hairShiftReference = readSphereFrame([{ hairHighlightStrength: 1 }, { hairHighlightStrength: 1, uvTransform: [0, 0, 4, 1] }, { hairHighlightStrength: 1 }]);
		frames.hairControl = readSphereFrame([{ hairHighlightStrength: 1, hairHighlightSecondaryStrength: 1 }, { hairHighlightStrength: 1, controlTexture: shiftTexture, hairShiftScale: 1, uvTransform: [0, 0, 4, 1] }, { hairHighlightStrength: 1, hairHighlightShift: -0.3 }]);
		frames.hairControlOff = readSphereFrame([{ hairHighlightStrength: 1 }, { hairHighlightStrength: 1, controlTexture: shiftTexture, uvTransform: [0, 0, 4, 1] }, { hairHighlightStrength: 1 }]);
		frames.hairControlHalf = readSphereFrame([{ hairHighlightStrength: 1, hairHighlightSecondaryStrength: 1 }, { hairHighlightStrength: 1, controlTexture: shiftTexture, hairShiftScale: 0.5, uvTransform: [0, 0, 4, 1] }, { hairHighlightStrength: 1, hairHighlightShift: -0.3 }]);
		// 6. 얼굴 그림자 맵. (판을 정면에서, 해를 머리 둘레 수평으로 돌린다, 각은 앞에서 오른쪽으로)
		const readFaceFrame = (degree) => {
			const radian = degree * Math.PI / 180;
			renderer.setSunDirection([-Math.sin(radian), 0, -Math.cos(radian)]);
			return readPanelFrame({ faceShadowTexture: faceTexture, faceForward: [0, 0, 1], faceRight: [1, 0, 0], faceShadowSoftness: 0.02 });
		};
		const faceDegreeList = [30, 60, 90, 120, 150];
		const faceLightList = faceDegreeList.map((degree) => readPanelLight(readFaceFrame(degree)));
		frames.faceRight = readFaceFrame(60);
		frames.faceLeft = readFaceFrame(-60);
		frames.faceSideRight = readFaceFrame(90);
		frames.faceSideLeft = readFaceFrame(-90);
		renderer.setSunDirection([-1, 0, 0]);
		frames.facePlainSide = readPanelFrame({});
		const error = webGL2RenderingContext.getError();
		return {
			error: error,
			legacyDump: isDumped ? Array.from(frames.legacy) : null,
			legacyPanelDump: isDumped ? Array.from(frames.legacyPanel) : null,
			offNull: countDifferences(frames.plain, frames.offNull),
			offOther: countDifferences(frames.plain, frames.offOther),
			legacyOff: countDifferences(frames.legacy, frames.legacyOff),
			mixedPlain: countDifferences(frames.plain, frames.mixed),
			mixedFacePlain: countDifferences(frames.plain, frames.mixedFace),
			shadeMultiplyDefault: readShadeChange(frames.diffusePlain, frames.shadeMultiply, 0),
			shadeMultiply: readShadeChange(frames.diffusePlain, frames.shadeMultiply, 1),
			shadeReplace: readShadeChange(frames.diffusePlain, frames.shadeMultiply, 2),
			shadeDefault: countDifferences(frames.shadeMultiply, frames.shadeExplicit),
			hairVertical: readSpread(frames.hairPlain, frames.hairAxis, 0),
			hairHorizontal: readSpread(frames.hairPlain, frames.hairAxis, 1),
			hairSecondary: readSpread(frames.hairPlain, frames.hairAxis, 2),
			hairLayers: countDifferences(frames.hairAxis, frames.hairLayers),
			hairShiftTexture: countDifferences(frames.hairShiftReference, frames.hairLayers),
			hairShiftMoved: readSpread(frames.hairPlain, frames.hairLayers, 2),
			hairShiftOriginal: readSpread(frames.hairPlain, frames.hairShiftReference, 2),
			hairControlSame: countDifferences(frames.hairLayers, frames.hairControl),
			hairControlOff: countDifferences(frames.hairShiftReference, frames.hairControlOff),
			hairControlHalf: [countDifferences(frames.hairLayers, frames.hairControlHalf)[1], countDifferences(frames.hairShiftReference, frames.hairControlHalf)[1]],
			faceLightList: faceLightList,
			faceMirror: readMirrorDifference(frames.faceRight, frames.faceLeft),
			faceSideMirror: readMirrorDifference(frames.faceSideRight, frames.faceSideLeft),
			faceSideLight: readPanelLight(frames.faceSideRight),
			facePlainSide: readPanelLight(frames.facePlainSide),
		};
	}, process.env.SCREEN_DUMP_PATH !== undefined);
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

if (process.env.SCREEN_DUMP_PATH) {
	fs.writeFileSync(process.env.SCREEN_DUMP_PATH + "_legacy.rgba", Buffer.from(result.legacyDump));
	fs.writeFileSync(process.env.SCREEN_DUMP_PATH + "_legacypanel.rgba", Buffer.from(result.legacyPanelDump));
}
if (result.isOldRepository === true) {
	console.log("옛 저장소라 새 꼴을 주지 않은 그림만 남김 (" + process.env.SCREEN_DUMP_PATH + ")");
	process.exit(0);
}
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
console.log("  끈 꼴(텍스처 null, 세기 0): 칸마다 다른 화소 " + result.offNull.join(", ") + ", 다른 칸만 준 꼴: " + result.offOther.join(", ") + ", 기존 기능에 끈 꼴을 더함: " + result.legacyOff.join(", "));
check(result.offNull.every((count) => count === 0), "텍스처 null, 세기 0 은 주지 않은 그리기와 화소가 같음");
check(result.offOther.every((count) => count === 0), "텍스처나 세기 없이 다른 칸만 준 꼴은 주지 않은 그리기와 화소가 같음");
check(result.legacyOff.every((count) => count === 0), "노멀 맵, 마스크, 매트캡, 상자 투영 그리기에 끈 꼴을 더해도 화소가 같음");
console.log("  섞어 그린 프레임: 꼴 없는 칸 대 그대로 " + result.mixedPlain[1] + ", 얼굴 맵 옆 칸 " + result.mixedFacePlain[0] + ", " + result.mixedFacePlain[2] + ", 켠 칸 " + result.mixedPlain[0] + ", " + result.mixedPlain[2] + ", " + result.mixedFacePlain[1]);
check(result.mixedPlain[1] === 0 && result.mixedFacePlain[0] === 0 && result.mixedFacePlain[2] === 0, "같은 프레임의 꼴 없는 그리기는 화소 그대로");
check(result.mixedPlain[0] > 300 && result.mixedPlain[2] > 50 && result.mixedFacePlain[1] > 300, "같은 프레임의 켠 그리기는 바뀜 (" + result.mixedPlain[0] + ", " + result.mixedPlain[2] + ", " + result.mixedFacePlain[1] + ")");
for (const [name, change] of [["multiply 기본", result.shadeMultiplyDefault], ["multiply", result.shadeMultiply], ["replace", result.shadeReplace]]) {
	console.log("  그늘 색 " + name + ": 구 화소 " + change.sphereCount + " 가운데 바뀐 것 " + change.changedCount + ", 어두운 다섯째 " + change.fifth + " 가운데 " + change.darkChanged + ", 밝은 다섯째 가운데 " + change.brightChanged + ", 밝아진 것 " + change.brightenedCount);
	check(change.sphereCount > 2000, "구가 그려짐 (" + change.sphereCount + ")");
	check(change.changedCount > 500, "그늘 색 " + name + " 은 그늘 쪽을 바꿈 (" + change.changedCount + ")");
	check(change.darkChanged === change.fifth, "그늘 색 " + name + " 은 어두운 다섯째를 모두 바꿈 (" + change.darkChanged + " / " + change.fifth + ")");
	check(change.brightChanged === 0, "그늘 색 " + name + " 은 밝은 면(밝은 다섯째)을 그대로 둠 (" + change.brightChanged + ")");
}
check(result.shadeMultiplyDefault.brightenedCount === 0 && result.shadeMultiply.brightenedCount === 0, "multiply 는 어떤 화소도 밝게 하지 않음");
check(result.shadeReplace.brightenedCount > 300, "replace 는 그늘 쪽을 텍셀 색(밝은 파랑)으로 바꿈 (" + result.shadeReplace.brightenedCount + ")");
check(result.shadeDefault[0] === 0, "shadeColorBlend 를 주지 않으면 multiply 와 화소가 같음 (" + result.shadeDefault[0] + ")");
const vertical = result.hairVertical;
const horizontal = result.hairHorizontal;
console.log("  머리카락 띠 v 결: 화소 " + vertical.count + ", 분산 x " + vertical.varianceX.toFixed(1) + ", y " + vertical.varianceY.toFixed(1) + " / u 결: 화소 " + horizontal.count + ", 분산 x " + horizontal.varianceX.toFixed(1) + ", y " + horizontal.varianceY.toFixed(1));
check(vertical.count > 150 && horizontal.count > 150, "머리카락 하이라이트 띠가 생김 (" + vertical.count + ", " + horizontal.count + ")");
check(vertical.varianceX > vertical.varianceY * 2, "hairTangentAxis v 면 띠가 가로로 늘어남");
check(horizontal.varianceY > horizontal.varianceX * 2, "hairTangentAxis u 면 띠가 세로로 늘어남");
console.log("  둘째 겹만: 화소 " + result.hairSecondary.count + ", 두 겹 대 첫째 겹 다른 화소 " + result.hairLayers[0] + ", 이동 텍스처 대 없음 " + result.hairShiftTexture[1] + ", 이동 -0.3 띠 y 평균 " + result.hairShiftMoved.meanY.toFixed(1) + " 대 0.1 " + result.hairShiftOriginal.meanY.toFixed(1));
check(result.hairSecondary.count > 150, "둘째 겹만 켜도 띠가 생김 (" + result.hairSecondary.count + ")");
check(result.hairLayers[0] > 50, "둘째 겹을 더하면 화면이 바뀜 (" + result.hairLayers[0] + ")");
check(result.hairShiftTexture[1] > 50, "이동 텍스처가 띠를 바꿈 (" + result.hairShiftTexture[1] + ")");
check(Math.abs(result.hairShiftMoved.meanY - result.hairShiftOriginal.meanY) > 3, "hairHighlightShift 가 띠를 옮김");
check(result.hairControlSame.every((count) => count === 0), "controlTexture R 과 hairShiftScale 1 은 hairShiftTexture 와 화소까지 같음 (" + result.hairControlSame.join(", ") + ")");
check(result.hairControlOff.every((count) => count === 0), "hairShiftScale 을 주지 않은 controlTexture 는 이동이 없는 화면과 같음 (" + result.hairControlOff.join(", ") + ")");
check(result.hairControlHalf[0] > 0 && result.hairControlHalf[1] > 0, "hairShiftScale 0.5 는 배 1 과도, 이동 없음과도 다름 (" + result.hairControlHalf.join(", ") + ")");
const faceSummary = describeFaceLight(result.faceLightList);
function describeFaceLight(list) {
	return list.map((light) => (light.litCount / light.panelCount * 100).toFixed(1) + "% (경계 x " + light.edge + ")").join(", ");
}
console.log("  얼굴 그림자 맵 해 30, 60, 90, 120, 150 도: 밝은 화소 " + faceSummary);
for (let index = 0; index < result.faceLightList.length; index++) {
	check(result.faceLightList[index].panelCount > 15000, "판이 그려짐 (" + result.faceLightList[index].panelCount + ")");
	if (index > 0) {
		check(result.faceLightList[index].litCount < result.faceLightList[index - 1].litCount, "해가 뒤로 돌수록 밝은 화소가 줆");
		check(result.faceLightList[index].edge > result.faceLightList[index - 1].edge, "해가 뒤로 돌수록 그늘 경계가 오른쪽으로 옮겨 감");
	}
}
const sideFraction = result.faceSideLight.litCount / result.faceSideLight.panelCount;
check(sideFraction > 0.45 && sideFraction < 0.55, "해가 옆(90 도)이면 판이 반쯤 밝음 (" + (sideFraction * 100).toFixed(1) + "%)");
check(result.facePlainSide.brightest - result.facePlainSide.darkest < 3, "얼굴 맵을 주지 않은 판은 해가 옆이어도 고른 밝기 (" + result.facePlainSide.darkest + " ~ " + result.facePlainSide.brightest + ")");
console.log("  좌우 거울: 해 +60 도 대 -60 도 다른 화소 " + result.faceMirror.differentCount + " (가장 큰 차 " + result.faceMirror.largestDifference + "), +90 도 대 -90 도 " + result.faceSideMirror.differentCount + " (가장 큰 차 " + result.faceSideMirror.largestDifference + ")");
// 실수 셈의 차례가 좌우에서 달라 반올림이 GPU 에 따라 한 단계 갈린다.
check(result.faceMirror.largestDifference <= 1 && result.faceSideMirror.largestDifference <= 1, "해가 오른쪽일 때와 왼쪽일 때 화면이 좌우로 뒤집혀 맞음");
console.log("툰 그늘 색 텍스처, 얼굴 그림자 맵, 머리카락 하이라이트 크롬 시험 통과 (" + checkCount + " 검사)");
