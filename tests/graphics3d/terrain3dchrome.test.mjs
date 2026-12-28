//==============================================================================
// Terrain3D 의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/terrain3dchrome.test.mjs)
// - 1. 틈: 거친 땅을 단계가 섞이게 골라 자홍 바탕 위에 위와 비스듬히에서 그린다. 땅 안쪽에 바탕 색이 한 화소도 없다.
// - 2. 단계: 가까운 조각이 멀리 있는 조각보다 곱고, 허락하는 어긋남이 0 이면 모두 가장 곱다. 단계가 섞인 화면의 높이는 허락한 화소 안에 든다.
// - 3. 편집: 닿는 조각만 다시 올리고, 고친 뒤의 화면이 새로 지은 지형의 화면과 바이트까지 같다. 무게 그림도 같다.
// - 4. 컬링과 그림자: 화면 밖의 조각은 그리지 않고, 언덕의 그림자가 땅에 진다. 옮긴 지형도 같다.
// - 5. 구멍: 뚫린 칸으로 바탕이 보이고, 단계가 거친 거리에서도 구멍의 모양이 그대로이며, 고친 지형과 새로 지은 지형의 화면이 같고, 메우면 처음 화면이다. 그림자도 뚫린다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>terrain3d</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
const consoleErrorList = [];
let result = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => consoleErrorList.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { Terrain3D, TerrainData, ToonRenderer, DrawQueue3D, ShadowMap, RenderTarget, Camera3D, Vector3 } = await import("/import.js");
		const WIDTH = 320;
		const HEIGHT = 240;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(gl);
		const target = new RenderTarget(gl, WIDTH, HEIGHT, true, { depthBits: 24 });
		const queue = new DrawQueue3D();
		const output = {};
		let vertexUploadCount = 0;
		let vertexUploadByteCount = 0;
		const originalBufferSubData = gl.bufferSubData.bind(gl);
		gl.bufferSubData = (bufferTarget, offset, data, sourceOffset, length) => {
			if (bufferTarget === gl.ARRAY_BUFFER) {
				vertexUploadCount += 1;
				vertexUploadByteCount += length * 4;
			}
			originalBufferSubData(bufferTarget, offset, data, sourceOffset, length);
		};
		const draw = (terrain, camera, shadowMap = null, isSelected = true) => {
			queue.clear();
			terrain.addToDrawQueue(queue, camera, isSelected ? HEIGHT : 1e9);
			if (shadowMap !== null) {
				queue.drawShadows(renderer, shadowMap);
			}
			target.bind();
			gl.depthMask(true);
			gl.clearColor(1, 0, 1, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.draw(renderer, camera);
			const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
			target.resolve();
			gl.bindFramebuffer(gl.FRAMEBUFFER, target.getResolveFramebuffer());
			gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const countBackground = (pixels) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				if (pixels[index] === 255 && pixels[index + 1] === 0 && pixels[index + 2] === 255) {
					count += 1;
				}
			}
			return count;
		};
		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				count += first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] ? 1 : 0;
			}
			return count;
		};
		const readLevels = (terrain) => {
			const levels = [];
			for (let row = 0; row < terrain.getPatchCount(); ++row) {
				for (let column = 0; column < terrain.getPatchCount(); ++column) {
					levels.push(terrain.getPatchLevel(column, row));
				}
			}
			return levels;
		};
		const createCamera = (eye, look, fieldOfView = Math.PI / 3) => {
			const camera = new Camera3D();
			camera.setPerspective(fieldOfView, 0.1, 2000);
			camera.setAspectRatio(WIDTH / HEIGHT);
			camera.lookAt(Vector3.create(...eye), Vector3.create(...look), Math.abs(look[0] - eye[0]) + Math.abs(look[2] - eye[2]) < 1e-6 ? Vector3.create(0, 0, -1) : Vector3.up());
			return camera;
		};
		renderer.setLight([-0.4, -1, -0.3], [1, 1, 1], [0.3, 0.3, 0.3], [0.3, 0.3, 0.3]);

		// 1. 틈. (칸마다 높이가 크게 다른 땅, 어긋남을 크게 허락해 단계를 섞는다)
		const roughData = TerrainData.create({ resolution: 257, width: 256, depth: 256 });
		roughData.addHeightNoise({ x: 128, z: 128, radius: 400, strength: 30, falloff: 0 }, 37, 1);
		roughData.addHeightNoise({ x: 128, z: 128, radius: 400, strength: 4, falloff: 0 }, 5, 2);
		const roughTerrain = new Terrain3D(renderer, roughData, { patchSize: 16, pixelError: 4 });
		output.gapList = [];
		const levelSet = new Set();
		for (const [eye, look] of [[[128, 160, 128], [128, 0, 128]], [[60, 90, 90], [110, 0, 110]], [[200, 45, 128], [150, 0, 120]], [[30, 60, 30], [70, 0, 70]]]) {
			const pixels = draw(roughTerrain, createCamera(eye, look, Math.PI / 4));
			const levels = readLevels(roughTerrain);
			levels.forEach((level) => levelSet.add(level));
			output.gapList.push({ background: countBackground(pixels), levels: [...new Set(levels)].sort().join("") });
		}
		output.usedLevelCount = levelSet.size;

		// 2. 단계.
		const farCamera = createCamera([128, 40, 250], [128, 0, 0]);
		draw(roughTerrain, farCamera);
		output.nearLevel = roughTerrain.getPatchLevel(8, 15);
		output.farLevel = roughTerrain.getPatchLevel(8, 0);
		output.triangleCount = roughTerrain.getTriangleCount();
		output.drawnPatchCount = renderer.getFrameStatistics().drawnObjectCount;
		output.patchCount = roughTerrain.getPatchCount() ** 2;
		roughTerrain.setPixelError(0);
		draw(roughTerrain, farCamera);
		output.isFinest = readLevels(roughTerrain).every((level) => level === 0);
		output.finestTriangleCount = roughTerrain.getTriangleCount();
		roughTerrain.setPixelError(-1);
		output.keptPixelError = roughTerrain.getPixelError();

		// 3. 편집.
		const editData = TerrainData.create({ resolution: 129, width: 128, depth: 128 });
		editData.addHeightNoise({ x: 64, z: 64, radius: 200, strength: 8, falloff: 0 }, 40, 9);
		const editTerrain = new Terrain3D(renderer, editData, { patchSize: 32 });
		const editCamera = createCamera([64, 70, 130], [64, 0, 60]);
		const shadowMap = new ShadowMap(gl, 1024);
		shadowMap.updateLightMatrix(Vector3.create(64, 0, 64), Vector3.create(-0.8, -0.5, -0.3), 100, 0.1, 400);
		renderer.setLight([-0.8, -0.5, -0.3], [1, 1, 1], [0.3, 0.3, 0.3], [0.3, 0.3, 0.3]);
		renderer.setShadow(shadowMap, 1);
		const beforePixels = draw(editTerrain, editCamera, shadowMap);
		vertexUploadCount = 0;
		vertexUploadByteCount = 0;
		output.editedPatchCount = editTerrain.updateHeights(editData, editData.raiseHeights({ x: 48, z: 48, radius: 6, strength: 20 }));
		output.editUploadCount = vertexUploadCount;
		output.editUploadRows = vertexUploadByteCount / (33 * 24);
		output.cornerPatchCount = editTerrain.updateHeights(editData, editData.raiseHeights({ x: 64, z: 64, radius: 3, strength: 5 }));
		output.edgePatchCount = editTerrain.updateHeights(editData, editData.setHeight(31, 80, 3)); // 조각 끝에서 한 점 안쪽. (옆 조각의 노멀이 이 점을 본다)
		output.nullPatchCount = editTerrain.updateHeights(editData, null);
		editTerrain.updateWeights(editData, editData.paintLayer({ x: 64, z: 64, radius: 20 }, 2));
		const editedPixels = draw(editTerrain, editCamera, shadowMap);
		const freshTerrain = new Terrain3D(renderer, editData, { patchSize: 32 });
		const freshPixels = draw(freshTerrain, editCamera, shadowMap);
		output.editChangedCount = countDifferent(beforePixels, editedPixels);
		output.editFreshDifference = countDifferent(editedPixels, freshPixels);
		const readWeightTexels = (terrain) => {
			const framebuffer = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, terrain.getWeightTexture(), 0, 0);
			const texels = new Uint8Array(128 * 128 * 4);
			gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, texels);
			gl.deleteFramebuffer(framebuffer);
			return texels;
		};
		const weightTexels = readWeightTexels(editTerrain);
		output.isWeightUploaded = weightTexels.every((value, index) => value === editData.getWeights()[index]) && weightTexels[(64 * 128 + 64) * 4 + 2] === 255;

		// 4. 그림자와 옮기기. (그림자가 있고 없고의 차, 카메라와 해도 같이 옮기면 같은 화면)
		renderer.setShadow(null);
		output.shadowPixelCount = countDifferent(freshPixels, draw(freshTerrain, editCamera));
		renderer.setShadow(shadowMap, 1);
		freshTerrain.setDrawOption("castsShadow", false);
		output.noCasterDifference = countDifferent(freshPixels, draw(freshTerrain, editCamera, shadowMap));
		freshTerrain.setDrawOption("castsShadow", undefined);
		renderer.setShadow(null);
		const stillPixels = draw(freshTerrain, editCamera);
		freshTerrain.setPosition(-64, 16, 32);
		output.movedDifference = countDifferent(stillPixels, draw(freshTerrain, createCamera([0, 86, 162], [0, 16, 92])));
		output.worldHeightDifference = freshTerrain.readWorldHeight(editData, -16, 80) - editData.readHeight(48, 48);
		const hit = freshTerrain.raycast(editData, Vector3.create(-16, 200, 80), Vector3.create(0, -1, 0));
		output.worldHitDifference = hit.position.y - freshTerrain.readWorldHeight(editData, -16, 80);
		const awayCamera = createCamera([64, 70, 500], [64, 70, 900]);
		draw(freshTerrain, awayCamera);
		output.awayDrawnCount = renderer.getFrameStatistics().drawnObjectCount;

		// 5. 구멍. (위에서 내려다본 화면, 멀리서는 단계가 거칠어진다)
		const holeData = TerrainData.create({ resolution: 129, width: 128, depth: 128 });
		const holeTerrain = new Terrain3D(renderer, holeData, { patchSize: 32, pixelError: 8 });
		const holeCamera = createCamera([64, 60, 64], [64, 0, 64]);
		const farHoleCamera = createCamera([64, 900, 64], [64, 0, 64], Math.PI / 24);
		const solidPixels = draw(holeTerrain, holeCamera);
		output.solidBackground = countBackground(solidPixels);
		output.holePatchCount = holeTerrain.updateHoles(holeData, holeData.paintHoles({ x: 64, z: 64, radius: 6 }));
		const cellHoleCount = holeData.getHoles().reduce((sum, hole) => sum + hole, 0);
		const holePixels = draw(holeTerrain, holeCamera);
		output.holeBackground = countBackground(holePixels);
		output.expectedHoleBackground = cellHoleCount * (HEIGHT / (2 * 60 * Math.tan(Math.PI / 6))) ** 2;
		draw(holeTerrain, createCamera([64, 3000, 64], [64, 0, 64]));
		output.holeLevels = [holeTerrain.getPatchLevel(1, 1), holeTerrain.getPatchLevel(0, 1), holeTerrain.getPatchLevel(0, 0)].join();
		output.farHoleBackground = countBackground(draw(holeTerrain, farHoleCamera));
		const freshHoleTerrain = new Terrain3D(renderer, holeData, { patchSize: 32, pixelError: 8 });
		output.holeFreshDifference = countDifferent(holePixels, draw(freshHoleTerrain, holeCamera));
		// 조각 하나를 모두 뚫은 것.
		holeData.writeHoles({ column: 32, row: 32, columnCount: 32, rowCount: 32 }, new Uint8Array(1024).fill(1));
		freshHoleTerrain.updateHoles(holeData);
		draw(freshHoleTerrain, holeCamera);
		output.fullHoleDrawnDifference = renderer.getFrameStatistics().drawnObjectCount;
		holeData.writeHoles({ column: 0, row: 0, columnCount: 128, rowCount: 128 }, new Uint8Array(128 * 128));
		output.filledPatchCount = holeTerrain.updateHoles(holeData, { column: 0, row: 0, columnCount: 128, rowCount: 128 });
		output.filledDifference = countDifferent(solidPixels, draw(holeTerrain, holeCamera));
		// 그림자: 땅 위에 뜬 판의 그림자가 구멍 자리만큼 뚫린다.
		const floorTerrain = new Terrain3D(renderer, holeData, { patchSize: 32 });
		const roofData = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
		const roofTerrain = new Terrain3D(renderer, roofData, { patchSize: 32 });
		roofTerrain.setPosition(48, 20, 48);
		const drawRoofShadow = () => {
			queue.clear();
			roofTerrain.addToDrawQueue(queue, holeCamera, HEIGHT);
			queue.drawShadows(renderer, shadowMap);
			queue.clear();
			floorTerrain.addToDrawQueue(queue, holeCamera, HEIGHT, { castsShadow: false });
			target.bind();
			gl.depthMask(true);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.draw(renderer, holeCamera);
			const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
			target.resolve();
			gl.bindFramebuffer(gl.FRAMEBUFFER, target.getResolveFramebuffer());
			gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		renderer.setShadow(shadowMap, 1);
		const roofShadowPixels = drawRoofShadow();
		roofTerrain.updateHoles(roofData, roofData.paintHoles({ x: 16, z: 16, radius: 5 }));
		output.shadowHoleDifference = countDifferent(roofShadowPixels, drawRoofShadow());
		renderer.setShadow(null);
		for (const terrain of [holeTerrain, freshHoleTerrain, floorTerrain, roofTerrain]) {
			terrain.destroy();
		}
		for (const terrain of [roughTerrain, editTerrain, freshTerrain]) {
			terrain.destroy();
		}
		output.error = gl.getError();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}
if (process.argv.includes("--print")) {
	console.log(JSON.stringify(result));
}
checkEqual(consoleErrorList.join("\n"), "", "콘솔 오류");
for (const [index, gap] of result.gapList.entries()) {
	checkEqual(gap.background, 0, "틈으로 바탕이 보이지 않는다 " + index);
	check(gap.levels.length >= 2, "단계가 섞였다 " + index + " (" + gap.levels + ")");
}
check(result.usedLevelCount >= 3, "여러 단계를 봤다 (" + result.usedLevelCount + ")");
check(result.nearLevel < result.farLevel, "가까운 조각이 곱다 (" + result.nearLevel + ", " + result.farLevel + ")");
check(result.isFinest && result.finestTriangleCount === 256 * 256 * 2, "어긋남 0 이면 모두 가장 곱다");
check(result.triangleCount < result.finestTriangleCount / 2, "단계를 고르면 삼각형이 준다 (" + result.triangleCount + ")");
checkEqual(result.keptPixelError, 0, "음수는 무시한다");
check(result.drawnPatchCount > 0 && result.drawnPatchCount < result.patchCount, "화면 밖의 조각은 그리지 않는다 (" + result.drawnPatchCount + "/" + result.patchCount + ")");
checkEqual(result.editedPatchCount, 1, "조각 안의 편집은 조각 하나");
checkEqual(result.editUploadCount, 1, "버퍼 하나만 올린다");
checkEqual(result.editUploadRows, 15, "닿는 줄만 올린다");
checkEqual(result.cornerPatchCount, 4, "네 조각이 만나는 곳");
checkEqual(result.edgePatchCount, 2, "노멀이 바뀌는 옆 조각");
checkEqual(result.nullPatchCount, 0, "바뀐 것이 없으면 올리지 않는다");
check(result.editChangedCount > 100, "편집이 화면에 보인다 (" + result.editChangedCount + ")");
checkEqual(result.editFreshDifference, 0, "고친 지형은 새로 지은 지형과 같은 화면");
check(result.isWeightUploaded, "무게 그림");
check(result.shadowPixelCount > 100, "그림자가 진다 (" + result.shadowPixelCount + ")");
check(result.noCasterDifference > 100, "드리우지 않게 하면 그림자가 없다 (" + result.noCasterDifference + ")");
checkEqual(result.movedDifference, 0, "지형과 카메라를 같이 옮기면 같은 화면");
checkEqual(result.worldHeightDifference, 16, "월드 높이");
checkEqual(result.worldHitDifference, 0, "월드 광선");
checkEqual(result.awayDrawnCount, 0, "등진 지형은 그리지 않는다");
checkEqual(result.solidBackground, 0, "구멍이 없는 땅");
checkEqual(result.holePatchCount, 4, "네 조각이 만나는 곳의 구멍");
check(Math.abs(result.holeBackground - result.expectedHoleBackground) < result.expectedHoleBackground * 0.03, "뚫린 넓이 (" + result.holeBackground + ", " + result.expectedHoleBackground + ")");
checkEqual(result.holeLevels, "0,0,1", "구멍이 있는 조각과 맞닿은 조각은 가장 곱다");
check(result.farHoleBackground > 0, "멀리서도 구멍이 보인다");
checkEqual(result.holeFreshDifference, 0, "뚫은 지형은 새로 지은 지형과 같은 화면");
checkEqual(result.fullHoleDrawnDifference, 15, "모두 뚫린 조각은 그리지 않는다");
checkEqual(result.filledPatchCount, 4, "메운 조각");
checkEqual(result.filledDifference, 0, "메우면 처음 화면");
check(result.shadowHoleDifference > 100, "그림자도 뚫린다 (" + result.shadowHoleDifference + ")");
checkEqual(result.error, 0, "GL 오류 없음");
finish("terrain3d 크롬");
