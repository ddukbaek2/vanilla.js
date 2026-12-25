//==============================================================================
// 스킨 모형이 읽는 glTF 재질 칸(doubleSided, alphaMode, alphaCutoff, 바탕색의 알파, 꼭짓점 색 COLOR_0)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/skinnedmodelmaterialchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 판 열여섯이 든 모형(testdata/skinnedmaterial.glb, buildskinnedmaterialglb.mjs)을 160 x 160 화면에 공통 길로 그린다. (직교, 월드 1 이 40 화소, 판은 32 x 32 화소)
// - 바탕빛 1 에서 판마다 덮은 화소 수와 색이 손셈과 같다. OPAQUE 는 텍스처와 꼭짓점 색의 알파를 읽지 않고, MASK 는 문턱으로 끊고, BLEND 는 비친다. 한 면 재질의 뒷면은 그리지 않는다. 재질이 없는 메시도 한 면이다.
// - 꼭짓점 색은 선형으로 이어지고 바탕색에 곱한다. Unlit 과 툰으로 바꿔 그려도 곱한다.
// - 음수 크기의 노드로 뒤집은 판(스킨 없는 메시와 관절)은 앞면이 보이고 노멀이 카메라를 본다.
// - 해 그림자와 선의 판이 덮은 화소가 몸과 같다. 투명한 판에 그리면 불투명한 것의 알파는 1 이다.
// - 게임이 알파 문턱이나 섞는 방식을 정하면 OPAQUE 로 적힌 재질도 텍스처의 알파를 읽는다. 그리기 꼴의 alpha 로만 흐리면 읽지 않는다.
// - 미리 짓기 뒤에는 첫 프레임에 linkProgram 이 0 번이다.
// - 옛 렌더러(SkinnedModelRenderer, HumanSkinRenderer)의 화면은 그 칸들을 뺀 같은 모형(skinnedmaterialplain.glb)과 바이트까지 같다.
// - GL 오류가 없다. 끝에 찍는 줄은 러스트 판 tests/skinnedmodelmaterial.rs 와 같은 값이다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>skinnedmodelmaterial</title><body></body>");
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

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 와 찍을 값을 돌려준다)
//==============================================================================
async function runPageTest() {
	const { ToonRenderer, DrawQueue3D, ScreenOutline, RenderTarget, MeshBuilder, LitMaterial, UnlitMaterial, ToonMaterial, ToonBlendMode, CullMode, ShadowMap, ShadowFilter, SkinnedModel, SkinnedModelRenderer, HumanSkinRenderer, createBoxGeometry, Matrix4, Vector3 } = await import("/import.js");
	const SIZE = 160;
	const CELL = 40;
	const PLATE = 32;
	const NAME_LIST = ["Opaque", "Mask", "MaskFactor", "MaskAll", "MaskZero", "Blend", "DoubleBack", "SingleBack", "MirrorNode", "ColorOpaque", "ColorMask", "ColorShort", "NoMaterial", "ColorBlend", "ColorFlat", "MirrorSkin"];
	const resultList = [];
	const lineList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const createContext = () => {
		const canvas = document.createElement("canvas");
		canvas.width = SIZE;
		canvas.height = SIZE;
		return canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
	};
	const gl = createContext();
	const identity = Matrix4.createIdentity();
	const renderer = new ToonRenderer(gl);
	renderer.setAsyncProgramBuild(false);
	const skinnedRenderer = new SkinnedModelRenderer(gl);
	const loadModel = async (name, targetGl = gl, targetRenderer = skinnedRenderer) => {
		const model = await SkinnedModel.loadFromUrl(targetGl, `/tests/graphics3d/testdata/${name}.glb`, targetRenderer);
		model.update(0);
		return model;
	};
	const model = await loadModel("skinnedmaterial");
	const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	const projectionMatrix = Matrix4.createOrthographic(-2, 2, -2, 2, 0.1, 20);
	// 바탕빛 1 과 해 없음. (비금속은 바탕색 그대로 나온다)
	const setAmbientLight = () => renderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
	const readPixels = () => {
		const pixels = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const clearFrame = (framebuffer = null, alpha = 1) => {
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.viewport(0, 0, SIZE, SIZE);
		gl.clearColor(0, 0, 0, alpha);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
	};
	const drawModel = (options = {}, drawableOptionsList = [], framebuffer = null, alpha = 1) => {
		const queue = new DrawQueue3D();
		queue.addSkinnedModel(model, identity, options, drawableOptionsList);
		clearFrame(framebuffer, alpha);
		queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		return readPixels();
	};
	// 판 안의 화소 하나. (plateIndex 는 왼쪽 위부터, column 과 row 는 판의 왼쪽 아래부터)
	const readPlatePixel = (pixels, plateIndex, column, row) => {
		const x = (plateIndex % 4) * CELL + (CELL - PLATE) / 2 + column;
		const y = (3 - Math.floor(plateIndex / 4)) * CELL + (CELL - PLATE) / 2 + row;
		return Array.from(pixels.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4));
	};
	const countPlate = (pixels, plateIndex, accept) => {
		let count = 0;
		for (let row = 0; row < PLATE; ++row) {
			for (let column = 0; column < PLATE; ++column) {
				count += accept(readPlatePixel(pixels, plateIndex, column, row)) ? 1 : 0;
			}
		}
		return count;
	};
	const isCovered = (pixel) => pixel[0] + pixel[1] + pixel[2] > 0;
	const encode = (value) => 255 * Math.pow(value, 1 / 2.2);
	const isNear = (pixel, color, tolerance = 1) => color.every((value, channel) => Math.abs(pixel[channel] - value) <= tolerance);
	const orange = [1, 0.5, 0.25].map(encode);
	const FULL = PLATE * PLATE;
	const HALF = FULL / 2;

	// 1. 판마다 덮은 화소 수와 색.
	setAmbientLight();
	const plainPixels = drawModel();
	const expectedCountList = [FULL, HALF, HALF, 0, FULL, FULL, FULL, 0, FULL, FULL, HALF, FULL, 0, FULL, FULL, FULL];
	const countList = NAME_LIST.map((name, plateIndex) => countPlate(plainPixels, plateIndex, isCovered));
	lineList.push("덮은 화소: " + NAME_LIST.map((name, plateIndex) => name + " " + countList[plateIndex]).join(", "));
	NAME_LIST.forEach((name, plateIndex) => check(countList[plateIndex] === expectedCountList[plateIndex], `${name}: 덮은 화소 ${countList[plateIndex]} (바란 것 ${expectedCountList[plateIndex]})`));
	const ramp = (column) => (column + 0.5) / PLATE;
	const colorTable = {
		Opaque: () => orange,
		Mask: (column) => (column < PLATE / 2 ? [0, 0, 0] : orange),
		MaskFactor: (column) => (column < PLATE / 2 ? [0, 0, 0] : orange),
		MaskZero: () => orange,
		Blend: () => orange.map((value) => value * 0.5),
		DoubleBack: () => orange,
		MirrorNode: () => orange,
		ColorOpaque: (column) => [0, 1, 2].map(() => encode(ramp(column))),
		ColorMask: (column) => (column < PLATE / 2 ? [0, 0, 0] : orange),
		ColorShort: () => [encode(0.5), encode(32768 / 65535), 0],
		ColorBlend: (column) => orange.map((value) => value * ramp(column)),
		ColorFlat: (column) => [encode(1 - ramp(column)), encode(ramp(column)), 0],
		MirrorSkin: () => orange,
	};
	for (const [name, readColor] of Object.entries(colorTable)) {
		const plateIndex = NAME_LIST.indexOf(name);
		let wrongCount = 0;
		for (let row = 0; row < PLATE; row += 5) {
			for (let column = 0; column < PLATE; ++column) {
				wrongCount += isNear(readPlatePixel(plainPixels, plateIndex, column, row), readColor(column)) ? 0 : 1;
			}
		}
		lineList.push(`${name}: 색 ${readPlatePixel(plainPixels, plateIndex, 4, 16).slice(0, 3)} / ${readPlatePixel(plainPixels, plateIndex, 24, 16).slice(0, 3)}, 손셈과 다른 화소 ${wrongCount}`);
		check(wrongCount === 0, `${name}: 색이 손셈과 같음 (다른 화소 ${wrongCount}, ${readPlatePixel(plainPixels, plateIndex, 24, 16)}, 바란 것 ${readColor(24)})`);
	}

	// 2. 노멀이 보이는 쪽. (해만 켜면 앞을 보는 판과 뒤집은 판과 뒷면이 같은 밝기)
	renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
	const sunPixels = drawModel();
	const sunColorList = ["Opaque", "DoubleBack", "MirrorNode", "MirrorSkin"].map((name) => readPlatePixel(sunPixels, NAME_LIST.indexOf(name), 16, 16).slice(0, 3));
	lineList.push("해만 켠 색: " + sunColorList.map((color) => color.join("/")).join(", "));
	check(isCovered(sunColorList[0]) && sunColorList.every((color) => isNear(color, sunColorList[0])), "뒷면과 뒤집은 판이 앞면과 같은 해를 받음 (" + JSON.stringify(sunColorList) + ")");
	setAmbientLight();

	// 3. 투명한 판에 그린 알파. (불투명한 것은 1, 문턱으로 끊은 것은 텍스처의 알파, 비치는 것은 덮은 몫)
	const output = new RenderTarget(gl, SIZE, SIZE, false);
	const alphaPixels = drawModel({}, [], output.getFramebuffer(), 0);
	const opaqueAlphaList = ["Opaque", "MaskZero", "ColorOpaque", "MirrorNode"].map((name) => countPlate(alphaPixels, NAME_LIST.indexOf(name), (pixel) => pixel[3] === 255));
	const blendAlpha = readPlatePixel(alphaPixels, NAME_LIST.indexOf("Blend"), 16, 16)[3];
	lineList.push(`투명한 판의 알파 1 화소 ${opaqueAlphaList}, 비치는 판의 알파 ${blendAlpha}`);
	check(opaqueAlphaList.every((count) => count === FULL), "OPAQUE 는 텍스처와 꼭짓점 색의 알파와 상관없이 알파 1 (" + opaqueAlphaList + ")");
	check(Math.abs(blendAlpha - 128) <= 1, "BLEND 의 알파 (" + blendAlpha + ")");

	// 4. 해 그림자와 선의 판이 덮은 화소. (해가 카메라 쪽에서 똑바로 비춰 뒤의 벽에 판 모양 그대로 진다)
	{
		const shadowMap = new ShadowMap(gl, 640);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, 0, -1), 2, 5, 20);
		renderer.setShadowFilter(ShadowFilter.hard);
		const wallBuilder = new MeshBuilder();
		wallBuilder.addPart(createBoxGeometry(8, 8, 0.1), Matrix4.createTranslation(0, 0, -1), "#ffffff", { hasOutline: false });
		const wallMesh = renderer.createMesh(wallBuilder.readArrays());
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const casterQueue = new DrawQueue3D();
		casterQueue.addSkinnedModel(model, identity);
		casterQueue.drawShadows(renderer, shadowMap);
		renderer.setShadow(shadowMap, 1);
		const wallQueue = new DrawQueue3D();
		wallQueue.addMesh(wallMesh, identity, { material: new LitMaterial({}) });
		clearFrame();
		wallQueue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		const wallPixels = readPixels();
		renderer.setShadow(null, 0);
		renderer.setShadowFilter(ShadowFilter.pcf3x3);
		const shadowCountList = NAME_LIST.map((name, plateIndex) => countPlate(wallPixels, plateIndex, (pixel) => !isCovered(pixel)));
		lineList.push("그림자가 진 화소: " + shadowCountList.join(", "));
		NAME_LIST.forEach((name, plateIndex) => {
			const expectedCount = name === "Blend" || name === "ColorBlend" ? 0 : expectedCountList[plateIndex];
			check(shadowCountList[plateIndex] === expectedCount, `${name}: 그림자가 진 화소 ${shadowCountList[plateIndex]} (바란 것 ${expectedCount})`);
		});
		setAmbientLight();
		const outline = new ScreenOutline(gl);
		outline.setWidth(0);
		outline.setCrease(60, 0, 0);
		const lineQueue = new DrawQueue3D();
		lineQueue.setScreenOutline(outline);
		lineQueue.addSkinnedModel(model, identity, { lineId: 9 });
		clearFrame();
		lineQueue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		const plateFramebuffer = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, plateFramebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outline.getLineTarget().lineTexture, 0);
		const linePixels = readPixels();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		const lineCountList = NAME_LIST.map((name, plateIndex) => countPlate(linePixels, plateIndex, (pixel) => pixel[2] === 9 && Math.abs(pixel[0] - 128) <= 1 && pixel[1] === 255));
		lineList.push("선의 판이 덮은 화소: " + lineCountList.join(", "));
		NAME_LIST.forEach((name, plateIndex) => {
			const expectedCount = name === "Blend" || name === "ColorBlend" ? 0 : expectedCountList[plateIndex];
			check(lineCountList[plateIndex] === expectedCount, `${name}: 선의 판이 덮고 노멀이 보이는 쪽인 화소 ${lineCountList[plateIndex]} (바란 것 ${expectedCount})`);
		});
	}

	// 5. 재질을 바꿔 그리기. (꼭짓점 색은 Unlit 과 툰에도 곱해진다)
	{
		const shortIndex = NAME_LIST.indexOf("ColorShort");
		const unlitMaterial = new UnlitMaterial({});
		const unlitPixels = drawModel({}, [{ drawable: "ColorShort", options: { material: unlitMaterial } }, { drawable: "ColorMask", options: { material: unlitMaterial, alphaCutoff: 0.5 } }]);
		const unlitColor = readPlatePixel(unlitPixels, shortIndex, 16, 16);
		const unlitMaskCount = countPlate(unlitPixels, NAME_LIST.indexOf("ColorMask"), isCovered);
		check(isNear(unlitColor, [255, encode(32768 / 65535), 0]) && unlitMaskCount === HALF, `Unlit 재질: 색 ${unlitColor}, 문턱 ${unlitMaskCount}`);
		const toonMaterial = new ToonMaterial({ name: "toon" });
		renderer.setLight([0, 0, -1], [1, 1, 1], [0.4, 0.4, 0.4], [0.2, 0.2, 0.2]);
		const toonColor = readPlatePixel(drawModel({}, [{ drawable: "ColorShort", options: { material: toonMaterial } }]), shortIndex, 16, 16);
		const referenceBuilder = new MeshBuilder();
		referenceBuilder.addTriangles(new Float32Array([-0.4, -0.4, 0, 0.4, -0.4, 0, 0.4, 0.4, 0, -0.4, 0.4, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], Matrix4.createTranslation(1.5, -0.5, 0), [1, encode(32768 / 65535) / 255, 0], 0, false, null, null);
		const referenceMesh = renderer.createMesh(referenceBuilder.readArrays());
		clearFrame();
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		renderer.drawMesh(referenceMesh, identity, { material: toonMaterial, hasOutline: false });
		renderer.endFrame();
		const toonReference = readPlatePixel(readPixels(), shortIndex, 16, 16);
		lineList.push(`재질을 바꾼 ColorShort: Unlit ${unlitColor.slice(0, 3)}, 툰 ${toonColor.slice(0, 3)}`);
		check(isCovered(toonColor) && isNear(toonColor, toonReference), `툰 재질: 꼭짓점 색으로 지은 모형과 같음 (${toonColor}, ${toonReference})`);
		setAmbientLight();
	}

	// 6. 게임이 정한 알파. (OPAQUE 로 적힌 재질도 문턱이나 섞는 방식을 정하면 텍스처의 알파를 읽는다)
	{
		const cutCount = countPlate(drawModel({}, [{ drawable: "Opaque", options: { alphaCutoff: 0.5 } }]), 0, isCovered);
		const blendedMaterial = model.getDrawableList()[0].material.createInstance();
		blendedMaterial.setBlendMode(ToonBlendMode.alpha);
		const blendCount = countPlate(drawModel({}, [{ drawable: "Opaque", options: { material: blendedMaterial } }]), 0, isCovered);
		const fadedPixels = drawModel({}, [{ drawable: "Opaque", options: { alpha: 0.5 } }]);
		const fadedColorList = [4, 24].map((column) => readPlatePixel(fadedPixels, 0, column, 16));
		const maskMaterial = model.getDrawableList()[2].material.createInstance();
		const instanceCount = countPlate(drawModel({}, [{ drawable: "MaskFactor", options: { material: maskMaterial } }]), 2, isCovered);
		lineList.push(`게임이 정한 알파: 문턱 ${cutCount}, 섞기 ${blendCount}, 흐리기 ${fadedColorList.map((color) => color.slice(0, 3).join("/"))}, 사본의 문턱 ${instanceCount}`);
		check(cutCount === HALF && blendCount === HALF && instanceCount === HALF, `문턱과 섞는 방식과 사본 (${cutCount}, ${blendCount}, ${instanceCount})`);
		check(fadedColorList.every((color) => isNear(color, orange.map((value) => value * 0.5))), `흐리면 고르게 흐려짐 (${JSON.stringify(fadedColorList)})`);
		const material = model.getDrawableList()[1].material;
		check(material.getAlphaCutoff() === 0.5 && material.getCullMode() === CullMode.back && material.getBlendMode() === null && material.getDepthWrite() && material.getRenderQueue() === -1, "MASK 재질의 상태");
		const blendMaterial = model.getDrawableList()[5].material;
		check(blendMaterial.getBlendMode() === ToonBlendMode.alpha && blendMaterial.getOpacity() === 0.5 && blendMaterial.getDepthWrite() && blendMaterial.getRenderQueue() === -1, "BLEND 재질의 상태 (옛 렌더러가 읽는 깊이 쓰기와 그리기 차례는 그대로)");
	}

	// 7. 미리 짓기.
	{
		const prewarmContext = createContext();
		const prewarmRenderer = new ToonRenderer(prewarmContext);
		const prewarmModel = await loadModel("skinnedmaterial", prewarmContext, new SkinnedModelRenderer(prewarmContext));
		const queue = new DrawQueue3D();
		queue.setScreenOutline(new ScreenOutline(prewarmContext));
		queue.addSkinnedModel(prewarmModel, identity);
		const shadowMap = new ShadowMap(prewarmContext, 64);
		await prewarmRenderer.prewarmDrawQueue(queue).wait();
		let linkCount = 0;
		const linkProgram = prewarmContext.linkProgram.bind(prewarmContext);
		prewarmContext.linkProgram = (program) => {
			linkCount += 1;
			linkProgram(program);
		};
		queue.drawShadows(prewarmRenderer, shadowMap);
		queue.drawWithMatrices(prewarmRenderer, viewMatrix, projectionMatrix);
		lineList.push(`미리 짓기 뒤 첫 프레임의 linkProgram ${linkCount}`);
		check(linkCount === 0, `미리 짓기 뒤 첫 프레임에 짓지 않음 (${linkCount})`);
		check(prewarmContext.getError() === 0, "미리 짓기 컨텍스트의 GL 오류 없음");
	}

	// 8. 옛 렌더러의 화면. (그 칸들을 뺀 모형과 바이트까지 같다)
	{
		const viewProjectionMatrix = Matrix4.createPerspective(0.5, 1, 0.1, 100);
		viewProjectionMatrix.multiply(Matrix4.createLookAt(Vector3.create(1, 1.5, 8), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)));
		for (const [name, legacyRenderer] of [["SkinnedModelRenderer", skinnedRenderer], ["HumanSkinRenderer", new HumanSkinRenderer(gl)]]) {
			const pixelsList = [];
			for (const fileName of ["skinnedmaterial", "skinnedmaterialplain"]) {
				const legacyModel = await loadModel(fileName, gl, legacyRenderer);
				clearFrame();
				gl.enable(gl.DEPTH_TEST);
				gl.disable(gl.CULL_FACE);
				legacyRenderer.draw(legacyModel, viewProjectionMatrix.getElements(), identity.getElements(), 1, 1.5, 8);
				pixelsList.push(readPixels());
				legacyModel.destroy();
			}
			let drawnCount = 0;
			for (let index = 0; index < SIZE * SIZE; ++index) {
				drawnCount += isCovered(pixelsList[0].subarray(index * 4, index * 4 + 3)) ? 1 : 0;
			}
			lineList.push(`${name}: 그린 화소 ${drawnCount}`);
			check(drawnCount > 4000 && pixelsList[0].every((value, index) => value === pixelsList[1][index]), `${name}: 그 칸들을 뺀 모형과 같은 화면 (${drawnCount})`);
		}
	}
	const glError = gl.getError();
	check(glError === 0, `GL 오류 없음 (${glError})`);
	return { resultList: resultList, lineList: lineList };
}

const consoleErrorList = [];
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("favicon") && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + server.address().port + "/");
	const result = await page.evaluate(runPageTest);
	for (const line of result.lineList) {
		console.log(line);
	}
	for (const entry of result.resultList) {
		if (!entry.isPassed) {
			console.log("틀림: " + entry.message);
		}
	}
	for (const entry of result.resultList) {
		check(entry.isPassed, entry.message);
	}
}
finally {
	await browser.close();
	server.close();
}
check(consoleErrorList.length === 0, "콘솔 오류 없음 (" + consoleErrorList.join(" / ") + ")");
finish("skinnedmodelmaterialchrome");
