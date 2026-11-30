//==============================================================================
// 툰 구면 노멀 다시 올리기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonspherenormalchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 노멀을 울퉁불퉁하게 흔든 구(잔 굴곡이 많은 얼굴 같은 것)를 해를 옆에서 비춰 그린다.
// - ToonRenderer.updateMeshNormals 로 blendSphereNormals(몫 1) 를 올리면 그늘이 바뀌고, 그늘 경계가 매끈해진다. (밝기가 크게 바뀌는 이웃 화소 짝이 크게 준다)
//   그 화면은 처음부터 고른 구 노멀로 지은 모형과 거의 같다. (구 하나의 경계선)
// - 처음 노멀을 다시 올리면 화소가 처음과 바이트까지 같다. (자리, 색 칸이 그대로)
// - firstVertex 로 앞 절반만 고치면 그 절반만 바뀐다. 자리를 넘으면 던진다. GL 오류 없음.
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
const repositoryPath = process.env.TOON_SPHERE_NORMAL_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
const width = 240;
const height = 240;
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
		response.end("<!doctype html><title>sphere normal</title><body><canvas id=\"canvas\" width=\"" + width + "\" height=\"" + height + "\"></canvas></body>");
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
	captures = await page.evaluate(async (width, height) => {
		const { ToonRenderer, MeshBuilder, createSphereGeometry, blendSphereNormals, VERTEX_FLOAT_COUNT, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		renderer.setSunDirection([-1, -0.3, -0.5]);
		const sphere = createSphereGeometry(0.8, 64, 48);
		// 노멀을 꼭짓점마다 정해진 잡음으로 흔든다. (잔 굴곡이 많은 면)
		const bumpyNormals = [];
		for (let vertexIndex = 0; vertexIndex < sphere.normals.length / 3; ++vertexIndex) {
			const noise = (seed) => {
				const value = Math.sin(vertexIndex * 12.9898 + seed * 78.233) * 43758.5453;
				return (value - Math.floor(value)) * 2 - 1;
			};
			const x = sphere.normals[vertexIndex * 3] + noise(1) * 0.45;
			const y = sphere.normals[vertexIndex * 3 + 1] + noise(2) * 0.45;
			const z = sphere.normals[vertexIndex * 3 + 2] + noise(3) * 0.45;
			const length = Math.hypot(x, y, z);
			bumpyNormals.push(x / length, y / length, z / length);
		}
		const bumpyBuilder = new MeshBuilder();
		bumpyBuilder.addPart({ positions: sphere.positions, normals: bumpyNormals, indices: sphere.indices }, Matrix4.createIdentity(), "#f0d8c0", { hasOutline: false });
		const bumpyArrays = bumpyBuilder.readArrays();
		const bumpyMesh = renderer.createMesh(bumpyArrays);
		const smoothBuilder = new MeshBuilder();
		smoothBuilder.addPart(sphere, Matrix4.createIdentity(), "#f0d8c0", { hasOutline: false });
		const smoothMesh = renderer.createMesh(smoothBuilder.readArrays());
		// 지은 배열에서 자리와 처음 노멀을 읽어 둔다.
		const vertexCount = bumpyArrays.vertexData.length / VERTEX_FLOAT_COUNT;
		const positions = new Float32Array(vertexCount * 3);
		const originalNormals = new Float32Array(vertexCount * 3);
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			positions.set(bumpyArrays.vertexData.subarray(vertexIndex * VERTEX_FLOAT_COUNT, vertexIndex * VERTEX_FLOAT_COUNT + 3), vertexIndex * 3);
			originalNormals.set(bumpyArrays.vertexData.subarray(vertexIndex * VERTEX_FLOAT_COUNT + 3, vertexIndex * VERTEX_FLOAT_COUNT + 6), vertexIndex * 3);
		}
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 3.2), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.7, width / height, 0.1, 50);
		const readFrame = (mesh) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.1, 0.12, 0.16, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(mesh, Matrix4.createIdentity());
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return Array.from(pixels);
		};
		const result = {};
		result.before = readFrame(bumpyMesh);
		result.reference = readFrame(smoothMesh);
		renderer.updateMeshNormals(bumpyMesh, blendSphereNormals(positions, originalNormals, [0, 0, 0], 1));
		result.baked = readFrame(bumpyMesh);
		renderer.updateMeshNormals(bumpyMesh, originalNormals);
		result.restored = readFrame(bumpyMesh);
		// 앞 절반만 구 노멀로. (firstVertex 0, 꼭짓점 수의 절반)
		const halfCount = Math.floor(vertexCount / 2);
		renderer.updateMeshNormals(bumpyMesh, blendSphereNormals(positions.subarray(0, halfCount * 3), originalNormals.subarray(0, halfCount * 3), [0, 0, 0], 1), 0);
		result.halfFront = readFrame(bumpyMesh);
		renderer.updateMeshNormals(bumpyMesh, originalNormals);
		// 뒤 절반만 구 노멀로. (firstVertex 로 자리를 줌)
		renderer.updateMeshNormals(bumpyMesh, blendSphereNormals(positions.subarray(halfCount * 3), originalNormals.subarray(halfCount * 3), [0, 0, 0], 1), halfCount);
		result.halfBack = readFrame(bumpyMesh);
		renderer.updateMeshNormals(bumpyMesh, originalNormals);
		result.restoredAgain = readFrame(bumpyMesh);
		result.overflowThrows = false;
		try {
			renderer.updateMeshNormals(bumpyMesh, new Float32Array(6), vertexCount - 1);
		}
		catch (error) {
			result.overflowThrows = true;
		}
		result.error = webGL2RenderingContext.getError();
		renderer.deleteMesh(bumpyMesh);
		renderer.deleteMesh(smoothMesh);
		return result;
	}, width, height);
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

check(captures.error === 0, "GL 오류 없음 (" + captures.error + ")");
// 다른 화소 수와 가장 큰 차이.
const compare = (first, second) => {
	let differentCount = 0;
	let largestDifference = 0;
	for (let index = 0; index < first.length; index += 4) {
		const difference = System.Math.max(System.Math.abs(first[index] - second[index]), System.Math.abs(first[index + 1] - second[index + 1]), System.Math.abs(first[index + 2] - second[index + 2]));
		if (difference > 0) {
			differentCount++;
			largestDifference = System.Math.max(largestDifference, difference);
		}
	}
	return { differentCount, largestDifference };
};
// 몸 화소를 밝은 쪽과 그늘 쪽으로 가르는 밝기. (굽기 전 몸 밝기의 10 번째와 90 번째 백분위의 가운데, 그늘 경계는 번짐이 있어 이웃 차이 대신 쪽이 바뀌는 자리를 센다)
const background = captures.before.slice(0, 3);
const isBackground = (pixels, index) => {
	return System.Math.abs(pixels[index] - background[0]) <= 2 && System.Math.abs(pixels[index + 1] - background[1]) <= 2 && System.Math.abs(pixels[index + 2] - background[2]) <= 2;
};
const brightness = (pixels, index) => {
	return pixels[index] + pixels[index + 1] + pixels[index + 2];
};
const bodyBrightnessList = [];
for (let index = 0; index < captures.before.length; index += 4) {
	if (!isBackground(captures.before, index)) {
		bodyBrightnessList.push(brightness(captures.before, index));
	}
}
bodyBrightnessList.sort((first, second) => first - second);
const shadeThreshold = (bodyBrightnessList[System.Math.floor(bodyBrightnessList.length * 0.1)] + bodyBrightnessList[System.Math.floor(bodyBrightnessList.length * 0.9)]) / 2;
const isShade = (pixels, index) => {
	return brightness(pixels, index) < shadeThreshold;
};
// 쪽이 바뀌는 이웃 화소 짝 수. (가로와 세로, 몸끼리만, 그늘 경계의 길이)
const countEdges = (pixels) => {
	let edgeCount = 0;
	for (let pixelY = 0; pixelY < height - 1; pixelY++) {
		for (let pixelX = 0; pixelX < width - 1; pixelX++) {
			const index = (pixelY * width + pixelX) * 4;
			if (isBackground(pixels, index)) {
				continue;
			}
			for (const neighborIndex of [index + 4, index + width * 4]) {
				if (!isBackground(pixels, neighborIndex) && isShade(pixels, index) !== isShade(pixels, neighborIndex)) {
					edgeCount++;
				}
			}
		}
	}
	return edgeCount;
};
// 가로줄마다 쪽이 바뀌는 자리 수의 가장 큰 값. (구 하나의 경계선이면 줄마다 한두 번)
const readLargestRowCrossings = (pixels) => {
	let largest = 0;
	for (let pixelY = 0; pixelY < height; pixelY++) {
		let crossings = 0;
		for (let pixelX = 0; pixelX < width - 1; pixelX++) {
			const index = (pixelY * width + pixelX) * 4;
			if (!isBackground(pixels, index) && !isBackground(pixels, index + 4) && isShade(pixels, index) !== isShade(pixels, index + 4)) {
				crossings++;
			}
		}
		largest = System.Math.max(largest, crossings);
	}
	return largest;
};

const bakeChange = compare(captures.before, captures.baked);
console.log("  굽기 전과 뒤: 다른 화소 " + bakeChange.differentCount + ", 가장 큰 차이 " + bakeChange.largestDifference);
check(bakeChange.differentCount > 1500, "구면 노멀을 올리면 그늘이 바뀜 (" + bakeChange.differentCount + ")");
const beforeEdges = countEdges(captures.before);
const bakedEdges = countEdges(captures.baked);
const referenceEdges = countEdges(captures.reference);
console.log("  그늘 쪽 가름 밝기 " + shadeThreshold + ", 그늘 경계 이웃 짝: 굽기 전 " + beforeEdges + ", 굽기 뒤 " + bakedEdges + ", 고른 구 " + referenceEdges);
check(referenceEdges > 50, "고른 구에도 그늘 경계가 있음 (" + referenceEdges + ")");
check(bakedEdges * 3 < beforeEdges, "굽기 뒤 그늘 경계가 매끈해짐 (" + beforeEdges + " → " + bakedEdges + ")");
const bakedRows = readLargestRowCrossings(captures.baked);
const beforeRows = readLargestRowCrossings(captures.before);
console.log("  가로줄마다 경계를 건너는 가장 많은 수: 굽기 전 " + beforeRows + ", 굽기 뒤 " + bakedRows);
check(bakedRows <= 3, "굽기 뒤 줄마다 경계를 건너는 수가 구 하나의 경계 꼴 (" + bakedRows + ")");
const referenceChange = compare(captures.reference, captures.baked);
console.log("  굽기 뒤와 고른 구: 다른 화소 " + referenceChange.differentCount + ", 가장 큰 차이 " + referenceChange.largestDifference);
check(referenceChange.differentCount < 200, "굽기 뒤 화면이 고른 구와 거의 같음 (" + referenceChange.differentCount + ")");
const restored = compare(captures.before, captures.restored);
check(restored.differentCount === 0, "처음 노멀을 다시 올리면 화소가 처음과 같음 (" + restored.differentCount + ")");
const restoredAgain = compare(captures.before, captures.restoredAgain);
check(restoredAgain.differentCount === 0, "절반씩 고친 뒤 되돌려도 화소가 처음과 같음 (" + restoredAgain.differentCount + ")");
const halfFront = compare(captures.before, captures.halfFront);
const halfBack = compare(captures.before, captures.halfBack);
console.log("  절반만 고침: 앞 절반 다른 화소 " + halfFront.differentCount + ", 뒤 절반 " + halfBack.differentCount);
check(halfFront.differentCount > 300 && halfFront.differentCount < bakeChange.differentCount, "앞 절반만 고치면 일부만 바뀜 (" + halfFront.differentCount + ")");
check(halfBack.differentCount > 300 && halfBack.differentCount < bakeChange.differentCount, "뒤 절반만 고치면 일부만 바뀜 (" + halfBack.differentCount + ")");
const halfOverlap = compare(captures.halfFront, captures.halfBack);
check(halfOverlap.differentCount > 300, "앞 절반과 뒤 절반이 다른 자리를 고침 (" + halfOverlap.differentCount + ")");
check(captures.overflowThrows, "몸 꼭짓점 수를 넘는 자리는 던짐");
if (process.env.SCREEN_DUMP_PATH) {
	for (const name of ["before", "reference", "baked", "restored", "halfFront", "halfBack"]) {
		fs.writeFileSync(process.env.SCREEN_DUMP_PATH + "_" + name + ".rgba", Buffer.from(captures[name]));
	}
}
console.log("툰 구면 노멀 크롬 시험 통과 (" + checkCount + " 검사)");
