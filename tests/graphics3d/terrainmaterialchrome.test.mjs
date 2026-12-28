//==============================================================================
// 지형 재질(TerrainLayerSet, TerrainMaterial, TerrainToonMaterial)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/terrainmaterialchrome.test.mjs)
// - 1. 레이어 하나와 반반 섞은 레이어의 화면이 같은 색의 LitMaterial 바닥과 같다. 툰도 같은 색의 툰 바닥과 같다.
// - 2. 그림의 오른쪽이 +x, 위쪽이 -z 다. 타일 크기만큼 되풀이한다. 노멀 그림의 기울기는 해가 있는 쪽이 밝다.
// - 3. 높이 기준 섞기는 높은 쪽이 이긴다. 세 방향 입히기는 절벽의 그림을 늘이지 않는다. 끈 기능은 셰이더 글에 없다.
// - 4. 지형보다 레이어가 많은 묶음과 한 재질을 나눠 쓰는 지형 둘도 바르게 그린다. 재질의 텍스처 칸은 넷이다.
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
		response.end("<!doctype html><title>terrainmaterial</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
		const { Terrain3D, TerrainData, TerrainLayerSet, TerrainMaterial, TerrainToonMaterial, ToonRenderer, LitMaterial, DrawQueue3D, MeshBuilder, createBoxGeometry, Matrix4, Vector3, Camera3D } = await import("/import.js");
		const WIDTH = 128;
		const HEIGHT = 128;
		const output = {};
		for (const colorSpace of ["gamma", "linear"]) {
			const canvas = document.createElement("canvas");
			canvas.width = WIDTH;
			canvas.height = HEIGHT;
			const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
			const renderer = new ToonRenderer(gl, { colorSpace: colorSpace });
			const queue = new DrawQueue3D();
			// 16 미터 네모를 바로 위에서 본다. (화면 오른쪽이 +x, 위쪽이 -z, 화소 하나가 0.125 미터)
			const camera = new Camera3D();
			camera.setOrthographic(16, 0.1, 100);
			camera.setAspectRatio(1);
			camera.lookAt(Vector3.create(8, 50, 8), Vector3.create(8, 0, 8), Vector3.create(0, 0, -1));
			renderer.setLight([0, -1, 0], [0.8, 0.8, 0.8], [0.1, 0.1, 0.1], [0.1, 0.1, 0.1]);
			const drawWith = (fillQueue, view = camera) => {
				queue.clear();
				fillQueue(queue);
				gl.viewport(0, 0, WIDTH, HEIGHT);
				gl.depthMask(true);
				gl.clearColor(1, 0, 1, 1);
				gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
				queue.draw(renderer, view);
				const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
				gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
				return pixels;
			};
			const drawTerrain = (terrain, view = camera) => drawWith((drawQueue) => terrain.addToDrawQueue(drawQueue, view, HEIGHT), view);
			const readPixel = (pixels, x, z) => {
				const offset = (Math.floor((16 - z) * 8) * WIDTH + Math.floor(x * 8)) * 4;
				return Array.from(pixels.slice(offset, offset + 3));
			};
			const builder = new MeshBuilder();
			builder.addPart(createBoxGeometry(16, 1, 16), Matrix4.createTranslation(8, -0.5, 8), "#ffffff", { hasOutline: false });
			const floorMesh = renderer.createMesh(builder.readArrays());
			const drawFloor = (options) => readPixel(drawWith((drawQueue) => drawQueue.addMesh(floorMesh, Matrix4.createIdentity(), options)), 8, 8);
			const createFlat = (layerCount) => TerrainData.create({ resolution: 17, width: 16, depth: 16, layerCount: layerCount });
			const everywhere = { x: 8, z: 8, radius: 40, falloff: 0 };
			const result = {};

			// 1. 색과 섞기.
			const first = [0.5, 0.2, 0.05];
			const second = [0.1, 0.4, 0.6];
			const layerSet = new TerrainLayerSet(renderer, { layerCount: 2, textureSize: 4 });
			layerSet.setLayer(0, { color: first, roughness: 0.6, metallic: 0.2 });
			layerSet.setLayer(1, { color: second, roughness: 0.6, metallic: 0.2 });
			const flatData = createFlat(2);
			const material = new TerrainMaterial(layerSet);
			const terrain = new Terrain3D(renderer, flatData, { material: material });
			result.singleColor = readPixel(drawTerrain(terrain), 8, 8);
			result.singleExpected = drawFloor({ material: new LitMaterial({ baseColorFactor: first, roughnessFactor: 0.6, metallicFactor: 0.2 }) });
			terrain.updateWeights(flatData, flatData.paintLayer({ ...everywhere, strength: 0.5 }, 1));
			const share = flatData.readLayerWeight(1, 8, 8);
			const mixed = first.map((value, channel) => value * (1 - share) + second[channel] * share);
			result.mixedColor = readPixel(drawTerrain(terrain), 8, 8);
			result.mixedExpected = drawFloor({ material: new LitMaterial({ baseColorFactor: mixed, roughnessFactor: 0.6, metallicFactor: 0.2 }) });
			const toonMaterial = new TerrainToonMaterial(layerSet);
			terrain.setMaterial(toonMaterial);
			result.toonColor = readPixel(drawTerrain(terrain), 8, 8);
			const encode = colorSpace === "gamma" ? (value) => Math.pow(value, 1 / 2.2) : (value) => value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
			result.toonExpected = drawFloor({ tintColor: [...mixed.map(encode), 1] });
			result.samplerCount = material.getSamplerCount();
			result.toonSamplerCount = toonMaterial.getSamplerCount();

			// 2. 그림의 방향과 되풀이. (4 화소 그림: 오른쪽 반은 빨강, 위쪽 반은 초록)
			const imageData = new Uint8Array(64 * 64 * 4);
			for (let y = 0; y < 64; ++y) {
				for (let x = 0; x < 64; ++x) {
					imageData.set([x >= 32 ? 255 : 0, y < 32 ? 255 : 0, 0, 255], (y * 64 + x) * 4);
				}
			}
			const imageSet = new TerrainLayerSet(renderer, { layerCount: 1, textureSize: 64 });
			imageSet.setLayer(0, { baseColorImage: { width: 64, height: 64, data: imageData }, tileSize: 8 });
			const imageData4 = createFlat(1);
			const imageTerrain = new Terrain3D(renderer, imageData4, { material: new TerrainMaterial(imageSet) });
			const imagePixels = drawTerrain(imageTerrain);
			const readFlags = (pixels, x, z) => readPixel(pixels, x, z).slice(0, 2).map((value) => value > 60 ? 1 : 0).join("");
			result.imageFlags = [[2, 2], [6, 2], [2, 6], [6, 6], [10, 10], [14, 10]].map(([x, z]) => readFlags(imagePixels, x, z));
			// 노멀 그림이 +x 로 기운 레이어와 -z(그림 위쪽)로 기운 레이어. (해가 그쪽에 있으면 평평한 것보다 밝다)
			const createNormalImage = (x, y) => ({ width: 1, height: 1, data: new Uint8Array([128 + x * 127, 128 + y * 127, 220, 255]) });
			result.normalLevels = [];
			for (const isTriplanar of [false, true]) {
				for (const [x, y, sun] of [[0.5, 0, [-1, -1, 0]], [0, 0.5, [0, -1, 1]]]) {
					const normalSet = new TerrainLayerSet(renderer, { layerCount: 1, textureSize: 1 });
					const normalTerrain = new Terrain3D(renderer, imageData4, { material: new TerrainMaterial(normalSet, { isTriplanar: isTriplanar }) });
					renderer.setLight(sun, [0.5, 0.5, 0.5], [0, 0, 0], [0, 0, 0]);
					const levels = [readPixel(drawTerrain(normalTerrain), 8, 8)[0]];
					normalSet.setLayer(0, { normalImage: createNormalImage(x, y) });
					levels.push(readPixel(drawTerrain(normalTerrain), 8, 8)[0]);
					normalSet.setLayer(0, { normalImage: createNormalImage(-x, -y) });
					levels.push(readPixel(drawTerrain(normalTerrain), 8, 8)[0]);
					result.normalLevels.push(levels);
				}
			}
			renderer.setLight([0, -1, 0], [0.8, 0.8, 0.8], [0.1, 0.1, 0.1], [0.1, 0.1, 0.1]);

			// 3. 높이 기준 섞기와 세 방향 입히기.
			const createFill = (value) => ({ width: 1, height: 1, data: new Uint8Array([value, value, value, 255]) });
			const heightSet = new TerrainLayerSet(renderer, { layerCount: 2, textureSize: 1 });
			heightSet.setLayer(0, { color: first, heightImage: createFill(255) });
			heightSet.setLayer(1, { color: second, heightImage: createFill(40) });
			const heightMaterial = new TerrainMaterial(heightSet, { isHeightBlended: true });
			terrain.setMaterial(heightMaterial);
			result.heightColor = readPixel(drawTerrain(terrain), 8, 8);
			result.heightExpected = drawFloor({ material: new LitMaterial({ baseColorFactor: first }) });
			const cliffData = TerrainData.create({ resolution: 33, width: 16, depth: 16, layerCount: 1 });
			for (let row = 0; row < 33; ++row) {
				for (let column = 0; column < 33; ++column) {
					cliffData.setHeight(column, row, Math.max(0, Math.min((16 - row) * 8, 16)));
				}
			}
			const checkerData = new Uint8Array(16 * 16 * 4);
			for (let index = 0; index < 256; ++index) {
				const value = ((index >> 2) + (index >> 6)) % 2 === 0 ? 255 : 0;
				checkerData.set([value, value, value, 255], index * 4);
			}
			const checkerSet = new TerrainLayerSet(renderer, { layerCount: 1, textureSize: 16 });
			checkerSet.setLayer(0, { baseColorImage: { width: 16, height: 16, data: checkerData }, tileSize: 4 });
			const frontCamera = new Camera3D();
			frontCamera.setOrthographic(12, 0.1, 100);
			frontCamera.setAspectRatio(1);
			frontCamera.lookAt(Vector3.create(8, 8, 40), Vector3.create(8, 8, 0), Vector3.create(0, 1, 0));
			renderer.setLight([0, 0, -1], [0.8, 0.8, 0.8], [0.1, 0.1, 0.1], [0.1, 0.1, 0.1]);
			const cliffTerrain = new Terrain3D(renderer, cliffData);
			// 절벽을 세로로 훑어 밝기가 바뀌는 횟수. (늘어난 그림은 한 칸이라 거의 바뀌지 않는다)
			result.cliffChanges = [false, true].map((isTriplanar) => {
				cliffTerrain.setMaterial(new TerrainMaterial(checkerSet, { isTriplanar: isTriplanar }));
				const pixels = drawTerrain(cliffTerrain, frontCamera);
				let changeCount = 0;
				for (let y = 21; y < 108; ++y) {
					changeCount += (pixels[(y * WIDTH + 61) * 4] > 128) !== (pixels[((y - 1) * WIDTH + 61) * 4] > 128) ? 1 : 0;
				}
				return changeCount;
			});
			renderer.setLight([0, -1, 0], [0.8, 0.8, 0.8], [0.1, 0.1, 0.1], [0.1, 0.1, 0.1]);
			result.isFeatureStripped = !/riplanar|erraces|HeightTransition/.test(material.getUniformChunk() + material.getSurfaceChunk()) && /terrainTriplanarSharpness/.test(new TerrainMaterial(checkerSet, { isTriplanar: true }).getUniformChunk());

			// 4. 레이어가 더 많은 묶음, 나눠 쓰는 재질, 사본.
			const largeSet = new TerrainLayerSet(renderer, { layerCount: 9, textureSize: 1 });
			for (let index = 0; index < 9; ++index) {
				largeSet.setLayer(index, { color: index === 0 ? first : (index === 8 ? second : [1, 0, 1]) });
			}
			const largeMaterial = new TerrainMaterial(largeSet, { isTriplanar: true, isHeightBlended: true });
			const smallTerrain = new Terrain3D(renderer, createFlat(2), { material: largeMaterial });
			const largeData = createFlat(9);
			largeData.paintLayer(everywhere, 8);
			const largeTerrain = new Terrain3D(renderer, largeData, { material: largeMaterial });
			largeTerrain.setPosition(8, 0, 0);
			const sharedPixels = drawWith((drawQueue) => {
				smallTerrain.addToDrawQueue(drawQueue, camera, HEIGHT);
				largeTerrain.setPosition(8, 0.5, 0);
				largeTerrain.addToDrawQueue(drawQueue, camera, HEIGHT);
			});
			result.sharedColors = [readPixel(sharedPixels, 4, 8), readPixel(sharedPixels, 12, 8)];
			result.sharedExpected = [first, second].map((color) => drawFloor({ material: new LitMaterial({ baseColorFactor: color }) }));
			const copiedMaterial = largeMaterial.createInstance();
			copiedMaterial.setBaseColorFactor([0, 0, 0]);
			smallTerrain.setMaterial(copiedMaterial);
			result.copiedLevel = readPixel(drawTerrain(smallTerrain), 4, 8)[0];
			smallTerrain.setMaterial(largeMaterial);
			result.keptColor = readPixel(drawTerrain(smallTerrain), 4, 8);
			// 셰이더 글이 같은 두 재질은 프로그램을 나눠 쓸 수 있다. 번갈아 그려도 저마다의 값이다.
			const twinSet = new TerrainLayerSet(renderer, { layerCount: 9, textureSize: 1 });
			twinSet.setLayer(0, { color: second });
			const twinMaterial = new TerrainMaterial(twinSet, { isTriplanar: true, isHeightBlended: true });
			result.twinColors = [];
			for (const twin of [twinMaterial, largeMaterial, twinMaterial, largeMaterial]) {
				smallTerrain.setMaterial(twin);
				result.twinColors.push(readPixel(drawTerrain(smallTerrain), 4, 8));
			}
			result.error = gl.getError();
			output[colorSpace] = result;
		}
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
const checkColor = (color, expected, tolerance, name) => check(color.every((value, channel) => Math.abs(value - expected[channel]) <= tolerance), name + " (" + color + " / " + expected + ")");
for (const [colorSpace, drawn] of Object.entries(result)) {
	checkColor(drawn.singleColor, drawn.singleExpected, 1, colorSpace + ": 레이어 하나");
	checkColor(drawn.mixedColor, drawn.mixedExpected, 1, colorSpace + ": 섞은 레이어");
	checkColor(drawn.toonColor, drawn.toonExpected, 1, colorSpace + ": 툰");
	check(Math.max(...drawn.singleColor.map((value, channel) => Math.abs(value - drawn.mixedColor[channel]))) > 20, colorSpace + ": 칠하면 색이 바뀐다");
	checkEqual(drawn.samplerCount, 4, colorSpace + ": PBR 의 텍스처 칸");
	checkEqual(drawn.toonSamplerCount, 4, colorSpace + ": 툰의 텍스처 칸");
	checkEqual(drawn.imageFlags.join(","), "01,11,00,10,01,11", colorSpace + ": 그림의 방향과 되풀이");
	for (const [index, [flat, toward, away]] of drawn.normalLevels.entries()) {
		check(toward > flat + 10 && away < flat - 10, colorSpace + ": 노멀 그림의 기울기 " + index + " (" + flat + ", " + toward + ", " + away + ")");
	}
	check(drawn.normalLevels.slice(0, 2).join() === drawn.normalLevels.slice(2).join(), colorSpace + ": 평평한 땅은 세 방향도 같은 노멀");
	checkColor(drawn.heightColor, drawn.heightExpected, 1, colorSpace + ": 높은 레이어가 덮는다");
	check(drawn.cliffChanges[1] >= 8 && drawn.cliffChanges[0] <= 2, colorSpace + ": 절벽의 그림 (" + drawn.cliffChanges + ")");
	check(drawn.isFeatureStripped, colorSpace + ": 끈 기능은 셰이더에 없다");
	checkColor(drawn.sharedColors[0], drawn.sharedExpected[0], 1, colorSpace + ": 레이어가 적은 지형");
	checkColor(drawn.sharedColors[1], drawn.sharedExpected[1], 1, colorSpace + ": 아홉째 레이어");
	check(drawn.copiedLevel < drawn.sharedExpected[0][0] - 20, colorSpace + ": 사본의 값");
	checkColor(drawn.keptColor, drawn.sharedExpected[0], 1, colorSpace + ": 사본을 바꿔도 원본은 그대로");
	drawn.twinColors.forEach((color, index) => checkColor(color, drawn.sharedExpected[1 - index % 2], 1, colorSpace + ": 셰이더 글이 같은 재질을 번갈아 " + index));
	checkEqual(drawn.error, 0, colorSpace + ": GL 오류 없음");
}
finish("지형 재질 크롬");
