//==============================================================================
// Foliage3D 의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/foliage3dchrome.test.mjs)
// - 1. 낱개로 그린 것과 같은 화면. (툰과 바깥선, Lit, Unlit, 알파 시험, 돌림과 배율과 틴트, 옮긴 자리) 그리기는 한 번이다.
// - 2. 단계 사이의 교차 페이드에 빈 화소가 없고 끝 거리에서 차츰 사라진다.
// - 3. 바람을 끄면 셰이더에 셈이 없고, 켜면 뿌리는 그대로 두고 흔들린다.
// - 4. 화면 밖의 칸은 그리지 않고, 멈춘 카메라는 아무것도 올리지 않으며, 고친 칸부터만 올린다.
// - 5. 그림자, 6. 화면 공간 바깥선, 7. 모형 파일의 부분, 8. 광선, 9. 전역 밀도 배율.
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
		response.end("<!doctype html><title>foliage3d</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
		const { Foliage3D, FoliageData, ToonRenderer, DrawQueue3D, ShadowMap, ScreenOutline, SkinnedModel, RenderTarget, Rect, Camera3D, Vector3, Matrix4, MeshBuilder, LitMaterial, UnlitMaterial, createGrassTuftArrays, createCrossPlaneArrays, createCylinderGeometry, createFacetedChunkGeometry, createBoxGeometry } = await import("/import.js");
		const WIDTH = 320;
		const HEIGHT = 240;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const shaderSourceList = [];
		const originalShaderSource = gl.shaderSource.bind(gl);
		gl.shaderSource = (shader, source) => {
			shaderSourceList.push(source);
			originalShaderSource(shader, source);
		};
		let uploadByteCount = 0;
		const originalBufferSubData = gl.bufferSubData.bind(gl);
		gl.bufferSubData = (bufferTarget, offset, data, ...rest) => {
			uploadByteCount += bufferTarget === gl.ARRAY_BUFFER ? data.byteLength : 0;
			originalBufferSubData(bufferTarget, offset, data, ...rest);
		};
		const originalBufferData = gl.bufferData.bind(gl);
		gl.bufferData = (bufferTarget, data, ...rest) => {
			uploadByteCount += bufferTarget === gl.ARRAY_BUFFER && data !== null && data.byteLength !== undefined ? data.byteLength : 0;
			originalBufferData(bufferTarget, data, ...rest);
		};
		const renderer = new ToonRenderer(gl);
		const target = new RenderTarget(gl, WIDTH, HEIGHT, true, { depthBits: 24 });
		const queue = new DrawQueue3D();
		const output = {};
		const camera = new Camera3D();
		camera.setPerspective(Math.PI / 3, 0.1, 1000);
		camera.setAspectRatio(WIDTH / HEIGHT);
		const look = (eye, at) => camera.lookAt(Vector3.create(...eye), Vector3.create(...at), Vector3.up());
		const drawQueue = (shadowMap = null) => {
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
		const countDrawn = (pixels) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				count += pixels[index] === 255 && pixels[index + 1] === 0 && pixels[index + 2] === 255 ? 0 : 1;
			}
			return count;
		};
		// 색이 조금(2) 넘게 다른 화소의 수.
		const countDifferent = (first, second, tolerance = 2) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				count += Math.max(Math.abs(first[index] - second[index]), Math.abs(first[index + 1] - second[index + 1]), Math.abs(first[index + 2] - second[index + 2])) > tolerance ? 1 : 0;
			}
			return count;
		};
		const ground = () => ({ height: 0, normal: { x: 0, y: 1, z: 0 } });
		const rockBuilder = new MeshBuilder();
		rockBuilder.addPart(createFacetedChunkGeometry(0.6, [1, 0.8, 1.1, 0.9], [1.3, 1.8, 0.8]), Matrix4.createTranslation(0.2, 0.7, 0), "#a08060", { hasOutline: true });
		const rockMesh = renderer.createMesh(rockBuilder.readArrays());
		const tuftMesh = renderer.createMesh(createGrassTuftArrays({ bladeWidth: 0.08, height: 1.4 }));
		const planeMesh = renderer.createMesh(createCrossPlaneArrays({ width: 1.2, height: 1.4, segmentCount: 4 }));
		renderer.setLight([-0.5, -0.7, -0.4], [0.8, 0.8, 0.8], [0.35, 0.35, 0.4], [0.2, 0.2, 0.2]);

		// 1. 낱개 그리기와 같은 화면. (재질 셋, 돌리고 기울이고 늘이고 물들인 것, 자리를 옮긴 뿌리기)
		const cutoutImage = document.createElement("canvas");
		cutoutImage.width = 32;
		cutoutImage.height = 32;
		const context = cutoutImage.getContext("2d");
		context.fillStyle = "#70c040";
		context.fillRect(4, 0, 10, 32);
		context.fillRect(20, 0, 8, 32);
		const cutoutTexture = renderer.createTexture(cutoutImage);
		const createCutout = (MaterialClass) => {
			const material = new MaterialClass();
			material.setBaseColorTexture(cutoutTexture);
			material.setAlphaCutoff(0.5);
			return material;
		};
		const smallData = FoliageData.create({ cellSize: 4 });
		smallData.addType({ name: "a", levels: [{ endDistance: 500 }], fadeRatio: 0, shadowDistance: 100 });
		const rotationList = [[0, 0, 0, 1], [0, 0.6, 0, 0.8], [0.36, 0.48, 0, 0.8], [0, 0, 0.6, 0.8]];
		for (let index = 0; index < 8; ++index) {
			smallData.addInstance(0, { position: [index % 4 * 2.2 - 3.3, 0, Math.floor(index / 4) * -3], rotation: rotationList[index % 4], widthScale: 1 + index * 0.1, heightScale: 1.3 - index * 0.08, tint: index % 2 === 0 ? [1, 1, 1] : [0.6, 1, 0.4] });
		}
		look([13, 4, 27], [10, 0.6, 19]);
		output.sameList = [];
		for (const [name, mesh, part, options] of [["toon", rockMesh, {}, { hasOutline: true }], ["lit", rockMesh, { material: new LitMaterial({ roughnessFactor: 0.6 }) }, {}], ["unlit", rockMesh, { material: new UnlitMaterial() }, {}], ["cutoutLit", planeMesh, { material: createCutout(LitMaterial) }, {}], ["cutoutUnlit", planeMesh, { material: createCutout(UnlitMaterial) }, {}], ["cutoutToon", planeMesh, {}, { baseColorTexture: cutoutTexture, alphaCutoff: 0.5 }]]) {
			const foliage = new Foliage3D(renderer);
			foliage.setTypeLevels(0, [[{ mesh: mesh, options: options, ...part }]]);
			foliage.setPosition(10, 0.5, 20);
			foliage.update(smallData, camera);
			queue.clear();
			foliage.addToDrawQueue(queue);
			const foliagePixels = drawQueue();
			const drawCallCount = renderer.getFrameStatistics().drawCallCount;
			queue.clear();
			for (const cell of smallData.readTypeCells(0)) {
				for (let index = 0; index < cell.ids.length; ++index) {
					const elements = Foliage3D.createInstanceMatrix(cell.values, index * 12).getElements().slice();
					elements[12] += 10;
					elements[13] += 0.5;
					elements[14] += 20;
					const matrix = Matrix4.createIdentity();
					matrix.getElements().set(elements);
					const instance = smallData.getInstance(cell.ids[index]);
					queue.addMesh(mesh, matrix, { ...options, ...part, tintColor: [instance.tint[0], instance.tint[1], instance.tint[2], 1] });
				}
			}
			const singlePixels = drawQueue();
			output.sameList.push({ name: name, drawn: countDrawn(foliagePixels), different: countDifferent(foliagePixels, singlePixels), drawCallCount: drawCallCount });
			foliage.destroy();
		}

		// 2. 단계의 교차 페이드. (단계 둘을 같은 메시로 두면 단계가 바뀌는 사이에도 빈 화소가 없다, 끝 거리에서는 화소가 차츰 준다)
		const fadeData = FoliageData.create();
		fadeData.addType({ name: "a", levels: [{ endDistance: 20 }, { endDistance: 40 }], fadeRatio: 0.25, shadowDistance: 0 });
		fadeData.addInstance(0, { position: [0, 0, 0] });
		const fadeFoliage = new Foliage3D(renderer);
		fadeFoliage.setTypeLevels(0, [[{ mesh: rockMesh, material: new UnlitMaterial() }], [{ mesh: rockMesh, material: new UnlitMaterial() }]]);
		const drawFade = (distance) => {
			look([0, 0.7, distance], [0, 0.7, 0]);
			fadeFoliage.update(fadeData, camera);
			queue.clear();
			fadeFoliage.addToDrawQueue(queue);
			const fadePixels = drawQueue();
			queue.clear();
			queue.addMesh(rockMesh, Matrix4.createIdentity(), { material: new UnlitMaterial() });
			return { drawn: countDrawn(fadePixels), full: countDrawn(drawQueue()), itemCount: fadeFoliage.getStatistics().drawCount };
		};
		output.fadeList = [5, 14.9, 16, 17.5, 19, 20.5, 29, 32.5, 35, 38, 41].map((distance) => ({ distance: distance, ...drawFade(distance) }));

		// 밉맵이 있는 알파 시험 그림도 빈 화소가 없다. (디더가 텍스처를 읽기 전에 버리면 밉 단계가 틀어져 화소가 빠진다)
		const stripePixels = new Uint8ClampedArray(64 * 64 * 4);
		for (let index = 0; index < 64 * 64; ++index) {
			stripePixels.set([200, 200, 200, index % 8 < 3 ? 255 : 0], index * 4);
		}
		const stripeMaterial = new UnlitMaterial();
		stripeMaterial.setBaseColorTexture(renderer.createTexture(new ImageData(stripePixels, 64, 64)));
		stripeMaterial.setAlphaCutoff(0.5);
		const stripeFoliage = new Foliage3D(renderer);
		stripeFoliage.setTypeLevels(0, [[{ mesh: planeMesh, material: stripeMaterial }], [{ mesh: planeMesh, material: stripeMaterial }]]);
		output.stripeList = [16, 17.5, 19].map((distance) => {
			look([0, 0.7, distance], [0, 0.7, 0]);
			stripeFoliage.update(fadeData, camera);
			queue.clear();
			stripeFoliage.addToDrawQueue(queue);
			const stripeFadePixels = drawQueue();
			queue.clear();
			queue.addMesh(planeMesh, Matrix4.createIdentity(), { material: stripeMaterial });
			return { distance: distance, drawn: countDrawn(stripeFadePixels), full: countDrawn(drawQueue()) };
		});

		// 3. 바람. (끄면 셰이더에 셈이 없고, 켜면 흔들리되 뿌리와 시각이 같으면 그대로)
		const windData = FoliageData.create();
		windData.addType({ name: "a", levels: [{ endDistance: 100 }], windInfluence: 1, shadowDistance: 0 });
		windData.addType({ name: "still", levels: [{ endDistance: 100 }], windInfluence: 0, shadowDistance: 0 });
		windData.addInstance(0, { position: [0, 0, 0] });
		windData.addInstance(1, { position: [2, 0, 0] });
		const windFoliage = new Foliage3D(renderer);
		windFoliage.setTypeLevels(0, [[{ mesh: tuftMesh, material: new UnlitMaterial() }]]);
		windFoliage.setTypeLevels(1, [[{ mesh: tuftMesh, material: new UnlitMaterial() }]]);
		look([1, 0.8, 4], [1, 0.8, 0]);
		const drawWind = (wind, time) => {
			windFoliage.setWind(wind);
			windFoliage.setTime(time);
			windFoliage.update(windData, camera);
			queue.clear();
			windFoliage.addToDrawQueue(queue);
			return drawQueue();
		};
		const stillPixels = drawWind(null, 1);
		output.stillWindSourceCount = shaderSourceList.filter((source) => source.includes("instanceValues[4]")).length;
		output.stillPlainSourceCount = shaderSourceList.filter((source) => source.includes("instanceValues[2]")).length;
		const windPixels = drawWind({ direction: 0, strength: 0.6, speed: 1 }, 1);
		output.windSourceCount = shaderSourceList.filter((source) => source.includes("instanceValues[4]")).length;
		const readSide = (pixels, isLeft) => {
			const side = new Uint8Array(pixels);
			for (let index = 0; index < side.length; index += 4) {
				if ((index / 4 % WIDTH < WIDTH / 2) !== isLeft) {
					side.fill(0, index, index + 4);
				}
			}
			return side;
		};
		output.windDifference = countDifferent(readSide(stillPixels, true), readSide(windPixels, true));
		output.windStillDifference = countDifferent(readSide(stillPixels, false), readSide(windPixels, false), 0);
		output.windSameTimeDifference = countDifferent(windPixels, drawWind({ direction: 0, strength: 0.6, speed: 1 }, 1), 0);
		output.windOtherTimeDifference = countDifferent(windPixels, drawWind({ direction: 0, strength: 0.6, speed: 1 }, 2.5));
		output.windOffDifference = countDifferent(stillPixels, drawWind({ direction: 0, strength: 0, speed: 1 }, 1), 0);
		// 뿌리 줄(땅 바로 위)은 바람에도 그대로다.
		const readRootRow = (pixels) => {
			const point = camera.projectToView(0, 0.01, 0, Rect.create(0, 0, WIDTH, HEIGHT));
			return pixels.slice((HEIGHT - 1 - Math.floor(point.y)) * WIDTH * 4, (HEIGHT - Math.floor(point.y)) * WIDTH * 4);
		};
		output.rootDifference = countDifferent(readRootRow(stillPixels), readRootRow(windPixels), 40);

		// 4. 고르기와 올리기. (2 만 포기, 멈춘 카메라는 올리지 않고, 고친 칸이 뒤쪽이면 그 뒤만 올린다)
		const wideData = FoliageData.create({ cellSize: 16 });
		wideData.addType({ name: "grass", levels: [{ endDistance: 60 }, { endDistance: 400 }], density: 0.35, shadowDistance: 30 });
		wideData.scatter(0, { x: 0, z: 0, radius: 140, seed: 5 }, ground);
		const wideFoliage = new Foliage3D(renderer);
		wideFoliage.setTypeLevels(0, [[{ mesh: tuftMesh }], [{ mesh: planeMesh, options: { castsShadow: false } }]]);
		look([0, 5, 0], [0, 4, -40]);
		wideFoliage.update(wideData, camera);
		output.wideCount = wideData.getInstanceCount();
		output.wideStatistics = wideFoliage.getStatistics();
		uploadByteCount = 0;
		wideFoliage.update(wideData, camera);
		output.repeatUploadBytes = uploadByteCount;
		output.repeatStatistics = wideFoliage.getStatistics();
		const lastCell = wideData.readTypeCells(0).filter((cell) => cell.maximum[2] < -20 && cell.minimum[0] > -10 && cell.maximum[0] < 40).pop();
		wideData.removeInstances([lastCell.ids[0]]);
		uploadByteCount = 0;
		wideFoliage.update(wideData, camera);
		output.editUploadBytes = uploadByteCount;
		output.editStatistics = wideFoliage.getStatistics();
		const editedPixels = (() => {
			queue.clear();
			wideFoliage.addToDrawQueue(queue);
			return drawQueue();
		})();
		const freshFoliage = new Foliage3D(renderer);
		freshFoliage.setTypeLevels(0, [[{ mesh: tuftMesh }], [{ mesh: planeMesh, options: { castsShadow: false } }]]);
		freshFoliage.update(wideData, camera);
		queue.clear();
		freshFoliage.addToDrawQueue(queue);
		output.editFreshDifference = countDifferent(editedPixels, drawQueue(), 0);
		look([0, 5, 200], [0, 5, 400]);
		wideFoliage.update(wideData, camera);
		output.awayStatistics = wideFoliage.getStatistics();
		// 다른 자료로 바꾸면 모두 다시 올린다. 종류가 없는 자료는 아무것도 그리지 않는다.
		look([0, 5, 0], [0, 4, -40]);
		wideFoliage.update(FoliageData.createFromBytes(wideData.writeBytes()), camera);
		output.otherDataUploadCount = wideFoliage.getStatistics().uploadedInstanceCount;
		wideFoliage.update(FoliageData.create(), camera);
		output.emptyStatistics = wideFoliage.getStatistics();

		// 9. 전역 밀도 배율. (받는 종류만 솎고, 남은 것만 심은 자료와 화면이 바이트까지 같다)
		const { FOLIAGE_VALUE_COUNT, readDensityThreshold } = await import("/src/graphics3d/foliagedata.js");
		const densityData = FoliageData.createFromBytes(wideData.writeBytes());
		densityData.addType({ name: "tree", levels: [{ endDistance: 400 }], density: 0.02, shadowDistance: 60 });
		densityData.scatter(1, { x: 0, z: 0, radius: 80, seed: 6 }, ground);
		const densityFoliage = new Foliage3D(renderer);
		densityFoliage.setTypeLevels(0, [[{ mesh: tuftMesh }], [{ mesh: planeMesh, options: { castsShadow: false } }]]);
		densityFoliage.setTypeLevels(1, [[{ mesh: rockMesh }]]);
		const drawDensity = (data) => {
			densityFoliage.update(data, camera);
			queue.clear();
			densityFoliage.addToDrawQueue(queue);
			return { pixels: drawQueue(), ...densityFoliage.getStatistics() };
		};
		const fakeEngine = { scale: 0.5, getLodBias: () => 1, getFoliageDensityScale: () => fakeEngine.scale, getTimeManager: () => ({ getTime: () => 0 }) };
		const plainDraw = drawDensity(densityData);
		globalThis.vanillaEngine = fakeEngine;
		const unscaledDraw = drawDensity(densityData);
		densityData.setType(0, { isDensityScaled: true });
		const halfDraw = drawDensity(densityData);
		const halfAgainDraw = drawDensity(densityData);
		const keptData = FoliageData.createFromBytes(densityData.writeBytes());
		const droppedIds = keptData.readTypeCells(0).flatMap((cell) => cell.ids.filter((id, index) => readDensityThreshold(cell.values, index * FOLIAGE_VALUE_COUNT) >= 0.5));
		keptData.removeInstances(droppedIds);
		fakeEngine.scale = 1;
		const keptDraw = drawDensity(keptData);
		const fullDraw = drawDensity(densityData);
		const droppedInstance = densityData.getInstance(densityData.readTypeCells(0).flatMap((cell) => cell.ids.filter((id, index) => readDensityThreshold(cell.values, index * FOLIAGE_VALUE_COUNT) >= 0.5))[0]);
		const castDown = () => densityFoliage.raycast(densityData, Vector3.create(droppedInstance.position.x, 100, droppedInstance.position.z), Vector3.create(0, -1, 0));
		const fullHit = castDown();
		fakeEngine.scale = 0;
		const emptyHit = castDown();
		densityData.setType(1, { isDensityScaled: true });
		const emptyDraw = drawDensity(densityData);
		delete globalThis.vanillaEngine;
		output.density = {
			unscaledDifference: countDifferent(plainDraw.pixels, unscaledDraw.pixels, 0), keptDifference: countDifferent(halfDraw.pixels, keptDraw.pixels, 0), fullDifference: countDifferent(plainDraw.pixels, fullDraw.pixels, 0), halfDifference: countDifferent(plainDraw.pixels, halfDraw.pixels, 0),
			instanceCounts: [plainDraw, halfDraw, keptDraw].map((draw) => draw.instanceCount), shadowCounts: [plainDraw, halfDraw].map((draw) => draw.shadowInstanceCount), halfUploadCount: halfDraw.uploadedInstanceCount, repeatUploadCount: halfAgainDraw.uploadedInstanceCount,
			isDroppedHit: fullHit !== null && fullHit.typeIndex === 0, isEmptyHit: emptyHit !== null && emptyHit.typeIndex === 0, emptyDrawCount: emptyDraw.drawCount,
		};

		// 5. 그림자. (땅에 지고, 그림자 거리 밖이면 없고, 화면 밖의 것도 드리운다)
		const groundBuilder = new MeshBuilder();
		groundBuilder.addPart(createBoxGeometry(60, 0.2, 60), Matrix4.createTranslation(0, -0.1, 0), "#d0d0d0");
		const groundMesh = renderer.createMesh(groundBuilder.readArrays());
		const shadowMap = new ShadowMap(gl, 1024);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.5, -0.7, -0.4), 20, 0.1, 80);
		renderer.setShadow(shadowMap, 1);
		const drawShadowed = (shadowDistance, part, hasBody = true) => {
			smallData.setType(0, { shadowDistance: shadowDistance });
			const foliage = new Foliage3D(renderer);
			foliage.setTypeLevels(0, [[part]]);
			foliage.update(smallData, camera);
			queue.clear();
			queue.addMesh(groundMesh, Matrix4.createIdentity());
			if (hasBody) {
				foliage.addToDrawQueue(queue);
			}
			const pixels = drawQueue(shadowMap);
			const statistics = foliage.getStatistics();
			foliage.destroy();
			return { pixels: pixels, statistics: statistics };
		};
		look([0, 14, 8], [0, 0, -1]);
		output.shadowList = [["toon", {}], ["lit", { material: new LitMaterial() }], ["unlit", { material: new UnlitMaterial() }]].map(([name, part]) => {
			const shadowed = drawShadowed(100, { mesh: rockMesh, ...part });
			const plain = drawShadowed(0, { mesh: rockMesh, ...part });
			const blocked = drawShadowed(100, { mesh: rockMesh, ...part, options: { castsShadow: false } });
			return { name: name, different: countDifferent(shadowed.pixels, plain.pixels), blockedDifference: countDifferent(blocked.pixels, plain.pixels, 0), shadowCount: shadowed.statistics.shadowInstanceCount, plainShadowCount: plain.statistics.shadowInstanceCount };
		});
		// 심은 것이 화면 밖(위)에 있어도 그림자는 진다.
		look([-3, 1.2, -6], [-3, 0, -7.2]);
		const outsideShadowed = drawShadowed(100, { mesh: rockMesh });
		output.outsideViewCount = outsideShadowed.statistics.instanceCount;
		output.outsideShadowCount = outsideShadowed.statistics.shadowInstanceCount;
		renderer.setShadow(null);

		// 6. 화면 공간 바깥선의 선의 판. (낱개로 그린 것과 같은 선)
		look([3, 4, 9], [0, 0.6, -1]);
		const outline = new ScreenOutline(gl);
		outline.setWidth(2, "pixel");
		const drawOutlined = (fill) => {
			queue.clear();
			fill();
			const plain = drawQueue();
			queue.setScreenOutline(outline);
			const outlined = drawQueue();
			queue.setScreenOutline(null);
			return { outlined: outlined, count: countDifferent(plain, outlined) };
		};
		const lineFoliage = new Foliage3D(renderer);
		lineFoliage.setTypeLevels(0, [[{ mesh: rockMesh, options: { lineId: 7 } }]]);
		lineFoliage.setPosition(0.5, 0, 0);
		lineFoliage.update(smallData, camera);
		const linePixels = drawOutlined(() => lineFoliage.addToDrawQueue(queue));
		const singleLinePixels = drawOutlined(() => {
			for (const cell of smallData.readTypeCells(0)) {
				for (let index = 0; index < cell.ids.length; ++index) {
					const matrix = Foliage3D.createInstanceMatrix(cell.values, index * 12);
					matrix.getElements()[12] += 0.5;
					const tint = smallData.getInstance(cell.ids[index]).tint;
					queue.addMesh(rockMesh, matrix, { lineId: 7, tintColor: [tint[0], tint[1], tint[2], 1] });
				}
			}
		});
		output.line = { count: linePixels.count, singleCount: singleLinePixels.count, different: countDifferent(linePixels.outlined, singleLinePixels.outlined) };

		// 7. 모형 파일의 부분. (굳힌 메시가 모형을 그대로 그린 것과 같은 자리)
		const model = await SkinnedModel.loadFromUrl(gl, "examples/ancientmountain/assets/fox.glb");
		model.update(0);
		const parts = Foliage3D.createModelParts(renderer, model);
		look([120, 90, 160], [0, 40, 0]);
		const modelPixels = (() => {
			queue.clear();
			queue.addSkinnedModel(model, Matrix4.createIdentity());
			return drawQueue();
		})();
		const partPixels = (() => {
			queue.clear();
			for (const part of parts) {
				queue.addMesh(part.mesh, Matrix4.createIdentity(), { material: part.material });
			}
			return drawQueue();
		})();
		let silhouetteDifference = 0;
		for (let index = 0; index < modelPixels.length; index += 4) {
			const isModel = !(modelPixels[index] === 255 && modelPixels[index + 1] === 0 && modelPixels[index + 2] === 255);
			const isPart = !(partPixels[index] === 255 && partPixels[index + 1] === 0 && partPixels[index + 2] === 255);
			silhouetteDifference += isModel !== isPart ? 1 : 0;
		}
		output.model = { partCount: parts.length, drawn: countDrawn(modelPixels), silhouetteDifference: silhouetteDifference, different: countDifferent(modelPixels, partPixels, 8) };

		// 8. 광선. (경계 구로 집기, 옮긴 뿌리기, 닿지 않으면 null)
		const pickFoliage = new Foliage3D(renderer);
		pickFoliage.setTypeLevels(0, [[{ mesh: rockMesh }]]);
		pickFoliage.setPosition(100, 0, 0);
		const thirdId = smallData.findInstances(1.1, 0, 0.1)[0];
		const hit = pickFoliage.raycast(smallData, Vector3.create(101.2, 30, 0), Vector3.create(0, -2, 0));
		output.pick = { isSame: hit !== null && hit.id === thirdId, distance: hit !== null ? hit.distance : -1, missed: pickFoliage.raycast(smallData, Vector3.create(150, 30, 0), Vector3.create(0, -1, 0)), short: pickFoliage.raycast(smallData, Vector3.create(101.2, 30, 0), Vector3.create(0, -1, 0), 5), zero: pickFoliage.raycast(smallData, Vector3.create(101.2, 30, 0), Vector3.create(0, 0, 0)) };
		pickFoliage.destroy();
		output.error = gl.getError();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}
if (process.argv.includes("--print")) {
	console.log(JSON.stringify(result, null, "\t"));
}
checkEqual(consoleErrorList.join("\n"), "", "콘솔 오류");
for (const same of result.sameList) {
	check(same.drawn > 1000, "보인다 " + same.name + " (" + same.drawn + ")");
	checkEqual(same.different, 0, "낱개로 그린 것과 같은 화면 " + same.name);
	checkEqual(same.drawCallCount, same.name === "toon" ? 2 : 1, "그리기 한 번(바깥선은 하나 더) " + same.name);
}
for (const fade of result.fadeList) {
	if (fade.distance <= 30) {
		checkEqual(fade.drawn, fade.full, "단계 사이에 빈 화소가 없다 " + fade.distance);
	}
}
for (const stripe of result.stripeList) {
	check(stripe.full > 30 && stripe.drawn === stripe.full, `알파 시험 그림의 단계 사이에 빈 화소가 없다 ${stripe.distance}: ${stripe.drawn} / ${stripe.full}`);
}
const lastFade = result.fadeList.slice(-4);
check(lastFade.every((fade, index) => index === 0 || fade.drawn / fade.full < lastFade[index - 1].drawn / lastFade[index - 1].full), "끝 거리에서 차츰 준다");
checkEqual(lastFade[3].itemCount, 0, "끝 거리 밖이면 그리지 않는다");
checkEqual(result.stillWindSourceCount, 0, "바람이 없으면 셰이더에 바람의 셈이 없다");
check(result.stillPlainSourceCount > 0 && result.windSourceCount > 0, "바람 없는 셰이더와 있는 셰이더를 지었다");
check(result.windDifference > 100, "바람에 눕는다 (" + result.windDifference + ")");
checkEqual(result.windStillDifference, 0, "windInfluence 0 인 종류는 그대로");
checkEqual(result.windSameTimeDifference, 0, "같은 시각은 같은 화면");
check(result.windOtherTimeDifference > 100, "시각이 지나면 흔들린다 (" + result.windOtherTimeDifference + ")");
checkEqual(result.windOffDifference, 0, "바람을 끄면 처음 화면");
check(result.rootDifference <= 3, "뿌리는 그대로 (" + result.rootDifference + ")");
check(result.wideCount > 20000 && result.wideStatistics.instanceCount < result.wideCount / 2, "화면 밖의 칸은 그리지 않는다 (" + result.wideStatistics.instanceCount + "/" + result.wideCount + ")");
checkEqual(result.wideStatistics.drawCount, 3, "단계마다 한 번과 그림자 한 번");
checkEqual(result.repeatUploadBytes, 0, "멈춘 카메라는 아무것도 올리지 않는다");
checkEqual(result.repeatStatistics.uploadedInstanceCount, 0, "올린 수 0");
check(result.editStatistics.uploadedInstanceCount > 0 && result.editStatistics.uploadedInstanceCount < result.wideStatistics.uploadedInstanceCount / 4, "고친 칸부터만 올린다 (" + result.editStatistics.uploadedInstanceCount + ")");
checkEqual(result.editUploadBytes, result.editStatistics.uploadedInstanceCount * 48, "올린 바이트");
checkEqual(result.editFreshDifference, 0, "고친 뒤의 화면은 새로 지은 화면과 같다");
checkEqual(result.awayStatistics.drawCount, 0, "등지면 그리지 않는다");
check(result.otherDataUploadCount > 0, "자료를 바꾸면 다시 올린다");

const density = result.density;
check(density.unscaledDifference === 0 && density.fullDifference === 0, "받지 않는 종류와 배율 1 은 화면이 바이트까지 같다", JSON.stringify(density));
check(density.halfDifference > 100 && density.keptDifference === 0 && density.instanceCounts[1] < density.instanceCounts[0] * 0.65 && density.shadowCounts[1] < density.shadowCounts[0], "배율 0.5 는 남는 것만 심은 자료와 화면이 바이트까지 같다", JSON.stringify(density));
check(density.halfUploadCount > 0 && density.repeatUploadCount === 0, "배율이 그대로면 다시 올리지 않는다", JSON.stringify(density));
check(density.isDroppedHit && !density.isEmptyHit && density.emptyDrawCount === 0, "그리지 않는 것은 광선도 지나간다", JSON.stringify(density));
checkEqual(result.emptyStatistics.drawCount, 0, "빈 자료");
for (const shadow of result.shadowList) {
	check(shadow.different > 100, "그림자가 진다 " + shadow.name + " (" + shadow.different + ")");
	checkEqual(shadow.blockedDifference, 0, "castsShadow false 면 그림자가 없다 " + shadow.name);
	checkEqual(shadow.plainShadowCount, 0, "그림자 거리 0 이면 담지 않는다 " + shadow.name);
}
check(result.outsideShadowCount > result.outsideViewCount, "화면 밖의 것도 그림자를 드리운다");
check(result.line.count > 500, "화면 공간 바깥선 (" + result.line.count + ")");
checkEqual(result.line.different, 0, "낱개로 그은 것과 같은 선");
check(result.model.partCount > 0 && result.model.drawn > 1000, "모형 파일의 부분");
checkEqual(result.model.silhouetteDifference, 0, "모형을 그대로 그린 것과 같은 자리");
checkEqual(result.model.different, 0, "모형을 그대로 그린 것과 같은 색");
check(result.pick.isSame, "광선으로 집는다");
checkEqual(result.pick.missed, null, "닿지 않는 광선");
checkEqual(result.pick.short, null, "거리 밖");
checkEqual(result.pick.zero, null, "방향이 없는 광선");
checkEqual(result.error, 0, "GL 오류 없음");
finish("foliage3d 크롬");
