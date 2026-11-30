//==============================================================================
// 툰 노멀 맵과 상자 투영의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonnormalmapchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 UV 가 있는 구를 화면 세 칸에 하나씩 그린다.
// - normalScale 0 이면 노멀 맵을 주지 않은 그리기와 화소가 같다. (맵 노멀의 xy 배가 0 이면 모형 노멀 그대로, glTF normalTexture.scale 과 같은 셈)
// - 줄무늬로 기운 노멀 맵을 주면 음영이 바뀌고, normalScale 을 키우면 더 많이 바뀐다. 평평한 맵(128, 128, 255)은 거의 바뀌지 않는다.
// - UV 가 없는 팔면체에 바둑판 바탕색과 boxProjectionScale 을 주면 무늬가 찍히고, 주지 않으면 한 색이다.
// - 노멀 맵을 안 쓰는 그리기는 기능 비트로 샘플러와 셈이 프로그램에서 빠진다. (같은 프레임에 섞어 그려도 GL 오류 없음)
//   SCREEN_DUMP_PATH 를 주면 찍은 그림을 .rgba 로 남긴다. (화면 견주기)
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
const repositoryPath = process.env.TOON_NORMAL_MAP_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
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
		response.end("<!doctype html><title>normal map</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas></body>");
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
	captures = await page.evaluate(async () => {
		const { ToonRenderer, MeshBuilder, createSphereGeometry, createOctahedronGeometry, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(0.62, 32, 16), Matrix4.createIdentity(), "#c8b8a0", { hasOutline: false });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		const rockBuilder = new MeshBuilder();
		rockBuilder.addPart(createOctahedronGeometry(0.7), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const rockMesh = renderer.createMesh(rockBuilder.readArrays());
		// 노멀 맵: 가로 줄무늬마다 노멀이 위아래로 기운다. (RGB = 노멀 x 0.5 + 0.5)
		const stripeData = new Uint8Array(16 * 16 * 4);
		for (let pixelY = 0; pixelY < 16; pixelY++) {
			for (let pixelX = 0; pixelX < 16; pixelX++) {
				const index = (pixelY * 16 + pixelX) * 4;
				const tiltY = pixelY % 4 < 2 ? 0.6 : -0.6;
				stripeData[index] = 128;
				stripeData[index + 1] = Math.round((tiltY * 0.5 + 0.5) * 255);
				stripeData[index + 2] = Math.round((Math.sqrt(1 - tiltY * tiltY) * 0.5 + 0.5) * 255);
				stripeData[index + 3] = 255;
			}
		}
		const stripeNormalTexture = renderer.createTexture({ width: 16, height: 16, data: stripeData }, { isMipmapped: false, isRepeated: true, isColorData: false });
		const flatNormalTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([128, 128, 255, 255]) }, { isMipmapped: false, isColorData: false });
		const checkerData = new Uint8Array(4 * 4 * 4);
		for (let index = 0; index < 16; index++) {
			const value = (index % 4 + Math.floor(index / 4)) % 2 === 0 ? 240 : 40;
			checkerData.set([value, value, value, 255], index * 4);
		}
		const checkerTexture = renderer.createTexture({ width: 4, height: 4, data: checkerData }, { isMipmapped: false, isRepeated: true, isFiltered: false });
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0.8, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.6, 480 / 200, 0.1, 50);
		const readFrame = (mesh, optionsList) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, 480, 200);
			webGL2RenderingContext.clearColor(0.2, 0.25, 0.3, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			optionsList.forEach((options, index) => {
				renderer.drawMesh(mesh, Matrix4.createTranslation(-1.6 + 1.6 * index, 0, 0), options);
			});
			renderer.endFrame();
			const pixels = new Uint8Array(480 * 200 * 4);
			webGL2RenderingContext.readPixels(0, 0, 480, 200, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return Array.from(pixels);
		};
		const result = {};
		result.plain = readFrame(sphereMesh, [{}, {}, {}]);
		result.scaleZero = readFrame(sphereMesh, [{}, { normalTexture: stripeNormalTexture, normalScale: 0, uvTransform: [0, 0, 8, 8] }, {}]);
		result.stripe = readFrame(sphereMesh, [{}, { normalTexture: stripeNormalTexture, uvTransform: [0, 0, 8, 8] }, { normalTexture: stripeNormalTexture, normalScale: 2, uvTransform: [0, 0, 8, 8] }]);
		result.flat = readFrame(sphereMesh, [{}, { normalTexture: flatNormalTexture }, {}]);
		result.rockPlain = readFrame(rockMesh, [{}, { baseColorTexture: checkerTexture }, {}]);
		result.rockBox = readFrame(rockMesh, [{}, { baseColorTexture: checkerTexture, boxProjectionScale: 2 }, { baseColorTexture: checkerTexture, boxProjectionScale: 2, normalTexture: stripeNormalTexture }]);
		result.error = webGL2RenderingContext.getError();
		return result;
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

check(captures.error === 0, "GL 오류 없음 (" + captures.error + ")");
const width = 480;
const height = 200;
// 칸마다 다른 화소 수와 가장 큰 차이. (칸 0, 1, 2 는 x 0 ~ 159, 160 ~ 319, 320 ~ 479)
const compareColumns = (first, second) => {
	const differentCounts = [0, 0, 0];
	const largestDifferences = [0, 0, 0];
	for (let pixelY = 0; pixelY < height; pixelY++) {
		for (let pixelX = 0; pixelX < width; pixelX++) {
			const index = (pixelY * width + pixelX) * 4;
			const column = System.Math.floor(pixelX / 160);
			const difference = System.Math.max(System.Math.abs(first[index] - second[index]), System.Math.abs(first[index + 1] - second[index + 1]), System.Math.abs(first[index + 2] - second[index + 2]));
			if (difference > 0) {
				differentCounts[column]++;
				largestDifferences[column] = System.Math.max(largestDifferences[column], difference);
			}
		}
	}
	return { differentCounts, largestDifferences };
};
// 칸 안의 서로 다른 밝기 수. (무늬가 찍혔는지)
const countLevels = (pixels, column) => {
	const levels = new Set();
	for (let pixelY = 0; pixelY < height; pixelY++) {
		for (let pixelX = column * 160; pixelX < column * 160 + 160; pixelX++) {
			const index = (pixelY * width + pixelX) * 4;
			levels.add(System.Math.round((pixels[index] + pixels[index + 1] + pixels[index + 2]) / 24));
		}
	}
	return levels.size;
};
const scaleZero = compareColumns(captures.plain, captures.scaleZero);
console.log("  normalScale 0: 칸마다 다른 화소 " + scaleZero.differentCounts.join(", ") + ", 가장 큰 차이 " + scaleZero.largestDifferences.join(", "));
check(scaleZero.differentCounts.every((count) => count === 0), "normalScale 0 은 노멀 맵을 주지 않은 그리기와 화소가 같음");
const stripe = compareColumns(captures.plain, captures.stripe);
console.log("  줄무늬 노멀 맵(가운데 1 배, 오른쪽 2 배): 칸마다 다른 화소 " + stripe.differentCounts.join(", "));
check(stripe.differentCounts[0] === 0, "노멀 맵을 주지 않은 칸은 화소가 같음");
check(stripe.differentCounts[1] > 1500, "줄무늬 노멀 맵을 준 칸은 음영이 바뀜 (" + stripe.differentCounts[1] + ")");
check(stripe.largestDifferences[2] >= stripe.largestDifferences[1], "normalScale 2 가 1 보다 크게 바뀜 (" + stripe.largestDifferences[1] + ", " + stripe.largestDifferences[2] + ")");
const flat = compareColumns(captures.plain, captures.flat);
console.log("  평평한 노멀 맵: 가장 큰 차이 " + flat.largestDifferences.join(", "));
check(flat.largestDifferences[1] <= 8, "평평한 노멀 맵(128, 128, 255)은 거의 바뀌지 않음 (" + flat.largestDifferences[1] + ")");
const plainLevels = countLevels(captures.rockPlain, 1);
const boxLevels = countLevels(captures.rockBox, 1);
console.log("  UV 없는 팔면체 바둑판: 상자 투영 없음 밝기 단계 " + plainLevels + ", 있음 " + boxLevels);
check(boxLevels > plainLevels + 4, "상자 투영을 주면 UV 없는 모형에 무늬가 찍힘 (" + plainLevels + " → " + boxLevels + ")");
const rockBox = compareColumns(captures.rockBox, captures.rockBox);
check(rockBox.differentCounts.every((count) => count === 0), "견주기 함수 자체 검사");
const boxNormal = compareColumns(captures.rockPlain, captures.rockBox);
check(boxNormal.differentCounts[2] > 500, "상자 투영 UV 로 노멀 맵도 읽음 (" + boxNormal.differentCounts[2] + ")");
if (process.env.SCREEN_DUMP_PATH) {
	for (const name of ["plain", "scaleZero", "stripe", "flat", "rockPlain", "rockBox"]) {
		fs.writeFileSync(process.env.SCREEN_DUMP_PATH + "_" + name + ".rgba", Buffer.from(captures[name]));
	}
}
console.log("툰 노멀 맵 크롬 시험 통과 (" + checkCount + " 검사)");
