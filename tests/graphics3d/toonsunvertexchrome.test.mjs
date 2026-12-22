//==============================================================================
// 툰 해 방향 덮기와 꼭짓점 그늘의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonsunvertexchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 구를 화면 세 칸에 하나씩 그린다. 바탕빛(하늘, 땅)과 채움 빛은 0 이라 몸 색은 해가 주는 확산 몫뿐이다.
// - 끈 값은 화소가 그대로다: 덮을 방향 null, 길이 0, 수가 아닌 방향, 문턱 배 0, 확산 세기 0, 채널이 아닌 이름은 주지 않은 그리기와 같다. 무늬 칸 값만 다른 모형도 끈 그리기는 같다.
// - 꼭짓점 그늘 문턱: 무늬 칸 [1, 0, 0.5, 0.25] 의 채널 x 와 배 0.3 은 shadeOffset 0.3, y 는 -0.3, w 와 배 0.4 는 -0.2, z 는 0 과 화소가 같다. ((채널 x 2 - 1) x 배)
// - 꼭짓점 확산 세기: k = mix(1, 채널, 세기) 가 0 이면(채널 y, 세기 1) 해가 옆에 있어도 구 화소가 모두 바탕색 c 다. 채널 z 세기 1 과 채널 y 세기 0.5 는 둘 다 k = 0.5 라 화소가 같다.
// - 해 방향 덮기: 월드 공간 replace 는 장면 해를 그 방향으로 둔 그리기와 화소가 같다. (하이라이트와 림을 켠 채로, 그림자 맵은 진짜 해 그대로라 그림자 없는 장면에서 본다)
//   모형 공간은 돌린 모형의 행렬 3x3 을 곱한 월드 방향과 같고, 모형을 돌리면 밝은 쪽이 같이 돈다. 카메라 공간은 보기 돌림의 전치를 곱한 월드 방향과 같다.
//   add 는 장면 해 방향(길이 1)에 덮을 방향을 더해 정규화한 방향의 해와 같고, 더해 0 이 되면 장면 해 그대로다.
// - 해를 앞에서 덮은 가운데 화소는 c 다. (감마 색 공간에서 확산 몫 1)
// - GL 오류가 없다.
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
		response.end("<!doctype html><title>toon sun vertex</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas></body>");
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
		const { ToonRenderer, ToonSunDirectionSpace, ToonSunDirectionBlend, ToonVertexDetailChannel, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } = await import("/import.js");
		const width = 480;
		const height = 200;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const geometry = createSphereGeometry(0.62, 48, 24);
		const plainBuilder = new MeshBuilder();
		plainBuilder.addPart(geometry, Matrix4.createIdentity(), "#c8b8a0", { hasOutline: true });
		const plainMesh = renderer.createMesh(plainBuilder.readArrays());
		const detailBuilder = new MeshBuilder();
		detailBuilder.addPart(geometry, Matrix4.createIdentity(), "#c8b8a0", { hasOutline: true, detail: [1, 0, 0.5, 0.25] });
		const detailMesh = renderer.createMesh(detailBuilder.readArrays());
		const frontViewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const backViewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, -4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.6, width / height, 0.1, 50);
		// 하이라이트, 림, 바깥선 없이 확산 몫만. (칸마다 꼴을 덮어 준다)
		const plainOptions = { specularScale: 0, rimScale: 0, hasOutline: false };
		const readColumnMatrix = (index, angle) => {
			const matrix = Matrix4.createTranslation(-1.6 + 1.6 * index, 0, 0);
			if (angle !== 0) {
				matrix.multiply(Matrix4.createRotationY(angle));
			}
			return matrix;
		};
		const readFrame = (mesh, optionsList, viewMatrix = frontViewMatrix, angles = [0, 0, 0]) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.2, 0.25, 0.3, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			optionsList.forEach((options, index) => {
				renderer.drawMesh(mesh, readColumnMatrix(index, angles[index]), Object.assign({}, plainOptions, options));
			});
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 칸마다 다른 화소 수. (칸 0, 1, 2 는 x 0 ~ 179, 180 ~ 299, 300 ~ 479)
		const readColumn = (pixelX) => {
			return pixelX < 180 ? 0 : (pixelX < 300 ? 1 : 2);
		};
		const countDifferences = (first, second) => {
			const differentCounts = [0, 0, 0];
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
						differentCounts[readColumn(pixelX)]++;
					}
				}
			}
			return differentCounts;
		};
		const readPixel = (pixels, pixelX, pixelY) => {
			const index = (pixelY * width + pixelX) * 4;
			return [pixels[index], pixels[index + 1], pixels[index + 2]];
		};
		// 칸 하나의 구 화소 범위. (바탕과 같은 화소는 뺀다)
		const readSphereRange = (plain, adjusted, column) => {
			const background = [plain[0], plain[1], plain[2]];
			const minimum = [255, 255, 255];
			const maximum = [0, 0, 0];
			let sphereCount = 0;
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (readColumn(pixelX) !== column || (plain[index] === background[0] && plain[index + 1] === background[1] && plain[index + 2] === background[2])) {
						continue;
					}
					sphereCount++;
					for (let channel = 0; channel < 3; channel++) {
						minimum[channel] = Math.min(minimum[channel], adjusted[index + channel]);
						maximum[channel] = Math.max(maximum[channel], adjusted[index + channel]);
					}
				}
			}
			return { sphereCount: sphereCount, minimum: minimum, maximum: maximum };
		};
		// 모형 행렬 3x3 x 방향. (열 차례 행렬)
		const transformDirection = (matrix, direction) => {
			const elements = matrix.getElements();
			return [0, 1, 2].map((row) => elements[row] * direction[0] + elements[4 + row] * direction[1] + elements[8 + row] * direction[2]);
		};
		const normalize = (direction) => {
			const length = Math.hypot(direction[0], direction[1], direction[2]);
			return direction.map((value) => value / length);
		};
		const frames = {};
		// 해는 오른쪽 옆에서. (가운데 화소가 그늘 경계)
		const sideSun = [-1, 0, 0];
		renderer.setLight(sideSun, [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		frames.plain = readFrame(plainMesh, [{}, {}, {}]);
		frames.detailPlain = readFrame(detailMesh, [{}, {}, {}]);
		frames.offFirst = readFrame(detailMesh, [{ sunDirectionOverride: null }, { vertexShadeOffsetChannel: ToonVertexDetailChannel.x, vertexShadeOffsetScale: 0 }, { vertexDiffuseChannel: ToonVertexDetailChannel.y, vertexDiffuseStrength: 0 }]);
		frames.offSecond = readFrame(detailMesh, [{ vertexShadeOffsetChannel: "q", vertexDiffuseChannel: "q" }, { sunDirectionOverride: [0, 0, 0] }, { sunDirectionOverride: [Number.NaN, 0, 1] }]);
		// 꼭짓점 그늘 문턱.
		frames.offsetOn = readFrame(detailMesh, [{ vertexShadeOffsetChannel: ToonVertexDetailChannel.x, vertexShadeOffsetScale: 0.3 }, { vertexShadeOffsetChannel: ToonVertexDetailChannel.y, vertexShadeOffsetScale: 0.3 }, { vertexShadeOffsetChannel: ToonVertexDetailChannel.w, vertexShadeOffsetScale: 0.4 }]);
		frames.offsetReference = readFrame(detailMesh, [{ shadeOffset: 0.3 }, { shadeOffset: -0.3 }, { shadeOffset: -0.2 }]);
		frames.offsetHalf = readFrame(detailMesh, [{ vertexShadeOffsetChannel: ToonVertexDetailChannel.z, vertexShadeOffsetScale: 0.3 }, {}, {}]);
		// 꼭짓점 확산 세기.
		frames.diffuseOn = readFrame(detailMesh, [{ vertexDiffuseChannel: ToonVertexDetailChannel.y, vertexDiffuseStrength: 1 }, { vertexDiffuseChannel: ToonVertexDetailChannel.z, vertexDiffuseStrength: 1 }, { vertexDiffuseChannel: ToonVertexDetailChannel.y, vertexDiffuseStrength: 0.5 }]);
		frames.diffuseHalfReference = readFrame(detailMesh, [{ vertexDiffuseChannel: ToonVertexDetailChannel.y, vertexDiffuseStrength: 1 }, { vertexDiffuseChannel: ToonVertexDetailChannel.z, vertexDiffuseStrength: 1 }, { vertexDiffuseChannel: ToonVertexDetailChannel.z, vertexDiffuseStrength: 1 }]);
		frames.diffuseOne = readFrame(detailMesh, [{ vertexDiffuseChannel: ToonVertexDetailChannel.x, vertexDiffuseStrength: 1 }, {}, {}]);
		// 해 방향 덮기: 월드 공간 replace. (하이라이트와 림을 켠다)
		const litOptions = { specularScale: 1, rimScale: 1 };
		const diagonalSun = [-0.6, -0.5, -0.62];
		frames.worldOverride = readFrame(plainMesh, [{ ...litOptions, sunDirectionOverride: diagonalSun, sunDirectionSpace: ToonSunDirectionSpace.world }, { ...litOptions, sunDirectionOverride: diagonalSun, sunDirectionSpace: ToonSunDirectionSpace.world, sunDirectionBlend: ToonSunDirectionBlend.replace }, {}]);
		// 해 방향 덮기: 모형 공간. (칸 0, 1 은 돌린 모형, 칸 2 는 돌리지 않은 모형)
		const objectDirection = [-1, -0.3, -0.4];
		const angles = [0.9, -1.3, 0];
		frames.objectOverride = readFrame(plainMesh, [0, 1, 2].map(() => ({ sunDirectionOverride: objectDirection, sunDirectionSpace: ToonSunDirectionSpace.object })), frontViewMatrix, angles);
		frames.objectReference = readFrame(plainMesh, [0, 1, 2].map((index) => ({ sunDirectionOverride: transformDirection(readColumnMatrix(index, angles[index]), objectDirection), sunDirectionSpace: ToonSunDirectionSpace.world })), frontViewMatrix, angles);
		frames.objectAsWorld = readFrame(plainMesh, [0, 1, 2].map(() => ({ sunDirectionOverride: objectDirection, sunDirectionSpace: ToonSunDirectionSpace.world })), frontViewMatrix, angles);
		// 해 방향 덮기: 카메라 공간. (뒤에서 보는 카메라의 오른쪽은 월드 -x, 위는 y, 뒤는 월드 -z)
		const viewDirection = [1, -0.5, -1];
		frames.viewOverride = readFrame(plainMesh, [0, 1, 2].map(() => ({ sunDirectionOverride: viewDirection, sunDirectionSpace: ToonSunDirectionSpace.view })), backViewMatrix);
		frames.viewReference = readFrame(plainMesh, [0, 1, 2].map(() => ({ sunDirectionOverride: [-1, -0.5, 1], sunDirectionSpace: ToonSunDirectionSpace.world })), backViewMatrix);
		// 해 방향 덮기: add. (칸 0 은 앞으로 2 배, 칸 1 은 장면 해와 맞서 0, 칸 2 는 끔)
		frames.addOverride = readFrame(plainMesh, [{ sunDirectionOverride: [0, 0, -2], sunDirectionSpace: ToonSunDirectionSpace.world, sunDirectionBlend: ToonSunDirectionBlend.add }, { sunDirectionOverride: [1, 0, 0], sunDirectionSpace: ToonSunDirectionSpace.world, sunDirectionBlend: ToonSunDirectionBlend.add }, {}]);
		// 해 앞에서 덮기. (칸 1 의 가운데 화소)
		frames.frontOverride = readFrame(plainMesh, [{}, { sunDirectionOverride: [0, 0, -1], sunDirectionSpace: ToonSunDirectionSpace.view }, {}]);
		// 참값: 장면 해를 그 방향으로 둔 그리기.
		renderer.setLight(diagonalSun, [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		frames.worldReference = readFrame(plainMesh, [litOptions, litOptions, {}]);
		renderer.setLight(normalize([-1, 0, -2]), [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		frames.addReference = readFrame(plainMesh, [{}, {}, {}]);
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		frames.frontReference = readFrame(plainMesh, [{}, {}, {}]);
		const error = webGL2RenderingContext.getError();
		return {
			error: error,
			detailPlain: countDifferences(frames.plain, frames.detailPlain),
			offFirst: countDifferences(frames.detailPlain, frames.offFirst),
			offSecond: countDifferences(frames.detailPlain, frames.offSecond),
			offsetVisible: countDifferences(frames.detailPlain, frames.offsetOn),
			offsetReference: countDifferences(frames.offsetReference, frames.offsetOn),
			offsetHalf: countDifferences(frames.detailPlain, frames.offsetHalf),
			diffuseVisible: countDifferences(frames.detailPlain, frames.diffuseOn),
			diffuseHalf: countDifferences(frames.diffuseHalfReference, frames.diffuseOn),
			diffuseRange: readSphereRange(frames.detailPlain, frames.diffuseOn, 0),
			diffuseOff: countDifferences(frames.detailPlain, frames.diffuseOne),
			worldOverride: countDifferences(frames.worldReference, frames.worldOverride),
			worldVisible: countDifferences(frames.plain, frames.worldOverride),
			objectOverride: countDifferences(frames.objectReference, frames.objectOverride),
			objectAsWorld: countDifferences(frames.objectAsWorld, frames.objectOverride),
			viewOverride: countDifferences(frames.viewReference, frames.viewOverride),
			addOverride: countDifferences(frames.addReference, frames.addOverride),
			addZero: countDifferences(frames.plain, frames.addOverride),
			frontOverride: countDifferences(frames.frontReference, frames.frontOverride),
			frontCenter: readPixel(frames.frontOverride, 240, 100),
			worldCenter: readPixel(frames.worldOverride, 240, 100),
			offsetCenter: readPixel(frames.offsetOn, 240, 100),
		};
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

const baseColor = [200, 184, 160];
const isNear = (pixel, expected) => {
	return pixel.every((value, channel) => Math.abs(value - expected[channel]) <= 1);
};
const formatPixel = (pixel) => {
	return "(" + pixel.map((value) => (Number.isInteger(value) ? value : value.toFixed(1))).join(", ") + ")";
};
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");

console.log("  끈 값 (null, 길이 0, NaN, 배 0, 세기 0, 채널 아닌 이름): 칸마다 다른 화소 " + result.offFirst.join(", ") + " / " + result.offSecond.join(", ") + ", 무늬 칸만 다른 모형 " + result.detailPlain.join(", "));
check(result.offFirst.every((count) => count === 0) && result.offSecond.every((count) => count === 0), "끈 값은 주지 않은 그리기와 화소가 같음");
check(result.detailPlain.every((count) => count === 0), "무늬 칸 값만 다른 모형도 끈 그리기는 화소가 같음");

console.log("  꼭짓점 그늘 문턱: 끈 그리기와 다른 화소 " + result.offsetVisible.join(", ") + ", shadeOffset 0.3, -0.3, -0.2 견줌 " + result.offsetReference.join(", ") + ", 채널 z (0.5) " + result.offsetHalf.join(", "));
check(result.offsetVisible.every((count) => count > 200), "꼭짓점 그늘 문턱이 그늘 경계를 옮김 (" + result.offsetVisible.join(", ") + ")");
check(result.offsetReference.every((count) => count === 0), "채널 x, y, w 는 shadeOffset (c x 2 - 1) x 배 와 화소가 같음");
check(result.offsetHalf.every((count) => count === 0), "채널 값 0.5 는 문턱을 옮기지 않음");

console.log("  꼭짓점 확산 세기: 끈 그리기와 다른 화소 " + result.diffuseVisible.join(", ") + ", k 0.5 두 꼴 견줌 " + result.diffuseHalf.join(", ") + ", 채널 x (1) " + result.diffuseOff.join(", ") + ", k 0 의 구 화소 " + result.diffuseRange.sphereCount + " 범위 " + formatPixel(result.diffuseRange.minimum) + " ~ " + formatPixel(result.diffuseRange.maximum) + " (셈 " + formatPixel(baseColor) + ")");
check(result.diffuseVisible.every((count) => count > 200), "꼭짓점 확산 세기가 해 확산을 바꿈 (" + result.diffuseVisible.join(", ") + ")");
check(result.diffuseHalf.every((count) => count === 0), "채널 z 세기 1 과 채널 y 세기 0.5 는 둘 다 k = 0.5 라 화소가 같음");
check(result.diffuseOff.every((count) => count === 0), "채널 값 1 세기 1 은 k = 1 이라 화소가 같음");
check(result.diffuseRange.sphereCount > 2000 && isNear(result.diffuseRange.minimum, baseColor) && isNear(result.diffuseRange.maximum, baseColor), "k = 0 이면 옆 해에도 구 화소가 모두 바탕색 c");

console.log("  해 방향 덮기 월드 replace (하이라이트, 림 켬): 장면 해 견줌 " + result.worldOverride.join(", ") + ", 덮지 않은 그리기와 다른 화소 " + result.worldVisible.join(", "));
check(result.worldOverride[0] === 0 && result.worldOverride[1] === 0, "월드 공간 덮기는 장면 해를 그 방향으로 둔 그리기와 화소가 같음 (replace 기본과 replace)");
check(result.worldVisible[0] > 200 && result.worldVisible[1] > 200, "덮기가 해 방향을 바꿈");
console.log("  모형 공간: 월드로 옮긴 방향 견줌 " + result.objectOverride.join(", ") + ", 같은 방향을 월드로 준 그리기와 다른 화소 " + result.objectAsWorld.join(", "));
check(result.objectOverride.every((count) => count === 0), "모형 공간 덮기는 모형 행렬 3x3 을 곱한 월드 방향과 화소가 같음");
check(result.objectAsWorld[0] > 200 && result.objectAsWorld[1] > 200 && result.objectAsWorld[2] === 0, "돌린 모형은 밝은 쪽이 모형을 따라 돌고, 돌리지 않은 모형은 월드와 같음");
console.log("  카메라 공간 (뒤에서 보는 카메라): 월드로 옮긴 방향 견줌 " + result.viewOverride.join(", "));
check(result.viewOverride.every((count) => count === 0), "카메라 공간 덮기는 보기 돌림의 전치를 곱한 월드 방향과 화소가 같음");
console.log("  add: 장면 해 + 덮을 방향의 해 견줌 " + result.addOverride.join(", ") + ", 더해 0 인 칸과 덮지 않은 그리기 " + result.addZero.join(", "));
check(result.addOverride[0] === 0, "add 는 normalize(장면 해 + 덮을 방향) 의 해와 화소가 같음");
check(result.addZero[1] === 0, "더해 길이 0 이면 장면 해 그대로");
console.log("  해를 앞에서 덮은 칸 견줌 " + result.frontOverride.join(", ") + ", 가운데 화소 " + formatPixel(result.frontCenter) + " (셈 " + formatPixel(baseColor) + ")");
check(result.frontOverride[1] === 0, "카메라 공간 앞 덮기는 장면 해를 앞에 둔 그리기와 같음");
check(isNear(result.frontCenter, baseColor), "앞에서 해를 받는 가운데 화소는 바탕색 c");
console.log("  두 엔진 견줄 화소: 월드 덮기 가운데 " + formatPixel(result.worldCenter) + ", 문턱 -0.3 가운데 " + formatPixel(result.offsetCenter));
console.log("툰 해 방향 덮기와 꼭짓점 그늘 크롬 시험 통과 (" + checkCount + " 검사)");
